import SwiftUI
import WebKit

struct QuotesPanel: View {
    let api: PlatoAPI
    @Binding var book: Book
    let page: Int
    let passage: String
    let onConversation: (Int) -> Void
    @State private var draft = ""
    @State private var saving = false
    @State private var error: String?

    var body: some View {
        VStack {
            TextField("New quote", text: $draft, axis: .vertical)
                .textFieldStyle(.roundedBorder)
                .padding(.horizontal)
            Button("Save quote on page \(page)") {
                let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !text.isEmpty, !saving else { return }
                saving = true
                error = nil
                Task {
                    defer { saving = false }
                    do {
                        let saved = try await api.addQuote(work: book.id, text: text, page: page)
                        book.quotes = [saved] + (book.quotes ?? [])
                        draft = ""
                    } catch {
                        self.error = error.localizedDescription
                    }
                }
            }
            .disabled(saving || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            if let error { Text(error).foregroundStyle(.red) }
            List(book.quotes ?? []) { quote in
                VStack(alignment: .leading, spacing: 6) {
                    Text(quote.quote).textSelection(.enabled)
                    HStack {
                        if let page = quote.page_number {
                            Text("Page \(page)").font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Button("Conversation", systemImage: "bubble.left") { onConversation(quote.id) }
                            .labelStyle(.iconOnly)
                            .buttonStyle(.borderless)
                    }
                }
            }
            .refreshable {
                do { book = try await api.book(book.id) }
                catch { self.error = error.localizedDescription }
            }
        }
        .onAppear { draft = passage }
    }
}

struct ConversationsPanel: View {
    let api: PlatoAPI
    let book: Book
    let initialQuoteID: Int?
    @State private var selectedQuote: Int?
    @State private var messages: [ReadingMessage] = []
    @State private var draft = ""
    @State private var working = false
    @State private var sending = false
    @State private var error: String?

    var body: some View {
        if (book.quotes ?? []).isEmpty {
            ContentUnavailableView {
                Label("Save a quote first", systemImage: "quote.bubble")
            } description: {
                Text("Start a conversation from one of this book's quotes.")
            }
        } else {
            VStack {
                Picker("Quote", selection: $selectedQuote) {
                    ForEach(book.quotes ?? []) { quote in
                        Text(quote.quote).tag(Optional(quote.id))
                    }
                }
                .disabled(sending)
                .padding(.horizontal)
                if let error { Text(error).foregroundStyle(.red).padding(.horizontal) }
                List(messages) { message in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(message.role == "user" ? "You" : "Plato").font(.caption)
                            .foregroundStyle(.secondary)
                        ForEach(Array((message.quoted_texts ?? []).enumerated()), id: \.offset) { item in
                            Text(item.element).padding(8).background(.quaternary, in: RoundedRectangle(cornerRadius: 8))
                        }
                        if !message.content.isEmpty { Text(message.content).textSelection(.enabled) }
                    }
                }
                HStack {
                    TextField("Ask about this quote", text: $draft, axis: .vertical)
                        .textFieldStyle(.roundedBorder)
                    Button("Send", systemImage: "arrow.up", action: send)
                        .disabled(working || sending || selectedQuote == nil
                            || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                .padding()
            }
            .onAppear { selectedQuote = initialQuoteID ?? book.quotes?.first?.id }
            .task(id: selectedQuote) { await loadConversation() }
        }
    }

    private func loadConversation() async {
        guard let selectedQuote else { return }
        working = true
        messages = []
        error = nil
        defer { if !Task.isCancelled { working = false } }
        do {
            let reply = try await api.conversation(quote: selectedQuote)
            if !Task.isCancelled { messages = reply }
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }

    private func send() {
        let message = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let selectedQuote, !message.isEmpty, !sending, !working else { return }
        sending = true
        error = nil
        Task {
            defer { sending = false }
            do {
                messages += try await api.send(work: book.id, quote: selectedQuote, message: message)
                if draft == message { draft = "" }
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

struct DictionaryPanel: View {
    private struct OpenEntry {
        let dictionary: String
        let value: DictionaryEntry
    }

    let api: PlatoAPI
    let work: String
    let initialWord: String

    @State private var word = ""
    @State private var dictionaries: [NativeDictionary] = []
    @State private var savedWords: [SavedVocabulary] = []
    @State private var source = ""
    @State private var page: URL?
    @State private var openEntry: OpenEntry?
    @State private var openSavedWord: SavedVocabulary?
    @State private var groups: [DictionarySearchGroup] = []
    @State private var lookupTerm = ""
    @State private var working = false
    @State private var saving = false
    @State private var error: String?

    private var query: String { word.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var matches: [SavedVocabulary] {
        query.isEmpty ? savedWords : savedWords.filter { $0.title.localizedStandardContains(query) }
    }
    private var selectedDictionary: NativeDictionary? { dictionaries.first { $0.id == source } }
    private var visibleGroups: [DictionarySearchGroup] { lookupTerm == query ? groups : [] }

    var body: some View {
        VStack(spacing: 8) {
            VStack(spacing: 8) {
                TextField("Word or phrase", text: $word)
                    .textFieldStyle(.roundedBorder)
                Picker("Dictionary", selection: $source) {
                    Text("Book Vocabulary").tag("")
                    ForEach(dictionaries) { Text($0.name).tag($0.id) }
                }
            }
            .padding(.horizontal)
            if let error { Text(error).foregroundStyle(.red).font(.callout).padding(.horizontal) }
            if working { ProgressView() }
            List {
                if source.isEmpty || !query.isEmpty {
                    Section("Saved Words") {
                        if matches.isEmpty {
                            Text(query.isEmpty ? "Bookmark words for this book." : "No saved words match.")
                                .foregroundStyle(.secondary)
                        }
                        ForEach(matches) { item in
                            Button(item.title) { showSavedWord(item) }.buttonStyle(.plain)
                        }
                    }
                }
                if query.isEmpty, let selectedDictionary {
                    Section("Appendices") {
                        OutlineGroup(selectedDictionary.appendices, children: \.children) { item in
                            if let file = item.file {
                                Button(item.name) { showAppendix(file, in: selectedDictionary) }
                                    .buttonStyle(.plain)
                            } else {
                                Text(item.name).font(.callout)
                            }
                        }
                    }
                } else {
                    ForEach(visibleGroups) { group in
                        Section(dictionaries.first { $0.id == group.id }?.name ?? group.id) {
                            ForEach(group.entries) { entry in
                                Button(displayWord(entry.word)) { show(entry, in: group) }
                                    .buttonStyle(.plain)
                            }
                        }
                    }
                }
            }
            .frame(maxHeight: page == nil && openSavedWord == nil ? .infinity : 228)
            if let word = openSavedWord {
                savedWordHeader(word)
            } else if let entry = openEntry {
                let saved = savedWords.first { $0.word.caseInsensitiveCompare(displayWord(entry.value.word)) == .orderedSame }
                HStack {
                    Text(displayWord(entry.value.word)).font(.headline)
                    Spacer()
                    Button(saved == nil ? "Bookmark Word" : "Remove Bookmark",
                           systemImage: saved == nil ? "bookmark" : "bookmark.fill") {
                        Task { await toggleBookmark(entry, saved: saved) }
                    }
                    .labelStyle(.iconOnly)
                    .disabled(saving)
                }
                .padding(.horizontal)
            }
            if let page {
                DictionaryWebPage(url: page).id(page)
            } else if let word = openSavedWord {
                fallback(word)
            }
        }
        .task {
            if !initialWord.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && initialWord.count <= 200 {
                word = initialWord
            }
            do {
                async let catalog = api.dictionaries()
                async let vocabulary = api.vocabulary(work: work)
                let (volumes, words) = try await (catalog, vocabulary)
                guard !Task.isCancelled else { return }
                dictionaries = volumes
                savedWords = words
            } catch {
                if !Task.isCancelled { self.error = error.localizedDescription }
            }
        }
        .onChange(of: source) { _, _ in
            page = nil
            openEntry = nil
            openSavedWord = nil
        }
        .task(id: query) { await search(query) }
    }

    private func displayWord(_ value: String) -> String {
        value.replacingOccurrences(of: "|", with: "").replacingOccurrences(of: "·", with: "")
    }

    private func show(_ entry: DictionaryEntry, in group: DictionarySearchGroup) {
        openSavedWord = nil
        openEntry = OpenEntry(dictionary: group.id, value: entry)
        page = api.asset(group.browserUrl + entry.file)
    }

    private func showAppendix(_ path: String, in dictionary: NativeDictionary) {
        openSavedWord = nil
        openEntry = nil
        page = api.asset(dictionary.browserUrl + path)
    }

    private func references(for word: SavedVocabulary) -> [SavedVocabulary.WordData.Entry] {
        (word.word_data?.dictionary_entries ?? []).filter { reference in
            reference.file.range(of: #"^[0-9]{6}\.xhtml$"#, options: .regularExpression) != nil
                && dictionaries.contains { $0.id == reference.dictionary }
        }
    }

    private func showSavedWord(_ word: SavedVocabulary) {
        openEntry = nil
        openSavedWord = word
        page = nil
        if let reference = references(for: word).first { show(reference) }
    }

    private func show(_ reference: SavedVocabulary.WordData.Entry) {
        if let source = dictionaries.first(where: { $0.id == reference.dictionary }) {
            page = api.asset(source.browserUrl + reference.file)
        }
    }

    private func savedWordHeader(_ word: SavedVocabulary) -> some View {
        let references = references(for: word)
        return HStack {
            Text(word.title).font(.headline)
            Spacer()
            if references.count > 1 {
                Menu("Source") {
                    ForEach(references, id: \.self) { reference in
                        Button(dictionaries.first { $0.id == reference.dictionary }?.name ?? reference.dictionary) {
                            show(reference)
                        }
                    }
                }
            }
            Button("Remove Bookmark", systemImage: "bookmark.fill") {
                Task { await removeBookmark(word) }
            }
            .labelStyle(.iconOnly)
            .disabled(saving)
        }
        .padding(.horizontal)
    }

    private func fallback(_ word: SavedVocabulary) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                if let phonetic = word.word_data?.phonetic { Text(phonetic).foregroundStyle(.secondary) }
                ForEach(Array((word.word_data?.meanings ?? []).enumerated()), id: \.offset) { item in
                    if !item.element.partOfSpeech.isEmpty { Text(item.element.partOfSpeech).font(.headline) }
                    ForEach(Array(item.element.definitions.enumerated()), id: \.offset) { definition in
                        Text(definition.element.definition)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .textSelection(.enabled)
            .padding()
        }
    }

    private func search(_ term: String) async {
        guard !term.isEmpty else {
            working = false
            lookupTerm = ""
            groups = []
            return
        }
        working = true
        defer { if !Task.isCancelled { working = false } }
        do {
            try await Task.sleep(for: .milliseconds(220))
            let results = try await api.dictionarySearch(word: term)
            guard !Task.isCancelled else { return }
            lookupTerm = term
            groups = results
            error = nil
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }

    private func toggleBookmark(_ entry: OpenEntry, saved: SavedVocabulary?) async {
        if let saved {
            await removeBookmark(saved)
            return
        }
        guard !saving else { return }
        saving = true
        defer { saving = false }
        do {
            try await api.saveVocabulary(work: work, dictionary: entry.dictionary, entry: entry.value)
            savedWords = try await api.vocabulary(work: work)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func removeBookmark(_ word: SavedVocabulary) async {
        guard !saving else { return }
        saving = true
        defer { saving = false }
        do {
            try await api.removeVocabulary(work: work, id: word.id)
            savedWords.removeAll { $0.id == word.id }
            if openSavedWord?.id == word.id {
                openSavedWord = nil
                page = nil
            }
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct DictionaryWebPage {
    let url: URL

    final class Navigation: NSObject, WKNavigationDelegate {
        let origin: URL
        init(origin: URL) { self.origin = origin }
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard let url = action.request.url,
                  url.scheme == origin.scheme, url.host == origin.host, url.port == origin.port,
                  url.path.hasPrefix("/api/dictionaries/assets/") else { return .cancel }
            return .allow
        }
    }

    func makeCoordinator() -> Navigation { Navigation(origin: url) }
    func makeView(_ delegate: Navigation) -> WKWebView {
        let view = WKWebView()
        view.navigationDelegate = delegate
        view.load(URLRequest(url: url))
        return view
    }
}

#if os(macOS)
extension DictionaryWebPage: NSViewRepresentable {
    func makeNSView(context: Context) -> WKWebView { makeView(context.coordinator) }
    func updateNSView(_ view: WKWebView, context: Context) {}
}
#else
extension DictionaryWebPage: UIViewRepresentable {
    func makeUIView(context: Context) -> WKWebView { makeView(context.coordinator) }
    func updateUIView(_ view: WKWebView, context: Context) {}
}
#endif
