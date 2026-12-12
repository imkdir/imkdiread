import { useEffect, useState, type ComponentPropsWithRef } from "react";

export function ProgressiveArtwork({ src, preview, onError, onLoad, ...props }: ComponentPropsWithRef<"img"> & {
  src: string;
  preview?: string;
}) {
  const [loadedPreview, setLoadedPreview] = useState<string>();
  const [failedPreview, setFailedPreview] = useState<string>();
  const [readyOriginal, setReadyOriginal] = useState<string>();
  const showingPreview = preview && failedPreview !== preview && readyOriginal !== src;

  useEffect(() => {
    if (!preview || loadedPreview !== preview || failedPreview === preview) return;
    const original = new Image();
    original.fetchPriority = "low";
    original.src = src;
    let active = true;
    void original.decode().then(() => { if (active) setReadyOriginal(src); }).catch(() => {});
    return () => { active = false; original.removeAttribute("src"); };
  }, [preview, src, loadedPreview, failedPreview]);

  return <img {...props} src={showingPreview ? preview : src}
    onLoad={event => {
      if (showingPreview) setLoadedPreview(preview);
      onLoad?.(event);
    }}
    onError={event => {
      if (showingPreview) setFailedPreview(preview);
      else onError?.(event);
    }} />;
}
