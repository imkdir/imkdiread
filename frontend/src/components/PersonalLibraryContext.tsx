import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { PersonalLibrary } from "../services/personalLibrary";

const Context = createContext<PersonalLibrary | null>(null);

export function PersonalLibraryProvider({ accountId, children }: { accountId?: string; children: ReactNode }) {
  const library = useMemo(() => new PersonalLibrary(accountId), [accountId]);
  useEffect(() => {
    const controller = new AbortController();
    library.restore(controller.signal);
    const refreshCatalogue = () => { if (accountId) void library.loadCatalogue(controller.signal); };
    window.addEventListener("plato-catalogue-changed", refreshCatalogue);
    window.addEventListener("plato-reading-progress-saved", refreshCatalogue);
    return () => {
      window.removeEventListener("plato-catalogue-changed", refreshCatalogue);
      window.removeEventListener("plato-reading-progress-saved", refreshCatalogue);
      controller.abort();
      library.clearAccess();
    };
  }, [library, accountId]);
  return <Context.Provider value={library}>{children}</Context.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function usePersonalLibrary() {
  const library = useContext(Context);
  if (!library) throw new Error("PersonalLibraryProvider is missing.");
  return { library, snapshot: useSyncExternalStore(library.subscribe, library.getSnapshot) };
}
