import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { CatalogueFileDetails, Quote, Work } from "../types";
import { useAuth } from "../components/AuthContext";
import {
  buildLocalPdfUrl,
  fetchWorkById,
  saveProgress,
  removeProgressBookmark,
  updateWorkAction,
  updateWorkRating,
  type DetailToggleAction,
} from "../services/detailPageService";
import { AUTHOR_CHANGED_EVENT } from "../services/authorsService";
import { request, resolveApiUrl } from "../utils/APIClient";

import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

interface UseDetailPageOptions {
  workId: string;
  initialWork?: Work;
  initialPage?: number | null;
  initialSourcePdf?: string | null;
  initialAssociationId?: string | null;
}

export function useDetailPage({ workId, initialWork, initialPage, initialSourcePdf, initialAssociationId }: UseDetailPageOptions) {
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
    associationId: string;
    initialUrl: string;
  } | null>(null);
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

  // Refresh the authoritative contributor projection without remounting the
  // Reader. fetchData retains the selected document when its identity matches.
  useEffect(() => {
    const refreshAuthors = () => { void fetchData(); };
    window.addEventListener(AUTHOR_CHANGED_EVENT, refreshAuthors);
    return () => window.removeEventListener(AUTHOR_CHANGED_EVENT, refreshAuthors);
  }, [fetchData]);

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

  const finderFiles = useMemo(() => (work?.file_associations ?? []).flatMap(file => {
    const url = work?.files?.[file.filename];
    return url ? [{ ...file, url, label: file.filename }] : [];
  }).sort((a, b) => (a.volume_index ?? Infinity) - (b.volume_index ?? Infinity) || (a.part_index ?? 0) - (b.part_index ?? 0) || a.filename.localeCompare(b.filename, undefined, { numeric: true }) || a.page_start - b.page_start), [work?.files, work?.file_associations]);
  const selectedFile = finderFiles.find(file => file.id === viewer?.associationId);
  const saved = selectedFile && work?.file_progress?.[selectedFile.id];
  const [documentLength, setDocumentLength] = useState<{ key: string; count: number }>();
  const viewerIdentity = JSON.stringify([viewer?.associationId, viewer?.initialUrl]);
  const pdfLength = documentLength?.key === viewerIdentity ? documentLength.count : undefined;
  const reportPdfPageCount = useCallback((count: number) => {
    if (Number.isSafeInteger(count) && count > 0) setDocumentLength(previous => previous?.key === viewerIdentity && previous.count === count ? previous : { key: viewerIdentity, count });
  }, [viewerIdentity]);
  const firstPage = selectedFile?.page_start ?? 1;
  const progressEnd = selectedFile ? Math.min(selectedFile.page_end ?? (pdfLength === undefined ? saved?.page_count ?? Infinity : Infinity), pdfLength ?? Infinity) : 0;
  const progressPageCount = Number.isFinite(progressEnd) && progressEnd >= firstPage ? progressEnd : 0;
  const savedPage = saved && saved.current_page >= firstPage && saved.current_page <= (progressPageCount || Infinity) ? saved.current_page : 0;
  const canUsePdfPage = useCallback((page: number, length?: number) => Boolean(selectedFile && Number.isSafeInteger(page) && page >= selectedFile.page_start && page <= Math.min(selectedFile.page_end ?? Infinity, length ?? pdfLength ?? Infinity)), [selectedFile, pdfLength]);

  const saveProgressPage = useCallback(async (pageNumber: number, actualCount?: number) => {
    if (savingProgress.current || !selectedFile || !active.current || localStorage.getItem("token") !== token) return false;
    const length = actualCount ?? pdfLength;
    const end = Math.min(selectedFile.page_end ?? (length === undefined ? saved?.page_count ?? Infinity : Infinity), length ?? Infinity);
    if (!Number.isSafeInteger(end) || !canUsePdfPage(pageNumber, end)) {
      setActionError("Enter a valid page within the current PDF’s reading range.");
      return false;
    }
    setActionError("");
    savingProgress.current = true;
    setIsSavingProgress(true);
    try {
      const data = await saveProgress(workId, { note: "", pageNumber, associationId: selectedFile.id,
        pdfPageCount: length ?? (selectedFile.page_end == null ? end : undefined) }, end, (work?.file_associations?.length ?? 0) === 1);
      if (!data.success || data.association_id !== selectedFile.id) throw new Error("Couldn’t save file progress.");
      if (!active.current || localStorage.getItem("token") !== token) return true;
      setWork(prev => prev ? { ...prev, current_page: pageNumber, progress_association_id: selectedFile.id,
        progress_saved_at: data.progress_saved_at,
        ...(prev.file_bookmarks !== undefined ? { file_bookmarks: { ...prev.file_bookmarks,
          [selectedFile.id]: [...new Set([...(prev.file_bookmarks[selectedFile.id] ?? []), pageNumber])].sort((a, b) => a - b) } } : {}),
        file_progress: { ...prev.file_progress, [selectedFile.id]: {
          current_page: pageNumber, page_count: data.page_count ?? end, created_at: data.progress_saved_at ?? new Date().toISOString(),
        } } } : prev);
      setRead(!!data.read);
      setShelved(false);
      void fetchData();
      return true;
    } catch (err) {
      if (active.current) setActionError(err instanceof Error ? err.message : "Couldn’t save reading progress.");
      return false;
    } finally {
      savingProgress.current = false;
      if (active.current) setIsSavingProgress(false);
    }
  }, [selectedFile, pdfLength, saved?.page_count, canUsePdfPage, workId, work?.file_associations?.length, token, fetchData]);

  const removeBookmarkPage = useCallback(async (pageNumber: number) => {
    if (savingProgress.current || !selectedFile || !active.current || localStorage.getItem("token") !== token || !canUsePdfPage(pageNumber)) return false;
    savingProgress.current = true;
    setIsSavingProgress(true);
    setActionError("");
    try {
      await removeProgressBookmark(workId, selectedFile.id, pageNumber);
      if (!active.current || localStorage.getItem("token") !== token) return true;
      setWork(prev => prev ? { ...prev, file_bookmarks: { ...prev.file_bookmarks,
        [selectedFile.id]: (prev.file_bookmarks?.[selectedFile.id] ?? []).filter(page => page !== pageNumber) } } : prev);
      void fetchData();
      return true;
    } catch (error) {
      if (active.current) setActionError(error instanceof Error ? error.message : "Couldn’t remove bookmark.");
      return false;
    } finally {
      savingProgress.current = false;
      if (active.current) setIsSavingProgress(false);
    }
  }, [selectedFile, workId, token, canUsePdfPage, fetchData]);

  const pageForFile = useCallback((file: typeof finderFiles[number], explicit?: number | null) => {
    const fits = (page?: number | null) => typeof page === "number" && Number.isSafeInteger(page) && page >= file.page_start && page <= (file.page_end ?? Infinity);
    const bookmark = work?.file_progress?.[file.id]?.current_page;
    return fits(explicit) ? explicit! : fits(bookmark) ? bookmark! : file.page_start;
  }, [work?.file_progress]);
  const quoteFiles = initialSourcePdf ? finderFiles.filter(file => file.filename === initialSourcePdf && (initialPage == null || initialPage >= file.page_start && initialPage <= (file.page_end ?? Infinity))) : [];
  const quoteFile = initialAssociationId ? finderFiles.find(file => file.id === initialAssociationId)
    : quoteFiles.length === 1 ? quoteFiles[0] : undefined;
  const recentFile = finderFiles.filter(file => {
    const bookmark = work?.file_progress?.[file.id];
    return bookmark && bookmark.current_page >= file.page_start && bookmark.current_page <= (file.page_end ?? Infinity);
  }).sort((a, b) => (work?.file_progress?.[b.id]?.created_at ?? "").localeCompare(work?.file_progress?.[a.id]?.created_at ?? ""))[0];
  const defaultFile = initialAssociationId ? quoteFile : quoteFile ?? recentFile ?? finderFiles[0];
  const defaultId = defaultFile?.id;
  useLayoutEffect(() => {
    if (!initialWorkResolved) return;
    setViewer(current => {
      if (current && finderFiles.some(file => file.id === current.associationId && file.url === current.fileUrl)) return current;
      if (!defaultFile) return null;
      const page = pageForFile(defaultFile, (initialAssociationId || initialSourcePdf) && !quoteFile ? null : initialPage);
      return { associationId: defaultFile.id, fileUrl: defaultFile.url, initialUrl: buildLocalPdfUrl(resolveApiUrl(defaultFile.url), page) };
    });
  }, [defaultId, defaultFile, finderFiles, initialWorkResolved, pageForFile, initialPage, initialAssociationId, initialSourcePdf, quoteFile]);

  const selectPdf = useCallback((associationId: string, page?: number) => {
    if (!initialWorkResolved) return false;
    const file = finderFiles.find(entry => entry.id === associationId);
    if (!file || (page !== undefined && (!Number.isSafeInteger(page) || page < file.page_start || page > (file.page_end ?? Infinity)))) return false;
    const initialUrl = buildLocalPdfUrl(resolveApiUrl(file.url), pageForFile(file, page));
    setViewer(current => current?.associationId === file.id && current.initialUrl === initialUrl ? current : { associationId: file.id, fileUrl: file.url, initialUrl });
    return true;
  }, [finderFiles, initialWorkResolved, pageForFile]);

  const setPageOne = async (page: number | null) => {
    const file = selectedFile;
    const details = work?.file_details;
    if (!file || !details || !active.current || localStorage.getItem("token") !== token) throw new Error("File Info is unavailable.");
    const start = page ?? 1;
    if (!Number.isSafeInteger(start) || start < 1 || (file.page_end != null && start > file.page_end)) throw new Error("Page One must be within the file’s reading range end.");
    const response = await request(`/api/works/${encodeURIComponent(workId)}/file-details`, {
      method: "PUT", body: JSON.stringify({ expectedVersion: details.version, files: [{ id: file.id,
        page_start: start, page_end: file.page_end, page_one_marked: page === null ? 0 : 1,
        edition: file.edition, volume_index: file.volume_index, part_index: file.part_index }] }),
    });
    const result = await readJsonSafe<{ version: string | null; files?: CatalogueFileDetails[]; fileVersions?: Record<string, string | null>; fileDocumentVersions?: Record<string, string> }>(response);
    if (!response.ok || !result?.files) throw new Error(getApiErrorMessage(result, "Couldn’t update Page One."));
    if (!active.current || localStorage.getItem("token") !== token) return;
    const files = result.files;
    setWork(current => current && current.id === workId ? { ...current,
      file_associations: files, file_details: { version: result.version, files },
      file_versions: { ...current.file_versions, ...result.fileVersions },
      file_document_versions: { ...current.file_document_versions, ...result.fileDocumentVersions },
    } : current);
    window.dispatchEvent(new Event("plato-catalogue-changed"));
    void fetchData();
  };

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
    selectedFile, savedPage, firstPage, progressPageCount, reportPdfPageCount, canUsePdfPage,
    finderFiles,
    rating,
    displayQuotes,
    fetchData,
    toggleAction,
    setWorkRating,
    saveProgressPage,
    removeBookmarkPage,
    selectPdf, setPageOne,
  };
}
