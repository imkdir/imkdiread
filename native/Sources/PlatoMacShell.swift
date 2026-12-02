#if os(macOS)
import AppKit
import Observation
import SwiftUI

/// Shared application services; navigation and inspector selection belong to the window.
@MainActor @Observable
final class PlatoMacAppModel {
    let library = SourceLibraryStore()
    let gemini = GeminiCredentialModel()
    var settingsTab: PlatoMacSettingsTab = .locations
    private(set) var activeRefresh: MacRefreshScope?
    @ObservationIgnored private var refreshTask: Task<Void, Never>?
    @ObservationIgnored private var requestedRevision: Int?
    @ObservationIgnored private var refreshGeneration = UUID()

    /// Configuration changes invalidate an in-flight scan and always reconcile the
    /// complete inventory. Manual requests share this same owner.
    func requestRefresh() {
        let revision = library.sourceRevision
        guard requestedRevision != revision else { return }
        requestedRevision = revision
        guard library.localStoreReady, !library.sources.isEmpty else {
            refreshGeneration = UUID()
            refreshTask?.cancel()
            refreshTask = nil
            activeRefresh = nil
            return
        }
        startRefresh(.library)
    }

    func canRefresh(_ scope: MacRefreshScope) -> Bool {
        guard library.localStoreReady, activeRefresh == nil, !library.scanning else { return false }
        if let id = scope.locationID { return library.sources.contains { $0.id == id } }
        return !library.sources.isEmpty
    }

    func refresh(_ scope: MacRefreshScope) {
        // A pending configuration revision takes precedence over a narrower scan.
        guard requestedRevision == library.sourceRevision else { requestRefresh(); return }
        guard canRefresh(scope) else { return }
        startRefresh(scope)
    }

    private func startRefresh(_ scope: MacRefreshScope) {
        refreshTask?.cancel()
        let generation = UUID()
        refreshGeneration = generation
        activeRefresh = scope
        refreshTask = Task { [weak self, library] in
            guard !Task.isCancelled else { return }
            await library.refresh(locationID: scope.locationID)
            guard let self, self.refreshGeneration == generation else { return }
            self.activeRefresh = nil
            self.refreshTask = nil
        }
    }
}

enum MacRefreshScope: Equatable {
    case library, photos, location(UUID)

    var locationID: UUID? {
        if case .location(let id) = self { return id }
        return nil
    }

    var title: String {
        switch self {
        case .library: "Refresh Library"
        case .photos: "Refresh Photo Album"
        case .location: "Refresh Location"
        }
    }

    @MainActor func progressTitle(in store: SourceLibraryStore) -> String {
        switch self {
        case .library: "Refreshing Library…"
        case .photos: "Refreshing Photo Album…"
        case .location(let id): "Refreshing \(store.sources.first { $0.id == id }?.name ?? "Location")…"
        }
    }
}

enum MacLibraryDestination: Hashable {
    case profile, library, photos, location(UUID), book(String)

    var refreshScope: MacRefreshScope? {
        switch self {
        case .library: .library
        case .photos: .photos
        case .location(let id): .location(id)
        case .profile, .book: nil
        }
    }
}

/// Scene-scoped menu command; Settings and other windows do not inherit a library
/// refresh action. The selected destination, not the first responder, defines scope.
struct MacRefreshCommand {
    let title: String
    let enabled: Bool
    let perform: @MainActor () -> Void
}

private struct MacRefreshCommandKey: FocusedValueKey {
    typealias Value = MacRefreshCommand
}

extension FocusedValues {
    var platoRefresh: MacRefreshCommand? {
        get { self[MacRefreshCommandKey.self] }
        set { self[MacRefreshCommandKey.self] = newValue }
    }
}

@MainActor
struct PlatoMacCommands: Commands {
    @FocusedValue(\.platoRefresh) private var refresh

    var body: some Commands {
        CommandGroup(after: .toolbar) {
            Button(refresh?.title ?? "Refresh") { refresh?.perform() }
                .keyboardShortcut("r", modifiers: .command)
                .disabled(refresh?.enabled != true)
        }
    }
}

@MainActor @Observable
final class PlatoMacShellModel {
    private(set) var destination: MacLibraryDestination? = .library
    var selectedBookID: String?
    var query = ""
    var inspectorOpen = false
    var coverMode = UserDefaults.standard.object(forKey: "plato.library.coverMode") as? Bool ?? true {
        didSet { UserDefaults.standard.set(coverMode, forKey: "plato.library.coverMode") }
    }
    private(set) var readerSession = SourcePDFReaderSession()
    private var returnDestination: MacLibraryDestination = .library

    func open(_ book: SourceMedia) {
        selectedBookID = book.id
        navigate(to: .book(book.id))
    }

