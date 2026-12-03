import { request } from "../utils/APIClient";
import type { ProfileActivity } from "./profile";
import { findCatalogueWork, needsCatalogueReview, personalAPI, personalWorkPrefix, type CatalogueWork } from "./personalCatalogue";

type SourceKind = "local" | "dropbox";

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
}

export interface PersonalReading {
  page: number;
  openedAt: string;
  activityRecorded?: boolean;
  quotes: { id: string; text: string; page: number }[];
}

interface DailyReading {
  title: string;
  page: number;
  openedAt: string;
}

interface Preferences {
  setupComplete: boolean;
  sources: LibrarySource[];
  reading: Record<string, PersonalReading>;
  activity: Record<string, number>;
  activityDetails: Record<string, Record<string, DailyReading | DailyReading[]>>;
}

interface SourceStatus {
  state: "checking" | "scanning" | "ready" | "permission" | "choose" | "disconnected";
  notice?: string;
  error?: string;
}

interface DropboxLocation {
  configured: boolean;
  connected: boolean;
  source: LibrarySource | null;
}

interface Snapshot {
  catalogue: CatalogueWork[];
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

export function libraryLocations(snapshot: Snapshot): LibrarySource[] {
  return [
    ...snapshot.preferences.sources,
    ...(snapshot.dropbox?.source ? [snapshot.dropbox.source] : []),
  ];
}

export function catalogueReviewQueues(snapshot: Snapshot) {
  const active = new Set(libraryLocations(snapshot).map(({ id }) => id));
  const pending: CatalogueWork[] = [];
  const unavailable: CatalogueWork[] = [];
  for (const work of snapshot.catalogue) {
    if (!needsCatalogueReview(work)) continue;
    if (work.files.some(({ sourceId }) => active.has(sourceId))) pending.push(work);
    else if (snapshot.dropbox || snapshot.dropboxError || !work.files.some(({ sourceId }) => sourceId.startsWith("dbx-"))) {
      unavailable.push(work);
    }
  }
  return { pending, unavailable };
}

export const itemKey = (sourceId: string, path: string) => sourceId + "/" + path;
export const utcDay = (time: Date) => time.toISOString().slice(0, 10);

function storedReadingEntries(record?: DailyReading | DailyReading[]) {
  return Array.isArray(record) ? record : record ? [record] : [];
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

function readPreferences(key: string | undefined): Preferences {
  const defaults: Preferences = { setupComplete: false, sources: [], reading: {}, activity: {}, activityDetails: {} };
  try {
    const saved = key && localStorage.getItem(key);
    if (!saved) return defaults;
    const preferences: Preferences = { ...defaults, ...JSON.parse(saved) as Partial<Preferences> };
    return {
      ...preferences,
      sources: preferences.sources.filter(({ kind }) => kind === "local" || kind === "dropbox"),
    };
  } catch {
    return defaults;
  }
}

function removeDraftActivity(preferences: Preferences, catalogue: CatalogueWork[]): Preferences {
  const draftKeys = new Set(catalogue.filter(needsCatalogueReview)
    .flatMap(({ files }) => files.map(({ sourceId, path }) => itemKey(sourceId, path))));
  if (!draftKeys.size) return preferences;

  const removedByDay = new Map<string, Set<string>>();
  function removeSession(day: string, key: string) {
    const removed = removedByDay.get(day) ?? new Set<string>();
    removed.add(key);
    removedByDay.set(day, removed);
  }

  const activityDetails = { ...preferences.activityDetails };
  for (const [day, records] of Object.entries(activityDetails)) {
    const filtered = Object.entries(records).filter(([key]) => {
      if (!draftKeys.has(key)) return true;
      removeSession(day, key);
      return false;
    });
    if (filtered.length !== Object.keys(records).length) activityDetails[day] = Object.fromEntries(filtered);
  }

  const reading = { ...preferences.reading };
  for (const key of draftKeys) {
    const record = reading[key];
    if (!record || record.activityRecorded === false) continue;
    removeSession(record.openedAt.slice(0, 10), key);
    reading[key] = { ...record, activityRecorded: false };
  }

  if (!removedByDay.size) return preferences;
  const activity = { ...preferences.activity };
  for (const [day, sessions] of removedByDay) {
    activity[day] = Math.max(0, (activity[day] ?? 0) - sessions.size);
  }
  return { ...preferences, activity, activityDetails, reading };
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

async function scan(id: string, access: SourceAccess, signal: AbortSignal) {
  const items: LibraryItem[] = [];
  function collect(path: string) {
    const item = classifyMedia(id, path);
    if (item) items.push(item);
  }

  if (access.type === "files") {
    for (const path of access.files.keys()) collect(path);
  } else if (access.type === "directory") {
    async function walk(handle: DirectoryHandle, prefix: string) {
      for await (const entry of handle.values()) {
        signal.throwIfAborted();
        if (!validPart(entry.name) || entry.name.startsWith(".")) continue;
        const path = prefix + entry.name;
        if (entry.kind === "directory") await walk(entry as DirectoryHandle, path + "/");
        else collect(path);
      }
    }
    await walk(access.handle, "");
  } else if (access.type === "dropbox") {
    let cursor: string | null = null;
    do {
      const params = new URLSearchParams({ sourceId: id });
      if (cursor) params.set("cursor", cursor);
      const page: { paths: string[]; cursor: string | null } = await personalAPI("/api/dropbox/items?" + params, {
        signal, timeoutMs: 35_000,
      });
      page.paths.forEach(collect);
      cursor = page.cursor;
    } while (cursor);
  }
  return items.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }) || a.path.localeCompare(b.path));
}

