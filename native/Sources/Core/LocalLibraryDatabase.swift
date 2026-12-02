#if os(macOS)
import Foundation
import SQLite3

/// A local, account-independent persistence boundary. The v1 payload preserves the
/// existing Codable reading/source contract; it can be normalized in a later migration.
final class LocalLibraryDatabase {
    private let handle: OpaquePointer

    init() throws {
        let folder = try FileManager.default.url(for: .applicationSupportDirectory,
                                                 in: .userDomainMask, appropriateFor: nil, create: true)
            .appendingPathComponent("Plato", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = folder.appendingPathComponent("Library.sqlite")
        var connection: OpaquePointer?
        let status = sqlite3_open_v2(url.path, &connection, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX, nil)
        guard status == SQLITE_OK, let connection else {
            if let connection { sqlite3_close(connection) }
            throw DatabaseError(message: "Could not open the local library database (\(status)).")
        }
        do {
            sqlite3_busy_timeout(connection, 3000)
            let setup = sqlite3_exec(connection, "CREATE TABLE IF NOT EXISTS library_state (id INTEGER PRIMARY KEY CHECK (id = 1), payload BLOB NOT NULL)", nil, nil, nil)
            guard setup == SQLITE_OK else { throw DatabaseError(message: String(cString: sqlite3_errmsg(connection))) }
        } catch {
            sqlite3_close(connection)
            throw error
        }
        handle = connection
    }

    deinit { sqlite3_close(handle) }

    func load() throws -> Data? {
        let statement = try prepare("SELECT payload FROM library_state WHERE id = 1")
        defer { sqlite3_finalize(statement) }
        switch sqlite3_step(statement) {
        case SQLITE_DONE: return nil
        case SQLITE_ROW:
            guard let bytes = sqlite3_column_blob(statement, 0) else { throw failure() }
            return Data(bytes: bytes, count: Int(sqlite3_column_bytes(statement, 0)))
        default: throw failure()
        }
    }

    func save(_ data: Data) throws {
        let statement = try prepare("INSERT INTO library_state (id, payload) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload")
        defer { sqlite3_finalize(statement) }
        let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        let status = data.withUnsafeBytes { bytes in
            sqlite3_bind_blob64(statement, 1, bytes.baseAddress, sqlite3_uint64(bytes.count), transient)
        }
        guard status == SQLITE_OK, sqlite3_step(statement) == SQLITE_DONE else { throw failure() }
    }

    private func prepare(_ sql: String) throws -> OpaquePointer {
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(handle, sql, -1, &statement, nil) == SQLITE_OK, let statement else {
            if let statement { sqlite3_finalize(statement) }
            throw failure()
        }
        return statement
    }

    private func failure() -> DatabaseError { DatabaseError(message: String(cString: sqlite3_errmsg(handle))) }

    struct DatabaseError: LocalizedError {
        let message: String
        var errorDescription: String? { "Local library: \(message)" }
    }
}
#endif
