import SwiftUI
import WebKit

struct QuotesPanel: View {
    let api: PlatoAPI
    @Binding var book: Book
    let page: Int
    let passage: String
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
                VStack(alignment: .leading) {
                    Text(quote.quote)
                    if let page = quote.page_number {
                        Text("Page \(page)").font(.caption).foregroundStyle(.secondary)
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
            .onAppear { selectedQuote = book.quotes?.first?.id }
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
    let api: PlatoAPI
    let work: String
    let initialWord: String
    @State private var word = ""
    @State private var sources: [NativeDictionary] = []
    @State private var source = ""
    @State private var definition: DictionaryDefinition?
    @State private var entryURL: URL?
    @State private var hits: DictionaryHits?
    @State private var working = false
    @State private var error: String?

    var body: some View {
        VStack {
            HStack {
                TextField("Word or phrase", text: $word).textFieldStyle(.roundedBorder).onSubmit(search)
                Button("Look up", action: search)
                    .disabled(working || word.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(.horizontal)
            if !sources.isEmpty {
                Picker("Dictionary", selection: $source) {
                    Text("Gemini").tag("")
                    ForEach(sources) { Text($0.name).tag($0.id) }
                }
                .padding(.horizontal)
                .disabled(working)
                .onChange(of: source) { _, _ in resetResult() }
            }
            if working { ProgressView() }
            if let error { Text(error).foregroundStyle(.red).padding(.horizontal) }
            if let hits, !hits.entries.isEmpty {
                if hits.entries.count > 1 {
                    Menu("Matching entries") {
                        ForEach(hits.entries) { entry in
                            Button(entry.word) { entryURL = api.asset(hits.browserUrl + entry.file) }
                        }
                    }
                }
                if let entryURL { DictionaryWebPage(url: entryURL).id(entryURL) }
            } else if let definition {
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        Text(definition.word).font(.title2)
                        if let phonetic = definition.phonetic { Text(phonetic) }
                        if let lore = definition.lore_note { Text(lore).foregroundStyle(.secondary) }
                        ForEach(Array(definition.meanings.enumerated()), id: \.offset) { meaning in
                            Text(meaning.element.partOfSpeech).font(.headline)
                            ForEach(Array(meaning.element.definitions.enumerated()), id: \.offset) { item in
                                Text(item.element.definition)
                            }
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
                    .padding()
                }
            } else {
                Spacer()
            }
        }
        .task {
            word = initialWord.trimmingCharacters(in: .whitespacesAndNewlines)
            sources = (try? await api.dictionaries()) ?? []
        }
    }

    private func resetResult() {
        hits = nil
        entryURL = nil
        definition = nil
        error = nil
    }

    private func search() {
        let term = word.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !term.isEmpty, !working else { return }
        working = true
        resetResult()
        Task {
            defer { working = false }
            do {
                if source.isEmpty {
                    definition = try await api.lookup(work: work, word: term)
                } else {
                    let result = try await api.lookup(dictionary: source, word: term)
                    if let first = result.entries.first {
                        hits = result
                        entryURL = api.asset(result.browserUrl + first.file)
                    } else {
                        error = "No matching headwords."
                    }
                }
            } catch {
                self.error = error.localizedDescription
            }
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
