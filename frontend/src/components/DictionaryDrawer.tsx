import { usePersonalImage } from "../hooks/usePersonalImage";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { request, resolveApiUrl } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { PanelButton, PanelSurface, SlidePanel } from "../ui/panel";
import { AppIcon } from "./AppIcon";
import "./DictionaryDrawer.css";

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

interface SavedDictionaryEntry {
  dictionary: string;
  file: string;
  headword?: string;
}

interface SavedWord {
  id: number;
  word: string;
  word_data: {
    word?: string;
    phonetic?: string;
    dictionary_entries?: SavedDictionaryEntry[];
    meanings?: Array<{
      partOfSpeech: string;
      definitions: Array<{ definition: string }>;
    }>;
  } | null;
}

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

function SourceCover({ url, book = false }: { url?: string | null; book?: boolean }) {
  const image = usePersonalImage(url || undefined);
  return image
    ? <img src={image} alt="" />
    : <AppIcon name={book ? "book-open" : "dictionary"} size={22} />;
}

function VocabularyDefinition({ item }: { item: SavedWord }) {
  const data = item.word_data;
  return (
    <article className="imported-dictionary__definition">
      <h2>{data?.word || item.word}</h2>
      {data?.phonetic && <p>{data.phonetic}</p>}
      {data?.meanings?.map(({ partOfSpeech, definitions }, index) => (
        <section key={index}>
          {partOfSpeech && <h3>{partOfSpeech}</h3>}
          <ol>
            {definitions.map(({ definition }, position) => <li key={position}>{definition}</li>)}
          </ol>
        </section>
      ))}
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
  showBookmark?: boolean;
}

function DictionaryDocument({ target, onPage }: {
  target: DictionaryDocumentTarget;
  onPage?: (page: DictionaryPage) => void;
}) {
  const [visible, setVisible] = useState<DictionaryDocumentTarget>();
  const frames = visible && visible.id !== target.id ? [visible, target] : [target];

  return (
    <div className="imported-dictionary__document">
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
  const { src, title, isPdf, browserUrl, showBookmark } = target;
  const [pageFile, setPageFile] = useState<string>();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const reserveBookmark = showBookmark && (pageFile ? ENTRY_FILE.test(pageFile) : /\/\d{6}\.xhtml$/.test(src));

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
      setPageFile(file);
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
      data-bookmark-space={reserveBookmark || undefined}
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

    const observer = new ResizeObserver(updateEdges);
    observer.observe(picker);
    observer.observe(track);
    picker.addEventListener("scroll", updateEdges, { passive: true });
    updateEdges();
    return () => {
      picker.removeEventListener("scroll", updateEdges);
      observer.disconnect();
    };
  }, []);

  return (
    <div ref={pickerRef} className="imported-dictionary__saved-sources" role="group" aria-label="Saved dictionary entries">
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
      setSelection(undefined);
      setSavedWordId(undefined);
      setFramePage(undefined);
    }
  }

  if (lookupRequest && lookupRequest.token !== handledLookupToken) {
    setHandledLookupToken(lookupRequest.token);
    setSearch(lookupRequest.query);
    setVolumeId(BOOK_SOURCE);
    setSelection(undefined);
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

  useEffect(() => {
    if (!isOpen || !query) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void request(`/api/dictionaries/lookup?q=${encodeURIComponent(query)}`, {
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
  }, [isOpen, query]);

  const currentLookup = lookup?.query === query ? lookup : undefined;
  const matches = query ? currentLookup?.result?.matches : undefined;
  const volumes = catalog ?? [];
  const available = query ? volumes.filter(({ id }) => matches?.some((match) => match.id === id)) : volumes;
  const sources = [BOOK_SOURCE, ...available.map(({ id }) => id)];
  const showVocabulary = volumeId === BOOK_SOURCE;
  const volume = showVocabulary ? undefined : (available.find(({ id }) => id === volumeId) ?? available[0]);
  const sourceId = showVocabulary ? BOOK_SOURCE : volume?.id;
  const iconVolume = volume ?? volumes.find(({ id }) => id === volumeId);
  const match = matches?.find(({ id }) => id === volume?.id);
  const currentSelection = volume && selection?.volumeId === volume.id && selection.query === query ? selection : undefined;
  const file = currentSelection?.file;
  const browserUrl = match?.browserUrl ?? volume?.browserUrl;
  const documentUrl = file && browserUrl ? resolveApiUrl(browserUrl + file) : "";
  const documentKey = documentUrl + ":" + (currentSelection?.revision ?? 0);
  const page = framePage?.key === documentKey ? framePage.page : undefined;
  const reportPage = useCallback((next: DictionaryPage) => {
    setFramePage({ key: documentKey, page: next });
  }, [documentKey]);
  const listedEntry = match?.entries.find((entry) => entry.file === page?.file);
  const entryWord = listedEntry?.word || page?.word;
  const selectedEntry = page && entryWord && ENTRY_FILE.test(page.file)
    ? { file: page.file, word: entryWord }
    : undefined;
  const selectedEntryKey = selectedEntry && (volume?.id + "/" + selectedEntry.file);
  const bookmarked = selectedEntry && vocabulary?.vocabularies.find(
    ({ word }) => word.toLowerCase() === displayWord(selectedEntry.word).toLowerCase(),
  );
  const savedWords = vocabulary?.vocabularies.filter(({ word }) => word.toLowerCase().includes(query.toLowerCase())) ?? [];
  const selectedWord = showVocabulary ? savedWords.find(({ id }) => id === savedWordId) : undefined;
  const hasDetail = Boolean(selectedWord || documentUrl);
  const savedReferences = selectedWord?.word_data?.dictionary_entries;
  const savedEntries = (Array.isArray(savedReferences) ? savedReferences : []).flatMap((entry) => {
    if (!entry || !ENTRY_FILE.test(entry.file)) return [];
    const dictionary = volumes.find(({ id }) => id === entry.dictionary);
    return dictionary ? [{ dictionary, entry }] : [];
  });
  const savedEntryIndex = savedEntryChoice?.wordId === selectedWord?.id ? savedEntryChoice?.index ?? 0 : 0;
  const savedEntry = savedEntries[savedEntryIndex] ?? savedEntries[0];
  const sourceName = showVocabulary ? vocabulary?.book.title ?? "Saved words" : iconVolume?.name;
  const sourceCover = showVocabulary ? vocabulary?.book.coverUrl : iconVolume?.iconUrl;

  useEffect(() => {
    listRef.current?.scrollTo(0, 0);
  }, [query]);

  function cycleVolume() {
    if (!sources.length) return;
    const index = sourceId ? sources.indexOf(sourceId) : -1;
    const nextSource = sources[(index + 1) % sources.length];
    const nextVolume = available.find(({ id }) => id === nextSource);
    const nextFile = nextVolume && (query
      ? matches?.find(({ id }) => id === nextSource)?.entries[0]?.file
      : firstAppendix(nextVolume.appendices));
    if (nextFile) {
      selectFile(nextSource, nextFile);
    } else {
      setVolumeId(nextSource);
      setSelection(undefined);
    }
    setSavedWordId(undefined);
    if (query && nextSource !== BOOK_SOURCE) {
      window.requestAnimationFrame(() => {
        document.getElementById(`dictionary-results-${nextSource}`)?.scrollIntoView({ block: "nearest" });
      });
    }
  }

  function selectFile(nextVolumeId: string, nextFile: string) {
    if (volume?.id === nextVolumeId && (page?.file ?? file) === nextFile) return;
    setVolumeId(nextVolumeId);
    setSelection((current) => ({
      volumeId: nextVolumeId,
      query,
      file: nextFile,
      revision: (current?.revision ?? 0) + 1,
    }));
  }

  async function toggleBookmark() {
    if (!selectedEntry || !selectedEntryKey || !volume || !browserUrl || !vocabulary || saving) return;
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
      const saved = bookmarked ? undefined : await saveDictionaryEntry(vocabularyPath, { id: volume.id, browserUrl }, selectedEntry);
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

  const savedStatus = vocabularyError || (!vocabulary ? "Loading saved words…" :
    !savedWords.length ? (query ? "No matching saved words." : "No saved words yet.") : "");
  const dictionaryStatus = (query || !showVocabulary) && (catalogError || currentLookup?.error ||
    (catalog === null ? "Loading dictionaries…" :
      !volumes.length ? "No dictionaries installed." :
      query && !currentLookup ? "Searching dictionaries…" :
      query && !available.length && currentLookup?.result?.unavailable.length ? "Some dictionaries couldn’t be searched." :
      query && !available.length ? "No matching entries." :
      !query && !file ? "No appendices in this dictionary." : ""));

  return (
    <SlidePanel
      kind="dictionary"
      size={hasDetail ? "expanded" : "compact"}
      animateWidth
      mode={isOpen ? "open" : "closed"}
      onToggle={onToggle}
      onClosed={() => {
        setSelection(undefined);
        setSavedWordId(undefined);
        setFramePage(undefined);
      }}
    >
      <PanelSurface as="div" className="imported-dictionary">
        <aside className="imported-dictionary__sidebar">
          <div className="imported-dictionary__search">
            {(sourceName || vocabulary) && (
              <button
                type="button"
                className="imported-dictionary__volume"
                aria-label={`${sourceName ?? "Saved words"}. Next source`}
                title={`${sourceName ?? "Saved words"} · Next source`}
                disabled={!sources.length || (sources.length === 1 && sources[0] === sourceId)}
                onClick={cycleVolume}
              >
                <SourceCover url={sourceCover} book={showVocabulary} />
              </button>
            )}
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
                setSavedWordId(undefined);
              }}
            />
          </div>
          <div className="imported-dictionary__list" ref={listRef}>
            {(query || showVocabulary) && (
              <section aria-label="Saved words" className="imported-dictionary__result-group">
                {savedStatus && <p className="imported-dictionary__status" role="status">{savedStatus}</p>}
                {savedWords.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    aria-current={showVocabulary && selectedWord?.id === item.id ? "true" : undefined}
                    onClick={() => {
                      setVolumeId(BOOK_SOURCE);
                      setSavedWordId(item.id);
                    }}
                  >
                    {item.word_data?.word || item.word}
                  </button>
                ))}
              </section>
            )}
            {dictionaryStatus && <p className="imported-dictionary__status" role="status">{dictionaryStatus}</p>}
            {query ? available.map((dictionary) => {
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
                      aria-current={dictionary.id === volume?.id && (page?.file ?? file) === entry.file ? "true" : undefined}
                      onClick={() => selectFile(dictionary.id, entry.file)}
                    >
                      {displayWord(entry.word)}
                    </button>
                  ))}
                </section>
              );
            }) : volume && (
              <AppendixList nodes={volume.appendices} selectedFile={page?.file ?? file} onSelect={(nextFile) => selectFile(volume.id, nextFile)} />
            )}
          </div>
        </aside>
        {hasDetail && (
          <div className="imported-dictionary__detail">
            {showVocabulary && selectedWord && (savedEntry ? (
              <>
                {savedEntries.length > 1 && (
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
                )}
                <DictionaryDocument target={{
                  id: savedEntry.dictionary.browserUrl + savedEntry.entry.file,
                  title: savedEntry.dictionary.name + " · " + selectedWord.word,
                  src: resolveApiUrl(savedEntry.dictionary.browserUrl + savedEntry.entry.file),
                  browserUrl: savedEntry.dictionary.browserUrl,
                  isPdf: false,
                }} />
              </>
            ) : <VocabularyDefinition item={selectedWord} />)}
            {selectedEntry && (
              <div className="imported-dictionary__toolbar">
                {bookmarkError && bookmarkError.entry === selectedEntryKey && (
                  <p className="imported-dictionary__bookmark-error" role="alert">{bookmarkError.message}</p>
                )}
                <PanelButton
                  variant="icon"
                  icon={bookmarked ? "bookmark-filled" : "bookmark"}
                  iconSize={21}
                  className="imported-dictionary__save"
                  aria-label={bookmarked ? "Remove word" : "Save word"}
                  aria-pressed={Boolean(bookmarked)}
                  aria-busy={saving}
                  title={vocabularyError || (bookmarked ? "Remove word" : "Save word")}
                  onClick={() => void toggleBookmark()}
                  disabled={!vocabulary || saving}
                />
              </div>
            )}
            {documentUrl && (
              <DictionaryDocument
                target={{
                  id: documentKey,
                  title: listedEntry?.word ?? selectedEntry?.word ?? `${volume?.name} appendix`,
                  src: documentUrl,
                  browserUrl,
                  showBookmark: true,
                  isPdf: Boolean(file?.toLowerCase().endsWith(".pdf")),
                }}
                onPage={reportPage}
              />
            )}
          </div>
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
  const save = await request(vocabularyPath, {
    method: "POST",
    body: JSON.stringify({
      word,
      word_data: {
        word,
        phonetic: phonetic ? readText(phonetic) : undefined,
        meanings,
        dictionary_entries: [{ dictionary: match.id, file: entry.file, headword: entry.word }],
      },
    }),
  });
  const data = await readJsonSafe<{ success?: boolean; vocabulary?: SavedWord }>(save);
  if (!save.ok || !data?.success || !data.vocabulary) throw new Error(getApiErrorMessage(data, "Couldn’t save word."));
  return data.vocabulary;
}
