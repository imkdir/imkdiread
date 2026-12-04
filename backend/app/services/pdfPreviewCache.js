// Disposable, bounded image data in the existing SQLite store. Keeping quote
// ownership in the same database makes deletion (including cascades) atomic.
const MAX_ENTRIES = 128;
const MAX_BYTES = 64 * 1024 * 1024;
const TTL = 30 * 24 * 60 * 60 * 1000;

function createPdfPreviewCache(db, version) {
  const read = db.prepare(`SELECT image, kind FROM quote_pdf_previews
    WHERE quote_id = ? AND cache_key = ? AND renderer_version = ? AND expires_at > ?`);
  const has = db.prepare(`SELECT 1 FROM quote_pdf_previews
    WHERE quote_id = ? AND renderer_version = ? AND expires_at > ? LIMIT 1`);
  const touch = db.prepare(`UPDATE quote_pdf_previews SET accessed_at = ? WHERE cache_key = ?`);
  const obsolete = db.prepare(`DELETE FROM quote_pdf_previews
    WHERE renderer_version != ? OR expires_at <= ?`);
  const oldRevision = db.prepare(`DELETE FROM quote_pdf_previews WHERE quote_id = ? AND source_revision != ?`);
  const remove = db.prepare("DELETE FROM quote_pdf_previews WHERE cache_key = ?");
  const inventory = db.prepare(`SELECT cache_key, length(image) AS bytes FROM quote_pdf_previews
    ORDER BY accessed_at DESC, created_at DESC, cache_key`);
  const insert = db.prepare(`INSERT INTO quote_pdf_previews
    (quote_id, cache_key, source_revision, renderer_version, kind, image, created_at, accessed_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(cache_key) DO UPDATE SET image = excluded.image, kind = excluded.kind,
      accessed_at = excluded.accessed_at, expires_at = excluded.expires_at`);
  const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  function prune(now) {
    obsolete.run(version, now);
    let bytes = 0;
    for (const [index, entry] of inventory.all().entries()) {
      bytes += entry.bytes;
      if (index >= MAX_ENTRIES || bytes > MAX_BYTES) remove.run(entry.cache_key);
    }
  }

  // All mutating operations run in short transactions, never across rendering.
  const get = db.transaction((quoteId, key, revision, isCurrent) => {
    if (!isCurrent()) return null;
    const now = Date.now();
    obsolete.run(version, now);
    oldRevision.run(quoteId, revision);
    const entry = read.get(quoteId, key, version, now);
    if (!entry) return null;
    if (!entry.image.subarray(0, 8).equals(pngHeader)) { remove.run(key); return null; }
    touch.run(now, key);
    return { bytes: entry.image, kind: entry.kind };
  });
  const put = db.transaction((quoteId, key, revision, result, isCurrent) => {
    if (!isCurrent()) return;
    const now = Date.now();
    oldRevision.run(quoteId, revision);
    insert.run(quoteId, key, revision, version, result.kind, result.bytes, now, now, now + TTL);
    prune(now);
  });
  db.transaction(() => prune(Date.now())).immediate();
  return {
    has: (quoteId) => Boolean(has.get(quoteId, version, Date.now())),
    get: (...args) => get.immediate(...args),
    put: (...args) => put.immediate(...args),
  };
}

module.exports = { createPdfPreviewCache };