    func navigate(to next: MacLibraryDestination?) {
        let next = next ?? .library
        guard next != destination else { return }
        if case .book = next, !isReading { returnDestination = destination ?? .library }
        if case .book = next { readerSession = SourcePDFReaderSession() }
        else if isReading { readerSession = SourcePDFReaderSession() }
        destination = next
    }

    func closeBook() { navigate(to: returnDestination) }

    func currentBook(in store: SourceLibraryStore) -> SourceMedia? {
        guard case .book(let id) = destination else { return nil }
        return store.media.first { $0.id == id && $0.kind == .pdf }
    }

    func currentLocation(in store: SourceLibraryStore) -> MediaSource? {
        guard case .location(let id) = destination else { return nil }
        return store.sources.first { $0.id == id }
    }

    func selectedBook(in store: SourceLibraryStore) -> SourceMedia? {
        guard let selectedBookID,
              let book = store.media.first(where: { $0.id == selectedBookID && $0.kind == .pdf }) else { return nil }
        return matches(book, terms: searchTerms) ? book : nil
    }

    private var searchTerms: [String] { query.split(whereSeparator: \.isWhitespace).map(String.init) }

    private func matches(_ book: SourceMedia, terms: [String]) -> Bool {
        if case .location(let id) = destination, book.source.id != id { return false }
        return terms.allSatisfy {
            book.title.localizedStandardContains($0) || book.source.name.localizedStandardContains($0)
        }
    }

    func matches(in store: SourceLibraryStore) -> [SourceMedia] {
        let terms = searchTerms
        return store.media.filter { $0.kind == .pdf && matches($0, terms: terms) }
    }

    func recent(in store: SourceLibraryStore) -> [SourceMedia] {
        store.books.filter { store.reading($0).total > 0 }.sorted {
            let lhs = store.reading($0).lastOpened, rhs = store.reading($1).lastOpened
            return lhs == rhs ? $0.id < $1.id : lhs > rhs
        }
    }

    func reconcile(in store: SourceLibraryStore) {
        if case .location(let id) = destination, !store.sources.contains(where: { $0.id == id }) {
            destination = .library
        }
        if selectedBookID != nil, !isReading, selectedBook(in: store) == nil { selectedBookID = nil }
    }

    var isReading: Bool {
        if case .book = destination { return true }
        return false
    }
}

@MainActor
struct PlatoMacShell: View {
    let app: PlatoMacAppModel
    @State private var model = PlatoMacShellModel()
    @Environment(\.openSettings) private var openSettings

    private var splitHost: some View {
        PlatoMacSplitHost(app: app, model: model) {
            app.settingsTab = .locations
            openSettings()
        }
    }

    @ViewBuilder private var windowContent: some View {
        if #available(macOS 26.0, *) {
            // The outer SwiftUI scene owns window lifetime, not the pane geometry.
            // Admit the native split view to the titlebar region; its own safe areas
            // protect interactive content while the scroll edge extends underneath.
            splitHost.ignoresSafeArea(.container, edges: .top)
        } else {
            splitHost
        }
    }

    private var refreshCommand: MacRefreshCommand {
        let scope = model.destination?.refreshScope
        return MacRefreshCommand(title: scope?.title ?? "Refresh", enabled: scope.map(app.canRefresh) ?? false) {
            // Re-resolve on invocation rather than using a stale menu snapshot.
            if let current = model.destination?.refreshScope { app.refresh(current) }
        }
    }

    var body: some View {
        windowContent
        .focusedSceneValue(\.platoRefresh, refreshCommand)
        .onChange(of: app.library.sourceRevision, initial: true) { _, _ in app.requestRefresh() }
        .onChange(of: model.destination) { _, _ in model.reconcile(in: app.library) }
        .onChange(of: model.query) { _, _ in model.reconcile(in: app.library) }
        .onChange(of: app.library.media) { _, _ in model.reconcile(in: app.library) }
        .onChange(of: app.library.sourceRevision) { _, _ in model.reconcile(in: app.library) }
    }
}

@MainActor
private struct PlatoMacSplitHost: NSViewControllerRepresentable {
    let app: PlatoMacAppModel
    let model: PlatoMacShellModel
    let manageSources: () -> Void

    func makeNSViewController(context: Context) -> PlatoMacSplitController {
        PlatoMacSplitController(app: app, model: model, manageSources: manageSources)
    }

    func updateNSViewController(_ controller: PlatoMacSplitController, context: Context) {
        controller.manageSources = manageSources
    }
}

/// AppKit owns split geometry and the one toolbar. Hosted SwiftUI views observe the
/// same window model; they never publish a competing toolbar or resize a column.
@MainActor
private final class PlatoMacSplitController: NSSplitViewController, NSToolbarDelegate, NSSearchFieldDelegate {
    typealias ID = NSToolbarItem.Identifier
    private enum Item {
        static let sidebar = ID.toggleSidebar
        static let sidebarDivider = ID.sidebarTrackingSeparator
        static let back = ID("PlatoBack")
        static let title = ID("PlatoDetailTitle")
        static let open = ID("PlatoOpenBook")
        static let search = ID("PlatoPageSearch")
        static let layout = ID("PlatoCollectionLayout")
        static let focus = ID("PlatoReaderFocus")
        static let page = ID("PlatoReaderPage")
        static let inspector = ID.toggleInspector
    }

