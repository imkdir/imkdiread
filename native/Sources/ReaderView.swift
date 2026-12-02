import PDFKit
import SwiftUI

enum ReadingInspector: String, CaseIterable, Identifiable {
    case bookInfo = "Book Info"
    case quotes = "Quotes"
    case conversations = "Conversations"
    case dictionary = "Dictionary"

    var id: Self { self }

    var symbol: String {
        switch self {
        case .bookInfo: "book"
        case .quotes: "quote.bubble"
        case .conversations: "bubble.left.and.bubble.right"
        case .dictionary: "character.book.closed"
        }
    }
}

struct ReaderView: View {
    let api: PlatoAPI
    @State var book: Book
    let onBookChange: (Book) -> Void

    @State private var editionID: BookEdition.ID?
    @State private var file: URL?
    @State private var page = 1
    @State private var passage = ""
    @State private var loading = false
    @State private var error: String?
    @State private var savedPage: Int?
    @State private var savingPage = false
    @State private var inspector: ReadingInspector = .bookInfo
    @State private var inspectorOpen = false
    @State private var focusEnabled = false
    @State private var conversationQuoteID: Int?
    @AppStorage("plato.reader.focusPosition") private var focusPosition = 0.5
    @AppStorage("plato.reader.focusOpacity") private var focusOpacity = 0.62

    var body: some View {
        VStack(spacing: 0) {
            if let error {
                Text(error).foregroundStyle(.red).padding(8)
            }
            if let file {
                PDFCanvas(file: file, startPage: book.current_page ?? 1, page: $page, passage: $passage)
                    .id(file)
                    .overlay {
                        if focusEnabled {
                            ReaderFocusGuide(position: $focusPosition, opacity: focusOpacity)
                        }
                    }
            } else if loading {
                ProgressView("Opening book…").frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ContentUnavailableView("No PDF Available", systemImage: "doc")
            }
        }
        .navigationTitle(book.title)
        .toolbar {
            ToolbarItem(placement: .principal) {
                Button { focusEnabled.toggle() } label: {
                    Label("Focus Guide", systemImage: focusEnabled ? "viewfinder.circle.fill" : "viewfinder")
                }
                .disabled(file == nil)
                .help("Focus Guide")
                .accessibilityValue(focusEnabled ? "On" : "Off")
                .contextMenu {
                    Button("Lighter Mask") { focusOpacity = max(0.1, focusOpacity - 0.1) }
                    Button("Darker Mask") { focusOpacity = min(0.9, focusOpacity + 0.1) }
                    Button("Reset Focus Guide") { focusPosition = 0.5; focusOpacity = 0.62 }
                }
            }
            ToolbarItemGroup(placement: .primaryAction) {
                ForEach(ReadingInspector.allCases) { item in
                    Button { selectInspector(item) } label: {
                        Label(item.rawValue, systemImage: item.symbol)
                    }
                    .labelStyle(.iconOnly)
                    .help(item.rawValue)
                    .accessibilityAddTraits(inspectorOpen && inspector == item ? .isSelected : [])
                }
            }
        }
        .inspector(isPresented: $inspectorOpen) {
            VStack(spacing: 8) {
                HStack {
                    Text(inspector.rawValue).font(.headline)
                    Spacer()
                    Button("Close Inspector", systemImage: "xmark") { inspectorOpen = false }
                        .labelStyle(.iconOnly)
                        .buttonStyle(.plain)
                }
                .padding([.horizontal, .top])
                inspectorContent
            }
            .inspectorColumnWidth(min: 280, ideal: 358, max: 560)
        }
        .task {
            await refreshBook()
            guard !Task.isCancelled else { return }
            editionID = book.editions.first?.id
            savedPage = book.current_page
        }
        .task(id: editionID) { await openEdition() }
    }

    @ViewBuilder
    private var inspectorContent: some View {
        switch inspector {
        case .bookInfo:
            BookInfoInspector(
                api: api, book: book, editionID: $editionID, visiblePage: file == nil ? nil : page,
                savedPage: savedPage, savingPage: savingPage,
                onSavePage: savePage, onAction: setAction
            )
        case .quotes:
            QuotesPanel(api: api, book: $book, page: page, passage: passage) { id in
                conversationQuoteID = id
                selectInspector(.conversations)
            }
        case .conversations:
            ConversationsPanel(api: api, book: book, initialQuoteID: conversationQuoteID)
        case .dictionary:
            DictionaryPanel(api: api, work: book.id, initialWord: passage)
        }
    }

    private func selectInspector(_ item: ReadingInspector) {
        if inspectorOpen && inspector == item {
            inspectorOpen = false
        } else {
            inspector = item
            inspectorOpen = true
        }
    }

