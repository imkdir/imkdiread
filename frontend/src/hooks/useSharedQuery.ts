import { useEffect, useSyncExternalStore } from "react";
import type { QuerySnapshot, SharedQuery } from "../application/sharedQuery";

const empty: QuerySnapshot<never> = Object.freeze({ data: undefined, error: undefined, loading: false });
const subscribeNone = () => () => {};
const getEmpty = () => empty;

export function useSharedQuery<T>(owner: SharedQuery<T> | undefined, active = true, revalidateOnMount = true): QuerySnapshot<T> {
  const snapshot = useSyncExternalStore(active && owner ? owner.subscribe : subscribeNone, owner?.getSnapshot ?? getEmpty);
  useEffect(() => {
    if (active && owner && (revalidateOnMount || owner.needsLoad)) void owner.load();
  }, [active, owner, revalidateOnMount]);
  return snapshot;
}
