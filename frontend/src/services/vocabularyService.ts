import { captureAccountScope } from "../application/accountScope";
import { invalidateQueries } from "../application/queryInvalidation";
import { accountKeyedQuery } from "../application/sharedQuery";
import type { BookVocabulary, SavedWord, WordData } from "../domain/knowledge";
import { requestBody } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

function path(workId: string) { return `/api/works/${encodeURIComponent(workId)}/vocabularies`; }

export const vocabularyQuery = accountKeyedQuery("vocabulary", (workId, signal) =>
  requestBody(path(workId) + "?scope=personal", { signal }, async response => {
    const data = await readJsonSafe<BookVocabulary>(response);
    if (!response.ok || !data?.book || !Array.isArray(data.vocabularies)) throw new Error(getApiErrorMessage(data, "Couldn’t load saved words."));
    return data;
  }), "savedVocabulary");

export async function saveWordData(workId: string, word: string, word_data: WordData, signal: AbortSignal) {
  const scope = captureAccountScope();
  const saved = await requestBody(path(workId), { method: "POST", body: JSON.stringify({ word, word_data }), signal }, async response => {
    const data = await readJsonSafe<{ success?: boolean; vocabulary?: SavedWord }>(response);
    if (!response.ok || !data?.success || !data.vocabulary) throw new Error(getApiErrorMessage(data, "Couldn’t save word."));
    return data.vocabulary;
  });
  invalidateQueries(scope, "vocabularyContent");
  return saved;
}

export async function removeSavedWord(workId: string, id: number, signal: AbortSignal) {
  const scope = captureAccountScope();
  await requestBody(`${path(workId)}/${id}`, { method: "DELETE", signal }, async response => {
    const data = await readJsonSafe<{ success?: boolean }>(response);
    if (!response.ok || !data?.success) throw new Error(getApiErrorMessage(data, "Couldn’t remove word."));
  });
  invalidateQueries(scope, "vocabularyContent");
}
