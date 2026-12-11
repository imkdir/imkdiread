import { CollectionEmpty, CollectionSearch } from "../collection";
import { readerIdentity } from "../../../../shared/readerIdentity.mjs";
import { usePersonalImage } from "../../hooks/usePersonalImage";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { SkeletonBlock, SkeletonLine, SkeletonStatus, PanelBody, PanelButton, PanelHeader, PanelIssue, PanelLayout } from "../panel";
import { AppIcon } from "../icon";
import { fetchDictionaryDocument, lookupDictionaries, lookupOnlineDictionary, onlineSources, orderedDictionarySources, dictionarySourceEnabled, type DictionaryAppendix as Appendix, type DictionaryVolume } from "../../services/dictionarySources";
import { usePersonalLibrary } from "../../components/PersonalLibraryContext";
import { useAuth } from "../../components/AuthContext";
import { useDictionaryCatalogue } from "../../hooks/useDictionaryCatalogue";
import { useOnlineDictionaryLookup } from "../../hooks/useOnlineDictionaryLookup";
import { useDictionaryIllustration } from "../../hooks/useDictionaryIllustration";
import { displayWord, matchesSavedHeadword, type DictionaryIllustration, type OnlineProvider, type WordData, type WordDefinition, type SavedWord } from "../../domain/knowledge";
import { vocabularyQuery, mutateVocabulary, saveWordData, removeSavedWord } from "../../services/vocabularyService";
import { useSharedQuery } from "../../hooks/useSharedQuery";
import { QueryLifecycle } from "../../application/queryLifecycle";
import { mutationIssue } from "../../application/mutationLifecycle";
import { isCurrentAccountScope, type AccountScope } from "../../application/accountScope";
import { useSoftScrollEdges } from "../scroll";
import { DictionaryDocument } from "./DictionaryDocument";
import { PreferenceToggle } from "../preferences/PreferenceControls";
import { DictionaryPreferences } from "./DictionaryPreferences";
import { DictionaryPanel } from "./DictionaryPanel";
import { DictionaryPronunciation } from "./DictionaryPronunciation";
import { dictionaryBody, entryFile } from "./dictionaryMarkup";
import "./DictionaryDrawer.css";

const dictionaryScrollEdges = { body: ".imported-dictionary__definition, :scope > .imported-dictionary__document", top: ".imported-dictionary__saved-sources", bareEdges: true };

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

function onlineSourceName(data: WordDefinition | null) {
  // Older Gemini bookmarks stored a lore note without a provider identifier.
  const provider = data?.provider ?? (data?.context?.text || data?.lore_note?.trim() ? "gemini" : undefined);
  return onlineSources.find(({ id }) => id === provider)?.name ?? "Saved definition";
}

type OnlineSelection = { workId: string; query: string; provider: OnlineProvider };

const BOOK_SOURCE = "book-vocabulary";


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

function VocabularyIllustration({ image }: { image: DictionaryIllustration }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return <figure className="imported-dictionary__illustration">
    <a href={image.sourceUrl} target="_blank" rel="noreferrer noopener" aria-label={`Image source: ${image.subject}`}>
      <img src={image.url} alt={image.subject} width={image.width} height={image.height} referrerPolicy="no-referrer" decoding="async" onError={() => setFailed(true)} />
    </a>
    <figcaption>
      <a href={image.articleUrl} target="_blank" rel="noreferrer noopener">{image.subject}</a>
      {image.attribution && <span>{image.attribution}</span>}
      <span><a href={image.sourceUrl} target="_blank" rel="noreferrer noopener">Wikimedia Commons</a>{" · "}{image.licenseUrl
        ? <a href={image.licenseUrl} target="_blank" rel="noreferrer noopener">{image.license}</a>
        : image.license}</span>
    </figcaption>
  </figure>;
}

