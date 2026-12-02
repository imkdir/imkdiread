import Foundation
import ImageIO
import Security
#if os(macOS)
import AppKit
#endif

enum MediaSourceKind: String, Codable, CaseIterable, Identifiable {
    case local, dropbox, vps

    var id: Self { self }

    var title: String {
        switch self {
        case .local: "Local Folder"
        case .dropbox: "Dropbox"
        case .vps: "VPS Folder"
        }
    }

    var symbol: String {
        switch self {
        case .local: "folder"
        case .dropbox: "folder.badge.gearshape"
        case .vps: "lock.shield"
        }
    }
}

struct MediaSource: Codable, Hashable, Identifiable, Sendable {
    let id: UUID
    let kind: MediaSourceKind
    let name: String
    let bookmark: Data?
    let remote: URL?

    static func folder(_ url: URL, kind: MediaSourceKind, id: UUID = UUID()) throws -> Self {
        guard url.startAccessingSecurityScopedResource() else { throw MediaSourceError.folderAccess }
        defer { url.stopAccessingSecurityScopedResource() }
        #if os(macOS)
        let options: URL.BookmarkCreationOptions = [.withSecurityScope, .securityScopeAllowOnlyReadAccess]
        #else
        let options: URL.BookmarkCreationOptions = .minimalBookmark
        #endif
        let bookmark = try url.bookmarkData(options: options, includingResourceValuesForKeys: nil, relativeTo: nil)
        return Self(id: id, kind: kind, name: url.lastPathComponent, bookmark: bookmark, remote: nil)
    }

    static func vps(_ address: String, name: String, id: UUID = UUID()) throws -> Self {
        guard var parts = URLComponents(string: address.trimmingCharacters(in: .whitespacesAndNewlines)),
              parts.scheme?.lowercased() == "https", let host = parts.host, !host.isEmpty,
              parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
              let url = parts.url, WebDAV.path(of: url) != nil else {
            throw MediaSourceError.invalidVPS
        }
        if !parts.percentEncodedPath.hasSuffix("/") { parts.percentEncodedPath += "/" }
        guard let root = parts.url else { throw MediaSourceError.invalidVPS }
        let label = name.trimmingCharacters(in: .whitespacesAndNewlines)
        return Self(id: id, kind: .vps, name: label.isEmpty ? host : label, bookmark: nil, remote: root)
    }

    #if os(macOS)
    @MainActor func revealInFinder() throws {
        try withFolder { NSWorkspace.shared.activateFileViewerSelecting([$0]) }
    }
    #endif

    func media() async throws -> [SourceMedia] {
        if let remote { return try await webDAV(root: remote).media(source: self) }
        let scan = Task.detached(priority: .utility) {
            try coordinatedFolder { folder in
                let keys: Set<URLResourceKey> = [.isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey]
                var listingError: Error?
                guard let listing = FileManager.default.enumerator(
                    at: folder, includingPropertiesForKeys: Array(keys),
                    options: [.skipsHiddenFiles, .skipsPackageDescendants],
                    errorHandler: { _, error in listingError = error; return false }
                ) else { throw MediaSourceError.folderAccess }

                var items: [SourceMedia] = []
                for case let url as URL in listing {
                    try Task.checkCancellation()
                    let values = try url.resourceValues(forKeys: keys)
                    if values.isSymbolicLink == true {
                        listing.skipDescendants()
                    } else if values.isRegularFile == true || (values.isDirectory != true && values.isRegularFile == nil) {
                        let relativePath = Array(url.pathComponents.dropFirst(folder.pathComponents.count))
                        if let item = SourceMedia(source: self, path: relativePath) { items.append(item) }
                    }
                }
                if let listingError { throw listingError }
                return items
            }
        }
        return try await withTaskCancellationHandler {
            try await scan.value
        } onCancel: {
            scan.cancel()
        }
    }

    func validateVPS(credentials: SourceCredentials?) async throws {
        guard let remote else { throw MediaSourceError.invalidVPS }
        try await WebDAV(root: remote, credentials: credentials).validate()
    }

