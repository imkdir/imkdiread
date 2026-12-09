import { usePersonalImage } from "../hooks/usePersonalImage";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { request, resolveApiUrl } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { SkeletonBlock, SkeletonLine, SkeletonStatus, PanelBody, PanelButton, PanelHeader, PanelIssue, PanelLayout, PanelSurface, SlidePanel } from "../ui/panel";
import { AppIcon } from "./AppIcon";
import { onlineSources, orderedDictionarySources, dictionarySourceEnabled } from "../services/dictionarySources";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import { useAuth } from "./AuthContext";
import { useOnlineDictionaryLookup, type OnlineProvider, type WordData } from "../hooks/useOnlineDictionaryLookup";
import { useSoftScrollEdges } from "../ui/scroll/useSoftScrollEdges";
import "./DictionaryDrawer.css";

const dictionaryScrollEdges = { body: ".imported-dictionary__definition, :scope > .imported-dictionary__document", top: ".imported-dictionary__saved-sources", bareEdges: true, externalMetrics: true };

interface Appendix {
  name: string;
  file?: string;
  children?: Appendix[];
}

interface DictionaryVolume {
  id: string;
  name: string;
  browserUrl: string;
  iconUrl: string | null;
  appendices: Appendix[];
}

interface DictionaryEntry {
  word: string;
  file: string;
}

interface DictionaryMatch {
  id: string;
  browserUrl: string;
  entries: DictionaryEntry[];
}

interface LookupResponse {
  matches: DictionaryMatch[];
  unavailable: string[];
}

interface SavedWord {
  id: number;
  word: string;
  word_data: WordData | null;
}

function onlineSourceName(data: WordData | null) {
  // Older Gemini bookmarks stored a lore note without a provider identifier.
  const provider = data?.provider ?? (data?.context?.text || data?.lore_note?.trim() ? "gemini" : undefined);
  return onlineSources.find(({ id }) => id === provider)?.name ?? "Saved definition";
}

type OnlineSelection = { workId: string; query: string; provider: OnlineProvider };

interface BookVocabulary {
  book: { title: string; coverUrl: string | null };
  vocabularies: SavedWord[];
}

const BOOK_SOURCE = "book-vocabulary";
const ENTRY_FILE = /^\d{6}\.xhtml$/;
const APPENDIX_FILE = /^(?:appendix|appendix-lists|usage)\/.+\.x?html$/i;

type DictionaryPage = { file: string; word?: string };

function displayWord(word: string) {
  return word.replace(/[·|]/g, "");
}

function SourceCover({ url }: { url?: string | null }) {
  const image = usePersonalImage(url || undefined);
  return image
    ? <img src={image} alt="" />
    : <AppIcon name="dictionary" size={18} />;
}

