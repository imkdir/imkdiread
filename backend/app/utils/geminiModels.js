const { FAST_MODEL, REASONING_MODEL } = require("../../../shared/conversationModels.mjs");

const retiredModels = new Map([
  ["gemini-2.5-flash", FAST_MODEL],
  ["gemini-2.5-pro", REASONING_MODEL],
]);

function resolveGeminiModelName(modelId) {
  const name = modelId.replace(/^gemini:\s*/, "");
  return retiredModels.get(name) || name;
}

function summarizeGeminiError(error) {
  switch (error?.status) {
    case 401:
    case 403: return { status: 502, message: "Gemini rejected the configured API credentials." };
    case 404: return { status: 502, message: "The selected Gemini model is unavailable to this API project." };
    case 429: return { status: 429, message: "Gemini's request limit was reached. Try again later." };
    case 502:
    case 503:
    case 504: return { status: 503, message: "Gemini is temporarily unavailable. Try again shortly." };
    default: return null;
  }
}

module.exports = { FAST_MODEL, REASONING_MODEL, resolveGeminiModelName, summarizeGeminiError };
