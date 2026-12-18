export interface ReadingRange {
  start: number;
  end: number | null;
}
export function isReadingRange(range: ReadingRange): boolean;
export function readingRangeLength(range: ReadingRange): number | undefined;
export function containsReadingPage(range: ReadingRange, page: unknown): boolean;
export function readerProgressRange(range: ReadingRange, pdfPageCount?: number): (ReadingRange & { end: number }) | undefined;
export function boundedReadingEnd(range: ReadingRange): number | undefined;
export function hostedReadingRange(file: { page_start: number; page_end: number | null }): ReadingRange;
