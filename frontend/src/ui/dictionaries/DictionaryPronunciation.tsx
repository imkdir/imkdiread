import { useEffect, useState } from "react";
import type { AccountScope } from "../../application/accountScope";
import { QueryLifecycle } from "../../application/queryLifecycle";
import { fetchDictionaryPronunciations, type DictionaryRecording } from "../../services/dictionarySources";
import { useDictionaryPlayer } from "./useDictionaryPlayer";
import "./DictionaryAudio.css";

export function DictionaryPronunciation({ word, scope, active }: { word: string; scope: AccountScope; active: boolean }) {
  const [result, setResult] = useState<{ key: string; recordings: DictionaryRecording[] }>();
  const { play, audioRef, error } = useDictionaryPlayer(active);
  const key = JSON.stringify([scope.generation, word]);
  const recordings = result?.key === key ? result.recordings : [];
  useEffect(() => {
    if (!active || !word) return;
    const owner = new QueryLifecycle({
      scope, key, retrieve: signal => fetchDictionaryPronunciations(word, signal),
      publish: recordings => setResult({ key, recordings }),
      publishError: () => setResult({ key, recordings: [] }),
    });
    void owner.load();
    return () => owner.cancel();
  }, [scope, active, word, key]);

  if (!recordings.length) return null;
  return (
    <div className="dictionary-pronunciation" aria-label="Pronunciation">
      {recordings.map(({ url, region, phonetic, source }) => (
        <button className="dictionary-audio" type="button" data-region={region} key={url} onClick={() => play(url)}
          title={source} aria-label={`Play ${region ? region + " " : ""}pronunciation${phonetic ? " " + phonetic : ""} from ${source}`}>
          <span aria-hidden="true">▶</span>{region && <span>{region}</span>}{phonetic && <span>{phonetic}</span>}
        </button>
      ))}
      <audio ref={audioRef} preload="none" hidden />
      {error && <span role="status">{error}</span>}
    </div>
  );
}