function VocabularyDefinition({ word, data, scope, workId, active }: { word: string; data: WordDefinition | null; scope: AccountScope; workId: string; active: boolean }) {
  const image = useDictionaryIllustration(scope, workId, word, data, active);
  const context = data?.context?.text?.trim() || data?.lore_note?.trim();
  return (
    <article className="imported-dictionary__definition">
      <h2>{data?.word || word}</h2>
      {data?.phonetic && <p>{data.phonetic}</p>}
      <DictionaryPronunciation key={data?.word || word} word={data?.word || word} scope={scope} active={active} />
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
      {image && <VocabularyIllustration key={image.url} image={image} />}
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
  onClose,
  lookupRequest,
}: {
  workId: string;
  isOpen: boolean;
  onToggle: () => void;
  onClose?: () => void;
  lookupRequest?: { token: number; query: string };
}) {
  const { library, snapshot } = usePersonalLibrary();
  const { scope } = useAuth();
  const preferences = snapshot.preferences.dictionarySearchSources;
  const [search, setSearch] = useState("");
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const { installed: catalog, error: catalogError, retry: retryCatalogue } = useDictionaryCatalogue(scope, isOpen && Boolean(workId), true, workId);
  const [lookup, setLookup] = useState<{ key: string; result?: LookupResponse; error?: string }>();
  const [volumeId, setVolumeId] = useState(BOOK_SOURCE);
  const [selection, setSelection] = useState<{ volumeId: string; query: string; file: string; revision: number; fragment?: string }>();
  const [entryPage, setEntryPage] = useState<{ key: string; word: string }>();
  const vocabularyOwner = isOpen && workId ? vocabularyQuery(scope, workId) : undefined;
  const vocabularySnapshot = useSharedQuery(vocabularyOwner);
  const vocabulary = vocabularySnapshot.data;
  const vocabularyError = vocabularySnapshot.error === undefined ? "" : vocabularySnapshot.error instanceof Error ? vocabularySnapshot.error.message : "Couldn’t load saved words.";
  const [savedWordId, setSavedWordId] = useState<number>();
  const [savedEntryChoice, setSavedEntryChoice] = useState<{ wordId: number; source: string }>();
  const [onlineSelection, setOnlineSelection] = useState<OnlineSelection>();
  const [saving, setSaving] = useState(false);
  const [bookmarkError, setBookmarkError] = useState<{ entry: string; message: string }>();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const [wasOpen, setWasOpen] = useState(isOpen);
  const [handledLookupToken, setHandledLookupToken] = useState(0);
  const query = search.trim();

  if (wasOpen !== isOpen) {
    setWasOpen(isOpen);
    if (!isOpen) setPreferencesOpen(false);
    if (isOpen) {
      if (snapshot.preferences.clearDictionarySearchOnOpen) { setSearch(""); setVolumeId(BOOK_SOURCE); }
      setSelection(undefined);
      setOnlineSelection(undefined);
      setSavedWordId(undefined);
      setEntryPage(undefined);
    }
  }

  if (lookupRequest && lookupRequest.token !== handledLookupToken) {
    setHandledLookupToken(lookupRequest.token);
    setPreferencesOpen(false);
    setSearch(lookupRequest.query);
    setVolumeId(BOOK_SOURCE);
    setSelection(undefined);
    setOnlineSelection(undefined);
    setSavedWordId(undefined);
    setEntryPage(undefined);
  }

  useEffect(() => {
    if (!isOpen) return;
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen]);

  const enabledVolumes = orderedDictionarySources(catalog ?? [], preferences).filter(({ id }) => dictionarySourceEnabled(id, preferences));
  const enabledIds = enabledVolumes.map(({ id }) => id).join(",");
  const lookupKey = JSON.stringify([scope.generation, workId, query, enabledIds]);
  useLayoutEffect(() => {
    if (!isOpen || !query || !enabledIds) return;
    const owner = new QueryLifecycle({
      scope, key: lookupKey,
      retrieve: signal => lookupDictionaries<LookupResponse>(query, enabledIds, signal),
      publish: result => setLookup({ key: lookupKey, result }),
      publishError: error => setLookup({ key: lookupKey, error: error instanceof Error ? error.message : "Couldn’t search dictionaries." }),
    });
    const timer = window.setTimeout(() => void owner.load(), 180);
    return () => { window.clearTimeout(timer); owner.cancel(); };
  }, [isOpen, query, enabledIds, lookupKey, scope]);

  const freeDefinition = useOnlineDictionaryLookup("free-dictionary", workId, query, isOpen && dictionarySourceEnabled("free-dictionary", preferences), scope);
  const geminiDefinition = useOnlineDictionaryLookup("gemini", workId, query, isOpen && dictionarySourceEnabled("gemini", preferences), scope);
  const onlineResults = { "free-dictionary": freeDefinition.data, gemini: geminiDefinition.data };
  const enabledOnline = onlineSources.filter(({ id }) => dictionarySourceEnabled(id, preferences));
  const availableOnline = orderedDictionarySources(onlineSources, preferences).filter(({ id }) => dictionarySourceEnabled(id, preferences) && Boolean(onlineResults[id]));
  const currentOnline = onlineSelection?.query === query && onlineSelection.workId === workId &&
    dictionarySourceEnabled(onlineSelection.provider, preferences) && onlineResults[onlineSelection.provider] ? onlineSelection : undefined;
  const onlineDefinition = currentOnline ? onlineResults[currentOnline.provider] : undefined;
  const onlineKey = currentOnline ? JSON.stringify([workId, currentOnline.provider, query]) : "";
  const onlineWord = onlineDefinition?.word || query;
  const onlineBookmarked = onlineDefinition && vocabulary?.vocabularies.find(
    ({ word }) => matchesSavedHeadword(onlineWord, word),
  );

  const currentLookup = lookup?.key === lookupKey ? lookup : undefined;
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
    setEntryPage(undefined);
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
  const documentKey = JSON.stringify([detailVolume?.id, file, currentSelection?.revision]);
  const reportPage = useCallback((word: string) => {
    setEntryPage({ key: documentKey, word });
  }, [documentKey]);
  const listedEntry = detailMatch?.entries.find(entry => entry.file === file);
  const entryWord = listedEntry?.word || (entryPage?.key === documentKey ? entryPage.word : undefined);
  const selectedEntry = file && entryWord && entryFile.test(file) ? { file, word: entryWord } : undefined;
  const selectedEntryKey = selectedEntry && detailVolume && (detailVolume.id + "/" + selectedEntry.file);
  const bookmarked = selectedEntry && vocabulary?.vocabularies.find(
    ({ word }) => matchesSavedHeadword(selectedEntry.word, word),
  );
  const savedWords = vocabulary?.vocabularies.filter(({ word }) => word.toLowerCase().includes(query.toLowerCase())) ?? [];
  const selectedWord = showVocabulary ? savedWords.find(({ id }) => id === savedWordId) : undefined;
  const hasDetail = Boolean(selectedWord || (file && detailVolume) || currentOnline);
  const savedReferences = selectedWord?.word_data?.dictionary_entries;
  const savedEntries = (Array.isArray(savedReferences) ? savedReferences : []).flatMap((entry) => {
    if (!entry || !entryFile.test(entry.file) || !selectedWord || !matchesSavedHeadword(entry.headword, selectedWord.word)) return [];
    const dictionary = volumes.find(({ id }) => id === entry.dictionary);
    return dictionary ? [{ dictionary, entry }] : [];
  });
  // Legacy primary definitions without an explicit word belong to their saved
  // record; additional sources must prove their own exact headword identity.
  const primaryData = selectedWord?.word_data;
  const savedPrimary = primaryData && selectedWord && (!primaryData.word || matchesSavedHeadword(primaryData.word, selectedWord.word))
    ? primaryData : undefined;
  const savedOnline = onlineSources.flatMap(({ id, name }) => {
    const additional = primaryData?.online_entries?.[id];
    const data = savedPrimary?.provider === id ? savedPrimary :
      selectedWord && matchesSavedHeadword(additional?.word, selectedWord.word) ? additional : undefined;
    return data ? [{ key: id, label: name, data }] : [];
  });
  const savedSources = [
    ...savedEntries.map(({ dictionary, entry }) => ({
      key: `${dictionary.id}/${entry.file}`,
      label: dictionary.name,
      dictionary, entry,
    })),
    ...savedOnline,
  ];
  const savedChoice = savedEntryChoice?.wordId === selectedWord?.id ? savedEntryChoice?.source : undefined;
  const savedSource = savedSources.find(source => source.key === (savedChoice ?? savedPrimary?.provider)) ?? savedSources[0];
  const savedEntry = savedSource && "dictionary" in savedSource ? savedSource : undefined;
  const sourceName = showVocabulary ? vocabulary?.book.title ?? "Saved words" : activeVolume?.name;
  const sourceCover = showVocabulary ? undefined : activeVolume?.iconUrl;
  const wordBookmarkMode = Boolean(selectedEntry || selectedWord || onlineDefinition);
  const isWordSaved = Boolean(selectedWord || bookmarked || onlineBookmarked);
  const resultsPending = !isWordSaved && Boolean(query) &&
    (freeDefinition.pending || geminiDefinition.pending || (enabledIds && !currentLookup?.result && !currentLookup?.error));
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
    setEntryPage(undefined);
    setOnlineSelection({ workId, query, provider });
  }

  function selectFile(nextVolumeId: string, nextFile: string, fragment?: string) {
    setOnlineSelection(undefined);
    setSavedWordId(undefined);
    if (currentSelection?.volumeId === nextVolumeId && file === nextFile && currentSelection.fragment === fragment) return;
    setSelection((current) => ({
      volumeId: nextVolumeId,
      query,
      file: nextFile,
      fragment,
      revision: (current?.revision ?? 0) + 1,
    }));
  }

  async function mutateBookmark<P>(entry: string, prepare: (signal: AbortSignal) => P | Promise<P>, execute: (prepared: P, signal: AbortSignal) => Promise<{ saved?: SavedWord; removedId?: number }>, onCommitted?: () => void) {
    const identity = readerIdentity(workId);
    const canonicalWorkId = identity.kind === "logical" ? identity.workId : snapshot.catalogue.find(entry => entry.id === identity.membershipId)?.catalogueWorkId;
    const outcome = await mutateVocabulary(scope, workId, canonicalWorkId, {
      onAdmitted: () => { setBookmarkError(undefined); setSaving(true); },
      prepare, execute,
      reconcile: ({ saved, removedId }) => vocabularyQuery(scope, workId).update(current => current && ({
        ...current,
        vocabularies: saved
          ? [saved, ...current.vocabularies.filter(({ id }) => id !== saved.id)]
          : current.vocabularies.filter(({ id }) => id !== removedId),
      })),
    });
    if (!isCurrentAccountScope(scope)) return;
    if (outcome.kind !== "not-admitted") setSaving(false);
    const issue = mutationIssue(outcome, "Couldn’t update saved words.");
    if (issue) setBookmarkError({ entry, message: issue });
    if (outcome.kind === "acknowledged") onCommitted?.();
  }

  async function collectWordSources(word: string, primary: WordData, signal: AbortSignal): Promise<WordData> {
    // Collect sources for the saved headword, not the prefix used to find it.
    const term = word;
    const currentTerm = term === query;
    const dictionaryEntries = new Map((primary.dictionary_entries ?? [])
      .filter(entry => matchesSavedHeadword(entry.headword, word))
      .map(entry => [`${entry.dictionary}/${entry.file}`, entry]));
    const localMatches = currentTerm && matches ? matches : enabledIds
      ? (await lookupDictionaries<LookupResponse>(term, enabledIds, signal).catch(() => undefined))?.matches ?? [] : [];
    for (const { id, entries } of localMatches) {
      for (const entry of entries) {
        if (!entryFile.test(entry.file) || !matchesSavedHeadword(entry.word, word)) continue;
        const key = `${id}/${entry.file}`;
        if (!dictionaryEntries.has(key)) dictionaryEntries.set(key, { dictionary: id, file: entry.file, headword: entry.word });
      }
    }
    const otherOnline = await Promise.all(enabledOnline.filter(({ id }) => id !== primary.provider).map(async ({ id }) => {
      const data = currentTerm ? onlineResults[id] : await lookupOnlineDictionary<WordDefinition>(workId, term, id, signal).catch(() => undefined);
      return [id, data] as const;
    }));
    signal.throwIfAborted();
    return {
      ...primary,
      dictionary_entries: [...dictionaryEntries.values()],
      online_entries: Object.fromEntries(otherOnline.filter(([, data]) => matchesSavedHeadword(data?.word, word))),
    };
  }

  async function toggleBookmark() {
    if (!selectedEntry || !selectedEntryKey || !detailVolume || !vocabulary || saving) return;
    await mutateBookmark(selectedEntryKey,
      async signal => {
        if (bookmarked) return undefined;
        const { word, wordData } = await prepareDictionaryEntry(scope, detailVolume.id, selectedEntry, signal);
        return { word, wordData: await collectWordSources(word, wordData, signal) };
      },
      async (prepared, signal) => {
        if (bookmarked) {
          await removeSavedWord(workId, bookmarked.id, signal);
          return { removedId: bookmarked.id };
        }
        if (!prepared) throw new Error("Missing prepared dictionary entry.");
        return { saved: await saveWordData(workId, prepared.word, prepared.wordData, signal) };
      });
  }

  async function handleToggleWordBookmark() {
    if (resultsPending) return;
    if (currentOnline && onlineDefinition && vocabulary && !saving) {
      await mutateBookmark(onlineKey, signal => onlineBookmarked ? undefined : collectWordSources(onlineWord, onlineDefinition, signal), async (prepared, signal) => {
        if (onlineBookmarked) {
          await removeSavedWord(workId, onlineBookmarked.id, signal);
          return { removedId: onlineBookmarked.id };
        }
        if (!prepared) throw new Error("Missing prepared dictionary results.");
        return { saved: await saveWordData(workId, onlineWord, prepared, signal) };
      });
      return;
    }
    if (selectedEntry) {
      await toggleBookmark();
      return;
    }
    if (!selectedWord || !vocabulary || saving) return;
    await mutateBookmark(`word/${selectedWord.id}`, () => undefined, async (_, signal) => {
      await removeSavedWord(workId, selectedWord.id, signal);
      return { removedId: selectedWord.id };
    }, () => {
      setSavedWordId(undefined);
      if (savedEntry) {
        setSelection(current => ({ volumeId: savedEntry.dictionary.id, query, file: savedEntry.entry.file, revision: (current?.revision ?? 0) + 1 }));
      }
    });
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
    <DictionaryPanel
      open={isOpen}
      onToggle={onToggle}
      onClose={onClose}
      onClosed={() => {
        setSelection(undefined);
        setOnlineSelection(undefined);
        setSavedWordId(undefined);
        setEntryPage(undefined);
      }}
      results={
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
                  aria-busy={saving || Boolean(resultsPending)}
                  title={vocabularyError || (resultsPending ? "Waiting for dictionary results" : isWordSaved ? "Remove" : "Save")}
                  onClick={() => void handleToggleWordBookmark()}
                  disabled={!vocabulary || saving || Boolean(resultsPending)}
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
            )} trailing={<PreferenceToggle title="Dictionary preferences" open={preferencesOpen} onToggle={() => setPreferencesOpen(value => !value)} />}>
            <CollectionSearch
              ref={inputRef}
              id="dictionary-search-input"
              aria-label="Find in dictionaries"
              placeholder="Find in dictionaries…"
              autoComplete="off"
              value={search}
              onValueChange={(value) => {
                setPreferencesOpen(false);
                setSearch(value);
                setVolumeId(BOOK_SOURCE);
                setSelection(undefined);
                setOnlineSelection(undefined);
                setSavedWordId(undefined);
              }}
            />
          </PanelHeader>
          {preferencesOpen ? <DictionaryPreferences
            installed={catalog} error={catalogError} retry={retryCatalogue}
            clearSearch={snapshot.preferences.clearDictionarySearchOnOpen === true}
            preferences={preferences ?? []}
            onClearSearchChange={value => library.setClearDictionarySearchOnOpen(value)}
            onSourcesChange={sources => library.setDictionarySearchSources(sources)}
          /> : <>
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
                    {matchesSavedHeadword(item.word_data?.word, item.word) ? item.word_data?.word : item.word}
                  </button>
                ))}
              </section>
            )}
            {dictionaryPending && <DictionarySkeleton label="Loading dictionary entries" heading />}
            {dictionaryStatus && <CollectionEmpty>{dictionaryStatus}</CollectionEmpty>}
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
                      aria-current={dictionary.id === detailVolume?.id && file === entry.file ? "true" : undefined}
                      onClick={() => selectFile(dictionary.id, entry.file)}
                    >
                      {displayWord(entry.word)}
                    </button>
                  ))}
                </section>
              );
            }) : activeVolume && (
              <AppendixList nodes={activeVolume.appendices} selectedFile={file} onSelect={(nextFile) => selectFile(activeVolume.id, nextFile)} />
            )}
          </PanelBody>
          {bookmarkError && bookmarkError.entry === activeBookmarkKey && <PanelIssue key={bookmarkError.entry + bookmarkError.message} message={bookmarkError.message} onDismiss={() => setBookmarkError(undefined)} />}
          </>}
        </PanelLayout>
      }
      detail={!preferencesOpen && hasDetail && (
        <DictionaryDetail>
          {showVocabulary && selectedWord && (
            <>
              {(savedSources.length > 0 || savedPrimary) && <SavedSourcePicker>
                {savedSources.length ? savedSources.map(source => (
                  <button key={source.key} type="button" aria-pressed={savedSource?.key === source.key}
                    onClick={() => setSavedEntryChoice({ wordId: selectedWord.id, source: source.key })}>
                    {source.label}
                  </button>
                )) : savedPrimary ? <button type="button" aria-pressed="true">{onlineSourceName(savedPrimary)}</button> : null}
              </SavedSourcePicker>}
              {savedEntry ? <DictionaryDocument
                key={savedSource?.key}
                volume={savedEntry.dictionary}
                file={savedEntry.entry.file}
                word={savedEntry.entry.headword ?? selectedWord.word}
                scope={scope}
                active={isOpen}
              /> : savedSource && "data" in savedSource ? <VocabularyDefinition word={selectedWord.word} scope={scope} workId={workId} active={isOpen} data={savedSource.data} />
                : savedPrimary ? <VocabularyDefinition word={selectedWord.word} scope={scope} workId={workId} active={isOpen} data={savedPrimary} />
                : <CollectionEmpty>No matching saved definition.</CollectionEmpty>}
            </>
          )}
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
              <VocabularyDefinition key={currentOnline.provider} word={query} data={onlineDefinition} scope={scope} workId={workId} active={isOpen} />
            </>
          )}
          {file && detailVolume && (
            <>
              {file && entryFile.test(file) && detailVolume && (
                <SavedSourcePicker>
                  <button type="button" aria-pressed="true">{detailVolume.name}</button>
                </SavedSourcePicker>
              )}
              <DictionaryDocument
                volume={detailVolume}
                file={file}
                fragment={currentSelection?.fragment}
                word={listedEntry?.word}
                scope={scope}
                active={isOpen}
                onNavigate={(nextFile, fragment) => selectFile(detailVolume.id, nextFile, fragment)}
                onHeadword={reportPage}
              />
            </>
          )}
        </DictionaryDetail>
      )}
    />
  );
}

async function prepareDictionaryEntry(scope: AccountScope, id: string, entry: DictionaryEntry, signal: AbortSignal) {
  const data = await fetchDictionaryDocument(scope, id, entry.file, signal).catch(() => {
    throw new Error("Couldn’t load dictionary entry.");
  });
  const markup = dictionaryBody(data.body, entry.file);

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
  const wordData: WordData = {
    word,
    phonetic: phonetic ? readText(phonetic) : undefined,
    meanings,
    dictionary_entries: [{ dictionary: id, file: entry.file, headword: entry.word }],
  };
  return { word, wordData };
}

function DictionarySkeleton({ label, heading = false }: { label: string; heading?: boolean }) {
  return <section className="imported-dictionary__result-group">
    <SkeletonStatus label={label} />
    {heading && <h3 aria-hidden="true"><SkeletonBlock width={24} height={24} /><SkeletonLine width="55%" /></h3>}
    {Array.from({ length: 5 }, (_, i) => <div key={i} className="imported-dictionary__skeleton-row" aria-hidden="true"><SkeletonLine width={["58%", "43%", "70%"][i % 3]} /></div>)}
  </section>;
}
