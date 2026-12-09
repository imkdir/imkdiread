import { itemKey } from "../domain/fileAssociations";
import { libraryAssociationKey, libraryAssociationPrefix, resolveAssociation } from "../../../shared/fileAssociation.mjs";
import { boundedReadingEnd } from "../../../shared/readingRange.mjs";
import { personalReaderId } from "../../../shared/readerIdentity.mjs";
import { normalizeDictionarySources, type DictionarySourcePreference } from "./dictionarySources";
import { requestBody } from "../utils/APIClient";
import { photoThumbnail } from "../utils/imageProcessing";
import {
  DEFAULT_CONVERSATION_ACCENT_COLOR,
  DEFAULT_PDF_HIGHLIGHT_COLOR,
  normalizeHexColor,
} from "./appearance";
import type { ProfileActivity } from "./profile";
import { containsPdfPage, personalAPI, type LibraryPdf, type CatalogueFile, type CatalogueWork, type PersonalWorkActivity, type PersonalWorkProgress } from "./personalCatalogue";

type SourceKind = "local" | "dropbox";
export type PdfViewerEngine = "builtin" | "pdfjs";
export type ReaderLayoutMode = "continuous" | "single" | "double";
export type ReaderSideButtonMode = "upper-next" | "lower-next";

export function normalizeReaderLayout(value: unknown): ReaderLayoutMode {
  return value === "single" || value === "double" ? value : "continuous";
}

export function normalizeReaderSideButton(value: unknown): ReaderSideButtonMode {
  return value === "upper-next" ? "upper-next" : "lower-next";
}

export interface LibrarySource {
  id: string;
  kind: SourceKind | "dropbox-cloud";
  name: string;
  address?: string;
}

export interface LibraryItem {
  sourceId: string;
  path: string;
  title: string;
  media: "pdf" | "image";
  mime: string;
  // A session-local change witness, not a content hash or relocation identity.
  witness?: string;
  remoteRevision?: string;
  remoteId?: string;
}

export interface PersonalReading {
  page: number;
  openedAt: string;
  progressSavedAt?: string | null;
  progressEnd?: number;
  activityRecorded?: boolean;
  quotes: { id: string; text: string; page: number }[];
}

interface DailyReading {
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

export interface ReadingGuideAppearance {
  maskColor: string;
  maskOpacity: number;
  stripTint: string;
  stripOpacity: number;
}

export const DEFAULT_READING_GUIDE_APPEARANCE: Readonly<ReadingGuideAppearance> = {
  maskColor: "#000000", maskOpacity: 0.6, stripTint: "#ffffff", stripOpacity: 0,
};

export function normalizeReadingGuideAppearance(value?: Partial<ReadingGuideAppearance>): ReadingGuideAppearance {
  const defaults = DEFAULT_READING_GUIDE_APPEARANCE;
  const opacity = (input: unknown, fallback: number, max: number) =>
    typeof input === "number" && Number.isFinite(input) ? Math.max(0, Math.min(max, input)) : fallback;
  return {
    maskColor: normalizeHexColor(typeof value?.maskColor === "string" ? value.maskColor : "") ?? defaults.maskColor,
    maskOpacity: opacity(value?.maskOpacity, defaults.maskOpacity, 1),
    stripTint: normalizeHexColor(typeof value?.stripTint === "string" ? value.stripTint : "") ?? defaults.stripTint,
    stripOpacity: opacity(value?.stripOpacity, defaults.stripOpacity, 0.5),
  };
}

interface Preferences {
  setupComplete: boolean;
  clearDictionarySearchOnOpen?: boolean;
  dictionarySearchSources?: DictionarySourcePreference[];
  pdfViewer?: PdfViewerEngine;
  readerLayout?: ReaderLayoutMode;
  readerSideButton?: ReaderSideButtonMode;
  pdfHighlightColor?: string;
  conversationAccentColor?: string;
  conversationFontSize?: number;
  increaseContrast?: boolean;
  reduceTransparency?: boolean;
  hideConversationControlsUntilHover?: boolean;
  /** Legacy migration seed for Pane UI; no longer editable. */
  showConversationOnLeft?: boolean;
  hideFocusControlsUntilHover?: boolean;
  readingGuideAppearance?: ReadingGuideAppearance;
  shareQuoteOnSave?: boolean;
  usePreviewForSharedQuotes?: boolean;
  sources: LibrarySource[];
  reading: Record<string, PersonalReading>;
  readingAssociationsMigrated: boolean;
  workActivity: Record<string, PersonalWorkActivity>;
  activity: Record<string, number>;
  activityDetails: Record<string, Record<string, DailyReading | DailyReading[]>>;
}

interface SourceStatus {
  state: "checking" | "scanning" | "ready" | "permission" | "choose" | "disconnected";
  notice?: string;
  error?: string;
  itemCount?: number;
  pdfCount?: number;
}

interface DropboxLocation {
  configured: boolean;
  connected: boolean;
  source: LibrarySource | null;
  sources?: LibrarySource[];
}

interface Snapshot {
  catalogue: CatalogueWork[];
  pdfFiles: LibraryPdf[];
  catalogueError?: string;
  catalogueReady?: boolean;
  discoveryError?: string;
  dropbox?: DropboxLocation;
  dropboxError?: string;
  preferences: Preferences;
  items: LibraryItem[];
  status: Record<string, SourceStatus>;
}

type DirectoryHandle = FileSystemDirectoryHandle & {
  values(): AsyncIterableIterator<FileSystemHandle>;
  queryPermission?(options: { mode: "read" }): Promise<PermissionState>;
  requestPermission?(options: { mode: "read" }): Promise<PermissionState>;
};

type SourceAccess =
  | { type: "directory"; handle: DirectoryHandle }
  | { type: "files"; files: Map<string, File> }
  | { type: "dropbox" };

const browser = () => window as Window & {
  showDirectoryPicker?(options: { mode: "read" }): Promise<DirectoryHandle>;
};

export const canKeepFolder = () => typeof browser().showDirectoryPicker === "function";

export function dropboxLocations(dropbox?: DropboxLocation): LibrarySource[] {
  return dropbox?.sources ?? (dropbox?.source ? [dropbox.source] : []);
}

export function libraryLocations(snapshot: Snapshot): LibrarySource[] {
  return [
    ...snapshot.preferences.sources,
    ...dropboxLocations(snapshot.dropbox),
  ];
}

interface LibraryQueues {
  available: CatalogueWork[];
  unavailable: CatalogueWork[];
  waiting: CatalogueWork[];
}

// The availability projection depends on catalogue and physical availability, not reading
// progress. Multiple consumers share its result until one of those inputs changes.
const queueCache = new WeakMap<CatalogueWork[], {
  items: LibraryItem[];
  status: Snapshot["status"];
  sources: LibrarySource[];
  dropbox: Snapshot["dropbox"];
  dropboxError: Snapshot["dropboxError"];
  queues: LibraryQueues;
}>();

export function personalLibraryQueues(snapshot: Snapshot): LibraryQueues {
  const cached = queueCache.get(snapshot.catalogue);
  if (cached && cached.items === snapshot.items && cached.status === snapshot.status &&
      cached.sources === snapshot.preferences.sources && cached.dropbox === snapshot.dropbox &&
      cached.dropboxError === snapshot.dropboxError) return cached.queues;
  const active = new Set(libraryLocations(snapshot).map(({ id }) => id));
  const availableFiles = new Set(snapshot.items.filter(({ media }) => media === "pdf")
    .map(({ sourceId, path }) => itemKey(sourceId, path)));
  const available: CatalogueWork[] = [];
  const unavailable: CatalogueWork[] = [];
  const waiting: CatalogueWork[] = [];
  for (const work of snapshot.catalogue) {
    if (work.files.some(({ sourceId, path }) => availableFiles.has(itemKey(sourceId, path)))) {
      available.push(work);
    } else if (work.files.every(({ sourceId }) => active.has(sourceId)
      ? snapshot.status[sourceId]?.state === "ready"
      : !sourceId.startsWith("dbx-") || Boolean(snapshot.dropbox && !snapshot.dropboxError))) {
      unavailable.push(work);
    } else {
      waiting.push(work);
    }
  }
  const queues = { available, unavailable, waiting };
  queueCache.set(snapshot.catalogue, {
    items: snapshot.items, status: snapshot.status, sources: snapshot.preferences.sources,
    dropbox: snapshot.dropbox, dropboxError: snapshot.dropboxError, queues,
  });
  return queues;
}

function savedReadingTime(entry?: PersonalReading): string | undefined {
  // Legacy records did not distinguish opening a PDF from saving its page.
  return entry && Number.isSafeInteger(entry.page) && entry.page > 0 &&
    (entry.progressEnd === undefined || (Number.isSafeInteger(entry.progressEnd) && entry.progressEnd >= entry.page))
    ? (entry.progressSavedAt === undefined ? entry.openedAt : entry.progressSavedAt ?? undefined) : undefined;
}

const associationReadingKey = (workId: string, file: CatalogueFile) => libraryAssociationKey(workId, file.associationId);

const historicalReadingKeys = new WeakMap<Preferences["activityDetails"], Set<string>>();

export function hasPriorFileRecords(work: CatalogueWork, file: CatalogueFile, snapshot: Snapshot): boolean {
  if (work.catalogueWorkId) return false;
  const key = associationReadingKey(work.id, file);
  const { reading, workActivity, activityDetails } = snapshot.preferences;
  if (work.provenance !== "discovered" || work.hasLegacyRecords || reading[key] || workActivity[work.id]) return true;
  let keys = historicalReadingKeys.get(activityDetails);
  if (!keys) {
    keys = new Set(Object.values(activityDetails).flatMap(records => Object.keys(records)));
    historicalReadingKeys.set(activityDetails, keys);
  }
  return keys.has(key);
}

export function personalWorkProgress(work: CatalogueWork, snapshot: Snapshot, associationId?: string): PersonalWorkProgress | undefined {
  let latest: PersonalWorkProgress | undefined;
  for (const file of work.files) {
    if (associationId && file.associationId !== associationId) continue;
    const entry = snapshot.preferences.reading[associationReadingKey(work.id, file)];
    const savedAt = savedReadingTime(entry);
    if (entry && savedAt && containsPdfPage(file, entry.page) && (!latest || savedAt > latest.savedAt)) {
      latest = { associationId: file.associationId, page: entry.page, savedAt, pageRange: { ...file.pageRange } };
    }
  }
  return latest;
}

export function personalWorkCurrentPage(work: CatalogueWork, snapshot: Snapshot): number | undefined {
  return personalWorkProgress(work, snapshot)?.page;
}

export { itemKey } from "../domain/fileAssociations";
export const utcDay = (time: Date) => time.toISOString().slice(0, 10);

export function mostRecentlyOpenedPersonalBook(snapshot: Snapshot) {
  const available = new Set(snapshot.items.filter(({ media }) => media === "pdf")
    .map(({ sourceId, path }) => itemKey(sourceId, path)));
  let latest: { workId: string; file: CatalogueFile; openedAt: string } | undefined;
  for (const work of snapshot.catalogue) {
    for (const file of work.files) {
      if (!available.has(itemKey(file.sourceId, file.path))) continue;
      const reading = snapshot.preferences.reading[associationReadingKey(work.id, file)];
      if (reading && (!latest || reading.openedAt > latest.openedAt)) {
        latest = { workId: work.id, file, openedAt: reading.openedAt };
      }
    }
  }
  return latest;
}

/** Draw works rather than files, so multi-volume books do not dominate discovery. */
export function discoverPersonalBook(snapshot: Snapshot) {
  const available = new Set(snapshot.items.filter(({ media }) => media === "pdf")
    .map(({ sourceId, path }) => itemKey(sourceId, path)));
  const candidates = personalLibraryQueues(snapshot).available.flatMap(work => {
    const files = work.files.filter(file => available.has(itemKey(file.sourceId, file.path)));
    return files.length ? [{ workId: work.id, files }] : [];
  });
  const recentId = mostRecentlyOpenedPersonalBook(snapshot)?.workId;
  const alternatives = candidates.filter(candidate => candidate.workId !== recentId);
  const pool = alternatives.length ? alternatives : candidates;
  const chosen = pool[Math.floor(Math.random() * pool.length)];
  if (!chosen) return undefined;
  // Prefer the first publication association, not a random volume within the work.
  return { workId: chosen.workId, file: chosen.files[0] };
}

function storedReadingEntries(record?: DailyReading | DailyReading[]) {
  return Array.isArray(record) ? record : record ? [record] : [];
}

export function personalBookmarkPages(snapshot: Snapshot, workId: string, file: CatalogueFile): number[] {
  const key = associationReadingKey(workId, file);
  const { activityDetails, reading } = snapshot.preferences;
  const saved = reading[key];
  const pages = new Set<number>();
  for (const records of Object.values(activityDetails)) {
    for (const entry of storedReadingEntries(records[key])) {
      const witnessed = saved?.progressSavedAt === entry.openedAt && saved?.page === entry.page;
      const start = entry.rangeStart ?? 1;
      const end = entry.rangeEnd;
      if ((entry.kind === "bookmark" || (entry.kind === undefined && witnessed)) &&
          Number.isSafeInteger(start) && start > 0 && end !== undefined && Number.isSafeInteger(end) &&
          entry.page >= start && entry.page <= end && containsPdfPage(file, entry.page)) pages.add(entry.page);
    }
  }
  // Match the profile's fallback for older explicit saves, never recreate deleted history.
  if (saved && saved.activityRecorded !== false && saved.progressSavedAt === saved.openedAt &&
      saved.progressEnd !== undefined && Number.isSafeInteger(saved.progressEnd) && saved.page <= saved.progressEnd &&
      !Object.hasOwn(activityDetails[saved.openedAt.slice(0, 10)] ?? {}, key) && containsPdfPage(file, saved.page)) pages.add(saved.page);
  return [...pages].sort((a, b) => a - b);
}

const types: Readonly<Record<string, string>> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png",
  webp: "image/webp", gif: "image/gif", heic: "image/heic", heif: "image/heif",
  tif: "image/tiff", tiff: "image/tiff", bmp: "image/bmp", avif: "image/avif",
};

