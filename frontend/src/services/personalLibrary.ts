import { request } from "../utils/APIClient";
import { personalAPI, personalWorkPrefix, type CatalogueWork } from "./personalCatalogue";

export type SourceKind = "local" | "dropbox" | "vps";

export interface LibrarySource {
  id: string;
  kind: SourceKind | "dropbox-cloud" | "sftp";
  name: string;
  address?: string;
  serverId?: string;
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
  quotes: { id: string; text: string; page: number }[];
}

interface Preferences {
  setupComplete: boolean;
  sources: LibrarySource[];
  reading: Record<string, PersonalReading>;
  activity: Record<string, number>;
}

interface SourceStatus {
  state: "scanning" | "ready" | "disconnected";
  error?: string;
}

interface DropboxLocation {
  configured: boolean;
  connected: boolean;
  source: LibrarySource | null;
}

interface SftpLocations {
  servers: { id: string; label: string }[];
  sources: LibrarySource[];
}

interface Snapshot {
  sftp?: SftpLocations;
  sftpError?: string;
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
};

type SourceAccess =
  | { type: "directory"; handle: DirectoryHandle }
  | { type: "files"; files: Map<string, File> }
  | { type: "dav"; root: URL; authorization?: string }
  | { type: "dropbox" }
  | { type: "sftp" };

const browser = () => window as Window & {
  showDirectoryPicker?(options: { mode: "read" }): Promise<DirectoryHandle>;
};

export const canKeepFolder = () => typeof browser().showDirectoryPicker === "function";

export const sourceLabels = {
  local: "My Computer", dropbox: "Dropbox folder on this device", vps: "WebDAV folder",
};

export function libraryLocations(snapshot: Snapshot): LibrarySource[] {
  return [
    ...snapshot.preferences.sources,
    ...(snapshot.dropbox?.source ? [snapshot.dropbox.source] : []),
    ...(snapshot.sftp?.sources ?? []),
  ];
}

