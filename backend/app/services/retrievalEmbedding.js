const MODEL = "gemini-embedding-001";
const DIMENSIONS = 768;
const VECTOR_BYTES = DIMENSIONS * 4;
const MAX_TEXT_BYTES = 2000;
const MODEL_REVISION = `${MODEL}:retrieval:${DIMENSIONS}:utf8-prefix-${MAX_TEXT_BYTES}:v1`;
const QUERY_TASK = "RETRIEVAL_QUERY";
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
  const vector = Buffer.alloc(VECTOR_BYTES);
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
    // Never return or log provider bodies, source text or credentials.
    throw failure(502, "Couldn’t reach Gemini for semantic search. Try again.");
  }
  if (!Array.isArray(payload?.embeddings) || payload.embeddings.length !== requests.length) {
    throw failure(502, "Gemini returned an incomplete search embedding batch.");
  }
  return payload.embeddings.map(item => normalize(item?.values));
}

function cosine(left, right) {
  if (!Buffer.isBuffer(right)) right = Buffer.from(right);
  let score = 0;
  for (let offset = 0; offset < VECTOR_BYTES; offset += 4) {
    score += left.readFloatLE(offset) * right.readFloatLE(offset);
  }
  return score;
}

module.exports = { MODEL_REVISION, QUERY_TASK, BATCH_SIZE, MATCH_LIMIT, VECTOR_BYTES, boundedText, failure, embed, cosine };
