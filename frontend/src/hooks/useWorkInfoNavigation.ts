import { useCallback, useLayoutEffect, useState } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

type WorkInfoPage = "overview" | "files" | "editor";
type WorkInfoPresentation = { isOpen: boolean; page: WorkInfoPage };

// Scoped to the reader's existing Work identity boundary. Closing the inspector
// preserves its current page; a new explicit selection returns to the overview.
// Association-only REPLACE navigation must not replay a previous route intent.
export function useWorkInfoNavigation({ allowEditIntent = false }: { allowEditIntent?: boolean } = {}) {
  const location = useLocation();
  const navigationType = useNavigationType();
  const openIntent = Boolean(location.state?.openBookInfo);
  const editIntent = allowEditIntent && Boolean(location.state?.editBookInfo);
  const [presentation, setPresentation] = useState<WorkInfoPresentation>(() => ({
    isOpen: openIntent,
    page: editIntent ? "editor" : "overview",
  }));

  useLayoutEffect(() => {
    if (!openIntent || navigationType === "REPLACE") return;
    setPresentation({ isOpen: true, page: editIntent ? "editor" : "overview" });
  }, [location.key, navigationType, openIntent, editIntent]);

  const toggle = useCallback(() => {
    setPresentation(current => ({ ...current, isOpen: !current.isOpen }));
  }, []);
  const close = useCallback(() => {
    setPresentation(current => current.isOpen ? { ...current, isOpen: false } : current);
  }, []);
  const showFiles = useCallback(() => {
    setPresentation(current => ({ ...current, page: "files" }));
  }, []);
  const showEditor = useCallback(() => {
    setPresentation(current => ({ ...current, page: "editor" }));
  }, []);
  const backFromFiles = useCallback(() => {
    setPresentation(current => current.page === "files" ? { ...current, page: "overview" } : current);
  }, []);
  const backFromEditor = useCallback(() => {
    setPresentation(current => current.page === "editor" ? { ...current, page: "overview" } : current);
  }, []);

  return { ...presentation, toggle, close, showFiles, showEditor, backFromFiles, backFromEditor };
}