const validPart = (part: string) => part !== "" && part !== "." && part !== ".." && !/[/\\]/.test(part)
  && [...part].every((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127);

export function classifyMedia(sourceId: string, path: string): LibraryItem | undefined {
  const parts = path.split("/");
  if (path.length > 2048 || !parts.every((part) => validPart(part) && !part.startsWith("."))) return;
  const name = parts.at(-1)!;
  const dot = name.lastIndexOf(".");
  if (dot < 1) return;
  const mime = Object.hasOwn(types, name.slice(dot + 1).toLowerCase()) && types[name.slice(dot + 1).toLowerCase()];
  if (!mime) return;
  return { sourceId, path, media: mime === "application/pdf" ? "pdf" : "image", mime, title: name.slice(0, dot) };
}

export function normalizeConversationFontSize(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(12, Math.min(24, Math.round(value))) : 16;
}

function readPreferences(key: string | undefined): Preferences {
  const defaults: Preferences = {
    setupComplete: false,
    pdfViewer: "pdfjs",
    readerLayout: "continuous",
    readerSideButton: "lower-next",
    pdfHighlightColor: DEFAULT_PDF_HIGHLIGHT_COLOR,
    conversationAccentColor: DEFAULT_CONVERSATION_ACCENT_COLOR,
    conversationFontSize: 16,
    increaseContrast: true,
    reduceTransparency: true,
    hideConversationControlsUntilHover: true,
    hideFocusControlsUntilHover: false,
    readingGuideAppearance: { ...DEFAULT_READING_GUIDE_APPEARANCE },
    shareQuoteOnSave: false,
    usePreviewForSharedQuotes: false,
    sources: [],
    reading: {},
    readingAssociationsMigrated: false,
    workActivity: {},
    activity: {},
    activityDetails: {},
  };
  try {
    const saved = key && localStorage.getItem(key);
    if (!saved) return defaults;
    const preferences: Preferences = { ...defaults, ...JSON.parse(saved) as Partial<Preferences> };
    // Freeze the available legacy intent evidence before subsequent opens or
    // saves replace the latest reading timestamp. Never rewrite the raw page.
    const activityDetails = Object.fromEntries(Object.entries(preferences.activityDetails).map(([day, records]) => [day,
      Object.fromEntries(Object.entries(records).map(([key, record]) => [key, storedReadingEntries(record).map(entry => {
        if (entry.kind !== undefined) return entry;
        const reading = preferences.reading[key];
        const witnessed = reading?.progressSavedAt === entry.openedAt && reading?.page === entry.page;
        return { ...entry, kind: witnessed ? "bookmark" as const : "session" as const };
      })]))]));
    return {
      ...preferences,
      activityDetails,
      clearDictionarySearchOnOpen: preferences.clearDictionarySearchOnOpen === true,
      dictionarySearchSources: normalizeDictionarySources(preferences.dictionarySearchSources),
      pdfViewer: preferences.pdfViewer === "builtin" ? "builtin" : "pdfjs",
      readerLayout: preferences.pdfViewer === "builtin" ? "continuous" : normalizeReaderLayout(preferences.readerLayout),
      readerSideButton: normalizeReaderSideButton(preferences.readerSideButton),
      pdfHighlightColor: normalizeHexColor(preferences.pdfHighlightColor ?? "") ?? DEFAULT_PDF_HIGHLIGHT_COLOR,
      conversationAccentColor: normalizeHexColor(preferences.conversationAccentColor ?? "") ?? DEFAULT_CONVERSATION_ACCENT_COLOR,
      conversationFontSize: normalizeConversationFontSize(preferences.conversationFontSize),
      increaseContrast: preferences.increaseContrast !== false,
      reduceTransparency: preferences.reduceTransparency !== false,
      hideConversationControlsUntilHover: preferences.hideConversationControlsUntilHover !== false,
      hideFocusControlsUntilHover: preferences.hideFocusControlsUntilHover === true,
      readingGuideAppearance: normalizeReadingGuideAppearance(preferences.readingGuideAppearance),
      // Opening Quotes used to default to true; sharing requires a new opt-in.
      shareQuoteOnSave: preferences.shareQuoteOnSave === true,
      usePreviewForSharedQuotes: preferences.usePreviewForSharedQuotes === true,
      sources: preferences.sources.filter(({ kind }) => kind === "local" || kind === "dropbox"),
    };
  } catch {
    return defaults;
  }
}

function folderBookmark(key: string, operation: "load" | "save" | "remove", handle?: DirectoryHandle) {
  return new Promise<DirectoryHandle | undefined>((resolve, reject) => {
    const open = indexedDB.open("plato-folder-bookmarks", 1);
    open.onupgradeneeded = () => { open.result.createObjectStore("folders"); };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction("folders", operation === "load" ? "readonly" : "readwrite");
      const folders = transaction.objectStore("folders");
      let request: IDBRequest;
      try {
        request = operation === "load" ? folders.get(key) :
          operation === "save" ? folders.put(handle, key) : folders.delete(key);
      } catch (error) {
        db.close();
        reject(error);
        return;
      }
      transaction.oncomplete = () => {
        db.close();
        resolve(operation === "load" ? request.result as DirectoryHandle | undefined : undefined);
      };
      transaction.onabort = () => {
        db.close();
        reject(transaction.error);
      };
    };
  });
}

