#if os(macOS)
// Ported from Astro: astro-social-projection-transport-closure-replacement.tar.gz
// 2026-12-02, SHA-256 3f0834ad218188863549d336c651a2bbed5394e01acf363e61d83440e194697e.
// Source: Window/AstroWindowToolbarRenderer.swift (native renderer, item reconciliation, centering, title stack, segment configuration and domain-adapted PDF commands)
import AppKit
import SwiftUI

@MainActor
final class PlatoWindowToolbarRenderer: NSObject, NSToolbarDelegate, NSSearchFieldDelegate {
    typealias ID = NSToolbarItem.Identifier
    private enum Item {
        static let sidebar = ID.toggleSidebar
        static let sidebarDivider = ID.sidebarTrackingSeparator
        static let back = ID("PlatoWindowToolbarNavigationBack")
        static let title = ID("PlatoWindowToolbarPageTitle")
        static let open = ID("PlatoWindowToolbarPageAction")
        static let search = ID("PlatoWindowToolbarPageSearch")
        static let layout = ID("PlatoWindowToolbarPageSegment")
        static let focus = ID("PlatoWindowToolbarReaderFocus")
        static let page = ID("PlatoWindowToolbarReaderPage")
        static let inspector = ID.toggleInspector
    }
    private enum Mode { case books, photos, profile, reader, locations, plugins }
    private weak var root: PlatoMacRootViewController?
    private weak var window: NSWindow?
    private weak var windowToolbar: NSToolbar?
    private let itemReconciler = PlatoToolbarItemReconciler()
    private let model: PlatoMacShellModel
    private let store: SourceLibraryStore
    private var renderedMode: Mode?
    private var renderedTitleVisibility: Bool?
    private let titleField = NSTextField(labelWithString: "")
    private let subtitleField = NSTextField(labelWithString: "")
    private let pageField = NSTextField(labelWithString: "")
    private weak var searchItem: NSSearchToolbarItem?
    private let pageSegmentControl = NSSegmentedControl(labels: ["Grid", "List"], trackingMode: .selectOne, target: nil, action: nil)
    private var renderedSymbols: [ID: String] = [:]
    private lazy var titleStack: NSStackView = {
        let stack = NSStackView(views: [titleField, subtitleField])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 0
        stack.frame = NSRect(x: 0, y: 0, width: 196, height: 37)
        titleField.font = .systemFont(ofSize: 13, weight: .semibold)
        subtitleField.font = .systemFont(ofSize: 10, weight: .regular)
        subtitleField.textColor = .secondaryLabelColor
        titleField.cell?.lineBreakMode = .byTruncatingTail
        subtitleField.cell?.lineBreakMode = .byTruncatingTail
        titleField.maximumNumberOfLines = 1
        subtitleField.maximumNumberOfLines = 1
        return stack
    }()

    init(root: PlatoMacRootViewController, model: PlatoMacShellModel, store: SourceLibraryStore) {
        self.root = root
        self.model = model
        self.store = store
        super.init()
        configurePageSegmentControl()
    }

    private func configurePageSegmentControl() {
        pageSegmentControl.target = self
        pageSegmentControl.action = #selector(changeLayout(_:))
        pageSegmentControl.segmentStyle = .capsule
        pageSegmentControl.controlSize = .large
        pageSegmentControl.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([pageSegmentControl.heightAnchor.constraint(equalToConstant: 34)])
        for (index, title) in ["Grid", "List"].enumerated() {
            pageSegmentControl.setLabel("", forSegment: index)
            pageSegmentControl.setImage(symbol(index == 0 ? "square.grid.2x2" : "list.bullet", title), forSegment: index)
            pageSegmentControl.setToolTip(title, forSegment: index)
            pageSegmentControl.setWidth(44, forSegment: index)
        }
        pageSegmentControl.setAccessibilityLabel("Library Layout")
    }

    private var mode: Mode {
        if model.destination == .locations { return .locations }
        if model.destination == .plugins { return .plugins }
        if model.isReading { return .reader }
        if model.destination == .profile { return .profile }
        return model.destination == .photos ? .photos : .books
    }

    func isInstalled(on window: NSWindow) -> Bool {
        self.window === window && window.toolbar != nil && window.toolbar === windowToolbar
    }

