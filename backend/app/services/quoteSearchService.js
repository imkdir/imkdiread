const { createHash } = require("node:crypto");

const MODEL = "gemini-embedding-001";
const DIMENSIONS = 768;
const MAX_TEXT_BYTES = 2000;
const MODEL_REVISION = `${MODEL}:retrieval:${DIMENSIONS}:utf8-prefix-${MAX_TEXT_BYTES}:v1`;
const BATCH_SIZE = 24;
const MATCH_LIMIT = 24;
const BASE_URL = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}`;

function failure(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

function boundedText(text) {
  // Keep a whole-code-point prefix within the embedding model's token budget,
  // including languages with many tokens per word. Hash the entire source.
  let bytes = 0;
  let prefix = "";
  for (const char of text) {
    bytes += Buffer.byteLength(char);
    if (bytes > MAX_TEXT_BYTES) break;
    prefix += char;
  }
  return prefix;
}

function normalize(values) {
  if (!Array.isArray(values) || values.length !== DIMENSIONS || !values.every(Number.isFinite)) {
    throw failure(502, "Gemini returned an invalid search embedding.");
  }
  const norm = Math.hypot(...values);
  if (!Number.isFinite(norm) || norm === 0) throw failure(502, "Gemini returned an invalid search embedding.");
  const vector = Buffer.alloc(DIMENSIONS * 4);
  values.forEach((value, i) => vector.writeFloatLE(value / norm, i * 4));
  return vector;
}

async function embed(texts, taskType, apiKey, signal) {
  const requests = texts.map(text => ({
    model: `models/${MODEL}`,
    taskType,
    outputDimensionality: DIMENSIONS,
    content: { parts: [{ text: boundedText(text) }] },
  }));
  let response;
  let payload;
  try {
    response = await fetch(`${BASE_URL}:batchEmbedContents`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
      body: JSON.stringify({ requests }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 429) throw failure(429, "Gemini's embedding quota was reached. Try again later.");
      if ([400, 401, 403].includes(response.status)) throw failure(422, "Gemini rejected the embedding request. Check your API key and project access.");
      throw failure(502, "Gemini search is temporarily unavailable.");
    }
    payload = await response.json();
  } catch (error) {
    signal.throwIfAborted();
    if (error.statusCode) throw error;
    // Never return or log provider bodies, quote text or credentials.
    throw failure(502, "Couldn’t reach Gemini for semantic search. Try again.");
  }
  if (!Array.isArray(payload?.embeddings) || payload.embeddings.length !== requests.length) {
    throw failure(502, "Gemini returned an incomplete search embedding batch.");
  }
  return payload.embeddings.map(item => normalize(item?.values));
}

function cosine(left, right) {
  let score = 0;
  for (let offset = 0; offset < DIMENSIONS * 4; offset += 4) {
    score += left.readFloatLE(offset) * right.readFloatLE(offset);
  }
  return score;
}

function createQuoteSearchService({ db }) {
  // A saved, visible quote is the search authority. Sharing, rendering and
  // retained artwork are not prerequisites, even for private reader sources.
  const ownedSources = db.prepare(`SELECT q.id, q.quote AS text,
    COALESCE(w.title, linked.title,
      CASE WHEN json_valid(m.metadata) THEN json_extract(m.metadata, '$.title') END,
      'Quote') AS title,
    q.page_number AS pageNumber, q.created_at AS createdAt
    FROM work_quotes q
    LEFT JOIN works w ON w.id = q.work_id
    LEFT JOIN library_work_memberships m
      ON m.id = COALESCE(q.private_source_membership_id, q.personal_work_id) AND m.user_id = q.user_id
    LEFT JOIN works linked ON linked.id = m.logical_work_id
    WHERE q.user_id = ? AND q.quote_hidden = 0
    ORDER BY q.id DESC`);
  const listSources = owner => ownedSources.all(owner).map(row => ({
    ...row, title: typeof row.title === "string" ? row.title : "Quote",
  }));

  const indexed = db.prepare(`SELECT e.quote_id, e.content_hash FROM quote_semantic_embeddings e
    JOIN work_quotes q ON q.id = e.quote_id
    WHERE q.user_id = ? AND q.quote_hidden = 0 AND e.model_revision = ?`);
  const vectors = db.prepare(`SELECT e.quote_id, e.content_hash, e.vector FROM quote_semantic_embeddings e
    JOIN work_quotes q ON q.id = e.quote_id
    WHERE q.user_id = ? AND q.quote_hidden = 0 AND e.model_revision = ?`);
  const store = db.prepare(`INSERT INTO quote_semantic_embeddings (quote_id, model_revision, content_hash, vector)
    VALUES (?, ?, ?, ?) ON CONFLICT(quote_id) DO UPDATE SET
    model_revision = excluded.model_revision, content_hash = excluded.content_hash, vector = excluded.vector`);
  const active = new Set();
  const snapshot = owner => new Map(listSources(owner).map(source => [
    source.id, { ...source, hash: createHash("sha256").update(source.text).digest("hex") },
  ]));
  function missing(owner, sources) {
    const cached = new Map(indexed.all(owner, MODEL_REVISION).map(row => [row.quote_id, row.content_hash]));
    return [...sources.values()].filter(source => cached.get(source.id) !== source.hash);
  }
  const commit = db.transaction((owner, batch, embeddings) => {
    // Re-admit ownership, note availability and exact source after the network
    // await. Never resurrect a deleted, hidden, transferred or edited quote.
    const current = snapshot(owner);
    batch.forEach((source, i) => {
      if (current.get(source.id)?.hash === source.hash) {
        store.run(source.id, MODEL_REVISION, source.hash, embeddings[i]);
      }
    });
    return current;
  });

  function project({ id, text, title, pageNumber, createdAt }) {
    return { id, text, title, pageNumber, createdAt };
  }

  function keywordSearch(owner, query) {
    const normalize = value => value.normalize("NFKC").toLocaleLowerCase();
    const terms = normalize(query).split(/\s+/).filter(Boolean);
    return listSources(owner).filter(source => {
      const haystack = normalize(`${source.text} ${source.title}`);
      return terms.every(term => haystack.includes(term));
    }).slice(0, MATCH_LIMIT).map(project);
  }

  async function meaningSearch({ owner, query, apiKey, signal }) {
    if (active.has(owner)) throw failure(409, "A meaning search is already running. Try again shortly.");
    active.add(owner);
    try {
      signal.throwIfAborted();
      let sources = snapshot(owner);
      const pending = missing(owner, sources);
      if (pending.length) {
        const batch = pending.slice(0, BATCH_SIZE);
        const embeddings = await embed(batch.map(source => source.text), "RETRIEVAL_DOCUMENT", apiKey, signal);
        signal.throwIfAborted();
        sources = commit.immediate(owner, batch, embeddings);
        // Each request is bounded. The caller may cancel between batches, and
        // completed vectors are reusable even after a quota error or dismissal.
        return { status: "indexing", total: sources.size, indexed: sources.size - missing(owner, sources).length };
      }
      if (!sources.size) return { status: "ready", matches: [] };
      const [queryVector] = await embed([query], "RETRIEVAL_QUERY", apiKey, signal);
      signal.throwIfAborted();
      sources = snapshot(owner);
      const outstanding = missing(owner, sources);
      if (outstanding.length) return { status: "indexing", total: sources.size, indexed: sources.size - outstanding.length };
      // Exact cosine ranking, with bounded result memory. No shared index,
      // ANN extension, or external vector store is necessary for this corpus.
      const best = [];
      for (const row of vectors.iterate(owner, MODEL_REVISION)) {
        if (sources.get(row.quote_id)?.hash !== row.content_hash) continue;
        const score = cosine(queryVector, row.vector);
        if (!Number.isFinite(score)) continue;
        best.push({ id: row.quote_id, score });
        best.sort((a, b) => b.score - a.score || a.id - b.id);
        if (best.length > MATCH_LIMIT) best.pop();
      }
      return { status: "ready", matches: best.map(item => project(sources.get(item.id))) };
    } finally {
      active.delete(owner);
    }
  }
  return { meaningSearch, keywordSearch };
}

module.exports = { createQuoteSearchService };
