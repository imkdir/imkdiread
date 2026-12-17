const { createHash } = require("node:crypto");
const { closeSync, lstatSync, mkdirSync, openSync, statSync } = require("node:fs");
const { basename, dirname, join, resolve } = require("node:path");
const { QUERY_TASK, MODEL_REVISION, VECTOR_BYTES, boundedText, cosine } = require("./retrievalEmbedding");

const ACCOUNT_LIMIT = 48;
const CACHE_LIMIT = 256;
const hash = parts => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

function valid(vector) {
  return Buffer.isBuffer(vector) && vector.length === VECTOR_BYTES && Math.abs(cosine(vector, vector) - 1) < 0.001;
}

function fileLocation(db) {
  if (!db.name || db.memory || db.readonly || db.name === ":memory:" || !process.getuid) return null;
  try {
    const path = resolve(db.name);
    const { dev, ino } = statSync(path, { bigint: true });
    const directory = join(dirname(path), "." + basename(path) + "-palace-query-cache");
    return { directory, path: join(directory, "vectors.sqlite"), identity: [path, String(dev), String(ino)] };
  } catch {
    return null;
  }
}

function checkPrivate(path, directory) {
  const stat = lstatSync(path);
  if (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0 ||
      (directory ? !stat.isDirectory() : (!stat.isFile() || stat.nlink !== 1))) {
    throw new Error("Query cache location is not private.");
  }
}

function createQueryEmbeddingCache({ db, openDatabase }) {
  const disk = openDatabase ? fileLocation(db) : null;
  const memory = new Map();
  const ownerKey = owner => hash([disk?.identity ?? null, owner]);
  const queryKey = query => hash([MODEL_REVISION, QUERY_TASK, boundedText(query)]);

  function withDisk(write, visit) {
    if (!disk) return undefined;
    let database;
    try {
      if (write) {
        try { mkdirSync(disk.directory, { mode: 0o700 }); }
        catch (error) { if (error.code !== "EEXIST") throw error; }
      }
      checkPrivate(disk.directory, true);
      if (write) {
        try { closeSync(openSync(disk.path, "wx", 0o600)); }
        catch (error) { if (error.code !== "EEXIST") throw error; }
      }
      checkPrivate(disk.path, false);
      database = openDatabase(disk.path);
      return visit(database);
    } catch {
      // The sidecar is optional; permissions, contention, or corruption
      // should never make the application or its search unavailable.
      return undefined;
    } finally {
      try { database?.close(); } catch { /* Derived data only. */ }
    }
  }

  function get(owner, query) {
    const scope = ownerKey(owner);
    const key = queryKey(query);
    const inMemory = memory.get(scope + key);
    if (inMemory) return inMemory;
    const vector = withDisk(false, database =>
      database.prepare("SELECT vector FROM query_vectors WHERE owner = ? AND key = ?").get(scope, key)?.vector);
    return valid(vector) ? vector : undefined;
  }

  function put(owner, query, vector) {
    if (!valid(vector)) return;
    const scope = ownerKey(owner);
    const key = queryKey(query);
    const persisted = withDisk(true, database => {
      database.exec(`CREATE TABLE IF NOT EXISTS query_vectors (
        serial INTEGER PRIMARY KEY, owner TEXT NOT NULL, key TEXT NOT NULL, vector BLOB NOT NULL,
        UNIQUE(owner, key))`);
      database.transaction(() => {
        database.prepare("INSERT OR REPLACE INTO query_vectors (owner, key, vector) VALUES (?, ?, ?)").run(scope, key, vector);
        database.prepare(`DELETE FROM query_vectors WHERE serial IN (
          SELECT serial FROM query_vectors WHERE owner = ? ORDER BY serial DESC LIMIT -1 OFFSET ?)`).run(scope, ACCOUNT_LIMIT);
        database.prepare(`DELETE FROM query_vectors WHERE serial IN (
          SELECT serial FROM query_vectors ORDER BY serial DESC LIMIT -1 OFFSET ?)`).run(CACHE_LIMIT);
      }).immediate();
      return true;
    });
    if (persisted) return;

    memory.delete(scope + key);
    memory.set(scope + key, vector);
    const accountKeys = [...memory.keys()].filter(cacheKey => cacheKey.startsWith(scope));
    if (accountKeys.length > ACCOUNT_LIMIT) memory.delete(accountKeys[0]);
    if (memory.size > CACHE_LIMIT) memory.delete(memory.keys().next().value);
  }

  return { get, put };
}

module.exports = { createQueryEmbeddingCache };