    private enum Mode { case books, photos, profile, reader }
    private let app: PlatoMacAppModel
    private let model: PlatoMacShellModel
    var manageSources: () -> Void
    private var store: SourceLibraryStore { app.library }
    private var sidebarItem: NSSplitViewItem!
    private var inspectorItem: NSSplitViewItem!
    private var inspectorObservation: NSKeyValueObservation?
    private weak var installedWindow: NSWindow?
    private var windowToolbar: NSToolbar?
    private var renderedMode: Mode?
    private var inspectorOwner: MacLibraryDestination?
    private let titleField = NSTextField(labelWithString: "")
    private let subtitleField = NSTextField(labelWithString: "")
    private let pageField = NSTextField(labelWithString: "")
    private weak var searchItem: NSSearchToolbarItem?
    private weak var layoutControl: NSSegmentedControl?
    private var observing = false
    private var inspectorTransitionInFlight = false
    private var renderedSymbols: [ID: String] = [:]
    private lazy var titleStack: NSStackView = {
        let stack = NSStackView(views: [titleField, subtitleField])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 0
        stack.detachesHiddenViews = true
        stack.widthAnchor.constraint(lessThanOrEqualToConstant: 240).isActive = true
        return stack
    }()

    init(app: PlatoMacAppModel, model: PlatoMacShellModel, manageSources: @escaping () -> Void) {
        self.app = app
        self.model = model
        self.manageSources = manageSources
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("Use init(app:model:manageSources:)") }

    override func viewDidLoad() {
        super.viewDidLoad()
        splitView.isVertical = true
        let sidebar = NSHostingController(rootView: PlatoMacSidebar(app: app, model: model,
            manageSources: { [weak self] in self?.manageSources() }))
        let detail = NSHostingController(rootView: PlatoMacDetail(store: store, model: model,
            manageSources: { [weak self] in self?.manageSources() }))
        let inspector = NSHostingController(rootView: PlatoMacInspector(store: store, model: model,
            manageSources: { [weak self] in self?.manageSources() }))
        sidebarItem = NSSplitViewItem(sidebarWithViewController: sidebar)
        sidebarItem.minimumThickness = 180
        sidebarItem.maximumThickness = 300
        sidebarItem.preferredThicknessFraction = 0.2
        sidebarItem.canCollapse = true
        addSplitViewItem(sidebarItem)

        let detailItem = NSSplitViewItem(viewController: detail)
        detailItem.minimumThickness = 300
        detailItem.holdingPriority = NSLayoutConstraint.Priority(240)
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            detailItem.allowsFullHeightLayout = true
            detailItem.automaticallyAdjustsSafeAreaInsets = true
        }
        #endif
        addSplitViewItem(detailItem)

