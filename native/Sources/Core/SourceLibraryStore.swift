import CryptoKit
import Foundation
import Observation

@MainActor @Observable
final class SourceLibraryStore {
    struct Reading: Codable {
        var page = 1
        var total = 0
        var lastOpened = Date.distantPast
        var quotes: [Quote] = []
    }

    struct Quote: Codable, Identifiable {
        var id = UUID()
        let text: String
        let page: Int
    }

    private struct Saved: Codable {
        var sources: [MediaSource] = []
        var reading: [String: Reading] = [:]
        var activity: [String: Int] = [:]
        var setupComplete = false
        var inventory: [String: [[String]]]? = nil
    }

    private let key: String?
    #if os(macOS)
    @ObservationIgnored private var database: LocalLibraryDatabase?
    private(set) var persistenceError: String?
    private(set) var localStoreReady = true
    #endif
    private var saved: Saved
    private var currentScan = UUID()
    private(set) var media: [SourceMedia] = []
    private(set) var errors: [UUID: String] = [:]
    private(set) var scanning = false
    private(set) var sourceRevision = 0

    var sources: [MediaSource] { saved.sources }
    var activity: [String: Int] { saved.activity }
    var setupComplete: Bool { saved.setupComplete }
    var books: [SourceMedia] { media.filter { $0.kind == .pdf } }
    var photos: [SourceMedia] { media.filter { $0.kind == .image } }

    init(api: PlatoAPI) {
        let account = api.accountID ?? api.username ?? ""
        var origin = URLComponents(url: api.server, resolvingAgainstBaseURL: false)
        origin?.path = ""
        if let host = origin?.host { origin?.host = host.lowercased() }
        let server = origin?.string ?? api.server.absoluteString
        let identifier = SHA256.hash(data: Data((server + "|" + account).utf8))
            .map { String(format: "%02x", $0) }.joined()
        let legacyKey = "plato.media-library." + identifier
        key = legacyKey
        saved = UserDefaults.standard.data(forKey: legacyKey).flatMap { try? JSONDecoder().decode(Saved.self, from: $0) } ?? Saved()
    }

    #if os(macOS)
    /// Standalone Mac library. Never read or overwrite an account's preferences implicitly.
    init() {
        key = nil
        saved = Saved()
        do {
            let database = try LocalLibraryDatabase()
            if let data = try database.load() {
                saved = try JSONDecoder().decode(Saved.self, from: data)
            }
            self.database = database
            media = saved.sources.flatMap { source in
                (saved.inventory?[source.id.uuidString] ?? []).compactMap { SourceMedia(source: source, path: $0) }
            }
            sortMedia()
        } catch {
            localStoreReady = false
            persistenceError = error.localizedDescription
        }
    }

    struct LegacyLibrary: Identifiable {
        let id: String
        let sourceNames: [String]
        let readingCount: Int
        let quoteCount: Int
        let lastOpened: Date?
    }

    var canImportLegacyLibrary: Bool {
        key == nil && localStoreReady && saved.sources.isEmpty && saved.reading.isEmpty && saved.activity.isEmpty
    }

    var legacyLibraries: [LegacyLibrary] {
        guard key == nil else { return [] }
        return UserDefaults.standard.dictionaryRepresentation().compactMap { key, value -> LegacyLibrary? in
            guard key.hasPrefix("plato.media-library."), let data = value as? Data,
                  let record = try? JSONDecoder().decode(Saved.self, from: data),
                  !record.sources.isEmpty || !record.reading.isEmpty || !record.activity.isEmpty else { return nil }
            return LegacyLibrary(id: key, sourceNames: record.sources.map(\.name), readingCount: record.reading.count,
                                 quoteCount: record.reading.values.reduce(0) { $0 + $1.quotes.count },
                                 lastOpened: record.reading.values.map(\.lastOpened).filter { $0 != .distantPast }.max())
        }.sorted { $0.id < $1.id }
    }

