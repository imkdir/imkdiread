const personalWorkPrefix = "personal-";
const isPersonalWorkId = (id) => /^personal-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);

function uploadedCoverURL(id, revision) {
  return `/api/personal-catalogue/works/${id}/cover?v=${revision}`;
}

function getReaderWork(db, id, userId) {
  if (!isPersonalWorkId(id)) {
    const row = db.prepare("SELECT id, title FROM works WHERE id = ?").get(id);
    return row && { ...row, storageId: row.id, column: "work_id", personal: false, logicalId: row.id };
  }
  const storageId = id.slice(personalWorkPrefix.length);
  const row = db.prepare(`SELECT w.metadata, w.revision, w.logical_work_id, c.work_id IS NOT NULL AS uploaded_cover
    FROM library_work_memberships w LEFT JOIN personal_catalogue_covers c ON c.work_id = w.id
    WHERE w.id = ? AND w.user_id = ?`).get(storageId, userId);
  if (!row) return undefined;
  const linked = row.logical_work_id ? db.prepare("SELECT id, title FROM works WHERE id = ?").get(row.logical_work_id) : undefined;
  // Canonical members do not derive bibliographic identity from historical private metadata.
  const { title, coverUrl } = linked ? {} : JSON.parse(row.metadata);
  return {
    id, storageId, title: linked?.title ?? title, logicalId: linked?.id ?? id, column: "personal_work_id", personal: true,
    coverUrl: row.uploaded_cover ? uploadedCoverURL(storageId, row.revision) : coverUrl,
  };
}

function sameReaderWork(db, left, right, userId) {
  if (left === right) return true;
  const a = getReaderWork(db, left, userId);
  const b = getReaderWork(db, right, userId);
  return Boolean(a && b && a.logicalId === b.logicalId);
}

function quoteForReader({ personal_work_id: personalId, local_import_id: _localId, source_association_id: associationId, ...quote }, db) {
  if (personalId) {
    quote.work_id = personalWorkPrefix + personalId;
    const link = db?.prepare("SELECT logical_work_id AS catalogue_work_id FROM library_work_memberships WHERE user_id = ? AND id = ? AND logical_work_id IS NOT NULL").get(quote.user_id, personalId);
    if (link) quote.logical_work_id = link.catalogue_work_id;
    if (associationId) quote.source_association_id = associationId;
  }
  return quote;
}

module.exports = { getReaderWork, sameReaderWork, isPersonalWorkId, quoteForReader, uploadedCoverURL };
