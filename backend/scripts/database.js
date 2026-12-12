const path = require("node:path");
const Database = require("better-sqlite3");
const { initializeDatabase, assertDatabaseSchema } = require("../app/utils/databaseSchema");

const action = process.argv[2];
if (!["init", "check"].includes(action)) throw new Error("Expected init or check.");
const dbPath = process.env.DB_PATH || path.join(__dirname, "../db/database.sqlite");
const db = new Database(dbPath, action === "check" ? { readonly: true, fileMustExist: true } : {});
try {
  if (action === "init") initializeDatabase(db);
  assertDatabaseSchema(db);
  console.log(`Database schema is ready at ${dbPath}.`);
} finally {
  db.close();
}
