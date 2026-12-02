#if os(macOS)
import AppKit
import Observation
import SwiftUI

/// Shared application services; navigation and inspector selection belong to the window.
@MainActor @Observable
final class PlatoMacAppModel {
    let library = SourceLibraryStore()
    let gemini = GeminiCredentialModel()
    var settingsTab: PlatoMacSettingsTab = .fileAccess
    @ObservationIgnored private var refreshTask: Task<Void, Never>?
    @ObservationIgnored private var requestedRevision: Int?

    /// One scan owner for the main window and Settings, including when either closes.
    func requestRefresh(force: Bool = false) {
        let revision = library.sourceRevision
        guard force || requestedRevision != revision else { return }
        requestedRevision = revision
        refreshTask?.cancel()
        refreshTask = Task { [library] in await library.refresh() }
    }
}

enum MacLibraryDestination: Hashable {
    case library, photos, source(UUID), book(String)
}

@MainActor @Observable
final class PlatoMacShellModel {
    var destination: MacLibraryDestination? = .library
    var selectedBookID: String?
    var query = ""
    var inspectorOpen = false
    private var returnDestination: MacLibraryDestination = .library

    func open(_ book: SourceMedia) {
        selectedBookID = book.id
        navigate(to: .book(book.id))
    }

    func navigate(to next: MacLibraryDestination?) {
        if case .book = next, !isReading { returnDestination = destination ?? .library }
        destination = next ?? .library
    }

    func closeBook() { navigate(to: returnDestination) }

    func matches(in store: SourceLibraryStore) -> [SourceMedia] {
        let terms = query.split(whereSeparator: \.isWhitespace).map(String.init)
        return store.books.filter { book in
            if case .source(let id) = destination, book.source.id != id { return false }
            return terms.allSatisfy {
                book.title.localizedStandardContains($0) || book.source.name.localizedStandardContains($0)
            }
        }
    }

    func recent(in store: SourceLibraryStore) -> [SourceMedia] {
        store.books.filter { store.reading($0).total > 0 }.sorted {
            let lhs = store.reading($0).lastOpened, rhs = store.reading($1).lastOpened
            return lhs == rhs ? $0.id < $1.id : lhs > rhs
        }
    }

    func reconcile(in store: SourceLibraryStore) {
        if case .source(let id) = destination, !store.sources.contains(where: { $0.id == id }) {
            destination = .library
        }
        if let selectedBookID, !matches(in: store).contains(where: { $0.id == selectedBookID }),
           !isReading { self.selectedBookID = nil }
    }

    var isReading: Bool {
        if case .book = destination { return true }
        return false
    }
}

struct PlatoMacShell: View {
    let app: PlatoMacAppModel
    @State private var model = PlatoMacShellModel()
    @State private var columns: NavigationSplitViewVisibility = .all
    @AppStorage("plato.library.coverMode") private var coverMode = true
    @Environment(\.openSettings) private var openSettings

    private var store: SourceLibraryStore { app.library }
    private var books: [SourceMedia] { model.matches(in: store) }
    private var selected: SourceMedia? { books.first { $0.id == model.selectedBookID } }
    private var recent: [SourceMedia] { model.recent(in: store) }
    private var source: MediaSource? {
        guard case .source(let id) = model.destination else { return nil }
        return store.sources.first { $0.id == id }
    }

    var body: some View {
        NavigationSplitView(columnVisibility: $columns) {
            List(selection: Binding<MacLibraryDestination?>(get: { model.destination }, set: { model.navigate(to: $0) })) {
                Section("Library") {
                    Label("Library", systemImage: "books.vertical").tag(MacLibraryDestination.library)
                    Label("Photo Album", systemImage: "photo.on.rectangle").tag(MacLibraryDestination.photos)
                }
                if !recent.isEmpty {
                    Section("Reading") {
                        ForEach(recent) { book in
                            Label(book.title, systemImage: "book")
                                .tag(MacLibraryDestination.book(book.id))
                        }
                    }
                }
                Section("Sources") {
                    ForEach(store.sources) { source in
                        Label {
                            Text(source.name).lineLimit(1)
                        } icon: {
                            Image(systemName: store.errors[source.id] == nil ? source.kind.symbol : "exclamationmark.triangle")
                        }
                        .tag(MacLibraryDestination.source(source.id))
                        .help(store.errors[source.id] ?? source.kind.title)
                    }
                    Button(action: manageSources) {
                        Label("Add Source…", systemImage: "plus")
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(.secondary)
                }
            }
            .listStyle(.sidebar)
            .navigationSplitViewColumnWidth(min: 180, ideal: 220, max: 300)
            .navigationTitle("Plato")
            .safeAreaInset(edge: .bottom) {
                if store.scanning {
                    HStack(spacing: 8) {
                        ProgressView().controlSize(.small)
                        Text("Refreshing Library…").font(.caption).foregroundStyle(.secondary)
                        Spacer()
                    }
                    .padding(12)
                }
            }
        } detail: {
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
                if case .book(let id) = model.destination {
                    reader(id)
                } else {
                    collection
                }
            }
        }
        .navigationSplitViewStyle(.balanced)
        .onChange(of: store.sourceRevision, initial: true) { _, _ in app.requestRefresh() }
        .onChange(of: model.destination) { _, _ in model.reconcile(in: store) }
        .onChange(of: model.query) { _, _ in model.reconcile(in: store) }
        .onChange(of: store.media) { _, _ in model.reconcile(in: store) }
        .onChange(of: store.sourceRevision) { _, _ in model.reconcile(in: store) }
    }

