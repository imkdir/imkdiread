import { acquireMutationResources, hostedFiles } from "../application/mutationAdmission";
import { restoreHostedUploadAdmission } from "../services/hostedUploadRecovery";
import { isCurrentAccountScope } from "../application/accountScope";
import type { CatalogueFileDetails } from "../application/catalogueRecords";
import { containsReadingPage, hostedReadingRange, isReadingRange, readerProgressRange } from "../../../shared/readingRange.mjs";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePdfPageCount } from "./usePdfPageCount";
import type { Quote, Work } from "../types";
import { useAuth } from "../components/AuthContext";
import {
  buildLocalPdfUrl,
  fetchWorkById,
  recordGuestReaderOpened,
  saveProgress,
  removeProgressBookmark,
  updateWorkAction,
  updateWorkRating,
  type DetailToggleAction,
} from "../services/detailPageService";
import { QueryLifecycle } from "../application/queryLifecycle";
import { invalidateQueries, queryRevision } from "../application/queryInvalidation";
import { requestBody, resolveApiUrl } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

interface UseDetailPageOptions {
  workId: string;
  initialWork?: Work;
  initialPage?: number | null;
  initialSourcePdf?: string | null;
  initialAssociationId?: string | null;
  probePdfForProgress?: boolean;
}

