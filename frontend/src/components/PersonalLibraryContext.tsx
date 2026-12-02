import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { PersonalLibrary } from "../services/personalLibrary";

const Context = createContext<PersonalLibrary | null>(null);

export function PersonalLibraryProvider({ accountId, children }: { accountId?: string; children: ReactNode }) {
  const library = useMemo(() => new PersonalLibrary(accountId), [accountId]);
  useEffect(() => {
    const controller = new AbortController();
    library.restore(controller.signal);
    return () => {
      controller.abort();
      library.clearAccess();
    };
  }, [library]);
  return <Context.Provider value={library}>{children}</Context.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function usePersonalLibrary() {
  const library = useContext(Context);
  if (!library) throw new Error("PersonalLibraryProvider is missing.");
  return { library, snapshot: useSyncExternalStore(library.subscribe, library.getSnapshot) };
}
