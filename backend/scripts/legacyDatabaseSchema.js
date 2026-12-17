const fs = require("fs");
const { prepareReaderPreferenceSchema } = require("./prepare-reader-preferences");
const path = require("path");
const { LIGHTHOUSE_URL } = require("../app/services/workArtworkStore");
const { resolveMediaDir } = require("../app/utils/paths");

const schemaPath = path.join(__dirname, "..", "db", "scheme.sql");
const currentSchemaSql = fs.readFileSync(schemaPath, "utf8");
// Older activity tables receive association_id before this index is built.
// Older quote tables likewise need their columns before installing the
// derived cache trigger; premature triggers block SQLite schema edits.
const quoteEmbeddingTriggerPattern = /CREATE TRIGGER IF NOT EXISTS quote_semantic_embedding_invalidate\b[\s\S]*?\nEND;/;
const quoteEmbeddingTrigger = currentSchemaSql.match(quoteEmbeddingTriggerPattern)?.[0];
const baseSchemaSql = currentSchemaSql
  .replace(/CREATE INDEX IF NOT EXISTS reading_activity_association_idx\s+ON user_reading_activities\(user_id, work_id, association_id, created_at\);/, "")
  .replace(quoteEmbeddingTriggerPattern, "");

function tableExists(db, tableName) {
  return !!db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName);
}

function getColumns(db, tableName) {
  if (!tableExists(db, tableName)) return [];
  return db.prepare(`PRAGMA table_info(${tableName})`).all();
}

function columnExists(db, tableName, columnName) {
  return getColumns(db, tableName).some((column) => column.name === columnName);
}

