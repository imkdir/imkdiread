import type { AccountScope } from "../application/accountScope";
import { invalidateQueries } from "../application/queryInvalidation";
import type { MutationPlan } from "../application/mutationLifecycle";
import { accountKeyedQuery } from "../application/sharedQuery";
import type { BookVocabulary, SavedWord, WordData } from "../domain/knowledge";
import { requestBody } from "../utils/APIClient";
import { getApiErrorMessage, mutationResponseError, readJsonSafe } from "../utils/apiResponse";

function path(workId: string) { return `/api/works/${encodeURIComponent(workId)}/vocabularies`; }

export const vocabularyQuery = accountKeyedQuery("vocabulary", (workId, signal) =>
  requestBody(path(workId) + "?scope=personal", { signal }, async response => {
    const data = await readJsonSafe<BookVocabulary>(response);
    if (!response.ok || !data?.book || !Array.isArray(data.vocabularies)) throw new Error(getApiErrorMessage(data, "Couldn’t load saved words."));
    return data;
  }), "savedVocabulary");

export async function saveWordData(workId: string, word: string, word_data: WordData, signal: AbortSignal) {
  const saved = await requestBody(path(workId), { method: "POST", body: JSON.stringify({ word, word_data }), signal }, async response => {
    const data = await readJsonSafe<{ success?: boolean; vocabulary?: SavedWord }>(response);
    if (!response.ok || data?.success !== true || !data.vocabulary || !Number.isSafeInteger(data.vocabulary.id) || typeof data.vocabulary.word !== "string") throw mutationResponseError(response, data, "Couldn’t save word.", [400, 404]);
    return data.vocabulary;
  });
  return saved;
}

export async function removeSavedWord(workId: string, id: number, signal: AbortSignal) {
  await requestBody(`${path(workId)}/${id}`, { method: "DELETE", signal }, async response => {
    const data = await readJsonSafe<{ success?: boolean }>(response);
    if (!response.ok || data?.success !== true) throw mutationResponseError(response, data, "Couldn’t remove word.", [403, 404]);
  });
}

// Both reader aliases may project the same logical Work. Invalidate from the
// service mutation boundary, including an uncertain write, not just its caller.
export function mutateVocabulary<P, R>(scope: AccountScope, workId: string, plan: Omit<MutationPlan<P, R>, "invalidateDependents">) {
  return vocabularyQuery(scope, workId).mutate({ ...plan, invalidateDependents: () => invalidateQueries(scope, "vocabularyContent") });
}
