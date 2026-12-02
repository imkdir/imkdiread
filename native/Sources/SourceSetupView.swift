import SwiftUI
import UniformTypeIdentifiers

struct SourceSetupView: View {
    let store: SourceLibraryStore
    let onboarding: Bool
    var embedded = false
    let done: () -> Void

    @State private var folderKind: MediaSourceKind = .local
    @State private var editingSource: MediaSource?
    @State private var choosingFolder = false
    @State private var connectingVPS = false
    @State private var error: String?
    #if os(macOS)
    @State private var legacyToImport: SourceLibraryStore.LegacyLibrary?
    #endif

    var body: some View {
        if embedded {
            sourceForm
        } else {
            NavigationStack {
                sourceForm
                    .navigationTitle(onboarding ? "Library Setup" : "Sources")
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) {
                            Button(onboarding && store.sources.isEmpty ? "Set Up Later" : "Done", action: done)
                        }
                    }
            }
        }
    }

    private var sourceForm: some View {
        Form {
            if onboarding {
                Section {
                    Label {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("Bring your own library").font(.title2.bold())
                            Text("Plato opens PDFs in your Library and images in your Photo Album from the same folders.")
                                .foregroundStyle(.secondary)
                        }
                    } icon: {
                        Image(systemName: "books.vertical.fill").font(.title2).foregroundStyle(Color.accentColor)
                    }
                    .padding(.vertical, 12)
                }
            }
            Section {
                ForEach(store.sources) { source in
                    HStack {
                        Label {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(source.name)
                                Text(store.errors[source.id] ?? source.kind.title)
                                    .font(.caption)
                                    .foregroundStyle(store.errors[source.id] == nil ? Color.secondary : .red)
                            }
                        } icon: {
                            Image(systemName: source.kind.symbol)
                        }
                        Spacer()
                        Menu {
                            Button("Reconnect", systemImage: "arrow.clockwise") {
                                select(source.kind, editing: source)
                            }
                            Button("Disconnect", systemImage: "link.badge.minus", role: .destructive) {
                                do { try store.remove(source) }
                                catch { self.error = error.localizedDescription }
                            }
                        } label: {
                            Image(systemName: "ellipsis.circle")
                        }
                        .menuStyle(.borderlessButton)
                        .accessibilityLabel("Manage \(source.name)")
                    }
                }
                if !onboarding && store.scanning { ProgressView("Looking for books and photos…") }
                if let error { Text(error).foregroundStyle(.red) }
                #if os(macOS)
                if embedded, let persistenceError = store.persistenceError {
                    Text(persistenceError).foregroundStyle(.red).textSelection(.enabled)
                    if store.localStoreReady { Button("Retry Save", action: store.retryPersistence) }
                }
                #endif
            } header: {
                if !store.sources.isEmpty { Text(embedded ? "Connected Locations" : "Connected Folders") }
            }
            #if os(macOS)
            if embedded && store.canImportLegacyLibrary {
                let legacyLibraries = store.legacyLibraries
                if !legacyLibraries.isEmpty {
                    Section {
                        ForEach(legacyLibraries) { legacy in
                            VStack(alignment: .leading, spacing: 5) {
                                Text(legacy.sourceNames.isEmpty ? "Previous local library" : legacy.sourceNames.joined(separator: ", "))
                                    .font(.headline).lineLimit(2)
                                Text("\(legacy.sourceNames.count) locations · \(legacy.readingCount) reading records · \(legacy.quoteCount) quotes")
                                    .font(.caption).foregroundStyle(.secondary)
                                if let date = legacy.lastOpened {
                                    Text(date.formatted(date: .abbreviated, time: .shortened))
                                        .font(.caption).foregroundStyle(.secondary)
                                }
                                Button("Import…") { legacyToImport = legacy }
                            }
                        }
                    } header: {
                        Text("Previous Local Libraries")
                    } footer: {
                        Text("Copy one previous account's local records into this empty library. The original records are kept. Website catalogue records are not imported.")
                    }
                }
            }
            #endif
            Section(embedded ? "Add a Location" : "Add a Folder") {
                ForEach(MediaSourceKind.allCases) { kind in
                    Button {
                        select(kind)
                    } label: {
                        Label(kind.title, systemImage: kind.symbol)
                    }
                }
            }
        }
        .formStyle(.grouped)
        .fileImporter(isPresented: $choosingFolder, allowedContentTypes: [.folder]) { result in
            do {
                let folder = try result.get()
                try store.add(MediaSource.folder(folder, kind: folderKind, id: editingSource?.id ?? UUID()))
                error = nil
            } catch {
                self.error = error.localizedDescription
            }
        }
        .sheet(isPresented: $connectingVPS) {
            VPSConnectionForm(existing: editingSource) { source, credentials in
                try store.add(source, credentials: credentials)
            }
        }
        #if os(macOS)
        .alert("Import previous local library?", isPresented: Binding(
            get: { legacyToImport != nil }, set: { if !$0 { legacyToImport = nil } }
        ), presenting: legacyToImport) { legacy in
            Button("Import") {
                do { try store.importLegacyLibrary(legacy); error = nil }
                catch { self.error = error.localizedDescription }
                legacyToImport = nil
            }
            Button("Cancel", role: .cancel) { legacyToImport = nil }
        } message: { _ in
            Text("Plato will copy the local locations, reading history, and quotations. Your original account library will not be modified.")
        }
        #endif
    }

    private func select(_ kind: MediaSourceKind, editing: MediaSource? = nil) {
        editingSource = editing
        if kind == .vps {
            connectingVPS = true
        } else {
            folderKind = kind
            choosingFolder = true
        }
    }
}