function ensureColumn(db, tableName, columnName, definition) {
  if (!tableExists(db, tableName) || columnExists(db, tableName, columnName)) {
    return false;
  }

  db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition};`);
  return true;
}

function applyBaseSchema(db) {
  db.exec(baseSchemaSql);
  if (quoteEmbeddingTrigger) {
    const columns = new Set(getColumns(db, "work_quotes").map(({ name }) => name));
    if (["quote", "user_id", "quote_hidden", "personal_work_id", "private_source_membership_id"].every(name => columns.has(name))) {
      db.exec(quoteEmbeddingTrigger);
    }
  }
  db.exec(`CREATE TABLE IF NOT EXISTS file_range_legacy_migration (kind TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS hosted_pdf_legacy_import (id INTEGER PRIMARY KEY CHECK (id = 1));
    CREATE TABLE IF NOT EXISTS conversation_transcript_legacy_migration (id INTEGER PRIMARY KEY CHECK (id = 1));`);
}

function dropSeriesTable(db) {
  if (!tableExists(db, "series")) {
    return false;
  }

  db.exec("DROP TABLE IF EXISTS series;");
  return true;
}

function migrateLegacyPdfSchema(db) {
  const tablePairs = [
    ["pdfs", "works"],
    ["pdf_tags", "work_tags"],
    ["pdf_authors", "work_authors"],
    ["pdf_quotes", "work_quotes"],
    ["user_pdf_interactions", "user_work_interactions"],
  ];

  const hasLegacy = tablePairs.some(([legacy]) => tableExists(db, legacy));
  if (!hasLegacy) {
    return false;
  }

  for (const [legacy, modern] of tablePairs) {
    if (tableExists(db, legacy) && tableExists(db, modern)) {
      throw new Error(`Mixed schema detected: both ${legacy} and ${modern} exist.`);
    }
  }

  db.exec("PRAGMA foreign_keys = OFF;");
  try {
    if (tableExists(db, "pdfs")) db.exec("ALTER TABLE pdfs RENAME TO works;");
    if (tableExists(db, "pdf_tags")) {
      db.exec("ALTER TABLE pdf_tags RENAME TO work_tags;");
    }
    if (tableExists(db, "pdf_authors")) {
      db.exec("ALTER TABLE pdf_authors RENAME TO work_authors;");
    }
    if (tableExists(db, "pdf_quotes")) {
      db.exec("ALTER TABLE pdf_quotes RENAME TO work_quotes;");
    }
    if (tableExists(db, "user_pdf_interactions")) {
      db.exec(
        "ALTER TABLE user_pdf_interactions RENAME TO user_work_interactions;",
      );
    }

    if (columnExists(db, "work_tags", "pdf_id")) {
      db.exec("ALTER TABLE work_tags RENAME COLUMN pdf_id TO work_id;");
    }
    if (columnExists(db, "work_authors", "pdf_id")) {
      db.exec("ALTER TABLE work_authors RENAME COLUMN pdf_id TO work_id;");
    }
    if (columnExists(db, "work_quotes", "pdf_id")) {
      db.exec("ALTER TABLE work_quotes RENAME COLUMN pdf_id TO work_id;");
    }
    if (columnExists(db, "user_work_interactions", "pdf_id")) {
      db.exec(
        "ALTER TABLE user_work_interactions RENAME COLUMN pdf_id TO work_id;",
      );
    }
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }

  return true;
}

function isAuthorSchemaMigrated(db) {
  return (
    columnExists(db, "authors", "id") &&
    columnExists(db, "authors", "bio") &&
    columnExists(db, "work_authors", "author_id") &&
    columnExists(db, "user_author_interactions", "author_id")
  );
}

function hasLegacyAuthorSchema(db) {
  return (
    columnExists(db, "authors", "name") &&
    !columnExists(db, "authors", "id") &&
    columnExists(db, "work_authors", "author_name") &&
    columnExists(db, "user_author_interactions", "author_name")
  );
}

function migrateAuthorsToIdSchema(db) {
  if (isAuthorSchemaMigrated(db)) {
    return false;
  }

  if (
    !tableExists(db, "authors") ||
    !tableExists(db, "work_authors") ||
    !tableExists(db, "user_author_interactions")
  ) {
    return false;
  }

  if (!hasLegacyAuthorSchema(db)) {
    return false;
  }

  db.exec("PRAGMA foreign_keys = OFF;");
  try {
    db.exec("BEGIN TRANSACTION;");

    db.exec(`
      CREATE TABLE authors_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL,
        bio TEXT,
        goodreads_id TEXT
      );

      INSERT INTO authors_new (name, bio, goodreads_id)
      SELECT name, NULL, goodreads_id
      FROM authors
      ORDER BY rowid;

      CREATE TABLE work_authors_new (
        work_id TEXT,
        author_id INTEGER,
        FOREIGN KEY(work_id) REFERENCES works(id) ON DELETE CASCADE,
        FOREIGN KEY(author_id) REFERENCES authors_new(id) ON DELETE CASCADE,
        UNIQUE(work_id, author_id)
      );

      INSERT INTO work_authors_new (work_id, author_id)
      SELECT work_authors.work_id, authors_new.id
      FROM work_authors
      JOIN authors_new ON authors_new.name = work_authors.author_name;

      CREATE TABLE user_author_interactions_new (
        user_id TEXT,
        author_id INTEGER,
        followed BOOLEAN DEFAULT 0,
        PRIMARY KEY (user_id, author_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (author_id) REFERENCES authors_new(id) ON DELETE CASCADE
      );

      INSERT INTO user_author_interactions_new (user_id, author_id, followed)
      SELECT user_author_interactions.user_id, authors_new.id, user_author_interactions.followed
      FROM user_author_interactions
      JOIN authors_new ON authors_new.name = user_author_interactions.author_name;

      DROP TABLE work_authors;
      DROP TABLE user_author_interactions;
      DROP TABLE authors;

      ALTER TABLE authors_new RENAME TO authors;
      ALTER TABLE work_authors_new RENAME TO work_authors;
      ALTER TABLE user_author_interactions_new RENAME TO user_author_interactions;
    `);

    db.exec("COMMIT;");
  } catch (error) {
    db.exec("ROLLBACK;");
    throw error;
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }

  return true;
}

// Keep the latest timestamp in a run of repeated same-day saves. A return
// to an earlier page after a different save remains a separate activity.
function removeRepeatedReadingActivities(db) {
  db.exec(`
    WITH ordered AS (
      SELECT rowid, current_page, page_count, trim(coalesce(notes, '')) AS note,
        lead(rowid) OVER progress AS next_row,
        lead(current_page) OVER progress AS next_page,
        lead(page_count) OVER progress AS next_total,
        lead(trim(coalesce(notes, ''))) OVER progress AS next_note
      FROM user_reading_activities
      WHERE user_id IS NOT NULL AND work_id IS NOT NULL AND book_leaf_id IS NULL AND date(created_at) IS NOT NULL
      WINDOW progress AS (
        PARTITION BY user_id, work_id, association_id, date(created_at)
        ORDER BY datetime(created_at), rowid
      )
    )
    DELETE FROM user_reading_activities
    WHERE rowid IN (
      SELECT rowid FROM ordered
      WHERE next_row IS NOT NULL AND current_page IS next_page AND page_count IS next_total AND note = next_note
    )
  `);
}

function migrateRepeatedReadingActivities(db) {
  if (db.pragma("user_version", { simple: true }) >= 1) return;
  db.transaction(() => {
    if (db.pragma("user_version", { simple: true }) >= 1) return;
    removeRepeatedReadingActivities(db);
    db.pragma("user_version = 1");
  }).immediate();
}

function migrateReadingProgressToActivities(db) {
  if (!tableExists(db, "work_quotes")) {
    throw new Error("work_quotes table not found.");
  }

  applyBaseSchema(db);
  ensureColumn(db, "user_reading_activities", "association_id", "TEXT");
  ensureColumn(db, "user_reading_activities", "file_context", "TEXT");

  // This migration also runs as a standalone command against older databases.
  ensureColumn(db, "user_reading_activities", "book_leaf_id", "TEXT");
  const publicQuoteFilter = [
    columnExists(db, "work_quotes", "private_source_membership_id") && " AND work_quotes.private_source_membership_id IS NULL",
    columnExists(db, "work_quotes", "quote_hidden") && " AND work_quotes.quote_hidden = 0",
  ].filter(Boolean).join("");
  const legacyProgressCount = db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM work_quotes
       WHERE work_id IS NOT NULL${publicQuoteFilter} AND (quote = '' OR quote LIKE '@notes:%')`,
    )
    .get().count;

  if (!legacyProgressCount) {
    return false;
  }

  db.exec("PRAGMA foreign_keys = OFF;");

  try {
    db.exec("BEGIN TRANSACTION;");

    db.exec(`
      INSERT INTO user_reading_activities (
        user_id,
        work_id,
        notes,
        current_page,
        page_count,
        created_at
      )
      SELECT
        work_quotes.user_id,
        work_quotes.work_id,
        CASE
          WHEN work_quotes.quote LIKE '@notes:%' THEN substr(work_quotes.quote, 8)
          ELSE ''
        END AS notes,
        work_quotes.page_number AS current_page,
        works.page_count,
        work_quotes.created_at
      FROM work_quotes
      JOIN works ON works.id = work_quotes.work_id
      WHERE (work_quotes.quote = '' OR work_quotes.quote LIKE '@notes:%')${publicQuoteFilter};

      DELETE FROM work_quotes
      WHERE work_id IS NOT NULL${publicQuoteFilter} AND (quote = '' OR quote LIKE '@notes:%');
    `);

    removeRepeatedReadingActivities(db);
    db.exec("COMMIT;");
  } catch (error) {
    db.exec("ROLLBACK;");
    throw error;
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }

  return true;
}