    func install(on window: NSWindow) {
        self.window = window
        pageField.font = .monospacedDigitSystemFont(ofSize: NSFont.smallSystemFontSize, weight: .regular)
        pageField.textColor = .secondaryLabelColor
        let toolbar = NSToolbar(identifier: "PlatoWindowToolbar")
        toolbar.delegate = self
        toolbar.displayMode = .iconOnly
        toolbar.allowsUserCustomization = false
        toolbar.autosavesConfiguration = false
        toolbar.sizeMode = .regular
        toolbar.centeredItemIdentifiers = [Item.search, Item.focus]
        windowToolbar = toolbar
        itemReconciler.toolbar = toolbar
        renderedMode = nil
        renderedTitleVisibility = nil
        window.toolbar = toolbar
        update()
    }

    func update() {
        guard let toolbar = windowToolbar, let window = window else { return }
        let currentMode = mode
        let book = model.currentBook(in: store)
        let source = model.currentLocation(in: store)
        let title = currentMode == .reader ? (book?.title ?? "Book Unavailable")
            : currentMode == .locations ? "Locations" : currentMode == .plugins ? "Plugins" : currentMode == .photos ? "Photo Album" : currentMode == .profile ? "Profile" : (source?.name ?? "Library")
        let subtitle = currentMode == .reader ? (book?.source.name ?? "")
            : (currentMode == .books || model.isSettingsPage) ? model.collectionToolbarSubtitle : ""
        if titleField.stringValue != title { titleField.stringValue = title }
        if subtitleField.stringValue != subtitle { subtitleField.stringValue = subtitle }
        if subtitleField.isHidden != subtitle.isEmpty { subtitleField.isHidden = subtitle.isEmpty }
        if window.title != title { window.title = title }
        if window.subtitle != subtitle { window.subtitle = subtitle }
        let showsPromotedTitle = (currentMode != .books && !model.isSettingsPage) || model.showsCollectionToolbarTitle
        if renderedMode != currentMode || renderedTitleVisibility != showsPromotedTitle {
            applyDynamicToolbarItemVisibility(for: currentMode, showsPromotedTitle: showsPromotedTitle, in: toolbar)
            renderedMode = currentMode
            renderedTitleVisibility = showsPromotedTitle
        }
        if currentMode == .books {
            if let searchField = searchItem?.searchField, searchField.stringValue != model.query {
                searchField.stringValue = model.query
            }
            let index = model.coverMode ? 0 : 1
            if pageSegmentControl.selectedSegment != index {
                pageSegmentControl.selectedSegment = index
                item(Item.layout)?.menuFormRepresentation = layoutOverflowMenu()
            }
            setEnabled(Item.open, model.selectedBook(in: store) != nil)
        }
        let reader = model.readerSession
        let inspectorOpen = model.requestedInspectorOpen
        if currentMode == .reader {
            let ready = book != nil && reader.file != nil
            setEnabled(Item.focus, ready)
            setEnabled(Item.inspector, ready || inspectorOpen || model.showsSettingsInspector)
            updateCommand(Item.focus, title: "Focus Guide", image: reader.focusEnabled ? "viewfinder.circle.fill" : "viewfinder")
            updateCommand(Item.inspector, title: "Quotes", image: reader.quotesOpen ? "quote.bubble.fill" : "quote.bubble")
            let page = ready && reader.total > 0 ? "\(reader.page) / \(reader.total)" : ""
            if pageField.stringValue != page { pageField.stringValue = page }
        } else {
            setEnabled(Item.inspector, true)
            updateCommand(Item.inspector, title: "Inspector", image: "sidebar.right")
        }
        if model.showsSettingsInspector || model.isSettingsPage {
            updateCommand(Item.inspector, title: "Settings", image: "gearshape")
        }
        // Do not remove or reinsert resident Search / Sidebar items on state changes.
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

    /// AstroWindowToolbarRenderer.applyDynamicToolbarItemVisibility, with the
    /// domain-specific editor/playback members replaced by Plato's PDF controls.
    private func applyDynamicToolbarItemVisibility(for mode: Mode, showsPromotedTitle: Bool, in toolbar: NSToolbar) {
        itemReconciler.synchronizeSidebarSection(isVisible: true)
        let showsNativeBack = mode == .reader || mode == .locations || mode == .plugins
        let showsPageAction = mode == .books
        let showsNativeSearch = mode == .books
        let showsNativeCollection = mode == .books
        let showsUntitledPageGap = !showsPromotedTitle && (showsPageAction || showsNativeSearch)
        let navigationIndex = toolbar.items.firstIndex(where: {
            $0.itemIdentifier == Item.sidebarDivider
        }).map { $0 + 1 } ?? 0
        itemReconciler.syncToolbarItem(Item.back, isVisible: showsNativeBack, at: navigationIndex)
        let titleAnchor: ID = if showsNativeBack,
            let back = toolbar.items.firstIndex(where: { $0.itemIdentifier == Item.back }),
            let divider = toolbar.items.firstIndex(where: { $0.itemIdentifier == Item.sidebarDivider }),
            back == divider + 1 {
            Item.back
        } else {
            Item.sidebarDivider
        }
        itemReconciler.syncToolbarItem(.space, isVisible: showsPromotedTitle, after: titleAnchor)
        itemReconciler.syncToolbarItem(Item.title, isVisible: showsPromotedTitle, after: .space)
        itemReconciler.ensureFlexibleSpaceAfterPromotedTitle(isVisible: showsPromotedTitle)
        itemReconciler.ensureFlexibleSpaceAfterUntitledAnchor(isVisible: showsUntitledPageGap, anchor: titleAnchor)
        itemReconciler.syncToolbarItemAfterPageGap(Item.open, isVisible: showsPageAction,
            anchor: showsPromotedTitle ? Item.title : titleAnchor)
        itemReconciler.syncToolbarItem(Item.search, isVisible: showsNativeSearch, after: Item.open)
        itemReconciler.syncToolbarItem(Item.layout, isVisible: showsNativeCollection, after: Item.search)
        itemReconciler.syncToolbarItemAfterPageGap(Item.focus, isVisible: mode == .reader, anchor: Item.title)
        itemReconciler.syncToolbarItem(Item.page, isVisible: mode == .reader, after: Item.focus)
        itemReconciler.syncTrailingItem(Item.inspector, isVisible: true)
    }

    func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [ID] {
        // Astro's stable inventory; contextual members are inserted by the reconciler.
        [.flexibleSpace, Item.sidebar, Item.sidebarDivider, .flexibleSpace, .flexibleSpace]
    }
    func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [ID] {
        [.space, .flexibleSpace, Item.sidebar, Item.sidebarDivider, Item.back, Item.title,
         Item.open, Item.search, Item.layout, Item.focus, Item.page, Item.inspector]
    }

    func toolbar(_ toolbar: NSToolbar, itemForItemIdentifier id: ID,
                 willBeInsertedIntoToolbar flag: Bool) -> NSToolbarItem? {
        switch id {
        case Item.sidebar:
            return command(id, "Sidebar", "sidebar.leading", #selector(toggleLibrarySidebar(_:)))
        case Item.sidebarDivider:
            guard let splitView = root?.splitView else { return nil }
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
            PlatoToolbarSearchMetrics.configureWidth(of: item)
            item.visibilityPriority = .high
            item.searchField.placeholderString = "Find in books"
            item.searchField.stringValue = model.query
            item.searchField.delegate = self
            item.searchField.target = self
            item.searchField.action = #selector(searchChanged(_:))
            item.searchField.sendsSearchStringImmediately = true
            item.searchField.sendsWholeSearchString = false
            searchItem = item
            return item
        case Item.layout:
            pageSegmentControl.selectedSegment = model.coverMode ? 0 : 1
            let item = NSToolbarItem(itemIdentifier: id)
            item.label = "Library Layout"
            item.paletteLabel = item.label
            item.toolTip = item.label
            item.view = pageSegmentControl
            item.menuFormRepresentation = layoutOverflowMenu()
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

    @objc private func toggleLibrarySidebar(_ sender: Any?) { root?.toggleSidebar(sender) }
    @objc private func goBack(_ sender: Any?) { model.goBack() }
    @objc private func openBook(_ sender: Any?) {
        root?.openSelectedBook()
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
    @objc private func toggleInspector(_ sender: Any?) { root?.toggleInspector(sender) }
}
#endif