private struct VPSConnectionForm: View {
    let existing: MediaSource?
    let add: (MediaSource, SourceCredentials?) throws -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var address = ""
    @State private var username = ""
    @State private var password = ""
    @State private var error: String?
    @State private var connection: Task<Void, Never>?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Folder Name (optional)", text: $name)
                    TextField("HTTPS WebDAV Folder URL", text: $address)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .keyboardType(.URL)
                        #endif
                    TextField("WebDAV Username", text: $username)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        #endif
                    SecureField("WebDAV Password", text: $password)
                    if let error { Text(error).foregroundStyle(.red) }
                } footer: {
                    Text("Use the final HTTPS WebDAV address for a folder on your server. A read-only account can list folders and open files.")
                }
            }
            .formStyle(.grouped)
            .navigationTitle("VPS Folder")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(connection == nil ? "Connect" : "Connecting…", action: connect)
                        .disabled(connection != nil || address.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || username.isEmpty != password.isEmpty)
                }
            }
        }
        #if os(macOS)
        .frame(minWidth: 440, minHeight: 320)
        #endif
        .task {
            if let existing {
                name = existing.name
                address = existing.remote?.absoluteString ?? ""
                do {
                    if let credentials = try SourceCredentials.load(existing.id) {
                        username = credentials.username
                        password = credentials.password
                    }
                } catch {
                    self.error = error.localizedDescription
                }
            }
        }
        .onDisappear { connection?.cancel() }
    }

    private func connect() {
        do {
            guard !username.contains(":") else { throw MediaSourceError.invalidUsername }
            let source = try MediaSource.vps(address, name: name, id: existing?.id ?? UUID())
            let credentials = username.isEmpty ? nil : SourceCredentials(username: username, password: password)
            error = nil
            connection = Task {
                defer { connection = nil }
                do {
                    try await source.validateVPS(credentials: credentials)
                    try Task.checkCancellation()
                    try add(source, credentials)
                    dismiss()
                } catch {
                    if !Task.isCancelled { self.error = error.localizedDescription }
                }
            }
        } catch {
            self.error = error.localizedDescription
        }
    }
}
