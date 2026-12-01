import CryptoKit
import Foundation

struct ServerFlag: Decodable {
    let value: Bool

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let bool = try? container.decode(Bool.self) {
            value = bool
        } else {
            value = try container.decode(Int.self) != 0
        }
    }
}

struct Book: Decodable, Identifiable {
    struct Activity: Decodable {
        let created_at: String
    }

    let id: String
    let title: String
    let authors: [String]?
    let files: [String: String]?
    let cover_img_url: String?
    let dropbox_link: String?
    let current_page: Int?
    let page_count: Int?
    let tags: [String]?
    let introduction: String?
    let read: ServerFlag?
    let liked: ServerFlag?
    let shelved: ServerFlag?
    let rating: Int?
    let latest_reading_activity: Activity?
    let author_avatars: [String: String]?
    let author_bios: [String: String]?
    let author_quotes: [String: AuthorQuotation]?
    var quotes: [ReadingQuote]?

    var isReading: Bool {
        let page = current_page ?? 0
        let total = page_count ?? 0
        return page > 0 && read?.value != true && (total <= 0 || page < total)
    }

    var editions: [BookEdition] {
        var editions = (files ?? [:]).keys.sorted().compactMap { label in
            files?[label].map { BookEdition(id: "server:" + label, title: label, address: $0) }
        }
        if let dropbox_link, let address = BookEdition.dropboxDownload(dropbox_link) {
            editions.append(BookEdition(id: "dropbox", title: "Dropbox", address: address))
        }
        return editions
    }
}

struct AuthorQuotation: Decodable {
    let text: String
    let source: String
}

struct BookEdition: Identifiable {
    let id: String
    let title: String
    let address: String

    static func dropboxDownload(_ address: String) -> String? {
        guard var parts = URLComponents(string: address), parts.scheme == "https",
              let host = parts.host?.lowercased(), parts.user == nil, parts.password == nil,
              host == "dropbox.com" || host.hasSuffix(".dropbox.com") else { return nil }
        parts.queryItems = (parts.queryItems ?? []).filter { !["dl", "raw"].contains($0.name) }
            + [URLQueryItem(name: "dl", value: "1")]
        parts.fragment = nil
        return parts.url?.absoluteString
    }
}

struct ReadingQuote: Decodable, Identifiable {
    let id: Int
    let quote: String
    let page_number: Int?
}

struct ReadingMessage: Decodable, Identifiable {
    let id: Int
    let role: String
    let content: String
    let quoted_texts: [String]?
}

struct NativeDictionary: Decodable, Identifiable {
    struct Appendix: Decodable, Identifiable {
        let name: String
        let file: String?
        let children: [Appendix]?
        var id: String { file ?? name }
    }
    let id: String
    let name: String
    let browserUrl: String
    let iconUrl: String?
    let appendices: [Appendix]
}

struct SavedVocabulary: Decodable, Identifiable {
    struct WordData: Decodable {
        struct Entry: Decodable, Hashable {
            let dictionary: String
            let file: String
            let headword: String?
        }
        struct Meaning: Decodable {
            struct Definition: Decodable { let definition: String }
            let partOfSpeech: String
            let definitions: [Definition]
        }

        let word: String?
        let phonetic: String?
        let dictionary_entries: [Entry]?
        let meanings: [Meaning]?
    }

    let id: Int
    let word: String
    let word_data: WordData?

    var title: String { word_data?.word ?? word }
}

struct InboxItem: Decodable, Identifiable {
    let id: Int
    let work_id: String?
    let title: String
    let body: String
    let read_at: String?
    let created_at: String
}

struct InboxFeed: Decodable {
    let items: [InboxItem]
    let unread_count: Int
}

struct WorkMetadata: Decodable, Equatable {
    let id: String
    let title: String
    let page_count: Int
    let goodreads_id: String?
    let dropbox_link: String?
    let amazon_asin: String?
    let introduction: String?
    let authors: [String]
    let tags: [String]

    var payload: [String: Any] {
        [
            "id": id, "title": title, "page_count": page_count,
            "goodreads_id": goodreads_id as Any? ?? NSNull(),
            "dropbox_link": dropbox_link as Any? ?? NSNull(),
            "amazon_asin": amazon_asin as Any? ?? NSNull(),
            "introduction": introduction as Any? ?? NSNull(),
            "authors": authors, "tags": tags
        ]
    }
}

struct WorkMetadataSnapshot: Decodable {
    let metadata: WorkMetadata
    let version: String
}