function migratePersonalCompanions(db) {
  const legacy = ["work_quotes", "vocabularies"].filter((table) => !columnExists(db, table, "personal_work_id"));
  if (!legacy.length) return;

  // Keep the table names used by conversations and quote tags, and retain issued IDs.
  const foreignKeys = db.pragma("foreign_keys", { simple: true });
  db.pragma("foreign_keys = OFF");
  try {
    db.transaction(() => {
      for (const table of legacy) {
        if (columnExists(db, table, "personal_work_id")) continue;
        const next = table + "_with_personal_books";
        const start = baseSchemaSql.indexOf("CREATE TABLE IF NOT EXISTS " + table + " (");
        const end = baseSchemaSql.indexOf("\n);", start) + 3;
        const definition = baseSchemaSql.slice(start, end).replace("IF NOT EXISTS " + table, next);
        const existing = db.prepare("SELECT type, sql FROM sqlite_master WHERE tbl_name = ? AND sql IS NOT NULL AND type IN ('index', 'trigger')").all(table);
        const sequence = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = ?").get(table)?.seq;
        db.exec(definition);
        const previousColumns = new Set(getColumns(db, table).map(({ name }) => name));
        const columns = getColumns(db, next).map(({ name }) => name).filter((name) => previousColumns.has(name)).join(", ");
        db.exec(`INSERT INTO ${next} (${columns}) SELECT ${columns} FROM ${table};
          DROP TABLE ${table};
          ALTER TABLE ${next} RENAME TO ${table};`);
        if (sequence !== undefined) {
          db.prepare("DELETE FROM sqlite_sequence WHERE name = ?").run(table);
          db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)").run(table, sequence);
        }
        for (const { sql } of existing) db.exec(sql);
      }
      for (const table of ["work_quotes", "quote_tags", "conversations", "vocabularies"]) {
        if (db.pragma(`foreign_key_check(${table})`).length) {
          throw new Error("Could not migrate reading companions: invalid references in " + table);
        }
      }
    })();
  } finally {
    db.pragma("foreign_keys = " + (foreignKeys ? "ON" : "OFF"));
  }
}

