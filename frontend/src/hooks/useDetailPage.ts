import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { Quote, Work } from "../types";
import { useAuth } from "../components/AuthContext";
import {
  buildLocalPdfUrl,
  fetchWorkById,
  saveProgress,
  updateWorkAction,
  updateWorkRating,
  type DetailToggleAction,
} from "../services/detailPageService";
import { resolveApiUrl } from "../utils/APIClient";
import { hostedPdfFilename } from "../utils/quoteText";

interface UseDetailPageOptions {
  workId: string;
  initialWork?: Work;
  initialPage?: number | null;
  initialSourcePdf?: string | null;
}

function normalizeDropboxLink(rawLink: string): string {
  const trimmed = rawLink.trim();
  try {
    const url = new URL(trimmed);
    if (url.hostname !== "dropbox.com" && !url.hostname.endsWith(".dropbox.com")) {
      return trimmed;
    }
    url.searchParams.delete("dl");
    url.searchParams.delete("raw");
    url.searchParams.set("raw", "1");
    return url.toString();
  } catch {
    return trimmed;
  }
}

export function useDetailPage({ workId, initialWork, initialPage, initialSourcePdf }: UseDetailPageOptions) {
  const { token } = useAuth();
  const active = useRef(false);
  const [work, setWork] = useState<Work | null>(initialWork || null);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [loading, setLoading] = useState(!initialWork);
  const [initialWorkResolved, setInitialWorkResolved] = useState(false);
  const [read, setRead] = useState(!!initialWork?.read);
  const [liked, setLiked] = useState(!!initialWork?.liked);
  const [shelved, setShelved] = useState(!!initialWork?.shelved);
  const [rating, setRating] = useState(initialWork?.rating || 0);
  const [isSavingProgress, setIsSavingProgress] = useState(false);
  const savingProgress = useRef(false);
  const [viewer, setViewer] = useState<{
    fileUrl: string;
    initialUrl: string;
    manual: boolean;
  } | null>(null);
  const [isFinderDropdownOpen, setIsFinderDropdownOpen] = useState(false);
  const [isActionDrawerOpen, setIsActionDrawerOpen] = useState(false);
  const workRef = useRef(work);
  const workRequest = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; workRequest.current?.abort(); };
  }, []);

  useEffect(() => {
    workRef.current = work;
  }, [work]);

  useEffect(() => {
    if (initialWorkResolved || !initialWork || initialWork.id !== workId) return;

    setWork(initialWork);
    setLoading(false);
    setRead(!!initialWork.read);
    setLiked(!!initialWork.liked);
    setShelved(!!initialWork.shelved);
    setRating(initialWork.rating || 0);
  }, [initialWork, workId, initialWorkResolved]);

  const fetchData = useCallback(async () => {
    if (!workId || !active.current || localStorage.getItem("token") !== token) return;
    workRequest.current?.abort();
    const controller = new AbortController();
    workRequest.current = controller;
    setLoadError("");

    if (!workRef.current) {
      setLoading(true);
    }

    try {
      const loadedWork = await fetchWorkById(workId, controller.signal);
      if (controller.signal.aborted) return;
      setInitialWorkResolved(true);
      if (!loadedWork) {
        setWork(null);
        setLoading(false);
        return;
      }

      setWork(loadedWork);
      setLoading(false);
      setRead(!!loadedWork.read);
      setLiked(!!loadedWork.liked);
      setShelved(!!loadedWork.shelved);
      setRating(loadedWork.rating || 0);
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error("Failed to fetch work:", err);
      setLoadError(err instanceof Error ? err.message : "Couldn’t load book.");
      setLoading(false);
    }
  }, [workId, token]);

  useEffect(() => {
    void fetchData();
    return () => workRequest.current?.abort();
  }, [fetchData]);

  const closeActionDrawer = useCallback(() => {
    setIsActionDrawerOpen(false);
    setIsFinderDropdownOpen(false);
  }, []);

  const toggleActionDrawer = useCallback(() => {
    if (isActionDrawerOpen) closeActionDrawer();
    else setIsActionDrawerOpen(true);
  }, [closeActionDrawer, isActionDrawerOpen]);

  const toggleAction = useCallback(
    (action: DetailToggleAction) => {
      setActionError("");
      const current =
        action === "read" ? read : action === "liked" ? liked : shelved;
      const newValue = !current;

      if (action === "read") setRead(newValue);
      if (action === "liked") setLiked(newValue);
      if (action === "shelved") setShelved(newValue);

      updateWorkAction(workId, action, newValue).catch((err) => {
        console.error("Failed to update action:", err);
        setActionError(err instanceof Error ? err.message : "Couldn’t update book.");
        void fetchData();
      });
    },
    [fetchData, liked, read, shelved, workId],
  );

  const setWorkRating = useCallback((newRating: number) => {
    setActionError("");
    setRating(newRating);

    updateWorkRating(workId, newRating).catch((err) => {
      console.error("Failed to update rating:", err);
      setActionError(err instanceof Error ? err.message : "Couldn’t update rating.");
      void fetchData();
    });
  }, [fetchData, workId]);

  const saveProgressPage = useCallback(
    async (pageNumber: number) => {
      if (savingProgress.current) return false;
      setActionError("");
      const normalizedPageNumber = Math.trunc(pageNumber);

      if (
        !Number.isInteger(normalizedPageNumber) ||
        normalizedPageNumber <= 0
      ) {
        setActionError("Enter a valid page number.");
        return false;
      }

      if (work?.page_count && normalizedPageNumber > work.page_count) {
        setActionError(`Page must be ${work.page_count} or less.`);
        return false;
      }

      savingProgress.current = true;
      setIsSavingProgress(true);

      try {
        const data = await saveProgress(workId, {
          note: "",
          pageNumber: normalizedPageNumber,
        }, work?.page_count);

        if (!data.success) {
          setActionError("Couldn’t save progress.");
          return false;
        }

        setWork((prev) =>
          prev ? { ...prev, current_page: normalizedPageNumber } : prev,
        );
        setRead(!!data.read);
        setShelved(false);
        void fetchData();

        return true;
      } catch (err) {
        console.error("Failed to save progress:", err);
        setActionError(err instanceof Error ? err.message : "Couldn’t save progress.");
        return false;
      } finally {
        savingProgress.current = false;
        setIsSavingProgress(false);
      }
    },
    [fetchData, work?.page_count, workId],
  );

  const finderFiles = useMemo(
    () => Object.entries(work?.files ?? {})
      .filter(([, url]) => Boolean(url))
      .map(([label, url]) => ({ label, url })),
    [work?.files],
  );
  const dropboxUrl = work?.dropbox_link ? normalizeDropboxLink(work.dropbox_link) : null;
  const quotePdfUrl = initialSourcePdf
    ? finderFiles.find(({ url }) => hostedPdfFilename(url) === initialSourcePdf)?.url : undefined;
  const defaultPdfUrl = quotePdfUrl ?? finderFiles[0]?.url ?? dropboxUrl;
  const currentPage = work?.current_page;
  const initialViewerPage = initialPage && initialPage > 0 ? initialPage : currentPage;

  useLayoutEffect(() => {
    if (!initialWorkResolved) return;
    setViewer((current) => {
      if (current?.fileUrl === defaultPdfUrl || (current?.manual && (
        current.fileUrl === dropboxUrl || finderFiles.some(({ url }) => url === current.fileUrl)
      ))) return current;
      return defaultPdfUrl ? {
        fileUrl: defaultPdfUrl,
        initialUrl: buildLocalPdfUrl(resolveApiUrl(defaultPdfUrl), initialViewerPage),
        manual: false,
      } : null;
    });
  }, [defaultPdfUrl, dropboxUrl, finderFiles, initialViewerPage, initialWorkResolved]);

  const selectPdf = useCallback((fileUrl: string, page = initialViewerPage) => {
    if (!initialWorkResolved) return;
    const initialUrl = buildLocalPdfUrl(resolveApiUrl(fileUrl), page);
    setViewer((current) => current?.fileUrl === fileUrl && current.manual && current.initialUrl === initialUrl
      ? current : { fileUrl, initialUrl, manual: true });
    setIsFinderDropdownOpen(false);
  }, [initialViewerPage, initialWorkResolved]);

  const toggleFinderFiles = useCallback(() => {
    setIsFinderDropdownOpen((open) => !open);
  }, []);

  const displayQuotes = useMemo(
    () => (work?.quotes || []).filter((q: Quote) => q.quote.trim().length > 0),
    [work?.quotes],
  );

  return {
    work,
    loading,
    loadError,
    actionError,
    read,
    liked,
    shelved,
    isSavingProgress,
    viewerInitialUrl: viewer?.initialUrl,
    viewerPending: !initialWorkResolved,
    selectedPdfUrl: viewer?.fileUrl,
    dropboxUrl,
    isFinderDropdownOpen,
    finderFiles,
    isActionDrawerOpen,
    rating,
    displayQuotes,
    fetchData,
    toggleActionDrawer,
    closeActionDrawer,
    toggleAction,
    setWorkRating,
    saveProgressPage,
    toggleFinderFiles,
    selectPdf,
  };
}
