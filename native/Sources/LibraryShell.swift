import SwiftUI

enum LibraryDestination: Hashable {
    case library, photos, profile, catalogue, book(Book.ID), sourceBook(SourceMedia), hashtag(String)
}

func tagLabel(_ tag: String) -> String {
    guard tag.hasPrefix("genre:") else { return tag }
    return tag.dropFirst("genre:".count).replacingOccurrences(of: "-", with: " ")
}

struct LibraryShell: View {
    let api: PlatoAPI
    let sources: SourceLibraryStore
    let signOut: () -> Void

    @AppStorage("plato.library.coverMode") private var coverMode = true
    @State private var books: [Book] = []
    @State private var selection: LibraryDestination? = .library
    @State private var query = ""
    @State private var loading = false
    @State private var error: String?
    @State private var unreadCount = 0
    @State private var sourcesOpen = false
    #if os(macOS)
    @State private var adminOpen = false
    #endif

    private var readingSourceBooks: [SourceMedia] {
        sources.books.filter { book in
            let reading = sources.reading(book)
            return reading.total > 0 && (reading.page < reading.total || reading.total == 1)
        }.sorted { sources.reading($0).lastOpened > sources.reading($1).lastOpened }
    }

    private var sourceMatches: [SourceMedia] {
        let terms = query.split(whereSeparator: \.isWhitespace).map(String.init)
        return sources.books.filter { book in
            terms.allSatisfy { book.title.localizedStandardContains($0) || book.source.name.localizedStandardContains($0) }
        }
    }

    private var reading: [Book] {
        books.filter(\.isReading).sorted { first, second in
            let lhs = first.latest_reading_activity?.created_at ?? ""
            let rhs = second.latest_reading_activity?.created_at ?? ""
            return lhs == rhs ? first.title.localizedStandardCompare(second.title) == .orderedAscending : lhs > rhs
        }
    }

    private var hashtags: [String] {
        Set(books.flatMap { $0.tags ?? [] }).sorted {
            tagLabel($0).localizedStandardCompare(tagLabel($1)) == .orderedAscending
        }
    }

    private var filtered: [Book] {
        let terms = query.split(whereSeparator: \.isWhitespace).map(String.init)
        guard !terms.isEmpty else { return books }
        return books.filter { book in
            let tags = (book.tags ?? []).map(tagLabel)
            let candidates = [book.title] + (book.authors ?? []) + tags
            return terms.allSatisfy { term in
                let value = term.hasPrefix("#") ? tagLabel(String(term.dropFirst())) : term
                return candidates.contains { $0.localizedStandardContains(value) }
            }
        }
    }