    /// Copy one explicitly chosen account's local records into an empty library. New source IDs
    /// ensure reconnecting or disconnecting in PlatoMac cannot remove the old account's credentials.
    func importLegacyLibrary(_ legacy: LegacyLibrary) throws {
        guard canImportLegacyLibrary, let database, legacy.id.hasPrefix("plato.media-library."),
              let data = UserDefaults.standard.data(forKey: legacy.id) else {
            throw LocalLibraryDatabase.DatabaseError(message: "Import requires an empty local library and an available legacy library.")
        }
        let old = try JSONDecoder().decode(Saved.self, from: data)
        var remapped: [UUID: UUID] = [:]
        var copiedCredentials: [UUID] = []
        var imported = Saved()
        imported.setupComplete = true
        imported.activity = old.activity
        do {
            for source in old.sources {
                let newID = UUID()
                remapped[source.id] = newID
                if source.remote != nil, let credentials = try SourceCredentials.load(source.id) {
                    try credentials.save(newID)
                    copiedCredentials.append(newID)
                }
                imported.sources.append(MediaSource(id: newID, kind: source.kind, name: source.name,
                                                    bookmark: source.bookmark, remote: source.remote))
                if let paths = old.inventory?[source.id.uuidString] {
                    if imported.inventory == nil { imported.inventory = [:] }
                    imported.inventory?[newID.uuidString] = paths
                }
            }
            for (identifier, record) in old.reading {
                let parts = identifier.split(separator: "/", maxSplits: 1, omittingEmptySubsequences: false)
                guard parts.count == 2, let oldID = UUID(uuidString: String(parts[0])) else {
                    throw LocalLibraryDatabase.DatabaseError(message: "The legacy library contains an invalid document identifier.")
                }
                let newID = remapped[oldID] ?? oldID
                remapped[oldID] = newID
                imported.reading[newID.uuidString + "/" + String(parts[1])] = record
            }
            try database.save(JSONEncoder().encode(imported))
        } catch {
            for id in copiedCredentials { try? SourceCredentials.remove(id) }
            throw error
        }
        saved = imported
        media = imported.sources.flatMap { source in
            (imported.inventory?[source.id.uuidString] ?? []).compactMap { SourceMedia(source: source, path: $0) }
        }
        sortMedia()
        persistenceError = nil
        sourceRevision += 1
    }

    func retryPersistence() {
        guard localStoreReady else { return }
        persist()
    }
    #endif

    func finishSetup() {
        saved.setupComplete = true
        persist()
    }

    func add(_ source: MediaSource, credentials: SourceCredentials? = nil) throws {
        #if os(macOS)
        guard localStoreReady else { throw LocalLibraryDatabase.DatabaseError(message: "Reopen Plato after resolving the database error.") }
        #endif
        if sources.contains(where: { existing in
            guard existing.id != source.id else { return false }
            if let remote = source.remote { return existing.remote == remote }
            return existing.bookmark == source.bookmark
        }) { return }
        #if os(macOS)
        if key == nil {
            try addLocal(source, credentials: credentials)
            return
        }
        #endif
        if let credentials { try credentials.save(source.id) }
        if let index = sources.firstIndex(where: { $0.id == source.id }) {
            if source.remote != nil && credentials == nil { try SourceCredentials.remove(source.id) }
            saved.sources[index] = source
            media = media.compactMap { item in
                item.source.id == source.id ? SourceMedia(source: source, path: item.path) : item
            }
        } else {
            saved.sources.append(source)
        }
        sourceRevision += 1
        persist()
    }

    func remove(_ source: MediaSource) throws {
        #if os(macOS)
        guard localStoreReady else { throw LocalLibraryDatabase.DatabaseError(message: "Reopen Plato after resolving the database error.") }
        #endif
        #if os(macOS)
        if key == nil {
            var next = saved
            next.sources.removeAll { $0.id == source.id }
            next.inventory?.removeValue(forKey: source.id.uuidString)
            try commitLocal(next)
            media.removeAll { $0.source.id == source.id }
            errors.removeValue(forKey: source.id)
            sourceRevision += 1
            if source.remote != nil { try SourceCredentials.remove(source.id) }
            return
        }
        #endif
        if source.remote != nil { try SourceCredentials.remove(source.id) }
        saved.sources.removeAll { $0.id == source.id }
        saved.inventory?.removeValue(forKey: source.id.uuidString)
        media.removeAll { $0.source.id == source.id }
        errors.removeValue(forKey: source.id)
        sourceRevision += 1
        persist()
    }

    #if os(macOS)
    private func commitLocal(_ next: Saved) throws {
        guard localStoreReady, let database else {
            throw LocalLibraryDatabase.DatabaseError(message: "The local library is not available.")
        }
        try database.save(JSONEncoder().encode(next))
        saved = next
        persistenceError = nil
    }