const localWitness = (file: File) => JSON.stringify([file.size, file.lastModified]);

async function scan(id: string, access: SourceAccess, signal: AbortSignal) {
  const items = new Map<string, LibraryItem>();
  function collect(path: string, witness?: string, remoteRevision?: string, remoteId?: string) {
    const item = classifyMedia(id, path);
    if (item) items.set(path, { ...item, witness, remoteRevision, remoteId });
  }

  if (access.type === "files") {
    for (const [path, file] of access.files) {
      signal.throwIfAborted();
      collect(path, localWitness(file));
    }
  } else if (access.type === "directory") {
    async function walk(handle: DirectoryHandle, prefix: string) {
      for await (const entry of handle.values()) {
        signal.throwIfAborted();
        if (!validPart(entry.name) || entry.name.startsWith(".")) continue;
        const path = prefix + entry.name;
        if (entry.kind === "directory") await walk(entry as DirectoryHandle, path + "/");
        else if (classifyMedia(id, path)) {
          // getFile returns a snapshot with metadata; no PDF/image bytes are read here.
          try {
            const file = await (entry as FileSystemFileHandle).getFile();
            signal.throwIfAborted();
            collect(path, localWitness(file));
          } catch (error) {
            signal.throwIfAborted();
            // A file can disappear between enumeration and metadata access.
            if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
          }
        }
      }
    }
    await walk(access.handle, "");
  } else if (access.type === "dropbox") {
    let cursor: string | null = null;
    do {
      const params = new URLSearchParams({ sourceId: id });
      if (cursor) params.set("cursor", cursor);
      const page: { paths: string[]; cursor: string | null; files?: { path: string; id: string; rev: string }[] } = await personalAPI("/api/dropbox/items?" + params, {
        signal, timeoutMs: 35_000,
      });
      signal.throwIfAborted();
      const versions = new Map((page.files ?? []).map(file => [file.path, file]));
      for (const path of page.paths) {
        const version = versions.get(path);
        collect(path, version?.id && version.rev ? JSON.stringify([version.id, version.rev]) : undefined, version?.rev, version?.id);
      }
      cursor = page.cursor;
    } while (cursor);
  }
  return [...items.values()].sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }) || a.path.localeCompare(b.path));
}

function reconcileInventory(previous: LibraryItem[], sourceId: string, incoming: LibraryItem[], retain: boolean) {
  const old = new Map(previous.filter(item => item.sourceId === sourceId).map(item => [item.path, item]));
  const next = incoming.map(item => {
    const existing = old.get(item.path);
    return retain && item.witness !== undefined && existing?.witness === item.witness ? existing : item;
  });
  // Replace the source's slice without moving it behind every other Location on each scan.
  const first = previous.findIndex(item => item.sourceId === sourceId);
  const remaining = previous.filter(item => item.sourceId !== sourceId);
  const insertion = first < 0 ? remaining.length : first;
  const result = remaining.slice(0, insertion).concat(next, remaining.slice(insertion));
  return result.length === previous.length && result.every((item, index) => item === previous[index]) ? previous : result;
}

export class PersonalLibrary {
  private key: string | undefined;
  private active = false;
  private catalogueRequest = 0;
  private catalogueEpoch = 0;
  private catalogueLoading = false;
  private catalogueFlight?: { controller: AbortController; promise: Promise<void> };
  private removingWorks = false;
  private removedWorkIds = new Set<string>();
  private worksById = new Map<string, CatalogueWork>();
  private registeredPdfs = new Map<string, LibraryPdf>();
  private linksByLocator = new Map<string, Set<string>>();
  private discoveryCursor = 0;
  private catalogueLoaded = false;
  private discovery?: AbortController;
  private dropboxRequest = 0;
  private listeners = new Set<() => void>();
  private access = new Map<string, SourceAccess>();
  private availableItems = new WeakSet<LibraryItem>();
  private savedFolders = new Map<string, DirectoryHandle>();
  private operations = new Map<string, AbortController>();
  private snapshot: Snapshot;
  private readonly accountId?: string;

  constructor(accountId?: string) {
    this.accountId = accountId;
    this.key = accountId ? "plato.personal-library." + accountId : undefined;
    this.snapshot = { preferences: readPreferences(this.key), items: [], status: {}, catalogue: [], pdfFiles: [] };
  }

  getSnapshot = () => this.snapshot;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private isCurrent() {
    if (!this.active || !this.accountId) return false;
    try {
      return JSON.parse(localStorage.getItem("user") || "null")?.id === this.accountId && Boolean(localStorage.getItem("token"));
    } catch { return false; }
  }

  private publish(snapshot: Snapshot) {
    const inventoryChanged = this.snapshot.items !== snapshot.items || this.snapshot.status !== snapshot.status;
    const changed = inventoryChanged || this.snapshot.catalogue !== snapshot.catalogue;
    if (inventoryChanged) this.discoveryCursor = 0;
    if (this.snapshot.items !== snapshot.items) this.availableItems = new WeakSet(snapshot.items);
    this.snapshot = snapshot;
    this.listeners.forEach((listener) => listener());
    if (changed) this.startDiscovery();
  }

  private unindexWorkFiles(work: CatalogueWork) {
    for (const file of work.files) {
      const locator = itemKey(file.sourceId, file.path);
      const links = this.linksByLocator.get(locator);
      links?.delete(associationReadingKey(work.id, file));
      if (!links?.size) this.linksByLocator.delete(locator);
    }
  }

  private indexWorkFiles(work: CatalogueWork) {
    for (const file of work.files) {
      const locator = itemKey(file.sourceId, file.path);
      const links = this.linksByLocator.get(locator) ?? new Set<string>();
      links.add(associationReadingKey(work.id, file));
      this.linksByLocator.set(locator, links);
    }
  }

