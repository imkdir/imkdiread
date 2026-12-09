import { captureAccountScope } from "../application/accountScope";
import { containsReadingPage, hostedReadingRange } from "../../../shared/readingRange.mjs";
import type { Quote, Work } from "../types";

const storageKey = "plato.guest.activity.v1";

export interface GuestWorkActivity {
  workId: string;
  openedAt?: string;
  progressSavedAt?: string;
  page?: number;
  fileProgress?: NonNullable<Work["file_progress"]>;
  progressAssociationId?: string;
  read?: boolean;
  liked?: boolean;
  shelved?: boolean;
  shelvedAt?: string;
  rating?: number;
  quotes?: Quote[];
}

export function isGuestSession() {
  return !captureAccountScope().token;
}

export function readGuestActivity(): GuestWorkActivity[] {
  try {
    const activity: unknown = JSON.parse(localStorage.getItem(storageKey) || "[]");
    return Array.isArray(activity) ? activity.filter((entry) => typeof entry?.workId === "string") : [];
  } catch {
    return [];
  }
}

function storeActivity(records: GuestWorkActivity[]) {
  const serialized = JSON.stringify(records);
  if (records.length > 250 || new Blob([serialized]).size > 2_500_000) {
    throw new Error("This browser’s guest history is full. Sign up to keep saving activity.");
  }
  try {
    localStorage.setItem(storageKey, serialized);
  } catch {
    throw new Error("This browser could not save your guest activity.");
  }
}

export function updateGuestWork(workId: string, update: Partial<Omit<GuestWorkActivity, "workId">>) {
  const records = readGuestActivity();
  const index = records.findIndex((entry) => entry.workId === workId);
  if (index < 0) records.push({ workId, ...update });
  else {
    const previous = records[index];
    records[index] = { ...previous,
      ...(previous.page && previous.progressSavedAt === undefined && { progressSavedAt: previous.openedAt }),
      ...update,
    };
  }
  storeActivity(records);
}

export function applyGuestActivity(work: Work, records = readGuestActivity()): Work {
  const activity = records.find(({ workId }) => workId === work.id);
  if (!activity) return work;
  const bookmarks = activity.fileProgress ?? {};
  const latest = (work.file_associations ?? []).flatMap(file => {
    const bookmark = bookmarks[file.id];
    if (!bookmark || !work.files?.[file.filename] || !containsReadingPage(hostedReadingRange(file), bookmark.current_page) || bookmark.current_page > bookmark.page_count) return [];
    return [{ file, bookmark }];
  }).sort((a, b) => b.bookmark.created_at.localeCompare(a.bookmark.created_at))[0];
  const hasFileProgress = Boolean(activity.fileProgress);
  return {
    ...work,
    ...(latest ? { progress_page_range: { start: latest.file.page_start, end: latest.file.page_end } } : {}),
    file_progress: bookmarks,
    progress_association_id: latest?.file.id ?? null,
    current_page: latest?.bookmark.current_page ?? (hasFileProgress ? 0 : activity.page ?? work.current_page),
    progress_saved_at: latest?.bookmark.created_at ?? (hasFileProgress ? null : activity.page ? activity.progressSavedAt ?? activity.openedAt : work.progress_saved_at),
    read: activity.read ?? work.read,
    liked: activity.liked ?? work.liked,
    shelved: activity.shelved ?? work.shelved,
    rating: activity.rating ?? work.rating,
    quotes: activity.quotes ?? work.quotes,
  };
}

export function makeGuestQuote(workId: string, text: string, pageNumber?: number | null) {
  const quote = text.trim();
  const records = readGuestActivity();
  const quotes = records.find((record) => record.workId === workId)?.quotes ?? [];
  if (!quote || quote.length > 12000 || quotes.length >= 150) {
    throw new Error("Guest quotes can contain up to 12,000 characters, with 150 quotes per book.");
  }
  let id = -Date.now();
  const localIds = new Set(records.flatMap((record) => record.quotes?.map((item) => item.id) ?? []));
  while (localIds.has(id)) id--;
  const entry: Quote = { id, work_id: workId, quote, page_number: pageNumber, created_at: new Date().toISOString() };
  updateGuestWork(workId, { quotes: [entry, ...quotes] });
  return entry;
}

export function changeGuestQuote(id: number, update?: { quote: string; pageNumber?: number | null }) {
  const record = readGuestActivity().find(({ quotes }) => quotes?.some((quote) => quote.id === id));
  const quote = record?.quotes?.find((item) => item.id === id);
  if (!record?.quotes || !quote) throw new Error("This guest quote is no longer available.");
  if (update) {
    if (!update.quote.trim() || update.quote.length > 12000) {
      throw new Error("Enter a guest quote of up to 12,000 characters.");
    }
    const edited = { ...quote, quote: update.quote.trim(), page_number: update.pageNumber };
    updateGuestWork(record.workId, { quotes: record.quotes.map((item) => item.id === id ? edited : item) });
    return edited;
  }
  updateGuestWork(record.workId, { quotes: record.quotes.filter((item) => item.id !== id) });
  return quote;
}

export function discardImportedActivity(snapshot: GuestWorkActivity[], imported: string[]) {
  const importedIds = new Set(imported);
  const sent = new Map(snapshot.map((record) => [record.workId, JSON.stringify(record)]));
  // Another open tab may have changed a record while signup was pending.
  const remaining = readGuestActivity().filter((record) =>
    !importedIds.has(record.workId) || sent.get(record.workId) !== JSON.stringify(record),
  );
  storeActivity(remaining);
}
