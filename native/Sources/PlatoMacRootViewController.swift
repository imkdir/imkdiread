#if os(macOS)
// Ported from Astro: astro-social-projection-transport-closure-replacement.tar.gz
// 2026-12-02, SHA-256 3f0834ad218188863549d336c651a2bbed5394e01acf363e61d83440e194697e.
// Source: Root/Navigation/Routing/AstroMacRootViewController+NavigationRestore.swift; Window/AstroMacAppWindowController.swift (native shell; existing scene retained)
import AppKit
import Observation
import SwiftUI

@MainActor
struct PlatoMacRootHost: NSViewControllerRepresentable {
    let app: PlatoMacAppModel
    let model: PlatoMacShellModel
    let manageSources: () -> Void

    func makeNSViewController(context: Context) -> PlatoMacRootViewController {
        PlatoMacRootViewController(app: app, model: model, manageSources: manageSources)
    }

    func updateNSViewController(_ controller: PlatoMacRootViewController, context: Context) {
        controller.manageSources = manageSources
    }
}

/// Native root, adapted from Astro's split item configuration and pane ownership.
@MainActor
final class PlatoMacRootViewController: NSSplitViewController {
    private let app: PlatoMacAppModel
    private let model: PlatoMacShellModel
    var manageSources: () -> Void
    private var store: SourceLibraryStore { app.library }
    private var sidebarItem: NSSplitViewItem!
    private var inspectorItem: NSSplitViewItem!
    private var inspectorObservation: NSKeyValueObservation?
    private var inspectorWindowSizing: PlatoInspectorWindowSizing?
    private weak var installedWindow: NSWindow?
    private lazy var toolbarRenderer = PlatoWindowToolbarRenderer(root: self, model: model, store: store)
    private var inspectorOwner: MacLibraryDestination?
    private var observing = false
    private var inspectorTransitionInFlight = false

    init(app: PlatoMacAppModel, model: PlatoMacShellModel, manageSources: @escaping () -> Void) {
        self.app = app
        self.model = model
        self.manageSources = manageSources
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("Use init(app:model:manageSources:)") }

    override func viewDidLoad() {
        super.viewDidLoad()
        configureSplitItems()
        inspectorObservation = inspectorItem.observe(\.isCollapsed, options: [.new]) { [weak self] _, _ in
            Task { @MainActor [weak self] in self?.nativeInspectorChanged() }
        }
    }

    private func configureSplitItems() {
        splitView.isVertical = true
        splitView.dividerStyle = .thin
        let sidebarViewController = PlatoMacSidebarViewController(content: PlatoMacSidebar(app: app, model: model))
        let detailViewController = PlatoMacDetailViewController(content: PlatoMacDetail(app: app, model: model,
            manageSources: { [weak self] in self?.manageSources() }))
        let inspectorViewController = PlatoMacInspectorViewController(content: PlatoMacInspector(app: app, model: model,
            manageSources: { [weak self] in self?.manageSources() }))
        let masterItem = NSSplitViewItem(sidebarWithViewController: sidebarViewController)
        masterItem.minimumThickness = PlatoLayout.sidebarMinWidth
        masterItem.maximumThickness = PlatoLayout.sidebarMaxWidth
        masterItem.canCollapse = true
        masterItem.holdingPriority = NSLayoutConstraint.Priority(260)
        masterItem.preferredThicknessFraction = PlatoLayout.sidebarIdealPercentage
        masterItem.allowsFullHeightLayout = true
        sidebarItem = masterItem

        let detailItem = NSSplitViewItem(viewController: detailViewController)
        detailItem.minimumThickness = PlatoLayout.detailMinWidth
        detailItem.holdingPriority = NSLayoutConstraint.Priority(240)
        detailItem.allowsFullHeightLayout = true
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            detailItem.automaticallyAdjustsSafeAreaInsets = true
            detailItem.titlebarSeparatorStyle = .none
        }
        #endif

