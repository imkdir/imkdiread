export interface PublicationFileSectionEntry {
  id: string;
  name: string;
  title?: string;
  group?: "Volumes" | "Parts" | "Editions" | "Files";
  edition?: string;
  volumeIndex?: number;
  partIndex?: number;
}

export type PublicationFileSection<T extends PublicationFileSectionEntry> = { key: string; label: string; files: T[] };

export function publicationFileSections<T extends PublicationFileSectionEntry>(files: readonly T[]): PublicationFileSection<T>[] {
  const compareFiles = (a: PublicationFileSectionEntry, b: PublicationFileSectionEntry) =>
    (a.volumeIndex ?? 0) - (b.volumeIndex ?? 0) || (a.partIndex ?? 0) - (b.partIndex ?? 0) ||
    (a.title ?? a.name).localeCompare(b.title ?? b.name, undefined, { numeric: true }) || a.id.localeCompare(b.id);
  // Once a named edition has volumes or parts, every named edition owns a
  // section, including single-file editions. Unnamed files retain their
  // structural sections. Each association is admitted exactly once.
  const groupByEdition = files.some(file => file.edition?.trim() && ((file.volumeIndex ?? 0) > 0 || (file.partIndex ?? 0) > 0));
  const editions = new Map<string, PublicationFileSection<T>>();
  const remaining = new Map<string, PublicationFileSection<T>>();
  for (const file of files) {
    const edition = file.edition?.trim();
    if (groupByEdition && edition) {
      const key = edition.toLocaleLowerCase();
      const section = editions.get(key) ?? { key: `edition:${key}`, label: edition, files: [] };
      section.files.push(file);
      editions.set(key, section);
    } else {
      const label = file.group ?? "Files";
      const section = remaining.get(label) ?? { key: `group:${label}`, label, files: [] };
      section.files.push(file);
      remaining.set(label, section);
    }
  }
  const sections = [...Array.from(editions.values()).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
    ...["Editions", "Volumes", "Parts", "Files"].flatMap(label => {
      const section = remaining.get(label);
      return section ? [section] : [];
    })];
  for (const section of sections) section.files.sort(compareFiles);
  return sections;
}
