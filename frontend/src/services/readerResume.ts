import { requestBody } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

// Read-only compatibility for history entries created before wallpaper
// selection was moved into the persistent reader layout.
export type WallpaperHomeState = {
  wallpaperKey: string;
  wallpaperAccountId: string;
  wallpaperResume?: string;
};

export function isReaderResumePath(value: unknown): value is string {
  return typeof value === "string" && /^\/(?:work\/[^/?#]+(?:\/conversation\/\d+)?|quote\/\d+)(?:\?[^#]*)?$/.test(value);
}

export function fetchReaderHomeWork(
  path: string,
  signal: AbortSignal,
  requireWorkId: boolean,
  fallback: string,
): Promise<string | null> {
  return requestBody(path, { signal }, async response => {
    const data = await readJsonSafe<{ workId?: string | null; error?: string }>(response);
    if (!response.ok || !data) throw new Error(getApiErrorMessage(data, fallback));
    if (requireWorkId && !data.workId) throw new Error("No readable books available.");
    return data.workId ?? null;
  });
}
