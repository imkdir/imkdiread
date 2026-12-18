const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");
const { assertDatabaseSchema } = require("../app/utils/databaseSchema");

const dbPath = process.argv[2];
if (!dbPath) throw new Error("Pass the existing database path explicitly.");
const db = new Database(dbPath, { fileMustExist: true });
try {
  db.transaction(() => {
    db.exec(fs.readFileSync(path.join(__dirname, "../db/signup-notices.sql"), "utf8"));
    assertDatabaseSchema(db);
  }).immediate();
  console.log("Signup notice queue is ready. No notices were generated.");
} finally {
  db.close();
}
