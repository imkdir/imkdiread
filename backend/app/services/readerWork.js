const { personalReaderId, readerIdentity, readerScopeMatches } = require("../../../shared/readerIdentity.mjs");

function uploadedCoverURL(id, revision) {
  return `/api/personal-catalogue/works/${id}/cover?v=${revision}`;
}

function getReaderWork(db, id, userId) {
  const identity = readerIdentity(id);
  if (identity.kind === "logical") {
    const row = db.prepare("SELECT id, title FROM works WHERE id = ?").get(id);
    return row && { ...row, storageId: row.id, column: "work_id", personal: false, logicalId: row.id };
  }
  const storageId = identity.membershipId;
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
  return Boolean(a && b && readerScopeMatches(a, b));
}

// The canonical Work owns the quote; the private membership is retained as
// source provenance and as a compatibility route for the personal PDF reader.
function canonicalizeMembershipQuotes(db, userId, membershipId, logicalId) {
  db.prepare(`UPDATE work_quotes SET work_id = ?, private_source_membership_id = personal_work_id, personal_work_id = NULL
    WHERE user_id = ? AND personal_work_id = ?`).run(logicalId, userId, membershipId);
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'work_conversations'").get())
    db.prepare(`UPDATE work_conversations SET work_id = ?, private_source_membership_id = personal_work_id, personal_work_id = NULL
      WHERE user_id = ? AND personal_work_id = ?`).run(logicalId, userId, membershipId);
}

// Keep public and private variants of a word independently. Moving private
// records to a canonical Work must never publish their definitions or context.
function canonicalizeMembershipVocabulary(db, userId, membershipId, logicalId) {
  db.prepare(`UPDATE vocabularies SET work_id = ?, personal_work_id = NULL, private_context = 1
    WHERE user_id = ? AND personal_work_id = ?`).run(logicalId, userId, membershipId);
}

function canonicalizeMembershipHighlights(db, userId, membershipId, logicalId) {
  db.prepare(`UPDATE work_pdf_highlights SET work_id = ?, private_source_membership_id = personal_work_id, personal_work_id = NULL
    WHERE user_id = ? AND personal_work_id = ?`).run(logicalId, userId, membershipId);
}

function quoteForReader({ personal_work_id: legacyId, private_source_membership_id: sourceId, local_import_id: _localId, source_association_id: associationId, ...quote }) {
  const personalId = sourceId ?? legacyId;
  if (personalId) {
    const canonicalId = sourceId ? quote.work_id : undefined;
    quote.work_id = personalReaderId(personalId);
    if (canonicalId) quote.logical_work_id = canonicalId;
    if (associationId) quote.source_association_id = associationId;
  }
  return quote;
}

function highlightForReader({ personal_work_id: legacyId, private_source_membership_id: sourceId, source_association_id: associationId, ...highlight }) {
  const personalId = sourceId ?? legacyId;
  if (personalId) {
    const canonicalId = sourceId ? highlight.work_id : undefined;
    highlight.work_id = personalReaderId(personalId);
    if (canonicalId) highlight.logical_work_id = canonicalId;
  }
  if (associationId) highlight.source_association_id = associationId;
  return highlight;
}

module.exports = {
  getReaderWork,
  sameReaderWork,
  quoteForReader,
  highlightForReader,
  uploadedCoverURL,
  canonicalizeMembershipQuotes,
  canonicalizeMembershipVocabulary,
  canonicalizeMembershipHighlights,
};
