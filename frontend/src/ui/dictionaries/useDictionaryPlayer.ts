import { useCallback, useEffect, useRef, useState } from "react";
import { resolveApiUrl } from "../../utils/APIClient";

function stop(audio: HTMLAudioElement | null) {
  if (!audio?.hasAttribute("src")) return;
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
}

export function useDictionaryPlayer(active: boolean) {
  const player = useRef<HTMLAudioElement | null>(null);
  const [error, setError] = useState("");
  const audioRef = useCallback((audio: HTMLAudioElement | null) => {
    if (!audio) stop(player.current);
    player.current = audio;
  }, []);

  const play = useCallback((url: string) => {
    const audio = player.current;
    if (!audio) return;
    setError("");
    audio.pause();
    audio.src = resolveApiUrl(url);
    audio.play().catch(cause => {
      if (cause?.name !== "AbortError") setError("Couldn’t play pronunciation.");
    });
  }, []);

  useEffect(() => {
    const audio = player.current;
    if (!active) stop(audio);
    return () => stop(audio);
  }, [active]);

  return { play, audioRef, error };
}
