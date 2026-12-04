const personalWorkPrefix = "personal-";
const isPersonalWorkId = (id) => /^personal-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);

function uploadedCoverURL(id, revision) {
  return `/api/personal-catalogue/works/${id}/cover?v=${revision}`;
}

function getReaderWork(db, id, userId) {
  if (!isPersonalWorkId(id)) {
    const row = db.prepare("SELECT id, title FROM works WHERE id = ?").get(id);
    return row && { ...row, storageId: row.id, column: "work_id", personal: false };
  }
  const storageId = id.slice(personalWorkPrefix.length);
  const row = db.prepare(`SELECT w.metadata, w.revision, c.work_id IS NOT NULL AS uploaded_cover
    FROM personal_catalogue_works w LEFT JOIN personal_catalogue_covers c ON c.work_id = w.id
    WHERE w.id = ? AND w.user_id = ?`).get(storageId, userId);
  if (!row) return undefined;
  const { title, coverUrl } = JSON.parse(row.metadata);
  return {
    id, storageId, title, column: "personal_work_id", personal: true,
    coverUrl: row.uploaded_cover ? uploadedCoverURL(storageId, row.revision) : coverUrl,
  };
}

function quoteForReader({ personal_work_id: personalId, local_import_id: _localId, source_association_id: associationId, ...quote }) {
  if (personalId) {
    quote.work_id = personalWorkPrefix + personalId;
    if (associationId) quote.source_association_id = associationId;
  }
  return quote;
}

module.exports = { getReaderWork, isPersonalWorkId, quoteForReader, uploadedCoverURL };
