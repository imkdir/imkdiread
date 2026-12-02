#if os(macOS)
import AppKit
import Observation
import SwiftUI

/// Shared application services; navigation and inspector selection belong to the window.
@MainActor @Observable
final class PlatoMacAppModel {
    let library = SourceLibraryStore()
    let gemini = GeminiCredentialModel()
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
    case profile, library, photos, location(UUID), book(String), locations, plugins

    var refreshScope: MacRefreshScope? {
        switch self {
        case .library: .library
        case .photos: .photos
        case .location(let id): .location(id)
        case .locations: .library
        case .profile, .book, .plugins: nil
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

private struct MacSettingsCommandKey: FocusedValueKey {
    typealias Value = @MainActor () -> Void
}

extension FocusedValues {
    var platoSettings: (@MainActor () -> Void)? {
        get { self[MacSettingsCommandKey.self] }
        set { self[MacSettingsCommandKey.self] = newValue }
    }
    var platoRefresh: MacRefreshCommand? {
        get { self[MacRefreshCommandKey.self] }
        set { self[MacRefreshCommandKey.self] = newValue }
    }
}

@MainActor
struct PlatoMacCommands: Commands {
    @FocusedValue(\.platoRefresh) private var refresh
    @FocusedValue(\.platoSettings) private var settings

    var body: some Commands {
        CommandGroup(replacing: .appSettings) {
            Button("Settings…") { settings?() }
                .keyboardShortcut(",", modifiers: .command)
                .disabled(settings == nil)
        }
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
    var profileInspectorOpen = true
    private(set) var temporarySettingsInspectorIsPresented = false
    private var settingsBackStack: [MacLibraryDestination] = []
    private var settingsReaderSession: SourcePDFReaderSession?
    private var settingsReaderReturnDestination: MacLibraryDestination?

    var isSettingsPage: Bool { destination == .locations || destination == .plugins }
    var showsSettingsInspector: Bool { destination == .profile || temporarySettingsInspectorIsPresented }
    var requestedInspectorOpen: Bool {
        if temporarySettingsInspectorIsPresented { return true }
        if destination == .profile { return profileInspectorOpen }
        if isSettingsPage { return false }
        return isReading ? readerSession.quotesOpen : inspectorOpen
    }

    // Astro toggleSettingsInspector: a Profile pane is normal; other pages get
    // a temporary owner without changing the underlying visibility preference.
    func toggleSettingsInspector() {
        if destination == .profile {
            temporarySettingsInspectorIsPresented = false
            profileInspectorOpen.toggle()
        } else {
            temporarySettingsInspectorIsPresented.toggle()
        }
    }

    func acceptInspectorVisibility(_ open: Bool) {
        if temporarySettingsInspectorIsPresented {
            if !open { temporarySettingsInspectorIsPresented = false }
        } else if destination == .profile {
            profileInspectorOpen = open
        } else if isSettingsPage {
            if open { temporarySettingsInspectorIsPresented = true }
        } else if !isReading {
            inspectorOpen = open
        } else if isReading && !open {
            readerSession.quotesOpen = false
        }
    }

    func openSettingsPage(_ page: MacLibraryDestination) {
        guard page == .locations || page == .plugins else { return }
        guard page != destination else { return }
        if !isSettingsPage {
            settingsBackStack.removeAll()
            settingsReaderSession = isReading ? readerSession : nil
            settingsReaderReturnDestination = isReading ? returnDestination : nil
        }
        settingsBackStack.append(destination ?? .library)
        navigate(to: page, preservingSettingsHistory: true)
    }

    func goBack() {
        if isSettingsPage {
            let previous = settingsBackStack.popLast() ?? .library
            navigate(to: previous, preservingSettingsHistory: true)
            if case .book = previous, let session = settingsReaderSession {
                readerSession = session
                returnDestination = settingsReaderReturnDestination ?? .library
            }
            if !isSettingsPage {
                settingsBackStack.removeAll()
                settingsReaderSession = nil
                settingsReaderReturnDestination = nil
            }
        } else if isReading { closeBook() }
    }
    private struct CollectionHeader: Equatable {
        let owner: UUID
        let destination: MacLibraryDestination
        let isPromoted: Bool
        let subtitle: String
    }
    private var collectionHeader: CollectionHeader?

    var showsCollectionToolbarTitle: Bool {
        guard (coverMode || isSettingsPage), let header = collectionHeader, header.destination == destination else { return true }
        return header.isPromoted
    }

    var collectionToolbarSubtitle: String {
        guard let header = collectionHeader, header.destination == destination, header.isPromoted else { return "" }
        return header.subtitle
    }

    func publishCollectionHeader(owner: UUID, destination: MacLibraryDestination, isPromoted: Bool, subtitle: String) {
        guard self.destination == destination, coverMode || isSettingsPage else { return }
        let next = CollectionHeader(owner: owner, destination: destination, isPromoted: isPromoted, subtitle: subtitle)
        if collectionHeader != next { collectionHeader = next }
    }

    func updateCollectionHeader(owner: UUID, isPromoted: Bool) {
        guard let header = collectionHeader, header.owner == owner else { return }
        publishCollectionHeader(owner: owner, destination: header.destination, isPromoted: isPromoted, subtitle: header.subtitle)
    }

    func updateCollectionHeaderSubtitle(owner: UUID, subtitle: String) {
        guard let header = collectionHeader, header.owner == owner else { return }
        publishCollectionHeader(owner: owner, destination: header.destination, isPromoted: header.isPromoted, subtitle: subtitle)
    }

    func dismissCollectionHeader(owner: UUID) {
        guard collectionHeader?.owner == owner else { return }
        collectionHeader = nil
    }
    var coverMode = UserDefaults.standard.object(forKey: "plato.library.coverMode") as? Bool ?? true {
        didSet {
            if oldValue != coverMode { collectionHeader = nil }
            UserDefaults.standard.set(coverMode, forKey: "plato.library.coverMode")
        }
    }
    private(set) var readerSession = SourcePDFReaderSession()
    private var returnDestination: MacLibraryDestination = .library

    func open(_ book: SourceMedia) {
        selectedBookID = book.id
        navigate(to: .book(book.id))
    }

    func navigate(to next: MacLibraryDestination?, preservingSettingsHistory: Bool = false) {
        let next = next ?? .library
        guard next != destination else { return }
        temporarySettingsInspectorIsPresented = false
        if !preservingSettingsHistory {
            settingsBackStack.removeAll()
            settingsReaderSession = nil
            settingsReaderReturnDestination = nil
        }
        if case .book = next, !isReading { returnDestination = isSettingsPage ? .library : destination ?? .library }
        if case .book = next { readerSession = SourcePDFReaderSession() }
        else if isReading { readerSession = SourcePDFReaderSession() }
        collectionHeader = nil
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
            navigate(to: .library)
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

    private var splitHost: some View {
        PlatoMacRootHost(app: app, model: model) {
            model.openSettingsPage(.locations)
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
        .focusedSceneValue(\.platoSettings, { model.toggleSettingsInspector() })
        .onChange(of: app.library.sourceRevision, initial: true) { _, _ in app.requestRefresh() }
        .onChange(of: model.destination) { _, _ in model.reconcile(in: app.library) }
        .onChange(of: model.query) { _, _ in model.reconcile(in: app.library) }
        .onChange(of: app.library.media) { _, _ in model.reconcile(in: app.library) }
        .onChange(of: app.library.sourceRevision) { _, _ in model.reconcile(in: app.library) }
    }
}

@MainActor
struct PlatoMacDetail: View {
    let app: PlatoMacAppModel
    private var store: SourceLibraryStore { app.library }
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
            } else if model.destination == .locations {
                PlatoMediaLocationsPage(app: app, model: model)
            } else if model.destination == .plugins {
                PlatoPluginsGridPage(model: app.gemini, shell: model)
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
                    selection: $model.selectedBookID, open: model.open, manageSources: manageSources,
                    model: model, destination: model.destination ?? .library,
                    title: model.currentLocation(in: store)?.name ?? "Library")
                    .id(model.destination)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

@MainActor
struct PlatoMacInspector: View {
    let app: PlatoMacAppModel
    private var store: SourceLibraryStore { app.library }
    let model: PlatoMacShellModel
    let manageSources: () -> Void

    var body: some View {
        if model.showsSettingsInspector {
            PlatoSettingsInspector(app: app, model: model)
        } else if model.isSettingsPage {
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

@MainActor
private struct MacLibraryCollection: View {
    let books: [SourceMedia]
    let scanning: Bool
    let hasSources: Bool
    let coverMode: Bool
    @Binding var selection: String?
    let open: (SourceMedia) -> Void
    let manageSources: () -> Void

    let model: PlatoMacShellModel
    let destination: MacLibraryDestination
    let title: String
    @State private var headerOwner = UUID()
    @State private var headerHeight: CGFloat = 0

    init(books: [SourceMedia], scanning: Bool, hasSources: Bool, coverMode: Bool,
         selection: Binding<String?>, open: @escaping (SourceMedia) -> Void,
         manageSources: @escaping () -> Void, model: PlatoMacShellModel,
         destination: MacLibraryDestination, title: String) {
        self.books = books
        self.scanning = scanning
        self.hasSources = hasSources
        self.coverMode = coverMode
        self._selection = selection
        self.open = open
        self.manageSources = manageSources
        self.model = model
        self.destination = destination
        self.title = title
    }

    private var headerSubtitle: String { "\(books.count.formatted()) \(books.count == 1 ? "book" : "books")" }

    private var hasInFlowHeader: Bool {
        if #available(macOS 15.0, *) { return true }
        return false
    }

    // Preserve the actual collection cards and selection behavior. Only the
    // surrounding scroll/header shell is ported from Astro's page scaffold.
    private var bookGrid: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: PlatoLayout.pageTitleSpacing) {
                if hasInFlowHeader {
                    PlatoDetailPageHeader(title: title, subtitle: headerSubtitle)
                        .background {
                            GeometryReader { geometry in
                                Color.clear.preference(key: PlatoDetailPageHeaderHeightPreferenceKey.self,
                                                       value: geometry.size.height)
                            }
                        }
                }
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
            }
            .padding(.horizontal, PlatoLayout.pagePadding)
            .padding(.top, hasInFlowHeader ? 0 : PlatoLayout.pagePadding)
            .padding(.bottom, PlatoLayout.pagePadding)
            .frame(maxWidth: .infinity, alignment: .topLeading)
        }
        .onPreferenceChange(PlatoDetailPageHeaderHeightPreferenceKey.self) { height in
            guard height > 0, abs(headerHeight - height) >= 0.5 else { return }
            headerHeight = height
        }
        .platoMacCollectionScrollEdge()
    }

    @ViewBuilder private var headerAwareGrid: some View {
        if #available(macOS 15.0, *) {
            bookGrid
                .onScrollGeometryChange(for: Bool.self) { geometry in
                    // Astro's resting offset normalization and promotion threshold.
                    PlatoDetailPageHeaderPromotion.isPromoted(headerHeight: headerHeight,
                        topObscuredInset: 0,
                        contentOffsetY: max(0, geometry.contentOffset.y + geometry.contentInsets.top))
                } action: { _, promoted in
                    model.updateCollectionHeader(owner: headerOwner, isPromoted: promoted)
                }
                .onAppear {
                    model.publishCollectionHeader(owner: headerOwner, destination: destination, isPromoted: false, subtitle: headerSubtitle)
                }
                .onChange(of: headerSubtitle) { _, subtitle in
                    model.updateCollectionHeaderSubtitle(owner: headerOwner, subtitle: subtitle)
                }
                .onDisappear { model.dismissCollectionHeader(owner: headerOwner) }
        } else {
            bookGrid
        }
    }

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
                headerAwareGrid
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
