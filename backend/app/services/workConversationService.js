const { createHash } = require("node:crypto");
const { getReaderWork, quoteForReader } = require("./readerWork");
const { asQuoteServiceError } = require("./quoteCrudService");

// The legacy conversation wire DTO retains quote/page/tags names for saved
// receipts and the existing composer. The root is never a saved quotation.
function projectConversation(row) {
  if (!row) return null;
  const { title, source_text, legacy_explanation, legacy_tags, ...identity } = row;
  return { ...quoteForReader(identity), quote: source_text, explanation: legacy_explanation,
    tags: JSON.parse(legacy_tags), quote_hidden: 1, conversation_title: title };
}

function readContextLimit(db, quote, userId, revision) {
  if (String(quote.user_id) !== String(userId)) return null;
  const limit = db.prepare("SELECT request_id FROM quote_chat_context_limits WHERE quote_id = ? AND user_id = ? AND revision = ?")
    .get(quote.id, userId, revision);
  return limit ? { requestId: limit.request_id } : null;
}

function createWorkConversationService({ db, quoteCrudService }) {
  const getById = db.prepare("SELECT * FROM work_conversations WHERE id = ?");
  function getAccessibleQuote({ quoteId, userId }) {
    return projectConversation(db.prepare("SELECT * FROM work_conversations WHERE id = ? AND user_id = ?").get(quoteId, userId));
  }
  function getQuoteById(id) { return projectConversation(getById.get(id)); }
  function createConversation({ workId, userId, sourceText, pageNumberRaw, sourcePdf, sourceAssociationId }) {
    const work = getReaderWork(db, workId, userId);
    if (!work) throw asQuoteServiceError(404, "Work not found.");
    const { pageNumber, hasExplicitPageNumber } = quoteCrudService.normalizePageNumberInput(pageNumberRaw);
    if (hasExplicitPageNumber && pageNumber === null) throw asQuoteServiceError(400, "Invalid page number.");
    quoteCrudService.validateQuoteSource(work, userId, pageNumber, sourcePdf, sourceAssociationId);
    const canonicalPrivate = work.personal && work.logicalId !== work.id;
    const result = db.prepare(`INSERT INTO work_conversations
      (work_id, personal_work_id, private_source_membership_id, user_id, source_text, page_number, source_pdf, source_association_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(canonicalPrivate ? work.logicalId : work.personal ? null : work.storageId,
        work.personal && !canonicalPrivate ? work.storageId : null, canonicalPrivate ? work.storageId : null,
        userId, sourceText || "", pageNumber, sourcePdf ?? null, sourceAssociationId ?? null);
    return getQuoteById(result.lastInsertRowid);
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

  function getConversation(identity) {
    return db.transaction(() => {
      const quote = getAccessibleQuote(identity);
      if (!quote) throw asQuoteServiceError(404, "Conversation not found.");
      const conversations = ensureLegacyExplanationConversation(quote);
      const revision = conversationRevision(quote, conversations);
      return { quote, conversations, revision, contextLimit: readContextLimit(db, quote, identity.userId, revision) };
    }).immediate();
  }
  function listWorkConversations(workId, userId) {
    const work = getReaderWork(db, workId, userId);
    if (!work) throw asQuoteServiceError(404, "Work not found.");
    return db.prepare(`SELECT q.id, q.title FROM work_conversations q WHERE q.user_id = @userId
      AND ((@membership IS NOT NULL AND coalesce(q.private_source_membership_id, q.personal_work_id) = @membership)
        OR q.work_id = @logical)
      ORDER BY coalesce((SELECT max(c.id) FROM conversations c WHERE c.quote_id = q.id), 0) DESC, q.id DESC`)
      .all({ userId, membership: work.personal ? work.storageId : null, logical: work.logicalId });
  }
  function renameConversation(id, userId, title, expected) {
    const updated = db.prepare(`UPDATE work_conversations SET title = ? WHERE id = ? AND user_id = ? AND (? IS NULL OR title = ?)`)
      .run(title, id, userId, expected ?? null, expected ?? null);
    if (!updated.changes) throw asQuoteServiceError(409, "The conversation changed or is unavailable. Reopen it before editing.");
    return title;
  }
  function deleteConversation({ quoteId, userId }) {
    if (!db.prepare("DELETE FROM work_conversations WHERE id = ? AND user_id = ?").run(quoteId, userId).changes)
      throw asQuoteServiceError(404, "Conversation not found.");
    // Receipt tombstones intentionally survive a root deletion.
    return false;
  }
  return { getAccessibleQuote, getQuoteById, createConversation, getQuoteConversations, ensureLegacyExplanationConversation,
    getLatestReplaceableQuoteTurn, getConversation, listWorkConversations, renameConversation, deleteConversation };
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

module.exports = { createWorkConversationService, conversationRevision, readContextLimit };
