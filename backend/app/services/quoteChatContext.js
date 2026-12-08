const { asQuoteServiceError } = require("./quoteCrudService");
const { recordChatDiagnostic, usageCounts, elapsedMs } = require("./quoteChatDiagnostics");

// New turns have a persisted opaque key; historical rows retain their existing
// database identity. Legacy temporary clients may omit IDs, so keep their
// original ordinal only as a compatibility fallback (never renumber a fit).
function quoteTurnKey(entry, turn) {
  if (typeof entry.citation_key === "string" && /^t[0-9a-f]{32}$/.test(entry.citation_key)) return entry.citation_key;
  if (Number.isSafeInteger(entry.id) && entry.id > 0) return `m${entry.id}`;
  return `legacy${turn}`;
}

const INPUT_TOKEN_LIMIT = 1_048_576;
// Leave room for differences between token counting and generation when
// replaying optional replies. Source material can use the model's full limit.
const INPUT_TOKEN_BUDGET = 1_024_000;
const TOKEN_COUNT_THRESHOLD = 128 * 1024;
const REQUEST_BYTE_BUDGET = 19 * 1024 * 1024;
const REQUEST_ENVELOPE_RESERVE = 64 * 1024;

function extractLegacySelectedTools(content) {
  const raw = String(content || "");
  const match = /(?:^|\r?\n\r?\n)(Selected tool: [^\r\n]+\r?\n[\s\S]*)$/.exec(raw);
  if (!match) {
    return { text: raw, tools: [] };
  }
  const text = raw.slice(0, match.index).trim();
  const blockText = match[1].replace(/\r\n/g, "\n");
  const tools = [];
  const headerRe = /^Selected tool:\s*(.+)$/gm;
  const matches = [...blockText.matchAll(headerRe)];
  for (let index = 0; index < matches.length; index += 1) {
    const current = matches[index];
    const title = current[1].trim();
    const promptStart = current.index + current[0].length + 1;
    const promptEnd = index + 1 < matches.length ? matches[index + 1].index : blockText.length;
    const prompt = blockText.slice(promptStart, promptEnd).trim();
    if (title && prompt) {
      tools.push({ title, prompt });
    }
  }
  return { text, tools };
}

function buildQuoteChatContents({ workTitle, quoteText, pageNumber, history, message, quotedTexts, selectedTools = [], currentTurnKey }) {
  let turn = 0;
  return [...history, { role: "user", content: message, quoted_texts: quotedTexts, selected_tools: selectedTools }].map((entry, index) => {
    if (entry.role === "assistant") {
      return { role: "model", parts: [{ text: entry.content }] };
    }

    const cards = entry.quoted_texts ?? [];
    let instruction = entry.content;
    let tools = Array.isArray(entry.selected_tools) && entry.selected_tools.length
      ? entry.selected_tools.map(({ title, prompt }) => ({ title, prompt }))
      : [];
    if (!tools.length) {
      const legacy = extractLegacySelectedTools(entry.content);
      if (legacy.tools.length) {
        instruction = legacy.text;
        tools = legacy.tools;
      }
    }
    turn++;
    const turnKey = index === history.length && currentTurnKey ? currentTurnKey : quoteTurnKey(entry, turn);
    const input = { turn, turnKey, instruction, quotedTexts: cards };
    if (tools.length) {
      input.selectedTools = tools;
    }
    if (turn === 1) {
      const sameCardIndex = cards.findIndex((text) => text.trim() === quoteText);
      input.workTitle = workTitle;
      if (quoteText) input.savedQuote = sameCardIndex >= 0
        ? { turn, turnKey, card: sameCardIndex + 1, pageNumber }
        : { text: quoteText, sourceKey: "saved", pageNumber };
    }
    return { role: "user", parts: [{ text: JSON.stringify(input) }] };
  });
}

