import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type React from "react";

import type { Quote, Work } from "../types";
import {
  buildLocalPdfUrl,
  fetchWorkById,
  saveProgress,
  updateWorkAction,
  updateWorkRating,
  type DetailToggleAction,
} from "../services/detailPageService";
import { resolveApiUrl } from "../utils/APIClient";
import { showToast } from "../utils/toast";

interface UseDetailPageOptions {
  workId: string;
  initialWork?: Work;
}

const DICTIONARY_PASTE_PATTERN = /^[\p{L}\p{M}\s]+$/u;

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

function openQuoteFromPastedText(
  pastedText: string,
  options: {
    setIsAddQuoteModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setAddQuoteWithTool: React.Dispatch<
      React.SetStateAction<{ quote: string }>
    >;
  },
) {
  const normalizedInput = pastedText.trim();
  if (!normalizedInput) {
    return false;
  }

  let cleanedText = normalizedInput.replace(/-\r?\n/g, "");
  cleanedText = cleanedText
    .split(/\r?\n\s*\r?\n/)
    .map((paragraph) => paragraph.replace(/\r?\n/g, " "))
    .join("\n\n");
  cleanedText = cleanedText.replace(/ {2,}/g, " ");
  const normalizedText = cleanedText.replace(/\s+/g, " ").trim();

  if (normalizedText && DICTIONARY_PASTE_PATTERN.test(normalizedText)) {
    return false;
  }

  options.setIsAddQuoteModalOpen(true);
  options.setAddQuoteWithTool({ quote: cleanedText });

  return true;
}

