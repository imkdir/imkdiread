// Opt-in, local operational diagnostics. Never include prompts, passages,
// identities, API keys, raw provider errors or responses in these events.
function recordChatDiagnostic(event, fields) {
  if (process.env.PLATO_CHAT_DIAGNOSTICS !== "1") return;
  console.info(JSON.stringify({ component: "conversation-context", event, ...fields }));
}

function elapsedMs(started) {
  return Math.round(performance.now() - started);
}

function usageCounts(usage) {
  const count = (key) => Number.isSafeInteger(usage?.[key]) && usage[key] >= 0 ? usage[key] : null;
  const inputTokens = count("promptTokenCount");
  const cachedTokens = count("cachedContentTokenCount");
  // Missing provider metadata is unknown, not a zero cache hit. Never report
  // inferred savings for inconsistent counts or substitute a price estimate.
  const validCacheCount = inputTokens !== null && cachedTokens !== null && cachedTokens <= inputTokens;
  return {
    inputTokens,
    outputTokens: count("candidatesTokenCount"),
    thinkingTokens: count("thoughtsTokenCount"),
    cachedTokens,
    uncachedInputTokens: validCacheCount ? inputTokens - cachedTokens : null,
    cachedInputFraction: validCacheCount && inputTokens > 0 ? cachedTokens / inputTokens : null,
    totalTokens: count("totalTokenCount"),
    toolUsePromptTokens: count("toolUsePromptTokenCount"),
  };
}

module.exports = { recordChatDiagnostic, elapsedMs, usageCounts };