        let inspectorItem = NSSplitViewItem(inspectorWithViewController: inspectorViewController)
        inspectorItem.minimumThickness = PlatoLayout.inspectorMinWidth
        inspectorItem.maximumThickness = PlatoLayout.inspectorMaxWidth
        inspectorItem.canCollapse = true
        // Keep the window and its leading Sidebar stationary. Detail is the
        // flexible pane; AppKit redistributes the Inspector space internally.
        inspectorItem.collapseBehavior = .preferResizingSiblingsWithFixedSplitView
        inspectorItem.holdingPriority = NSLayoutConstraint.Priority(260)
        inspectorItem.preferredThicknessFraction = PlatoLayout.inspectorIdealPercentage
        inspectorItem.allowsFullHeightLayout = true
        inspectorItem.isCollapsed = true
        self.inspectorItem = inspectorItem
        addSplitViewItem(masterItem)
        addSplitViewItem(detailItem)
        addSplitViewItem(inspectorItem)
        splitView.setPosition(240, ofDividerAt: 0)
    }

    override func viewDidAppear() {
        super.viewDidAppear()
        guard let window = view.window else { return }
        if installedWindow !== window || !toolbarRenderer.isInstalled(on: window) {
            installedWindow = window
            // AstroMacAppWindowController native titlebar and frame policy, applied
            // to the existing SwiftUI Window scene so Commands remain native.
            window.styleMask.insert(.fullSizeContentView)
            window.titleVisibility = .hidden
            window.toolbarStyle = .unified
            if #available(macOS 26.0, *) {
                window.titlebarAppearsTransparent = false
                window.backgroundColor = .windowBackgroundColor
                window.titlebarSeparatorStyle = .none
            } else {
                window.titlebarAppearsTransparent = true
                window.titlebarSeparatorStyle = .none
            }
            inspectorWindowSizing = PlatoInspectorWindowSizing(window: window,
                inspectorItem: inspectorItem, dividerThickness: splitView.dividerThickness,
                expandedMinimumSize: NSSize(width: PlatoLayout.mainWindowMinWidth, height: 560))
            if let minimumSize = inspectorWindowSizing?.minimumSize {
                let frame = PlatoMainWindowLaunchFrame.recoverIfUndersized(window.frame,
                    minimumSize: minimumSize, visibleFrame: window.screen?.visibleFrame ?? NSScreen.main?.visibleFrame)
                if frame != window.frame { window.setFrame(frame, display: false) }
            }
            toolbarRenderer.install(on: window)
        }
        if !observing { observing = true; observeChrome() } else { applyChrome() }
    }

    /// Observation is one-shot. Re-arm on the next main-actor turn, after the
    /// model mutation completes, rather than re-entering AppKit from a setter.
    private func observeChrome() {
        withObservationTracking {
            applyChrome()
        } onChange: { [weak self] in
            Task { @MainActor [weak self] in self?.observeChrome() }
        }
    }

    private func applyChrome() {
        guard installedWindow != nil else { return }
        toolbarRenderer.update()
        inspectorOwner = model.destination
        applyInspectorVisibility(open: requestedInspectorOpen)
    }

    /// A single split animator owns the geometry. A later request is already in
    /// the model; apply the latest target once AppKit finishes this transition.
    private func applyInspectorVisibility(open: Bool) {
        guard !inspectorTransitionInFlight, inspectorItem.isCollapsed == open else { return }
        inspectorTransitionInFlight = true
        NSAnimationContext.runAnimationGroup { _ in
            inspectorItem.animator().isCollapsed = !open
        } completionHandler: { [weak self] in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.inspectorTransitionInFlight = false
                // If the window's constraints prevented the requested geometry,
                // settle against the actual split state rather than retry forever.
                if self.inspectorOwner == self.model.destination,
                   self.requestedInspectorOpen == open,
                   self.inspectorItem.isCollapsed == open {
                    self.acceptNativeInspectorVisibility(!self.inspectorItem.isCollapsed)
                }
                self.applyChrome()
            }
        }
    }

    private var requestedInspectorOpen: Bool {
        if model.showsSettingsInspector || model.isSettingsPage { return model.requestedInspectorOpen }
        return model.isReading ? (model.currentBook(in: store) != nil && model.readerSession.quotesOpen) : model.inspectorOpen
    }

    private func nativeInspectorChanged() {
        // Ignore collapse notifications from a departing context. Its own stored
        // inspector preference is retained when switching to a different page.
        guard !inspectorTransitionInFlight, inspectorOwner == model.destination else { return }
        acceptNativeInspectorVisibility(!inspectorItem.isCollapsed)
    }

    private func acceptNativeInspectorVisibility(_ open: Bool) {
        if model.showsSettingsInspector || model.isSettingsPage {
            model.acceptInspectorVisibility(open)
            return
        }
        if model.isReading {
            if open && (model.currentBook(in: store) == nil || model.readerSession.file == nil) { return }
            if model.readerSession.quotesOpen != open {
                if open { model.readerSession.toggleQuotes() }
                else { model.readerSession.quotesOpen = false }
            }
        } else if model.inspectorOpen != open {
            model.inspectorOpen = open
        }
    }

    func openSelectedBook() {
        if let book = model.selectedBook(in: store) { model.open(book) }
    }
    override func toggleInspector(_ sender: Any?) {
        if model.showsSettingsInspector || model.isSettingsPage {
            model.toggleSettingsInspector()
            return
        }
        if model.isReading {
            guard model.readerSession.file != nil || model.readerSession.quotesOpen else { return }
            model.readerSession.toggleQuotes()
        } else {
            model.inspectorOpen.toggle()
        }
    }
}
#endif
