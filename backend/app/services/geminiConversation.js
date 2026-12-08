const { setTimeout: delay } = require("node:timers/promises");
const { recordChatDiagnostic, elapsedMs } = require("./quoteChatDiagnostics");
const { FAST_MODEL, REASONING_MODEL } = require("../utils/geminiModels");
const { asQuoteServiceError, QuoteServiceError } = require("./quoteCrudService");

const standard = ["low", "medium", "high"];
const lite = ["minimal", ...standard];
const models = [
  [FAST_MODEL, "Gemini 3.5 Flash-Lite", "3.5 Flash-Lite", lite],
  ["gemini-3.1-flash-lite", "Gemini 3.1 Flash-Lite", "3.1 Flash-Lite", lite],
  ["gemini-3.6-flash", "Gemini 3.6 Flash", "3.6 Flash", lite],
  [REASONING_MODEL, "Gemini 3.8 Flash", "3.8 Flash", standard],
].map(([name, label, short_label, thinking_levels]) => ({
  id: "gemini:" + name, name, label, short_label, thinking_levels, provider: "gemini", provider_label: "Gemini",
}));

const timeout = { status: 504, message: "Gemini took too long to reply. Try again or narrow the question.", switchReason: "the previous model took too long", retryable: true };
const busy = { status: 503, message: "Gemini is busy right now. Try again shortly.", switchReason: "the previous model was busy", retryable: true };
const configuration = { status: 503, message: "Gemini is unavailable. Check the server’s Gemini API key and project access.", retryable: false };
const blocked = { status: 422, message: "Gemini couldn’t respond to this request. Try rephrasing the question or using a shorter excerpt.", retryable: false };

function replyError({ status, message, retryable }) {
  return Object.assign(asQuoteServiceError(status, message), { chatIssue: { message, retryable } });
}

function classify(error) {
  if (error instanceof QuoteServiceError) {
    return { status: error.statusCode, message: error.message, retryable: false };
  }
  const entries = Array.isArray(error?.errorDetails) ? error.errorDetails : [];
  const violations = entries.flatMap((entry) => Array.isArray(entry.violations) ? entry.violations : []);
  const reason = entries.map((entry) => entry.reason).join(" ");
  const message = String(error?.message ?? "");
  switch (error?.status) {
    case 400:
      if (/API_KEY|LOCATION_POLICY|SERVICE_DISABLED/i.test(reason) ||
          /API key|user location|free tier is not available|billing/i.test(message)) return configuration;
      return { status: 422, message: "Gemini couldn’t process this request. Try shortening the latest message or splitting the passages.", retryable: false };
    case 401:
    case 402:
    case 403:
      return configuration;
    case 404:
      return { status: 503, message: "This Gemini model is unavailable to your project. Try choosing another model.", switchReason: "the previous model was unavailable", retryable: false };
    case 408:
    case 504:
      return timeout;
    case 429: {
      const quota = violations.map((entry) => entry.quotaId).join(" ") + " " + message;
      if (violations.some((entry) => String(entry.quotaValue) === "0") || /\blimit:\s*0\b/i.test(message)) {
        return { status: 429, message: "This Gemini project has no quota for this model. Try another model or check the project’s limits.", switchReason: "the previous model had no free-tier quota", retryable: false };
      }
      if (/per.?day|daily|\bRPD\b/i.test(quota)) {
        return { status: 429, message: "Gemini’s daily limit has been reached. Try again after it resets at midnight Pacific time.", retryable: false };
      }
      const retryDelay = entries.find((entry) => typeof entry.retryDelay === "string")?.retryDelay;
      const seconds = /^\d+(\.\d+)?s$/.test(retryDelay ?? "") ? Number(retryDelay.slice(0, -1)) : undefined;
      return {
        status: 429,
        message: "Gemini’s request limit was reached. Wait a moment, then try again.",
        retryable: true,
        retryDelay: seconds !== undefined && seconds <= 2 ? seconds * 1000 : undefined,
        // A different model can help only when the quota is scoped to this model.
        switchReason: violations.length && violations.every((entry) => entry.quotaDimensions?.model)
          ? "the previous model reached its request limit" : undefined,
      };
    }
    default:
      if (error?.status >= 500 || /\b(fetch failed|ECONNRESET|network error)\b/i.test(message)) return busy;
      return { status: 502, message: "Gemini couldn’t complete this reply. Try again.", retryable: true };
  }
}

function readReply(response) {
  const reason = response.candidates?.[0]?.finishReason;
  const block = response.promptFeedback?.blockReason;
  if ((block && block !== "BLOCK_REASON_UNSPECIFIED") ||
      ["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "MODEL_ARMOR"].includes(reason)) {
    throw replyError(blocked);
  }
  if (reason === "MAX_TOKENS") {
    throw replyError({ status: 422, message: "Gemini ran out of space for the reply. Ask for a shorter answer or split the passages.", retryable: false });
  }
  const content = String(response.text() || "").trim();
  if (!content) throw replyError({ status: 502, message: "Gemini returned an empty reply. Try again or rephrase the question.", retryable: true });
  return content;
}

async function generateGeminiConversation({ requestedModel, generate, signal, usingUserKey = false }) {
  if (!requestedModel) throw replyError(configuration);
  const ordered = [requestedModel, ...models.filter((model) => model !== requestedModel)];
  let lastIssue;
  let switchReason;
  let retriedRateLimit = false;
  for (let index = 0; index < ordered.length; index++) {
    if (signal.aborted) throw replyError(timeout);
    const model = ordered[index];
    const attempt = AbortSignal.timeout(index === 0 ? 65_000 : 35_000);
    const started = performance.now();
    try {
      const attemptSignal = AbortSignal.any([attempt, signal]);
      const { response } = await generate(model, attemptSignal);
      attemptSignal.throwIfAborted();
      const assistantContent = readReply(response);
      recordChatDiagnostic("attempt", { model: model.id, elapsedMs: elapsedMs(started), outcome: "success", fallback: index > 0 });
      return {
        assistantContent, usedModel: model.id,
        notice: index === 0 ? undefined : { title: "Switched to " + model.label, message: "Gemini switched because " + switchReason + "." },
      };
    } catch (error) {
      recordChatDiagnostic("attempt", { model: model.id, elapsedMs: elapsedMs(started), outcome: signal.aborted || attempt.aborted ? "aborted" : "failed", fallback: index > 0 });
      if (signal.aborted) throw replyError(timeout);
      if (error?.chatIssue) throw error;
      let issue = attempt.aborted ? timeout : classify(error);
      if (usingUserKey && issue === configuration) issue = { ...issue, message: "Google rejected your API key or project. Check your key, billing, region and project verification in Google AI Studio." };
      if (usingUserKey && issue.status === 429) issue = { ...issue, message: "Your Google AI Studio project: " + issue.message };
      lastIssue = issue;
      if (!retriedRateLimit && issue.retryDelay !== undefined) {
        retriedRateLimit = true;
        await delay(Math.max(issue.retryDelay, 300) + Math.random() * 250, undefined, { signal }).catch(() => {});
        index--;
        continue;
      }
      if (!issue.switchReason || index === ordered.length - 1) break;
      switchReason ||= issue.switchReason;
      if (issue.status >= 500 && issue !== timeout && issue.switchReason === busy.switchReason) {
        await delay(300 * (index + 1) + Math.random() * 250, undefined, { signal }).catch(() => {});
      }
    }
  }
  throw replyError(lastIssue);
}

module.exports = { models, generateGeminiConversation, unavailableGemini: () => replyError(configuration) };