function contextTooLarge() {
  const message = "This conversation exceeds Gemini’s context limit. Start a new chat, or try a shorter message with fewer passages.";
  return Object.assign(asQuoteServiceError(413, message), { chatIssue: { code: "context_limit", message, retryable: false } });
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

function prepareQuoteContext(contents, systemInstruction, retrievedEntry = null) {
  // Reserve space for the request envelope, generation config, and system instruction.
  const envelopeBytes = REQUEST_ENVELOPE_RESERVE + Buffer.byteLength(JSON.stringify(systemInstruction || ""));
  const sizes = contents.map(measureContent);
  const sources = [];
  let fullBytes = envelopeBytes;
  let sourceBytes = envelopeBytes;
  contents.forEach((entry, index) => {
    fullBytes += sizes[index];
    if (entry.role === "user") {
      sources.push(entry);
      sourceBytes += sizes[index];
    }
  });
  if (sourceBytes > REQUEST_BYTE_BUDGET) throw contextTooLarge();
  return { contents, sources, sizes, fullBytes, sourceBytes, fitsByModel: new Map(), systemInstruction, retrievedEntry };
}

async function fitHistory(model, plan, signal) {
  const { contents, sources, sizes, fullBytes, sourceBytes } = plan;
  if (fullBytes - REQUEST_ENVELOPE_RESERVE <= TOKEN_COUNT_THRESHOLD) return { input: contents, reusable: true };

  if (fullBytes <= REQUEST_BYTE_BUDGET) {
    const fullTokens = await countTokens(model, contents, signal);
    if (fullTokens === null || fullTokens <= INPUT_TOKEN_BUDGET) {
      return { input: contents, reusable: fullTokens !== null };
    }
    if (sources.length === contents.length) {
      if (fullTokens > INPUT_TOKEN_LIMIT) throw contextTooLarge();
      return { input: contents, reusable: true };
    }
  }
  // Historical retrieval is optional; never evict recent discussion to fit it.
  if (plan.retrievedEntry) return fitHistory(model, prepareQuoteContext(
    contents.filter(entry => entry !== plan.retrievedEntry), plan.systemInstruction), signal);
  const sourceTokens = await countTokens(model, sources, signal);
  if (sourceTokens > INPUT_TOKEN_LIMIT) throw contextTooLarge();
  if (sourceTokens === null) return { input: sources, reusable: false };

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
  return { input: contents.filter((entry, index) => entry.role === "user" || index >= oldestReply), reusable: true };
}

async function generateWithQuoteContext(model, plan, modelId, signal) {
  const { sources, fitsByModel } = plan;
  signal.throwIfAborted();
  let fitted = fitsByModel.get(modelId);
  if (!fitted) {
    const fitStarted = performance.now();
    let fit;
    try {
      fit = await fitHistory(model, plan, signal);
    } catch (error) {
      recordChatDiagnostic("fit", { model: modelId, elapsedMs: elapsedMs(fitStarted),
        fullEntries: plan.contents.length, sourceEntries: plan.sources.length,
        outcome: signal.aborted ? "aborted" : "failed" });
      throw error;
    }
    recordChatDiagnostic("fit", { model: modelId, elapsedMs: elapsedMs(fitStarted),
      fullEntries: plan.contents.length, sourceEntries: plan.sources.length,
      sentEntries: fit.input.length, omittedReplies: plan.contents.length - fit.input.length,
      outcome: "ready" });
    signal.throwIfAborted();
    fitted = fit.input;
    if (fit.reusable) fitsByModel.set(modelId, fitted);
  }
  const generate = async (input, contextRetry = false) => {
    signal.throwIfAborted();
    const started = performance.now();
    const context = { model: modelId, fullEntries: plan.contents.length, sentEntries: input.length,
      sourceEntries: plan.sources.length, omittedReplies: plan.contents.length - input.length,
      fullBytes: plan.fullBytes, sourceBytes: plan.sourceBytes, contextRetry };
    try {
      const result = await model.generateContent({ contents: input }, { signal });
      recordChatDiagnostic("generation", { ...context, elapsedMs: elapsedMs(started),
        outcome: "provider_response", ...usageCounts(result.response?.usageMetadata) });
      return result;
    } catch (error) {
      recordChatDiagnostic("generation", { ...context, elapsedMs: elapsedMs(started),
        outcome: signal.aborted ? "aborted" : "provider_error", status: Number.isInteger(error?.status) ? error.status : null });
      throw error;
    }
  };
  try {
    return await generate(fitted);
  } catch (error) {
    if (!exceedsGeminiContext(error)) throw error;
    if (fitted.length === sources.length) throw contextTooLarge();
    // Drop optional retrieval before abandoning otherwise fitting history.
    if (plan.retrievedEntry && fitted.includes(plan.retrievedEntry)) {
      const withoutRetrieval = fitted.filter(entry => entry !== plan.retrievedEntry);
      try {
        const result = await generate(withoutRetrieval, true);
        fitsByModel.set(modelId, withoutRetrieval);
        return result;
      } catch (retryError) {
        if (!exceedsGeminiContext(retryError)) throw retryError;
      }
    }
    // The provider rejected this fit; another attempt for this model must not repeat it.
    fitsByModel.set(modelId, sources);
    try {
      return await generate(sources, true);
    } catch (retryError) {
      if (exceedsGeminiContext(retryError)) throw contextTooLarge();
      throw retryError;
    }
  }
}

module.exports = {
  buildQuoteChatContents,
  quoteTurnKey,
  extractLegacySelectedTools,
  prepareQuoteContext,
  generateWithQuoteContext,
};
