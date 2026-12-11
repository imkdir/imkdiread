import { accountQuery } from "../application/sharedQuery";
import type { ReadingActivity } from "../types";
import { requestBody } from "../utils/APIClient";
import { mutationResponseError, readJsonSafe } from "../utils/apiResponse";
import { prepareProfileImage } from "../utils/imageProcessing";

export interface ReadingDay {
  day: string;
  count: number;
}

export interface RelationshipStats {
  following: number;
  followers: number;
  isFollowing: boolean;
}

export const profilePath = (username: string) => "/api/profiles/" + encodeURIComponent(username);

export interface ProfileSummary {
  username: string;
  avatarURL?: string | null;
  bannerURL?: string | null;
  tagline?: string | null;
  readingDays: ReadingDay[];
  relationships?: RelationshipStats;
}

export const profileSummaryQuery = accountQuery<ProfileSummary>("profile-summary", signal =>
  requestBody("/api/profile/me/summary", { signal }, async response => {
    const data = await readJsonSafe<ProfileSummary>(response);
    if (!response.ok || !data) throw new Error("Couldn’t load your profile.");
    return data;
  }), undefined, "profileSummary");

export interface ProfileActivity {
  id: string;
  serverId?: number;
  localKey?: string;
  localIndex?: number;
  workKey: string;
  publicationKey?: string;
  title: string;
  publicationTitle?: string;
  cover?: string;
  href?: string;
  timestamp: string;
  kind?: "opened" | "bookmark" | "session" | "book-leaf";
  bookmarkPhoto?: string | null;
  page?: number | null;
  total?: number | null;
  notes?: string | null;
  edition?: string | null;
  volume?: number | null;
  part?: number | null;
}

export type ProfileReadingActivity = ReadingActivity & {
  id?: number;
  work_title?: string | null;
  file_title?: string | null;
  work_cover_url?: string | null;
  file_cover_url?: string | null;
  association_id?: string | null;
  edition?: string | null;
  volume_index?: number | null;
  part_index?: number | null;
  page_start?: number | null;
  reader_work_id?: string | null;
  book_leaf_id?: string | null;
  bookmark_photo?: string | null;
};

export function profileActivity(activity: ProfileReadingActivity, index: number): ProfileActivity {
  const id = "server:" + (activity.id ?? index);
  const timestamp = activity.created_at || "";
  const start = activity.page_start ?? 1;
  const page = activity.current_page ?? 0;
  const end = activity.page_count ?? 0;
  const leaf = Boolean(activity.book_leaf_id);
  const readerId = activity.reader_work_id || activity.work_id;
  const params = new URLSearchParams();
  if (activity.association_id) params.set("association", activity.association_id);
  if (leaf && page > 0) params.set("page", String(page));
  const bookmark = Number.isSafeInteger(page) && Number.isSafeInteger(end) && start > 0 && page >= start && page <= end;
  return {
    id,
    serverId: activity.id,
    workKey: readerId ? "work:" + readerId : id,
    publicationKey: activity.work_id && activity.association_id ? JSON.stringify(["hosted", activity.work_id, activity.association_id]) : undefined,
    title: activity.work_title || activity.work?.title || "Reading session",
    publicationTitle: typeof activity.file_title === "string" ? activity.file_title.trim() || undefined : undefined,
    cover: activity.file_cover_url || activity.work_cover_url || activity.work?.cover_img_url || undefined,
    href: readerId ? "/work/" + encodeURIComponent(readerId) + (params.size ? "?" + params.toString() : "") : undefined,
    timestamp: timestamp.includes("T") || !timestamp ? timestamp : timestamp.replace(" ", "T") + "Z",
    kind: leaf ? "book-leaf" : bookmark ? "bookmark" : page > 0 ? "session" : "opened",
    bookmarkPhoto: leaf ? activity.bookmark_photo : undefined,
    page: leaf ? page : bookmark ? page - start + 1 : undefined,
    total: bookmark ? end - start + 1 : undefined,
    edition: activity.edition,
    volume: activity.volume_index,
    part: activity.part_index,
    notes: activity.notes,
  };
}

export async function saveProfileTagline(tagline: string, signal: AbortSignal) {
  return requestBody("/api/profile/me/summary", { method: "PUT", body: JSON.stringify({ tagline }), signal }, async response => {
    const data = await readJsonSafe<{ success?: boolean; error?: string }>(response);
    if (!response.ok || data?.success !== true) throw mutationResponseError(response, data, "Couldn’t save the tagline.", [400, 404]);
    return tagline.trim();
  });
}

export function prepareProfileUpload(field: "avatar" | "banner", file: File) {
  return prepareProfileImage(file, field === "avatar" ? 640 : 1600);
}

export async function uploadProfileImage(field: "avatar" | "banner", image: Blob, signal: AbortSignal) {
  const form = new FormData();
  form.append(field, image, field + ".jpg");
  return requestBody("/api/profile/" + field, { method: "POST", body: form, signal }, async response => {
    const data = await readJsonSafe<{ success?: boolean; avatar_url?: string; bannerURL?: string; error?: string }>(response);
    const url = field === "avatar" ? data?.avatar_url : data?.bannerURL;
    if (!response.ok || typeof url !== "string" || !url || (field === "avatar" && data?.success !== true)) {
      // Uploads may have filesystem effects before the database acknowledgement.
      throw mutationResponseError(response, data, "Couldn’t save the " + field + ".");
    }
    return url;
  });
}
