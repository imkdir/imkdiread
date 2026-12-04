export type AttachQuoteHandler = (captured: { quote: string; pageNumber?: number | null }) => boolean;

export function normalizeQuoteText(raw: string): string {
  return raw
    .trim()
    .replace(/-\r?\n/g, "")
    .split(/\r?\n\s*\r?\n/)
    .map((paragraph) => paragraph.replace(/\r?\n/g, " "))
    .join("\n\n")
    .replace(/ {2,}/g, " ")
    .trim();
}
