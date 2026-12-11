import "./ReadingProgress.css";

// eslint-disable-next-line react-refresh/only-export-components
export function isReadingProgress(page: number | null | undefined, total: number | null | undefined): boolean {
  return typeof page === "number" && typeof total === "number" && Number.isSafeInteger(page) && Number.isSafeInteger(total) && page >= 1 && page <= total;
}

export function ReadingProgressMeter({ page, total }: { page: number; total: number }) {
  if (!isReadingProgress(page, total)) return null;
  const label = `Page ${page} of ${total}`;
  return <progress className="reading-progress-meter" value={page} max={total} aria-label={label} title={label} />;
}

export function ReadingCoverProgress({ page, total }: { page: number; total: number }) {
  if (!isReadingProgress(page, total)) return null;
  return <span className="reading-cover-progress"><ReadingProgressMeter page={page} total={total} /></span>;
}
