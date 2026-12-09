import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { type AccountScope } from "../application/accountScope";
import { PdfDocumentStore } from "../services/pdfDocumentStore";
import { PersonalLibrary } from "../services/personalLibrary";

const PdfStoreContext = createContext<PdfDocumentStore | null>(null);

export function usePdfDocumentStore() {
  const store = useContext(PdfStoreContext);
  if (!store) throw new Error("PDF document store is missing.");
  return store;
}

const Context = createContext<PersonalLibrary | null>(null);

export function PersonalLibraryProvider({ scope, children }: { scope: AccountScope; children: ReactNode }) {
  const library = useMemo(() => new PersonalLibrary(scope), [scope]);
  const pdfStore = useMemo(() => new PdfDocumentStore(scope), [scope]);
  useEffect(() => {
    const controller = new AbortController();
    const unsubscribe = library.subscribe(() => pdfStore.reconcileLibrary());
    const retire = () => {
      controller.abort();
      pdfStore.clear();
      library.clearAccess();
    };
    scope.signal.addEventListener("abort", retire, { once: true });
    if (scope.signal.aborted) retire();
    else library.restore(controller.signal);
    const refreshCatalogue = () => { if (scope.accountId) void library.loadCatalogue(controller.signal); };
    window.addEventListener("plato-catalogue-changed", refreshCatalogue);
    window.addEventListener("plato-reading-progress-saved", refreshCatalogue);
    return () => {
      window.removeEventListener("plato-catalogue-changed", refreshCatalogue);
      window.removeEventListener("plato-reading-progress-saved", refreshCatalogue);
      scope.signal.removeEventListener("abort", retire);
      unsubscribe();
      retire();
    };
  }, [library, scope, pdfStore]);
  return <Context.Provider value={library}><PdfStoreContext.Provider value={pdfStore}>{children}</PdfStoreContext.Provider></Context.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function usePersonalLibraryInstance() {
  const library = useContext(Context);
  if (!library) throw new Error("PersonalLibraryProvider is missing.");
  return library;
}

// eslint-disable-next-line react-refresh/only-export-components
export function usePersonalLibrary() {
  const library = usePersonalLibraryInstance();
  return { library, snapshot: useSyncExternalStore(library.subscribe, library.getSnapshot) };
}