  private migrateLegacyReading(preferences: Preferences): Preferences {
    if (preferences.readingAssociationsMigrated) return preferences;

    // Bind legacy paths only from the first complete catalogue. An unmatched or
    // ambiguous record stays at its original key and cannot acquire a new owner
    // after a later rescan or detach.
    const move = <T,>(records: Record<string, T>) => {
      const next = { ...records };
      for (const [locator, record] of Object.entries(records)) {
        const links = this.linksByLocator.get(locator);
        if (links?.size !== 1) continue;
        const [key] = links;
        if (Object.hasOwn(next, key)) continue;
        next[key] = record;
        delete next[locator];
      }
      return next;
    };
    return {
      ...preferences,
      readingAssociationsMigrated: true,
      reading: move(preferences.reading),
      activityDetails: Object.fromEntries(Object.entries(preferences.activityDetails)
        .map(([day, records]) => [day, move(records)])),
    };
  }

  // Complete GET responses own membership. Incremental responses own only their returned works.
  private replaceCatalogue(works: CatalogueWork[], pdfFiles: LibraryPdf[]) {
    const incoming = new Set(works.map(({ id }) => id));
    for (const { id } of this.snapshot.catalogue) {
      if (!incoming.has(id)) this.removedWorkIds.add(id);
    }
    const previous = this.snapshot;
    // Revision alone is not an equality witness: linked hosted metadata and
    // activity can change without a private Work revision changing.
    const next = works.filter(({ id }) => !this.removedWorkIds.has(id)).map(work => {
      const existing = this.worksById.get(work.id);
      return existing && JSON.stringify(existing) === JSON.stringify(work) ? existing : work;
    });
    const catalogue = next.length === previous.catalogue.length && next.every((work, index) => work === previous.catalogue[index]) ? previous.catalogue : next;
    const nextPdfs = pdfFiles.map(file => {
      const existing = this.registeredPdfs.get(itemKey(file.sourceId, file.path));
      return existing?.fileId === file.fileId ? existing : file;
    });
    const stablePdfs = nextPdfs.length === previous.pdfFiles.length && nextPdfs.every((file, index) => file === previous.pdfFiles[index]) ? previous.pdfFiles : nextPdfs;
    if (catalogue !== previous.catalogue) {
      this.worksById = new Map(catalogue.map((work) => [work.id, work]));
      this.linksByLocator.clear();
      for (const work of catalogue) this.indexWorkFiles(work);
    }
    if (stablePdfs !== previous.pdfFiles) this.registeredPdfs = new Map(stablePdfs.map(file => [itemKey(file.sourceId, file.path), file]));
    const stored = this.snapshot.preferences;
    const preferences = catalogue.every((work) => work.files.every((file) => file.associationId))
      ? this.migrateLegacyReading(stored) : stored;
    if (preferences !== stored) {
      try { this.persistPreferences(preferences); }
      catch { /* The migrated data remains readable in this session. */ }
    }
    if (catalogue !== previous.catalogue || stablePdfs !== previous.pdfFiles) this.discoveryCursor = 0;
    if (catalogue !== previous.catalogue || stablePdfs !== previous.pdfFiles || preferences !== stored || !previous.catalogueReady || previous.catalogueError) {
      this.publish({ ...previous, catalogue, pdfFiles: stablePdfs, preferences, catalogueReady: true, catalogueError: undefined });
    }
  }

  updateCatalogue(works: CatalogueWork[]) {
    if (!this.isCurrent()) return;
    const current = this.worksById;
    const changed: CatalogueWork[] = [];
    for (const work of works) {
      const previous = current.get(work.id);
      if (this.removedWorkIds.has(work.id) || (previous && previous.revision >= work.revision)) continue;
      if (previous) {
        this.unindexWorkFiles(previous);
        const nextLinks = new Set(work.files.map(({ associationId }) => associationId));
        if (previous.files.some(({ associationId }) => !nextLinks.has(associationId))) this.discoveryCursor = 0;
      }
      this.indexWorkFiles(work);
      for (const {fileId, sourceId, path} of work.files) this.registeredPdfs.set(itemKey(sourceId, path), {fileId, sourceId, path});
      current.set(work.id, work);
      changed.push(work);
    }
    if (!changed.length) return;
    this.catalogueEpoch++;
    this.publish({ ...this.snapshot, catalogue: [...current.values()], pdfFiles: [...this.registeredPdfs.values()] });
  }

  async removeUnavailable(ids: string[]) {
    if (!this.isCurrent() || this.removingWorks) return;
    this.removingWorks = true;
    try {
      const skipped = new Set<string>();
      for (let start = 0; start < ids.length; start += 100) {
        if (!this.isCurrent()) return;
        const unreachable = new Map(personalLibraryQueues(this.snapshot).unavailable.map(({ id, revision }) => [id, revision]));
        const batch = ids.slice(start, start + 100).filter((id) => {
          if (unreachable.has(id) && !this.worksById.get(id)?.catalogueWorkId && !this.hasLocalQuotes(id)) return true;
          skipped.add(id);
          return false;
        });
        if (!batch.length) continue;
        let removed: string[];
        try {
          ({ removed } = await personalAPI<{ removed: string[] }>("/api/personal-catalogue/works", {
            method: "DELETE", body: JSON.stringify({ ids: batch, revisions: Object.fromEntries(batch.map((id) => [id, unreachable.get(id)])) }),
          }));
        } catch (error) {
          // The server may have committed even when its response was lost.
          if (this.isCurrent()) await this.loadCatalogue();
          throw error;
        }
        if (!this.isCurrent()) return;
        const deleted = new Set(removed);
        for (const id of batch) if (!deleted.has(id)) skipped.add(id);
        if (deleted.size) {
          this.catalogueEpoch++;
          for (const id of deleted) this.removedWorkIds.add(id);
          for (const id of deleted) {
            const work = this.worksById.get(id);
            this.worksById.delete(id);
            if (work) this.unindexWorkFiles(work);
          }
          this.discoveryCursor = 0;
          this.publish({ ...this.snapshot, catalogue: this.snapshot.catalogue.filter((work) => !deleted.has(work.id)) });
        }
      }
      if (!skipped.size) return;
      await this.loadCatalogue();
      if (this.isCurrent() && this.snapshot.catalogue.some(({ id }) => skipped.has(id))) {
        throw new Error("Some items couldn’t be removed because they changed or have saved quotes.");
      }
    } finally {
      this.removingWorks = false;
      this.startDiscovery();
    }
  }

  retryDiscovery() {
    this.discoveryCursor = 0;
    this.publish({ ...this.snapshot, discoveryError: undefined });
    if (!this.catalogueLoaded || this.snapshot.catalogueError) void this.loadCatalogue();
    else this.startDiscovery();
  }

  private discoveryBatch() {
    const batch: LibraryItem[] = [];
    const items = this.snapshot.items;
    while (this.discoveryCursor < items.length && batch.length < 24) {
      const item = items[this.discoveryCursor++];
      if (item.media === "pdf" && this.snapshot.status[item.sourceId]?.state === "ready" &&
          !this.registeredPdfs.has(itemKey(item.sourceId, item.path))) batch.push(item);
    }
    return batch;
  }

  private startDiscovery() {
    if (!this.isCurrent() || !this.catalogueLoaded || this.catalogueLoading || this.removingWorks || this.discovery || this.snapshot.discoveryError || this.snapshot.catalogueError) return;
    const batch = this.discoveryBatch();
    if (!batch.length) return;
    const controller = new AbortController();
    this.discovery = controller;
    void this.discover(batch, controller);
  }

  private async discover(batch: LibraryItem[], controller: AbortController) {
    const { signal } = controller;
    try {
      const files = batch.map(({ sourceId, path }) => ({ sourceId, path }));
      const { pdfFiles } = await personalAPI<{ pdfFiles: LibraryPdf[] }>("/api/personal-catalogue/discover", {
        method: "POST", body: JSON.stringify({ files }), signal,
      });
      signal.throwIfAborted();
      if (!this.isCurrent()) return;
      const returned = new Map(pdfFiles.map(file => [itemKey(file.sourceId, file.path), file]));
      if (batch.some(({ sourceId, path }) => !returned.has(itemKey(sourceId, path)))) throw new Error("Couldn’t finish scanning folders. Retry to sync.");
      for (const [locator, file] of returned) this.registeredPdfs.set(locator, file);
      this.catalogueEpoch++;
      this.publish({ ...this.snapshot, pdfFiles: [...this.registeredPdfs.values()] });
    } catch (cause) {
      if (!signal.aborted && this.isCurrent()) this.publish({ ...this.snapshot,
        discoveryError: cause instanceof Error ? cause.message : "Catalogue discovery paused." });
    } finally {
      if (this.discovery === controller) {
        this.discovery = undefined;
        this.startDiscovery();
      }
    }
  }