    var body: some View {
        NavigationSplitView {
            List(selection: $selection) {
                NavigationLink(value: LibraryDestination.library) {
                    Label("Library", systemImage: "books.vertical")
                }
                NavigationLink(value: LibraryDestination.photos) {
                    Label("Photo Album", systemImage: "photo.on.rectangle")
                }
                NavigationLink(value: LibraryDestination.profile) {
                    Label("Profile", systemImage: "person.crop.circle")
                        .badge(unreadCount)
                }
                if !reading.isEmpty || !readingSourceBooks.isEmpty {
                    Section("Reading") {
                        ForEach(readingSourceBooks) { item in
                            NavigationLink(value: LibraryDestination.sourceBook(item)) {
                                Label(item.title, systemImage: "book")
                            }
                        }
                        ForEach(reading) { book in
                            NavigationLink(value: LibraryDestination.book(book.id)) {
                                Label(book.title, systemImage: "book")
                            }
                        }
                    }
                }
                if !hashtags.isEmpty {
                    Section("Hashtags") {
                        ForEach(hashtags, id: \.self) { tag in
                            NavigationLink(value: LibraryDestination.hashtag(tag)) {
                                Label(tagLabel(tag), systemImage: "number")
                            }
                        }
                    }
                }
            }
            .navigationTitle("Plato")
        } detail: {
            destination
        }
        .searchable(text: $query, placement: .sidebar, prompt: "Title, author, or tag")
        .onChange(of: query) { _, value in
            if selection != .catalogue && !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                selection = .library
            }
        }
        .task(id: sources.sourceRevision) { await sources.refresh() }
        .task { await refreshUnreadCount() }
        .sheet(isPresented: $sourcesOpen) {
            SourceSetupView(store: sources, onboarding: false) { sourcesOpen = false }
                #if os(macOS)
                .frame(minWidth: 480, minHeight: 360)
                #endif
        }
        #if os(macOS)
        .sheet(isPresented: $adminOpen, onDismiss: {
            Task { await refreshBooks() }
        }) {
            AdminDashboard(api: api, initialBooks: books)
                .frame(minWidth: 740, minHeight: 560)
        }
        #endif
    }

    @ViewBuilder
    private var destination: some View {
        switch selection ?? .library {
        case .library:
            SourceLibraryView(store: sources, books: sourceMatches, coverMode: $coverMode,
                              open: { selection = .sourceBook($0) }, manageSources: { sourcesOpen = true })
                .navigationTitle(query.isEmpty ? "Library" : "Search Results")
                .toolbar { sessionMenu }
        case .photos:
            SourcePhotoAlbum(store: sources, manageSources: { sourcesOpen = true })
                .toolbar { sessionMenu }
        case .profile:
            NativeProfileView(api: api, store: sources, unreadCount: $unreadCount, openBook: openBook,
                              manageSources: { sourcesOpen = true }, signOut: signOut)
        case .catalogue:
            collection(filtered, title: "Server Catalogue")
                .task { if books.isEmpty { await refreshBooks() } }
        case .sourceBook(let item):
            if let source = sources.sources.first(where: { $0.id == item.source.id }),
               let current = SourceMedia(source: source, path: item.path) {
                SourcePDFReader(item: current, store: sources).id(current)
            } else {
                ContentUnavailableView("Source Disconnected", systemImage: "folder.badge.questionmark")
            }
        case .hashtag(let tag):
            collection(books.filter { $0.tags?.contains(tag) == true }, title: "#" + tagLabel(tag))
        case .book(let id):
            if let book = books.first(where: { $0.id == id }) {
                ReaderView(api: api, book: book, onBookChange: updateBook)
                    .id(id)
            } else {
                ContentUnavailableView("Book unavailable", systemImage: "book.closed")
            }
        }
    }

    private func collection(_ works: [Book], title: String) -> some View {
        BookCollectionView(
            api: api, books: works, coverMode: $coverMode, loading: loading,
            error: error, refresh: refreshBooks, openBook: openBook
        )
        .navigationTitle(title)
        .toolbar { sessionMenu }
    }

    private var sessionMenu: some View {
        Menu {
            Button("Refresh Library", systemImage: "arrow.clockwise") {
                Task {
                    if selection == .catalogue { await refreshBooks() }
                    else { await sources.refresh() }
                }
            }
            .disabled(selection == .catalogue ? loading : sources.scanning)
            Button("Sources", systemImage: "folder") { sourcesOpen = true }
            Button("Server Catalogue", systemImage: "server.rack") { selection = .catalogue }
            #if os(macOS)
            if api.isAdmin {
                Button("Library Administration", systemImage: "slider.horizontal.3") { adminOpen = true }
            }
            #endif
        } label: {
            Label("Library Options", systemImage: "ellipsis.circle")
        }
    }

    private func openBook(_ id: Book.ID) {
        if books.contains(where: { $0.id == id }) {
            selection = .book(id)
        } else {
            Task {
                do {
                    let book = try await api.book(id)
                    updateBook(book)
                    selection = .book(id)
                } catch {
                    self.error = error.localizedDescription
                }
            }
        }
    }

    private func updateBook(_ book: Book) {
        if let index = books.firstIndex(where: { $0.id == book.id }) {
            books[index] = book
        } else {
            books.append(book)
            books.sort { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
        }
    }

    private func refreshBooks() async {
        guard !loading else { return }
        loading = true
        error = nil
        defer { loading = false }
        do {
            let catalog = try await api.books()
            guard !Task.isCancelled else { return }
            books = catalog.sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
            if case .book(let id) = selection, !books.contains(where: { $0.id == id }) {
                selection = .library
            }
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }

    private func refreshUnreadCount() async {
        if let inbox = try? await api.inbox(), !Task.isCancelled {
            unreadCount = inbox.unread_count
        }
    }
}

private struct BookCollectionView: View {
    let api: PlatoAPI
    let books: [Book]
    @Binding var coverMode: Bool
    let loading: Bool
    let error: String?
    let refresh: () async -> Void
    let openBook: (Book.ID) -> Void

    var body: some View {
        VStack(spacing: 8) {
            if let error {
                Text(error).foregroundStyle(.red).textSelection(.enabled).padding(.horizontal)
            }
            if books.isEmpty {
                if loading {
                    ProgressView("Loading books…").frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    ContentUnavailableView("No Books", systemImage: "books.vertical")
                }
            } else if coverMode {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 138), spacing: 16)], spacing: 20) {
                        ForEach(books) { book in
                            Button { openBook(book.id) } label: {
                                VStack(alignment: .leading, spacing: 6) {
                                    BookCover(api: api, book: book)
                                        .frame(height: 170)
                                    Text(book.title).font(.headline).lineLimit(2)
                                    if let authors = book.authors, !authors.isEmpty {
                                        Text(authors.joined(separator: ", "))
                                            .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                                    }
                                }
                                .frame(maxWidth: .infinity, alignment: .topLeading)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding()
                }
                .refreshable { await refresh() }
            } else {
                List(books) { book in
                    Button { openBook(book.id) } label: {
                        VStack(alignment: .leading) {
                            Text(book.title)
                            if let authors = book.authors, !authors.isEmpty {
                                Text(authors.joined(separator: ", ")).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
                .refreshable { await refresh() }
            }
        }
        .toolbar {
            Picker("Library Layout", selection: $coverMode) {
                Label("Cover", systemImage: "square.grid.2x2").tag(true)
                Label("List", systemImage: "list.bullet").tag(false)
            }
            .pickerStyle(.segmented)
        }
    }
}

struct BookCover: View {
    let api: PlatoAPI
    let book: Book

    var body: some View {
        AsyncImage(url: api.asset(book.cover_img_url)) { image in
            image.resizable().scaledToFit()
        } placeholder: {
            Image(systemName: "book.closed")
                .font(.largeTitle)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityHidden(true)
    }
}

struct NativeInboxView: View {
    let api: PlatoAPI
    @Binding var unreadCount: Int
    let openBook: (Book.ID) -> Void

    @State private var items: [InboxItem] = []
    @State private var loading = false
    @State private var error: String?

    var body: some View {
        Group {
            if items.isEmpty && !loading && error == nil {
                ContentUnavailableView("Inbox is Empty", systemImage: "tray")
            } else {
                List {
                    if loading && items.isEmpty { ProgressView("Loading inbox…") }
                    if let error { Text(error).foregroundStyle(.red) }
                    ForEach(items) { item in
                        Button { select(item) } label: {
                            HStack(alignment: .top, spacing: 10) {
                                Image(systemName: item.read_at == nil ? "circle.fill" : "circle")
                                    .font(.caption2)
                                    .foregroundStyle(item.read_at == nil ? Color.accentColor : .secondary)
                                    .padding(.top, 4)
                                VStack(alignment: .leading, spacing: 5) {
                                    Text(item.title).font(.headline)
                                    Text(item.body).foregroundStyle(.secondary)
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
        .navigationTitle("Messages")
        .toolbar {
            Button("Mark All as Read", systemImage: "envelope.open") {
                Task {
                    do { try await api.inboxReadAll(); await refresh() }
                    catch { self.error = error.localizedDescription }
                }
            }
            .disabled(unreadCount == 0 || loading)
        }
        .task { await refresh() }
        .refreshable { await refresh() }
    }

    private func select(_ item: InboxItem) {
        Task {
            do {
                if item.read_at == nil { try await api.inboxRead(item.id); await refresh() }
                if let work = item.work_id { openBook(work) }
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private func refresh() async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        do {
            let inbox = try await api.inbox()
            guard !Task.isCancelled else { return }
            items = inbox.items
            unreadCount = inbox.unread_count
            error = nil
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }
}
