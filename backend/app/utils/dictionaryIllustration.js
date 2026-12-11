const { fetchWithTimeout } = require("./fetchWithTimeout");

const WIKIPEDIA = "https://en.wikipedia.org/w/api.php";
const COMMONS = "https://commons.wikimedia.org/w/api.php";
const USER_AGENT = "PlatoDictionary/1.0 (https://imkdiread.com)";
const TIMEOUT = 8_000;

function normalizeIllustrationSubject(value) {
  if (typeof value !== "string") return null;
  const title = value.normalize("NFC").trim().replace(/\s+/g, " ");
  if (!title || title.length > 200 || /[|#<>\x00-\x1f\x7f]/.test(title) || /:\/\/|^\/\//.test(title)) return null;
  return title;
}

async function wikiQuery(base, params, signal) {
  const query = new URLSearchParams({ action: "query", format: "json", ...params });
  const response = await fetchWithTimeout(`${base}?${query}`, {
    signal, timeoutMs: TIMEOUT, redirect: "error",
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`Wikimedia lookup unavailable (${response.status}).`);
  const data = await response.json();
  if (data?.error) throw new Error("Wikimedia query failed.");
  return Object.values(data?.query?.pages ?? {});
}

async function lookupWikipediaPage(subject, signal) {
  const title = normalizeIllustrationSubject(subject);
  if (!title) return null;
  const deadline = AbortSignal.timeout(TIMEOUT);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const pages = await wikiQuery(WIKIPEDIA, {
    titles: title, redirects: "1", prop: "pageimages|pageprops", ppprop: "disambiguation",
    piprop: "thumbnail|name", pilicense: "free", pithumbsize: "480",
  }, requestSignal);
  return pages.find(page => page && !Object.hasOwn(page, "missing") &&
    !Object.hasOwn(page, "invalid") && !Object.hasOwn(page.pageprops ?? {}, "disambiguation") &&
    (page.ns === undefined || page.ns === 0)) ?? null;
}

// Commons metadata can contain links and HTML. Only plain text crosses the
// contract; the linked file page retains the full authoritative attribution.
function plainText(value) {
  if (typeof value !== "string") return "";
  return value.replace(/<[^>]*>/g, " ").replace(/&(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[\da-f]+);/gi, entity => {
    const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
    const key = entity.slice(1, -1).toLowerCase();
    if (Object.hasOwn(named, key)) return named[key];
    const n = key.startsWith("#x") ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "";
  }).replace(/\s+/g, " ").trim().slice(0, 1000);
}

function trustedUrl(value, host) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === host && !url.username && !url.password && !url.port ? url.href : null;
  } catch { return null; }
}

async function lookupDictionaryIllustration(subject, signal) {
  // Bound the complete two-request operation, including response body reads.
  const deadline = AbortSignal.timeout(TIMEOUT);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const page = await lookupWikipediaPage(subject, requestSignal);
  const thumbnail = trustedUrl(page?.thumbnail?.source, "upload.wikimedia.org");
  if (!page || page.ns !== 0 || !thumbnail || typeof page.title !== "string" ||
      typeof page.pageimage !== "string" || page.pageimage.includes("|")) return null;
  const width = page.thumbnail.width, height = page.thumbnail.height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width > 10000 || height > 10000) return null;

  const files = await wikiQuery(COMMONS, {
    titles: `File:${page.pageimage}`, redirects: "1", prop: "imageinfo",
    iiprop: "url|mime|extmetadata", iiextmetadatafilter: "Artist|Credit|Attribution|LicenseShortName|LicenseUrl|Restrictions",
  }, requestSignal);
  const file = files.find(file => file?.ns === 6 && !Object.hasOwn(file, "missing"));
  const info = file?.imageinfo?.[0];
  const sourceUrl = trustedUrl(info?.descriptionurl, "commons.wikimedia.org");
  const original = trustedUrl(info?.url, "upload.wikimedia.org");
  // Do not attribute a similarly named local Wikipedia file to Commons.
  if (!sourceUrl || !original || !new URL(original).pathname.startsWith("/wikipedia/commons/") ||
      !new URL(thumbnail).pathname.startsWith("/wikipedia/commons/") ||
      !/^image\/(?:jpeg|png|webp|gif|svg\+xml|tiff)$/.test(info?.mime ?? "")) return null;
  // Match the actual Commons original, not merely the filename returned by
  // Wikipedia. Thumbnails insert /thumb and a size-specific trailing segment.
  try {
    const originalPath = decodeURIComponent(new URL(original).pathname);
    const thumbnailPath = decodeURIComponent(new URL(thumbnail).pathname);
    if (thumbnailPath !== originalPath && !thumbnailPath.startsWith(originalPath.replace("/wikipedia/commons/", "/wikipedia/commons/thumb/") + "/")) return null;
  } catch { return null; }
  const meta = info.extmetadata ?? {};
  const license = plainText(meta.LicenseShortName?.value);
  // Older Creative Commons metadata often uses the HTTP form of the deed.
  const rawLicenseUrl = meta.LicenseUrl?.value;
  const licenseUrl = trustedUrl(typeof rawLicenseUrl === "string" ? rawLicenseUrl.replace(/^http:\/\/creativecommons\.org\//i, "https://creativecommons.org/") : null, "creativecommons.org");
  const publicDomain = /^(?:public domain|cc0(?: 1\.0)?|pdm(?: 1\.0)?)$/i.test(license);
  const cc = /^CC BY(?:-SA)? [1-4]\.\d(?: [A-Z]{2})?$/i.test(license) && licenseUrl &&
    /^\/licenses\/(?:by|by-sa)\//.test(new URL(licenseUrl).pathname);
  const attribution = plainText(meta.Attribution?.value) || [plainText(meta.Artist?.value), plainText(meta.Credit?.value)].filter(Boolean).join(" · ");
  if ((!publicDomain && !cc) || (!publicDomain && !attribution) || plainText(meta.Restrictions?.value)) return null;
  return {
    url: thumbnail, width, height, subject: page.title,
    articleUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`,
    sourceUrl, license, licenseUrl, attribution,
  };
}

module.exports = { normalizeIllustrationSubject, lookupWikipediaPage, lookupDictionaryIllustration };
