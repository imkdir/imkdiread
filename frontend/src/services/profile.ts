import type { ReadingActivity } from "../types";
import { request } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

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
  kind?: "opened" | "bookmark" | "session";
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
};

export function profileActivity(activity: ProfileReadingActivity, index: number): ProfileActivity {
  const id = "server:" + (activity.id ?? index);
  const timestamp = activity.created_at || "";
  const start = activity.page_start ?? 1;
  const page = activity.current_page ?? 0;
  const end = activity.page_count ?? 0;
  const bookmark = Number.isSafeInteger(page) && Number.isSafeInteger(end) && start > 0 && page >= start && page <= end;
  return {
    id,
    serverId: activity.id,
    workKey: activity.work_id ? "work:" + activity.work_id : id,
    publicationKey: activity.work_id && activity.association_id ? JSON.stringify(["hosted", activity.work_id, activity.association_id]) : undefined,
    title: activity.work_title || activity.work?.title || "Reading session",
    publicationTitle: typeof activity.file_title === "string" ? activity.file_title.trim() || undefined : undefined,
    cover: activity.file_cover_url || activity.work_cover_url || activity.work?.cover_img_url || undefined,
    href: activity.work_id ? "/work/" + encodeURIComponent(activity.work_id) + (activity.association_id ? `?association=${encodeURIComponent(activity.association_id)}` : "") : undefined,
    timestamp: timestamp.includes("T") || !timestamp ? timestamp : timestamp.replace(" ", "T") + "Z",
    kind: bookmark ? "bookmark" : page > 0 ? "session" : "opened",
    page: bookmark ? page - start + 1 : undefined,
    total: bookmark ? end - start + 1 : undefined,
    edition: activity.edition,
    volume: activity.volume_index,
    part: activity.part_index,
    notes: activity.notes,
  };
}

async function prepareProfileImage(file: File, maxSize: number) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  try {
    const ratio = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Couldn’t process this image.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Couldn’t process this image.")), "image/jpeg", 0.88));
}

export async function uploadProfileImage(field: "avatar" | "banner", file: File) {
  const image = await prepareProfileImage(file, field === "avatar" ? 640 : 1600);
  const form = new FormData();
  form.append(field, image, field + ".jpg");
  const response = await request("/api/profile/" + field, { method: "POST", body: form });
  const data = await readJsonSafe<{ avatar_url?: string; bannerURL?: string; error?: string }>(response);
  const url = field === "avatar" ? data?.avatar_url : data?.bannerURL;
  if (!response.ok || !url) throw new Error(getApiErrorMessage(data, "Couldn’t save the " + field + "."));
  return url;
}