  private persistPreferences(preferences: Preferences) {
    if (this.key) localStorage.setItem(this.key, JSON.stringify(preferences));
  }

  private save(preferences: Preferences) {
    this.persistPreferences(preferences);
    this.publish({ ...this.snapshot, preferences });
  }

  finishSetup() {
    this.save({ ...this.snapshot.preferences, setupComplete: true });
  }

  setPdfViewer(pdfViewer: PdfViewerEngine) {
    if (this.snapshot.preferences.pdfViewer === pdfViewer) return;
    this.save({ ...this.snapshot.preferences, pdfViewer, ...(pdfViewer === "builtin" ? { readerLayout: "continuous" as const } : {}) });
  }

  setReaderLayout(value: ReaderLayoutMode) {
    const readerLayout = normalizeReaderLayout(value);
    if (this.snapshot.preferences.readerLayout === readerLayout && (readerLayout === "continuous" || this.snapshot.preferences.pdfViewer !== "builtin")) return;
    // The browser's iframe cannot expose a reliable page/spread controller.
    this.save({ ...this.snapshot.preferences, readerLayout,
      ...(readerLayout !== "continuous" ? { pdfViewer: "pdfjs" as const } : {}) });
  }

  setReaderSideButton(value: ReaderSideButtonMode) {
    const readerSideButton = normalizeReaderSideButton(value);
    if (this.snapshot.preferences.readerSideButton !== readerSideButton) this.save({ ...this.snapshot.preferences, readerSideButton });
  }

  setPdfHighlightColor(color: string) {
    const normalized = normalizeHexColor(color);
    if (!normalized || this.snapshot.preferences.pdfHighlightColor === normalized) return;
    this.save({ ...this.snapshot.preferences, pdfHighlightColor: normalized });
  }

  setConversationAccentColor(color: string) {
    const normalized = normalizeHexColor(color);
    if (!normalized || this.snapshot.preferences.conversationAccentColor === normalized) return;
    this.save({ ...this.snapshot.preferences, conversationAccentColor: normalized });
  }

  setConversationFontSize(value: number) {
    const conversationFontSize = normalizeConversationFontSize(value);
    if (this.snapshot.preferences.conversationFontSize === conversationFontSize) return;
    this.save({ ...this.snapshot.preferences, conversationFontSize });
  }

  setIncreaseContrast(value: boolean) {
    if (this.snapshot.preferences.increaseContrast === value) return;
    this.save({ ...this.snapshot.preferences, increaseContrast: value });
  }

  setReduceTransparency(value: boolean) {
    if (this.snapshot.preferences.reduceTransparency === value) return;
    this.save({ ...this.snapshot.preferences, reduceTransparency: value });
  }

  setHideConversationControlsUntilHover(value: boolean) {
    if (this.snapshot.preferences.hideConversationControlsUntilHover === value) return;
    this.save({ ...this.snapshot.preferences, hideConversationControlsUntilHover: value });
  }

  setReadingGuideAppearance(value: Partial<ReadingGuideAppearance>) {
    const readingGuideAppearance = normalizeReadingGuideAppearance({ ...this.snapshot.preferences.readingGuideAppearance, ...value });
    this.save({ ...this.snapshot.preferences, readingGuideAppearance });
  }

  setHideFocusControlsUntilHover(value: boolean) {
    if (this.snapshot.preferences.hideFocusControlsUntilHover === value) return;
    this.save({ ...this.snapshot.preferences, hideFocusControlsUntilHover: value });
  }

  setUsePreviewForSharedQuotes(value: boolean) {
    if (this.snapshot.preferences.usePreviewForSharedQuotes === value) return;
    this.save({ ...this.snapshot.preferences, usePreviewForSharedQuotes: value });
  }

  setClearDictionarySearchOnOpen(value: boolean) {
    this.save({ ...this.snapshot.preferences, clearDictionarySearchOnOpen: value });
  }

  setDictionarySearchSources(value: DictionarySourcePreference[]) {
    this.save({ ...this.snapshot.preferences, dictionarySearchSources: normalizeDictionarySources(value) });
  }

  setShareQuoteOnSave(shareQuoteOnSave: boolean) {
    if (this.snapshot.preferences.shareQuoteOnSave === shareQuoteOnSave) return;
    this.save({ ...this.snapshot.preferences, shareQuoteOnSave });
  }

  restore(signal: AbortSignal) {
    this.active = true;
    if (!this.isCurrent()) return;
    void this.loadCatalogue(signal);
    void this.loadDropbox(signal);
    for (const source of this.snapshot.preferences.sources) {
      void this.restoreFolder(source, signal);
    }
  }

  async loadCatalogue(signal?: AbortSignal) {
    if (!this.isCurrent() || signal?.aborted) return;
    // Each caller invalidates the current snapshot, but only the store owns the
    // transport. A burst of refreshes needs at most one trailing read at a time.
    ++this.catalogueRequest;
    if (this.catalogueFlight) return this.catalogueFlight.promise;
    const controller = new AbortController();
    const current = () => this.isCurrent() && !controller.signal.aborted;
    this.catalogueLoading = true;
    const promise = (async () => {
      try {
        while (current()) {
          const sequence = this.catalogueRequest;
          const epoch = this.catalogueEpoch;
          try {
            const { works, pdfFiles } = await personalAPI<{ works: CatalogueWork[]; pdfFiles: LibraryPdf[] }>("/api/personal-catalogue", { signal: controller.signal });
            if (!current()) return;
            if (sequence !== this.catalogueRequest || epoch !== this.catalogueEpoch) continue;
            this.replaceCatalogue(works, pdfFiles);
            this.catalogueLoaded = true;
            if (sequence !== this.catalogueRequest || epoch !== this.catalogueEpoch) continue;
            return;
          } catch (error) {
            if (!current()) return;
            if (sequence !== this.catalogueRequest || epoch !== this.catalogueEpoch) continue;
            this.publish({ ...this.snapshot, catalogueError: error instanceof Error ? error.message : "Couldn’t load the catalogue." });
            if (sequence !== this.catalogueRequest || epoch !== this.catalogueEpoch) continue;
            return;
          }
        }
      } finally {
        if (this.catalogueFlight?.controller === controller) {
          this.catalogueFlight = undefined;
          this.catalogueLoading = false;
          this.startDiscovery();
        }
      }
    })();
    this.catalogueFlight = { controller, promise };
    return promise;
  }

  async loadDropbox(signal?: AbortSignal) {
    if (!this.isCurrent() || signal?.aborted) return;
    const sequence = ++this.dropboxRequest;
    if (!signal) void this.loadCatalogue();
    try {
      const dropbox = await personalAPI<DropboxLocation>("/api/dropbox", { signal });
      if (!this.isCurrent() || signal?.aborted || sequence !== this.dropboxRequest) return;
      const next = dropboxLocations(dropbox);
      const retired = new Set(dropboxLocations(this.snapshot.dropbox).filter(previous => !next.some(source => source.id === previous.id && source.address === previous.address)).map(source => source.id));
      const status = { ...this.snapshot.status };
      for (const id of retired) {
        this.operations.get(id)?.abort();
        this.access.delete(id);
        delete status[id];
      }
      for (const source of next) if (!status[source.id]) status[source.id] = { state: "checking" };
      this.publish({ ...this.snapshot, dropbox, dropboxError: undefined, status,
        items: retired.size ? this.snapshot.items.filter(item => !retired.has(item.sourceId)) : this.snapshot.items });
      // Each folder owns its scan and failure state. One inaccessible folder
      // must not clear the inventory of another.
      for (const source of next) {
        if (!this.isCurrent() || signal?.aborted || sequence !== this.dropboxRequest) return;
        if (dropbox.configured && dropbox.connected) {
          try { await this.index(source, { type: "dropbox" }); } catch { /* Per-folder error already published. */ }
        } else this.markUnavailable(source.id, { state: "disconnected", error: "Dropbox is unavailable." });
      }
    } catch (error) {
      if (!this.isCurrent() || signal?.aborted || sequence !== this.dropboxRequest) return;
      for (const source of dropboxLocations(this.snapshot.dropbox)) {
        this.markUnavailable(source.id, { state: "disconnected", error: "Couldn’t access Dropbox." });
      }
      this.publish({ ...this.snapshot, dropboxError: error instanceof Error ? error.message : "Couldn’t access Dropbox." });
    }
  }