    func open(_ path: [String]) async throws -> TemporaryMedia {
        if let remote { return try await webDAV(root: remote).download(path) }
        return try await Task.detached(priority: .utility) {
            try withLocalFile(path) { file in
                let temporary = try TemporaryMedia(ext: file.pathExtension)
                try FileManager.default.copyItem(at: file, to: temporary.url)
                return temporary
            }
        }.value
    }

    func thumbnail(_ path: [String], pixels: Int) async throws -> CGImage {
        if remote != nil {
            let file = try await open(path)
            return try await Task.detached(priority: .utility) {
                try Self.image(at: file.url, pixels: pixels)
            }.value
        }
        return try await Task.detached(priority: .utility) {
            try withLocalFile(path) { try Self.image(at: $0, pixels: pixels) }
        }.value
    }

    private static func image(at url: URL, pixels: Int) throws -> CGImage {
        let sourceOptions = [kCGImageSourceShouldCache: false] as CFDictionary
        let options = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: pixels
        ] as CFDictionary
        guard let image = CGImageSourceCreateWithURL(url as CFURL, sourceOptions),
              let thumbnail = CGImageSourceCreateThumbnailAtIndex(image, 0, options) else {
            throw MediaSourceError.invalidImage
        }
        return thumbnail
    }

    private func withLocalFile<T>(_ path: [String], read: (URL) throws -> T) throws -> T {
        try withFolder { folder in
            let file = path.reduce(folder) { $0.appending(component: $1) }
            let actual = file.resolvingSymlinksInPath().pathComponents
            let root = folder.resolvingSymlinksInPath().pathComponents
            guard actual.count > root.count, actual.starts(with: root) else {
                throw MediaSourceError.folderAccess
            }
            return try Self.coordinate(file, read)
        }
    }

    private func coordinatedFolder<T>(_ read: (URL) throws -> T) throws -> T {
        try withFolder { try Self.coordinate($0, read) }
    }

    private func withFolder<T>(_ read: (URL) throws -> T) throws -> T {
        guard let bookmark else { throw MediaSourceError.folderAccess }
        var stale = false
        #if os(macOS)
        let options: URL.BookmarkResolutionOptions = [.withSecurityScope, .withoutUI]
        #else
        let options: URL.BookmarkResolutionOptions = .withoutUI
        #endif
        let folder = try URL(resolvingBookmarkData: bookmark, options: options, relativeTo: nil, bookmarkDataIsStale: &stale)
        guard folder.startAccessingSecurityScopedResource() else { throw MediaSourceError.folderAccess }
        defer { folder.stopAccessingSecurityScopedResource() }
        return try read(folder)
    }

    private static func coordinate<T>(_ file: URL, _ read: (URL) throws -> T) throws -> T {
        var error: NSError?
        var result: Result<T, Error>?
        NSFileCoordinator().coordinate(readingItemAt: file, options: .withoutChanges, error: &error) { coordinated in
            result = Result { try read(coordinated) }
        }
        if let error { throw error }
        guard let result else { throw MediaSourceError.folderAccess }
        return try result.get()
    }

    private func webDAV(root: URL) throws -> WebDAV {
        WebDAV(root: root, credentials: try SourceCredentials.load(id))
    }
}

struct SourceMedia: Hashable, Identifiable, Sendable {
    enum Kind: Sendable { case pdf, image }

    let source: MediaSource
    let path: [String]
    let kind: Kind
    let title: String

    var id: String { source.id.uuidString + "/" + path.joined(separator: "/") }

    init?(source: MediaSource, path: [String]) {
        guard let name = path.last, path.allSatisfy(WebDAV.validComponent) else { return nil }
        switch (name as NSString).pathExtension.lowercased() {
        case "pdf": kind = .pdf
        case "jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "tif", "tiff", "bmp", "avif": kind = .image
        default: return nil
        }
        self.source = source
        self.path = path
        title = (name as NSString).deletingPathExtension
    }
}

final class TemporaryMedia: Sendable {
    let url: URL

    init(ext: String) throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "PlatoMedia", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        url = folder.appending(component: UUID().uuidString).appendingPathExtension(ext)
    }

    deinit { try? FileManager.default.removeItem(at: url) }
}

