import PDFKit
import Observation
import SwiftUI

struct SourceLibraryView: View {
    let store: SourceLibraryStore
    let books: [SourceMedia]
    @Binding var coverMode: Bool
    let open: (SourceMedia) -> Void
    let manageSources: () -> Void

    var body: some View {
        Group {
            if books.isEmpty {
                if store.scanning {
                    ProgressView("Looking for books…")
                } else {
                    ContentUnavailableView {
                        Label("No Books", systemImage: "books.vertical")
                    } description: {
                        Text(store.sources.isEmpty ? "Connect a folder to add PDFs to your library." : "No PDFs match this view.")
                    } actions: {
                        Button("Sources", action: manageSources)
                    }
                }
            } else if coverMode {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), spacing: 18)], spacing: 22) {
                        ForEach(books) { book in
                            Button { open(book) } label: {
                                VStack(alignment: .leading, spacing: 8) {
                                    RoundedRectangle(cornerRadius: 12).fill(.secondary.opacity(0.11))
                                        .overlay {
                                            Image(systemName: "book.closed.fill")
                                                .font(.system(size: 36)).foregroundStyle(.secondary)
                                        }
                                        .frame(height: 152)
                                    MediaTitle(item: book)
                                }
                                .frame(maxHeight: .infinity, alignment: .top)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding()
                }
                .refreshable { await store.refresh() }
            } else {
                List(books) { book in
                    Button { open(book) } label: {
                        Label {
                            MediaTitle(item: book)
                        } icon: {
                            Image(systemName: "book.closed")
                        }
                    }
                    .buttonStyle(.plain)
                }
                .refreshable { await store.refresh() }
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

private struct MediaTitle: View {
    let item: SourceMedia

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(item.title).font(.headline).lineLimit(2)
            Text(item.source.name).font(.caption).foregroundStyle(.secondary).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }
}

struct SourcePhotoAlbum: View {
    let store: SourceLibraryStore
    let manageSources: () -> Void
    var standaloneMac = false
    @State private var selected: SourceMedia?

    var body: some View {
        Group {
            if store.photos.isEmpty {
                if store.scanning {
                    ProgressView("Looking for photos…")
                } else {
                    ContentUnavailableView {
                        Label("No Photos", systemImage: "photo.on.rectangle")
                    } description: {
                        Text("Images in your connected folders appear here.")
                    } actions: {
                        Button(standaloneMac ? "Locations" : "Sources", action: manageSources)
                    }
                }
            } else if standaloneMac {
                photoGrid
            } else {
                photoGrid.refreshable { await store.refresh() }
            }
        }
        .navigationTitle("Photo Album")
        .sheet(item: $selected) { photo in
            VStack(spacing: 0) {
                HStack {
                    Text(photo.title).font(.headline).lineLimit(1)
                    Spacer()
                    Button("Done") { selected = nil }
                }
                .padding()
                SourcePhoto(item: photo, pixels: 2200, crop: false)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            #if os(macOS)
            .frame(minWidth: 540, minHeight: 420)
            #endif
        }
    }

    private var photoGrid: some View {
        ScrollView {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 138), spacing: 10)], spacing: 10) {
                ForEach(store.photos) { photo in
                    Button { selected = photo } label: {
                        SourcePhoto(item: photo, pixels: 324, crop: true)
                            .frame(height: 138)
                            .frame(maxWidth: .infinity)
                            .clipped()
                            .clipShape(.rect(cornerRadius: 8))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(photo.title)
                }
            }
            .padding()
        }
        #if os(macOS)
        .platoMacCollectionScrollEdge()
        #endif
    }
}

private struct SourcePhoto: View {
    let item: SourceMedia
    let pixels: Int
    let crop: Bool
    @State private var image: CGImage?
    @State private var failed = false

    var body: some View {
        GeometryReader { geometry in
            ZStack {
                Rectangle().fill(.secondary.opacity(0.12))
                if let image {
                    Image(decorative: image, scale: 1)
                        .resizable()
                        .aspectRatio(contentMode: crop ? .fill : .fit)
                        .frame(width: geometry.size.width, height: geometry.size.height)
                        .clipped()
                } else if failed {
                    Image(systemName: "photo.badge.exclamationmark").foregroundStyle(.secondary)
                        .accessibilityLabel("Photo unavailable")
                } else {
                    ProgressView()
                }
            }
        }
        .task(id: item) {
            do {
                let thumbnail = try await item.source.thumbnail(item.path, pixels: pixels)
                guard !Task.isCancelled else { return }
                image = thumbnail
                failed = false
            } catch {
                if !Task.isCancelled { failed = true }
            }
        }
    }
}