  async refreshDropbox(source: LibrarySource) {
    if (!this.isCurrent() || !dropboxLocations(this.snapshot.dropbox).some(current => current.id === source.id && current.address === source.address)) return;
    void this.loadCatalogue();
    await this.index(source, { type: "dropbox" });
  }

  private hasSource(id: string) {
    return this.isCurrent() && this.snapshot.preferences.sources.some((source) => source.id === id);
  }

  private setSourceStatus(id: string, status: SourceStatus, items = this.snapshot.items) {
    this.publish({ ...this.snapshot, items, status: { ...this.snapshot.status, [id]: status } });
  }

  private markUnavailable(id: string, status: SourceStatus) {
    this.operations.get(id)?.abort();
    this.access.delete(id);
    this.setSourceStatus(id, status, this.snapshot.items.filter(({ sourceId }) => sourceId !== id));
  }

  private async restoreFolder(source: LibrarySource, signal: AbortSignal) {
    const { id } = source;
    const isRestoring = () => !signal.aborted && this.hasSource(id) && !this.operations.has(id) && !this.access.has(id);
    this.setSourceStatus(id, { state: "checking" });
    try {
      const handle = await folderBookmark(this.key + "/" + id, "load");
      if (!isRestoring()) return;
      if (!handle) {
        this.setSourceStatus(id, { state: "choose" });
        return;
      }
      const permission = await handle.queryPermission?.({ mode: "read" });
      if (!isRestoring()) return;
      this.savedFolders.set(id, handle);
      if (permission && permission !== "granted") {
        this.setSourceStatus(id, { state: handle.requestPermission ? "permission" : "choose" });
        return;
      }
      await this.index(source, { type: "directory", handle });
    } catch {
      if (isRestoring() && this.snapshot.status[id]?.state === "checking") {
        this.setSourceStatus(id, { state: "choose", notice: "Couldn’t restore this browser’s saved folder." });
      }
    }
  }

  async pickFolder(kind: SourceKind, existing?: LibrarySource) {
    const handle = await browser().showDirectoryPicker!({ mode: "read" });
    if (!this.isCurrent() || (existing && !this.hasSource(existing.id))) return;
    if (existing) {
      const saved = this.savedFolders.get(existing.id);
      if (saved) {
        if (!await saved.isSameEntry(handle)) throw new Error("Choose the original folder, or add this folder as a new folder.");
      } else {
        this.confirmUnverifiedFolder(existing, handle.name);
      }
      if (!this.hasSource(existing.id)) return;
    }
    await this.index(this.source(kind, handle.name, existing), { type: "directory", handle }, true);
  }

  async useFiles(kind: "local" | "dropbox", files: FileList, existing?: LibrarySource) {
    if (!this.isCurrent() || (existing && !this.hasSource(existing.id))) return;
    const name = files[0]?.webkitRelativePath.split("/")[0];
    if (!name) throw new Error("Choose a folder containing PDF or image files.");
    if (existing) this.confirmUnverifiedFolder(existing, name);
    const source = this.source(kind, name, existing);
    const contents = new Map<string, File>();
    for (const file of files) {
      const path = file.webkitRelativePath.slice(name.length + 1);
      if (classifyMedia(source.id, path)) contents.set(path, file);
    }
    await this.index(source, { type: "files", files: contents }, true);
  }

  private confirmUnverifiedFolder(existing: LibrarySource, name: string) {
    if (name !== existing.name) throw new Error("Choose the original folder, or add this folder as a new folder.");
    if (!window.confirm(`Reconnect “${existing.name}”? This browser cannot verify that this is the original folder. Only continue if it is the same folder.`)) {
      throw new DOMException("", "AbortError");
    }
  }

  private source(kind: SourceKind, name: string, existing?: LibrarySource): LibrarySource {
    return { id: existing?.id ?? crypto.randomUUID(), kind, name };
  }

  private async index(source: LibrarySource, access: SourceAccess, saveSource = false) {
    if (!this.isCurrent()) return;
    this.operations.get(source.id)?.abort();
    const controller = new AbortController();
    this.operations.set(source.id, controller);
    const setStatus = (status: SourceStatus, items?: LibraryItem[]) => this.setSourceStatus(source.id, status, items);
    let notice = saveSource ? undefined : this.snapshot.status[source.id]?.notice;
    setStatus({ state: "scanning" });
    try {
      const items = await scan(source.id, access, controller.signal);
      controller.signal.throwIfAborted();
      if (!this.isCurrent()) return;
      if (saveSource) {
        if (access.type === "directory" && this.key) {
          try {
            await folderBookmark(this.key + "/" + source.id, "save", access.handle);
          } catch {
            notice = "This browser couldn’t save the folder. Access may end when you close this tab.";
          }
          controller.signal.throwIfAborted();
          if (!this.isCurrent()) return;
        }
        const current = this.snapshot.preferences;
        const sources = current.sources.some(({ id }) => id === source.id)
          ? current.sources.map((entry) => entry.id === source.id ? source : entry)
          : [...current.sources, source];
        this.save({ ...current, sources });
      }
      if (access.type === "directory") this.savedFolders.set(source.id, access.handle);
      const previousAccess = this.access.get(source.id);
      const sameAccess = !saveSource && previousAccess && (previousAccess === access ||
        (previousAccess.type === "directory" && access.type === "directory" && previousAccess.handle === access.handle) ||
        (previousAccess.type === "dropbox" && access.type === "dropbox"));
      if (!sameAccess) this.access.set(source.id, access);
      const inventory = reconcileInventory(this.snapshot.items, source.id, items, Boolean(sameAccess));
      setStatus({ state: "ready", notice, itemCount: items.length, pdfCount: items.filter(item => item.media === "pdf").length }, inventory);
    } catch (error) {
      if (!controller.signal.aborted && this.isCurrent()) {
        const localFailure = access.type === "directory" && error instanceof DOMException;
        const state = localFailure && error.name === "NotAllowedError" ? "permission"
          : localFailure && error.name === "NotFoundError" ? "choose"
          : "disconnected";
        this.markUnavailable(source.id, {
          state,
          error: error instanceof Error ? error.message : "Couldn’t read this folder.",
        });
        throw error;
      }
    } finally {
      if (this.operations.get(source.id) === controller) this.operations.delete(source.id);
    }
  }

  async refresh(source: LibrarySource) {
    if (!this.hasSource(source.id)) return;
    void this.loadCatalogue();
    const access = this.access.get(source.id);
    const handle = this.savedFolders.get(source.id);
    if (handle) {
      // Called directly from the button, while the browser still has user activation.
      const previousOperation = this.operations.get(source.id);
      const permission = await handle.requestPermission?.({ mode: "read" });
      if (!this.hasSource(source.id) || this.savedFolders.get(source.id) !== handle || this.operations.get(source.id) !== previousOperation) return;
      if (permission && permission !== "granted") {
        this.markUnavailable(source.id, permission === "denied"
          ? { state: "choose", notice: "The browser declined access. Choose this folder again." }
          : { state: "permission" });
        return;
      }
      await this.index(source, { type: "directory", handle });
    } else if (access) {
      await this.index(source, access);
    }
  }

  async disconnect(source: LibrarySource) {
    if (!this.hasSource(source.id)) return;
    const { preferences } = this.snapshot;
    const nextPreferences = { ...preferences, sources: preferences.sources.filter(({ id }) => id !== source.id) };
    this.persistPreferences(nextPreferences);
    this.operations.get(source.id)?.abort();
    this.access.delete(source.id);
    this.savedFolders.delete(source.id);
    const status = { ...this.snapshot.status };
    delete status[source.id];
    this.publish({ ...this.snapshot, preferences: nextPreferences, status, items: this.snapshot.items.filter(({ sourceId }) => sourceId !== source.id) });
    if (this.key) {
      try { await folderBookmark(this.key + "/" + source.id, "remove"); } catch { /* No access is restored without a source. */ }
    }
  }

  canReadPdf(item: LibraryItem) {
    return item.media === "pdf" && this.isCurrent() && this.access.has(item.sourceId) &&
      this.availableItems.has(item) && ["ready", "scanning"].includes(this.snapshot.status[item.sourceId]?.state);
  }