export const itemKey = (sourceId: string, path: string) => sourceId + "/" + path;
export const utcDay = (time: Date) => time.toISOString().slice(0, 10);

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
  const defaults = { setupComplete: false, sources: [], reading: {}, activity: {} };
  try {
    const saved = key && localStorage.getItem(key);
    return saved ? { ...defaults, ...JSON.parse(saved) as Partial<Preferences> } : defaults;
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

function urlParts(url: URL): string[] {
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (!parts.every(validPart)) throw new Error("Invalid folder path.");
  return parts;
}

export function vpsFolder(address: string) {
  let root: URL;
  try {
    root = new URL(address.trim());
    if (root.protocol !== "https:" || root.username || root.password || root.search || root.hash) throw new Error();
    urlParts(root);
  } catch {
    throw new Error("Enter a full HTTPS WebDAV folder URL without credentials in the address.");
  }
  if (!root.pathname.endsWith("/")) root.pathname += "/";
  return root;
}

const davNS = "DAV:";

export function readDAVListing(xml: string, folder: URL) {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  if (doc.documentElement.namespaceURI !== davNS || doc.documentElement.localName !== "multistatus") {
    throw new Error("The server did not return a WebDAV folder listing.");
  }

  const parent = urlParts(folder);
  const items = new Map<string, boolean>();
  let foundFolder = false;
  for (const response of doc.documentElement.getElementsByTagNameNS(davNS, "response")) {
    const href = response.getElementsByTagNameNS(davNS, "href")[0]?.textContent?.trim();
    if (!href) continue;
    let parts: string[];
    try {
      const url = new URL(href, folder);
      if (url.origin !== folder.origin || url.username || url.password || url.search || url.hash) continue;
      parts = urlParts(url);
    } catch {
      continue;
    }
    if (!parent.every((part, index) => part === parts[index])) continue;

    const successful = Array.from(response.getElementsByTagNameNS(davNS, "propstat")).find((entry) =>
      /^HTTP\/\S+\s+2\d\d(?:\s|$)/.test(entry.getElementsByTagNameNS(davNS, "status")[0]?.textContent?.trim() ?? "") &&
      Boolean(entry.getElementsByTagNameNS(davNS, "resourcetype")[0]));
    if (!successful) continue;
    const directory = Boolean(successful.getElementsByTagNameNS(davNS, "resourcetype")[0]
      ?.getElementsByTagNameNS(davNS, "collection")[0]);

    if (parts.length === parent.length && directory) foundFolder = true;
    if (parts.length === parent.length + 1 && !parts[parent.length].startsWith(".")) {
      items.set(parts[parent.length], directory);
    }
  }
  if (!foundFolder) throw new Error("Use the final WebDAV URL for a folder.");
  return items;
}

async function davFetch(access: Extract<SourceAccess, { type: "dav" }>, path: string, listing: boolean, signal: AbortSignal) {
  const address = new URL(path.split("/").map(encodeURIComponent).join("/") + (listing && path ? "/" : ""), access.root);
  const headers = new Headers();
  if (access.authorization) headers.set("Authorization", access.authorization);
  if (listing) {
    headers.set("Depth", "1");
    headers.set("Content-Type", "application/xml; charset=utf-8");
  }
  let response: Response;
  try {
    response = await fetch(address, {
      method: listing ? "PROPFIND" : "GET", headers,
      signal: AbortSignal.any ? AbortSignal.any([signal, AbortSignal.timeout(listing ? 20_000 : 120_000)]) : signal,
      redirect: "error", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store",
      body: listing ? '<propfind xmlns="DAV:"><prop><resourcetype/></prop></propfind>' : undefined,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new Error("WebDAV timed out. Check the server and try again.");
    }
    throw new Error("Couldn’t reach this WebDAV folder. Check its HTTPS address and allow this Plato site in the server’s CORS settings.");
  }
  if (listing ? response.status !== 207 : !response.ok) {
    throw new Error("WebDAV returned HTTP " + response.status + ". Check the folder and its access settings.");
  }
  return response;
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
  } else if (access.type === "sftp") {
    const params = new URLSearchParams({ sourceId: id });
    const { paths } = await personalAPI<{ paths: string[] }>("/api/sftp/items?" + params, { signal, timeoutMs: 50_000 });
    paths.forEach(collect);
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
  } else {
    const pending = [""];
    while (pending.length) {
      signal.throwIfAborted();
      const path = pending.pop()!;
      const response = await davFetch(access, path, true, signal);
      const entries = readDAVListing(await response.text(), new URL(response.url));
      for (const [name, directory] of entries) {
        const itemPath = path ? path + "/" + name : name;
        if (directory) pending.push(itemPath);
        else collect(itemPath);
      }
    }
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
  private sftpRequest = 0;
  private listeners = new Set<() => void>();
  private access = new Map<string, SourceAccess>();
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
    this.publish({ ...this.snapshot, catalogue: [...current.values()] });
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

  private save(preferences: Preferences) {
    if (this.key) localStorage.setItem(this.key, JSON.stringify(preferences));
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
    void this.loadSftp({ signal });
    for (const source of this.snapshot.preferences.sources) {
      if (source.kind !== "vps") void this.restoreFolder(source, signal);
    }
  }

  async loadCatalogue(signal?: AbortSignal) {
    const sequence = ++this.catalogueRequest;
    try {
      const { works } = await personalAPI<{ works: CatalogueWork[] }>("/api/personal-catalogue", { signal });
      if (!this.active || signal?.aborted || sequence !== this.catalogueRequest) return;
      this.catalogueLoaded = true;
      this.publish({ ...this.snapshot, catalogueReady: true, catalogueError: undefined });
      this.updateCatalogue(works);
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

  async loadSftp({ signal, refreshId }: { signal?: AbortSignal; refreshId?: string } = {}) {
    const sequence = ++this.sftpRequest;
    try {
      const sftp = await personalAPI<SftpLocations>("/api/sftp", { signal });
      if (!this.active || signal?.aborted || sequence !== this.sftpRequest) return;
      const activeIds = new Set(sftp.sources.map(({ id }) => id));
      const status = { ...this.snapshot.status };
      for (const source of this.snapshot.sftp?.sources ?? []) {
        if (activeIds.has(source.id)) continue;
        this.operations.get(source.id)?.abort();
        this.access.delete(source.id);
        delete status[source.id];
      }
      const items = this.snapshot.items.filter(({ sourceId }) =>
        !this.snapshot.sftp?.sources.some(({ id }) => id === sourceId) || activeIds.has(sourceId));
      this.publish({ ...this.snapshot, sftp, sftpError: undefined, status, items });
      for (const source of sftp.sources) {
        if (!this.active || signal?.aborted || sequence !== this.sftpRequest) return;
        if (refreshId !== source.id && (this.access.has(source.id) || this.operations.has(source.id))) continue;
        try { await this.index(source, { type: "sftp" }); }
        catch { /* Reported on this location. Continue loading the others. */ }
      }
    } catch (error) {
      if (!this.active || signal?.aborted || sequence !== this.sftpRequest) return;
      this.publish({ ...this.snapshot, sftpError: error instanceof Error ? error.message : "Couldn’t load SFTP locations." });
    }
  }

  private async restoreFolder(source: LibrarySource, signal: AbortSignal) {
    try {
      const handle = await folderBookmark(this.key + "/" + source.id, "load");
      if (!handle || signal.aborted) return;
      if (handle.queryPermission && await handle.queryPermission({ mode: "read" }) !== "granted") return;
      if (signal.aborted || this.operations.has(source.id) || this.access.has(source.id)
          || !this.snapshot.preferences.sources.some(({ id }) => id === source.id)) return;
      await this.index(source, { type: "directory", handle });
    } catch {
      // Sources keeps the reconnect action available if permissions or storage changed.
    }
  }

  async pickFolder(kind: "local" | "dropbox", existing?: LibrarySource) {
    const handle = await browser().showDirectoryPicker!({ mode: "read" });
    if (!this.active) return;
    const source = this.source(kind, handle.name, existing);
    await this.index(source, { type: "directory", handle }, true);
    if (this.active && this.key && this.snapshot.preferences.sources.some(({ id }) => id === source.id)) {
      try {
        await folderBookmark(this.key + "/" + source.id, "save", handle);
      } catch {
        // The current tab can still use this folder.
      }
    }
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

  async connectVPS(address: string, name: string, username: string, password: string, existing?: LibrarySource) {
    const root = vpsFolder(address);
    if (username.includes(":") || Boolean(username) !== Boolean(password)) {
      throw new Error("Enter both the WebDAV username and password, or leave both empty.");
    }
    const source = { ...this.source("vps", name.trim() || root.hostname, existing), address: root.href };
    const authorization = username
      ? "Basic " + btoa(Array.from(new TextEncoder().encode(username + ":" + password), (byte) => String.fromCharCode(byte)).join(""))
      : undefined;
    await this.index(source, { type: "dav", root, authorization }, true);
  }

  private source(kind: SourceKind, name: string, existing?: LibrarySource): LibrarySource {
    return { id: existing?.id ?? crypto.randomUUID(), kind, name };
  }

  private async index(source: LibrarySource, access: SourceAccess, saveSource = false) {
    if (!this.active) return;
    this.operations.get(source.id)?.abort();
    const controller = new AbortController();
    this.operations.set(source.id, controller);
    const setStatus = (status: SourceStatus, items: LibraryItem[] = this.snapshot.items) => {
      this.publish({ ...this.snapshot, items, status: { ...this.snapshot.status, [source.id]: status } });
    };
    setStatus({ state: "scanning" });
    try {
      const items = await scan(source.id, access, controller.signal);
      controller.signal.throwIfAborted();
      if (saveSource) {
        const current = this.snapshot.preferences;
        const sources = current.sources.some(({ id }) => id === source.id)
          ? current.sources.map((entry) => entry.id === source.id ? source : entry)
          : [...current.sources, source];
        this.save({ ...current, sources });
      }
      this.access.set(source.id, access);
      const remaining = this.snapshot.items.filter((item) => item.sourceId !== source.id);
      setStatus({ state: "ready" }, [...remaining, ...items]);
    } catch (error) {
      if (!controller.signal.aborted) {
        setStatus({
          state: this.access.has(source.id) ? "ready" : "disconnected",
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
    if (access) await this.index(source, access);
  }

  async disconnect(source: LibrarySource) {
    const { preferences } = this.snapshot;
    this.save({ ...preferences, sources: preferences.sources.filter(({ id }) => id !== source.id) });
    this.operations.get(source.id)?.abort();
    this.access.delete(source.id);
    const status = { ...this.snapshot.status };
    delete status[source.id];
    this.publish({ ...this.snapshot, status, items: this.snapshot.items.filter(({ sourceId }) => sourceId !== source.id) });
    if (this.key && source.kind !== "vps") {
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
      const parts = item.path.split("/");
      const filename = parts.pop()!;
      let folder: FileSystemDirectoryHandle = access.handle;
      for (const part of parts) {
        signal.throwIfAborted();
        folder = await folder.getDirectoryHandle(part);
      }
      data = await (await folder.getFileHandle(filename)).getFile();
    } else if (access.type === "dropbox" || access.type === "sftp") {
      const params = new URLSearchParams({ sourceId: item.sourceId, path: item.path });
      const response = await request("/api/" + access.type + "/file?" + params, { signal, timeoutMs: 125_000 });
      if (!response.ok) throw new Error("Couldn’t open this file. Check the connection in Locations.");
      data = await response.blob();
    } else {
      data = await (await davFetch(access, item.path, false, signal)).blob();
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
    const activity = previous?.openedAt.startsWith(day) ? preferences.activity :
      { ...preferences.activity, [day]: (preferences.activity[day] ?? 0) + 1 };
    const entry = { page, openedAt: now.toISOString(), quotes: previous?.quotes ?? [] };
    if (quote) entry.quotes = [{ id: crypto.randomUUID(), text: quote, page }, ...entry.quotes];
    this.save({ ...preferences, activity, reading: { ...preferences.reading, [key]: entry } });
  }

  deleteQuote(item: LibraryItem, id: string) {
    const { preferences } = this.snapshot;
    const key = itemKey(item.sourceId, item.path);
    const entry = preferences.reading[key];
    if (!entry) return;
    const quotes = entry.quotes.filter((quote) => quote.id !== id);
    this.save({ ...preferences, reading: { ...preferences.reading, [key]: { ...entry, quotes } } });
  }

  clearAccess() {
    this.active = false;
    this.discovery?.abort();
    this.discovery = undefined;
    for (const controller of this.operations.values()) controller.abort();
    this.operations.clear();
    this.access.clear();
  }
}

export function personalBookLink(workId: string, item?: LibraryItem) {
  const url = "/work/" + encodeURIComponent(personalWorkPrefix + workId);
  return item ? url + "?" + new URLSearchParams({ location: item.sourceId, file: item.path }) : url;
}
