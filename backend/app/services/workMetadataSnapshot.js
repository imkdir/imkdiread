const { createHash } = require("node:crypto");

function readWorkMetadataSnapshot(db, workService, id) {
  const row = db.prepare(
    "SELECT id, title, publication_year, goodreads_id, amazon_asin, introduction, translators, editors FROM works WHERE id = ?",
  ).get(id);
  if (!row) return null;
  const { authors, translators, editors, tags } = workService.getWorkWithRelations(row, null, { includeQuotes: false });
  const metadata = { ...row, authors, translators, editors, tags };
  const version = createHash("sha256").update(JSON.stringify(metadata)).digest("hex");
  return { metadata, version };
}
module.exports = { readWorkMetadataSnapshot };