function migratePersonalCatalogueFiles(db) {
  if (!tableExists(db, "personal_catalogue_files")) return;
  db.transaction(() => {
    if (!tableExists(db, "personal_catalogue_files")) return;
    // Use the entire PDF for legacy associations. Page one and saved page
    // numbers are separate, already-physical coordinates.
    db.exec(`
      INSERT INTO personal_catalogue_pdf_files (user_id, source_id, path)
      SELECT user_id, source_id, path FROM personal_catalogue_files;

      INSERT INTO personal_catalogue_work_files (user_id, work_id, file_id, edition)
      SELECT legacy.user_id, legacy.work_id, pdf.id, legacy.edition
      FROM personal_catalogue_files legacy
      JOIN personal_catalogue_pdf_files pdf
        ON pdf.user_id = legacy.user_id AND pdf.source_id = legacy.source_id AND pdf.path = legacy.path;
    `);
    if (db.pragma("foreign_key_check(personal_catalogue_pdf_files)").length ||
        db.pragma("foreign_key_check(personal_catalogue_work_files)").length) {
      throw new Error("Could not migrate personal PDF associations: invalid catalogue references.");
    }
    db.exec("DROP TABLE personal_catalogue_files");
  }).immediate();
}

// Upgrade before applying the base schema: it contains indexes on logical_work_id.
// Keep the membership IDs and all dependent associations/records intact. SQLite's
// table rename rewrites foreign key references; no intellectual data is copied.
function migrateLibraryMemberships(db) {
  db.transaction(() => {
    const legacy = tableExists(db, "personal_catalogue_works");
    if (legacy && tableExists(db, "library_work_memberships")) {
      throw new Error("Mixed Library membership schema; restore the previous database before upgrading.");
    }
    if (legacy) db.exec("ALTER TABLE personal_catalogue_works RENAME TO library_work_memberships");
    if (!tableExists(db, "library_work_memberships")) return;
    ensureColumn(db, "library_work_memberships", "logical_work_id", "TEXT REFERENCES works(id) ON UPDATE CASCADE ON DELETE RESTRICT");
    if (tableExists(db, "catalogue_library_links")) {
      db.exec(`UPDATE library_work_memberships AS m SET logical_work_id = (
        SELECT l.catalogue_work_id FROM catalogue_library_links l WHERE l.user_id = m.user_id AND l.personal_work_id = m.id
      ) WHERE EXISTS (SELECT 1 FROM catalogue_library_links l WHERE l.user_id = m.user_id AND l.personal_work_id = m.id)`);
      if (db.prepare(`SELECT 1 FROM catalogue_library_links l LEFT JOIN library_work_memberships m
        ON m.id = l.personal_work_id AND m.user_id = l.user_id AND m.logical_work_id = l.catalogue_work_id
        WHERE m.id IS NULL LIMIT 1`).get()) throw new Error("Could not migrate Library membership ownership.");
      db.exec("DROP TABLE catalogue_library_links");
    }
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_library_membership_logical ON library_work_memberships(user_id, logical_work_id);
      CREATE INDEX IF NOT EXISTS idx_library_membership_work ON library_work_memberships(logical_work_id)`);
    if (db.pragma("foreign_key_check(library_work_memberships)").length) throw new Error("Invalid Library membership references.");
  }).immediate();
}

// Convert linked quotations without changing their IDs, visibility, source
// associations, or conversation/receipt dependencies. Unassigned historical
// quotes are deliberately not published or assigned a speculative Work.
function migrateCanonicalQuotes(db) {
  db.transaction(() => {
    ensureColumn(db, "work_quotes", "private_source_membership_id",
      "TEXT CHECK (private_source_membership_id IS NULL OR (work_id IS NOT NULL AND personal_work_id IS NULL AND user_id IS NOT NULL))");
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_quote_private_import
      ON work_quotes(private_source_membership_id, local_import_id)`);
    const { canonicalizeMembershipQuotes } = require("../app/services/readerWork");
    const rows = db.prepare(`SELECT DISTINCT m.user_id, m.id, m.logical_work_id
      FROM library_work_memberships m JOIN work_quotes q ON q.personal_work_id = m.id AND q.user_id = m.user_id
      WHERE m.logical_work_id IS NOT NULL`).all();
    for (const row of rows) canonicalizeMembershipQuotes(db, row.user_id, row.id, row.logical_work_id);
    if (db.pragma("foreign_key_check(work_quotes)").length) throw new Error("Invalid canonical quote references.");
  }).immediate();
}