function DictionaryDetail({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useSoftScrollEdges(ref, dictionaryScrollEdges);
  return <div className="imported-dictionary__detail" ref={ref}>{children}</div>;
}

function VocabularyDefinition({ word, data }: { word: string; data: WordData | null }) {
  const context = data?.context?.text?.trim() || data?.lore_note?.trim();
  return (
    <article className="imported-dictionary__definition">
      <h2>{data?.word || word}</h2>
      {data?.phonetic && <p>{data.phonetic}</p>}
      {data?.meanings?.map(({ partOfSpeech, definitions }, index) => (
        <section key={index}>
          {partOfSpeech && <h3>{partOfSpeech}</h3>}
          <ol>
            {definitions.map(({ definition }, position) => <li key={position}>{definition}</li>)}
          </ol>
        </section>
      ))}
      {context && (
        <details className="imported-dictionary__context">
          <summary>Context <span>Literary and cultural background</span></summary>
          <p>{context}</p>
        </details>
      )}
    </article>
  );
}

function firstAppendix(nodes: Appendix[]): string | undefined {
  for (const node of nodes) {
    const file = node.file ?? firstAppendix(node.children ?? []);
    if (file) return file;
  }
}

function AppendixList({
  nodes,
  selectedFile,
  onSelect,
}: {
  nodes: Appendix[];
  selectedFile: string | undefined;
  onSelect: (file: string) => void;
}) {
  return (
    <ul className="imported-dictionary__appendices">
      {nodes.map(({ file, name, children }, index) => (
        <li key={file ?? index}>
          {children?.length ? (
            <>
              <div className="imported-dictionary__appendix-group">{name}</div>
              <AppendixList nodes={children} selectedFile={selectedFile} onSelect={onSelect} />
            </>
          ) : file ? (
            <button
              type="button"
              aria-current={selectedFile === file ? "true" : undefined}
              onClick={() => onSelect(file)}
            >
              {name}
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

interface DictionaryDocumentTarget {
  id: string;
  src: string;
  title: string;
  isPdf: boolean;
  browserUrl?: string;
}

function DictionaryDocument({ target, onPage }: {
  target: DictionaryDocumentTarget;
  onPage?: (page: DictionaryPage) => void;
}) {
  const [visible, setVisible] = useState<DictionaryDocumentTarget>();
  const frames = visible && visible.id !== target.id ? [visible, target] : [target];

  return (
    <div className="imported-dictionary__document" data-pdf={target.isPdf || undefined}>
      {frames.map((frame) => (
        <DictionaryFrame
          key={frame.id}
          target={frame}
          visible={visible?.id === frame.id}
          onReady={frame.id === target.id ? () => setVisible(frame) : undefined}
          onPage={frame.id === target.id ? onPage : undefined}
        />
      ))}
    </div>
  );
}

function DictionaryFrame({ target, visible, onReady, onPage }: {
  target: DictionaryDocumentTarget;
  visible: boolean;
  onReady?: () => void;
  onPage?: (page: DictionaryPage) => void;
}) {
  const { src, title, isPdf, browserUrl } = target;
  const frameRef = useRef<HTMLIFrameElement>(null);
  useLayoutEffect(() => {
    if (isPdf || !visible) return;
    const frame = frameRef.current;
    const owner = frame?.closest<HTMLElement>(".imported-dictionary__document");
    if (!frame || !owner) return;
    const receive = (event: MessageEvent) => {
      const data = event.data;
      if (event.source !== frame.contentWindow || event.origin !== "null" || data?.type !== "plato-dictionary-scroll" ||
          !Number.isFinite(data.before) || !Number.isFinite(data.after)) return;
      owner.dataset.scrollBefore = String(Math.max(0, data.before));
      owner.dataset.scrollAfter = String(Math.max(0, data.after));
    };
    const requestMetrics = () => {
      const detail = owner.parentElement;
      const contentInset = detail
        ? Number.parseFloat(getComputedStyle(detail).getPropertyValue("--dictionary-detail-content-inset"))
        : NaN;
      frame.contentWindow?.postMessage({
        type: "plato-dictionary-measure",
        inset: detail?.querySelector<HTMLElement>(":scope > .imported-dictionary__saved-sources")?.offsetHeight ?? 0,
        contentInset: Number.isFinite(contentInset) ? contentInset : 16,
      }, "*");
    };
    window.addEventListener("message", receive);
    frame.addEventListener("load", requestMetrics);
    const resize = new ResizeObserver(requestMetrics);
    resize.observe(owner);
    const picker = owner.parentElement?.querySelector<HTMLElement>(":scope > .imported-dictionary__saved-sources");
    if (picker) resize.observe(picker);
    requestMetrics();
    return () => {
      window.removeEventListener("message", receive);
      frame.removeEventListener("load", requestMetrics);
      resize.disconnect();
      delete owner.dataset.scrollBefore;
      delete owner.dataset.scrollAfter;
    };
  }, [isPdf, visible, src]);

  useLayoutEffect(() => {
    if (isPdf || !browserUrl) return;
    const base = new URL(resolveApiUrl(browserUrl), window.location.href);
    const handlePage = (event: MessageEvent) => {
      const data = event.data;
      if (event.source !== frameRef.current?.contentWindow || event.origin !== "null" ||
          data?.type !== "plato-dictionary-page" || typeof data.url !== "string") return;
      let file: string;
      try {
        const url = new URL(data.url);
        if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return;
        file = decodeURIComponent(url.pathname.slice(base.pathname.length));
      } catch {
        return;
      }
      if (!ENTRY_FILE.test(file) && !APPENDIX_FILE.test(file)) return;
      const word = typeof data.word === "string" ? data.word.trim().slice(0, 300) : undefined;
      onPage?.({ file, word });
      onReady?.();
    };
    window.addEventListener("message", handlePage);
    return () => window.removeEventListener("message", handlePage);
  }, [browserUrl, isPdf, onPage, onReady]);

  return (
    <div
      className="imported-dictionary__frame"
      data-visible={visible}
      aria-hidden={!visible}
      inert={!visible}
    >
      <iframe
        ref={frameRef}
        src={src}
        title={title}
        sandbox={isPdf ? undefined : "allow-scripts"}
        referrerPolicy="no-referrer"
        onLoad={visible ? undefined : onReady}
      />
    </div>
  );
}

function SavedSourcePicker({ children }: { children: ReactNode }) {
  const pickerRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const picker = pickerRef.current;
    const track = trackRef.current;
    if (!picker || !track) return;

    const detail = picker.parentElement;
    function updateEdges() {
      if (!picker) return;
      const maxOffset = picker.scrollWidth - picker.clientWidth;
      const rtl = getComputedStyle(picker).direction === "rtl";
      const offset = Math.abs(picker.scrollLeft);
      const before = offset > 1;
      const after = maxOffset - offset > 1;
      picker.toggleAttribute("data-fade-left", rtl ? after : before);
      picker.toggleAttribute("data-fade-right", rtl ? before : after);
    }

    function measure() {
      // Reserve the pinned selector inside the scrolling content, not the viewport.
      if (picker) detail?.style.setProperty("--dictionary-source-picker-height", `${picker.offsetHeight}px`);
      updateEdges();
    }
    const observer = new ResizeObserver(measure);
    observer.observe(picker);
    observer.observe(track);
    picker.addEventListener("scroll", updateEdges, { passive: true });
    measure();
    return () => {
      picker.removeEventListener("scroll", updateEdges);
      observer.disconnect();
      detail?.style.removeProperty("--dictionary-source-picker-height");
    };
  }, []);

  return (
    <div ref={pickerRef} className="imported-dictionary__saved-sources" role="group" aria-label="Definition sources">
      <div ref={trackRef} className="imported-dictionary__saved-sources-track">
        {children}
      </div>
    </div>
  );
}

export function DictionaryDrawer({
  workId,
  isOpen,
  onToggle,
  lookupRequest,
}: {
  workId: string;
  isOpen: boolean;
  onToggle: () => void;
  lookupRequest?: { token: number; query: string };
}) {
  const { snapshot } = usePersonalLibrary();
  const { user } = useAuth();
  const preferences = snapshot.preferences.dictionarySearchSources;
  const [search, setSearch] = useState("");
  const [catalog, setCatalog] = useState<DictionaryVolume[] | null>(null);
  const [catalogError, setCatalogError] = useState("");
  const [lookup, setLookup] = useState<{ query: string; result?: LookupResponse; error?: string }>();
  const [volumeId, setVolumeId] = useState(BOOK_SOURCE);
  const [selection, setSelection] = useState<{ volumeId: string; query: string; file: string; revision: number }>();
  const [framePage, setFramePage] = useState<{ key: string; page: DictionaryPage }>();
  const [vocabulary, setVocabulary] = useState<BookVocabulary>();
  const [vocabularyError, setVocabularyError] = useState("");
  const [savedWordId, setSavedWordId] = useState<number>();
  const [savedEntryChoice, setSavedEntryChoice] = useState<{ wordId: number; index: number }>();
  const [onlineSelection, setOnlineSelection] = useState<OnlineSelection>();
  const [saving, setSaving] = useState(false);
  const [bookmarkError, setBookmarkError] = useState<{ entry: string; message: string }>();
  const bookmarkRevision = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const [wasOpen, setWasOpen] = useState(isOpen);
  const [handledLookupToken, setHandledLookupToken] = useState(0);
  const query = search.trim();

  if (wasOpen !== isOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      if (snapshot.preferences.clearDictionarySearchOnOpen) { setSearch(""); setVolumeId(BOOK_SOURCE); }
      setSelection(undefined);
      setOnlineSelection(undefined);
      setSavedWordId(undefined);
      setFramePage(undefined);
    }
  }

  if (lookupRequest && lookupRequest.token !== handledLookupToken) {
    setHandledLookupToken(lookupRequest.token);
    setSearch(lookupRequest.query);
    setVolumeId(BOOK_SOURCE);
    setSelection(undefined);
    setOnlineSelection(undefined);
    setSavedWordId(undefined);
    setFramePage(undefined);
  }

  useEffect(() => {
    if (!isOpen || !workId) return;
    const controller = new AbortController();
    setCatalogError("");
    void request("/api/dictionaries", { signal: controller.signal })
      .then(async (response) => {
        const data = await readJsonSafe<{ dictionaries?: DictionaryVolume[] }>(response);
        if (controller.signal.aborted) return;
        if (!response.ok || !data?.dictionaries) {
          throw new Error(getApiErrorMessage(data, "Couldn’t load dictionaries."));
        }
        setCatalog(data.dictionaries);
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setCatalogError(error.message);
      });
    return () => controller.abort();
  }, [isOpen, workId]);

  const vocabularyPath = `/api/works/${encodeURIComponent(workId)}/vocabularies`;

  useEffect(() => {
    if (!isOpen || !workId) return;
    const controller = new AbortController();
    const revision = bookmarkRevision.current;
    setVocabularyError("");
    void request(vocabularyPath + "?scope=personal", { signal: controller.signal })
      .then(async (response) => {
        const data = await readJsonSafe<BookVocabulary>(response);
        if (controller.signal.aborted || revision !== bookmarkRevision.current) return;
        if (!response.ok || !data?.book || !Array.isArray(data.vocabularies)) {
          throw new Error(getApiErrorMessage(data, "Couldn’t load saved words."));
        }
        setVocabulary(data);
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted && revision === bookmarkRevision.current) {
          setVocabularyError(error.message);
        }
      });
    return () => controller.abort();
  }, [isOpen, vocabularyPath, workId]);

  useEffect(() => {
    if (!isOpen) return;
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen]);

  const enabledVolumes = orderedDictionarySources(catalog ?? [], preferences).filter(({ id }) => dictionarySourceEnabled(id, preferences));
  const enabledIds = enabledVolumes.map(({ id }) => id).join(",");
  useEffect(() => {
    if (!isOpen || !query || catalog === null || !enabledIds) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void request(`/api/dictionaries/lookup?q=${encodeURIComponent(query)}&sources=${encodeURIComponent(enabledIds)}`, {
        signal: controller.signal,
      })
        .then(async (response) => {
          const data = await readJsonSafe<LookupResponse>(response);
          if (controller.signal.aborted) return;
          if (!response.ok || !data?.matches) {
            throw new Error(getApiErrorMessage(data, "Couldn’t search dictionaries."));
          }
          setLookup({ query, result: data });
        })
        .catch((error: Error) => {
          if (!controller.signal.aborted) setLookup({ query, error: error.message });
        });
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isOpen, query, catalog, enabledIds]);

  const freeDefinition = useOnlineDictionaryLookup("free-dictionary", workId, query, isOpen && dictionarySourceEnabled("free-dictionary", preferences), user?.id);
  const geminiDefinition = useOnlineDictionaryLookup("gemini", workId, query, isOpen && dictionarySourceEnabled("gemini", preferences), user?.id);
  const onlineResults = { "free-dictionary": freeDefinition, gemini: geminiDefinition };
  const availableOnline = orderedDictionarySources(onlineSources, preferences).filter(({ id }) => dictionarySourceEnabled(id, preferences) && Boolean(onlineResults[id]));
  const currentOnline = onlineSelection?.query === query && onlineSelection.workId === workId &&
    dictionarySourceEnabled(onlineSelection.provider, preferences) && onlineResults[onlineSelection.provider] ? onlineSelection : undefined;
  const onlineDefinition = currentOnline ? onlineResults[currentOnline.provider] : undefined;
  const onlineKey = currentOnline ? JSON.stringify([workId, currentOnline.provider, query]) : "";
  const onlineWord = onlineDefinition?.word || query;
  const onlineBookmarked = onlineDefinition && vocabulary?.vocabularies.find(
    ({ word }) => word.toLowerCase() === onlineWord.toLowerCase(),
  );

  const currentLookup = lookup?.query === query ? lookup : undefined;
  const matches = query ? currentLookup?.result?.matches : undefined;
  const volumes = catalog ?? [];
  const available = query ? enabledVolumes.filter(({ id }) => matches?.some((match) => match.id === id)) : enabledVolumes;
  const resultSources = orderedDictionarySources<DictionaryVolume | typeof availableOnline[number]>([...available, ...availableOnline], preferences);
  // Browsing and searching share the same enabled, preference-ordered local catalogue.
  // Saved words are a separate source and remain available even when every dictionary is disabled.
  const sources = [BOOK_SOURCE, ...enabledVolumes.map(({ id }) => id)];
  if (catalog !== null && volumeId !== BOOK_SOURCE && !sources.includes(volumeId)) {
    setVolumeId(BOOK_SOURCE);
    setSelection(undefined);
    setSavedWordId(undefined);
    setFramePage(undefined);
  }
  const showVocabulary = Boolean(query) || volumeId === BOOK_SOURCE || !sources.includes(volumeId);
  const activeVolume = showVocabulary ? undefined : enabledVolumes.find(({ id }) => id === volumeId);
  const sourceId = showVocabulary ? BOOK_SOURCE : activeVolume?.id;
  const currentSelection =
    selection &&
    selection.query === query &&
    (!query || dictionarySourceEnabled(selection.volumeId, preferences)) &&
    (showVocabulary || selection.volumeId === activeVolume?.id)
      ? selection
      : undefined;
  const detailVolume = currentSelection
    ? volumes.find(({ id }) => id === currentSelection.volumeId)
    : undefined;
  const detailMatch = detailVolume ? matches?.find(({ id }) => id === detailVolume.id) : undefined;
  const file = currentSelection?.file;
  const browserUrl = detailMatch?.browserUrl ?? detailVolume?.browserUrl;
  const documentUrl = file && browserUrl ? resolveApiUrl(browserUrl + file) : "";
  const documentKey = documentUrl + ":" + (currentSelection?.revision ?? 0);
  const page = framePage?.key === documentKey ? framePage.page : undefined;
  const reportPage = useCallback((next: DictionaryPage) => {
    setFramePage({ key: documentKey, page: next });
  }, [documentKey]);
  const listedEntry = detailMatch?.entries.find((entry) => entry.file === page?.file);
  const entryWord = listedEntry?.word || page?.word;
  const selectedEntry = page && entryWord && ENTRY_FILE.test(page.file)
    ? { file: page.file, word: entryWord }
    : undefined;
  const selectedEntryKey = selectedEntry && detailVolume && (detailVolume.id + "/" + selectedEntry.file);
  const bookmarked = selectedEntry && vocabulary?.vocabularies.find(
    ({ word }) => word.toLowerCase() === displayWord(selectedEntry.word).toLowerCase(),
  );
  const savedWords = vocabulary?.vocabularies.filter(({ word }) => word.toLowerCase().includes(query.toLowerCase())) ?? [];
  const selectedWord = showVocabulary ? savedWords.find(({ id }) => id === savedWordId) : undefined;
  const hasDetail = Boolean(selectedWord || documentUrl || currentOnline);
  const savedReferences = selectedWord?.word_data?.dictionary_entries;
  const savedEntries = (Array.isArray(savedReferences) ? savedReferences : []).flatMap((entry) => {
    if (!entry || !ENTRY_FILE.test(entry.file)) return [];
    const dictionary = volumes.find(({ id }) => id === entry.dictionary);
    return dictionary ? [{ dictionary, entry }] : [];
  });
  const savedEntryIndex = savedEntryChoice?.wordId === selectedWord?.id ? savedEntryChoice?.index ?? 0 : 0;
  const savedEntry = savedEntries[savedEntryIndex] ?? savedEntries[0];
  const sourceName = showVocabulary ? vocabulary?.book.title ?? "Saved words" : activeVolume?.name;
  const sourceCover = showVocabulary ? undefined : activeVolume?.iconUrl;
  const wordBookmarkMode = Boolean(selectedEntry || selectedWord || onlineDefinition);
  const isWordSaved = Boolean(selectedWord || bookmarked || onlineBookmarked);
  const activeBookmarkKey = selectedEntryKey ?? (selectedWord ? `word/${selectedWord.id}` : currentOnline ? onlineKey : undefined);

  useEffect(() => {
    listRef.current?.scrollTo(0, 0);
  }, [query]);

  function cycleVolume() {
    if (query || !sources.length) return;
    const index = sourceId ? sources.indexOf(sourceId) : -1;
    const nextSource = sources[(index + 1) % sources.length];
    const nextVolume = enabledVolumes.find(({ id }) => id === nextSource);
    const nextFile = nextVolume && firstAppendix(nextVolume.appendices);
    setVolumeId(nextSource);
    setSavedWordId(undefined);
    if (nextFile) {
      selectFile(nextSource, nextFile);
    } else {
      setSelection(undefined);
    }
    listRef.current?.scrollTo(0, 0);
  }

  function selectOnline(provider: OnlineProvider) {
    setSelection(undefined);
    setSavedWordId(undefined);
    setFramePage(undefined);
    setOnlineSelection({ workId, query, provider });
  }

  function selectFile(nextVolumeId: string, nextFile: string) {
    setOnlineSelection(undefined);
    setSavedWordId(undefined);
    if (currentSelection?.volumeId === nextVolumeId && (page?.file ?? file) === nextFile) return;
    setSelection((current) => ({
      volumeId: nextVolumeId,
      query,
      file: nextFile,
      revision: (current?.revision ?? 0) + 1,
    }));
  }

  async function toggleBookmark() {
    if (!selectedEntry || !selectedEntryKey || !detailVolume || !browserUrl || !vocabulary || saving) return;
    setBookmarkError(undefined);
    setSaving(true);
    try {
      if (bookmarked) {
        const response = await request(`${vocabularyPath}/${bookmarked.id}`, { method: "DELETE" });
        const data = await readJsonSafe<{ success?: boolean }>(response);
        if (!response.ok || !data?.success) {
          throw new Error(getApiErrorMessage(data, "Couldn’t remove word."));
        }
      }
      const saved = bookmarked ? undefined : await saveDictionaryEntry(vocabularyPath, { id: detailVolume.id, browserUrl }, selectedEntry);
      bookmarkRevision.current += 1;
      setVocabulary((current) => current && ({
        ...current,
        vocabularies: saved
          ? [saved, ...current.vocabularies.filter(({ id }) => id !== saved.id)]
          : current.vocabularies.filter(({ id }) => id !== bookmarked?.id),
      }));
    } catch (error) {
      setBookmarkError({
        entry: selectedEntryKey,
        message: error instanceof Error ? error.message : "Couldn’t update saved words.",
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleWordBookmark() {
    if (currentOnline && onlineDefinition && vocabulary && !saving) {
      setBookmarkError(undefined);
      setSaving(true);
      try {
        let saved: SavedWord | undefined;
        if (onlineBookmarked) {
          const response = await request(`${vocabularyPath}/${onlineBookmarked.id}`, { method: "DELETE" });
          const data = await readJsonSafe<{ success?: boolean }>(response);
          if (!response.ok || !data?.success) throw new Error(getApiErrorMessage(data, "Couldn’t remove word."));
        } else {
          saved = await saveWordData(vocabularyPath, onlineWord, onlineDefinition);
        }
        bookmarkRevision.current += 1;
        setVocabulary((current) => current && ({
          ...current,
          vocabularies: saved
            ? [saved, ...current.vocabularies.filter(({ id }) => id !== saved.id)]
            : current.vocabularies.filter(({ id }) => id !== onlineBookmarked?.id),
        }));
      } catch (error) {
        setBookmarkError({ entry: onlineKey, message: error instanceof Error ? error.message : "Couldn’t update saved words." });
      } finally {
        setSaving(false);
      }
      return;
    }
    if (selectedEntry) {
      await toggleBookmark();
      return;
    }
    if (!selectedWord || !vocabulary || saving) return;
    const entryKey = `word/${selectedWord.id}`;
    setBookmarkError(undefined);
    setSaving(true);
    try {
      const response = await request(`${vocabularyPath}/${selectedWord.id}`, { method: "DELETE" });
      const data = await readJsonSafe<{ success?: boolean }>(response);
      if (!response.ok || !data?.success) {
        throw new Error(getApiErrorMessage(data, "Couldn’t remove word."));
      }
      bookmarkRevision.current += 1;
      setVocabulary((current) => current && ({
        ...current,
        vocabularies: current.vocabularies.filter(({ id }) => id !== selectedWord.id),
      }));
      setSavedWordId(undefined);
      if (savedEntry) {
        setSelection((current) => ({
          volumeId: savedEntry.dictionary.id,
          query,
          file: savedEntry.entry.file,
          revision: (current?.revision ?? 0) + 1,
        }));
      }
    } catch (error) {
      setBookmarkError({
        entry: entryKey,
        message: error instanceof Error ? error.message : "Couldn’t update saved words.",
      });
    } finally {
      setSaving(false);
    }
  }

  const savedPending = showVocabulary && !vocabulary && !vocabularyError;
  const dictionaryPending = Boolean((query || !showVocabulary) && !catalogError && !currentLookup?.error && (catalog === null || (query && enabledVolumes.length && !currentLookup)));
  const savedStatus = showVocabulary
    ? (vocabularyError || (!vocabulary ? "" :
      !query && !savedWords.length ? "No saved words yet." : ""))
    : "";
  const dictionaryStatus = (query || !showVocabulary) && (catalogError || currentLookup?.error ||
    (catalog === null ? "" :
      !volumes.length ? "No local dictionaries installed." :
      query && (!enabledVolumes.length || !currentLookup) ? "" :
      query && !available.length && currentLookup?.result?.unavailable.length ? "Some dictionaries couldn’t be searched." :
      !query && !activeVolume?.appendices.length ? "No appendices in this dictionary." : ""));

  const emptyResults = !query && !savedPending && !dictionaryPending && (!showVocabulary || !savedWords.length) &&
    (showVocabulary || !activeVolume?.appendices.length) &&
    Boolean(savedStatus || dictionaryStatus);

  return (
    <SlidePanel
      kind="dictionary"
      size={hasDetail ? "expanded" : "compact"}
      animateWidth
      mode={isOpen ? "open" : "closed"}
      onToggle={onToggle}
      onClosed={() => {
        setSelection(undefined);
        setOnlineSelection(undefined);
        setSavedWordId(undefined);
        setFramePage(undefined);
      }}
    >
      <PanelSurface as="div" className="imported-dictionary">
        <PanelLayout className="imported-dictionary__sidebar">
          <PanelHeader layout="search" bordered leading={(wordBookmarkMode || query || sourceName || vocabulary) && (
              wordBookmarkMode ? (
                <PanelButton
                  variant="icon"
                  bordered
                  icon={isWordSaved ? "bookmark-filled" : "bookmark"}
                  iconSize={18}
                  className="imported-dictionary__volume"
                  aria-label={isWordSaved ? "Remove word" : "Save word"}
                  aria-pressed={isWordSaved}
                  aria-busy={saving}
                  title={vocabularyError || (isWordSaved ? "Remove" : "Save")}
                  onClick={() => void handleToggleWordBookmark()}
                  disabled={!vocabulary || saving}
                />
              ) : query ? (
                <PanelButton
                  variant="icon"
                  bordered
                  icon="bookmark"
                  iconSize={18}
                  className="imported-dictionary__volume"
                  aria-label="Select a word to save"
                  title="Select a word to save"
                  disabled
                />
              ) : showVocabulary ? (
                <PanelButton
                  variant="icon"
                  bordered
                  icon="bookmark-filled"
                  iconSize={18}
                  className="imported-dictionary__volume"
                  aria-label={`${sourceName ?? "Saved words"}. Next source`}
                  title={`${sourceName ?? "Saved words"} · Next source`}
                  disabled={sources.length <= 1}
                  onClick={cycleVolume}
                />
              ) : (
                <PanelButton
                  variant="icon"
                  className="imported-dictionary__volume"
                  aria-label={`${sourceName ?? "Dictionary"}. Next source`}
                  title={`${sourceName ?? "Dictionary"} · Next source`}
                  disabled={sources.length <= 1}
                  onClick={cycleVolume}
                >
                  <SourceCover url={sourceCover} />
                </PanelButton>
              )
            )}>
            <input
              ref={inputRef}
              id="dictionary-search-input"
              type="search"
              className="reader-panel-search"
              aria-label="Find in dictionaries"
              placeholder="Find in dictionaries…"
              autoComplete="off"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setVolumeId(BOOK_SOURCE);
                setSelection(undefined);
                setOnlineSelection(undefined);
                setSavedWordId(undefined);
              }}
            />
          </PanelHeader>
          <PanelBody gap="sm" className="imported-dictionary__list" data-empty={emptyResults || undefined} bodyRef={listRef}>
            {showVocabulary && (!query || savedPending || savedStatus || savedWords.length > 0) && (
              <section aria-label="Saved words" className="imported-dictionary__result-group">
                {savedPending && <DictionarySkeleton label="Loading saved words" />}
                {savedStatus && <p className="imported-dictionary__status" role="status">{savedStatus}</p>}
                {savedWords.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    aria-current={selectedWord?.id === item.id ? "true" : undefined}
                    onClick={() => {
                      setSelection(undefined);
                      setOnlineSelection(undefined);
                      setSavedWordId((current) => (current === item.id ? undefined : item.id));
                    }}
                  >
                    {item.word_data?.word || item.word}
                  </button>
                ))}
              </section>
            )}
            {dictionaryPending && <DictionarySkeleton label="Loading dictionary entries" heading />}
            {dictionaryStatus && <p className="imported-dictionary__status" role="status">{dictionaryStatus}</p>}
            {query ? resultSources.map((dictionary) => {
              if ("icon" in dictionary) {
                const definition = onlineResults[dictionary.id];
                if (!definition) return null;
                return <section key={dictionary.id} aria-label={dictionary.name} className="imported-dictionary__result-group">
                  <h3><img src={dictionary.icon} alt="" />{dictionary.name}</h3>
                  <button type="button" aria-current={currentOnline?.provider === dictionary.id ? "true" : undefined}
                    onClick={() => selectOnline(dictionary.id)}>{displayWord(definition.word || query)}</button>
                </section>;
              }
              const entries = matches?.find(({ id }) => id === dictionary.id)?.entries ?? [];
              return (
                <section
                  key={dictionary.id}
                  id={`dictionary-results-${dictionary.id}`}
                  aria-label={dictionary.name}
                  className="imported-dictionary__result-group"
                >
                  <h3><SourceCover url={dictionary.iconUrl} />{dictionary.name}</h3>
                  {entries.map((entry) => (
                    <button
                      type="button"
                      key={entry.file}
                      aria-current={dictionary.id === detailVolume?.id && (page?.file ?? file) === entry.file ? "true" : undefined}
                      onClick={() => selectFile(dictionary.id, entry.file)}
                    >
                      {displayWord(entry.word)}
                    </button>
                  ))}
                </section>
              );
            }) : activeVolume && (
              <AppendixList nodes={activeVolume.appendices} selectedFile={page?.file ?? file} onSelect={(nextFile) => selectFile(activeVolume.id, nextFile)} />
            )}
          </PanelBody>
          {bookmarkError && bookmarkError.entry === activeBookmarkKey && <PanelIssue key={bookmarkError.entry + bookmarkError.message} message={bookmarkError.message} onDismiss={() => setBookmarkError(undefined)} />}
        </PanelLayout>
        {hasDetail && (
          <DictionaryDetail>
            {showVocabulary && selectedWord && (savedEntry ? (
              <>
                <SavedSourcePicker>
                  {savedEntries.map(({ dictionary, entry }, index) => (
                    <button
                      key={dictionary.id + entry.file}
                      type="button"
                      aria-pressed={savedEntry === savedEntries[index]}
                      onClick={() => setSavedEntryChoice({ wordId: selectedWord.id, index })}
                    >
                      {dictionary.name}{entry.headword && displayWord(entry.headword) !== selectedWord.word
                        ? " · " + displayWord(entry.headword) : ""}
                    </button>
                  ))}
                </SavedSourcePicker>
                <DictionaryDocument target={{
                  id: savedEntry.dictionary.browserUrl + savedEntry.entry.file,
                  title: savedEntry.dictionary.name + " · " + selectedWord.word,
                  src: resolveApiUrl(savedEntry.dictionary.browserUrl + savedEntry.entry.file),
                  browserUrl: savedEntry.dictionary.browserUrl,
                  isPdf: false,
                }} />
              </>
            ) : (
              <>
                <SavedSourcePicker>
                  <button type="button" aria-pressed="true">{onlineSourceName(selectedWord.word_data)}</button>
                </SavedSourcePicker>
                <VocabularyDefinition word={selectedWord.word} data={selectedWord.word_data} />
              </>
            ))}
            {currentOnline && onlineDefinition && (
              <>
                <SavedSourcePicker>
                  {availableOnline.map((source) => (
                    <button key={source.id} type="button" aria-pressed={source.id === currentOnline.provider}
                      onClick={() => selectOnline(source.id)}>
                      {source.name}
                    </button>
                  ))}
                </SavedSourcePicker>
                <VocabularyDefinition word={query} data={onlineDefinition} />
              </>
            )}
            {documentUrl && (
              <>
                {file && ENTRY_FILE.test(file) && detailVolume && (
                  <SavedSourcePicker>
                    <button type="button" aria-pressed="true">{detailVolume.name}</button>
                  </SavedSourcePicker>
                )}
                <DictionaryDocument
                  target={{
                    id: documentKey,
                    title: listedEntry?.word ?? selectedEntry?.word ?? `${detailVolume?.name} appendix`,
                    src: documentUrl,
                    browserUrl,
                    isPdf: Boolean(file?.toLowerCase().endsWith(".pdf")),
                  }}
                  onPage={reportPage}
                />
              </>
            )}
          </DictionaryDetail>
        )}
      </PanelSurface>
    </SlidePanel>
  );
}

async function saveDictionaryEntry(vocabularyPath: string, match: Pick<DictionaryVolume, "id" | "browserUrl">, entry: DictionaryEntry) {
  const response = await request(match.browserUrl + entry.file);
  if (!response.ok) throw new Error("Couldn’t load dictionary entry.");
  const markup = new DOMParser().parseFromString(await response.text(), "application/xhtml+xml");
  if (markup.querySelector("parsererror")) throw new Error("Couldn’t read dictionary entry.");

  const readText = (element: Element) => (element.textContent ?? "").replace(/\s+/g, " ").trim();
  const meanings = Array.from(markup.querySelectorAll("gramcat, sn-g"))
    .flatMap((group) => {
      const definitions = Array.from(group.querySelectorAll("def"))
        .filter((definition) => definition.closest("gramcat, sn-g") === group)
        .map(readText).filter(Boolean).map((definition) => ({ definition }));
      if (!definitions.length) return [];
      const label = group.querySelector("posp") ??
        group.closest("entry")?.querySelector("top-g > pos");
      return [{ partOfSpeech: label ? readText(label) : "", definitions }];
    });
  if (!meanings.length) {
    const definitions = Array.from(markup.querySelectorAll("訳語G, 語義, SynonymDefG"))
      .filter((definition) => !definition.querySelector("訳語G, 語義, SynonymDefG"))
      .map(readText).filter(Boolean).map((definition) => ({ definition }));
    const label = markup.querySelector("pos, 品詞");
    if (definitions.length) meanings.push({ partOfSpeech: label ? readText(label) : "", definitions });
  }
  const phonetic = markup.querySelector("pron, phon, 発音記号");
  const word = displayWord(entry.word);
  return saveWordData(vocabularyPath, word, {
    word,
    phonetic: phonetic ? readText(phonetic) : undefined,
    meanings,
    dictionary_entries: [{ dictionary: match.id, file: entry.file, headword: entry.word }],
  });
}

async function saveWordData(vocabularyPath: string, word: string, word_data: WordData) {
  const save = await request(vocabularyPath, {
    method: "POST",
    body: JSON.stringify({ word, word_data }),
  });
  const data = await readJsonSafe<{ success?: boolean; vocabulary?: SavedWord }>(save);
  if (!save.ok || !data?.success || !data.vocabulary) throw new Error(getApiErrorMessage(data, "Couldn’t save word."));
  return data.vocabulary;
}

function DictionarySkeleton({ label, heading = false }: { label: string; heading?: boolean }) {
  return <section className="imported-dictionary__result-group">
    <SkeletonStatus label={label} />
    {heading && <h3 aria-hidden="true"><SkeletonBlock width={24} height={24} /><SkeletonLine width="55%" /></h3>}
    {Array.from({ length: 5 }, (_, i) => <div key={i} className="imported-dictionary__skeleton-row" aria-hidden="true"><SkeletonLine width={["58%", "43%", "70%"][i % 3]} /></div>)}
  </section>;
}
