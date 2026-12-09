import { libraryAssociationKey } from "../../../shared/fileAssociation.mjs";
import { containsReadingPage, type ReadingRange } from "../../../shared/readingRange.mjs";
import type { LibraryAssociationFields } from "./catalogue";

// Historical records belong to an account-local association, never a PDF
// locator. Keep the existing persisted shape and legacy interpretations.
export interface PersonalReading {
  page: number;
  openedAt: string;
  progressSavedAt?: string | null;
  progressEnd?: number;
  activityRecorded?: boolean;
  quotes: { id: string; text: string; page: number }[];
}

export interface DailyReading {
  kind?: "opened" | "bookmark" | "session";
  title: string;
  publicationTitle?: string | null;
  page: number;
  openedAt: string;
  edition?: string | null;
  volume?: number | null;
  part?: number | null;
  rangeStart?: number;
  rangeEnd?: number;
}

export interface PersonalWorkActivity { read?: boolean; liked?: boolean; shelved?: boolean; rating?: number; }
export type PersonalWorkProgress = { associationId: string; page: number; savedAt: string; pageRange: ReadingRange };
export interface ReadingHistory {
  reading: Record<string, PersonalReading>;
  activityDetails: Record<string, Record<string, DailyReading | DailyReading[]>>;
}

export function savedReadingTime(entry?: PersonalReading): string | undefined {
  // Legacy records did not distinguish opening a PDF from saving its page.
  return entry && Number.isSafeInteger(entry.page) && entry.page > 0 &&
    (entry.progressEnd === undefined || (Number.isSafeInteger(entry.progressEnd) && entry.progressEnd >= entry.page))
    ? (entry.progressSavedAt === undefined ? entry.openedAt : entry.progressSavedAt ?? undefined) : undefined;
}

export const associationReadingKey = (workId: string, file: Pick<LibraryAssociationFields, "associationId">) => libraryAssociationKey(workId, file.associationId);

export function latestAssociationReading<F extends LibraryAssociationFields>(membershipId: string, files: readonly F[],
  reading: ReadingHistory["reading"], associationId?: string) {
  let latest: { file: F; entry: PersonalReading; savedAt: string } | undefined;
  for (const file of files) {
    if (associationId && file.associationId !== associationId) continue;
    const entry = reading[associationReadingKey(membershipId, file)];
    const savedAt = savedReadingTime(entry);
    if (entry && savedAt && containsReadingPage(file.pageRange, entry.page) && (!latest || savedAt > latest.savedAt)) {
      latest = { file, entry, savedAt };
    }
  }
  return latest;
}

export function storedReadingEntries(record?: DailyReading | DailyReading[]) {
  return Array.isArray(record) ? record : record ? [record] : [];
}

export function bookmarkPagesForAssociation(history: ReadingHistory, workId: string, file: LibraryAssociationFields): number[] {
  const key = associationReadingKey(workId, file);
  const { activityDetails, reading } = history;
  const saved = reading[key];
  const pages = new Set<number>();
  for (const records of Object.values(activityDetails)) {
    for (const entry of storedReadingEntries(records[key])) {
      const witnessed = saved?.progressSavedAt === entry.openedAt && saved?.page === entry.page;
      const start = entry.rangeStart ?? 1;
      const end = entry.rangeEnd;
      if ((entry.kind === "bookmark" || (entry.kind === undefined && witnessed)) &&
          Number.isSafeInteger(start) && start > 0 && end !== undefined && Number.isSafeInteger(end) &&
          entry.page >= start && entry.page <= end && containsReadingPage(file.pageRange, entry.page)) pages.add(entry.page);
    }
  }
  // Match the profile's fallback for older explicit saves, never recreate deleted history.
  if (saved && saved.activityRecorded !== false && saved.progressSavedAt === saved.openedAt &&
      saved.progressEnd !== undefined && Number.isSafeInteger(saved.progressEnd) && saved.page <= saved.progressEnd &&
      !Object.hasOwn(activityDetails[saved.openedAt.slice(0, 10)] ?? {}, key) && containsReadingPage(file.pageRange, saved.page)) pages.add(saved.page);
  return [...pages].sort((a, b) => a - b);
}
