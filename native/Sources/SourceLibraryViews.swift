import PDFKit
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
                        Button("Sources", action: manageSources)
                    }
                }
            } else {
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
                .refreshable { await store.refresh() }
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

struct SourcePDFReader: View {
    let item: SourceMedia
    let store: SourceLibraryStore

    @State private var file: TemporaryMedia?
    @State private var page = 1
    @State private var total = 0
    @State private var passage = ""
    @State private var error: String?
    @State private var focusEnabled = false
    @State private var quotesOpen = false
    @State private var draftQuote = ""
    @AppStorage("plato.reader.focusPosition") private var focusPosition = 0.5
    @AppStorage("plato.reader.focusOpacity") private var focusOpacity = 0.62

    var body: some View {
        Group {
            if let file {
                PDFCanvas(file: file.url, startPage: page, page: $page, passage: $passage)
                    .overlay {
                        if focusEnabled {
                            ReaderFocusGuide(position: $focusPosition, opacity: focusOpacity)
                        }
                    }
            } else if let error {
                ContentUnavailableView("Couldn’t Open PDF", systemImage: "doc.badge.exclamationmark", description: Text(error))
            } else {
                ProgressView("Opening book…")
            }
        }
        .navigationTitle(item.title)
        .toolbar {
            ToolbarItem(placement: .principal) {
                Button("Focus Guide", systemImage: focusEnabled ? "viewfinder.circle.fill" : "viewfinder") {
                    focusEnabled.toggle()
                }
                .disabled(file == nil)
            }
            ToolbarItemGroup(placement: .primaryAction) {
                if total > 0 { Text("\(page) / \(total)").monospacedDigit().foregroundStyle(.secondary) }
                Button("Quotes", systemImage: "quote.bubble") {
                    if draftQuote.isEmpty { draftQuote = passage }
                    quotesOpen.toggle()
                }
                .labelStyle(.iconOnly)
                .disabled(file == nil)
            }
        }
        .inspector(isPresented: $quotesOpen) {
            Form {
                Section("Add Quote") {
                    TextEditor(text: $draftQuote).frame(minHeight: 72)
                    if !passage.isEmpty && passage != draftQuote {
                        Button("Use Selection") { draftQuote = passage }
                    }
                    Button("Save Quote") {
                        store.addQuote(draftQuote, page: page, to: item)
                        draftQuote = ""
                    }
                    .disabled(draftQuote.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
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
            .inspectorColumnWidth(min: 280, ideal: 340, max: 480)
        }
        .onChange(of: page) { _, value in
            if file != nil && total > 0 { store.recordReading(item, page: value, total: total) }
        }
        .task {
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
}