  async open(item: LibraryItem, signal: AbortSignal, size?: "thumbnail"): Promise<Blob> {
    const access = this.access.get(item.sourceId);
    if (!this.isCurrent() || !access || !this.availableItems.has(item) || !["ready", "scanning"].includes(this.snapshot.status[item.sourceId]?.state)) throw new Error("Reconnect this folder from Profile → Folders.");
    let data: Blob | undefined;
    if (access.type === "files") {
      data = access.files.get(item.path);
    } else if (access.type === "directory") {
      try {
        const parts = item.path.split("/");
        const filename = parts.pop()!;
        let folder: FileSystemDirectoryHandle = access.handle;
        for (const part of parts) {
          signal.throwIfAborted();
          folder = await folder.getDirectoryHandle(part);
        }
        data = await (await folder.getFileHandle(filename)).getFile();
      } catch (error) {
        if (error instanceof DOMException && error.name === "NotAllowedError" && !signal.aborted &&
            this.access.get(item.sourceId) === access && this.hasSource(item.sourceId)) {
          this.markUnavailable(item.sourceId, { state: "permission" });
          throw new Error("Allow folder access again in Profile → Folders.");
        }
        throw error;
      }
    } else {
      const thumbnail = size === "thumbnail" && item.media === "image";
      const params = new URLSearchParams({ sourceId: item.sourceId, path: item.path });
      if (item.remoteRevision) params.set("rev", item.remoteRevision);
      if (item.remoteId) params.set("fileId", item.remoteId);
      if (thumbnail) params.set("size", "thumbnail");
      data = await requestBody("/api/dropbox/file?" + params, { signal, timeoutMs: thumbnail ? 25_000 : 125_000 }, async response => {
        if (thumbnail && [415, 422].includes(response.status)) return undefined;
        if (response.status === 409) throw new Error("This file or folder has changed. Refresh it in Folders and try again.");
        if (!response.ok) throw new Error("Couldn’t open this file. Check the connection in Folders.");
        return response.blob();
      });
      if (thumbnail && !data) return photoThumbnail(await this.open(item, signal), signal);
    }
    signal.throwIfAborted();
    if (!data) throw new Error("This file isn’t available. Refresh the folder in Folders.");
    if (access.type !== "dropbox" && item.witness !== undefined && data instanceof File && localWitness(data) !== item.witness) {
      throw new Error("This file has changed. Refresh its folder and try again.");
    }
    if (item.media === "pdf" && !(await data.slice(0, 1024).text()).includes("%PDF-")) {
      throw new Error("Couldn’t open file as a PDF.");
    }
    signal.throwIfAborted();
    if (!this.isCurrent() || this.access.get(item.sourceId) !== access || !this.availableItems.has(item) || !["ready", "scanning"].includes(this.snapshot.status[item.sourceId]?.state)) {
      throw new Error("This folder is no longer available.");
    }
    const thumbnail = size === "thumbnail" && item.media === "image";
    if (thumbnail && access.type === "dropbox" && data.type === "image/webp") return data;
    const original = data.slice(0, data.size, item.mime);
    return thumbnail ? photoThumbnail(original, signal) : original;
  }

  updateWorkActivity(workId: string, update: PersonalWorkActivity) {
    if (!this.isCurrent()) return;
    const { preferences } = this.snapshot;
    this.save({ ...preferences, workActivity: {
      ...preferences.workActivity, [workId]: { ...preferences.workActivity[workId], ...update },
    } });
  }

  recordReading(workId: string, associationId: string, item: LibraryItem, page: number, isBookmark = false) {
    if (!this.isCurrent() || !this.availableItems.has(item)) return false;
    const work = this.worksById.get(workId);
    const file = work?.files.find((entry) => entry.associationId === associationId);
    if (!file || file.sourceId !== item.sourceId || file.path !== item.path || !containsPdfPage(file, page)) return false;
    const progressEnd = isBookmark ? boundedReadingEnd(file.pageRange) : undefined;
    if (isBookmark && progressEnd === undefined) return false;

    const { preferences } = this.snapshot;
    const key = associationReadingKey(workId, file);
    const now = new Date();
    const day = utcDay(now);
    const previous = preferences.reading[key];
    const savedAt = savedReadingTime(previous);
    const savedPage = previous && savedAt ? previous.page : undefined;
    const entry = { page: isBookmark ? page : savedPage ?? page, openedAt: now.toISOString(),
      progressSavedAt: isBookmark ? now.toISOString() : savedAt ?? null,
      progressEnd: progressEnd ?? previous?.progressEnd,
      activityRecorded: true, quotes: previous?.quotes ?? [] };
    const reading = { ...preferences.reading, [key]: entry };

    const openedToday = previous?.activityRecorded !== false && previous?.openedAt.startsWith(day);
    const activity = openedToday ? preferences.activity :
      { ...preferences.activity, [day]: (preferences.activity[day] ?? 0) + 1 };
    const cutoff = new Date(now);
    cutoff.setUTCDate(cutoff.getUTCDate() - 112);
    const oldestDay = utcDay(cutoff);
    const activityDetails = Object.fromEntries(Object.entries(preferences.activityDetails).filter(([date]) => date >= oldestDay));
    const previousDetails = storedReadingEntries(activityDetails[day]?.[key]);
    const history: DailyReading[] = Object.hasOwn(activityDetails[day] ?? {}, key) ? [...previousDetails] :
      openedToday && previous ? [{ title: item.title, page: previous.page, openedAt: previous.openedAt,
        ...(previous.progressSavedAt === previous.openedAt && previous.progressEnd !== undefined ? { kind: "bookmark" as const, rangeStart: file.pageRange.start, rangeEnd: previous.progressEnd } : { kind: "opened" as const }) }] : [];
    const last = history.at(-1);
    const publicationTitle = file.title?.trim() || null;
    // Opening is a daily visit, not a bookmark at the starting page. Metadata
    // edits/reloads must not manufacture additional history events.
    if (isBookmark ? last?.kind !== "bookmark" || last.page !== page || last.rangeEnd !== progressEnd : !openedToday) {
      history.push({ kind: isBookmark ? "bookmark" : "opened", title: item.title, publicationTitle, page: isBookmark ? page : 0,
        openedAt: entry.openedAt, edition: file.editionLabel ?? null, volume: file.volumeIndex ?? null, part: file.partIndex ?? null,
        rangeStart: file.pageRange.start, rangeEnd: isBookmark ? progressEnd : undefined });
    }
    activityDetails[day] = { ...activityDetails[day], [key]: history };
    const workActivity = isBookmark ? {
      ...preferences.workActivity,
      [workId]: { ...preferences.workActivity[workId], read: Boolean(preferences.workActivity[workId]?.read || (!work?.catalogueWorkId && work?.files.length === 1 && page === progressEnd)), shelved: false },
    } : preferences.workActivity;
    this.save({ ...preferences, activity, activityDetails, reading, workActivity });
    return true;
  }

  removeReadingBookmark(workId: string, associationId: string, page: number) {
    if (!this.isCurrent()) return false;
    const file = this.worksById.get(workId)?.files.find(entry => entry.associationId === associationId);
    if (!file || !containsPdfPage(file, page)) return false;
    const { preferences } = this.snapshot;
    const key = associationReadingKey(workId, file);
    const saved = preferences.reading[key];
    const activityDetails = { ...preferences.activityDetails };
    const activity = { ...preferences.activity };
    const reading = { ...preferences.reading };
    const isTarget = (entry: DailyReading) => {
      const witnessed = saved?.progressSavedAt === entry.openedAt && saved.page === entry.page;
      const start = entry.rangeStart ?? 1;
      const end = entry.rangeEnd;
      return entry.page === page && (entry.kind === "bookmark" || (entry.kind === undefined && witnessed)) &&
        Number.isSafeInteger(start) && start > 0 && end !== undefined && Number.isSafeInteger(end) && page >= start && page <= end;
    };
    for (const [day, records] of Object.entries(activityDetails)) {
      const history = storedReadingEntries(records[key]);
      const remaining = history.filter(entry => !isTarget(entry));
      if (remaining.length === history.length) continue;
      activityDetails[day] = { ...records, [key]: remaining };
      if (!remaining.length) activity[day] = Math.max(0, (activity[day] ?? 0) - 1);
    }
    if (saved && saved.page === page && saved.progressSavedAt === saved.openedAt && saved.progressEnd !== undefined) {
      const day = saved.openedAt.slice(0, 10);
      if (!Object.hasOwn(activityDetails[day] ?? {}, key) && saved.activityRecorded !== false) {
        activityDetails[day] = { ...activityDetails[day], [key]: [] };
        activity[day] = Math.max(0, (activity[day] ?? 0) - 1);
      }
    }
    // Preserve resume progress and quotes. Empty histories are intentional tombstones.
    if (saved && Object.hasOwn(activityDetails[saved.openedAt.slice(0, 10)] ?? {}, key) &&
        !storedReadingEntries(activityDetails[saved.openedAt.slice(0, 10)]?.[key]).length) {
      reading[key] = { ...saved, activityRecorded: false };
    }
    this.save({ ...preferences, activityDetails, activity, reading });
    return true;
  }

