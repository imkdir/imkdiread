const Database = require("better-sqlite3");
const { isDeepStrictEqual } = require("node:util");
const { initializeDatabase } = require("../app/utils/databaseSchema");
const { readerPreferencePatch } = require("../../shared/readerPreferences.mjs");
const { createReaderPreferenceStore } = require("../app/services/readerPreferences");

const tables = ["profile_reader_preferences", "profile_dictionary_search_sources"];
const draftColumn = "reader_preferences_json";

function prepareReaderPreferenceSchema(db) {
  // Derive the two definitions from the same authority as fresh installations.
  const reference = new Database(":memory:");
  let ddl;
  try {
    initializeDatabase(reference);
    const sql = reference.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?").pluck();
    ddl = tables.map(table => sql.get(table).replace(/^CREATE TABLE /, "CREATE TABLE IF NOT EXISTS "));
  } finally {
    reference.close();
  }

  return db.transaction(() => {
    for (const statement of ddl) db.exec(statement);
    if (!db.prepare("PRAGMA table_info(users)").all().some(column => column.name === draftColumn)) return 0;
    const store = createReaderPreferenceStore(db);
    let copied = 0;
    const rows = db.prepare("SELECT id, reader_preferences_json AS draft FROM users");
    for (const { id, draft } of rows.all()) {
      const value = JSON.parse(draft);
      const patch = readerPreferencePatch(value);
      if (!value || typeof value !== "object" || Array.isArray(value) ||
          Object.keys(value).some(key => !Object.hasOwn(patch, key))) {
        throw new Error("A draft reader preference could not be validated; its source was retained.");
      }
      if (!Object.keys(patch).length) continue;
      const prior = store.read(id);
      for (const key of Object.keys(patch)) {
        if (Object.hasOwn(prior, key) && !isDeepStrictEqual(prior[key], patch[key])) {
          throw new Error("Draft and typed reader preferences conflict; their source was retained.");
        }
      }
      const actual = store.merge(id, patch, { seed: true });
      if (!isDeepStrictEqual(actual, { ...prior, ...patch })) {
        throw new Error("Reader preference migration could not verify the copied values; its source was retained.");
      }
      copied++;
    }
    db.exec("ALTER TABLE users DROP COLUMN reader_preferences_json");
    return copied;
  }).immediate();
}

if (require.main === module) {
  const filename = process.env.DB_PATH;
  if (!filename) throw new Error("Specify DB_PATH for offline reader preference preparation.");
  const db = new Database(filename, { fileMustExist: true });
  try {
    db.pragma("foreign_keys = ON");
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'users'").get()) {
      throw new Error("Expected a Plato database with an existing users table.");
    }
    const copied = prepareReaderPreferenceSchema(db);
    console.log(`Typed reader preference schema is ready (${copied} draft profiles copied).`);
  } finally {
    db.close();
  }
}

module.exports = { prepareReaderPreferenceSchema };
