const { createHash } = require("node:crypto");
const { stripAssistantHtml } = require("../../../shared/assistantReplyMarkdown.mjs");
const { extractLegacySelectedTools } = require("./quoteChatContext");
const { normalizePromptSuggestions, stripPromptSuggestionPayloads } = require("../../../shared/promptSuggestions.mjs");
const { quoteForReader } = require("./readerWork");
const { MODEL_REVISION, BATCH_SIZE, MATCH_LIMIT, failure, embed, cosine } = require("./retrievalEmbedding");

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

function project(row, text, offset = 0) {
  const start = Math.max(0, offset - 60);
  const snippet = text.slice(start, start + 220).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, "");
  return {
    conversationId: row.conversationId, messageId: row.messageId, role: row.role,
    workId: quoteForReader(row).work_id, title: row.title,
    workTitle: typeof row.workTitle === "string" ? row.workTitle : "Personal book",
    excerpt: (start ? "…" : "") + snippet + (start + 220 < text.length ? "…" : ""),
  };
}

function createConversationSearchService({ db }) {
  // conversations.quote_id is the conversation root ID, never work_quotes.id.
  // Reapply the same owner and reader-source checks after each provider call.
  const from = `FROM work_conversations q
    JOIN conversations c ON c.quote_id = q.id
    LEFT JOIN works w ON w.id = q.work_id
    LEFT JOIN library_work_memberships m
      ON m.id = COALESCE(q.private_source_membership_id, q.personal_work_id) AND m.user_id = q.user_id`;
  const where = `WHERE q.user_id = ? AND c.role IN ('user', 'assistant')
    AND (COALESCE(q.private_source_membership_id, q.personal_work_id) IS NULL OR m.id IS NOT NULL)`;
  const message = "q.id AS conversationId, c.id AS messageId, c.role, c.content";
  const source = `${message}, q.title, q.work_id, q.personal_work_id, q.private_source_membership_id,
    COALESCE(w.title, CASE WHEN json_valid(m.metadata) THEN json_extract(m.metadata, '$.title') END) AS workTitle`;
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
    JOIN conversation_message_embeddings e ON e.message_id = c.id AND e.model_revision = ? ${where} AND e.vector IS NOT NULL`);
  const store = db.prepare(`INSERT INTO conversation_message_embeddings (message_id, model_revision, content_hash, vector)
    VALUES (?, ?, ?, ?) ON CONFLICT(message_id) DO UPDATE SET
      model_revision = excluded.model_revision, content_hash = excluded.content_hash, vector = excluded.vector`);

  function keywordSearch(owner, query) {
    const normalize = value => value.normalize("NFKC").toLocaleLowerCase();
    const terms = normalize(query).split(/\s+/).filter(Boolean);
    const matches = new Map();
    for (const row of texts.iterate(owner)) {
      if (matches.has(row.conversationId)) continue;
      const text = messageText(row);
      const haystack = normalize(text);
      if (!terms.every(term => haystack.includes(term))) continue;
      matches.set(row.conversationId, project(row, text, haystack.indexOf(terms[0])));
      if (matches.size === MATCH_LIMIT) break;
    }
    return [...matches.values()];
  }

  const prepare = db.transaction(owner => {
    const { searchable } = inventory.get(REVISION, owner);
    const batch = pending.all(REVISION, owner, BATCH_SIZE).map(row => ({
      id: row.messageId, hash: digest(row), text: messageText(row),
    }));
    return { batch, searchable };
  });

  const commit = db.transaction((owner, batch, embeddings) => {
    let index = 0;
    batch.forEach(({ id, hash, text }) => {
      const vector = text ? embeddings[index++] : null;
      const row = current.get(owner, id);
      if (row && digest(row) === hash) store.run(id, REVISION, hash, vector);
    });
    const { total, indexed } = inventory.get(REVISION, owner);
    return { status: "indexing", total, indexed };
  });

  const rank = db.transaction((owner, queryVector) => {
    const { total, indexed } = inventory.get(REVISION, owner);
    if (indexed < total) return { status: "indexing", total, indexed };
    // One hit per thread, anchored to its best message. Never retain an
    // unbounded score list or collapse records sharing a title.
    const best = [];
    for (const row of vectors.iterate(REVISION, owner)) {
      if (row.content_hash !== digest(row)) continue;
      const score = cosine(queryVector, row.vector);
      if (!Number.isFinite(score)) continue;
      const previous = best.findIndex(hit => hit.match.conversationId === row.conversationId);
      if (previous >= 0) {
        const hit = best[previous];
        if (hit.score > score || (hit.score === score && hit.match.messageId > row.messageId)) continue;
        best.splice(previous, 1);
      }
      best.push({ score, match: project(row, messageText(row)) });
      best.sort((a, b) => b.score - a.score || b.match.messageId - a.match.messageId);
      if (best.length > MATCH_LIMIT) best.pop();
    }
    return { status: "ready", matches: best.map(hit => hit.match) };
  });

  const active = new Set();
  async function meaningSearch({ owner, query, apiKey, signal }) {
    if (active.has(owner)) throw failure(409, "A conversation search is already running. Try again shortly.");
    active.add(owner);
    try {
      signal.throwIfAborted();
      const { batch, searchable } = prepare.deferred(owner);
      if (batch.length) {
        const texts = batch.map(item => item.text).filter(Boolean);
        const embeddings = texts.length ? await embed(texts, "RETRIEVAL_DOCUMENT", apiKey, signal) : [];
        signal.throwIfAborted();
        return commit.immediate(owner, batch, embeddings);
      }
      if (!searchable) return { status: "ready", matches: [] };
      const [queryVector] = await embed([query], "RETRIEVAL_QUERY", apiKey, signal);
      signal.throwIfAborted();
      return rank.deferred(owner, queryVector);
    } finally {
      active.delete(owner);
    }
  }
  return { keywordSearch, meaningSearch };
}

module.exports = { createConversationSearchService };
