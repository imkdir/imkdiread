import SwiftUI

private enum WorkEditorDestination: Identifiable {
    case existing(Book.ID)
    case create

    var id: String {
        switch self {
        case .existing(let id): "existing:" + id
        case .create: "new-work"
        }
    }
}

struct AdminDashboard: View {
    let api: PlatoAPI
    let initialBooks: [Book]

    @Environment(\.dismiss) private var dismiss
    @State private var books: [Book] = []
    @State private var authors: [String] = []
    @State private var tags: [String] = []
    @State private var query = ""
    @State private var error: String?
    @State private var loading = false
    @State private var destination: WorkEditorDestination?

    private var matchingBooks: [Book] {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return term.isEmpty ? books : books.filter { book in
            ([book.title, book.id] + (book.authors ?? []) + (book.tags ?? [])).contains {
                $0.localizedStandardContains(term)
            }
        }
    }

    var body: some View {
        NavigationStack {
            List {
                if let host = api.server.host {
                    Section("Connected Server") {
                        LabeledContent("Server", value: host)
                        LabeledContent("Works", value: String(books.count))
                    }
                }
                if let error { Text(error).foregroundStyle(.red) }
                Section("Works") {
                    if loading && books.isEmpty { ProgressView("Loading works…") }
                    ForEach(matchingBooks) { book in
                        Button {
                            destination = .existing(book.id)
                        } label: {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(book.title)
                                Text((book.authors ?? []).joined(separator: ", "))
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .navigationTitle("Library Administration")
            .searchable(text: $query, prompt: "Find a work")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { dismiss() }
                }
                ToolbarItemGroup(placement: .primaryAction) {
                    Button("Refresh", systemImage: "arrow.clockwise") { Task { await reload() } }
                        .disabled(loading)
                    Button("Add Work", systemImage: "plus") { destination = .create }
                }
            }
            .task {
                books = initialBooks
                await reload()
            }
            .sheet(item: $destination, onDismiss: {
                Task { await reload() }
            }) { destination in
                WorkEditor(api: api, destination: destination, authorNames: authors, tagNames: tags)
                    #if os(macOS)
                    .frame(minWidth: 580, minHeight: 590)
                    #endif
            }
        }
    }

    private func reload() async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        do {
            async let works = api.books()
            async let authorNames = api.authorNames()
            async let tagNames = api.tagNames()
            let (newBooks, newAuthors, newTags) = try await (works, authorNames, tagNames)
            guard !Task.isCancelled else { return }
            books = newBooks.sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
            authors = newAuthors
            tags = newTags
            error = nil
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }
}

struct WorkMetadataDraft {
    var id = ""
    var title = ""
    var pageCount = "0"
    var introduction = ""
    var dropboxLink = ""
    var goodreadsID = ""
    var amazonASIN = ""
    var authors: [String] = []
    var tags: [String] = []

    init() {}

    init(_ metadata: WorkMetadata) {
        id = metadata.id
        title = metadata.title
        pageCount = String(metadata.page_count)
        introduction = metadata.introduction ?? ""
        dropboxLink = metadata.dropbox_link ?? ""
        goodreadsID = metadata.goodreads_id ?? ""
        amazonASIN = metadata.amazon_asin ?? ""
        authors = metadata.authors
        tags = metadata.tags
    }

    var metadata: WorkMetadata? {
        let identifier = id.trimmingCharacters(in: .whitespacesAndNewlines)
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let link = optionalText(dropboxLink)
        guard !identifier.isEmpty, !identifier.contains("/"), identifier != ".", identifier != "..",
              !name.isEmpty, let pages = Int(pageCount.trimmingCharacters(in: .whitespacesAndNewlines)),
              (0...Int(Int32.max)).contains(pages),
              link == nil || link.flatMap(BookEdition.dropboxDownload) != nil else { return nil }
        return WorkMetadata(id: identifier, title: name, page_count: pages,
                            goodreads_id: optionalText(goodreadsID), dropbox_link: link,
                            amazon_asin: optionalText(amazonASIN), introduction: optionalText(introduction),
                            authors: authors, tags: tags)
    }

    private func optionalText(_ text: String) -> String? {
        let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return value.isEmpty ? nil : value
    }
}

struct WorkMetadataForm: View {
    @Binding var draft: WorkMetadataDraft
    let allowIDEditing: Bool
    let authorNames: [String]
    let tagNames: [String]

    var body: some View {
        Form {
            Section("Work") {
                if allowIDEditing {
                    TextField("Work ID", text: $draft.id, prompt: Text("For example, the_old_capital"))
                } else {
                    LabeledContent("Work ID", value: draft.id)
                        .textSelection(.enabled)
                }
                TextField("Title", text: $draft.title)
                TextField("Page Count", text: $draft.pageCount)
                    #if os(iOS)
                    .keyboardType(.numberPad)
                    #endif
                TextField("Introduction", text: $draft.introduction, axis: .vertical)
                    .lineLimit(3...8)
            }
            Section("Sources") {
                TextField("Dropbox PDF Link", text: $draft.dropboxLink)
                    #if os(iOS)
                    .keyboardType(.URL)
                    #endif
                TextField("Goodreads ID", text: $draft.goodreadsID)
                TextField("Amazon ASIN", text: $draft.amazonASIN)
            }
            Section("Authors") {
                RelationshipField(values: $draft.authors, choices: authorNames, label: "Author")
            }
            Section("Hashtags") {
                RelationshipField(values: $draft.tags, choices: tagNames, label: "Hashtag")
            }
        }
        .formStyle(.grouped)
    }
}

private struct RelationshipField: View {
    @Binding var values: [String]
    let choices: [String]
    let label: String

    @State private var input = ""

    private var term: String { input.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        ForEach(values, id: \.self) { value in
            HStack {
                Text(value)
                Spacer()
                Button("Remove \(value)", systemImage: "minus.circle") {
                    values.removeAll { $0 == value }
                }
                .labelStyle(.iconOnly)
                .buttonStyle(.borderless)
            }
        }
        HStack {
            TextField("Add \(label)", text: $input).onSubmit { add(term) }
            Button("Add \(label)", systemImage: "plus.circle") { add(term) }
                .labelStyle(.iconOnly)
                .disabled(term.isEmpty)
                .buttonStyle(.borderless)
        }
        if !term.isEmpty {
            ForEach(Array(choices.lazy.filter { choice in
                choice.localizedStandardContains(term) && !values.contains(choice)
            }.prefix(6)), id: \.self) { suggestion in
                Button(suggestion) { add(suggestion) }
                    .buttonStyle(.borderless)
            }
        }
    }

    private func add(_ value: String) {
        guard !value.isEmpty, !values.contains(where: { $0.caseInsensitiveCompare(value) == .orderedSame })
        else { return }
        let canonical = choices.first { $0.caseInsensitiveCompare(value) == .orderedSame } ?? value
        values.append(canonical)
        input = ""
    }
}

private struct WorkEditor: View {
    let api: PlatoAPI
    let destination: WorkEditorDestination
    let authorNames: [String]
    let tagNames: [String]

    @Environment(\.dismiss) private var dismiss
    @State private var draft: WorkMetadataDraft?
    @State private var snapshot: WorkMetadataSnapshot?
    @State private var error: String?
    @State private var saving = false
    @State private var publishing = false

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if let error {
                    Text(error).foregroundStyle(.red).padding()
                }
                if let form = Binding($draft) {
                    WorkMetadataForm(draft: form, allowIDEditing: snapshot == nil,
                                     authorNames: authorNames, tagNames: tagNames)
                        .disabled(saving)
                } else if error == nil {
                    ProgressView("Loading work…").frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    Button("Reload Work") { Task { await reload() } }
                        .padding()
                }
            }
            .navigationTitle(snapshot == nil ? "Work Metadata" : "Edit Work")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { dismiss() }.disabled(saving)
                }
                ToolbarItemGroup(placement: .primaryAction) {
                    if let snapshot, api.server.host?.lowercased() != "imkdiread.com" {
                        Button("Publish to VPS", systemImage: "arrow.up.circle") { publishing = true }
                            .disabled(saving || draft?.metadata != snapshot.metadata)
                    }
                    Button("Save", action: save)
                        .disabled(saving || draft?.metadata == nil || draft?.metadata == snapshot?.metadata)
                }
            }
            .task { await reload() }
            .sheet(isPresented: $publishing) {
                if let snapshot {
                    PublishWorkView(metadata: snapshot.metadata, initialUsername: api.username ?? "")
                        #if os(macOS)
                        .frame(minWidth: 480, minHeight: 480)
                        #endif
                }
            }
        }
    }

    private func reload() async {
        error = nil
        switch destination {
        case .create:
            if draft == nil { draft = WorkMetadataDraft() }
        case .existing(let id):
            do {
                guard let current = try await api.metadata(id) else { throw PlatoError.server(404, "Work not found.") }
                guard !Task.isCancelled else { return }
                snapshot = current
                draft = WorkMetadataDraft(current.metadata)
            } catch {
                if !Task.isCancelled { self.error = error.localizedDescription }
            }
        }
    }

    private func save() {
        guard let metadata = draft?.metadata, !saving else { return }
        saving = true
        error = nil
        Task {
            defer { saving = false }
            do {
                let result = try await api.saveMetadata(metadata, expectedVersion: snapshot?.version)
                snapshot = result
                draft = WorkMetadataDraft(result.metadata)
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

private struct PublishWorkView: View {
    private struct Change: Identifiable {
        let name: String
        let previous: String
        let proposed: String
        var id: String { name }
    }

    let metadata: WorkMetadata
    let initialUsername: String

    @Environment(\.dismiss) private var dismiss
    @State private var username = ""
    @State private var password = ""
    @State private var destination: PlatoAPI?
    @State private var preview: WorkMetadataSnapshot?
    @State private var reviewed = false
    @State private var working = false
    @State private var published = false
    @State private var error: String?

    private var changes: [Change] {
        let current = preview?.metadata
        let fields: [(String, String?, String?)] = [
            ("Title", current?.title, metadata.title),
            ("Page Count", current.map { String($0.page_count) }, String(metadata.page_count)),
            ("Introduction", current?.introduction, metadata.introduction),
            ("Dropbox Link", current?.dropbox_link, metadata.dropbox_link),
            ("Goodreads ID", current?.goodreads_id, metadata.goodreads_id),
            ("Amazon ASIN", current?.amazon_asin, metadata.amazon_asin),
            ("Authors", current?.authors.joined(separator: ", "), metadata.authors.joined(separator: ", ")),
            ("Hashtags", current?.tags.joined(separator: ", "), metadata.tags.joined(separator: ", ")),
        ]
        return fields.compactMap { name, old, new in
            let before = old.flatMap { $0.isEmpty ? nil : $0 } ?? "None"
            let after = new.flatMap { $0.isEmpty ? nil : $0 } ?? "None"
            return before == after ? nil : Change(name: name, previous: before, proposed: after)
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Destination") {
                    LabeledContent("VPS", value: "imkdiread.com")
                    LabeledContent("Work ID", value: metadata.id)
                }
                if destination == nil {
                    Section("VPS Administrator") {
                        TextField("Username", text: $username)
                        SecureField("Password", text: $password)
                        Button("Compare Work", action: compare)
                            .disabled(username.isEmpty || password.isEmpty || working)
                    }
                } else if reviewed {
                    Section(preview == nil ? "New Work" : "Review Changes") {
                        if changes.isEmpty { Text("This work is already up to date.") }
                        ForEach(changes) { change in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(change.name).font(.headline)
                                LabeledContent("VPS", value: change.previous)
                                LabeledContent("Proposed", value: change.proposed)
                            }
                        }
                    }
                }
                if working { ProgressView() }
                if published { Text("Work published to imkdiread.com.") }
                if let error { Text(error).foregroundStyle(.red) }
            }
            .formStyle(.grouped)
            .navigationTitle("Publish Work")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { dismiss() }.disabled(working)
                }
                ToolbarItemGroup(placement: .primaryAction) {
                    if destination != nil && !published {
                        Button("Refresh Comparison") {
                            if let destination { Task { await loadPreview(using: destination) } }
                        }
                        .disabled(working)
                    }
                    Button("Publish", action: publish)
                        .disabled(!reviewed || changes.isEmpty || working || published)
                }
            }
            .onAppear { username = initialUsername }
        }
    }

    private func compare() {
        working = true
        error = nil
        Task {
            defer { working = false }
            do {
                let server = try PlatoAPI.serverURL("https://imkdiread.com")
                let signedIn = try await PlatoAPI(server: server).signIn(username: username, password: password)
                guard signedIn.isAdmin else { throw PlatoError.server(403, "Sign in with a VPS administrator account.") }
                destination = signedIn
                password = ""
                await loadPreview(using: signedIn)
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private func loadPreview(using api: PlatoAPI) async {
        reviewed = false
        working = true
        error = nil
        defer { working = false }
        do {
            preview = try await api.metadata(metadata.id)
            reviewed = true
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func publish() {
        guard let destination, reviewed, !working, !published else { return }
        working = true
        error = nil
        Task {
            defer { working = false }
            do {
                preview = try await destination.saveMetadata(metadata, expectedVersion: preview?.version)
                published = true
            } catch {
                reviewed = false
                self.error = error.localizedDescription
            }
        }
    }
}