    @ViewBuilder
    private func reader(_ id: String) -> some View {
        Group {
            if let book = store.books.first(where: { $0.id == id }) {
                // Task 2 will converge this reader with the catalogue presentation.
                SourcePDFReader(item: book, store: store).id(book)
            } else {
                ContentUnavailableView("Book Unavailable", systemImage: "book.closed",
                                       description: Text("Reconnect its source or return to the library."))
            }
        }
        .toolbar {
            ToolbarItem(placement: .navigation) {
                Button("Back to Library", systemImage: "chevron.left", action: model.closeBook)
                    .help("Back to Library")
            }
        }
    }

    private var collection: some View {
        @Bindable var model = model
        return Group {
            if model.destination == .photos {
                SourcePhotoAlbum(store: store, manageSources: manageSources)
            } else {
                MacLibraryCollection(books: books, scanning: store.scanning, hasSources: !store.sources.isEmpty,
                                     coverMode: coverMode, selection: $model.selectedBookID,
                                     open: model.open, manageSources: manageSources)
                    .navigationTitle(source?.name ?? "Library")
                    .searchable(text: $model.query, placement: .toolbar, prompt: "Search books")
            }
        }
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                if model.destination != .photos {
                    Picker("Library Layout", selection: $coverMode) {
                        Image(systemName: "square.grid.2x2").tag(true).accessibilityLabel("Grid")
                        Image(systemName: "list.bullet").tag(false).accessibilityLabel("List")
                    }
                    .pickerStyle(.segmented)
                    .help("Library Layout")
                    Button("Open Book", systemImage: "book") {
                        if let selected { model.open(selected) }
                    }
                    .disabled(selected == nil)
                    .help("Open Selected Book")
                }
                Button("Refresh Library", systemImage: "arrow.clockwise") {
                    app.requestRefresh(force: true)
                }
                .disabled(store.scanning)
                .help("Refresh Library")
                Button("Inspector", systemImage: "sidebar.right") { model.inspectorOpen.toggle() }
                    .help("Toggle Inspector")
                    .accessibilityAddTraits(model.inspectorOpen ? .isSelected : [])
            }
        }
        .inspector(isPresented: $model.inspectorOpen) {
            MacLibraryInspector(store: store, book: model.destination == .photos ? nil : selected,
                                source: source, photoMode: model.destination == .photos,
                                open: model.open, manageSources: manageSources)
                .inspectorColumnWidth(min: 240, ideal: 300, max: 440)
        }
    }

    private func manageSources() {
        app.settingsTab = .fileAccess
        openSettings()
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
                        if !hasSources { Button("File Access…", action: manageSources) }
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
                    LabeledContent("Source", value: book.source.name)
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
                Section("Source") {
                    LabeledContent("Name", value: source.name)
                    LabeledContent("Type", value: source.kind.title)
                    LabeledContent("Books", value: String(store.books.filter { $0.source.id == source.id }.count))
                    LabeledContent("Photos", value: String(store.photos.filter { $0.source.id == source.id }.count))
                    if let error = store.errors[source.id] { Text(error).foregroundStyle(.secondary) }
                    Button("File Access…", action: manageSources)
                }
            } else {
                Section(photoMode ? "Photo Album" : "Library") {
                    if !photoMode { LabeledContent("Books", value: String(store.books.count)) }
                    LabeledContent("Photos", value: String(store.photos.count))
                    LabeledContent("Sources", value: String(store.sources.count))
                    if !store.errors.isEmpty {
                        LabeledContent("Unavailable Sources", value: String(store.errors.count))
                    }
                    Button("File Access…", action: manageSources)
                }
            }
        }
        .formStyle(.grouped)
    }
}
#endif
