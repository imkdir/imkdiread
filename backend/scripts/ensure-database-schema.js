const path = require("path");
const { resolveMediaDir } = require("../app/utils/paths");
const { migrateLegacyWorkArtwork, migrateLegacyHostedFiles } = require("./legacyMedia");
const Database = require("better-sqlite3");
const { ensureDatabaseSchema } = require("./legacyDatabaseSchema");

const dbPath = process.env.DB_PATH;
if (!dbPath) throw new Error("Specify DB_PATH for offline pre-release conversion.");
const db = new Database(dbPath, { fileMustExist: true });

try {
  const mediaDir = resolveMediaDir();
  ensureDatabaseSchema(db, { mediaDir });
  // Media conversion is opt-in and must target an explicit inventory.
  if (process.env.MEDIA_DIR) {
    migrateLegacyWorkArtwork(db, mediaDir);
    migrateLegacyHostedFiles(db, path.join(mediaDir, "files"));
  }
  console.log(`Database schema is ready at ${dbPath}.`);
} catch (error) {
  console.error("Failed to ensure database schema:", error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
