require("dotenv").config();
const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");
const { resolveMediaDir } = require("../app/utils/paths");

const COVER_EXTENSIONS = [".png", ".jpg", ".webp"];
const REFERENCING_TABLES = [
  "user_work_interactions",
  "work_tags",
  "work_authors",
  "work_quotes",
  "hosted_work_files",
  "hosted_work_volumes",
  "hosted_volume_work_files",
  "user_reading_activities",
  "user_work_alerts",
  "user_notifications",
  "vocabularies",
];

function tableExists(db, name) {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name),
  );
}

function planCoverRenames(renameMap, coversDir) {
  if (!coversDir || !fs.existsSync(coversDir)) return [];
  const entries = new Set(fs.readdirSync(coversDir));
  const renames = [];

  for (const [oldId, newId] of renameMap) {
    for (const ext of COVER_EXTENSIONS) {
      const fromName = `${oldId}${ext}`;
      if (!entries.has(fromName)) continue;
      const toName = `${newId}${ext}`;
      if (entries.has(toName) && !renameMap.has(toName.slice(0, -ext.length))) {
        throw new Error(`Cover collision: target already exists (${toName}).`);
      }
      renames.push({
        from: path.join(coversDir, fromName),
        to: path.join(coversDir, toName),
      });
    }
  }
  return renames;
}

function planFileRenames(renameMap, filesDir) {
  if (!filesDir || !fs.existsSync(filesDir)) return [];
  const entries = fs.readdirSync(filesDir).sort();
  const entrySet = new Set(entries);
  const oldIdsLongestFirst = [...renameMap.keys()].sort((a, b) => b.length - a.length);
  const renames = [];
  const targets = new Set();

  for (const filename of entries) {
    const matchedOldId = oldIdsLongestFirst.find(
      (oldId) =>
        filename.startsWith(`${oldId}.`) ||
        filename.startsWith(`${oldId}_`) ||
        filename.startsWith(`${oldId}-`),
    );
    if (!matchedOldId) continue;

    const newId = renameMap.get(matchedOldId);
    const nextFilename = `${newId}${filename.slice(matchedOldId.length)}`;
    if (nextFilename === filename) continue;
    if (targets.has(nextFilename) || entrySet.has(nextFilename)) {
      throw new Error(`File collision: target already exists (${nextFilename}).`);
    }
    targets.add(nextFilename);
    renames.push({
      from: path.join(filesDir, filename),
      to: path.join(filesDir, nextFilename),
    });
  }
  return renames;
}

function migrateWorkIdsToHyphens(db, { coversDir, filesDir, dryRun = false } = {}) {
  const allWorks = db.prepare("SELECT id FROM works ORDER BY id ASC").all().map((row) => row.id);
  const existingIds = new Set(allWorks);
  const renameMap = new Map();
  const seenTargets = new Set();

  for (const oldId of allWorks) {
    if (!oldId.includes("_")) continue;
    const newId = oldId.replace(/_/g, "-");
    if (existingIds.has(newId)) {
      throw new Error(`Work ID collision: '${oldId}' -> '${newId}' already exists in works.`);
    }
    if (seenTargets.has(newId)) {
      throw new Error(`Work ID collision: multiple works map to '${newId}'.`);
    }
    seenTargets.add(newId);
    renameMap.set(oldId, newId);
  }

  if (renameMap.size === 0) {
    return {
      worksUpdated: 0,
      coversRenamed: 0,
      filesRenamed: 0,
      notificationsPayloadUpdated: 0,
      dryRun,
    };
  }

  const coverRenames = planCoverRenames(renameMap, coversDir);
  const usesHostedMembership = (tableExists(db, "hosted_pdf_legacy_import") && db.prepare("SELECT 1 FROM hosted_pdf_legacy_import").get()) ||
    (tableExists(db, "hosted_pdf_files") && db.prepare("SELECT 1 FROM hosted_pdf_files LIMIT 1").get());
  const fileRenames = usesHostedMembership ? [] : planFileRenames(renameMap, filesDir);

  if (dryRun) {
    let notificationsPayloadUpdated = 0;
    if (tableExists(db, "user_notifications")) {
      const rows = db.prepare("SELECT id, payload FROM user_notifications WHERE payload IS NOT NULL").all();
      for (const row of rows) {
        try {
          const parsed = JSON.parse(row.payload);
          if (parsed && typeof parsed.work_id === "string" && renameMap.has(parsed.work_id)) {
            notificationsPayloadUpdated += 1;
          }
        } catch {
          // Ignore non-JSON payloads.
        }
      }
    }
    return {
      worksUpdated: renameMap.size,
      coversRenamed: coverRenames.length,
      filesRenamed: fileRenames.length,
      notificationsPayloadUpdated,
      dryRun: true,
    };
  }

  const activeTables = REFERENCING_TABLES.filter((table) => tableExists(db, table));
  let notificationsPayloadUpdated = 0;

  const previousFk = db.pragma("foreign_keys", { simple: true });
  db.pragma("foreign_keys = OFF");
  try {
    db.transaction(() => {
      const updateWork = db.prepare("UPDATE works SET id = ? WHERE id = ?");
      const tableStatements = activeTables.map((table) =>
        db.prepare(`UPDATE ${table} SET work_id = ? WHERE work_id = ?`),
      );

      for (const [oldId, newId] of renameMap) {
        updateWork.run(newId, oldId);
        for (const stmt of tableStatements) {
          stmt.run(newId, oldId);
        }
      }

      if (tableExists(db, "user_notifications")) {
        const rows = db.prepare("SELECT id, payload FROM user_notifications WHERE payload IS NOT NULL").all();
        const updatePayload = db.prepare("UPDATE user_notifications SET payload = ? WHERE id = ?");
        for (const row of rows) {
          let parsed;
          try {
            parsed = JSON.parse(row.payload);
          } catch {
            continue;
          }
          if (parsed && typeof parsed.work_id === "string" && renameMap.has(parsed.work_id)) {
            parsed.work_id = renameMap.get(parsed.work_id);
            updatePayload.run(JSON.stringify(parsed), row.id);
            notificationsPayloadUpdated += 1;
          }
        }
      }

      const fkViolations = db.pragma("foreign_key_check");
      if (fkViolations.length > 0) {
        throw new Error(`Foreign key check failed after migration: ${JSON.stringify(fkViolations.slice(0, 5))}`);
      }
    }).immediate();
  } finally {
    db.pragma(`foreign_keys = ${previousFk ? "ON" : "OFF"}`);
  }

  for (const { from, to } of coverRenames) {
    fs.renameSync(from, to);
  }
  for (const { from, to } of fileRenames) {
    fs.renameSync(from, to);
  }

  return {
    worksUpdated: renameMap.size,
    coversRenamed: coverRenames.length,
    filesRenamed: fileRenames.length,
    notificationsPayloadUpdated,
    dryRun: false,
  };
}

if (require.main === module) {
  const dryRun = process.argv.includes("--dry-run");
  const dbPath = process.env.DB_PATH || path.join(__dirname, "..", "db", "database.sqlite");
  const mediaDir = resolveMediaDir();
  const coversDir = path.join(mediaDir, "imgs", "covers");
  const filesDir = path.join(mediaDir, "files");

  const db = new Database(dbPath);
  try {
    const result = migrateWorkIdsToHyphens(db, { coversDir, filesDir, dryRun });
    console.log(JSON.stringify(result));
  } finally {
    db.close();
  }
}

module.exports = { migrateWorkIdsToHyphens };
