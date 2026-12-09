import type { QuotePdfSource } from "../../../shared/knowledgeIdentity.mjs";
export type { QuotePdfSource } from "../../../shared/knowledgeIdentity.mjs";

export type AttachQuoteHandler = (captured: { quote: string; pageNumber?: number | null } & QuotePdfSource) => boolean;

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

export function hostedPdfFilename(url: string) {
  try {
    const file = /^\/files\/([^/]+\.pdf)$/i.exec(new URL(url, window.location.origin).pathname)?.[1];
    return file ? decodeURIComponent(file) : undefined;
  } catch {
    return undefined;
  }
}
