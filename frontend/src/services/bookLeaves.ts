import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { isCurrentAccountScope, type AccountScope } from "../application/accountScope";
import { accountKeyedQuery, type SharedQuery } from "../application/sharedQuery";
import { invalidateQueries } from "../application/queryInvalidation";
import { mutationIssue } from "../application/mutationLifecycle";
import { useSharedQuery } from "../hooks/useSharedQuery";
import { requestBody } from "../utils/APIClient";
import { getApiErrorMessage, mutationResponseError, readJsonSafe } from "../utils/apiResponse";

export type BookLeaf = { id: string; page: number; note: string; side: "right" | "left"; revision: number; cover?: string | null; deleted?: 0 | 1 };
type LeafPatch = Partial<Pick<BookLeaf, "note" | "side" | "cover" | "deleted">>;
type PendingAttempt = { serial: string; leaf: BookLeaf };
type PendingLeaf = BookLeaf & { serial: string; attempt?: PendingAttempt };
const maxNoteLength = 64000;
function validLeaf(value: unknown): value is BookLeaf {
  if (!value || typeof value !== "object") return false;
  const leaf = value as BookLeaf;
  return typeof leaf.id === "string" && Number.isSafeInteger(leaf.page) && leaf.page > 0 &&
    typeof leaf.note === "string" && (leaf.side === "right" || leaf.side === "left") && Number.isSafeInteger(leaf.revision) && leaf.revision >= 0 &&
    (leaf.cover == null || (typeof leaf.cover === "string" && leaf.cover.length <= 96000 && leaf.cover.startsWith("data:image/jpeg;base64,"))) &&
    (leaf.deleted === undefined || leaf.deleted === 0 || leaf.deleted === 1);
}
function readPending(key: string): PendingLeaf[] {
  const raw: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
  if (!Array.isArray(raw) || !raw.every(value => {
    if (!validLeaf(value)) return false;
    const leaf = value as PendingLeaf;
    return typeof leaf.serial === "string" && (!leaf.attempt || (typeof leaf.attempt.serial === "string" && validLeaf(leaf.attempt.leaf) && leaf.attempt.leaf.id === leaf.id));
  })) throw new Error("Invalid pending book bookmarks.");
  return raw;
}
function path(workId: string, associationId: string) {
  return `/api/works/${encodeURIComponent(workId)}/book-leaves/${encodeURIComponent(associationId)}`;
}
const bookLeavesQuery = accountKeyedQuery<BookLeaf[]>("readerBookLeaves", (url, signal) =>
  requestBody(url, { signal }, async response => {
    const data = await readJsonSafe<{ success?: boolean; leaves?: BookLeaf[] }>(response);
    if (!response.ok || data?.success !== true || !Array.isArray(data.leaves) || !data.leaves.every(leaf => validLeaf(leaf) && leaf.revision > 0)) {
      throw new Error(getApiErrorMessage(data, "Couldn’t load book bookmarks."));
    }
    return data.leaves;
  }));

const emptyPending: Readonly<{ pending: readonly PendingLeaf[]; error?: string }> = Object.freeze({ pending: [] });
type PendingSnapshot = typeof emptyPending;
const noSubscribe = () => () => {};
const emptySnapshot = () => emptyPending;

/** The server query owns acknowledged leaves. This session-owned queue holds
 * only unacknowledged edits; the local journal protects them on route changes,
 * reloads and uncertain responses, not a second bookmark catalogue. */
class BookLeafDrafts {
  private snapshot: PendingSnapshot = emptyPending;
  private listeners = new Set<() => void>();
  private timer: number | undefined;
  private draining = false;
  private readonly scope: AccountScope;
  private readonly owner: SharedQuery<BookLeaf[]>;
  private readonly url: string;
  private readonly key: string;

