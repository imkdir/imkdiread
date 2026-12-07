import type { ReaderPreviewSource } from "./readerFilePreview";
import type { PersonalLibrary } from "./personalLibrary";
import { resolveApiUrl } from "../utils/APIClient";

type Entry = {
  source: ReaderPreviewSource;
  library?: PersonalLibrary;
  longEdge: number;
  revision?: string;
  count?: number;
  pages: Map<number, File>;
};

// Retain only completed rasterizations, never workers or document loading tasks.
// Owned by a workspace/editor, not a process-global or persistent private cache.
export class ReaderPreviewCache {
  private entries: Entry[] = [];
  private static readonly maxEntries = 24;
  private static readonly maxPages = 48;
  private static readonly maxBytes = 24 * 1024 * 1024;

  private identity(source: ReaderPreviewSource, library?: PersonalLibrary) {
    return typeof source === "string"
      ? { source: resolveApiUrl(source).split("#", 1)[0], library: undefined }
      : { source, library };
  }

  private find(source: ReaderPreviewSource, library: PersonalLibrary | undefined, longEdge: number, revision?: string) {
    const identity = this.identity(source, library);
    return this.entries.find(entry => entry.source === identity.source && entry.library === identity.library && entry.longEdge === longEdge && entry.revision === revision);
  }

  read(source: ReaderPreviewSource, library: PersonalLibrary | undefined, longEdge: number, revision?: string) {
    const entry = this.find(source, library, longEdge, revision);
    return entry ? { count: entry.count, pages: new Map(entry.pages) } : undefined;
  }

  private touch(source: ReaderPreviewSource, library: PersonalLibrary | undefined, longEdge: number, revision?: string) {
    const existing = this.find(source, library, longEdge, revision);
    const entry: Entry = existing ?? { ...this.identity(source, library), longEdge, revision, pages: new Map<number, File>() };
    if (existing) this.entries.splice(this.entries.indexOf(existing), 1);
    this.entries.push(entry);
    while (this.entries.length > ReaderPreviewCache.maxEntries) this.entries.shift();
    return entry;
  }

  rememberCount(source: ReaderPreviewSource, library: PersonalLibrary | undefined, longEdge: number, count: number, revision?: string) {
    const entry = this.touch(source, library, longEdge, revision);
    if (entry.count !== undefined && entry.count !== count) entry.pages.clear();
    entry.count = count;
  }

  rememberPage(source: ReaderPreviewSource, library: PersonalLibrary | undefined, longEdge: number, page: number, image: File, revision?: string) {
    if (image.size > ReaderPreviewCache.maxBytes) return;
    const entry = this.touch(source, library, longEdge, revision);
    entry.pages.delete(page);
    entry.pages.set(page, image);
    let bytes = 0;
    let pages = 0;
    for (const item of this.entries) for (const file of item.pages.values()) { bytes += file.size; pages++; }
    for (const item of this.entries) {
      for (const [index, file] of item.pages) {
        if (bytes <= ReaderPreviewCache.maxBytes && pages <= ReaderPreviewCache.maxPages) return;
        item.pages.delete(index);
        bytes -= file.size;
        pages--;
      }
    }
  }
}
