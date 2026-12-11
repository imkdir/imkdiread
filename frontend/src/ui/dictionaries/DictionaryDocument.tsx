import { useLayoutEffect, useRef, useState } from "react";
import { QueryLifecycle } from "../../application/queryLifecycle";
import type { AccountScope } from "../../application/accountScope";
import { fetchDictionaryDocument, type DictionaryVolume } from "../../services/dictionarySources";
import { resolveApiUrl } from "../../utils/APIClient";
import { CollectionEmpty } from "../collection";
import { SkeletonLine, SkeletonStatus } from "../panel";
import { buildDictionaryMarkup, entryFile } from "./dictionaryMarkup";
import { DictionaryPronunciation } from "./DictionaryPronunciation";
import { useDictionaryPlayer } from "./useDictionaryPlayer";
import readerCss from "./DictionaryEntry.css?inline";
import audioCss from "./DictionaryAudio.css?inline";

type Location = { file: string; fragment?: string };
type Prepared = ReturnType<typeof buildDictionaryMarkup> & { styles: string };

let readerSheet: CSSStyleSheet | undefined;
const publisherSheets = new Map<string, { css: string; sheet: CSSStyleSheet }>();

function entryStyles(id: string, appendix: boolean, css: string) {
  if (!readerSheet) {
    readerSheet = new CSSStyleSheet();
    readerSheet.replaceSync(readerCss + `\n@layer dictionary-layout {\n${audioCss}\n}`);
  }
  const key = `${id}/${appendix}`;
  let layout = publisherSheets.get(key);
  if (layout?.css !== css) {
    const sheet = new CSSStyleSheet();
    // Resolve publisher colors once per layout. The export layout sheets
    // target a light stand-alone document, while body and panel colors are shared.
    const themed = css
      .replace(/url\s*\([^)]*\)/gi, "none")
      .replace(/([;{]\s*color\s*:\s*)(?:black|#000(?:000)?)(?=\s*[;}!])/gi, "$1var(--text)")
      .replace(/([;{]\s*color\s*:\s*)(?:green|darkblue|navy|#00860e)(?=\s*[;}!])/gi, "$1var(--accent)")
      .replace(/([;{]\s*background(?:-color)?\s*:\s*)(?:white|#fff(?:fff)?)(?=\s*[;}!])/gi, "$1var(--surface)");
    sheet.replaceSync(`@layer dictionary-layout {\n${themed}\n}`);
    layout = { css, sheet };
    publisherSheets.set(key, layout);
  }
  return [layout.sheet, readerSheet];
}

export function DictionaryDocument({ volume, file, fragment, word, scope, active, onNavigate, onHeadword }: {
  volume: DictionaryVolume;
  file: string;
  fragment?: string;
  word?: string;
  scope: AccountScope;
  active: boolean;
  onNavigate?: (file: string, fragment?: string) => void;
  onHeadword?: (word: string) => void;
}) {
  const [linked, setLinked] = useState<Location>();
  const location = linked ?? { file, fragment };
  const pdf = /\.pdf$/i.test(location.file);
  const key = JSON.stringify([scope.generation, volume.id, location.file]);
  const [result, setResult] = useState<{ key: string; content?: Prepared; error?: string }>();
  const loaded = result?.key === key ? result : undefined;
  const content = loaded?.content;
  const { play, audioRef, error: audioError } = useDictionaryPlayer(active && Boolean(content));
  const scroller = useRef<HTMLDivElement>(null);
  const mount = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!active || pdf) return;
    const owner = new QueryLifecycle({
      scope, key,
      retrieve: async signal => {
        const data = await fetchDictionaryDocument(scope, volume.id, location.file, signal);
        return { ...buildDictionaryMarkup(data, location.file, volume.id), styles: data.styles };
      },
      publish: content => setResult({ key, content }),
      publishError: error => setResult({ key, error: error instanceof Error ? error.message : "Couldn’t load dictionary document." }),
    });
    void owner.load();
    return () => owner.cancel();
  }, [scope, key, active, pdf, volume.id, location.file]);

  useLayoutEffect(() => {
    if (!content || !mount.current) return;
    const shadow = mount.current.shadowRoot ?? mount.current.attachShadow({ mode: "open" });
    shadow.adoptedStyleSheets = entryStyles(volume.id, !entryFile.test(location.file), content.styles);
    shadow.replaceChildren(content.body);
  }, [content, location.file, volume.id]);

  useLayoutEffect(() => {
    if (!content) return;
    const target = location.fragment && content.targets.get(location.fragment);
    if (target) target.scrollIntoView({ block: "start", inline: "nearest" });
    else scroller.current?.scrollTo(0, 0);
    if (content.word) onHeadword?.(content.word);
  }, [content, location.fragment, onHeadword]);

  useLayoutEffect(() => {
    const root = mount.current?.shadowRoot;
    if (!root || !content) return;

    function click(event: Event) {
      for (const node of event.composedPath()) {
        if (!(node instanceof Element)) continue;
        const action = content?.actions.get(node);
        if (!action) continue;
        event.preventDefault();
        if ("audio" in action) play(action.audio);
        else if (action.file === location.file) {
          const target = action.fragment && content?.targets.get(action.fragment);
          if (target) {
            const details = target.closest("details");
            if (details) details.open = true;
            target.scrollIntoView({ block: "start", inline: "nearest" });
          }
        } else if (onNavigate) onNavigate(action.file, action.fragment);
        else setLinked(action);
        break;
      }
    }

    root.addEventListener("click", click);
    return () => root.removeEventListener("click", click);
  }, [content, location.file, onNavigate, play]);

  if (pdf) return (
    <div className="imported-dictionary__document" data-pdf>
      <iframe title={word || volume.name}
        src={resolveApiUrl(volume.browserUrl + location.file.split("/").map(encodeURIComponent).join("/"))}
        referrerPolicy="no-referrer" />
    </div>
  );

  const fallbackWord = content && !content.hasHeadwordAudio && (content.word || word);
  return (
    <div className="imported-dictionary__definition imported-dictionary__entry" ref={scroller}
      data-vertical={/^Shogakukan-/.test(volume.id) || undefined} aria-busy={!loaded}>
      {loaded?.error && <CollectionEmpty>{loaded.error}</CollectionEmpty>}
      {!loaded && <div className="dictionary-document-loading">
        <SkeletonStatus label="Loading dictionary entry" />
        <SkeletonLine width="38%" />
        <SkeletonLine width="70%" />
        <SkeletonLine width="61%" />
      </div>}
      {fallbackWord && <DictionaryPronunciation key={fallbackWord} word={fallbackWord} scope={scope} active={active} />}
      <div ref={mount} />
      <audio ref={audioRef} preload="none" hidden />
      {audioError && <p role="status">{audioError}</p>}
    </div>
  );
}