// The prior uniqueness constraint conflated public and private vocabulary
// once they share a canonical Work. Rebuild it without changing word IDs.
function migrateCanonicalVocabulary(db) {
  db.transaction(() => {
    if (!columnExists(db, "vocabularies", "private_context")) {
      const start = baseSchemaSql.indexOf("CREATE TABLE IF NOT EXISTS vocabularies (");
      const end = baseSchemaSql.indexOf("\n);", start) + 3;
      const definition = baseSchemaSql.slice(start, end).replace("IF NOT EXISTS vocabularies", "vocabularies_canonical");
      const sequence = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'vocabularies'").get()?.seq;
      const existing = db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name = 'vocabularies' AND sql IS NOT NULL AND type IN ('index','trigger')").all();
      db.exec(definition);
      db.exec(`INSERT INTO vocabularies_canonical (id, user_id, work_id, personal_work_id, private_context, word, word_data, created_at)
        SELECT id, user_id, work_id, personal_work_id, personal_work_id IS NOT NULL, word, word_data, created_at FROM vocabularies;
        DROP TABLE vocabularies;
        ALTER TABLE vocabularies_canonical RENAME TO vocabularies;`);
      if (sequence !== undefined) {
        db.prepare("DELETE FROM sqlite_sequence WHERE name = 'vocabularies'").run();
        db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('vocabularies', ?)").run(sequence);
      }
      for (const { sql } of existing) db.exec(sql);
    }
    const { canonicalizeMembershipVocabulary } = require("../app/services/readerWork");
    const memberships = db.prepare(`SELECT DISTINCT m.user_id, m.id, m.logical_work_id
      FROM library_work_memberships m JOIN vocabularies v ON v.personal_work_id = m.id AND v.user_id = m.user_id
      WHERE m.logical_work_id IS NOT NULL`).all();
    for (const member of memberships) canonicalizeMembershipVocabulary(db, member.user_id, member.id, member.logical_work_id);
    if (db.pragma("foreign_key_check(vocabularies)").length) throw new Error("Invalid canonical vocabulary references.");
  }).immediate();
}

