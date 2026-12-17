const { createHash } = require("node:crypto");
const { stripAssistantHtml } = require("../../../shared/assistantReplyMarkdown.mjs");
const { extractLegacySelectedTools } = require("./quoteChatContext");
const { normalizePromptSuggestions, stripPromptSuggestionPayloads } = require("../../../shared/promptSuggestions.mjs");
const { quoteForReader } = require("./readerWork");
const { MODEL_REVISION, cosine } = require("./retrievalEmbedding");

const REVISION = `${MODEL_REVISION}:message-prose-v1`;

function messageText({ content, role }) {
  if (role === "user") return extractLegacySelectedTools(content).text.trim();
  // Keep visible inline excerpts, never tool suggestions or citation pointers.
  const visible = normalizePromptSuggestions(stripAssistantHtml(content));
  return stripPromptSuggestionPayloads(visible).replace(/\(quote:[^)\s]+\)/g, "").trim();
}

function digest({ conversationId, role, content }) {
  return createHash("sha256").update(JSON.stringify([conversationId, role, content])).digest("hex");
}

function projectWork(row) {
  return {
    workId: quoteForReader(row).work_id, title: row.title,
    workTitle: typeof row.workTitle === "string" ? row.workTitle : "Personal book",
  };
}

function project(row) {
  return {
    kind: "message", conversationId: row.conversationId, messageId: row.messageId, role: row.role,
    ...projectWork(row),
  };
}

function createConversationSearchService({ db }) {
  // conversations.quote_id is the conversation root ID, never work_quotes.id.
  // Reapply the same owner and reader-source checks after each provider call.
  const roots = "FROM work_conversations q";
  const memberships = `LEFT JOIN library_work_memberships m
      ON m.id = COALESCE(q.private_source_membership_id, q.personal_work_id) AND m.user_id = q.user_id`;
  const books = `LEFT JOIN works w ON w.id = q.work_id ${memberships}`;
  const owned = `WHERE q.user_id = ?
    AND (COALESCE(q.private_source_membership_id, q.personal_work_id) IS NULL OR m.id IS NOT NULL)`;
  const work = `q.title, q.work_id, q.personal_work_id, q.private_source_membership_id,
    COALESCE(w.title, CASE WHEN json_valid(m.metadata) THEN json_extract(m.metadata, '$.title') END) AS workTitle`;
  const from = `${roots} JOIN conversations c ON c.quote_id = q.id ${books}`;
  const where = `${owned} AND c.role IN ('user', 'assistant')`;
  const message = "q.id AS conversationId, c.id AS messageId, c.role, c.content";
  const source = `${message}, ${work}, julianday(c.created_at) AS recent`;
  // Calendar review is based on the thread's creation, not its latest
  // message, saved sources, or whether it has any messages yet.
  const inRange = "AND julianday(q.created_at) >= julianday(?) AND julianday(q.created_at) < julianday(?)";
  const day = db.prepare(`SELECT q.id, q.created_at AS createdAt, ${work} ${roots} ${books} ${owned} ${inRange}
    ORDER BY julianday(q.created_at) DESC, q.id DESC`);
  const activity = db.prepare(`SELECT DISTINCT q.created_at AS createdAt
    ${roots} ${memberships} ${owned} ${inRange}`);
  const firstReaderMessage = db.prepare(`SELECT id FROM conversations WHERE quote_id = ? AND role = 'user'
    ORDER BY datetime(created_at), id LIMIT 1`);
  const texts = db.prepare(`SELECT ${source} ${from} ${where} ORDER BY c.id DESC`);
  // Triggers retire stale entries synchronously. Do not materialize or
  // rehash the whole transcript for every 24-message network request.
  const coverage = `${from}
    LEFT JOIN conversation_message_embeddings e ON e.message_id = c.id AND e.model_revision = ? ${where}`;
  const inventory = db.prepare(`SELECT count(*) AS total, count(e.message_id) AS indexed,
    count(e.vector) AS searchable ${coverage}`);
  const pending = db.prepare(`SELECT ${message} ${coverage} AND e.message_id IS NULL LIMIT ?`);
  const current = db.prepare(`SELECT ${message} ${from} ${where} AND c.id = ?`);
  const vectors = db.prepare(`SELECT ${source}, e.content_hash, e.vector ${from}
    LEFT JOIN conversation_message_embeddings e ON e.message_id = c.id AND e.model_revision = ? ${where}`);
  const store = db.prepare(`INSERT INTO conversation_message_embeddings (message_id, model_revision, content_hash, vector)
    VALUES (?, ?, ?, ?) ON CONFLICT(message_id) DO UPDATE SET
      model_revision = excluded.model_revision, content_hash = excluded.content_hash, vector = excluded.vector`);

  function plan({ owner }, limit) {
    const counts = inventory.get(REVISION, owner);
    const batch = limit ? pending.all(REVISION, owner, limit).map(row => ({
      id: row.messageId, hash: digest(row), text: messageText(row),
    })) : [];
    return { ...counts, batch };
  }

  function commit({ owner }, entry, vector) {
    const row = current.get(owner, entry.id);
    if (row && digest(row) === entry.hash) store.run(entry.id, REVISION, entry.hash, vector);
  }

  function collect({ owner }, ranking, queryVector, hasSavedQuote) {
    const rows = queryVector ? vectors.iterate(REVISION, owner) : texts.iterate(owner);
    for (const row of rows) {
      const text = messageText(row);
      if (!text) continue;
      // A matching saved quote owns this search result, not the opening
      // reader turn. Later turns and unmatched openings remain messages.
      if (row.role === "user" && hasSavedQuote(text) &&
        firstReaderMessage.get(row.conversationId)?.id === row.messageId) continue;
      const currentVector = row.vector && row.content_hash === digest(row) ? row.vector : null;
      ranking.add({
        key: "conversation:" + row.conversationId, id: row.messageId, recent: row.recent,
        score: currentVector ? cosine(queryVector, currentVector) : null,
        text, project: () => project(row),
      });
    }
  }

  function listDay({ owner, range }) {
    return day.all(owner, range.start, range.end).map(row => ({
      id: row.id, ...projectWork(row), createdAt: row.createdAt,
    }));
  }

  function listActivityDates({ owner, range }) {
    return activity.all(owner, range.start, range.end).map(({ createdAt }) => createdAt);
  }

  return { plan, commit, collect, listDay, listActivityDates };
}

module.exports = { createConversationSearchService };
