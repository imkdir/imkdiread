import PDFKit
import SwiftUI

enum ReadingCompanion: String, Identifiable {
    case quotes = "Quotes", conversations = "Conversations", dictionary = "Dictionary"
    var id: Self { self }
}

struct ReaderView: View {
    let api: PlatoAPI
    @State var book: Book
    @State private var editionID: BookEdition.ID?
    @State private var file: URL?
    @State private var page = 1
    @State private var passage = ""
    @State private var loading = false
    @State private var error: String?
    @State private var savedPage: Int?
    @State private var companion: ReadingCompanion?

    var body: some View {
        VStack {
            if !book.editions.isEmpty {
                Picker("Edition", selection: $editionID) {
                    ForEach(book.editions) { Text($0.title).tag(Optional($0.id)) }
                }
                .padding(.horizontal)
            }
            if let error { Text(error).foregroundStyle(.red).padding(.horizontal) }
            if let file {
                PDFCanvas(file: file, startPage: book.current_page ?? 1, page: $page, passage: $passage)
                    .id(file)
            } else if loading {
                ProgressView("Opening book…").frame(maxHeight: .infinity)
            } else {
                ContentUnavailableView("No PDF open", systemImage: "doc")
            }
        }
        .navigationTitle(book.title)
        .toolbar {
            Button("Quotes", systemImage: "quote.bubble") { companion = .quotes }
            Button("Conversations", systemImage: "bubble.left.and.bubble.right") { companion = .conversations }
            Button("Dictionary", systemImage: "character.book.closed") { companion = .dictionary }
            Button(savedPage == page ? "Page saved" : "Save page", systemImage: "bookmark") {
                let current = page
                Task {
                    do {
                        try await api.savePage(work: book.id, page: current)
                        savedPage = current
                    } catch {
                        self.error = error.localizedDescription
                    }
                }
            }
            .disabled(file == nil || savedPage == page)
        }
        .sheet(item: $companion) { companion in
            NavigationStack {
                Group {
                    switch companion {
                    case .quotes:
                        QuotesPanel(api: api, book: $book, page: page, passage: passage)
                    case .conversations:
                        ConversationsPanel(api: api, book: book)
                    case .dictionary:
                        DictionaryPanel(api: api, work: book.id, initialWord: passage)
                    }
                }
                .navigationTitle(companion.rawValue)
                .toolbar { Button("Done") { self.companion = nil } }
            }
            #if os(macOS)
            .frame(minWidth: 500, minHeight: 440)
            #endif
        }
        .task {
            if let latest = try? await api.book(book.id), !Task.isCancelled { book = latest }
            guard !Task.isCancelled else { return }
            editionID = book.editions.first?.id
            savedPage = book.current_page
        }
        .task(id: editionID) { await openEdition() }
    }

    private func openEdition() async {
        file = nil
        passage = ""
        error = nil
        guard let edition = book.editions.first(where: { $0.id == editionID }) else { return }
        loading = true
        defer { if !Task.isCancelled { loading = false } }
        do {
            let url = try await api.download(edition)
            guard !Task.isCancelled else { return }
            guard PDFDocument(url: url) != nil else { throw PlatoError.invalidFile }
            page = book.current_page ?? 1
            file = url
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }
}

struct PDFCanvas {
    let file: URL
    let startPage: Int
    @Binding var page: Int
    @Binding var passage: String

    final class Coordinator {
        var observers: [NSObjectProtocol] = []
        deinit { observers.forEach(NotificationCenter.default.removeObserver) }
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeView(_ coordinator: Coordinator) -> PDFView {
        let view = PDFView()
        view.autoScales = true
        view.displayMode = .singlePageContinuous
        view.document = PDFDocument(url: file)
        if let document = view.document, document.pageCount > 0,
           let initial = document.page(at: min(max(0, startPage - 1), document.pageCount - 1)) {
            view.go(to: initial)
        }
        coordinator.observers = [
            NotificationCenter.default.addObserver(forName: .PDFViewPageChanged, object: view, queue: .main) {
                [weak view] _ in
                if let view, let current = view.currentPage, let document = view.document {
                    page = document.index(for: current) + 1
                }
            },
            NotificationCenter.default.addObserver(forName: .PDFViewSelectionChanged, object: view, queue: .main) {
                [weak view] _ in passage = view?.currentSelection?.string ?? ""
            }
        ]
        return view
    }
}

#if os(macOS)
extension PDFCanvas: NSViewRepresentable {
    func makeNSView(context: Context) -> PDFView { makeView(context.coordinator) }
    func updateNSView(_ view: PDFView, context: Context) {}
}
#else
extension PDFCanvas: UIViewRepresentable {
    func makeUIView(context: Context) -> PDFView { makeView(context.coordinator) }
    func updateUIView(_ view: PDFView, context: Context) {}
}
#endif