  constructor(scope: AccountScope, owner: SharedQuery<BookLeaf[]>, url: string) {
    this.scope = scope; this.owner = owner; this.url = url;
    this.key = `plato.pending-book-leaves.v1.${JSON.stringify([scope.accountId, url])}`;
    this.reload();
    const onStorage = (event: StorageEvent) => {
      if (event.key === this.key || event.key === null) { this.reload(); this.schedule(); }
    };
    window.addEventListener("storage", onStorage);
    scope.signal.addEventListener("abort", () => {
      window.clearTimeout(this.timer); window.removeEventListener("storage", onStorage); this.listeners.clear();
    }, { once: true });
  }
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    if (!isCurrentAccountScope(this.scope)) return () => {};
    this.listeners.add(listener); return () => { this.listeners.delete(listener); };
  };
  private publish(next: PendingSnapshot) {
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }
  private reload() {
    try { this.publish({ pending: readPending(this.key) }); }
    catch { this.publish({ ...this.snapshot, error: "Couldn’t read unsaved book bookmark drafts." }); }
  }
  private write(pending: PendingLeaf[]) {
    if (pending.length) localStorage.setItem(this.key, JSON.stringify(pending));
    else localStorage.removeItem(this.key);
    this.publish({ pending });
  }
  private change(apply: (pending: PendingLeaf[]) => PendingLeaf[]) {
    if (!isCurrentAccountScope(this.scope)) return false;
    try { this.write(apply(readPending(this.key))); this.schedule(); return true; }
    catch { this.publish({ ...this.snapshot, error: "Couldn’t store the book bookmark draft on this device." }); return false; }
  }
  create = (page: number, note: string) => {
    const id = crypto.randomUUID();
    if (note.length > maxNoteLength) { this.publish({ ...this.snapshot, error: "The initial note is too long." }); return undefined; }
    return this.change(current => [...current, { id, page, note, side: "right", revision: 0, serial: crypto.randomUUID() }]) ? id : undefined;
  };
  update = (id: string, patch: LeafPatch) => {
    if ((patch.note !== undefined && patch.note.length > maxNoteLength) || (patch.cover != null && (patch.cover.length > 96000 || !patch.cover.startsWith("data:image/jpeg;base64,")))) return false;
    const current = this.snapshot.pending.find(leaf => leaf.id === id) ?? this.owner.getSnapshot().data?.find(leaf => leaf.id === id);
    if (!current || current.deleted) return false;
    if ((patch.note === undefined || patch.note === current.note) && (patch.side === undefined || patch.side === current.side) && (patch.cover === undefined || patch.cover === current.cover) && (patch.deleted === undefined || patch.deleted === current.deleted)) return true;
    return this.change(pending => {
      const latest = pending.find(leaf => leaf.id === id) ?? current;
      if (latest.deleted) throw new Error("Bookmark has already been removed.");
      const next = { ...latest, ...patch, serial: crypto.randomUUID() };
      return pending.some(leaf => leaf.id === id) ? pending.map(leaf => leaf.id === id ? next : leaf) : [...pending, next];
    });
  };
  remove = (id: string) => this.update(id, { deleted: 1, note: "", cover: null });
  schedule = () => {
    if (!isCurrentAccountScope(this.scope) || !this.snapshot.pending.length) return;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { this.timer = undefined; void this.drain(); }, 300);
  };
  retry = () => { this.reload(); this.schedule(); };
  private async drain() {
    if (this.draining || !isCurrentAccountScope(this.scope)) return;
    this.draining = true;
    try {
      while (isCurrentAccountScope(this.scope)) {
        const pending = readPending(this.key);
        const queued = pending[0]; if (!queued) break;
        // Record the exact in-flight payload before execution. A new edit must
        // not overwrite the replay witness if the earlier response is lost.
        const attempt = queued.attempt ?? { serial: queued.serial, leaf: {
          id: queued.id, page: queued.page, note: queued.note, side: queued.side, revision: queued.revision, cover: queued.cover ?? null, deleted: queued.deleted ?? 0,
        } };
        if (!queued.attempt) this.write(pending.map(value => value.id === queued.id ? { ...value, attempt } : value));
        const { serial, leaf: sent } = attempt;
        const payload = sent;
        const outcome = await this.owner.mutate<undefined, BookLeaf>({
          prepare: () => undefined,
          execute: (_prepared, signal) => requestBody(`${this.url}/${encodeURIComponent(sent.id)}`, { method: "PUT", signal, body: JSON.stringify(payload) }, async response => {
            const data = await readJsonSafe<{ success?: boolean; leaf?: BookLeaf }>(response);
            if (!response.ok || data?.success !== true || !validLeaf(data.leaf) || data.leaf.id !== sent.id || data.leaf.page !== sent.page ||
                data.leaf.note !== sent.note || data.leaf.side !== sent.side || (data.leaf.cover ?? null) !== (sent.cover ?? null) || (data.leaf.deleted ?? 0) !== (sent.deleted ?? 0) || data.leaf.revision < 1) {
              throw mutationResponseError(response, data, "Couldn’t save the book bookmark.", [400, 404, 409]);
            }
            return data.leaf;
          }),
          invalidateDependents: () => invalidateQueries(this.scope, "bookLeafActivity"),
          reconcile: leaf => {
            this.owner.update(previous => leaf.deleted ? previous?.filter(value => value.id !== leaf.id) ?? [] : previous?.some(value => value.id === leaf.id)
              ? previous.map(value => value.id === leaf.id ? leaf : value) : [...(previous ?? []), leaf]);
            // A newer local edit made during this request is not acknowledged
            // by this response. Advance its base revision, preserving its text.
            const latest = readPending(this.key);
            this.write(latest.flatMap(value => {
              if (value.id !== leaf.id || value.attempt?.serial !== serial) return [value];
              if (value.serial === serial) return [];
              return [{ ...value, revision: leaf.revision, attempt: undefined }];
            }));
          },
        });
        if (!isCurrentAccountScope(this.scope)) break;
        if (outcome.kind !== "acknowledged" || outcome.publication !== "published" || outcome.revalidationFailed) {
          this.publish({ ...this.snapshot, error: mutationIssue(outcome, "Couldn’t save the book bookmark.") ?? "Bookmark acknowledgement could not be published." });
          break;
        }
      }
    } catch { if (isCurrentAccountScope(this.scope)) this.publish({ ...this.snapshot, error: "Couldn’t reconcile the saved bookmark draft." }); }
    finally { this.draining = false; }
  }
}
const sessions = new WeakMap<AccountScope, Map<string, BookLeafDrafts>>();
function draftOwner(scope: AccountScope, url: string, query: SharedQuery<BookLeaf[]>) {
  let owners = sessions.get(scope);
  if (!owners) { owners = new Map(); sessions.set(scope, owners); }
  let owner = owners.get(url);
  if (!owner) { owner = new BookLeafDrafts(scope, query, url); owners.set(url, owner); }
  return owner;
}

