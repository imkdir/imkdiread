// One model catalogue for browser presentation and server admission.
// Personal credentials allow an explicit selection, not a billing-tier assertion.
const standard = ["low", "medium", "high"];
const lite = ["minimal", ...standard];
export const FAST_MODEL = "gemini-3.5-flash-lite";
export const REASONING_MODEL = "gemini-3.8-flash";
export const conversationModels = [
  [FAST_MODEL, "3.5 Flash-Lite", lite, false],
  ["gemini-3.1-flash-lite", "3.1 Flash-Lite", lite, false],
  ["gemini-3.6-flash", "3.6 Flash", lite, false],
  [REASONING_MODEL, "3.8 Flash", standard, false],
  ["gemini-3.1-pro-preview", "3.1 Pro Preview", standard, true],
  ["gemini-4-hydrogen", "4 Hydrogen", standard, true],
  ["gemini-4-neon", "4 Neon", standard, true],
  ["gemini-4-carbon", "4 Carbon", standard, true],
].map(([name, short_label, thinking_levels, requires_user_key]) => ({
  id: "gemini:" + name, name, label: "Gemini " + short_label, short_label,
  thinking_levels, requires_user_key, provider: "gemini", provider_label: "Gemini",
}));

export function eligibleConversationModels(models, usingUserKey) {
  return models.filter(model => !model.requires_user_key || usingUserKey);
}