struct DictionaryEntry: Decodable, Identifiable {
    let word: String
    let file: String
    var id: String { file }
}

struct DictionarySearchGroup: Decodable, Identifiable {
    let id: String
    let browserUrl: String
    let entries: [DictionaryEntry]
}

enum PlatoError: LocalizedError {
    case invalidServer, invalidFile, invalidResponse, server(Int, String?)
    var errorDescription: String? {
        switch self {
        case .invalidServer: "Enter an HTTPS server or a loopback HTTP address."
        case .invalidFile: "The edition did not return a PDF."
        case .invalidResponse: "Plato returned an unexpected response."
        case .server(let status, let message): message ?? "Plato returned HTTP \(status)."
        }
    }
}

private struct PlatoFailure: Decodable { let error: String? }

struct PlatoAPI {
    let server: URL
    let token: String
    let username: String?
    let isAdmin: Bool
    private let session: URLSession

    init(server: URL, token: String = "", username: String? = nil, isAdmin: Bool = false,
         session: URLSession = .shared) {
        self.server = server
        self.token = token
        self.username = username
        self.isAdmin = isAdmin
        self.session = session
    }

    static func serverURL(_ text: String) throws -> URL {
        guard let parts = URLComponents(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
              let host = parts.host?.lowercased(), parts.user == nil, parts.password == nil,
              parts.query == nil, parts.fragment == nil, let url = parts.url,
              parts.path.isEmpty || parts.path == "/",
              parts.scheme == "https" || (parts.scheme == "http"
                  && ["localhost", "127.0.0.1", "::1", "[::1]"].contains(host)) else {
            throw PlatoError.invalidServer
        }
        return url
    }

    func signIn(username: String, password: String) async throws -> PlatoAPI {
        struct Reply: Decodable {
            struct User: Decodable { let username: String; let role: String }
            let token: String
            let user: User
        }
        let reply: Reply = try await request(["api", "auth", "login"],
                                             body: ["username": username, "password": password])
        return PlatoAPI(server: server, token: reply.token, username: reply.user.username,
                        isAdmin: reply.user.role == "admin", session: session)
    }

    func books() async throws -> [Book] { try await request(["api", "works"]) }
    func book(_ id: String) async throws -> Book { try await request(["api", "works", id]) }

    func inbox() async throws -> InboxFeed { try await request(["api", "inbox"]) }

    func inboxRead(_ id: Int) async throws {
        let _: Success = try await request(["api", "inbox", String(id), "read"], body: [:])
    }

    func inboxReadAll() async throws {
        let _: Success = try await request(["api", "inbox", "read-all"], body: [:])
    }

    func metadata(_ id: String) async throws -> WorkMetadataSnapshot? {
        do {
            return try await request(["api", "works", id, "metadata"])
        } catch PlatoError.server(404, _) {
            return nil
        }
    }

    func saveMetadata(_ metadata: WorkMetadata, expectedVersion: String?) async throws -> WorkMetadataSnapshot {
        var payload = metadata.payload
        payload["expectedVersion"] = expectedVersion as Any? ?? NSNull()
        return try await request(["api", "works", metadata.id, "metadata"], body: payload, method: "PUT")
    }

    func authorNames() async throws -> [String] {
        struct Author: Decodable { let name: String }
        let authors: [Author] = try await request(["api", "authors"])
        return authors.map(\.name)
    }

    func tagNames() async throws -> [String] { try await request(["api", "tags"]) }

    func setBookAction(_ action: String, value: Bool, work: String) async throws {
        let _: Success = try await request(["api", "works", work], body: ["action": action, "value": value])
    }

    func addQuote(work: String, text: String, page: Int) async throws -> ReadingQuote {
        struct Reply: Decodable { let quote: ReadingQuote }
        let reply: Reply = try await request(["api", "works", work, "quotes"],
                                             body: ["quote": text, "pageNumber": page])
        return reply.quote
    }

    func conversation(quote: Int) async throws -> [ReadingMessage] {
        struct Reply: Decodable { let conversations: [ReadingMessage] }
        let reply: Reply = try await request(["api", "quotes", String(quote), "chat"])
        return reply.conversations
    }

    func send(work: String, quote: Int, message: String, passages: [String] = []) async throws -> [ReadingMessage] {
        struct Reply: Decodable { let conversations: [ReadingMessage] }
        let reply: Reply = try await request(["api", "works", work, "quotes", "chat"],
            body: ["quoteId": quote, "message": message, "quotedTexts": passages, "tool": "chat"],
            timeout: 120)
        return reply.conversations
    }

    func dictionaries() async throws -> [NativeDictionary] {
        struct Reply: Decodable { let dictionaries: [NativeDictionary] }
        let reply: Reply = try await request(["api", "dictionaries"])
        return reply.dictionaries
    }

    func dictionarySearch(word: String) async throws -> [DictionarySearchGroup] {
        struct Reply: Decodable { let matches: [DictionarySearchGroup] }
        let result: Reply = try await request(["api", "dictionaries", "lookup"],
                                              query: [URLQueryItem(name: "q", value: word)])
        return result.matches
    }

    func vocabulary(work: String) async throws -> [SavedVocabulary] {
        struct Reply: Decodable { let vocabularies: [SavedVocabulary] }
        let reply: Reply = try await request(["api", "works", work, "vocabularies"],
                                             query: [URLQueryItem(name: "scope", value: "personal")])
        return reply.vocabularies
    }

    func saveVocabulary(work: String, dictionary: String, entry: DictionaryEntry) async throws {
        let word = entry.word.replacingOccurrences(of: "|", with: "").replacingOccurrences(of: "·", with: "")
        let reference: [String: String] = ["dictionary": dictionary, "file": entry.file, "headword": entry.word]
        let _: Success = try await request(["api", "works", work, "vocabularies"], body: [
            "word": word,
            "word_data": ["word": word, "meanings": [], "dictionary_entries": [reference]]
        ])
    }

    func removeVocabulary(work: String, id: Int) async throws {
        let _: Success = try await request(["api", "works", work, "vocabularies", String(id)], method: "DELETE")
    }

    func asset(_ address: String?) -> URL? {
        guard let address, let url = URL(string: address, relativeTo: server)?.absoluteURL,
              url.user == nil, url.password == nil, let scheme = url.scheme,
              ["https", "http"].contains(scheme) else { return nil }
        return url
    }

    func download(_ edition: BookEdition) async throws -> URL {
        guard let url = asset(edition.address) else { throw PlatoError.invalidFile }
        let folder = URL.cachesDirectory.appending(path: "PlatoBooks", directoryHint: .isDirectory)
        let fingerprint = SHA256.hash(data: Data(url.absoluteString.utf8))
            .map { String(format: "%02x", $0) }.joined()
        let cached = folder.appending(path: fingerprint + ".pdf")
        do {
            let (temporary, response) = try await session.download(from: url)
            defer { try? FileManager.default.removeItem(at: temporary) }
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                throw PlatoError.invalidFile
            }
            let file = try FileHandle(forReadingFrom: temporary)
            defer { try? file.close() }
            guard try file.read(upToCount: 5) == Data("%PDF-".utf8) else { throw PlatoError.invalidFile }
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            if FileManager.default.fileExists(atPath: cached.path) {
                _ = try FileManager.default.replaceItemAt(cached, withItemAt: temporary)
            } else {
                try FileManager.default.moveItem(at: temporary, to: cached)
            }
            return cached
        } catch let error as URLError where [.notConnectedToInternet, .timedOut, .networkConnectionLost].contains(error.code) {
            if FileManager.default.fileExists(atPath: cached.path) { return cached }
            throw error
        }
    }

