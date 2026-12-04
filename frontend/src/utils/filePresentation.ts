export function readerFileSummary(volume: string | null | undefined, edition: string | null | undefined, source: "In Catalogue" | "In Library") {
  return [volume, edition?.trim(), source].filter(Boolean).join(" · ");
}
