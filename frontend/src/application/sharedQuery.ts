import { isCurrentAccountScope, type AccountScope } from "./accountScope";
import { QueryLifecycle } from "./queryLifecycle";

export type QuerySnapshot<T> = Readonly<{ data: T | undefined; error: unknown; loading: boolean }>;
const emptySnapshot: QuerySnapshot<never> = Object.freeze({ data: undefined, error: undefined, loading: false });

// A resource owns one snapshot and one retrieval lifecycle for the entire
// session. Subscribers own neither the request nor its cancellation.
export class SharedQuery<T> {
  private snapshot: QuerySnapshot<T> = emptySnapshot;
  private readonly listeners = new Set<() => void>();
  private readonly query: QueryLifecycle<T>;
  private readonly scope: AccountScope;
  private dirty = true;

  constructor(scope: AccountScope, key: string, retrieve: (signal: AbortSignal) => Promise<T>, reconcile?: (previous: T | undefined, next: T) => T) {
    this.scope = scope;
    this.query = new QueryLifecycle({
      scope, key, retrieve,
      publish: data => {
        this.dirty = false;
        this.publish({ data: reconcile ? reconcile(this.snapshot.data, data) : data, error: undefined, loading: this.snapshot.loading });
      },
      publishError: error => this.publish({ ...this.snapshot, error }),
      onSettled: () => this.publish({ ...this.snapshot, loading: false }),
    });
    scope.signal.addEventListener("abort", () => {
      this.query.cancel();
      this.publish(emptySnapshot);
      this.listeners.clear();
    }, { once: true });
  }

  getSnapshot = () => this.snapshot;
  get needsLoad() { return this.dirty || this.snapshot.data === undefined || this.snapshot.error !== undefined; }
  subscribe = (listener: () => void) => {
    if (!isCurrentAccountScope(this.scope)) return () => {};
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private publish(next: QuerySnapshot<T>) {
    if (next.data === this.snapshot.data && next.error === this.snapshot.error && next.loading === this.snapshot.loading) return;
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }

  load = () => this.start(false);
  refresh = () => this.start(true);

  private start(refresh: boolean) {
    if (!isCurrentAccountScope(this.scope)) return Promise.resolve();
    // Install the flight before notifying subscribers (which may reenter).
    const flight = refresh ? this.query.refresh() : this.query.load();
    this.publish({ ...this.snapshot, error: undefined, loading: true });
    return flight;
  }

  // Apply only acknowledged mutations. Outstanding reads must retrieve
  // again before publishing; idle resources revalidate on their next load.
  update = (apply: (previous: T | undefined) => T | undefined) => {
    if (!isCurrentAccountScope(this.scope)) return;
    this.query.invalidate();
    this.publish({ ...this.snapshot, data: apply(this.snapshot.data) });
  };

  // Invalidate inactive resources without starting unnecessary background IO.
  // The next subscriber loads from the server while retaining existing data.
  invalidate = () => {
    if (!isCurrentAccountScope(this.scope)) return;
    this.dirty = true;
    if (this.listeners.size) void this.refresh();
    else this.query.invalidate();
  };
}

// One owner per resource per account generation. The factory's type and key
// are fixed at its declaration; no heterogeneous global string-keyed cache.
export function accountQuery<T>(key: string, retrieve: (signal: AbortSignal) => Promise<T>, reconcile?: (previous: T | undefined, next: T) => T) {
  const owners = new WeakMap<AccountScope, SharedQuery<T>>();
  return (scope: AccountScope): SharedQuery<T> => {
    let owner = owners.get(scope);
    if (!owner) {
      owner = new SharedQuery(scope, key, retrieve, reconcile);
      owners.set(scope, owner);
    }
    return owner;
  };
}
