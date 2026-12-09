import { useLayoutEffect, useState } from "react";
import { QueryLifecycle } from "../application/queryLifecycle";
import type { AccountScope } from "../application/accountScope";

type Snapshot<T> = { key: string; data?: T; error?: unknown; loading: boolean };
// A bounded presentation read. Parameters belong in key; the retrieve closure
// is captured by the admitted identity, not by incidental render changes.
export function usePresentationQuery<T>(scope: AccountScope, key: string, active: boolean,
  retrieve: (signal: AbortSignal) => Promise<T>, revision = 0, delay = 0, freeze = false): Snapshot<T> {
  const identity = JSON.stringify([scope.generation, key]);
  const [snapshot, setSnapshot] = useState<Snapshot<T>>();
  useLayoutEffect(() => {
    if (!active) {
      setSnapshot(previous => previous?.key === identity ? previous : undefined);
      return;
    }
    // An editor seed is admitted once, not refreshed over an existing draft.
    if (freeze && snapshot?.key === identity && snapshot.data !== undefined) return;
    setSnapshot({ key: identity, loading: true });
    const owner = new QueryLifecycle<T>({
      scope, key: identity, retrieve,
      publish: data => setSnapshot({ key: identity, data, loading: false }),
      publishError: error => setSnapshot(previous => ({ key: identity, data: previous?.key === identity ? previous.data : undefined, error, loading: false })),
    });
    const timer = delay ? window.setTimeout(() => void owner.load(), delay) : undefined;
    if (timer === undefined) void owner.load();
    return () => { if (timer !== undefined) window.clearTimeout(timer); owner.cancel(); };
    // retrieve is the implementation of the keyed request, not its identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, identity, active, revision, delay, freeze]);
  return snapshot?.key === identity ? snapshot : { key: identity, loading: active };
}