    private func addLocal(_ source: MediaSource, credentials: SourceCredentials?) throws {
        var next = saved
        let existing = next.sources.firstIndex { $0.id == source.id }
        if let existing { next.sources[existing] = source } else { next.sources.append(source) }
        let changesCredential = credentials != nil || (source.remote != nil && existing != nil)
        let previous = changesCredential ? try SourceCredentials.load(source.id) : nil
        if let credentials { try credentials.save(source.id) }
        else if changesCredential { try SourceCredentials.remove(source.id) }
        do {
            try commitLocal(next)
        } catch {
            let databaseError = error
            if changesCredential {
                do {
                    if let previous { try previous.save(source.id) }
                    else { try SourceCredentials.remove(source.id) }
                } catch {
                    throw LocalLibraryDatabase.DatabaseError(message: "\(databaseError.localizedDescription) Credential restoration also failed: \(error.localizedDescription)")
                }
            }
            throw databaseError
        }
        media = media.compactMap { item in
            item.source.id == source.id ? SourceMedia(source: source, path: item.path) : item
        }
        sourceRevision += 1
    }
    #endif

    /// A scoped scan replaces only the selected location's inventory. A failed or
    /// cancelled scan never evicts retained media from this or another location.
    func refresh(locationID: UUID? = nil) async {
        guard !Task.isCancelled else { return }
        let revision = sourceRevision
        let scan = UUID()
        currentScan = scan
        scanning = true
        defer { if currentScan == scan { scanning = false } }
        let targets = sources.filter { locationID == nil || $0.id == locationID }
        for source in targets {
            guard currentScan == scan, sourceRevision == revision, !Task.isCancelled else { return }
            do {
                let items = try await source.media()
                guard currentScan == scan, sourceRevision == revision, !Task.isCancelled, sources.contains(source) else { return }
                media.removeAll { $0.source.id == source.id }
                media.append(contentsOf: items)
                sortMedia()
                errors.removeValue(forKey: source.id)
                #if os(macOS)
                if key == nil {
                    let paths = items.sorted { $0.id < $1.id }.map(\.path)
                    if saved.inventory?[source.id.uuidString] != paths {
                        if saved.inventory == nil { saved.inventory = [:] }
                        saved.inventory?[source.id.uuidString] = paths
                        persist()
                    }
                }
                #endif
            } catch {
                guard currentScan == scan, sourceRevision == revision, !Task.isCancelled, sources.contains(source) else { return }
                errors[source.id] = error.localizedDescription
            }
        }
    }

    private func sortMedia() {
        media.sort {
            let order = $0.title.localizedStandardCompare($1.title)
            return order == .orderedSame ? $0.id < $1.id : order == .orderedAscending
        }
    }

    // Counts are derived from durable records, not the currently available inventory.
    var openedBookCount: Int { saved.reading.values.filter { $0.total > 0 }.count }
    var lastPageBookCount: Int { saved.reading.values.filter { $0.total > 0 && $0.page == $0.total }.count }
    var savedQuoteCount: Int { saved.reading.values.reduce(0) { $0 + $1.quotes.count } }

    func reading(_ item: SourceMedia) -> Reading { saved.reading[item.id] ?? Reading() }

    func recordReading(_ item: SourceMedia, page: Int, total: Int) {
        guard total > 0 else { return }
        var record = reading(item)
        let now = Date()
        let day = Self.dayKey(now)
        if Self.dayKey(record.lastOpened) != day { saved.activity[day, default: 0] += 1 }
        record.page = min(max(page, 1), total)
        record.total = total
        record.lastOpened = now
        saved.reading[item.id] = record
        persist()
    }

    func addQuote(_ text: String, page: Int, to item: SourceMedia) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        var record = reading(item)
        record.quotes.insert(Quote(text: trimmed, page: page), at: 0)
        saved.reading[item.id] = record
        persist()
    }

    func removeQuote(_ quote: Quote, from item: SourceMedia) {
        saved.reading[item.id]?.quotes.removeAll { $0.id == quote.id }
        persist()
    }

    static func dayKey(_ date: Date) -> String {
        ISO8601DateFormatter.string(from: date, timeZone: TimeZone(secondsFromGMT: 0)!, formatOptions: .withFullDate)
    }

    private func persist() {
        #if os(macOS)
        if key == nil {
            guard localStoreReady, let database else { return }
            do {
                try database.save(JSONEncoder().encode(saved))
                persistenceError = nil
            } catch {
                persistenceError = error.localizedDescription
            }
            return
        }
        #endif
        guard let key, let data = try? JSONEncoder().encode(saved) else { return }
        UserDefaults.standard.set(data, forKey: key)
    }
}