export function useDetailPage({ workId, initialWork }: UseDetailPageOptions) {
  const [work, setWork] = useState<Work | null>(initialWork || null);
  const [loading, setLoading] = useState(!initialWork);
  const [read, setRead] = useState(!!initialWork?.read);
  const [liked, setLiked] = useState(!!initialWork?.liked);
  const [shelved, setShelved] = useState(!!initialWork?.shelved);
  const [rating, setRating] = useState(initialWork?.rating || 0);
  const [hoverRating, setHoverRating] = useState(0);
  const [isAddQuoteModalOpen, setIsAddQuoteModalOpen] = useState(false);
  const [addQuoteWithTool, setAddQuoteWithTool] = useState<{
    quote: string;
  }>({ quote: "" });
  const [isSavingProgress, setIsSavingProgress] = useState(false);
  const [viewer, setViewer] = useState<{
    fileUrl: string;
    initialUrl: string;
    manual: boolean;
  } | null>(null);
  const [isFinderDropdownOpen, setIsFinderDropdownOpen] = useState(false);
  const [isActionDrawerOpen, setIsActionDrawerOpen] = useState(false);
  const workRef = useRef(work);

  useEffect(() => {
    workRef.current = work;
  }, [work]);

  useEffect(() => {
    if (!initialWork || initialWork.id !== workId) return;

    setWork(initialWork);
    setLoading(false);
    setRead(!!initialWork.read);
    setLiked(!!initialWork.liked);
    setShelved(!!initialWork.shelved);
    setRating(initialWork.rating || 0);
    setHoverRating(0);
  }, [initialWork, workId]);

  const fetchData = useCallback(async () => {
    if (!workId) return;

    if (!workRef.current) {
      setLoading(true);
    }

    try {
      const loadedWork = await fetchWorkById(workId);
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
      console.error("Failed to fetch work:", err);
      showToast("Failed to load this work.", { tone: "error" });
      setLoading(false);
    }
  }, [workId]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  const handleGlobalPaste = useCallback((e: ClipboardEvent) => {
    const target = e.target as HTMLElement;
    if (
      target?.tagName === "INPUT" ||
      target?.tagName === "TEXTAREA" ||
      target?.isContentEditable
    ) {
      return;
    }
    e.preventDefault();

    void openQuoteFromPastedText(e.clipboardData?.getData("text/plain") || "", {
      setIsAddQuoteModalOpen,
      setAddQuoteWithTool,
    });
  }, []);

  useEffect(() => {
    window.addEventListener("paste", handleGlobalPaste);
    return () => window.removeEventListener("paste", handleGlobalPaste);
  }, [handleGlobalPaste]);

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
      const current =
        action === "read" ? read : action === "liked" ? liked : shelved;
      const newValue = !current;

      if (action === "read") setRead(newValue);
      if (action === "liked") setLiked(newValue);
      if (action === "shelved") setShelved(newValue);

      updateWorkAction(workId, action, newValue).catch((err) => {
        console.error("Failed to update action:", err);
        showToast(
          err instanceof Error ? err.message : "Failed to update action.",
          { tone: "error" },
        );
      });
    },
    [liked, read, shelved, workId],
  );

  const handleStarMouseMove = useCallback(
    (e: React.MouseEvent<Element>, starIndex: number) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const newHoverRating = x < 12 ? starIndex * 2 - 1 : starIndex * 2;

      if (hoverRating !== newHoverRating) {
        setHoverRating(newHoverRating);
      }
    },
    [hoverRating],
  );

  const handleStarClick = useCallback(() => {
    const newRating = hoverRating;
    setRating(newRating);

    updateWorkRating(workId, newRating).catch((err) => {
      console.error("Failed to update rating:", err);
      showToast(
        err instanceof Error ? err.message : "Failed to update rating.",
        { tone: "error" },
      );
    });
  }, [hoverRating, workId]);

  const saveProgressPage = useCallback(
    async (pageNumber: number) => {
      const normalizedPageNumber = Math.trunc(pageNumber);

      if (
        !Number.isInteger(normalizedPageNumber) ||
        normalizedPageNumber <= 0
      ) {
        showToast("Please enter a valid page number.", { tone: "error" });
        return false;
      }

      if (work?.page_count && normalizedPageNumber > work.page_count) {
        showToast(`Page number cannot exceed ${work.page_count}.`, {
          tone: "error",
        });
        return false;
      }

      setIsSavingProgress(true);

      try {
        const data = await saveProgress(workId, {
          note: "",
          pageNumber: normalizedPageNumber,
        }, work?.page_count);

        if (!data.success) {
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
        showToast(
          err instanceof Error ? err.message : "Failed to save progress.",
          { tone: "error" },
        );
        return false;
      } finally {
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
  const defaultPdfUrl = finderFiles[0]?.url ?? dropboxUrl;
  const currentPage = work?.current_page;

  useLayoutEffect(() => {
    setViewer((current) => {
      if (current?.fileUrl === defaultPdfUrl || (current?.manual && (
        current.fileUrl === dropboxUrl || finderFiles.some(({ url }) => url === current.fileUrl)
      ))) return current;
      return defaultPdfUrl ? {
        fileUrl: defaultPdfUrl,
        initialUrl: buildLocalPdfUrl(resolveApiUrl(defaultPdfUrl), currentPage),
        manual: false,
      } : null;
    });
  }, [currentPage, defaultPdfUrl, dropboxUrl, finderFiles]);

  const selectPdf = useCallback((fileUrl: string) => {
    setViewer((current) => current?.fileUrl === fileUrl && current.manual ? current : {
      fileUrl,
      initialUrl: buildLocalPdfUrl(resolveApiUrl(fileUrl), currentPage),
      manual: true,
    });
    setIsFinderDropdownOpen(false);
  }, [currentPage]);

  const toggleFinderFiles = useCallback(() => {
    setIsFinderDropdownOpen((open) => !open);
  }, []);

  const displayRating = hoverRating > 0 ? hoverRating : rating;
  const displayQuotes = useMemo(
    () => (work?.quotes || []).filter((q: Quote) => q.quote.trim().length > 0),
    [work?.quotes],
  );

  return {
    work,
    loading,
    read,
    liked,
    shelved,
    hoverRating,
    isAddQuoteModalOpen,
    addQuoteWithTool,
    isSavingProgress,
    viewerInitialUrl: viewer?.initialUrl,
    selectedPdfUrl: viewer?.fileUrl,
    dropboxUrl,
    isFinderDropdownOpen,
    finderFiles,
    isActionDrawerOpen,
    displayRating,
    displayQuotes,
    fetchData,
    toggleActionDrawer,
    closeActionDrawer,
    toggleAction,
    handleStarMouseMove,
    handleStarClick,
    setHoverRating,
    saveProgressPage,
    toggleFinderFiles,
    selectPdf,
  };
}
