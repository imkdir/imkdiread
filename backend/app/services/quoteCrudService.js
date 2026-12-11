const { createHash } = require("node:crypto");
const { asOptionalString } = require("../utils/validators");
const { getReaderWork } = require("./readerWork");
const { createQuoteProjection } = require("./quoteProjection");

class QuoteServiceError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = "QuoteServiceError";
    this.statusCode = statusCode;
  }
}

function asQuoteServiceError(statusCode, message) {
  return new QuoteServiceError(statusCode, message);
}

function createQuoteCrudService({ db, workService }) {
  const { getQuoteTags, withQuoteTags, forList } = createQuoteProjection(db);
  function normalizePageNumberInput(pageNumberRaw) {
    const pageNumber =
      pageNumberRaw === null ||
      pageNumberRaw === undefined ||
      `${pageNumberRaw}`.trim() === ""
        ? null
        : workService.normalizePageNumber(pageNumberRaw);
    const hasExplicitPageNumber =
      pageNumberRaw !== undefined &&
      pageNumberRaw !== null &&
      `${pageNumberRaw}`.trim() !== "";

    return { pageNumber, hasExplicitPageNumber };
  }

  function normalizeQuoteTags(rawTags) {
    if (rawTags === undefined) {
      return null;
    }

    if (!Array.isArray(rawTags)) {
      throw asQuoteServiceError(400, "tags must be an array of strings.");
    }

    const normalized = [];
    const seen = new Set();

    for (const entry of rawTags) {
      if (typeof entry !== "string") {
        throw asQuoteServiceError(400, "tags must be an array of strings.");
      }

      const compact = entry.replace(/\s+/g, " ").trim();
      if (!compact) {
        continue;
      }

      const dedupeKey = compact.toLowerCase();
      if (seen.has(dedupeKey)) {
        continue;
      }

      seen.add(dedupeKey);
      normalized.push(compact);

      if (normalized.length > 30) {
        throw asQuoteServiceError(400, "At most 30 tags are allowed.");
      }
    }

    return normalized;
  }

  function replaceQuoteTags(quoteId, tags) {
    db.prepare("DELETE FROM quote_tags WHERE quote_id = ?").run(quoteId);

    if (!Array.isArray(tags) || !tags.length) {
      return;
    }

    const insertTag = db.prepare(
      "INSERT OR IGNORE INTO quote_tags (quote_id, name) VALUES (?, ?)",
    );
    for (const tag of tags) {
      insertTag.run(quoteId, tag);
    }
  }

  function getAccessibleQuote({ quoteId, userId, isAdmin }) {
    const quote = db.prepare(`SELECT * FROM work_quotes WHERE id = ? AND
      (user_id = ? OR (quote_hidden = 0 AND personal_work_id IS NULL AND private_source_membership_id IS NULL AND ?))`).get(quoteId, userId, Number(Boolean(isAdmin)));
    return withQuoteTags(quote);
  }

  function getQuoteById(quoteId) {
    const quote = db.prepare("SELECT * FROM work_quotes WHERE id = ?").get(quoteId);
    return withQuoteTags(quote);
  }

  function validatePersonalSource(userId, workId, associationId, pageNumber) {
    if (!workId || !pageNumber || typeof associationId !== "string" || !/^[a-f0-9]{32}$/.test(associationId)) {
      throw asQuoteServiceError(400, "Choose a PDF link and page from this personal Work.");
    }
    const matched = db.prepare(`SELECT 1 FROM personal_catalogue_work_files
      WHERE user_id = ? AND work_id = ? AND id = ? AND page_start <= ? AND (page_end IS NULL OR page_end >= ?)`)
      .get(userId, workId, associationId, pageNumber, pageNumber);
    if (!matched) throw asQuoteServiceError(400, "The quote’s PDF link or page is unavailable for this Work.");
  }

  function validateQuoteSource(work, userId, pageNumber, sourcePdf, sourceAssociationId) {
    if (sourcePdf != null && (work.personal || !pageNumber || typeof sourcePdf !== "string" ||
        !workService.hostedPdfs.sourcesForPage(work.storageId, pageNumber, sourcePdf).length)) {
      throw asQuoteServiceError(400, "Choose a page from a linked PDF for this Work.");
    }
    if (sourceAssociationId != null) validatePersonalSource(userId, work.personal ? work.storageId : null, sourceAssociationId, pageNumber);
  }

  function createQuote({
    workId,
    userId,
    rawQuote,
    pageNumberRaw,
    sourcePdf,
    sourceAssociationId,
    explanation,
    tags,
    localImportId,
    requestId,
  }) {
    const quote = typeof rawQuote === "string" ? rawQuote.trim() : "";
    const normalizedExplanation = asOptionalString(explanation);
    const normalizedTags = normalizeQuoteTags(tags) || [];
    const { pageNumber, hasExplicitPageNumber } =
      normalizePageNumberInput(pageNumberRaw);

    if (!quote) {
      throw asQuoteServiceError(400, "Quote text is required.");
    }
    if (hasExplicitPageNumber && pageNumber === null) {
      throw asQuoteServiceError(400, "pageNumber must be a positive integer.");
    }

    if (requestId !== undefined && (typeof requestId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId))) {
      throw asQuoteServiceError(400, "Invalid quote creation request ID.");
    }
    const requestHash = requestId ? createHash("sha256").update(JSON.stringify([
      workId, quote, pageNumber, sourcePdf ?? null, sourceAssociationId ?? null,
      normalizedExplanation || null, normalizedTags,
    ])).digest("hex") : null;
    const saveQuote = db.transaction(() => {
      if (requestId) {
        const receipt = db.prepare("SELECT request_hash, quote_id FROM quote_creation_receipts WHERE user_id = ? AND request_id = ?").get(userId, requestId);
        if (receipt) {
          if (receipt.request_hash !== requestHash || !db.prepare("SELECT 1 FROM work_quotes WHERE id = ? AND user_id = ? AND quote_hidden = 0").get(receipt.quote_id, userId)) {
            throw asQuoteServiceError(409, "This quote creation already committed or the request changed. Review your saved quotes.");
          }
          return receipt.quote_id;
        }
      }
      const work = getReaderWork(db, workId, userId);
      if (!work) throw asQuoteServiceError(404, "Work not found.");
      if (localImportId) {
        const existing = db.prepare("SELECT id FROM work_quotes WHERE COALESCE(private_source_membership_id, personal_work_id) = ? AND local_import_id = ? AND user_id = ? AND quote_hidden = 0")
          .get(work.storageId, localImportId, userId);
        if (existing) return existing.id;
      }
      validateQuoteSource(work, userId, pageNumber, sourcePdf, sourceAssociationId);
      const canonicalPrivate = work.personal && work.logicalId !== work.id;
      const result = db.prepare(`INSERT INTO work_quotes
        (work_id, personal_work_id, private_source_membership_id, user_id, quote, page_number, source_pdf, source_association_id, explanation, local_import_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(canonicalPrivate ? work.logicalId : work.personal ? null : work.storageId,
          work.personal && !canonicalPrivate ? work.storageId : null, canonicalPrivate ? work.storageId : null,
          userId, quote, pageNumber, sourcePdf ?? null, sourceAssociationId ?? null, normalizedExplanation || null, localImportId ?? null);

      const quoteId = Number(result.lastInsertRowid);
      replaceQuoteTags(quoteId, normalizedTags);
      if (requestId) db.prepare("INSERT INTO quote_creation_receipts (user_id, request_id, request_hash, quote_id) VALUES (?, ?, ?, ?)")
        .run(userId, requestId, requestHash, quoteId);
      return quoteId;
    });

    return getQuoteById(saveQuote.immediate());
  }

  function updateQuote({
    quoteId,
    userId,
    isAdmin,
    quote,
    explanation,
    pageNumberRaw,
    tags,
  }) {
    const parsedQuoteId = Number(quoteId);
    if (!parsedQuoteId) {
      throw asQuoteServiceError(400, "Invalid quote id.");
    }

    const normalizedQuote = asOptionalString(quote);
    const normalizedExplanation = asOptionalString(explanation);
    const normalizedTags = normalizeQuoteTags(tags);
    const { pageNumber } = normalizePageNumberInput(pageNumberRaw);

    if (!normalizedQuote) {
      throw asQuoteServiceError(400, "Quote text is required.");
    }
    if (
      pageNumberRaw !== undefined &&
      pageNumberRaw !== null &&
      pageNumber === null
    ) {
      throw asQuoteServiceError(400, "pageNumber must be a positive integer.");
    }

    const saveUpdatedQuote = db.transaction(() => {
      const original = db.prepare(`SELECT work_id, personal_work_id, private_source_membership_id, source_pdf, source_association_id, page_number FROM work_quotes
        WHERE id = ? AND (user_id = ? OR (personal_work_id IS NULL AND private_source_membership_id IS NULL AND ?))
          AND (source_association_id IS NOT NULL OR source_pdf IS NOT NULL)`)
        .get(parsedQuoteId, userId, Number(Boolean(isAdmin)));
      const nextPage = original && pageNumberRaw === undefined ? original.page_number : pageNumber;
      if (original && nextPage !== null && nextPage !== original.page_number) {
        validateQuoteSource({ personal: Boolean(original.private_source_membership_id ?? original.personal_work_id), storageId: original.private_source_membership_id ?? original.personal_work_id ?? original.work_id },
          userId, nextPage, original.source_pdf, original.source_association_id);
      }
      const result = db.prepare(`UPDATE work_quotes SET quote = ?, page_number = ?, explanation = CASE WHEN ? THEN explanation ELSE ? END,
        source_pdf = CASE WHEN ? IS NULL THEN NULL ELSE source_pdf END,
        source_association_id = CASE WHEN ? IS NULL THEN NULL ELSE source_association_id END
        WHERE id = ? AND quote_hidden = 0 AND (user_id = ? OR (personal_work_id IS NULL AND private_source_membership_id IS NULL AND ?))`)
        .run(normalizedQuote, nextPage, Number(explanation === undefined), normalizedExplanation || null, nextPage, nextPage, parsedQuoteId, userId, Number(Boolean(isAdmin)));

      if (result.changes === 0) {
        throw asQuoteServiceError(403, "Unauthorized or quote not found");
      }

      if (normalizedTags !== null) {
        replaceQuoteTags(parsedQuoteId, normalizedTags);
      }

      return parsedQuoteId;
    });

    return getQuoteById(saveUpdatedQuote.immediate());
  }

  function deleteQuote({ quoteId, userId, isAdmin }) {
    const parsedQuoteId = Number(quoteId);
    if (!parsedQuoteId) {
      throw asQuoteServiceError(400, "Invalid quote id.");
    }

    return db.transaction(() => {
      const quote = getAccessibleQuote({ quoteId: parsedQuoteId, userId, isAdmin });
      if (!quote || quote.quote_hidden) throw asQuoteServiceError(403, "Unauthorized or quote not found");
      db.prepare("DELETE FROM work_quotes WHERE id = ?").run(parsedQuoteId);
      return false;
    }).immediate();
  }

  function readVisibleQuote({ quoteId, userId }, includeConversationAnchor = false) {
    const parsedQuoteId = Number(quoteId);
    if (!parsedQuoteId) throw asQuoteServiceError(400, "Invalid quote id.");
    const row = db.prepare(`SELECT * FROM work_quotes WHERE id = ? AND
      (quote_hidden = 0 OR (? AND user_id = ?)) AND
      ((personal_work_id IS NULL AND private_source_membership_id IS NULL) OR user_id = ?)`).get(parsedQuoteId, Number(includeConversationAnchor), userId, userId);
    const quote = withQuoteTags(row);
    if (!quote) throw asQuoteServiceError(404, "Quote not found.");
    return quote;
  }

  function getQuoteResource(identity) {
    return db.transaction(() => readVisibleQuote(identity))();
  }

  function listPersonalQuotes(workId, userId) {
    const work = getReaderWork(db, workId, userId);
    if (!work?.personal) throw asQuoteServiceError(404, "Work not found.");
    return db.prepare(`SELECT q.*
      FROM work_quotes q WHERE (personal_work_id = ? OR work_id = ?) AND user_id = ? AND quote_hidden = 0 ORDER BY created_at DESC, id DESC`)
      .all(work.storageId, work.logicalId === work.id ? null : work.logicalId, userId)
      .map(forList);
  }

  function importPersonalQuotes(workId, userId, quotes) {
    if (!getReaderWork(db, workId, userId)?.personal) throw asQuoteServiceError(404, "Work not found.");
    return db.transaction(() => quotes.map(({ id, text, page, sourceAssociationId }) =>
      createQuote({ workId, userId, localImportId: id, rawQuote: text, pageNumberRaw: page, sourceAssociationId }))).immediate();
  }

  return {
    listPersonalQuotes,
    importPersonalQuotes,
    validateQuoteSource,
    normalizePageNumberInput,
    normalizeQuoteTags,
    getQuoteTags,
    getQuoteById,
    getAccessibleQuote,
    createQuote,
    updateQuote,
    deleteQuote,
    getQuoteResource,
  };
}

module.exports = {
  QuoteServiceError,
  asQuoteServiceError,
  createQuoteCrudService,
};