export function useBookLeaves(scope: AccountScope, workId: string, associationId: string | undefined, active: boolean) {
  const url = scope.accountId && associationId ? path(workId, associationId) : undefined;
  const owner = useMemo(() => url && active ? bookLeavesQuery(scope, url) : undefined, [scope, url, active]);
  const drafts = useMemo(() => url && owner ? draftOwner(scope, url, owner) : undefined, [scope, url, owner]);
  const remote = useSharedQuery(owner, active);
  const local = useSyncExternalStore(drafts?.subscribe ?? noSubscribe, drafts?.getSnapshot ?? emptySnapshot);
  useEffect(() => { drafts?.schedule(); }, [drafts]);
  const leaves = useMemo(() => {
    const pending = new Map(local.pending.map(leaf => [leaf.id, leaf]));
    const result = (remote.data ?? []).map(leaf => { const draft = pending.get(leaf.id); pending.delete(leaf.id); return draft ?? leaf; });
    return [...result, ...pending.values()].filter(leaf => !leaf.deleted);
  }, [remote.data, local.pending]);
  const create = useCallback((page: number, note: string) => drafts?.create(page, note), [drafts]);
  const update = useCallback((id: string, patch: LeafPatch) => drafts?.update(id, patch) ?? false, [drafts]);
  const remove = useCallback((id: string) => drafts?.remove(id) ?? false, [drafts]);
  const error = local.error ?? (remote.error instanceof Error ? remote.error.message : remote.error ? "Couldn’t load book bookmarks." : undefined);
  const retry = useCallback(() => { drafts?.retry(); void owner?.refresh(); }, [drafts, owner]);
  return { leaves, error, create, update, remove, retry };
}
