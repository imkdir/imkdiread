import { invalidateQueries } from "../application/queryInvalidation";
import { captureAccountScope, requireAccountScope, type AccountScope } from "../application/accountScope";
import { accountQuery } from "../application/sharedQuery";
import { personalAPI } from "./personalCatalogue";
import { requestBody } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { prepareJpegUpload } from "../utils/imageProcessing";

function publishAuthorChange(scope: AccountScope) {
  invalidateQueries(scope, "authors");
}

export interface AuthorRecord {
  id: number;
  name: string;
  bio: string;
  bio_quote: string;
  bio_quote_source: string;
  goodreads_id?: string;
  open_library_id?: string;
  avatar_img_url: string | null;
  works_count?: number;
}

export interface AuthorRef {
  name?: string;
  openLibraryId?: string;
}

export interface AuthorToken {
  id?: number;
  name: string;
  avatarUrl?: string | null;
  bio?: string | null;
  openLibraryId?: string;
}

export function authorRecordToToken(author: AuthorRecord): AuthorToken {
  return {
    id: author.id,
    name: author.name,
    avatarUrl: author.avatar_img_url,
    bio: author.bio,
    openLibraryId: author.open_library_id || undefined,
  };
}

export async function searchAuthors(query: string, signal?: AbortSignal): Promise<AuthorRecord[]> {
  const params = new URLSearchParams();
  if (query.trim()) params.set("q", query.trim());
  const suffix = params.toString() ? `?${params.toString()}` : "";
  const data = await personalAPI<{ authors: AuthorRecord[] }>("/api/authors/search" + suffix, { signal });
  return data.authors ?? [];
}

export const authorPickerQuery = accountQuery<AuthorRecord[]>("author-picker", signal => searchAuthors("", signal), undefined, "authorPicker");

export type AuthorDiscovery = { authors?: AuthorRef[]; title?: string; isbn?: string };

// POST is used for structured input, not to grant write authority.
export async function suggestDraftAuthors(payload: AuthorDiscovery, signal: AbortSignal): Promise<AuthorToken[]> {
  const data = await personalAPI<{ authors: AuthorToken[] }>("/api/authors/suggest", {
    method: "POST", body: JSON.stringify(payload), signal, timeoutMs: 28_000,
  });
  return data.authors ?? [];
}

export async function enrichAuthorsAfterSave(
  payload: { authors: AuthorRef[] },
): Promise<AuthorRecord[]> {
  const account = captureAccountScope();
  const data = await personalAPI<{ authors: AuthorRecord[] }>("/api/authors/resolve", {
    method: "POST",
    body: JSON.stringify(payload),
    timeoutMs: 28_000,
  });
  // Resolution may create or enrich authors. The endpoint does not expose
  // whether an upsert changed a record, so a nonempty result is conservative.
  if (data.authors?.length) publishAuthorChange(account);
  return data.authors ?? [];
}

export async function listAdminAuthors(signal?: AbortSignal): Promise<AuthorRecord[]> {
  return personalAPI<AuthorRecord[]>("/api/authors", { signal });
}

export const adminAuthorsQuery = accountQuery<AuthorRecord[]>("admin-authors", listAdminAuthors, undefined, "adminAuthors");

export async function createAdminAuthor(data: {
  name: string;
  bio?: string;
  bio_quote?: string;
  bio_quote_source?: string;
}): Promise<AuthorRecord> {
  const account = captureAccountScope();
  const res = await personalAPI<{ success: boolean; author: AuthorRecord }>("/api/authors", {
    method: "POST",
    body: JSON.stringify(data),
  });
  publishAuthorChange(account);
  return res.author;
}

export async function updateAdminAuthor(
  id: number,
  data: {
    name: string;
    bio?: string;
    bio_quote?: string;
    bio_quote_source?: string;
  },
): Promise<AuthorRecord> {
  const account = captureAccountScope();
  const res = await personalAPI<{ success: boolean; author: AuthorRecord }>(`/api/authors/${id}`, {
    method: "PUT",
    body: JSON.stringify(data),
  });
  publishAuthorChange(account);
  return res.author;
}

export async function uploadAuthorAvatar(id: number, file: File): Promise<string> {
  const account = captureAccountScope();
  const body = new FormData();
  body.append("file", await prepareJpegUpload(file, 640));
  requireAccountScope(account);
  const avatar = await requestBody(`/api/authors/${id}/avatar`, { method: "POST", body, timeoutMs: 30_000 }, async (response) => {
    const data = await readJsonSafe<{ success?: boolean; avatar_img_url?: string; error?: string }>(response);
    if (!response.ok || !data?.avatar_img_url) {
      throw new Error(getApiErrorMessage(data, "Couldn’t upload author avatar."));
    }
    return data.avatar_img_url;
  });
  publishAuthorChange(account);
  return avatar;
}

export async function deleteAdminAuthor(id: number): Promise<void> {
  const account = captureAccountScope();
  await personalAPI<{ success: boolean }>(`/api/authors/${id}`, { method: "DELETE" });
  publishAuthorChange(account);
}

export type AuthorArtwork = Pick<AuthorRecord, "id" | "name" | "avatar_img_url" | "bio"> & Partial<Pick<AuthorRecord, "bio_quote">>;
export async function exactAuthorArtwork(name: string, signal?: AbortSignal): Promise<AuthorArtwork | null> {
  const params = new URLSearchParams({ name });
  const data = await personalAPI<{ author: AuthorArtwork | null }>(`/api/authors/exact?${params}`, { signal });
  return data.author;
}
