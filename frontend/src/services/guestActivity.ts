import { captureAccountScope } from "../application/accountScope";
import { containsReadingPage, hostedReadingRange } from "../../../shared/readingRange.mjs";
import type { Quote, Work } from "../types";

const storageKey = "plato.guest.activity.v1";
const editionBookmarkLimit = 1_000; // Keep in step with the signup import limit.

type GuestFileBookmark = NonNullable<Work["file_progress"]>[string] & { hidden?: true };
type GuestFileBookmarks = Record<string, GuestFileBookmark[]>;

export interface GuestWorkActivity {
  workId: string;
  openedAt?: string;
  progressSavedAt?: string;
  page?: number;
  // Older browser records saved only the latest visible marker per file.
  fileProgress?: NonNullable<Work["file_progress"]>;
  fileBookmarks?: GuestFileBookmarks;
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

function isStoredBookmark(mark: unknown): mark is GuestFileBookmark {
  const bookmark = mark as Partial<GuestFileBookmark> | null;
  return typeof bookmark?.current_page === "number" && Number.isSafeInteger(bookmark.current_page) &&
    bookmark.current_page > 0 && typeof bookmark.page_count === "number" && Number.isSafeInteger(bookmark.page_count) &&
    bookmark.page_count >= bookmark.current_page && typeof bookmark.created_at === "string";
}

function guestBookmarks(activity?: GuestWorkActivity): GuestFileBookmarks {
  // localStorage may have been edited by older builds or contain malformed entries.
  if (activity?.fileBookmarks !== undefined) {
    return Object.fromEntries(Object.entries(activity.fileBookmarks ?? {}).map(([id, marks]) => [
      id, Array.isArray(marks) ? marks.filter(isStoredBookmark) : [],
    ]));
  }
  return Object.fromEntries(Object.entries(activity?.fileProgress ?? {}).flatMap(([id, mark]) =>
    isStoredBookmark(mark) ? [[id, [mark]]] : [],
  ));
}

export function saveGuestFileBookmark(workId: string, associationId: string, bookmark: GuestFileBookmark, singleFile: boolean) {
  const previous = readGuestActivity().find(record => record.workId === workId);
  const bookmarks = guestBookmarks(previous);
  const pages = (bookmarks[associationId] ?? []).filter(item => item.current_page !== bookmark.current_page);
  if (pages.length >= editionBookmarkLimit) throw new Error("This edition’s guest bookmarks are full. Sign up to keep saving.");
  const read = Boolean(previous?.read || (singleFile && bookmark.current_page === bookmark.page_count));
  updateGuestWork(workId, {
    page: bookmark.current_page, read, shelved: false, openedAt: bookmark.created_at, progressSavedAt: bookmark.created_at,
    progressAssociationId: associationId, fileProgress: undefined,
    fileBookmarks: { ...bookmarks, [associationId]: [...pages, bookmark] },
  });
  return read;
}

export function hideGuestFileBookmark(workId: string, associationId: string, page: number) {
  const previous = readGuestActivity().find(record => record.workId === workId);
  const bookmarks = guestBookmarks(previous);
  const file = bookmarks[associationId];
  if (!file?.some(item => item.current_page === page && !item.hidden)) return;
  // Match account behavior: removing a marker must not move the resume point.
  updateGuestWork(workId, { fileProgress: undefined, fileBookmarks: {
    ...bookmarks, [associationId]: file.map(item => item.current_page === page ? { ...item, hidden: true } : item),
  } });
}

export function applyGuestActivity(work: Work, records = readGuestActivity()): Work {
  const activity = records.find(({ workId }) => workId === work.id);
  if (!activity) return work;
  const bookmarks = guestBookmarks(activity);
  const fileProgress: NonNullable<Work["file_progress"]> = {};
  const fileBookmarks: NonNullable<Work["file_bookmarks"]> = {};
  const latest = (work.file_associations ?? []).flatMap(file => {
    if (!work.files?.[file.filename]) return [];
    const range = hostedReadingRange(file);
    let current: GuestFileBookmark | undefined;
    const pages = new Set<number>();
    for (const mark of bookmarks[file.id] ?? []) {
      if (!containsReadingPage(range, mark.current_page)) continue;
      if (!current || mark.created_at >= current.created_at) current = mark;
      if (!mark.hidden) pages.add(mark.current_page);
    }
    if (!current) return [];
    fileProgress[file.id] = { current_page: current.current_page, page_count: current.page_count, created_at: current.created_at };
    fileBookmarks[file.id] = [...pages].sort((a, b) => a - b);
    return [{ file, bookmark: current }];
  }).sort((a, b) => b.bookmark.created_at.localeCompare(a.bookmark.created_at) ||
    Number(b.file.id === activity.progressAssociationId) - Number(a.file.id === activity.progressAssociationId))[0];
  const hasFileProgress = activity.fileBookmarks !== undefined || activity.fileProgress !== undefined;
  return {
    ...work,
    ...(latest ? { progress_page_range: { start: latest.file.page_start, end: latest.file.page_end } } : {}),
    file_progress: fileProgress,
    file_bookmarks: fileBookmarks,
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
