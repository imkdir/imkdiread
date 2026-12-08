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
  return {
    inputTokens: count("promptTokenCount"),
    outputTokens: count("candidatesTokenCount"),
    thinkingTokens: count("thoughtsTokenCount"),
    cachedTokens: count("cachedContentTokenCount"),
    totalTokens: count("totalTokenCount"),
    toolUsePromptTokens: count("toolUsePromptTokenCount"),
  };
}

module.exports = { recordChatDiagnostic, elapsedMs, usageCounts };