        inspectorItem = NSSplitViewItem(inspectorWithViewController: inspector)
        inspectorItem.minimumThickness = 240
        inspectorItem.maximumThickness = 480
        inspectorItem.preferredThicknessFraction = 0.28
        inspectorItem.canCollapse = true
        inspectorItem.isCollapsed = true
        addSplitViewItem(inspectorItem)
        inspectorObservation = inspectorItem.observe(\.isCollapsed, options: [.new]) { [weak self] _, _ in
            Task { @MainActor [weak self] in self?.nativeInspectorChanged() }
        }
    }

    override func viewDidAppear() {
        super.viewDidAppear()
        guard let window = view.window else { return }
        if installedWindow !== window || window.toolbar !== windowToolbar {
            installToolbar(on: window)
        }
        if !observing {
            observing = true
            observeChrome()
        } else {
            applyChrome()
        }
    }

    private var mode: Mode {
        if model.isReading { return .reader }
        if model.destination == .profile { return .profile }
        return model.destination == .photos ? .photos : .books
    }

    private func installToolbar(on window: NSWindow) {
        installedWindow = window
        titleField.font = .systemFont(ofSize: NSFont.systemFontSize, weight: .semibold)
        subtitleField.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
        subtitleField.textColor = .secondaryLabelColor
        for field in [titleField, subtitleField] {
            field.lineBreakMode = .byTruncatingTail
            field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        }
        pageField.font = .monospacedDigitSystemFont(ofSize: NSFont.smallSystemFontSize, weight: .regular)
        pageField.textColor = .secondaryLabelColor
        let toolbar = NSToolbar(identifier: "PlatoMacWindowToolbar")
        toolbar.delegate = self
        toolbar.displayMode = .iconOnly
        toolbar.allowsUserCustomization = false
        toolbar.autosavesConfiguration = false
        toolbar.centeredItemIdentifiers = [Item.focus]
        windowToolbar = toolbar
        renderedMode = mode
        window.toolbarStyle = .unified
        if #available(macOS 26.0, *) {
            window.styleMask.insert(.fullSizeContentView)
            window.titlebarAppearsTransparent = false
            window.backgroundColor = .windowBackgroundColor
            window.titlebarSeparatorStyle = .automatic
        }
        window.titleVisibility = .hidden
        window.toolbar = toolbar
        applyChrome()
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
        guard let toolbar = windowToolbar, let window = installedWindow else { return }
        let currentMode = mode
        let book = model.currentBook(in: store)
        let source = model.currentLocation(in: store)
        let title = currentMode == .reader ? (book?.title ?? "Book Unavailable")
            : currentMode == .photos ? "Photo Album" : currentMode == .profile ? "Profile" : (source?.name ?? "Library")
        let subtitle = currentMode == .reader ? (book?.source.name ?? "") : ""
        if titleField.stringValue != title { titleField.stringValue = title }
        if subtitleField.stringValue != subtitle { subtitleField.stringValue = subtitle }
        if subtitleField.isHidden != subtitle.isEmpty { subtitleField.isHidden = subtitle.isEmpty }
        if window.title != title { window.title = title }
        if window.subtitle != subtitle { window.subtitle = subtitle }
        if renderedMode != currentMode {
            reconcileItems(for: currentMode, in: toolbar)
            renderedMode = currentMode
        }
        if currentMode == .books {
            if let searchField = searchItem?.searchField, searchField.stringValue != model.query {
                searchField.stringValue = model.query
            }
            let index = model.coverMode ? 0 : 1
            if let control = layoutControl, control.selectedSegment != index {
                control.selectedSegment = index
                item(Item.layout)?.menuFormRepresentation = layoutOverflowMenu()
            }
            setEnabled(Item.open, model.selectedBook(in: store) != nil)
        }
        let reader = model.readerSession
        let inspectorOpen = requestedInspectorOpen
        inspectorOwner = model.destination
        applyInspectorVisibility(open: inspectorOpen)
        if currentMode == .reader {
            let ready = book != nil && reader.file != nil
            setEnabled(Item.focus, ready)
            setEnabled(Item.inspector, ready || inspectorOpen)
            updateCommand(Item.focus, title: "Focus Guide", image: reader.focusEnabled ? "viewfinder.circle.fill" : "viewfinder")
            updateCommand(Item.inspector, title: "Quotes", image: reader.quotesOpen ? "quote.bubble.fill" : "quote.bubble")
            let page = ready && reader.total > 0 ? "\(reader.page) / \(reader.total)" : ""
            if pageField.stringValue != page { pageField.stringValue = page }
        } else {
            setEnabled(Item.inspector, true)
            updateCommand(Item.inspector, title: "Inspector", image: "sidebar.right")
        }
        // Do not remove or reinsert resident Search / Sidebar items on state changes.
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
        if model.destination == .profile { return false }
        return model.isReading ? (model.currentBook(in: store) != nil && model.readerSession.quotesOpen) : model.inspectorOpen
    }

    private func nativeInspectorChanged() {
        // Ignore collapse notifications from a departing context. Its own stored
        // inspector preference is retained when switching to a different page.
        guard !inspectorTransitionInFlight, inspectorOwner == model.destination else { return }
        acceptNativeInspectorVisibility(!inspectorItem.isCollapsed)
    }

    private func acceptNativeInspectorVisibility(_ open: Bool) {
        guard model.destination != .profile else { return }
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

    private func item(_ id: ID) -> NSToolbarItem? {
        windowToolbar?.items.first { $0.itemIdentifier == id }
    }

    private func setEnabled(_ id: ID, _ enabled: Bool) {
        if let item = item(id), item.isEnabled != enabled { item.isEnabled = enabled }
    }

    private func updateCommand(_ id: ID, title: String, image: String) {
        guard let item = item(id) else { return }
        if item.label != title {
            item.label = title
            item.paletteLabel = title
            item.toolTip = title
        }
        if renderedSymbols[id] != image {
            item.image = symbol(image, title)
            renderedSymbols[id] = image
        }
    }

    /// Sidebar spacer belongs to the tracked Sidebar lane. The Detail spacer is
    /// independent. Only contextual items change membership across page modes.
    private func identifiers(for mode: Mode) -> [ID] {
        let leading: [ID] = [.flexibleSpace, Item.sidebar, Item.sidebarDivider]
        let title: [ID] = [.space, Item.title, .flexibleSpace]
        switch mode {
        case .books: return leading + title + [Item.open, Item.search, Item.layout, Item.inspector]
        case .photos: return leading + title + [Item.inspector]
        case .profile: return leading + title
        case .reader: return leading + [Item.back] + title + [Item.focus, Item.page, Item.inspector]
        }
    }

    private func reconcileItems(for mode: Mode, in toolbar: NSToolbar) {
        let desired = identifiers(for: mode)
        // AppKit may relocate Back because it is navigational. Never chase its
        // visual position; Sidebar and both spacers retain their identity.
        let contextual: Set<ID> = [Item.back, Item.open, Item.search, Item.layout, Item.focus, Item.page, Item.inspector]
        for id in contextual where !desired.contains(id) {
            if let index = toolbar.items.firstIndex(where: { $0.itemIdentifier == id }) {
                toolbar.removeItem(at: index)
            }
        }
        if desired.contains(Item.back), item(Item.back) == nil {
            let index = toolbar.items.firstIndex { $0.itemIdentifier == Item.sidebarDivider }.map { $0 + 1 } ?? 0
            toolbar.insertItem(withItemIdentifier: Item.back, at: index)
        }
        // All contextual controls follow the independent Detail flexible spacer.
        // Existing controls keep their objects and first-responder state.
        let tail: [ID]
        switch mode {
        case .books: tail = [Item.open, Item.search, Item.layout, Item.inspector]
        case .photos: tail = [Item.inspector]
        case .profile: tail = []
        case .reader: tail = [Item.focus, Item.page, Item.inspector]
        }
        guard let titleIndex = toolbar.items.firstIndex(where: { $0.itemIdentifier == Item.title }) else { return }
        if toolbar.items.indices.contains(titleIndex + 1) == false ||
            toolbar.items[titleIndex + 1].itemIdentifier != .flexibleSpace {
            toolbar.insertItem(withItemIdentifier: .flexibleSpace, at: titleIndex + 1)
        }
        var anchor = (toolbar.items.firstIndex { $0.itemIdentifier == Item.title } ?? titleIndex) + 1
        for id in tail {
            if let existing = toolbar.items.firstIndex(where: { $0.itemIdentifier == id }) {
                anchor = existing
            } else {
                toolbar.insertItem(withItemIdentifier: id, at: anchor + 1)
                anchor = toolbar.items.firstIndex { $0.itemIdentifier == id } ?? anchor
            }
        }
    }

    func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [ID] { identifiers(for: mode) }
    func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [ID] {
        [.space, .flexibleSpace, Item.sidebar, Item.sidebarDivider, Item.back, Item.title,
         Item.open, Item.search, Item.layout, Item.focus, Item.page, Item.inspector]
    }

    func toolbar(_ toolbar: NSToolbar, itemForItemIdentifier id: ID,
                 willBeInsertedIntoToolbar flag: Bool) -> NSToolbarItem? {
        switch id {
        case Item.sidebar:
            return command(id, "Sidebar", "sidebar.left", #selector(toggleLibrarySidebar(_:)))
        case Item.sidebarDivider:
            return NSTrackingSeparatorToolbarItem(identifier: id, splitView: splitView, dividerIndex: 0)
        case Item.back:
            let item = command(id, "Back", "chevron.left", #selector(goBack(_:)))
            item.isNavigational = true
            return item
        case Item.title:
            let item = NSToolbarItem(itemIdentifier: id)
            item.label = "Title"
            item.isBordered = false
            item.view = titleStack
            return item
        case Item.open:
            return command(id, "Open Book", "book", #selector(openBook(_:)))
        case Item.search:
            let item = NSSearchToolbarItem(itemIdentifier: id)
            item.label = "Search Books"
            item.paletteLabel = item.label
            item.searchField.controlSize = .regular
            item.preferredWidthForSearchField = 174
            item.searchField.placeholderString = "Search books"
            item.searchField.stringValue = model.query
            item.searchField.delegate = self
            item.searchField.target = self
            item.searchField.action = #selector(searchChanged(_:))
            item.searchField.sendsSearchStringImmediately = true
            item.searchField.sendsWholeSearchString = false
            searchItem = item
            return item
        case Item.layout:
            let control = NSSegmentedControl(images: [symbol("square.grid.2x2", "Grid"), symbol("list.bullet", "List")],
                trackingMode: .selectOne, target: self, action: #selector(changeLayout(_:)))
            control.segmentStyle = .capsule
            control.controlSize = .large
            control.translatesAutoresizingMaskIntoConstraints = false
            control.heightAnchor.constraint(equalToConstant: 34).isActive = true
            for (index, title) in ["Grid", "List"].enumerated() {
                control.setWidth(36, forSegment: index)
                control.setToolTip(title, forSegment: index)
            }
            control.setAccessibilityLabel("Library Layout")
            control.selectedSegment = model.coverMode ? 0 : 1
            let item = NSToolbarItem(itemIdentifier: id)
            item.label = "Library Layout"
            item.paletteLabel = item.label
            item.toolTip = item.label
            item.view = control
            item.menuFormRepresentation = layoutOverflowMenu()
            layoutControl = control
            return item
        case Item.focus:
            return command(id, "Focus Guide", "viewfinder", #selector(toggleFocus(_:)))
        case Item.page:
            let item = NSToolbarItem(itemIdentifier: id)
            item.label = "Reading Position"
            item.isBordered = false
            item.view = pageField
            return item
        case Item.inspector:
            return command(id, "Inspector", "sidebar.right", #selector(toggleInspector(_:)))
        default: return nil // AppKit supplies its standard spaces.
        }
    }

    private func symbol(_ name: String, _ title: String) -> NSImage {
        NSImage(systemSymbolName: name, accessibilityDescription: title) ?? NSImage(size: NSSize(width: 16, height: 16))
    }

    private func command(_ id: ID, _ title: String, _ image: String, _ action: Selector) -> NSToolbarItem {
        let item = NSToolbarItem(itemIdentifier: id)
        item.label = title
        item.paletteLabel = title
        item.toolTip = title
        item.image = symbol(image, title)
        renderedSymbols[id] = image
        item.isBordered = true
        item.isNavigational = false
        item.target = self
        item.action = action
        item.autovalidates = false
        return item
    }

    func controlTextDidChange(_ notification: Notification) {
        guard let field = notification.object as? NSSearchField, field === searchItem?.searchField else { return }
        searchChanged(field)
    }

    @objc private func searchChanged(_ sender: NSSearchField) {
        guard sender === searchItem?.searchField, model.query != sender.stringValue else { return }
        model.query = sender.stringValue
    }

    private func layoutOverflowMenu() -> NSMenuItem {
        let root = NSMenuItem(title: "Library Layout", action: nil, keyEquivalent: "")
        let menu = NSMenu(title: root.title)
        menu.autoenablesItems = false
        for (index, title) in ["Grid", "List"].enumerated() {
            let entry = NSMenuItem(title: title, action: #selector(changeLayoutFromMenu(_:)), keyEquivalent: "")
            entry.target = self
            entry.tag = index
            entry.state = (model.coverMode ? 0 : 1) == index ? .on : .off
            entry.image = symbol(index == 0 ? "square.grid.2x2" : "list.bullet", title)
            menu.addItem(entry)
        }
        root.submenu = menu
        return root
    }

    @objc private func toggleLibrarySidebar(_ sender: Any?) { toggleSidebar(sender) }
    @objc private func goBack(_ sender: Any?) { model.closeBook() }
    @objc private func openBook(_ sender: Any?) {
        if let book = model.selectedBook(in: store) { model.open(book) }
    }
    @objc private func changeLayout(_ sender: NSSegmentedControl) {
        guard (0...1).contains(sender.selectedSegment) else { return }
        let cover = sender.selectedSegment == 0
        if model.coverMode != cover { model.coverMode = cover }
        item(Item.layout)?.menuFormRepresentation = layoutOverflowMenu()
    }
    @objc private func changeLayoutFromMenu(_ sender: NSMenuItem) {
        guard (0...1).contains(sender.tag) else { return }
        let cover = sender.tag == 0
        if model.coverMode != cover { model.coverMode = cover }
    }
    @objc private func toggleFocus(_ sender: Any?) {
        guard model.readerSession.file != nil else { return }
        model.readerSession.focusEnabled.toggle()
    }
    override func toggleInspector(_ sender: Any?) {
        guard model.destination != .profile else { return }
        if model.isReading {
            guard model.readerSession.file != nil || model.readerSession.quotesOpen else { return }
            model.readerSession.toggleQuotes()
        } else {
            model.inspectorOpen.toggle()
        }
    }
}

@MainActor
private struct PlatoMacSidebar: View {
    let app: PlatoMacAppModel
    private var store: SourceLibraryStore { app.library }
    let model: PlatoMacShellModel
    let manageSources: () -> Void

    var body: some View {
        List(selection: Binding<MacLibraryDestination?>(get: { model.destination }, set: { model.navigate(to: $0) })) {
            Section {
                Label("Profile", systemImage: "person.crop.circle").tag(MacLibraryDestination.profile)
            }
            Section("Library") {
                Label("Library", systemImage: "books.vertical").tag(MacLibraryDestination.library)
                    .contextMenu { refreshAction(.library) }
                Label("Photo Album", systemImage: "photo.on.rectangle").tag(MacLibraryDestination.photos)
                    .contextMenu { refreshAction(.photos) }
            }
            let recent = model.recent(in: store)
            if !recent.isEmpty {
                Section("Reading") {
                    ForEach(recent) { book in
                        Label(book.title, systemImage: "book").tag(MacLibraryDestination.book(book.id))
                    }
                }
            }
            Section("Locations") {
                ForEach(store.sources) { source in
                    Label {
                        Text(source.name).lineLimit(1)
                    } icon: {
                        Image(systemName: store.errors[source.id] == nil ? source.kind.symbol : "exclamationmark.triangle")
                    }
                    .tag(MacLibraryDestination.location(source.id))
                    .help(store.errors[source.id] ?? source.kind.title)
                    .contextMenu { refreshAction(.location(source.id)) }
                }
                Button(action: manageSources) { Label("Add Location…", systemImage: "plus") }
                    .buttonStyle(.plain)
                    .foregroundStyle(.secondary)
            }
        }
        .listStyle(.sidebar)
        .safeAreaInset(edge: .bottom) {
            if let scope = app.activeRefresh {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text(scope.progressTitle(in: store)).font(.caption).foregroundStyle(.secondary)
                    Spacer()
                }
                .padding(12)
            }
        }
    }

    private func refreshAction(_ scope: MacRefreshScope) -> some View {
        Button(scope.title, systemImage: "arrow.clockwise") { app.refresh(scope) }
            .disabled(!app.canRefresh(scope))
    }
}

@MainActor
private struct PlatoMacDetail: View {
    let store: SourceLibraryStore
    @Bindable var model: PlatoMacShellModel
    let manageSources: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            if let error = store.persistenceError {
                HStack(alignment: .firstTextBaseline) {
                    Image(systemName: "exclamationmark.triangle")
                    Text(error).font(.callout).textSelection(.enabled)
                    Spacer()
                    if store.localStoreReady { Button("Retry", action: store.retryPersistence) }
                }
                .padding(10)
                .background(.regularMaterial)
            }
            if model.destination == .profile {
                MacLocalProfile(store: store, recent: model.recent(in: store), open: model.open)
            } else if model.isReading {
                if let book = model.currentBook(in: store) {
                    SourcePDFReaderSurface(item: book, store: store, session: model.readerSession).id(book.id)
                } else {
                    ContentUnavailableView("Book Unavailable", systemImage: "book.closed",
                        description: Text("Reconnect its location or return to the library."))
                }
            } else if model.destination == .photos {
                SourcePhotoAlbum(store: store, manageSources: manageSources, standaloneMac: true)
            } else {
                MacLibraryCollection(books: model.matches(in: store), scanning: store.scanning,
                    hasSources: !store.sources.isEmpty, coverMode: model.coverMode,
                    selection: $model.selectedBookID, open: model.open, manageSources: manageSources)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

@MainActor
private struct PlatoMacInspector: View {
    let store: SourceLibraryStore
    let model: PlatoMacShellModel
    let manageSources: () -> Void

    var body: some View {
        if model.destination == .profile {
            EmptyView()
        } else if model.isReading {
            if let book = model.currentBook(in: store) {
                SourcePDFQuotes(item: book, store: store, session: model.readerSession).id(book.id)
            }
        } else {
            MacLibraryInspector(store: store, book: model.destination == .photos ? nil : model.selectedBook(in: store),
                source: model.currentLocation(in: store), photoMode: model.destination == .photos,
                open: model.open, manageSources: manageSources)
        }
    }
}

/// Local reading history is authoritative even when a location is disconnected.
@MainActor
private struct MacLocalProfile: View {
    let store: SourceLibraryStore
    let recent: [SourceMedia]
    let open: (SourceMedia) -> Void

    var body: some View {
        Form {
            Section {
                VStack(spacing: 8) {
                    Image(systemName: "person.crop.circle.fill")
                        .font(.system(size: 64)).foregroundStyle(.secondary)
                        .accessibilityHidden(true)
                    Text("Profile").font(.title2.bold())
                    Text("Your reading activity").foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 12)
            }
            Section("Reading Activity") {
                ReadingHeatmap(local: store.activity, server: [], activityLabel: "books opened")
            }
            Section("Reading") {
                LabeledContent("Books Opened", value: store.openedBookCount.formatted())
                LabeledContent("Books at Last Page", value: store.lastPageBookCount.formatted())
                LabeledContent("Quotes", value: store.savedQuoteCount.formatted())
            }
            Section("Library") {
                LabeledContent("Books", value: store.books.count.formatted())
                LabeledContent("Photos", value: store.photos.count.formatted())
                LabeledContent("Locations", value: store.sources.count.formatted())
            }
            if !recent.isEmpty {
                Section("Recently Opened") {
                    ForEach(recent.prefix(10)) { book in
                        Button { open(book) } label: {
                            HStack {
                                Label(book.title, systemImage: "book")
                                    .lineLimit(2)
                                Spacer()
                                Text(store.reading(book).lastOpened, style: .date)
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
        .formStyle(.grouped)
        .platoMacCollectionScrollEdge()
    }
}

private struct MacLibraryCollection: View {
    let books: [SourceMedia]
    let scanning: Bool
    let hasSources: Bool
    let coverMode: Bool
    @Binding var selection: String?
    let open: (SourceMedia) -> Void
    let manageSources: () -> Void

    var body: some View {
        Group {
            if books.isEmpty {
                if scanning {
                    ProgressView("Looking for books…")
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    ContentUnavailableView {
                        Label(hasSources ? "No Books" : "Your Library", systemImage: "books.vertical")
                    } description: {
                        Text(hasSources ? "No PDFs match this view." : "Connect a folder containing your books to get started.")
                    } actions: {
                        if !hasSources { Button("Locations…", action: manageSources) }
                    }
                }
            } else if coverMode {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 142), spacing: 16)], spacing: 18) {
                        ForEach(books) { book in
                            Button { selection = book.id } label: {
                                VStack(alignment: .leading, spacing: 8) {
                                    RoundedRectangle(cornerRadius: 8).fill(.quaternary)
                                        .overlay { Image(systemName: "book.closed").font(.system(size: 38)).foregroundStyle(.secondary) }
                                        .frame(height: 152)
                                    Text(book.title).font(.headline).lineLimit(2)
                                    Text(book.source.name).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                                }
                                .frame(maxWidth: .infinity, alignment: .topLeading)
                                .padding(8)
                                .background {
                                    if selection == book.id {
                                        RoundedRectangle(cornerRadius: 10)
                                            .fill(Color(nsColor: .selectedContentBackgroundColor).opacity(0.18))
                                    }
                                }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityAddTraits(selection == book.id ? .isSelected : [])
                            .simultaneousGesture(TapGesture(count: 2).onEnded { open(book) })
                            .contextMenu { Button("Open", systemImage: "book") { open(book) } }
                        }
                    }
                    .padding(16)
                }
                .platoMacCollectionScrollEdge()
            } else {
                List(selection: $selection) {
                    ForEach(books) { book in
                        Label {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(book.title).lineLimit(2)
                                Text(book.source.name).font(.caption).foregroundStyle(.secondary)
                            }
                        } icon: { Image(systemName: "book.closed") }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                        .tag(book.id)
                        .simultaneousGesture(TapGesture(count: 2).onEnded { open(book) })
                        .contextMenu { Button("Open", systemImage: "book") { open(book) } }
                    }
                }
                .listStyle(.inset)
                .platoMacCollectionScrollEdge()
            }
        }
        .onKeyPress(.return) {
            guard let selection, let book = books.first(where: { $0.id == selection }) else { return .ignored }
            open(book)
            return .handled
        }
    }
}

private struct MacLibraryInspector: View {
    let store: SourceLibraryStore
    let book: SourceMedia?
    let source: MediaSource?
    let photoMode: Bool
    let open: (SourceMedia) -> Void
    let manageSources: () -> Void

    var body: some View {
        Form {
            if let book {
                Section("Book Info") {
                    Text(book.title).font(.headline).textSelection(.enabled)
                    LabeledContent("Location", value: book.source.name)
                    LabeledContent("File", value: book.path.last ?? book.title)
                    if let error = store.errors[book.source.id] {
                        Text(error).foregroundStyle(.secondary)
                    }
                    Button("Open Book", systemImage: "book") { open(book) }
                }
                let reading = store.reading(book)
                Section("Reading") {
                    if reading.total > 0 {
                        ProgressView(value: Double(reading.page), total: Double(reading.total))
                        LabeledContent("Page", value: "\(reading.page) of \(reading.total)")
                    } else {
                        Text("Not yet opened").foregroundStyle(.secondary)
                    }
                    LabeledContent("Quotes", value: String(reading.quotes.count))
                }
            } else if let source {
                Section("Location") {
                    LabeledContent("Name", value: source.name)
                    LabeledContent("Type", value: source.kind.title)
                    LabeledContent("Books", value: String(store.books.filter { $0.source.id == source.id }.count))
                    LabeledContent("Photos", value: String(store.photos.filter { $0.source.id == source.id }.count))
                    if let error = store.errors[source.id] { Text(error).foregroundStyle(.secondary) }
                    Button("Locations…", action: manageSources)
                }
            } else {
                Section(photoMode ? "Photo Album" : "Library") {
                    if !photoMode { LabeledContent("Books", value: String(store.books.count)) }
                    LabeledContent("Photos", value: String(store.photos.count))
                    LabeledContent("Locations", value: String(store.sources.count))
                    if !store.errors.isEmpty {
                        LabeledContent("Unavailable Locations", value: String(store.errors.count))
                    }
                    Button("Locations…", action: manageSources)
                }
            }
        }
        .formStyle(.grouped)
    }
}
/// Scroll views receive the real hosting safe area, so the system owns the
/// Tahoe toolbar's scroll edge rather than a fabricated material or top spacer.
extension View {
    @ViewBuilder
    func platoMacCollectionScrollEdge() -> some View {
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            self.scrollEdgeEffectStyle(.soft, for: .top)
        } else {
            self
        }
        #else
        self
        #endif
    }
}
#endif
