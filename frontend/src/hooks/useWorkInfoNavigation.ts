import { useCallback, useState } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

type WorkInfoPage = "overview" | "files" | "editor";
export type WorkInfoTransfer = "dragging" | "settling";
type WorkInfoPresentation = { isOpen: boolean; page: WorkInfoPage; transfer?: WorkInfoTransfer };

// Scoped to the reader's existing Work identity boundary. Closing the inspector
// preserves its current page; a new explicit selection returns to the overview.
// Association-only REPLACE navigation must not replay a previous route intent.
export function useWorkInfoNavigation({ allowEditIntent = false }: { allowEditIntent?: boolean } = {}) {
  const location = useLocation();
  const navigationType = useNavigationType();
  const openIntent = Boolean(location.state?.openBookInfo);
  const editIntent = allowEditIntent && Boolean(location.state?.editBookInfo);
  const [presentation, setPresentation] = useState<WorkInfoPresentation>(() => ({
    isOpen: true,
    page: editIntent ? "editor" : "overview",
  }));

  const [prevIntent, setPrevIntent] = useState({ key: location.key, navigationType, openIntent, editIntent });
  if (prevIntent.key !== location.key || prevIntent.navigationType !== navigationType ||
      prevIntent.openIntent !== openIntent || prevIntent.editIntent !== editIntent) {
    setPrevIntent({ key: location.key, navigationType, openIntent, editIntent });
    if (openIntent && navigationType !== "REPLACE") {
      setPresentation({ isOpen: true, page: editIntent ? "editor" : "overview" });
    }
  }

  const toggle = useCallback(() => {
    setPresentation(current => current.transfer ? current : ({ ...current, isOpen: !current.isOpen }));
  }, []);
  const close = useCallback(() => {
    setPresentation(current => current.isOpen && !current.transfer ? { ...current, isOpen: false } : current);
  }, []);
  // A paper transfer is not dismissal. Retire the original overview and
  // leave its handle isolated until the new leaf actually settles.
  const beginDetach = useCallback(() => {
    setPresentation(current => current.isOpen && current.page === "overview" && !current.transfer
      ? { ...current, transfer: "dragging" } : current);
  }, []);
  const cancelDetach = useCallback(() => {
    setPresentation(current => current.transfer === "dragging" ? { ...current, transfer: undefined } : current);
  }, []);
  const acceptDetach = useCallback(() => {
    setPresentation(current => current.transfer === "dragging" ? { isOpen: false, page: "overview", transfer: "settling" } : current);
  }, []);
  const finishDetach = useCallback(() => {
    setPresentation(current => current.transfer === "settling" ? { ...current, transfer: undefined } : current);
  }, []);
  const showFiles = useCallback(() => {
    setPresentation(current => current.transfer ? current : ({ ...current, page: "files" }));
  }, []);
  const showEditor = useCallback(() => {
    setPresentation(current => current.transfer ? current : ({ ...current, page: "editor" }));
  }, []);
  const backFromFiles = useCallback(() => {
    setPresentation(current => current.page === "files" ? { ...current, page: "overview" } : current);
  }, []);
  const backFromEditor = useCallback(() => {
    setPresentation(current => current.page === "editor" ? { ...current, page: "overview" } : current);
  }, []);

  return { ...presentation, toggle, close, beginDetach, cancelDetach, acceptDetach, finishDetach, showFiles, showEditor, backFromFiles, backFromEditor };
}