enum MediaSourceError: LocalizedError {
    case folderAccess, invalidVPS, invalidUsername, invalidListing, invalidImage, httpStatus(Int), keychain(Int32)

    var errorDescription: String? {
        switch self {
        case .folderAccess:
            #if os(macOS)
            "Plato couldn’t read this folder. Select it again in Locations."
            #else
            "Plato couldn’t read this folder. Select it again in Sources."
            #endif
        case .invalidVPS: "Enter the full HTTPS address of a WebDAV folder."
        case .invalidUsername: "WebDAV usernames cannot contain a colon."
        case .invalidListing: "This address didn’t return a WebDAV folder. Use its final address, including the folder path."
        case .invalidImage: "This image couldn’t be opened."
        case .httpStatus(let status): "The VPS returned HTTP \(status). Check the folder address and credentials."
        case .keychain(let status): "Plato couldn’t access the folder credentials in Keychain (\(status))."
        }
    }
}

struct SourceCredentials: Codable {
    let username: String
    let password: String

    private static func query(_ id: UUID) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "com.imkdir.plato.media-source",
            kSecAttrAccount as String: id.uuidString
        ]
    }

    func save(_ id: UUID) throws {
        let query = Self.query(id)
        let data = try JSONEncoder().encode(self)
        let updated = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if updated == errSecSuccess { return }
        guard updated == errSecItemNotFound else { throw MediaSourceError.keychain(updated) }
        var item = query
        item[kSecValueData as String] = data
        #if os(iOS)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        #endif
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw MediaSourceError.keychain(status) }
    }

    static func load(_ id: UUID) throws -> Self? {
        var query = Self.query(id)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var value: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &value)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = value as? Data else { throw MediaSourceError.keychain(status) }
        return try JSONDecoder().decode(Self.self, from: data)
    }

    static func remove(_ id: UUID) throws {
        let status = SecItemDelete(query(id) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw MediaSourceError.keychain(status) }
    }
}

struct WebDAV {
    let root: URL
    let credentials: SourceCredentials?

    func media(source: MediaSource) async throws -> [SourceMedia] {
        var pending: [[String]] = [[]]
        var discovered: Set<[String]> = []
        var files: [SourceMedia] = []
        while let folder = pending.popLast() {
            try Task.checkCancellation()
            let url = address(folder, directory: true)
            guard let parent = Self.path(of: url) else { throw MediaSourceError.invalidListing }
            let listing = try await list(url)
            for resource in listing {
                guard let child = resourceURL(resource, relativeTo: url),
                      let childPath = Self.path(of: child),
                      childPath.count == parent.count + 1, childPath.starts(with: parent),
                      let name = childPath.last, !name.hasPrefix(".") else { continue }
                let path = folder + [name]
                guard discovered.insert(path).inserted else { continue }
                if resource.directory {
                    pending.append(path)
                } else if let file = SourceMedia(source: source, path: path) {
                    files.append(file)
                }
            }
        }
        return files
    }

    func validate() async throws {
        _ = try await list(root)
    }