    func savePage(work: String, page: Int) async throws {
        struct Reply: Decodable { let success: Bool }
        let _: Reply = try await request(["api", "works", work, "progress"],
                                           body: ["note": "", "pageNumber": page])
    }

    private struct Success: Decodable { let success: Bool }

    private func request<T: Decodable>(_ route: [String], query: [URLQueryItem] = [],
                                       body: [String: Any]? = nil, method: String? = nil,
                                       timeout: TimeInterval = 75) async throws -> T {
        let url = route.reduce(server) { $0.appending(component: $1) }
        guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            throw PlatoError.invalidServer
        }
        if !query.isEmpty { parts.queryItems = query }
        guard let requestURL = parts.url else { throw PlatoError.invalidServer }
        var request = URLRequest(url: requestURL, timeoutInterval: timeout)
        if !token.isEmpty { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
        request.httpMethod = method ?? (body == nil ? "GET" : "POST")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await session.data(for: request)
        guard let response = response as? HTTPURLResponse else { throw PlatoError.invalidResponse }
        guard (200..<300).contains(response.statusCode) else {
            let message = try? JSONDecoder().decode(PlatoFailure.self, from: data).error
            throw PlatoError.server(response.statusCode, message)
        }
        return try JSONDecoder().decode(T.self, from: data)
    }
}