export function useDetailPage({ workId, initialWork, initialPage, initialSourcePdf, initialAssociationId, probePdfForProgress }: UseDetailPageOptions) {
  const { scope } = useAuth();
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
  const openedReader = useRef<{ scope: typeof scope; workId: string } | undefined>(undefined);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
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

  const workOwner = useMemo(() => {
    let admitted = false;
    const query = new QueryLifecycle<Work | null>({
      scope, key: JSON.stringify(["reader", workId]), isActive: () => admitted && active.current,
      retrieve: signal => fetchWorkById(workId, signal, workRef.current?.id === workId ? 45_000 : undefined),
      publish: loadedWork => {
        setInitialWorkResolved(true);
        setWork(loadedWork);
        setLoading(false);
        if (!loadedWork) return;
        if (openedReader.current?.scope !== scope || openedReader.current.workId !== workId) {
          recordGuestReaderOpened(scope, workId);
          openedReader.current = { scope, workId };
        }
        setRead(!!loadedWork.read);
        setLiked(!!loadedWork.liked);
        setShelved(!!loadedWork.shelved);
        setRating(loadedWork.rating || 0);
      },
      publishError: err => {
        console.error("Failed to fetch work:", err);
        const retainingWork = workRef.current?.id === workId;
        setLoadError(retainingWork ? "Couldn’t refresh Work Info. The reader is showing the last loaded version." : err instanceof Error ? err.message : "Couldn’t load book.");
        setLoading(false);
      },
    });
    return { query, get active() { return admitted; }, activate() { admitted = true; }, retire() { admitted = false; query.cancel(); } };
  }, [workId, scope]);

  const fetchData = useCallback(() => {
    if (!workId || !workOwner.active || !active.current || !isCurrentAccountScope(scope)) return Promise.resolve();
    setLoadError("");
    if (!workRef.current) setLoading(true);
    return workOwner.query.refresh();
  }, [workId, scope, workOwner]);

  useLayoutEffect(() => {
    workOwner.activate();
    void fetchData();
    return () => workOwner.retire();
  }, [fetchData, workOwner]);

  // Contributor mutations affect the reader projection, but not its document
  // identity. Explicit editor and quote callbacks still refresh their reader.
  useEffect(() => queryRevision(scope, "readerWork").subscribe(() => { void fetchData(); }), [scope, fetchData]);
  useEffect(() => queryRevision(scope, "readerContributors").subscribe(() => { void fetchData(); }), [scope, fetchData]);
  useEffect(() => queryRevision(scope, "readerQuotes").subscribe(() => { void fetchData(); }), [scope, fetchData]);

  const toggleAction = useCallback(
    (action: DetailToggleAction) => {
      if (!isCurrentAccountScope(scope)) return;
      setActionError("");
      const current =
        action === "read" ? read : action === "liked" ? liked : shelved;
      const newValue = !current;

      if (action === "read") setRead(newValue);
      if (action === "liked") setLiked(newValue);
      if (action === "shelved") setShelved(newValue);

      updateWorkAction(workId, action, newValue).catch((err) => {
        if (!isCurrentAccountScope(scope)) return;
        console.error("Failed to update action:", err);
        setActionError(err instanceof Error ? err.message : "Couldn’t update book.");
        void fetchData();
      });
    },
    [fetchData, liked, read, shelved, workId, scope],
  );

  const setWorkRating = useCallback((newRating: number) => {
    if (!isCurrentAccountScope(scope)) return;
    setActionError("");
    setRating(newRating);

    updateWorkRating(workId, newRating).catch((err) => {
      if (!isCurrentAccountScope(scope)) return;
      console.error("Failed to update rating:", err);
      setActionError(err instanceof Error ? err.message : "Couldn’t update rating.");
      void fetchData();
    });
  }, [fetchData, workId, scope]);

  const finderFiles = useMemo(() => (work?.file_associations ?? []).flatMap(file => {
    const url = work?.files?.[file.filename];
    return url ? [{ ...file, url, label: file.filename }] : [];
  }).sort((a, b) => (a.volume_index ?? Infinity) - (b.volume_index ?? Infinity) || (a.part_index ?? 0) - (b.part_index ?? 0) || a.filename.localeCompare(b.filename, undefined, { numeric: true }) || a.page_start - b.page_start), [work?.files, work?.file_associations]);
  const selectedFile = finderFiles.find(file => file.id === viewer?.associationId);
  const saved = selectedFile && work?.file_progress?.[selectedFile.id];
  const [documentLength, setDocumentLength] = useState<{ key: string; count: number }>();
  const revision = selectedFile ? work?.file_document_versions?.[selectedFile.filename] ?? work?.file_versions?.[selectedFile.filename] ?? undefined : undefined;
  const viewerIdentity = JSON.stringify([selectedFile?.id, selectedFile?.url, revision]);
  const knownLength = documentLength?.key === viewerIdentity ? documentLength.count : undefined;
  // The native PDF frame does not report its length; borrow the same document
  // used by the other reader surfaces only when Work Info needs it.
  const probedLength = usePdfPageCount(probePdfForProgress && knownLength === undefined ? selectedFile?.url : undefined, revision).pageCount;
  const pdfLength = knownLength ?? probedLength;
  const reportPdfPageCount = useCallback((count: number) => {
    if (Number.isSafeInteger(count) && count > 0) setDocumentLength(previous => previous?.key === viewerIdentity && previous.count === count ? previous : { key: viewerIdentity, count });
  }, [viewerIdentity]);
  const firstPage = selectedFile?.page_start ?? 1;
  const progressRange = useMemo(() => selectedFile && pdfLength !== undefined ? readerProgressRange(hostedReadingRange(selectedFile), pdfLength) : undefined, [selectedFile, pdfLength]);
  const progressEnd = progressRange?.end ?? 0;
  const savedPage = saved && selectedFile && containsReadingPage(progressRange ?? hostedReadingRange(selectedFile), saved.current_page) && saved.current_page <= (pdfLength ?? Infinity) ? saved.current_page : 0;
  const canUsePdfPage = useCallback((page: number, length?: number) => Boolean(selectedFile && containsReadingPage(hostedReadingRange(selectedFile), page) && page <= (length ?? pdfLength ?? Infinity)), [selectedFile, pdfLength]);

  const saveProgressPage = useCallback(async (pageNumber: number) => {
    if (savingProgress.current || !selectedFile || !active.current || !isCurrentAccountScope(scope)) return false;
    const end = progressRange?.end;
    if (!progressRange || end === undefined || !containsReadingPage(progressRange, pageNumber) || pageNumber > (pdfLength ?? Infinity)) {
      setActionError("Enter a valid page within the file’s reading range.");
      return false;
    }
    setActionError("");
    savingProgress.current = true;
    setIsSavingProgress(true);
    try {
      const data = await saveProgress(workId, { note: "", pageNumber, associationId: selectedFile.id }, progressRange, (work?.file_associations?.length ?? 0) === 1);
      if (!data.success || data.association_id !== selectedFile.id) throw new Error("Couldn’t save file progress.");
      if (!active.current || !isCurrentAccountScope(scope)) return true;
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
      if (active.current && isCurrentAccountScope(scope)) setActionError(err instanceof Error ? err.message : "Couldn’t save reading progress.");
      return false;
    } finally {
      savingProgress.current = false;
      if (active.current && isCurrentAccountScope(scope)) setIsSavingProgress(false);
    }
  }, [selectedFile, progressRange, pdfLength, workId, work?.file_associations?.length, scope, fetchData]);

  const removeBookmarkPage = useCallback(async (pageNumber: number) => {
    if (savingProgress.current || !selectedFile || !active.current || !isCurrentAccountScope(scope) || !containsReadingPage(hostedReadingRange(selectedFile), pageNumber)) return false;
    savingProgress.current = true;
    setIsSavingProgress(true);
    setActionError("");
    try {
      await removeProgressBookmark(workId, selectedFile.id, pageNumber);
      if (!active.current || !isCurrentAccountScope(scope)) return true;
      setWork(prev => prev ? { ...prev, file_bookmarks: { ...prev.file_bookmarks,
        [selectedFile.id]: (prev.file_bookmarks?.[selectedFile.id] ?? []).filter(page => page !== pageNumber) } } : prev);
      void fetchData();
      return true;
    } catch (error) {
      if (active.current && isCurrentAccountScope(scope)) setActionError(error instanceof Error ? error.message : "Couldn’t remove bookmark.");
      return false;
    } finally {
      savingProgress.current = false;
      if (active.current && isCurrentAccountScope(scope)) setIsSavingProgress(false);
    }
  }, [selectedFile, workId, scope, fetchData]);

  const pageForFile = useCallback((file: typeof finderFiles[number], explicit?: number | null) => {
    const fits = (page?: number | null) => containsReadingPage(hostedReadingRange(file), page);
    const bookmark = work?.file_progress?.[file.id]?.current_page;
    return fits(explicit) ? explicit! : fits(bookmark) ? bookmark! : file.page_start;
  }, [work?.file_progress]);
  const quoteFiles = initialSourcePdf ? finderFiles.filter(file => file.filename === initialSourcePdf && (initialPage == null || containsReadingPage(hostedReadingRange(file), initialPage))) : [];
  const quoteFile = initialAssociationId ? finderFiles.find(file => file.id === initialAssociationId)
    : quoteFiles.length === 1 ? quoteFiles[0] : undefined;
  const recentFile = finderFiles.filter(file => {
    const bookmark = work?.file_progress?.[file.id];
    return bookmark && containsReadingPage(hostedReadingRange(file), bookmark.current_page);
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
    if (!file || (page !== undefined && !containsReadingPage(hostedReadingRange(file), page))) return false;
    const initialUrl = buildLocalPdfUrl(resolveApiUrl(file.url), pageForFile(file, page));
    setViewer(current => current?.associationId === file.id && current.initialUrl === initialUrl ? current : { associationId: file.id, fileUrl: file.url, initialUrl });
    return true;
  }, [finderFiles, initialWorkResolved, pageForFile]);

  const setPageOne = async (page: number | null) => {
    const file = selectedFile;
    const details = work?.file_details;
    if (!file || !details || !active.current || !isCurrentAccountScope(scope)) throw new Error("File Info is unavailable.");
    const start = page ?? 1;
    if (!isReadingRange({ start, end: file.page_end })) throw new Error("Page One must be within the file’s reading range end.");
    restoreHostedUploadAdmission(scope, workId);
    const release = acquireMutationResources(scope, [hostedFiles(workId)]);
    if (!release) throw new Error("Another file change is in progress or awaiting recovery.");
    try {
      const result = await requestBody(`/api/works/${encodeURIComponent(workId)}/file-details`, {
        method: "PUT", signal: scope.signal, body: JSON.stringify({ expectedVersion: details.version, files: [{ id: file.id,
          page_start: start, page_end: file.page_end, page_one_marked: page === null ? 0 : 1,
          edition: file.edition, volume_index: file.volume_index, part_index: file.part_index }] }),
      }, async response => {
        const data = await readJsonSafe<{ version: string | null; files?: CatalogueFileDetails[]; fileVersions?: Record<string, string | null>; fileDocumentVersions?: Record<string, string> }>(response);
        if (!response.ok || !Array.isArray(data?.files)) throw new Error(getApiErrorMessage(data, "Couldn’t update Page One."));
        return { ...data, files: data.files };
      });
      if (!active.current || !isCurrentAccountScope(scope)) return;
      const files = result.files;
      setWork(current => current && current.id === workId ? { ...current,
        file_associations: files, file_details: { version: result.version, files },
        file_versions: { ...current.file_versions, ...result.fileVersions },
        file_document_versions: { ...current.file_document_versions, ...result.fileDocumentVersions },
      } : current);
    } finally {
      release();
      invalidateQueries(scope, "workMetadata");
    }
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
    selectedFile, savedPage, firstPage, progressEnd, reportPdfPageCount, canUsePdfPage,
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