export class PersonalLibrary {
  private key: string | undefined;
  private active = false;
  private catalogueRequest = 0;
  private catalogueLoaded = false;
  private discovery?: AbortController;
  private dropboxRequest = 0;
  private listeners = new Set<() => void>();
  private access = new Map<string, SourceAccess>();
  private savedFolders = new Map<string, DirectoryHandle>();
  private operations = new Map<string, AbortController>();
  private snapshot: Snapshot;

  constructor(accountId?: string) {
    this.key = accountId ? "plato.personal-library." + accountId : undefined;
    this.snapshot = { preferences: readPreferences(this.key), items: [], status: {}, catalogue: [] };
  }

  getSnapshot = () => this.snapshot;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private publish(snapshot: Snapshot) {
    const changed = this.snapshot.items !== snapshot.items || this.snapshot.catalogue !== snapshot.catalogue;
    this.snapshot = snapshot;
    this.listeners.forEach((listener) => listener());
    if (changed) this.startDiscovery();
  }

  updateCatalogue(works: CatalogueWork[]) {
    const current = new Map(this.snapshot.catalogue.map((work) => [work.id, work]));
    for (const work of works) {
      if ((current.get(work.id)?.revision ?? 0) <= work.revision) current.set(work.id, work);
    }
    const catalogue = [...current.values()];
    const preferences = removeDraftActivity(this.snapshot.preferences, catalogue);
    if (preferences !== this.snapshot.preferences) {
      try { this.persistPreferences(preferences); }
      catch { /* The filtered activity is still available during this session. */ }
    }
    this.publish({ ...this.snapshot, catalogue, preferences });
  }

  async removeDrafts(ids: string[]) {
    const skipped = new Set<string>();
    for (let start = 0; start < ids.length; start += 100) {
      const batch = ids.slice(start, start + 100);
      const { removed } = await personalAPI<{ removed: string[] }>("/api/personal-catalogue/drafts", {
        method: "DELETE", body: JSON.stringify({ ids: batch }),
      });
      const deleted = new Set(removed);
      for (const id of batch) if (!deleted.has(id)) skipped.add(id);
      this.publish({ ...this.snapshot, catalogue: this.snapshot.catalogue.filter((work) => !deleted.has(work.id)) });
    }
    if (!skipped.size) return;
    // Another device may have already removed or confirmed a requested draft.
    const { works } = await personalAPI<{ works: CatalogueWork[] }>("/api/personal-catalogue");
    const available = new Set(works.map(({ id }) => id));
    this.publish({ ...this.snapshot, catalogue: this.snapshot.catalogue.filter(({ id }) => !skipped.has(id) || available.has(id)) });
    this.updateCatalogue(works.filter(({ id }) => skipped.has(id)));
  }

  retryDiscovery() {
    this.publish({ ...this.snapshot, discoveryError: undefined });
    if (!this.catalogueLoaded) void this.loadCatalogue();
    else this.startDiscovery();
  }

  private discoveryBatch() {
    const known = new Set(this.snapshot.catalogue.flatMap((work) => work.files.map((file) => itemKey(file.sourceId, file.path))));
    return this.snapshot.items.filter((item) => item.media === "pdf" && !known.has(itemKey(item.sourceId, item.path))).slice(0, 24);
  }

