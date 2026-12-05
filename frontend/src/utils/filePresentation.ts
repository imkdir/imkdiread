export function readerFileSummary(volume: string | null | undefined, edition: string | null | undefined, source: "In Catalogue" | "In Library") {
  return [volume, edition?.trim(), source].filter(Boolean).join(" · ");
}

export function matchesFileBibliography(file: import("../types").FileBibliography, query: string) {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const metadata = [file.title, ...(file.authors ?? []), ...(file.translators ?? []), ...(file.editors ?? [])].join(" ").toLocaleLowerCase();
  return terms.length > 0 && terms.every(term => metadata.includes(term));
}
