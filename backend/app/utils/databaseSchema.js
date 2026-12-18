const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

const schemaSql = ["scheme.sql", "signup-notices.sql"].map(name => fs.readFileSync(path.join(__dirname, "../../db", name), "utf8")).join("\n");
const schemaObjects = db => db.prepare(`SELECT type, name FROM sqlite_schema
  WHERE type IN ('table', 'index', 'trigger', 'view') AND name NOT LIKE 'sqlite_%'`).all();
const columns = (db, table) => db.pragma(`table_info(${JSON.stringify(table)})`);

// Provision a new database only. Never change the schema of an existing one.
function initializeDatabase(db) {
  db.transaction(() => {
    if (schemaObjects(db).length) throw new Error("Database is not empty; initialization refused.");
    db.exec(schemaSql);
  }).immediate();
}

// The runtime accepts the current schema, not a migration opportunity.
// Check the required objects and columns without rewriting existing data.
function assertDatabaseSchema(db) {
  const reference = new Database(":memory:");
  try {
    initializeDatabase(reference);
    const actual = new Set(schemaObjects(db).map(({ type, name }) => `${type}:${name}`));
    const missing = [];
    for (const { type, name } of schemaObjects(reference)) {
      if (!actual.has(`${type}:${name}`)) {
        missing.push(`${type} ${name}`);
        continue;
      }
      if (type !== "table") continue;
      const expected = new Set(columns(reference, name).map(column => column.name));
      const present = columns(db, name);
      const names = new Set(present.map(column => column.name));
      if (name === "users" && names.has("reader_preferences_json")) {
        missing.push("retired draft users.reader_preferences_json (prepare reader preferences offline)");
      }
      for (const column of expected) if (!names.has(column)) missing.push(`${name}.${column}`);
      for (const column of present) {
        if (!expected.has(column.name) && column.notnull && column.dflt_value === null && !column.pk) {
          missing.push(`obsolete required column ${name}.${column.name}`);
        }
      }
    }
    // Conversation messages must belong to conversation roots, not saved quotes.
    for (const table of ["conversations", "quote_chat_checkpoints", "quote_chat_context_limits"]) {
      if (!db.pragma(`foreign_key_list(${table})`).some(fk => fk.from === "quote_id" && fk.table === "work_conversations")) {
        missing.push(`${table}.quote_id conversation ownership`);
      }
    }
    if (missing.length) throw new Error(`Database schema is incompatible: ${missing.join(", ")}. Prepare a current database offline before starting Plato.`);
  } finally {
    reference.close();
  }
}

module.exports = { initializeDatabase, assertDatabaseSchema };
