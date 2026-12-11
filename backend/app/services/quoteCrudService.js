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

function readContextLimit(db, quote, userId, revision) {
  if (String(quote.user_id) !== String(userId)) return null;
  const limit = db.prepare("SELECT request_id FROM quote_chat_context_limits WHERE quote_id = ? AND user_id = ? AND revision = ?")
    .get(quote.id, userId, revision);
  return limit ? { requestId: limit.request_id } : null;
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

  const selectQuoteConversations = db.prepare(
    `SELECT id, role, content, created_at, quote_id, quoted_texts, selected_tools, citation_key, page_attachments
     FROM conversations
     WHERE quote_id = ?
     ORDER BY datetime(created_at) ASC, id ASC`,
  );

  function getQuoteConversations(quoteId) {
    return selectQuoteConversations.all(quoteId).map(serializeConversation);
  }

  function ensureLegacyExplanationConversation(quoteRow) {
    if (!quoteRow?.id) {
      return [];
    }

    const existingConversations = getQuoteConversations(quoteRow.id);
    // Ordinary conversations need no legacy repair. Avoid a second full scan.
    if (existingConversations.some((entry) => entry.role === "user")) {
      return existingConversations;
    }
    const hasAssistantConversation = existingConversations.some(
      (entry) => entry.role === "assistant",
    );

    if (!existingConversations.length && quoteRow.explanation) {
      db.transaction(() => {
        db.prepare(
          `INSERT INTO conversations (role, content, created_at, quote_id)
           VALUES (?, ?, ?, ?)`,
        ).run("user", quoteRow.quote, quoteRow.created_at, quoteRow.id);
        db.prepare(
          `INSERT INTO conversations (role, content, created_at, quote_id)
           VALUES (?, ?, ?, ?)`,
        ).run(
          "assistant",
          quoteRow.explanation,
          quoteRow.created_at,
          quoteRow.id,
        );
      })();

      return getQuoteConversations(quoteRow.id);
    }

    if (hasAssistantConversation) {
      const createdAt =
        quoteRow.created_at || existingConversations[0]?.created_at;

      db.prepare(
        `INSERT INTO conversations (role, content, created_at, quote_id)
         VALUES (?, ?, ?, ?)`,
      ).run("user", quoteRow.quote, createdAt, quoteRow.id);

      return getQuoteConversations(quoteRow.id);
    }

    return existingConversations;
  }

  function getLatestReplaceableQuoteTurn(conversations) {
    if (!Array.isArray(conversations) || conversations.length === 0) {
      return { userEntry: null, assistantEntry: null, remaining: [] };
    }

    let userIndex = -1;
    for (let index = conversations.length - 1; index >= 0; index -= 1) {
      if (conversations[index]?.role === "user") {
        userIndex = index;
        break;
      }
    }
    let assistantIndex = -1;
    for (let index = conversations.length - 1; index > userIndex && userIndex >= 0; index -= 1) {
      if (conversations[index]?.role === "assistant") {
        assistantIndex = index;
        break;
      }
    }

    if (userIndex < 0) {
      return {
        userEntry: null,
        assistantEntry: null,
        remaining: conversations,
      };
    }

    const removableIds = new Set([conversations[userIndex].id]);
    if (assistantIndex > userIndex) {
      removableIds.add(conversations[assistantIndex].id);
    }

    return {
      userEntry: conversations[userIndex],
      assistantEntry:
        assistantIndex > userIndex ? conversations[assistantIndex] : null,
      remaining: conversations.filter((entry) => !removableIds.has(entry.id)),
    };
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
      if (!ensureLegacyExplanationConversation(quote).length) {
        db.prepare("DELETE FROM work_quotes WHERE id = ?").run(parsedQuoteId);
        return false;
      }
      db.prepare("UPDATE work_quotes SET quote_hidden = 1, local_import_id = NULL WHERE id = ?").run(parsedQuoteId);
      db.prepare("DELETE FROM quote_tags WHERE quote_id = ?").run(parsedQuoteId);
      db.prepare("DELETE FROM quote_share_links WHERE quote_id = ?").run(parsedQuoteId);
      db.prepare("DELETE FROM quote_share_state WHERE quote_id = ?").run(parsedQuoteId);
      db.prepare("DELETE FROM quote_preview_assets WHERE quote_id = ?").run(parsedQuoteId);
      db.prepare("DELETE FROM quote_pdf_previews WHERE quote_id = ?").run(parsedQuoteId);
      return true;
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

  function getQuoteChat(identity) {
    // History hydration retains the legacy repair and revision-bound terminal evidence.
    return db.transaction(() => {
      const quote = readVisibleQuote(identity, true);
      const conversations = ensureLegacyExplanationConversation(quote);
      const revision = conversationRevision(quote, conversations);
      return { quote, conversations, revision, contextLimit: readContextLimit(db, quote, identity.userId, revision) };
    }).immediate();
  }

  function clearQuoteChat({ quoteId, userId, isAdmin }) {
    const parsedQuoteId = Number(quoteId);
    if (!parsedQuoteId) {
      throw asQuoteServiceError(400, "Invalid quote id.");
    }

    return db.transaction(() => {
      const quote = getAccessibleQuote({
        quoteId: parsedQuoteId,
        userId,
        isAdmin,
      });

      if (!quote) {
        throw asQuoteServiceError(404, "Quote not found.");
      }

      db.prepare("DELETE FROM conversations WHERE quote_id = ?").run(parsedQuoteId);
      db.prepare("DELETE FROM quote_chat_context_limits WHERE quote_id = ?").run(parsedQuoteId);
      db.prepare("DELETE FROM quote_chat_checkpoints WHERE quote_id = ?").run(parsedQuoteId);
      if (quote.quote_hidden) {
        db.prepare("DELETE FROM work_quotes WHERE id = ?").run(parsedQuoteId);
        return false;
      }
      db.prepare("UPDATE work_quotes SET explanation = NULL WHERE id = ?").run(
        parsedQuoteId,
      );
      return true;
    }).immediate();
  }

  function listDetachedConversations(workId, userId) {
    const work = getReaderWork(db, workId, userId);
    if (!work) throw asQuoteServiceError(404, "Work not found.");
    return db.prepare(`SELECT q.id, substr(coalesce(
      (SELECT NULLIF(trim(c.content), '') FROM conversations c
        WHERE c.quote_id = q.id AND c.role = 'user' ORDER BY c.id LIMIT 1), q.quote
      ), 1, 160) AS title
      FROM work_quotes q WHERE q.user_id = @userId AND q.quote_hidden = 1
      AND ((@membership IS NOT NULL AND coalesce(q.private_source_membership_id, q.personal_work_id) = @membership)
        OR (q.work_id = @logical AND q.private_source_membership_id IS NULL))
      AND EXISTS (SELECT 1 FROM conversations c WHERE c.quote_id = q.id)
      ORDER BY q.id DESC`).all({ userId, membership: work.personal ? work.storageId : null, logical: work.logicalId });
  }

  function listPersonalQuotes(workId, userId) {
    const work = getReaderWork(db, workId, userId);
    if (!work?.personal) throw asQuoteServiceError(404, "Work not found.");
    return db.prepare(`SELECT q.*, EXISTS (SELECT 1 FROM conversations
      WHERE quote_id = q.id AND role = 'assistant') AS has_conversation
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
    listDetachedConversations,
    importPersonalQuotes,
    validateQuoteSource,
    normalizePageNumberInput,
    normalizeQuoteTags,
    getQuoteTags,
    getQuoteById,
    getAccessibleQuote,
    getQuoteConversations,
    ensureLegacyExplanationConversation,
    getLatestReplaceableQuoteTurn,
    createQuote,
    updateQuote,
    deleteQuote,
    getQuoteResource,
    getQuoteChat,
    clearQuoteChat,
  };
}

// Includes content, not just the last ID: an in-place edit retains its row IDs.
function conversationRevision(quote, conversations) {
  // Stream the exact existing JSON framing, preserving previously issued revisions
  // and receipt hashes without allocating a second string for the full transcript.
  const metadata = JSON.stringify([
    quote.id, quote.work_id, quote.user_id, quote.quote, quote.page_number,
    quote.explanation, quote.tags,
    ...(quote.source_association_id ? [quote.source_association_id] : []),
  ]);
  const hash = createHash("sha256").update(metadata.slice(0, -1)).update(",[");
  for (let index = 0; index < conversations.length; index++) {
    if (index) hash.update(",");
    hash.update(JSON.stringify(conversations[index]));
  }
  return hash.update("]]").digest("hex");
}

function serializeConversation({ quoted_texts, selected_tools, citation_key, page_attachments, ...entry }) {
  const serialized = quoted_texts ? { ...entry, quoted_texts: JSON.parse(quoted_texts) } : entry;
  const withTools = selected_tools ? { ...serialized, selected_tools: JSON.parse(selected_tools) } : serialized;
  const withPages = page_attachments ? { ...withTools, page_attachments: JSON.parse(page_attachments) } : withTools;
  return citation_key ? { ...withPages, citation_key } : withPages;
}

module.exports = {
  QuoteServiceError,
  asQuoteServiceError,
  createQuoteCrudService,
  serializeConversation,
  conversationRevision,
  readContextLimit,
};
