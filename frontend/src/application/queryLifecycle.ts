import { createAccountController, isCurrentAccountScope, type AccountScope } from "./accountScope";

type QueryOptions<T> = {
  scope: AccountScope;
  key: string;
  // The owning store or presentation may retire before its account does.
  isActive?: () => boolean;
  retrieve: (signal: AbortSignal) => Promise<T>;
  publish: (value: T) => void;
  publishError: (error: unknown) => void;
  onSettled?: () => void;
};

type Flight = { controller: AbortController; promise: Promise<void> };

// One owner per query identity. This coordinates retrieval, not storage:
// consumers decide how to reconcile data and represent loading or errors.
export class QueryLifecycle<T> {
  private revision = 0;
  private flight?: Flight;

  private readonly options: QueryOptions<T>;

  constructor(options: QueryOptions<T>) { this.options = options; }

  get key() { return this.options.key; }
  get loading() { return this.flight !== undefined; }

  private active() {
    return isCurrentAccountScope(this.options.scope) && (this.options.isActive?.() ?? true);
  }

  // A mutation invalidates outstanding reads without scheduling an idle read.
  // If a read is pending it must retrieve again before publishing.
  invalidate() { ++this.revision; }

  // Join an existing retrieval when no new freshness requirement exists.
  load(): Promise<void> {
    if (!this.active()) return Promise.resolve();
    if (this.flight) return this.flight.promise;
    const controller = createAccountController(this.options.scope);
    const current = () => this.flight?.controller === controller && !controller.signal.aborted && this.active();
    // Install the flight before calling any consumer code, including synchronous
    // retrieval failures or reentrant invalidations from publication listeners.
    const promise = Promise.resolve().then(async () => {
      try {
        while (current()) {
          const revision = this.revision;
          try {
            const value = await this.options.retrieve(controller.signal);
            if (!current()) return;
            if (revision !== this.revision) continue;
            this.options.publish(value);
          } catch (error) {
            if (!current()) return;
            if (revision !== this.revision) continue;
            this.options.publishError(error);
          }
          if (revision === this.revision) return;
        }
      } finally {
        if (this.flight?.controller === controller) {
          this.flight = undefined;
          controller.abort(); // Unlink the completed account child.
          if (this.active()) this.options.onSettled?.();
        }
      }
    });
    this.flight = { controller, promise };
    return promise;
  }

  // A refresh invalidates an in-flight result; bursts share a trailing read.
  refresh(): Promise<void> {
    this.invalidate();
    return this.load();
  }

  cancel() {
    this.invalidate();
    const flight = this.flight;
    this.flight = undefined;
    flight?.controller.abort();
  }
}
