const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");

const ARTWORK_PATH = "/imgs/work-artwork";
const LIGHTHOUSE_FILE = "to-the-lighthouse.png";
const LIGHTHOUSE_URL = `${ARTWORK_PATH}/${LIGHTHOUSE_FILE}`;
const EXTENSIONS = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

function artworkFilename({ bytes, contentType }) {
  const extension = EXTENSIONS[contentType];
  if (!extension) throw new Error("Unsupported Work artwork format.");
  const hash = createHash("sha256").update(bytes).digest("hex");
  return `${hash}.${extension}`;
}

function migrateLegacyWorkArtwork(db, mediaDir) {
  const directory = path.join(mediaDir, "imgs", "work-artwork");
  fs.mkdirSync(directory, { recursive: true });

  function publish(filename, bytes) {
    const target = path.join(directory, filename);
    if (fs.existsSync(target)) return;
    const staged = path.join(directory, `.upload-${randomUUID()}`);
    try {
      fs.writeFileSync(staged, bytes, { flag: "wx" });
      fs.linkSync(staged, target);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    } finally {
      fs.rmSync(staged, { force: true });
    }
  }

  const setUrl = db.prepare("UPDATE works SET artwork_url = ? WHERE id = ?");
  db.transaction(() => {
    db.prepare("UPDATE works SET artwork_url = ? WHERE artwork_url = ?")
      .run(LIGHTHOUSE_URL, `/api/work-artwork/${LIGHTHOUSE_FILE}`);
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'work_artworks'").get()) return;
    const legacy = db.prepare("SELECT content_type AS contentType, bytes FROM work_artworks WHERE work_id = ?");
    const remove = db.prepare("DELETE FROM work_artworks WHERE work_id = ?");
    const assignments = db.prepare("SELECT id, artwork_url FROM works WHERE artwork_url LIKE '/api/works/%/artwork?v=%'").all();
    for (const { id, artwork_url: url } of assignments) {
      if (!url.startsWith(`/api/works/${encodeURIComponent(id)}/artwork?v=`)) continue;
      const image = legacy.get(id);
      if (!image) continue;
      const filename = artworkFilename(image);
      publish(filename, image.bytes);
      setUrl.run(`${ARTWORK_PATH}/${filename}`, id);
      remove.run(id);
    }
  }).immediate();
}

const { isHostedPdfFilename } = require("../app/services/hostedPdfFiles");

function migrateLegacyHostedFiles(db, directory) {
  const imported = db.prepare("SELECT 1 FROM hosted_pdf_legacy_import WHERE id = 1");
  const markImported = db.prepare("INSERT INTO hosted_pdf_legacy_import (id) VALUES (1)");
  const pendingFilenames = db.prepare("SELECT DISTINCT filename FROM hosted_upload_intents");
  const listWorks = db.prepare("SELECT id FROM works");
  const savedFileSources = db.prepare(`SELECT id AS work_id, cover_pdf_file AS filename FROM works WHERE cover_pdf_file IS NOT NULL
    UNION SELECT q.work_id, q.source_pdf FROM work_quotes q JOIN works w ON w.id = q.work_id WHERE q.source_pdf IS NOT NULL
    UNION SELECT c.work_id, c.source_pdf FROM work_conversations c JOIN works w ON w.id = c.work_id WHERE c.source_pdf IS NOT NULL`);
  const findFile = db.prepare("SELECT id FROM hosted_pdf_files WHERE filename = ?");
  const insertFile = db.prepare("INSERT INTO hosted_pdf_files (filename) VALUES (?) RETURNING id");
  const attachFile = db.prepare("INSERT INTO hosted_work_files (work_id, file_id) VALUES (?, ?) RETURNING id");
  const importLegacyLinks = db.transaction((filenames) => {
    if (imported.get()) return;
    // A file awaiting its upload receipt already has an owner and destination.
    const claimed = new Set(pendingFilenames.pluck().all());
    const legacyFiles = filenames.filter(filename => !claimed.has(filename));
    if (!legacyFiles.length) return;
    const ordered = listWorks.all().map(({ id }) => id).sort((a, b) => b.length - a.length);
    if (!ordered.length) return;
    const knownOwners = new Map();
    for (const { work_id, filename } of savedFileSources.all()) {
      if (!isHostedPdfFilename(filename)) continue;
      const owners = knownOwners.get(filename) ?? new Set();
      owners.add(work_id);
      knownOwners.set(filename, owners);
    }
    const onDisk = new Set(legacyFiles);
    for (const filename of new Set([...legacyFiles, ...knownOwners.keys()])) {
      if (claimed.has(filename) || findFile.get(filename)) continue;
      const stem = filename.slice(0, -4);
      const strict = ordered.find((id) => stem === id || stem.startsWith(id + "_") || stem.startsWith(id + "-"));
      const loose = strict ? [] : ordered.filter((id) => stem.startsWith(id));
      const inferred = strict ?? (loose.length === 1 ? loose[0] : undefined);
      const saved = knownOwners.get(filename);
      const [recorded] = saved?.size === 1 ? saved : [];
      // An available file keeps its legacy catalogue owner. Recover missing
      // files only from an unambiguous Work reference, without guessing a new owner.
      const owner = onDisk.has(filename) ? inferred ?? recorded : (!inferred || inferred === recorded ? recorded : undefined);
      if (owner) attachFile.get(owner, insertFile.get(filename).id);
    }
    markImported.run();
  });

  const legacyRangesMigrated = db.prepare("SELECT 1 FROM file_range_legacy_migration WHERE kind = 'hosted'");
  const migrateLegacyRanges = db.transaction(() => {
    if (legacyRangesMigrated.get()) return;
    db.exec(`UPDATE hosted_work_files AS a SET
      page_start = (SELECT max(1, coalesce(w.page_one, 1)) FROM works w WHERE w.id = a.work_id),
      page_end = (SELECT CASE WHEN w.page_count >= max(1, coalesce(w.page_one, 1)) THEN w.page_count ELSE NULL END FROM works w WHERE w.id = a.work_id)
      WHERE a.page_start = 1 AND a.page_end IS NULL
        AND (SELECT count(*) FROM hosted_work_files x WHERE x.work_id = a.work_id) = 1`);
    db.prepare("INSERT INTO file_range_legacy_migration(kind) VALUES ('hosted')").run();
  });

  const files = fs.existsSync(directory) ? fs.readdirSync(directory).filter(name => {
    if (!isHostedPdfFilename(name)) return false;
    const file = path.join(directory, name);
    try {
      if (!fs.lstatSync(file).isFile()) return false;
      fs.accessSync(file, fs.constants.R_OK);
      return true;
    } catch (error) {
      if (["ENOENT", "ENOTDIR", "ENAMETOOLONG", "EACCES", "EPERM", "EIO", "ESTALE"].includes(error.code)) return false;
      throw error;
    }
  }).sort() : [];
  if (!imported.get() && files.length && listWorks.get()) importLegacyLinks.immediate(files);
  if (imported.get() && !legacyRangesMigrated.get()) migrateLegacyRanges.immediate();
}

module.exports = { migrateLegacyWorkArtwork, migrateLegacyHostedFiles };
