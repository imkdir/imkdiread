import { resolveApiUrl } from "./APIClient";

/** Keep version parameters when selecting a rendition of a hosted public image. */
export function publicImageUrl(source: string | undefined, folder: "covers" | "screensavers" | "work-artwork", size: "thumbnail" | "preview" | "original") {
  if (!source || (!source.startsWith("/imgs/") && !/^https?:\/\//i.test(source))) return;
  const api = new URL(resolveApiUrl("/"), window.location.href);
  let url: URL;
  try { url = new URL(resolveApiUrl(source), api); } catch { return; }
  const base = api.pathname.replace(/\/$/, "") + `/imgs/${folder}/`;
  if (url.origin !== api.origin || !url.pathname.startsWith(base) || !/\.(?:jpe?g|png|webp)$/i.test(url.pathname)) return;
  url.searchParams.set("size", size);
  return url.href;
}