    private func refreshBook() async {
        do {
            let latest = try await api.book(book.id)
            guard !Task.isCancelled else { return }
            book = latest
            onBookChange(latest)
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }

    private func savePage() {
        let current = page
        guard !savingPage, file != nil, current != savedPage else { return }
        savingPage = true
        Task {
            defer { savingPage = false }
            do {
                try await api.savePage(work: book.id, page: current)
                savedPage = current
                await refreshBook()
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private func setAction(_ action: String, value: Bool) async {
        do {
            try await api.setBookAction(action, value: value, work: book.id)
            await refreshBook()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func openEdition() async {
        file = nil
        passage = ""
        error = nil
        guard let edition = book.editions.first(where: { $0.id == editionID }) else {
            loading = false
            return
        }
        loading = true
        defer { if !Task.isCancelled { loading = false } }
        do {
            let url = try await api.download(edition)
            guard !Task.isCancelled else { return }
            guard PDFDocument(url: url) != nil else { throw PlatoError.invalidFile }
            page = max(book.current_page ?? 1, 1)
            file = url
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }
}

private struct BookInfoInspector: View {
    let api: PlatoAPI
    let book: Book
    @Binding var editionID: String?
    let visiblePage: Int?
    let savedPage: Int?
    let savingPage: Bool
    let onSavePage: () -> Void
    let onAction: (String, Bool) async -> Void

    @State private var selectedAuthor: String?
    @State private var changingAction = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                cover.frame(height: 260)
                Text(book.title).font(.title2)
                HStack {
                    let finished = book.read?.value == true
                    let liked = book.liked?.value == true
                    let shelved = book.shelved?.value == true
                    action("Finished", active: finished, key: "read") {
                        BookStatusIcon(mark: .finished, active: finished)
                    }
                    action("Like", active: liked, key: "liked") {
                        Image(systemName: liked ? "heart.fill" : "heart")
                    }
                    action("Shelve", active: shelved, key: "shelved") {
                        BookStatusIcon(mark: .later, active: shelved)
                    }
                }
                if let total = book.page_count, total > 0 {
                    ProgressView(value: Double(min(savedPage ?? 0, total)), total: Double(total)) {
                        Text("Reading Progress")
                    } currentValueLabel: {
                        Text("\(savedPage ?? 0) / \(total)").monospacedDigit()
                    }
                }
                if let visiblePage {
                    Button("Save Page \(visiblePage)", systemImage: "bookmark") { onSavePage() }
                        .disabled(savingPage || savedPage == visiblePage)
                }
                if let authors = book.authors, !authors.isEmpty {
                    Menu("Authors") {
                        Button("Book Introduction") { selectedAuthor = nil }
                        ForEach(authors, id: \.self) { author in
                            Button(author) { selectedAuthor = author }
                        }
                    }
                    Text(authors.joined(separator: ", ")).font(.headline)
                }
                if let tags = book.tags, !tags.isEmpty {
                    Text(tags.map { "#" + tagLabel($0) }.joined(separator: "  "))
                        .font(.callout).foregroundStyle(.secondary)
                }
                if let selectedAuthor {
                    if let quote = book.author_quotes?[selectedAuthor] {
                        Text(quote.text).italic()
                        Text(quote.source).font(.caption).foregroundStyle(.secondary)
                    }
                    if let bio = book.author_bios?[selectedAuthor] { Text(bio) }
                } else if let intro = book.introduction, !intro.isEmpty {
                    Text(intro).textSelection(.enabled)
                }
                if book.editions.count > 1 {
                    Picker("Edition", selection: $editionID) {
                        ForEach(book.editions) { Text($0.title).tag(Optional($0.id)) }
                    }
                }
            }
            .padding()
        }
    }

    private var cover: some View {
        Group {
            if let selectedAuthor, let url = api.asset(book.author_avatars?[selectedAuthor]) {
                AsyncImage(url: url) { image in
                    image.resizable().scaledToFit()
                } placeholder: {
                    ProgressView()
                }
            } else {
                BookCover(api: api, book: book)
            }
        }
    }

    private func action<Icon: View>(
        _ title: String, active: Bool, key: String, @ViewBuilder icon: () -> Icon
    ) -> some View {
        Button {
            changingAction = true
            Task {
                defer { changingAction = false }
                await onAction(key, !active)
            }
        } label: {
            Label { Text(title) } icon: { icon() }
        }
        .disabled(changingAction)
        .accessibilityAddTraits(active ? .isSelected : [])
    }
}

private struct ReaderFocusGuide: View {
    @Binding var position: Double
    let opacity: Double

    var body: some View {
        GeometryReader { proxy in
            let band = max(48, proxy.size.height * 0.26)
            let range = max(1, proxy.size.height - band)
            let top = range * min(1, max(0, position))
            VStack(spacing: 0) {
                Color.black.opacity(opacity).frame(height: top)
                Color.clear.frame(height: band)
                Color.black.opacity(opacity)
            }
            .allowsHitTesting(false)
            .overlay(alignment: .topTrailing) {
                Capsule()
                    .fill(.white.opacity(0.7))
                    .frame(width: 26, height: 5)
                    .frame(width: 42, height: 34)
                    .contentShape(Rectangle())
                    .offset(y: top + band / 2 - 17)
                    .gesture(DragGesture(minimumDistance: 0, coordinateSpace: .named("focus-guide")).onChanged { drag in
                        position = min(1, max(0, (drag.location.y - band / 2) / range))
                    })
                    .accessibilityLabel("Move Focus Guide")
                    .accessibilityAdjustableAction { direction in
                        switch direction {
                        case .increment: position = min(1, position + 0.05)
                        case .decrement: position = max(0, position - 0.05)
                        @unknown default: break
                        }
                    }
            }
            .coordinateSpace(name: "focus-guide")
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

private struct BookStatusIcon: View {
    enum Mark {
        case finished, later
    }

    let mark: Mark
    let active: Bool

    private var tint: Color {
        active ? (mark == .finished ? .green : .blue) : .secondary
    }

    var body: some View {
        ZStack {
            Circle()
                .fill(active ? tint : .clear)
            Circle()
                .strokeBorder(tint, lineWidth: 1.5)
            Path { path in
                let points: (CGPoint, CGPoint, CGPoint) = mark == .finished
                    ? (.init(x: 6.5, y: 11), .init(x: 9.5, y: 14), .init(x: 15.5, y: 8))
                    : (.init(x: 11, y: 5.5), .init(x: 11, y: 11), .init(x: 15.5, y: 13.5))
                path.move(to: points.0)
                path.addLine(to: points.1)
                path.addLine(to: points.2)
            }
            .stroke(active ? Color.white : tint, style: StrokeStyle(lineWidth: 1.6, lineCap: .round, lineJoin: .round))
        }
        .frame(width: 22, height: 22)
    }
}
