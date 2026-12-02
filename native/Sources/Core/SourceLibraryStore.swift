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
    }

    private let key: String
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
        key = "plato.media-library." + identifier
        saved = UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode(Saved.self, from: $0) } ?? Saved()
    }

    func finishSetup() {
        saved.setupComplete = true
        persist()
    }

    func add(_ source: MediaSource, credentials: SourceCredentials? = nil) throws {
        if sources.contains(where: { existing in
            guard existing.id != source.id else { return false }
            if let remote = source.remote { return existing.remote == remote }
            return existing.bookmark == source.bookmark
        }) { return }
        if let credentials { try credentials.save(source.id) }
        if let index = sources.firstIndex(where: { $0.id == source.id }) {
            if source.remote != nil && credentials == nil { try SourceCredentials.remove(source.id) }
            saved.sources[index] = source
        } else {
            saved.sources.append(source)
        }
        sourceRevision += 1
        persist()
    }

    func remove(_ source: MediaSource) throws {
        if source.remote != nil { try SourceCredentials.remove(source.id) }
        saved.sources.removeAll { $0.id == source.id }
        media.removeAll { $0.source.id == source.id }
        errors.removeValue(forKey: source.id)
        sourceRevision += 1
        persist()
    }

    func refresh() async {
        let scan = UUID()
        currentScan = scan
        scanning = true
        defer { if currentScan == scan { scanning = false } }
        for source in sources {
            do {
                let items = try await source.media()
                guard currentScan == scan, !Task.isCancelled, sources.contains(source) else { return }
                media.removeAll { $0.source.id == source.id }
                media.append(contentsOf: items)
                media.sort {
                    let order = $0.title.localizedStandardCompare($1.title)
                    return order == .orderedSame ? $0.id < $1.id : order == .orderedAscending
                }
                errors.removeValue(forKey: source.id)
            } catch {
                guard currentScan == scan, !Task.isCancelled, sources.contains(source) else { return }
                errors[source.id] = error.localizedDescription
            }
        }
    }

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
        guard let data = try? JSONEncoder().encode(saved) else { return }
        UserDefaults.standard.set(data, forKey: key)
    }
}
