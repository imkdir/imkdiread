import SwiftUI

@main
struct PlatoApp: App {
    var body: some Scene {
        WindowGroup {
            ConnectionView()
                .preferredColorScheme(.dark)
        }
    }
}

struct ConnectionView: View {
    @AppStorage("plato.server") private var server = "http://127.0.0.1:3001"
    @State private var username = ""
    @State private var password = ""
    @State private var api: PlatoAPI?
    @State private var working = false
    @State private var error: String?

    var body: some View {
        if let api {
            LibraryView(api: api) { self.api = nil }
                .id(api.server)
        } else {
            Form {
                Section("Library server") {
                    TextField("Server URL", text: $server)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .keyboardType(.URL)
                        #endif
                    HStack {
                        Button("Localhost") { server = "http://127.0.0.1:3001" }
                        Button("VPS") { server = "https://imkdiread.com" }
                    }
                    .buttonStyle(.borderless)
                }
                Section("Sign in") {
                    TextField("Username", text: $username)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        #endif
                    SecureField("Password", text: $password)
                        .onSubmit(signIn)
                    if let error { Text(error).foregroundStyle(.red) }
                    Button(working ? "Signing in…" : "Sign in", action: signIn)
                        .disabled(working || username.isEmpty || password.isEmpty)
                }
            }
            .formStyle(.grouped)
            .frame(maxWidth: 440)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func signIn() {
        guard !working, !username.isEmpty, !password.isEmpty else { return }
        error = nil
        working = true
        Task {
            defer { working = false }
            do {
                let origin = try PlatoAPI.serverURL(server)
                api = try await PlatoAPI(server: origin).signIn(username: username, password: password)
                password = ""
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

struct LibraryView: View {
    let api: PlatoAPI
    let signOut: () -> Void
    @AppStorage("plato.library.coverMode") private var coverMode = true
    @State private var books: [Book] = []
    @State private var selection: Book.ID?
    @State private var columns = NavigationSplitViewVisibility.all
    @State private var query = ""
    @State private var loading = false
    @State private var error: String?

    var filtered: [Book] {
        guard !query.isEmpty else { return books }
        return books.filter {
            $0.title.localizedCaseInsensitiveContains(query)
                || ($0.authors ?? []).contains { $0.localizedCaseInsensitiveContains(query) }
        }
    }

    var body: some View {
        NavigationSplitView(columnVisibility: $columns) {
            VStack(spacing: 8) {
                Picker("Library layout", selection: $coverMode) {
                    Text("Cover").tag(true)
                    Text("List").tag(false)
                }
                .pickerStyle(.segmented)
                .padding(.horizontal)
                if let error { Text(error).foregroundStyle(.red).padding(.horizontal) }
                if coverMode {
                    ScrollView {
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 100), spacing: 12)], spacing: 16) {
                            ForEach(filtered) { book in
                                Button {
                                    selection = book.id
                                    columns = .detailOnly
                                } label: {
                                    VStack(alignment: .leading, spacing: 6) {
                                        AsyncImage(url: api.asset(book.cover_img_url)) { image in
                                            image.resizable().scaledToFit()
                                        } placeholder: {
                                            Image(systemName: "book.closed").font(.largeTitle)
                                                .foregroundStyle(.secondary)
                                        }
                                        .frame(maxWidth: .infinity)
                                        .frame(height: 140)
                                        Text(book.title).font(.callout).lineLimit(2)
                                    }
                                    .frame(maxWidth: .infinity, alignment: .topLeading)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding()
                    }
                } else {
                    List(filtered, selection: $selection) { book in
                        VStack(alignment: .leading) {
                            Text(book.title)
                            if let authors = book.authors, !authors.isEmpty {
                                Text(authors.joined(separator: ", ")).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        .tag(book.id)
                    }
                }
            }
            .navigationTitle("Books")
            .searchable(text: $query)
            .refreshable { await refresh() }
            .toolbar {
                Button("Refresh Books", systemImage: "arrow.clockwise") { Task { await refresh() } }
                    .disabled(loading)
                Button("Sign out", systemImage: "rectangle.portrait.and.arrow.right", action: signOut)
            }
            .overlay {
                if loading && books.isEmpty { ProgressView("Loading books…") }
            }
        } detail: {
            if let book = books.first(where: { $0.id == selection }) {
                ReaderView(api: api, book: book).id(book.id)
            } else {
                ContentUnavailableView("Choose a book", systemImage: "books.vertical")
            }
        }
        .task { await refresh() }
    }

    private func refresh() async {
        guard !loading else { return }
        loading = true
        error = nil
        defer { loading = false }
        do {
            books = try await api.books().sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
            if !books.contains(where: { $0.id == selection }) { selection = nil }
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }
}
