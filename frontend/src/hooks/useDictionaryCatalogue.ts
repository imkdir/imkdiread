import { useLayoutEffect, useState } from "react";
import { QueryLifecycle } from "../application/queryLifecycle";
import type { AccountScope } from "../application/accountScope";
import { fetchDictionaryCatalogue, type DictionaryVolume } from "../services/dictionarySources";

// The installed inventory contains expiring signed asset URLs. Revalidate on
// activation, but do not persist it or make it an indefinite account cache.
export function useDictionaryCatalogue(scope: AccountScope, active: boolean, retain: boolean, presentationKey = "") {
  const [state, setState] = useState<{ generation: number; data: DictionaryVolume[] | null; error: string }>();
  const [attempt, setAttempt] = useState(0);
  const resetKey = JSON.stringify([scope.generation, active, retain, presentationKey, attempt]);
  const [prevResetKey, setPrevResetKey] = useState(resetKey);
  if (prevResetKey !== resetKey) {
    setPrevResetKey(resetKey);
    setState(previous => retain && previous?.generation === scope.generation ? { ...previous, error: "" } : undefined);
  }
  useLayoutEffect(() => {
    const generation = scope.generation;
    if (!active) return;
    const owner = new QueryLifecycle({
      scope, key: "dictionaryCatalogue", retrieve: fetchDictionaryCatalogue,
      publish: data => setState({ generation, data, error: "" }),
      publishError: error => setState(previous => ({ generation, data: previous?.generation === generation ? previous.data : null,
        error: error instanceof Error ? error.message : "Couldn’t load dictionaries." })),
    });
    void owner.load();
    return () => owner.cancel();
  }, [scope, active, retain, presentationKey, attempt]);
  const current = state?.generation === scope.generation ? state : undefined;
  return { installed: current?.data ?? null, error: current?.error ?? "", retry: () => setAttempt(value => value + 1) };
}
