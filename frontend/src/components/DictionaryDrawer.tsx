import { useEffect, useRef, useState } from "react";
import { request, resolveApiUrl } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { showToast } from "../utils/toast";
import { AppIcon } from "./AppIcon";
import { ReaderSlidePanel } from "./ReaderEdgeBookmarks";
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

function DictionaryDocument({ src, title, isPdf }: { src: string; title: string; isPdf: boolean }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <iframe
      src={src}
      title={title}
      sandbox={isPdf ? undefined : "allow-scripts"}
      referrerPolicy="no-referrer"
      className={loaded ? "is-loaded" : undefined}
      onLoad={() => setLoaded(true)}
    />
  );
}

export function DictionaryDrawer({
  workId,
  isOpen,
  onToggle,
  initialQuery = "",
  initialRequestKey = 0,
}: {
  workId: string;
  isOpen: boolean;
  onToggle: () => void;
  initialQuery?: string;
  initialRequestKey?: number;
}) {
  const [search, setSearch] = useState("");
  const [catalog, setCatalog] = useState<DictionaryVolume[] | null>(null);
  const [catalogError, setCatalogError] = useState("");
  const [lookup, setLookup] = useState<{ query: string; result?: LookupResponse; error?: string }>();
  const [volumeId, setVolumeId] = useState("");
  const [selection, setSelection] = useState<{ volumeId: string; query: string; file: string }>();
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const query = search.trim();

  useEffect(() => {
    if (!isOpen || !workId) return;
    const controller = new AbortController();
    setCatalogError("");
    void request("/api/dictionaries", { signal: controller.signal })
      .then(async (response) => {
        const data = await readJsonSafe<{ dictionaries?: DictionaryVolume[] }>(response);
        if (controller.signal.aborted) return;
        if (!response.ok || !data?.dictionaries) {
          throw new Error(getApiErrorMessage(data, "Could not load dictionaries."));
        }
        setCatalog(data.dictionaries);
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setCatalogError(error.message);
      });
    return () => controller.abort();
  }, [isOpen, workId]);

  useEffect(() => {
    if (initialRequestKey && initialQuery.trim()) {
      setSearch(initialQuery);
      setSelection(undefined);
    }
  }, [initialQuery, initialRequestKey]);

  useEffect(() => {
    if (!isOpen) return;
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(frame);
  }, [initialRequestKey, isOpen]);

  useEffect(() => {
    if (!isOpen || !query) return;
    const controller = new AbortController();
    setLookup(undefined);
    const timer = window.setTimeout(() => {
      void request(`/api/dictionaries/lookup?q=${encodeURIComponent(query)}`, {
        signal: controller.signal,
      })
        .then(async (response) => {
          const data = await readJsonSafe<LookupResponse>(response);
          if (controller.signal.aborted) return;
          if (!response.ok || !data?.matches) {
            throw new Error(getApiErrorMessage(data, "Could not search dictionaries."));
          }
          setLookup({ query, result: data });
          setVolumeId((current) => data.matches.some(({ id }) => id === current)
            ? current : data.matches[0]?.id ?? current);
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
  const volume = available.find(({ id }) => id === volumeId) ?? available[0];
  const iconVolume = volume ?? volumes.find(({ id }) => id === volumeId) ?? volumes[0];
  const match = matches?.find(({ id }) => id === volume?.id);
  const file = volume && (selection?.volumeId === volume.id && selection.query === query
    ? selection.file
    : query ? match?.entries[0]?.file : firstAppendix(volume.appendices));
  const documentUrl = file && volume ? resolveApiUrl((match?.browserUrl ?? volume.browserUrl) + file) : "";
  const selectedEntry = match?.entries.find((entry) => entry.file === file);

  useEffect(() => {
    listRef.current?.scrollTo(0, 0);
  }, [query, volume?.id]);

  function cycleVolume() {
    if (available.length < 2) return;
    const index = available.findIndex(({ id }) => id === volume?.id);
    setVolumeId(available[(index + 1) % available.length].id);
    setSelection(undefined);
  }

  function selectFile(nextFile: string) {
    if (volume) setSelection({ volumeId: volume.id, query, file: nextFile });
  }

  async function saveEntry() {
    if (!selectedEntry || !match || saving) return;
    setSaving(true);
    try {
      await saveDictionaryEntry(workId, match.browserUrl, selectedEntry);
      showToast("Saved to vocabulary.", { tone: "success" });
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not save dictionary entry.", { tone: "error" });
    } finally {
      setSaving(false);
    }
  }

  if (!workId) return null;

  const status = catalogError || currentLookup?.error ||
    (catalog === null ? "Loading dictionaries…" :
      !volumes.length ? "No dictionaries installed." :
      query && !currentLookup ? "Searching…" :
      query && !available.length && currentLookup?.result?.unavailable.length ? "Some dictionaries could not be searched." :
      query && !available.length ? "No matching words." :
      !query && !file ? "No appendices in this dictionary." : "");

  return (
    <ReaderSlidePanel kind="dictionary" mode={isOpen ? "open" : "closed"} onToggle={onToggle}>
      <div className="reader-panel-surface imported-dictionary">
        <aside className="imported-dictionary__sidebar">
          <div className="imported-dictionary__search">
            {iconVolume && (
              <button
                type="button"
                className="imported-dictionary__volume"
                aria-label={`${iconVolume.name}. Next dictionary`}
                title={`${iconVolume.name} · Next dictionary`}
                disabled={available.length < 2}
                onClick={cycleVolume}
              >
                {iconVolume.iconUrl
                  ? <img src={resolveApiUrl(iconVolume.iconUrl)} alt="" />
                  : <AppIcon name="dictionary" size={22} />}
              </button>
            )}
            <input
              ref={inputRef}
              id="dictionary-search-input"
              type="search"
              aria-label="Search dictionary"
              placeholder="Search words…"
              autoComplete="off"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setSelection(undefined);
              }}
            />
          </div>
          {status && <p className="imported-dictionary__status" role="status">{status}</p>}
          <div className="imported-dictionary__list" ref={listRef}>
            {query ? match?.entries.map((entry) => (
              <button
                type="button"
                key={entry.file}
                aria-current={file === entry.file ? "true" : undefined}
                onClick={() => selectFile(entry.file)}
              >
                {entry.word.replace(/[·|]/g, "")}
              </button>
            )) : volume && (
              <AppendixList nodes={volume.appendices} selectedFile={file} onSelect={selectFile} />
            )}
          </div>
        </aside>
        <div className="imported-dictionary__detail">
          {selectedEntry && (
            <div className="imported-dictionary__toolbar">
              <button
                type="button"
                className="imported-dictionary__save"
                aria-label="Bookmark word"
                title="Save to Vocabulary"
                onClick={() => void saveEntry()}
                disabled={saving}
                aria-busy={saving}
              >
                <AppIcon name="bookmark" size={19} />
              </button>
            </div>
          )}
          {documentUrl && (
            <DictionaryDocument
              key={documentUrl}
              title={selectedEntry?.word ?? `${volume?.name} appendix`}
              src={documentUrl}
              isPdf={Boolean(file?.toLowerCase().endsWith(".pdf"))}
            />
          )}
        </div>
      </div>
    </ReaderSlidePanel>
  );
}

async function saveDictionaryEntry(workId: string, browserUrl: string, entry: DictionaryEntry) {
  const response = await request(browserUrl + entry.file);
  if (!response.ok) throw new Error("Could not load this dictionary entry.");
  const markup = new DOMParser().parseFromString(await response.text(), "application/xhtml+xml");
  if (markup.querySelector("parsererror")) throw new Error("Could not read this dictionary entry.");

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
  const word = entry.word.replace(/[·|]/g, "");
  const save = await request(`/api/works/${encodeURIComponent(workId)}/vocabularies`, {
    method: "POST",
    body: JSON.stringify({
      word,
      word_data: { word, phonetic: phonetic ? readText(phonetic) : undefined, meanings },
    }),
  });
  const data = await readJsonSafe<{ success?: boolean }>(save);
  if (!save.ok || !data?.success) throw new Error(getApiErrorMessage(data, "Could not save dictionary entry."));
}
