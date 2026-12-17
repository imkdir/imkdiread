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

function createQuoteSemanticSearch({ db, listSources }) {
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
  const snapshot = owner => new Map(listSources(owner).map(({ id, text }) => [
    id, { id, text, hash: createHash("sha256").update(text).digest("hex") },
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

  async function search({ owner, query, apiKey, signal }) {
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
      if (!sources.size) return { status: "ready", ids: [] };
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
      return { status: "ready", ids: best.map(item => item.id) };
    } finally {
      active.delete(owner);
    }
  }
  return { search };
}

module.exports = { createQuoteSemanticSearch };
