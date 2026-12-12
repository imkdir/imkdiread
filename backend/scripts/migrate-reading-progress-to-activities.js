const path = require("path");
const Database = require("better-sqlite3");
const {
  migrateReadingProgressToActivities,
} = require("./legacyDatabaseSchema");

const dbPath =
  process.env.DB_PATH || path.join(__dirname, "..", "db", "database.sqlite");
const db = new Database(dbPath);

try {
  const changed = migrateReadingProgressToActivities(db);
  console.log(
    changed
      ? "Reading progress migration completed."
      : "No quote-backed reading progress found. Nothing to migrate.",
  );
} catch (error) {
  console.error("Reading progress migration failed:", error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
