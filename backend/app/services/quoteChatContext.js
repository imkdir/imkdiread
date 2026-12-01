const { asQuoteServiceError } = require("./quoteCrudService");

const INPUT_TOKEN_LIMIT = 1_048_576;
// Leave room for differences between token counting and generation when
// replaying optional replies. Source material can use the model's full limit.
const INPUT_TOKEN_BUDGET = 1_024_000;
const TOKEN_COUNT_THRESHOLD = 128 * 1024;
const REQUEST_BYTE_BUDGET = 19 * 1024 * 1024;

function buildQuoteChatContents({ workTitle, quoteText, pageNumber, history, message, quotedTexts }) {
  let turn = 0;
  return [...history, { role: "user", content: message, quoted_texts: quotedTexts }].map((entry) => {
    if (entry.role === "assistant") {
      return { role: "model", parts: [{ text: entry.content }] };
    }

    const cards = entry.quoted_texts ?? [];
    const input = { turn: ++turn, instruction: entry.content, quotedTexts: cards };
    if (turn === 1) {
      const sameCardIndex = cards.findIndex((text) => text.trim() === quoteText);
      input.workTitle = workTitle;
      input.savedQuote = sameCardIndex >= 0
        ? { turn, card: sameCardIndex + 1, pageNumber }
        : { text: quoteText, pageNumber };
    }
    return { role: "user", parts: [{ text: JSON.stringify(input) }] };
  });
}

function contextTooLarge() {
  return asQuoteServiceError(
    413,
    "This conversation’s passages and questions exceed Gemini’s context limit. Start a new conversation with the passages you need, or split the latest paste.",
  );
}

function exceedsGeminiContext(error) {
  return error?.status === 413 ||
    (error?.status === 400 && /input token count|too many input tokens|context (?:length|window|limit)|payload size/i.test(error.message));
}

function measureContent(content) {
  return Buffer.byteLength(JSON.stringify(content)) + 1;
}

async function countTokens(model, contents, signal) {
  signal.throwIfAborted();
  const countSignal = AbortSignal.any([signal, AbortSignal.timeout(8_000)]);
  try {
    const result = await model.countTokens({ contents }, { signal: countSignal });
    return Number.isFinite(result.totalTokens) ? result.totalTokens : null;
  } catch (error) {
    if (signal.aborted) throw error;
    // A tokenizer outage does not have to prevent generation. Gemini also checks
    // the input limit on the actual generation request.
    if (exceedsGeminiContext(error)) return Infinity;
    return null;
  }
}

async function fitHistory(model, contents, sources, signal) {
  const sizes = contents.map(measureContent);
  const fullBytes = sizes.reduce((total, bytes) => total + bytes, 0);
  if (fullBytes <= TOKEN_COUNT_THRESHOLD) return contents;

  if (fullBytes <= REQUEST_BYTE_BUDGET) {
    const fullTokens = await countTokens(model, contents, signal);
    if (fullTokens === null || fullTokens <= INPUT_TOKEN_BUDGET) return contents;
    if (sources.length === contents.length) {
      if (fullTokens > INPUT_TOKEN_LIMIT) throw contextTooLarge();
      return contents;
    }
  }

  const sourceBytes = sources.reduce((total, content) => total + measureContent(content), 0);
  if (sourceBytes > REQUEST_BYTE_BUDGET) throw contextTooLarge();
  const sourceTokens = await countTokens(model, sources, signal);
  if (sourceTokens > INPUT_TOKEN_LIMIT) throw contextTooLarge();
  if (sourceTokens === null) return sources;

  // Older replies are optional. Keep a contiguous suffix of replies and count
  // each conservatively as one token per serialized byte.
  let replyBudget = Math.min(INPUT_TOKEN_BUDGET - sourceTokens, REQUEST_BYTE_BUDGET - sourceBytes);
  let oldestReply = contents.length;
  for (let index = contents.length - 1; index >= 0; index -= 1) {
    if (contents[index].role !== "model") continue;
    const cost = sizes[index] + 32;
    if (cost > replyBudget) break;
    replyBudget -= cost;
    oldestReply = index;
  }
  return contents.filter((entry, index) => entry.role === "user" || index >= oldestReply);
}

async function generateWithQuoteContext(model, contents, signal) {
  const sources = contents.filter((entry) => entry.role === "user");
  const fitted = await fitHistory(model, contents, sources, signal);
  const generate = (input) => {
    signal.throwIfAborted();
    return model.generateContent({ contents: input }, { signal });
  };
  try {
    return await generate(fitted);
  } catch (error) {
    if (!exceedsGeminiContext(error)) throw error;
    if (fitted.length === sources.length) throw contextTooLarge();
    try {
      return await generate(sources);
    } catch (retryError) {
      if (exceedsGeminiContext(retryError)) throw contextTooLarge();
      throw retryError;
    }
  }
}

module.exports = { buildQuoteChatContents, generateWithQuoteContext };
