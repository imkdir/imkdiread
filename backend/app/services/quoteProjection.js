const { quoteForReader } = require("./readerWork");

// Shared projection, not shared visibility. Hosted and personal readers keep
// their own SQL predicates, and history hydration owns its own recovery data.
function createQuoteProjection(db) {
  let selectTags;
  function getQuoteTags(quoteId) {
    selectTags ??= db.prepare("SELECT name FROM quote_tags WHERE quote_id = ? ORDER BY rowid ASC");
    return selectTags.all(quoteId).map(row => row.name);
  }
  function withQuoteTags(row) {
    if (!row?.id) return row || null;
    return { ...quoteForReader(row), tags: getQuoteTags(row.id) };
  }
  function forList(row) {
    return withQuoteTags({ ...row, has_conversation: Boolean(row.has_conversation || row.explanation) });
  }
  return { getQuoteTags, withQuoteTags, forList };
}

module.exports = { createQuoteProjection };
