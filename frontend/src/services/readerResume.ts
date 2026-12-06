// A temporary Home detour remembers the live PDF position without writing a
// reading bookmark or extending a file's authorization.
const resumeRequest = "plato-reader-resume-request";

export type WallpaperHomeState = {
  wallpaperKey: string;
  wallpaperAccountId: string;
  wallpaperResume?: string;
};

export function isReaderResumePath(value: unknown): value is string {
  return typeof value === "string" && /^\/(?:work\/[^/?#]+(?:\/conversation\/\d+)?|quote\/\d+)(?:\?[^#]*)?$/.test(value);
}

export function requestReaderResume(fallback: string): string | undefined {
  const detail: { path?: string } = {};
  window.dispatchEvent(new CustomEvent(resumeRequest, { detail }));
  return isReaderResumePath(detail.path) ? detail.path : isReaderResumePath(fallback) ? fallback : undefined;
}

export function provideReaderResume(path: string): () => void {
  const listener = (event: Event) => {
    (event as CustomEvent<{ path?: string }>).detail.path = path;
  };
  window.addEventListener(resumeRequest, listener);
  return () => window.removeEventListener(resumeRequest, listener);
}
