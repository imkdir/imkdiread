import CryptoKit
import Foundation

struct Book: Decodable, Identifiable {
    let id: String
    let title: String
    let authors: [String]?
    let files: [String: String]?
    let cover_img_url: String?
    let dropbox_link: String?
    let current_page: Int?
    var quotes: [ReadingQuote]?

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

struct DictionaryDefinition: Decodable {
    struct Meaning: Decodable {
        struct Definition: Decodable { let definition: String }
        let partOfSpeech: String
        let definitions: [Definition]
    }
    let word: String
    let phonetic: String?
    let lore_note: String?
    let meanings: [Meaning]
}

struct NativeDictionary: Decodable, Identifiable {
    let id: String
    let name: String
}

struct DictionaryHits: Decodable {
    struct Entry: Decodable, Identifiable {
        let word: String
        let file: String
        var id: String { file }
    }
    let browserUrl: String
    let entries: [Entry]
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
    private let session: URLSession

    init(server: URL, token: String = "", session: URLSession = .shared) {
        self.server = server
        self.token = token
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
        struct Reply: Decodable { let token: String }
        let reply: Reply = try await request(["api", "auth", "login"],
                                             body: ["username": username, "password": password])
        return PlatoAPI(server: server, token: reply.token, session: session)
    }

    func books() async throws -> [Book] { try await request(["api", "works"]) }
    func book(_ id: String) async throws -> Book { try await request(["api", "works", id]) }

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

    func lookup(work: String, word: String) async throws -> DictionaryDefinition {
        struct Reply: Decodable { let result: DictionaryDefinition }
        let reply: Reply = try await request(["api", "works", work, "context", "lookup"],
                                             body: ["word": word])
        return reply.result
    }

    func dictionaries() async throws -> [NativeDictionary] {
        struct Reply: Decodable { let dictionaries: [NativeDictionary] }
        let reply: Reply = try await request(["api", "dictionaries"])
        return reply.dictionaries
    }

    func lookup(dictionary: String, word: String) async throws -> DictionaryHits {
        try await request(["api", "dictionaries", dictionary, "lookup"],
                          query: [URLQueryItem(name: "q", value: word)])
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

    private func request<T: Decodable>(_ route: [String], query: [URLQueryItem] = [],
                                       body: [String: Any]? = nil, timeout: TimeInterval = 75) async throws -> T {
        let url = route.reduce(server) { $0.appending(component: $1) }
        guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            throw PlatoError.invalidServer
        }
        if !query.isEmpty { parts.queryItems = query }
        guard let requestURL = parts.url else { throw PlatoError.invalidServer }
        var request = URLRequest(url: requestURL, timeoutInterval: timeout)
        if !token.isEmpty { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
        if let body {
            request.httpMethod = "POST"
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