function migrateWorkConversations(db) {
  if (!db.pragma("foreign_key_list(conversations)").some(fk => fk.table === "work_quotes")) return;
  const foreignKeys = db.pragma("foreign_keys", { simple: true });
  db.pragma("foreign_keys = OFF");
  try {
    db.transaction(() => {
      // Existing request receipts, context limits and checkpoints retain the same
      // root/message IDs and exact legacy source snapshot for revision replay.
      // Never infer conversation identity from a saved quote after this migration.
      const candidates = db.prepare(`SELECT q.* FROM work_quotes q WHERE
        EXISTS (SELECT 1 FROM conversations c WHERE c.quote_id = q.id)
        OR q.explanation IS NOT NULL
        OR EXISTS (SELECT 1 FROM quote_chat_checkpoints c WHERE c.quote_id = q.id)
        OR EXISTS (SELECT 1 FROM quote_chat_context_limits c WHERE c.quote_id = q.id)`).all();
      const tags = db.prepare("SELECT name FROM quote_tags WHERE quote_id = ? ORDER BY rowid ASC");
      const first = db.prepare("SELECT content FROM conversations WHERE quote_id = ? AND role = 'user' ORDER BY datetime(created_at), id LIMIT 1");
      const insert = db.prepare(`INSERT INTO work_conversations
        (id, work_id, personal_work_id, private_source_membership_id, user_id, title, source_text,
         page_number, source_pdf, source_association_id, legacy_explanation, legacy_tags, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const row of candidates) {
        const title = (first.get(row.id)?.content?.trim() || row.quote?.trim() || "New conversation").slice(0, 160);
        insert.run(row.id, row.work_id, row.personal_work_id, row.private_source_membership_id, row.user_id, title,
          row.quote, row.page_number, row.source_pdf, row.source_association_id, row.explanation,
          JSON.stringify(tags.all(row.id).map(entry => entry.name)), row.created_at);
      }
      const highWater = Math.max(db.prepare("SELECT coalesce(max(id), 0) AS id FROM work_quotes").get().id,
        db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'work_quotes'").get()?.seq ?? 0,
        db.prepare("SELECT coalesce(max(quote_id), 0) AS id FROM quote_chat_receipts").get().id);
      db.prepare("DELETE FROM sqlite_sequence WHERE name = 'work_conversations'").run();
      db.prepare("INSERT INTO sqlite_sequence(name, seq) VALUES ('work_conversations', ?)").run(highWater);
      for (const name of ["quote_chat_checkpoint_conversation_update", "quote_chat_checkpoint_conversation_delete", "quote_chat_checkpoint_source_update",
        "quote_chat_limit_conversation_insert", "quote_chat_limit_conversation_update", "quote_chat_limit_conversation_delete", "quote_chat_limit_source_update",
        "conversation_message_embedding_invalidate", "conversation_owner_embedding_invalidate"]) {
        db.exec(`DROP TRIGGER IF EXISTS ${name}`);
      }
      for (const table of ["conversations", "quote_chat_checkpoints", "quote_chat_context_limits"]) {
        const next = table + "_conversation_root";
        const start = baseSchemaSql.indexOf("CREATE TABLE IF NOT EXISTS " + table + " (");
        const end = baseSchemaSql.indexOf("\n);", start) + 3;
        const definition = baseSchemaSql.slice(start, end).replace("IF NOT EXISTS " + table, next);
        const sequence = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = ?").get(table)?.seq;
        db.exec(definition);
        const columns = getColumns(db, next).map(({ name }) => name).join(", ");
        db.exec(`INSERT INTO ${next} (${columns}) SELECT ${columns} FROM ${table}; DROP TABLE ${table}; ALTER TABLE ${next} RENAME TO ${table};`);
        if (sequence !== undefined) {
          db.prepare("DELETE FROM sqlite_sequence WHERE name = ?").run(table);
          db.prepare("INSERT INTO sqlite_sequence(name, seq) VALUES (?, ?)").run(table, sequence);
        }
      }
      // Visible quotes retain their original IDs, artwork, tags and text.
      // Their migrated conversations no longer read or mutate those records.
      db.exec(`UPDATE work_quotes SET explanation = NULL WHERE id IN (SELECT id FROM work_conversations);`);
      // Keep retired hidden legacy rows for old quote receipts; they are not conversation owners.
      applyBaseSchema(db);
      for (const table of ["work_conversations", "conversations", "quote_chat_checkpoints", "quote_chat_context_limits"]) {
        if (db.pragma(`foreign_key_check(${table})`).length) throw new Error("Invalid conversation references after migration: " + table);
      }
    }).immediate();
  } finally {
    db.pragma("foreign_keys = " + (foreignKeys ? "ON" : "OFF"));
  }
}

// Legacy conversation roots could contain an explanation without messages, or
// assistant messages without a reader turn. Materialize those missing rows
// once during schema preparation, not while reading or admitting a reply.
function migrateLegacyConversationTranscripts(db) {
  const completed = db.prepare("SELECT 1 FROM conversation_transcript_legacy_migration WHERE id = 1");
  if (completed.get()) return;
  db.transaction(() => {
    if (completed.get()) return;
    const candidates = db.prepare(`SELECT q.id, q.source_text, q.legacy_explanation, q.created_at
      FROM work_conversations q
      WHERE NOT EXISTS (SELECT 1 FROM conversations c WHERE c.quote_id = q.id AND c.role = 'user')
        AND (EXISTS (SELECT 1 FROM conversations c WHERE c.quote_id = q.id AND c.role = 'assistant')
          OR (q.legacy_explanation IS NOT NULL AND q.legacy_explanation != ''
            AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.quote_id = q.id)))`).all();
    const firstMessage = db.prepare(`SELECT created_at FROM conversations WHERE quote_id = ?
      ORDER BY datetime(created_at), id LIMIT 1`);
    const readerTimestamp = db.prepare(`SELECT CASE
      WHEN datetime(@root) < datetime(@first) THEN @root
      WHEN datetime(@first) IS NOT NULL THEN datetime(@first, '-1 second')
      ELSE coalesce(@root, @first, CURRENT_TIMESTAMP) END AS created_at`);
    const insert = db.prepare(`INSERT INTO conversations (role, content, created_at, quote_id)
      VALUES (?, ?, coalesce(?, CURRENT_TIMESTAMP), ?)`);
    const invalidateCheckpoint = db.prepare("DELETE FROM quote_chat_checkpoints WHERE quote_id = ?");
    const invalidateLimit = db.prepare("DELETE FROM quote_chat_context_limits WHERE quote_id = ?");
    for (const row of candidates) {
      const first = firstMessage.get(row.id);
      // A reconstructed reader turn must precede the existing assistant rows,
      // including when their timestamps are equal at SQLite's second precision.
      const createdAt = first
        ? readerTimestamp.get({ root: row.created_at, first: first.created_at }).created_at
        : row.created_at;
      insert.run("user", row.source_text, createdAt, row.id);
      if (!first) insert.run("assistant", row.legacy_explanation, createdAt, row.id);
      // The prefix changed, unlike an ordinary append. Preserve receipt
      // tombstones and original message IDs; never rewrite an issued revision.
      invalidateCheckpoint.run(row.id);
      invalidateLimit.run(row.id);
    }
    db.prepare("INSERT INTO conversation_transcript_legacy_migration (id) VALUES (1)").run();
  }).immediate();
}

function ensureDatabaseSchema(db, { mediaDir = resolveMediaDir() } = {}) {
  migrateLegacyPdfSchema(db);
  migrateAuthorsToIdSchema(db);
  migrateLibraryMemberships(db);
  db.transaction(() => {
    if (ensureColumn(db, "works", "artwork_url", "TEXT") && fs.existsSync(path.join(mediaDir, LIGHTHOUSE_URL.slice(1)))) {
      db.prepare("UPDATE works SET artwork_url = ? WHERE id = ?")
        .run(LIGHTHOUSE_URL, "to-the-lighthouse");
    }
  }).immediate();
  applyBaseSchema(db);
  // Older intents did not record a Work. Exact replay can still reconcile them.
  ensureColumn(db, "hosted_upload_intents", "work_id", "TEXT");
  migratePersonalCatalogueFiles(db);
  // Older databases required a PKCE verifier. The server now exchanges codes with its app secret.
  if (columnExists(db, "dropbox_oauth_requests", "verifier")) {
    db.exec("ALTER TABLE dropbox_oauth_requests DROP COLUMN verifier");
  }
  dropSeriesTable(db);

  ensureColumn(db, "authors", "bio", "TEXT");
  ensureColumn(db, "authors", "bio_quote", "TEXT");
  ensureColumn(db, "authors", "bio_quote_source", "TEXT");
  ensureColumn(db, "authors", "goodreads_id", "TEXT");
  ensureColumn(db, "authors", "avatar_url", "TEXT");
  ensureColumn(db, "authors", "open_library_id", "TEXT");
  ensureColumn(db, "work_quotes", "user_id", "TEXT REFERENCES users(id) ON DELETE CASCADE");
  ensureColumn(db, "work_quotes", "explanation", "TEXT");
  ensureColumn(db, "work_quotes", "quote_hidden", "INTEGER NOT NULL DEFAULT 0 CHECK (quote_hidden IN (0, 1))");
  ensureColumn(db, "quote_share_state", "style", "TEXT");
  ensureColumn(db, "work_quotes", "source_pdf", "TEXT");
  ensureColumn(db, "work_quotes", "source_association_id", "TEXT");
  ensureColumn(db, "work_pdf_highlights", "style", "TEXT NOT NULL DEFAULT 'underline' CHECK (style IN ('marker', 'underline'))");
  ensureColumn(db, "work_pdf_highlights", "color", "TEXT");
  ensureColumn(db, "reader_book_leaves", "cover", "TEXT");
  ensureColumn(db, "reader_book_leaves", "deleted", "INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1))");
  ensureColumn(db, "conversations", "quoted_texts", "TEXT");
  ensureColumn(db, "conversations", "selected_tools", "TEXT");
  ensureColumn(db, "conversations", "citation_key", "TEXT");
  ensureColumn(db, "conversations", "page_attachments", "TEXT");
  ensureColumn(db, "quote_prompts", "brief", "TEXT");
  ensureColumn(db, "quote_prompts", "source_prompt", "TEXT");
  migratePersonalCompanions(db);
  migrateCanonicalQuotes(db);
  migrateWorkConversations(db);
  migrateLegacyConversationTranscripts(db);
  migrateCanonicalVocabulary(db);
  ensureColumn(db, "users", "email", "TEXT");
  ensureColumn(db, "users", "avatar_url", "TEXT");
  ensureColumn(db, "users", "is_email_public", "BOOLEAN DEFAULT 0");
  ensureColumn(db, "users", "tagline", "TEXT");
  ensureColumn(db, "users", "banner_url", "TEXT");
  prepareReaderPreferenceSchema(db);
  ensureColumn(db, "user_work_interactions", "shelved_at", "TEXT");
  ensureColumn(db, "user_notifications", "archived_at", "DATETIME");
  ensureColumn(db, "works", "goodreads_id", "TEXT");
  ensureColumn(db, "works", "dropbox_link", "TEXT");
  ensureColumn(db, "works", "amazon_asin", "TEXT");
  ensureColumn(db, "works", "introduction", "TEXT");
  ensureColumn(db, "works", "publication_year", "INTEGER CHECK (publication_year IS NULL OR (typeof(publication_year) = 'integer' AND publication_year BETWEEN -9999 AND 9999 AND publication_year != 0))");
  for (const role of ["translators", "editors"]) ensureColumn(db, "works", role, "TEXT NOT NULL DEFAULT '[]'");
  for (const table of ["hosted_work_files", "personal_catalogue_work_files"]) ensureColumn(db, table, "bibliography", "TEXT NOT NULL DEFAULT '{}'");
  ensureColumn(db, "dropbox_connections", "selected_folders", "TEXT");
  ensureColumn(db, "works", "page_one", "INTEGER NOT NULL DEFAULT 1");
  ensureColumn(db, "works", "cover_pdf_file", "TEXT");
  ensureColumn(db, "works", "cover_pdf_page", "INTEGER");
  ensureColumn(db, "hosted_work_files", "edition", "TEXT");
  for (const table of ["hosted_work_files", "personal_catalogue_work_files"]) ensureColumn(db, table, "page_one_marked", "INTEGER CHECK (page_one_marked IS NULL OR page_one_marked IN (0, 1))");
  for (const table of ["hosted_work_files", "personal_catalogue_work_files"]) ensureColumn(db, table, "part_index", "INTEGER CHECK (part_index IS NULL OR (typeof(part_index) = 'integer' AND part_index >= 1))");
  ensureColumn(db, "personal_catalogue_work_files", "edition_label", "TEXT");
  ensureColumn(db, "personal_catalogue_work_files", "volume_index", "INTEGER CHECK (volume_index IS NULL OR (typeof(volume_index) = 'integer' AND volume_index >= 1))");
  db.transaction(() => {
    if (db.prepare("SELECT 1 FROM file_range_legacy_migration WHERE kind = 'personal'").get()) return;
    const rows = db.prepare(`SELECT w.user_id, w.id AS work_id, w.metadata, a.id, a.page_start, a.page_end
      FROM library_work_memberships w JOIN personal_catalogue_work_files a ON a.user_id = w.user_id AND a.work_id = w.id
      WHERE (SELECT count(*) FROM personal_catalogue_work_files x WHERE x.user_id = w.user_id AND x.work_id = w.id) = 1`).all();
    const update = db.prepare("UPDATE personal_catalogue_work_files SET page_start = ?, page_end = ? WHERE user_id = ? AND id = ?");
    for (const row of rows) {
      const metadata = JSON.parse(row.metadata);
      if (row.page_start !== 1 || row.page_end !== null) continue;
      const start = Number.isSafeInteger(metadata.pageOne) && metadata.pageOne > 0 ? metadata.pageOne : 1;
      // Legacy pageCount was the physical PDF length, not a relative count.
      const end = Number.isSafeInteger(metadata.pageCount) && metadata.pageCount >= start ? metadata.pageCount : null;
      if (start !== 1 || end !== null) {
        update.run(start, end, row.user_id, row.id);
        db.prepare("UPDATE library_work_memberships SET revision = revision + 1 WHERE user_id = ? AND id = ?").run(row.user_id, row.work_id);
      }
    }
    db.prepare("INSERT INTO file_range_legacy_migration(kind) VALUES ('personal')").run();
  }).immediate();

  ensureColumn(db, "user_reading_activities", "association_id", "TEXT");
  ensureColumn(db, "user_reading_activities", "file_context", "TEXT");
  ensureColumn(db, "user_reading_activities", "book_leaf_id", "TEXT");
  ensureColumn(db, "user_reading_activities", "history_hidden", "INTEGER NOT NULL DEFAULT 0 CHECK (history_hidden IN (0, 1))");
  db.exec(`CREATE INDEX IF NOT EXISTS reading_activity_association_idx
    ON user_reading_activities(user_id, work_id, association_id, created_at)`);
  migrateReadingProgressToActivities(db);
  migrateRepeatedReadingActivities(db);
}

module.exports = {
  applyBaseSchema,
  columnExists,
  ensureColumn,
  ensureDatabaseSchema,
  migrateAuthorsToIdSchema,
  migrateLegacyPdfSchema,
  migrateReadingProgressToActivities,
  dropSeriesTable,
  tableExists,
};