  readingActivities(day: string): { entries: ProfileActivity[]; unlisted: number } {
    const { preferences } = this.snapshot;
    const details = new Map(Object.entries(preferences.activityDetails[day] ?? {}));
    for (const [key, entry] of Object.entries(preferences.reading)) {
      if (!details.has(key) && entry.activityRecorded !== false && entry.openedAt.startsWith(day)) {
        const saved = entry.progressSavedAt === entry.openedAt && entry.progressEnd !== undefined;
        const separator = key.indexOf("/");
        const file = key.startsWith("@") ? this.worksById.get(key.slice(1, separator))?.files.find(file => file.associationId === key.slice(separator + 1)) : undefined;
        details.set(key, { kind: saved ? "bookmark" : "opened", page: saved ? entry.page : 0, openedAt: entry.openedAt, title: "", rangeStart: file?.pageRange.start, rangeEnd: saved ? entry.progressEnd : undefined });
      }
    }
    const entries = [...details].flatMap(([key, record]) => {
      const separator = key.indexOf("/");
      const work = key.startsWith("@") ? this.worksById.get(key.slice(1, separator)) : undefined;
      const file = work?.files.find((entry) => entry.associationId === key.slice(separator + 1));
      return storedReadingEntries(record).map((entry, index): ProfileActivity => {
        const start = entry.rangeStart ?? 1;
        const end = entry.rangeEnd;
        const validRange = end !== undefined && Number.isSafeInteger(end) && Number.isSafeInteger(start) && start > 0 && Number.isSafeInteger(entry.page) && entry.page >= start && entry.page <= end;
        // Old history did not record intent. A matching explicit save timestamp
        // is evidence; an opening at page one is not. Keep ambiguous visits as
        // reading sessions rather than inventing bookmarks or deleting history.
        const saved = preferences.reading[key];
        const witnessed = saved?.progressSavedAt === entry.openedAt && saved.page === entry.page;
        const bookmark = validRange && (entry.kind === "bookmark" || (entry.kind === undefined && witnessed));
        return {
          id: "local:" + key + ":" + index,
          localKey: key, localIndex: index,
          publicationKey: "local:" + key,
          workKey: work ? work.catalogueWorkId ? "work:" + work.catalogueWorkId : "personal:" + work.id : "local:" + key,
          title: work?.title || entry.title || (!key.startsWith("@") && key.split("/").at(-1)) || "Reading session",
          publicationTitle: (entry.publicationTitle === undefined ? file?.title?.trim() : entry.publicationTitle) || undefined,
          cover: file?.coverUrl || work?.coverUrl,
          href: work && file ? personalBookLink(work.id, file) : undefined,
          page: bookmark ? entry.page - start + 1 : undefined,
          total: bookmark ? end! - start + 1 : undefined,
          kind: bookmark ? "bookmark" : entry.kind === "opened" ? "opened" : "session",
          edition: entry.edition === undefined ? file?.editionLabel : entry.edition,
          volume: entry.volume === undefined ? file?.volumeIndex : entry.volume,
          part: entry.part === undefined ? file?.partIndex : entry.part,
          timestamp: entry.openedAt,
        };
      });
    });
    return { entries, unlisted: Math.max(0, (preferences.activity[day] ?? 0) - details.size) };
  }

  deleteReadingActivity(day: string, activity: ProfileActivity) {
    if (!this.isCurrent() || activity.localKey === undefined || activity.localIndex === undefined) return false;
    const { preferences } = this.snapshot;
    const key = activity.localKey;
    const records = { ...preferences.activityDetails[day] };
    const reading = { ...preferences.reading };
    const entry = reading[key];
    const history = storedReadingEntries(records[key]);
    if (Object.hasOwn(records, key)) {
      if (history[activity.localIndex]?.openedAt !== activity.timestamp) return false;
      records[key] = history.filter((_, index) => index !== activity.localIndex);
    } else {
      if (activity.localIndex !== 0 || entry?.openedAt !== activity.timestamp || entry.activityRecorded === false) return false;
      records[key] = [];
    }
    // Keep the latest reading position intact, but do not reconstruct deleted history.
    const emptied = storedReadingEntries(records[key]).length === 0;
    if (emptied) {
      delete records[key];
      if (entry?.openedAt.startsWith(day)) reading[key] = { ...entry, activityRecorded: false };
    }
    this.save({ ...preferences, reading, activityDetails: { ...preferences.activityDetails, [day]: records },
      activity: emptied ? { ...preferences.activity, [day]: Math.max(0, (preferences.activity[day] ?? 0) - 1) } : preferences.activity });
    return true;
  }

  localQuotes(workId: string) {
    const work = this.worksById.get(workId);
    const { reading } = this.snapshot.preferences;
    return work?.files.flatMap((file) => (reading[associationReadingKey(workId, file)]?.quotes ?? [])
      .filter(({ page }) => containsPdfPage(file, page))
      .map((quote) => ({ ...quote, sourceAssociationId: file.associationId }))) ?? [];
  }

  private hasLocalQuotes(workId: string) {
    const { reading } = this.snapshot.preferences;
    return Object.entries(reading).some(([key, entry]) => key.startsWith(libraryAssociationPrefix(workId)) && entry.quotes?.length) ||
      this.worksById.get(workId)?.files.some(({ sourceId, path }) => reading[itemKey(sourceId, path)]?.quotes?.length);
  }

  removeImportedQuotes(workId: string, imported: { id: string; sourceAssociationId: string }[]) {
    if (!this.isCurrent()) return;
    const preferences = this.snapshot.preferences;
    const reading = { ...preferences.reading };
    for (const { sourceAssociationId, id } of imported) {
      const key = libraryAssociationKey(workId, sourceAssociationId);
      const record = reading[key];
      if (record) reading[key] = { ...record, quotes: record.quotes.filter((quote) => quote.id !== id) };
    }
    this.save({ ...preferences, reading });
  }

  clearAccess() {
    this.active = false;
    this.catalogueRequest++;
    this.catalogueFlight?.controller.abort();
    this.catalogueFlight = undefined;
    this.dropboxRequest++;
    this.catalogueLoaded = false;
    this.catalogueLoading = false;
    this.discoveryCursor = 0;
    this.snapshot = { ...this.snapshot, items: [], status: {}, catalogueReady: false, discoveryError: undefined };
    this.availableItems = new WeakSet();
    this.discovery?.abort();
    this.discovery = undefined;
    for (const controller of this.operations.values()) controller.abort();
    this.operations.clear();
    this.access.clear();
    this.savedFolders.clear();
  }
}

export function personalBookLink(workId: string, file: CatalogueFile) {
  const url = "/work/" + encodeURIComponent(personalReaderId(workId));
  return url + "?" + new URLSearchParams({ association: file.associationId, location: file.sourceId, file: file.path });
}

export function personalBookFile(work: CatalogueWork, items: LibraryItem[], params: URLSearchParams,
  reading: Record<string, PersonalReading>, quoteAssociationId?: string | null) {
  const available = new Map(items.filter(({ media }) => media === "pdf")
    .map((item) => [itemKey(item.sourceId, item.path), item]));
  const accessible = work.files.filter((entry) => available.has(itemKey(entry.sourceId, entry.path)));
  const association = quoteAssociationId ?? params.get("association");
  const legacyMatches = work.files.filter((entry) => entry.sourceId === params.get("location") && entry.path === params.get("file"));
  let latest: { file: CatalogueFile; savedAt: string } | undefined;
  for (const file of accessible) {
    const entry = reading[associationReadingKey(work.id, file)];
    const savedAt = savedReadingTime(entry);
    if (entry && savedAt && containsPdfPage(file, entry.page) && (!latest || savedAt > latest.savedAt)) latest = { file, savedAt };
  }
  const resolved = resolveAssociation(work.files, association, entry => entry.associationId);
  const legacy = resolveAssociation(legacyMatches, undefined, entry => entry.associationId);
  const file = association !== null ? (resolved.kind === "resolved" ? resolved.association : undefined)
    : (legacy.kind === "resolved" ? legacy.association : undefined) ?? latest?.file ?? accessible[0] ?? work.files[0];
  const key = file ? associationReadingKey(work.id, file) : "";
  const item = file && available.get(itemKey(file.sourceId, file.path));
  return { file, key, item, missingAssociation: association !== null && !file };
}