/// The same reader state drives either SwiftUI's legacy toolbar/inspector or the
/// Mac window's native AppKit chrome. File, selection and quote ownership stay here.
@MainActor @Observable
final class SourcePDFReaderSession {
    var file: TemporaryMedia?
    var page = 1
    var total = 0
    var passage = ""
    var error: String?
    var focusEnabled = false
    var quotesOpen = false
    var draftQuote = ""

    func toggleQuotes() {
        if draftQuote.isEmpty { draftQuote = passage }
        quotesOpen.toggle()
    }

    func open(_ item: SourceMedia, store: SourceLibraryStore) async {
        file = nil
        total = 0
        error = nil
        do {
            let opened = try await item.source.open(item.path)
            guard !Task.isCancelled else { return }
            guard let pdf = PDFDocument(url: opened.url), pdf.pageCount > 0 else { throw PlatoError.invalidFile }
            total = pdf.pageCount
            page = min(store.reading(item).page, total)
            file = opened
            store.recordReading(item, page: page, total: total)
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }
}

@MainActor
struct SourcePDFReader: View {
    let item: SourceMedia
    let store: SourceLibraryStore
    @State private var session = SourcePDFReaderSession()

    var body: some View {
        @Bindable var session = session
        SourcePDFReaderSurface(item: item, store: store, session: session)
            .navigationTitle(item.title)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    Button("Focus Guide", systemImage: session.focusEnabled ? "viewfinder.circle.fill" : "viewfinder") {
                        session.focusEnabled.toggle()
                    }
                    .disabled(session.file == nil)
                }
                ToolbarItemGroup(placement: .primaryAction) {
                    if session.total > 0 {
                        Text("\(session.page) / \(session.total)").monospacedDigit().foregroundStyle(.secondary)
                    }
                    Button("Quotes", systemImage: "quote.bubble", action: session.toggleQuotes)
                        .labelStyle(.iconOnly)
                        .disabled(session.file == nil)
                }
            }
            .inspector(isPresented: $session.quotesOpen) {
                SourcePDFQuotes(item: item, store: store, session: session)
                    .inspectorColumnWidth(min: 280, ideal: 340, max: 480)
            }
    }
}

/// Rendering and reading lifecycle are shared; the shell does not recreate a reader.
@MainActor
struct SourcePDFReaderSurface: View {
    let item: SourceMedia
    let store: SourceLibraryStore
    @Bindable var session: SourcePDFReaderSession
    @AppStorage("plato.reader.focusPosition") private var focusPosition = 0.5
    @AppStorage("plato.reader.focusOpacity") private var focusOpacity = 0.62

    var body: some View {
        Group {
            if let file = session.file {
                PDFCanvas(file: file.url, startPage: session.page, page: $session.page, passage: $session.passage)
                    .overlay {
                        if session.focusEnabled {
                            ReaderFocusGuide(position: $focusPosition, opacity: focusOpacity)
                        }
                    }
            } else if let error = session.error {
                ContentUnavailableView("Couldn’t Open PDF", systemImage: "doc.badge.exclamationmark", description: Text(error))
            } else {
                ProgressView("Opening book…")
            }
        }
        .onChange(of: session.page) { _, value in
            if session.file != nil && session.total > 0 {
                store.recordReading(item, page: value, total: session.total)
            }
        }
        .task(id: item) { await session.open(item, store: store) }
    }
}

@MainActor
struct SourcePDFQuotes: View {
    let item: SourceMedia
    let store: SourceLibraryStore
    @Bindable var session: SourcePDFReaderSession

    var body: some View {
        Form {
            Section("Add Quote") {
                TextEditor(text: $session.draftQuote).frame(minHeight: 72)
                if !session.passage.isEmpty && session.passage != session.draftQuote {
                    Button("Use Selection") { session.draftQuote = session.passage }
                }
                Button("Save Quote") {
                    store.addQuote(session.draftQuote, page: session.page, to: item)
                    session.draftQuote = ""
                }
                .disabled(session.draftQuote.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            Section("Saved Quotes") {
                ForEach(store.reading(item).quotes) { quote in
                    VStack(alignment: .leading, spacing: 5) {
                        Text(quote.text).textSelection(.enabled)
                        Text("Page \(quote.page)").font(.caption).foregroundStyle(.secondary)
                    }
                    .contextMenu {
                        Button("Delete Quote", role: .destructive) { store.removeQuote(quote, from: item) }
                    }
                }
            }
        }
        .formStyle(.grouped)
    }
}