  private startDiscovery() {
    if (!this.active || !this.catalogueLoaded || this.discovery || this.snapshot.discoveryError) return;
    const batch = this.discoveryBatch();
    if (!batch.length) return;
    const controller = new AbortController();
    this.discovery = controller;
    void this.discover(batch, controller);
  }

  private async discover(batch: LibraryItem[], controller: AbortController) {
    const { signal } = controller;
    try {
      const files = batch.map(({ sourceId, path, title }) => ({ sourceId, path, title }));
      const { works } = await personalAPI<{ works: CatalogueWork[] }>("/api/personal-catalogue/discover", {
        method: "POST", body: JSON.stringify({ files }), signal,
      });
      signal.throwIfAborted();
      this.updateCatalogue(works);
    } catch (cause) {
      if (!signal.aborted) this.publish({ ...this.snapshot,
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

  restore(signal: AbortSignal) {
    this.active = true;
    if (!this.key) return;
    void this.loadCatalogue(signal);
    void this.loadDropbox(signal);
    for (const source of this.snapshot.preferences.sources) {
      void this.restoreFolder(source, signal);
    }
  }

  async loadCatalogue(signal?: AbortSignal) {
    const sequence = ++this.catalogueRequest;
    try {
      const { works } = await personalAPI<{ works: CatalogueWork[] }>("/api/personal-catalogue", { signal });
      if (!this.active || signal?.aborted || sequence !== this.catalogueRequest) return;
      this.catalogueLoaded = true;
      this.updateCatalogue(works);
      this.publish({ ...this.snapshot, catalogueReady: true, catalogueError: undefined });
    } catch (error) {
      if (!this.active || signal?.aborted || sequence !== this.catalogueRequest) return;
      this.publish({ ...this.snapshot, catalogueError: error instanceof Error ? error.message : "Couldn’t load the catalogue." });
    }
  }

  async loadDropbox(signal?: AbortSignal) {
    const sequence = ++this.dropboxRequest;
    try {
      const dropbox = await personalAPI<DropboxLocation>("/api/dropbox", { signal });
      if (!this.active || signal?.aborted || sequence !== this.dropboxRequest) return;
      const previous = this.snapshot.dropbox?.source;
      if (previous && previous.id !== dropbox.source?.id) {
        this.operations.get(previous.id)?.abort();
        this.access.delete(previous.id);
        const status = { ...this.snapshot.status };
        delete status[previous.id];
        this.publish({ ...this.snapshot, dropbox, status, items: this.snapshot.items.filter((item) => item.sourceId !== previous.id) });
      }
      this.publish({ ...this.snapshot, dropbox, dropboxError: undefined });
      if (dropbox.configured && dropbox.source) await this.index(dropbox.source, { type: "dropbox" });
    } catch (error) {
      if (!this.active || signal?.aborted || sequence !== this.dropboxRequest) return;
      this.publish({ ...this.snapshot, dropboxError: error instanceof Error ? error.message : "Couldn’t access Dropbox." });
    }
  }

  private hasSource(id: string) {
    return this.active && this.snapshot.preferences.sources.some((source) => source.id === id);
  }

  private setSourceStatus(id: string, status: SourceStatus, items = this.snapshot.items) {
    this.publish({ ...this.snapshot, items, status: { ...this.snapshot.status, [id]: status } });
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
    if (!this.active || (existing && !this.hasSource(existing.id))) return;
    await this.index(this.source(kind, handle.name, existing), { type: "directory", handle }, true);
  }

  async useFiles(kind: "local" | "dropbox", files: FileList, existing?: LibrarySource) {
    const name = files[0]?.webkitRelativePath.split("/")[0];
    if (!name) throw new Error("Choose a folder containing PDF or image files.");
    const source = this.source(kind, name, existing);
    const contents = new Map<string, File>();
    for (const file of files) {
      const path = file.webkitRelativePath.slice(name.length + 1);
      if (classifyMedia(source.id, path)) contents.set(path, file);
    }
    await this.index(source, { type: "files", files: contents }, true);
  }

  private source(kind: SourceKind, name: string, existing?: LibrarySource): LibrarySource {
    return { id: existing?.id ?? crypto.randomUUID(), kind, name };
  }

  private async index(source: LibrarySource, access: SourceAccess, saveSource = false) {
    if (!this.active) return;
    this.operations.get(source.id)?.abort();
    const controller = new AbortController();
    this.operations.set(source.id, controller);
    const setStatus = (status: SourceStatus, items?: LibraryItem[]) => this.setSourceStatus(source.id, status, items);
    let notice = saveSource ? undefined : this.snapshot.status[source.id]?.notice;
    setStatus({ state: "scanning" });
    try {
      const items = await scan(source.id, access, controller.signal);
      controller.signal.throwIfAborted();
      if (saveSource) {
        if (access.type === "directory" && this.key) {
          try {
            await folderBookmark(this.key + "/" + source.id, "save", access.handle);
          } catch {
            notice = "This browser couldn’t save the folder. Access may end when you close this tab.";
          }
          controller.signal.throwIfAborted();
        }
        const current = this.snapshot.preferences;
        const sources = current.sources.some(({ id }) => id === source.id)
          ? current.sources.map((entry) => entry.id === source.id ? source : entry)
          : [...current.sources, source];
        this.save({ ...current, sources });
      }
      if (access.type === "directory") this.savedFolders.set(source.id, access.handle);
      this.access.set(source.id, access);
      const remaining = this.snapshot.items.filter((item) => item.sourceId !== source.id);
      setStatus({ state: "ready", notice }, [...remaining, ...items]);
    } catch (error) {
      if (!controller.signal.aborted) {
        const localFailure = access.type === "directory" && error instanceof DOMException;
        const state = localFailure && error.name === "NotAllowedError" ? "permission"
          : localFailure && error.name === "NotFoundError" ? "choose"
          : this.access.has(source.id) ? "ready" : "disconnected";
        setStatus({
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
    const access = this.access.get(source.id);
    const handle = this.savedFolders.get(source.id);
    if (handle) {
      // Called directly from the button, while the browser still has user activation.
      const permission = await handle.requestPermission?.({ mode: "read" });
      if (!this.hasSource(source.id)) return;
      if (permission && permission !== "granted") {
        this.setSourceStatus(source.id, permission === "denied"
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
    const { preferences } = this.snapshot;
    this.save({ ...preferences, sources: preferences.sources.filter(({ id }) => id !== source.id) });
    this.operations.get(source.id)?.abort();
    this.access.delete(source.id);
    this.savedFolders.delete(source.id);
    const status = { ...this.snapshot.status };
    delete status[source.id];
    this.publish({ ...this.snapshot, status, items: this.snapshot.items.filter(({ sourceId }) => sourceId !== source.id) });
    if (this.key) {
      try { await folderBookmark(this.key + "/" + source.id, "remove"); } catch { /* No access is restored without a source. */ }
    }
  }

  async open(item: LibraryItem, signal: AbortSignal) {
    const access = this.access.get(item.sourceId);
    if (!access) throw new Error("Reconnect this folder from Profile → Locations.");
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
          this.setSourceStatus(item.sourceId, { state: "permission" });
          throw new Error("Allow folder access again in Profile → Locations.");
        }
        throw error;
      }
    } else {
      const params = new URLSearchParams({ sourceId: item.sourceId, path: item.path });
      const response = await request("/api/dropbox/file?" + params, { signal, timeoutMs: 125_000 });
      if (!response.ok) throw new Error("Couldn’t open this file. Check the connection in Locations.");
      data = await response.blob();
    }
    signal.throwIfAborted();
    if (!data) throw new Error("This file isn’t available. Refresh the folder in Locations.");
    if (item.media === "pdf" && !(await data.slice(0, 1024).text()).includes("%PDF-")) {
      throw new Error("The selected file could not be opened as a PDF.");
    }
    return data.slice(0, data.size, item.mime);
  }

  recordReading(item: LibraryItem, page: number, quote?: string) {
    const { preferences } = this.snapshot;
    const key = itemKey(item.sourceId, item.path);
    const now = new Date();
    const day = utcDay(now);
    const previous = preferences.reading[key];
    const work = findCatalogueWork(this.snapshot.catalogue, item);
    const activityRecorded = Boolean(work && !needsCatalogueReview(work));
    const entry = { page, openedAt: now.toISOString(), activityRecorded, quotes: previous?.quotes ?? [] };
    if (quote) entry.quotes = [{ id: crypto.randomUUID(), text: quote, page }, ...entry.quotes];
    const reading = { ...preferences.reading, [key]: entry };
    if (!activityRecorded) {
      this.save({ ...preferences, reading });
      return;
    }

    const openedToday = previous?.activityRecorded !== false && previous?.openedAt.startsWith(day);
    const activity = openedToday ? preferences.activity :
      { ...preferences.activity, [day]: (preferences.activity[day] ?? 0) + 1 };
    const cutoff = new Date(now);
    cutoff.setUTCDate(cutoff.getUTCDate() - 112);
    const oldestDay = utcDay(cutoff);
    const activityDetails = Object.fromEntries(Object.entries(preferences.activityDetails).filter(([date]) => date >= oldestDay));
    const previousDetails = storedReadingEntries(activityDetails[day]?.[key]);
    const history = previousDetails.length ? [...previousDetails] :
      openedToday && previous ? [{ title: item.title, page: previous.page, openedAt: previous.openedAt }] : [];
    if (history.at(-1)?.page !== page) history.push({ title: item.title, page, openedAt: entry.openedAt });
    activityDetails[day] = { ...activityDetails[day], [key]: history };
    this.save({ ...preferences, activity, activityDetails, reading });
  }

  readingActivities(day: string): { entries: ProfileActivity[]; unlisted: number } {
    const { preferences, catalogue } = this.snapshot;
    const details = new Map(Object.entries(preferences.activityDetails[day] ?? {}));
    for (const [key, entry] of Object.entries(preferences.reading)) {
      if (!details.has(key) && entry.activityRecorded !== false && entry.openedAt.startsWith(day)) {
        details.set(key, { page: entry.page, openedAt: entry.openedAt, title: "" });
      }
    }
    const entries = [...details].flatMap(([key, record]) => {
      const separator = key.indexOf("/");
      const file = { sourceId: key.slice(0, separator), path: key.slice(separator + 1) };
      const work = findCatalogueWork(catalogue, file);
      return storedReadingEntries(record).map((entry, index): ProfileActivity => ({
        id: "local:" + key + ":" + index,
        workKey: work ? "personal:" + work.id : "local:" + key,
        title: work?.title || entry.title || file.path.split("/").at(-1) || "Reading session",
        cover: work?.coverUrl,
        href: work ? personalBookLink(work.id, file) : undefined,
        page: entry.page,
        timestamp: entry.openedAt,
      }));
    });
    return { entries, unlisted: Math.max(0, (preferences.activity[day] ?? 0) - details.size) };
  }

  localQuotes(workId: string) {
    const work = this.snapshot.catalogue.find(({ id }) => id === workId);
    const { reading } = this.snapshot.preferences;
    return work?.files.flatMap(({ sourceId, path }) => reading[itemKey(sourceId, path)]?.quotes ?? []) ?? [];
  }

  removeImportedQuotes(workId: string, ids: string[]) {
    const work = this.snapshot.catalogue.find(({ id }) => id === workId);
    if (!work) return;
    const removed = new Set(ids);
    const preferences = this.snapshot.preferences;
    const reading = { ...preferences.reading };
    for (const { sourceId, path } of work.files) {
      const key = itemKey(sourceId, path);
      const record = reading[key];
      if (record) reading[key] = { ...record, quotes: record.quotes.filter(({ id }) => !removed.has(id)) };
    }
    this.save({ ...preferences, reading });
  }

  clearAccess() {
    this.active = false;
    this.discovery?.abort();
    this.discovery = undefined;
    for (const controller of this.operations.values()) controller.abort();
    this.operations.clear();
    this.access.clear();
    this.savedFolders.clear();
  }
}

export function personalBookLink(workId: string, item?: Pick<LibraryItem, "sourceId" | "path">) {
  const url = "/work/" + encodeURIComponent(personalWorkPrefix + workId);
  return item ? url + "?" + new URLSearchParams({ location: item.sourceId, file: item.path }) : url;
}

export function personalBookFile(work: CatalogueWork, items: LibraryItem[], params: URLSearchParams) {
  const available = new Map(items.filter(({ media }) => media === "pdf")
    .map((item) => [itemKey(item.sourceId, item.path), item]));
  const file = work.files.find((entry) => entry.sourceId === params.get("location") && entry.path === params.get("file"))
    ?? work.files.find((entry) => available.has(itemKey(entry.sourceId, entry.path))) ?? work.files[0];
  const key = file ? itemKey(file.sourceId, file.path) : "";
  return { file, key, item: available.get(key) };
}