    private func list(_ url: URL) async throws -> [DAVListing.Resource] {
        var request = request(for: url)
        request.httpMethod = "PROPFIND"
        request.setValue("1", forHTTPHeaderField: "Depth")
        request.setValue("application/xml; charset=utf-8", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(#"<propfind xmlns="DAV:"><prop><resourcetype/></prop></propfind>"#.utf8)
        let (data, response) = try await Self.session.data(for: request)
        try Self.require(response, statuses: 207...207)
        let listing = try DAVListing.read(data)
        guard listing.contains(where: { isDirectory($0, at: url) }) else {
            throw MediaSourceError.invalidListing
        }
        return listing
    }

    func download(_ path: [String]) async throws -> TemporaryMedia {
        let url = address(path, directory: false)
        let (download, response) = try await Self.session.download(for: request(for: url))
        defer { try? FileManager.default.removeItem(at: download) }
        try Self.require(response, statuses: 200...200)
        let destination = try TemporaryMedia(ext: url.pathExtension)
        try FileManager.default.moveItem(at: download, to: destination.url)
        return destination
    }

    static func validComponent(_ name: String) -> Bool {
        !name.isEmpty && name != "." && name != ".." && !name.contains("/") && !name.contains("\\") && !name.contains("\0")
    }

    static func path(of url: URL) -> [String]? {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        let encoded = parts.percentEncodedPath.split(separator: "/")
        let decoded = encoded.compactMap { $0.removingPercentEncoding }
        guard decoded.count == encoded.count, decoded.allSatisfy(validComponent) else { return nil }
        return decoded
    }

    private func address(_ path: [String], directory: Bool) -> URL {
        path.enumerated().reduce(root) { url, item in
            url.appending(component: item.element, directoryHint: directory || item.offset < path.count - 1 ? .isDirectory : .notDirectory)
        }
    }

    private func request(for url: URL) -> URLRequest {
        var request = URLRequest(url: url, timeoutInterval: 30)
        if let credentials {
            let auth = Data((credentials.username + ":" + credentials.password).utf8).base64EncodedString()
            request.setValue("Basic " + auth, forHTTPHeaderField: "Authorization")
        }
        return request
    }

    private func isDirectory(_ resource: DAVListing.Resource, at url: URL) -> Bool {
        guard resource.directory, let target = resourceURL(resource, relativeTo: url) else { return false }
        return Self.path(of: target) == Self.path(of: url)
    }

    private func resourceURL(_ resource: DAVListing.Resource, relativeTo url: URL) -> URL? {
        guard let target = URL(string: resource.href, relativeTo: url)?.absoluteURL,
              target.scheme?.lowercased() == "https",
              target.host?.lowercased() == root.host?.lowercased(),
              (target.port ?? 443) == (root.port ?? 443),
              target.user == nil, target.password == nil, target.query == nil, target.fragment == nil else { return nil }
        return target
    }

    private static func require(_ response: URLResponse, statuses: ClosedRange<Int>) throws {
        guard let response = response as? HTTPURLResponse else { throw MediaSourceError.invalidListing }
        guard statuses.contains(response.statusCode) else { throw MediaSourceError.httpStatus(response.statusCode) }
    }

    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpMaximumConnectionsPerHost = 2
        config.httpShouldSetCookies = false
        config.urlCredentialStorage = nil
        config.urlCache = nil
        return URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
    }()

    private final class NoRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }
}

final class DAVListing: NSObject, XMLParserDelegate {
    struct Resource {
        let href: String
        let directory: Bool
    }

    private var resources: [Resource] = []
    private var stack: [String] = []
    private var href = ""
    private var status = ""
    private var hasType = false
    private var directory = false
    private var kind: Bool?

    static func read(_ data: Data) throws -> [Resource] {
        let listing = DAVListing()
        let parser = XMLParser(data: data)
        parser.shouldProcessNamespaces = true
        parser.shouldResolveExternalEntities = false
        parser.delegate = listing
        guard parser.parse() else { throw MediaSourceError.invalidListing }
        return listing.resources
    }

    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?,
                qualifiedName: String?, attributes: [String: String]) {
        stack.append(namespaceURI == "DAV:" ? elementName : "")
        switch stack {
        case ["multistatus", "response"]:
            href = ""
            kind = nil
        case ["multistatus", "response", "propstat"]:
            status = ""
            hasType = false
            directory = false
        case ["multistatus", "response", "propstat", "prop", "resourcetype"]:
            hasType = true
        case ["multistatus", "response", "propstat", "prop", "resourcetype", "collection"]:
            directory = true
        default: break
        }
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) {
        switch stack {
        case ["multistatus", "response", "href"]: href += string
        case ["multistatus", "response", "propstat", "status"]: status += string
        default: break
        }
    }

    func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName: String?) {
        switch stack {
        case ["multistatus", "response", "propstat"]:
            let code = status.split(whereSeparator: \.isWhitespace).dropFirst().first.flatMap { Int($0) }
            if hasType, let code, (200..<300).contains(code) { kind = directory }
        case ["multistatus", "response"]:
            let target = href.trimmingCharacters(in: .whitespacesAndNewlines)
            if let kind, !target.isEmpty { resources.append(Resource(href: target, directory: kind)) }
        default: break
        }
        stack.removeLast()
    }
}
