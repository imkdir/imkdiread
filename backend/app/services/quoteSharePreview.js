const crypto = require("node:crypto");
const { existsSync } = require("node:fs");
const path = require("node:path");
const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const exec = promisify(execFile);
const { publicationForQuote } = require("../utils/bibliography");
const { createPdfPreviewCache } = require("./pdfPreviewCache");

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_LAYOUT_BYTES = 4 * 1024 * 1024;
const CACHE_BYTES = 24 * 1024 * 1024;
const CACHE_ENTRIES = 32;
const MAX_RENDER_JOBS = 2;
// Version text-card layout independently so unchanged PDF images stay cached.
const PDF_PREVIEW_VERSION = 5;
const QUOTE_CARD_PREVIEW_VERSION = 6;
const PREVIEW_VARIANTS = new Set(["pdf-excerpt", "quote-card"]);
const EFFECTS = new Set(["blur", "fade", "erase", "ink", "sepia", "spotlight", "redact", "blueprint", "graphite", "ruling"]);
const COLOR_EFFECTS = new Set(["underline", "marker"]);
const EFFECT_COLORS = new Set(["red", "orange", "yellow", "green", "blue", "purple", "pink"]);
const DEFAULT_STYLE = "spotlight-30";
const DEFAULT_TEXT_STYLE = "text6-classic-regular-0-128-dark";
function validPdfStyle(style) {
  if (typeof style !== "string") return false;
  const match = /^([a-z]+)-(0|[1-9]\d{0,2})(?:-([a-z]+)(?:-(0|[1-9]\d{0,2})(?:\.(\d{1,2}))?)?)?$/.exec(style);
  if (!match || Number(match[2]) > 100) return false;
  const [, effect, , color, whole, fractional] = match;
  if (!COLOR_EFFECTS.has(effect)) return EFFECTS.has(effect) && color === undefined;
  if (!EFFECT_COLORS.has(color)) return false;
  // Older signed annotation styles have no size suffix and retain their
  // original rendering. New styles carry PDF points or line-height percent.
  if (whole === undefined) return true;
  const size = Number(fractional === undefined ? whole : `${whole}.${fractional}`);
  return effect === "underline" ? size >= 0.25 && size <= 4 : fractional === undefined && size >= 25 && size <= 150;
}
// Text-card styles are independent of PDF effects, and signed with the variant.
function validTextStyle(style) {
  if (typeof style !== "string") return false;
  const match = /^text[23456]?-(classic|garamond|baskerville|roman|charter|sans|mono)-(regular|medium|bold)-(0|[1-9]\d?)-(1\d\d)-(dark|white|eink|ivory|parchment|linen)$/.exec(style);
  if (!match) return false;
  const size = Number(match[3]), spacing = Number(match[4]);
  return (size === 0 || (size >= 28 && size <= 76)) && spacing >= 100 && spacing <= 180;
}
function validStyle(style, variant) {
  return variant === "quote-card" ? validTextStyle(style) : variant === "pdf-excerpt" && validPdfStyle(style);
}
const PNG_HEADER = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function parseOrigin(value) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password &&
      url.pathname === "/" && !url.search && !url.hash ? url.origin : null;
  } catch { return null; }
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function excerpt(value, limit) {
  const text = String(value).replace(/\s+/gu, " ").trim();
  const chars = Array.from(text);
  return chars.length > limit ? chars.slice(0, limit - 1).join("") + "…" : text;
}

function createQuoteSharePreview({ db, hostedPdfs, origin, secret, development = false }) {
  const publicOrigin = parseOrigin(origin);
  const localPython = path.resolve(__dirname, "../../.venv/bin/python3");
  const python = process.env.PLATO_PREVIEW_PYTHON ||
    (development && existsSync(localPython) ? localPython : "python3");
  const read = db.prepare(`SELECT q.id, q.quote, q.page_number, q.source_pdf, q.source_association_id, q.user_id, q.work_id, q.created_at, w.title, w.dropbox_link, w.translators, w.editors,
    (SELECT group_concat(name, ', ') FROM (SELECT a.name FROM work_authors wa
      JOIN authors a ON a.id = wa.author_id WHERE wa.work_id = w.id ORDER BY a.name)) AS authors
    FROM work_quotes q JOIN works w ON w.id = q.work_id AND q.quote_hidden = 0
    WHERE q.id = ? AND q.personal_work_id IS NULL AND q.private_source_membership_id IS NULL`);
  // Historical copy receipts are read-only compatibility evidence for existing artwork and recovery.
  const sharedState = db.prepare("SELECT variant, capability, style FROM quote_share_state WHERE quote_id = ?");
  const assetRead = db.prepare(`SELECT image FROM quote_preview_assets
    WHERE quote_id = ? AND variant = ? AND style = ? AND content_revision = ?`);
  const assetHeader = db.prepare(`SELECT substr(image, 1, 24) AS header FROM quote_preview_assets
    WHERE quote_id = ? AND variant = ? AND style = ? AND content_revision = ?`);
  const assetStyles = db.prepare(`SELECT variant, style FROM quote_preview_assets
    WHERE quote_id = ? AND content_revision = ? ORDER BY created_at DESC, variant, style`);
  const assetWrite = db.prepare(`INSERT INTO quote_preview_assets
    (quote_id, variant, style, content_revision, image, created_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(quote_id, variant, style) DO UPDATE SET content_revision = excluded.content_revision,
      image = excluded.image, created_at = excluded.created_at`);
  const ownedAssetIds = db.prepare(`SELECT DISTINCT a.quote_id AS id FROM quote_preview_assets a
    JOIN work_quotes q ON q.id = a.quote_id WHERE q.user_id = ? ORDER BY a.quote_id`);
  const legacySharedIds = db.prepare(`SELECT s.quote_id AS id FROM quote_share_state s
    JOIN work_quotes q ON q.id = s.quote_id WHERE q.user_id = ? ORDER BY s.quote_id`);

  function contentRevision(row) {
    return crypto.createHash("sha256").update(JSON.stringify([
      row.id, row.user_id, row.work_id, row.quote, row.page_number, row.source_association_id ?? row.source_pdf,
    ])).digest("hex");
  }
  function durableImage(row, variant, style) {
    if (!row.user_id || !PREVIEW_VARIANTS.has(variant)) return null;
    const revision = contentRevision(row);
    const asset = assetRead.get(row.id, variant, style ?? "", revision);
    return asset?.image.subarray(0, 8).equals(PNG_HEADER)
      ? { bytes: asset.image, kind: variant, style, contentRevision: revision } : null;
  }
  function retainAsset(row, variant, style, result, isCurrent) {
    if (!row.user_id || !PREVIEW_VARIANTS.has(variant) || result.kind !== variant ||
        !result.bytes?.subarray(0, 8).equals(PNG_HEADER) || result.bytes.length > MAX_IMAGE_BYTES || !isCurrent()) return null;
    const revision = contentRevision(row);
    assetWrite.run(row.id, variant, style ?? "", revision, result.bytes, Date.now());
    return { bytes: result.bytes, kind: variant, contentRevision: revision };
  }
  function preferredAsset(row) {
    const styles = assetStyles.all(row.id, contentRevision(row));
    const shared = sharedState.get(row.id);
    return styles.find(asset => asset.variant === shared?.variant && asset.style === (shared.style ?? "")) ??
      styles.find(asset => asset.variant === "pdf-excerpt") ?? styles[0];
  }
  function previewSize(row, asset) {
    if (!asset) return undefined;
    const header = assetHeader.get(row.id, asset.variant, asset.style, contentRevision(row))?.header;
    if (!header || header.length !== 24 || !header.subarray(0, 8).equals(PNG_HEADER) ||
        header.readUInt32BE(8) !== 13 || header.toString("ascii", 12, 16) !== "IHDR") return undefined;
    const width = header.readUInt32BE(16), height = header.readUInt32BE(20);
    return width > 0 && height > 0 ? { width, height } : undefined;
  }
  const readTags = db.prepare("SELECT name FROM quote_tags WHERE quote_id = ? ORDER BY rowid");
  const readAuthors = db.prepare(`SELECT a.name FROM work_authors wa
    JOIN authors a ON a.id = wa.author_id WHERE wa.work_id = ? ORDER BY a.name`);
  // Both canvas and semantic search admit exactly the same owned notes.
  // Search needs no PNG header, tags, authors or preview recovery.
  function* ownedPreviewRows(ownerId) {
    const ids = new Set(ownedAssetIds.all(ownerId).map(({ id }) => id));
    for (const { id } of legacySharedIds.all(ownerId)) ids.add(id);
    for (const id of [...ids].sort((a, b) => a - b)) {
      const row = getQuote(id);
      if (!row || row.user_id !== ownerId) continue;
      const chosen = preferredAsset(row);
      const shared = currentShared(row);
      if (chosen || shared) yield { row, chosen, shared };
    }
  }
  function listOwnedAssets(ownerId) {
    return Array.from(ownedPreviewRows(ownerId), ({ row, chosen, shared }) => {
      const needsRecovery = !chosen || Boolean(shared && (chosen.variant !== shared.variant || chosen.style !== (shared.style ?? "")));
      return { id: row.id, workId: row.work_id, text: row.quote, title: row.title, authors: readAuthors.all(row.work_id).map(({ name }) => name), createdAt: row.created_at,
        previewSize: needsRecovery ? undefined : previewSize(row, chosen),
        tags: readTags.all(row.id).map(({ name }) => name),
        needsRecovery };
    });
  }
  function listSemanticSources(ownerId) {
    return Array.from(ownedPreviewRows(ownerId), ({ row }) => ({ id: row.id, text: row.quote }));
  }
  function currentShared(row) {
    const shared = sharedState.get(row.id);
    return shared && authorized(row.id, shared.capability, shared.variant, shared.style ?? undefined) ? shared : null;
  }
  async function ownedAsset(id, ownerId, signal) {
    const row = getQuote(id);
    if (!row || row.user_id !== ownerId) return null;
    const shared = currentShared(row);
    if (shared) {
      const retained = durableImage(row, shared.variant, shared.style ?? undefined);
      if (retained) return retained;
      // An old copied link proves that a preview was made; recover that exact
      // variant lazily, rather than generating every saved quote on Home entry.
      if (shared.variant === "quote-card" || pdfWitness(row)) {
        const recovered = await image(row, shared.capability, shared.variant, shared.style ?? undefined, signal);
        if (recovered && !recovered.unavailable && canPublish(id, recovered)) return recovered;
      }
    }
    const chosen = preferredAsset(row);
    return chosen ? durableImage(row, chosen.variant, chosen.style) : null;
  }

  const cache = new Map();
  const inFlight = new Map();
  let cacheBytes = 0;
  let pdfCache;
  // Development retains its live renderer by default; opt in explicitly when
  // inspecting cache behavior. A cache failure must not disable link previews.
  const cacheEnabled = process.env.PLATO_PREVIEW_CACHE === "on" ||
    (!development && process.env.PLATO_PREVIEW_CACHE !== "off");
  function cacheFailure(error) {
    console.warn("PDF preview cache unavailable:", error.code || error.name);
    pdfCache = undefined;
  }
  if (cacheEnabled) {
    try { pdfCache = createPdfPreviewCache(db, PDF_PREVIEW_VERSION); }
    catch (error) { cacheFailure(error); }
  }

  function getQuote(id) {
    if (!/^\d+$/.test(String(id)) || !Number.isSafeInteger(Number(id)) || Number(id) <= 0) return null;
    const row = read.get(Number(id));
    return row ? { ...row, ...publicationForQuote(row, hostedPdfs) } : null;
  }

  // A preview link is an explicit, content-bound capability, not a login token.
  // Editing/deleting the quote or rotating the signing secret invalidates it.
  function tokenFor(row, variant, style) {
    return crypto.createHmac("sha256", secret).update(JSON.stringify([
      "plato-quote-preview-v1", row.id, row.user_id, row.work_id, row.quote, row.page_number, ...(row.source_pdf ? [row.source_pdf] : []),
      ...(variant ? [{ preview: variant }] : []), ...(style ? [{ style }] : []),
    ])).digest("base64url");
  }

  function authorized(id, token, variant, style) {
    if (style !== undefined && !validStyle(style, variant)) return null;
    if (variant !== undefined && !PREVIEW_VARIANTS.has(variant)) return null;
    if (!publicOrigin || !secret || typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const row = getQuote(id);
    if (!row) return null;
    const expected = tokenFor(row, variant, style);
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(token)) ? row : null;
  }

  function previewLinks(row, token, variant, style) {
    const version = variant === "pdf-excerpt" ? PDF_PREVIEW_VERSION : QUOTE_CARD_PREVIEW_VERSION;
    const params = new URLSearchParams({ share: token, v: String(version) });
    if (variant) params.set("preview", variant);
    if (style) params.set("style", style);
    return {
      url: `${publicOrigin}/quote/${row.id}?${params}`,
      imageUrl: `${publicOrigin}/api/quote-share/${row.id}/image.png?${params}`,
    };
  }

  function previewDetails(row) {
    return {
      title: excerpt([row.title, row.subtitle, row.attribution].filter(Boolean).join(" · "), 180),
      publicationTitle: excerpt(row.title, 180),
      attribution: excerpt([row.subtitle, row.attribution].filter(Boolean).join(" · "), 240),
      description: excerpt(row.quote, 280),
    };
  }

  function issue(id, ownerId, requestedStyle) {
    if (requestedStyle !== undefined && !validPdfStyle(requestedStyle) && !validTextStyle(requestedStyle)) return { status: 400, error: "Invalid preview style." };
    if (!publicOrigin || !secret) return { status: 503, error: "Quote sharing is not configured on this server." };
    const row = getQuote(id);
    if (!row || row.user_id !== ownerId) return { status: 404, error: "Shareable quote not found." };
    const stored = sharedState.get(row.id);
    const pdfAvailable = row.quote.length <= 5000 && Boolean(pdfWitness(row));
    const retainedStyles = assetStyles.all(row.id, contentRevision(row));
    const retainedPdf = retainedStyles.find(asset => asset.variant === "pdf-excerpt");
    const retainedText = retainedStyles.find(asset => asset.variant === "quote-card" && validTextStyle(asset.style));
    let pdfStyle = validPdfStyle(requestedStyle) ? requestedStyle : retainedPdf ? (retainedPdf.style || undefined) : (stored?.variant === "pdf-excerpt" ? (stored.style || undefined) : DEFAULT_STYLE);
    if (!pdfAvailable && retainedPdf && !durableImage(row, "pdf-excerpt", pdfStyle)) pdfStyle = retainedPdf.style || undefined;
    const variants = pdfAvailable || retainedPdf ? ["pdf-excerpt", "quote-card"] : ["quote-card"];
    const rememberedTextStyle = retainedText?.style ?? (stored?.variant === "quote-card" ? stored.style : undefined);
    const textStyle = validTextStyle(requestedStyle) ? requestedStyle : (validTextStyle(rememberedTextStyle) ? rememberedTextStyle.replace(/^text[2345]?-(?=classic-)/, "text6-").replace(/^text[2]?[-]/, "text3-") : DEFAULT_TEXT_STYLE);
    return {
      ...previewLinks(row, tokenFor(row)),
      ...previewDetails(row),
      variants: variants.map((kind) => {
        const style = kind === "pdf-excerpt" ? pdfStyle : textStyle;
        return { kind, style, ...previewLinks(row, tokenFor(row, kind, style), kind, style) };
      }),
    };
  }

  function metadata(row, token, variant, style, links = previewLinks(row, token, variant, style)) {
    const { url, imageUrl: image } = links;
    const { title, description } = previewDetails(row);
    const property = (name, value) => `<meta property="${name}" content="${escapeHTML(value)}">`;
    const name = (key, value) => `<meta name="${key}" content="${escapeHTML(value)}">`;
    return [
      `<title>${escapeHTML(title)} · Plato</title>`,
      property("og:type", "article"), property("og:site_name", "Plato"),
      property("og:title", title), property("og:description", description),
      property("og:url", url), property("og:image", image), property("og:image:type", "image/png"),
      property("og:image:alt", excerpt(`Passage from ${title}${row.page_number ? `, page ${row.page_number}` : ""}`, 200)),
      name("twitter:card", "summary_large_image"), name("twitter:title", title),
      name("twitter:description", description), name("twitter:image", image),
      name("twitter:image:alt", excerpt(`Passage from ${title}`, 200)),
      name("description", description), name("robots", "noindex, nofollow"), name("referrer", "no-referrer"),
    ].join("\n");
  }

  function pdfWitness(row) {
    if (!row?.work_id || !Number.isSafeInteger(row.page_number) || row.page_number < 1) return null;
    try {
      const files = hostedPdfs.sourcesForPage(row.work_id, row.page_number, row.source_pdf);
      if (!files.length || files.length > 8 || files.some(({ size }) => size > 200 * 1024 * 1024)) return null;
      return { files, version: JSON.stringify(files.map(({ physicalVersion, membership }) => [physicalVersion, membership])) };
    } catch { return null; }
  }

  function runRenderer(script, data, timeout = 10000, signal) {
    signal?.throwIfAborted();
    // The renderer reads data on stdin, never through shell interpolation or argv.
    return new Promise((resolve, reject) => {
      const group = process.platform !== "win32";
      const child = spawn(python, ["-B", path.join(__dirname, "../assets", script)],
        { stdio: ["pipe", "pipe", development ? "inherit" : "ignore"], windowsHide: true, detached: group });
      const chunks = [];
      let size = 0;
      let failure;
      const stop = (error) => {
        if (failure) return;
        failure = error;
        // The Python renderer may own a Poppler child. Stop the whole group.
        try { if (group && child.pid) process.kill(-child.pid, "SIGKILL"); else child.kill("SIGKILL"); } catch { /* already exited */ }
      };
      const abort = () => stop(signal.reason);
      signal?.addEventListener("abort", abort, { once: true });
      const timer = setTimeout(() => stop(new Error("Quote preview renderer timed out.")), timeout);
      child.stdout.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_IMAGE_BYTES) stop(new Error("Preview image exceeds size limit."));
        else chunks.push(chunk);
      });
      const cleanup = () => { clearTimeout(timer); signal?.removeEventListener("abort", abort); };
      child.on("error", (error) => { cleanup(); reject(error); });
      child.stdin.on("error", (error) => { if (!failure) stop(error); });
      child.on("close", (code) => {
        cleanup();
        if (failure || code !== 0) reject(failure || new Error("Quote preview rendering failed."));
        else resolve(Buffer.concat(chunks));
      });
      child.stdin.end(JSON.stringify(data));
    });
  }

  async function pageLayout(file, page, timeout, signal) {
    const { stdout } = await exec(process.env.PLATO_PREVIEW_PDFTOTEXT || "pdftotext",
      ["-f", page, "-l", page, "-bbox-layout", "-cropbox", file, "-"],
      { encoding: "utf8", maxBuffer: MAX_LAYOUT_BYTES, timeout, signal, killSignal: "SIGKILL", windowsHide: true });
    return stdout;
  }

  async function chooseEdition(row, witness, page, signal) {
    signal?.throwIfAborted();
    if (row.source_pdf || (witness.files.length === 1 && !row.dropbox_link)) return witness.files[0];
    if (row.quote.length > 5000) return null;
    const deadline = Date.now() + 8000;
    let match;
    for (const { file } of witness.files) {
      const remaining = () => Math.max(1, deadline - Date.now());
      if (deadline <= Date.now()) return null;
      let layout;
      try {
        layout = await pageLayout(file, page, remaining(), signal);
      } catch (error) {
        if (/Wrong page range/i.test(error.stderr ?? "")) continue;
        throw error;
      }
      const found = await runRenderer("renderPdfQuotePreview.py", {
        quote: row.quote, layout, matchOnly: true,
      }, remaining(), signal);
      if (found.toString() === "1") {
        if (match) return null;
        match = { file, layout };
      }
    }
    return match;
  }

  async function render(row, witness, variant, style, signal) {
    signal?.throwIfAborted();
    if (witness) {
      try {
        const page = String(row.page_number);
        const edition = await chooseEdition(row, witness, page, signal);
        if (edition) {
          let bytes;
          let kind;
          if (variant === "pdf-excerpt" || process.env.PLATO_PREVIEW_PDF_MODE === "excerpt") {
            if (row.quote.length <= 5000) {
              const layout = edition.layout ?? await pageLayout(edition.file, page, 5000, signal);
              bytes = await runRenderer("renderPdfQuotePreview.py", {
                quote: row.quote, file: edition.file, page: row.page_number, layout, style,
              }, 10000, signal);
              kind = "pdf-excerpt";
            }
          } else {
            ({ stdout: bytes } = await exec(process.env.PLATO_PREVIEW_PDFTOPPM || "pdftoppm",
              ["-f", page, "-l", page, "-scale-to", "1200", "-hide-annotations", "-png", "-singlefile", edition.file],
              { encoding: "buffer", maxBuffer: MAX_IMAGE_BYTES, timeout: 10000, signal, killSignal: "SIGKILL", windowsHide: true }));
            kind = "pdf-page";
          }
          if (bytes?.subarray(0, 8).equals(PNG_HEADER) && pdfWitness(row)?.version === witness.version) {
            return { bytes, kind, ttl: 300000 };
          }
        }
      } catch { signal?.throwIfAborted(); /* An unreadable page or renderer failure leaves the quote card as the preview. */ }
    }
    if (variant === "pdf-excerpt") return { unavailable: true };
    const bytes = await runRenderer("renderQuotePreview.py", {
      quote: row.quote.slice(0, 5000), style: variant === "quote-card" ? style : undefined,
    }, 10000, signal);
    if (!bytes.subarray(0, 8).equals(PNG_HEADER)) throw new Error("Invalid quote preview image.");
    return { bytes, kind: "quote-card", ttl: witness ? 30000 : 300000 };
  }

  function forget(key) {
    const entry = cache.get(key);
    if (entry) cacheBytes -= entry.bytes.length;
    cache.delete(key);
  }

  function bibliographyWitness(row) {
    return JSON.stringify([row.title, row.subtitle, row.attribution, row.publicationVersion, row.dropbox_link]);
  }

  function cacheIdentity(row, token, variant, witness, style) {
    // Renderer changes, signed content, bibliography, rendering mode and the
    // physical PDF witness all participate in cache identity. The revision is
    // shared by full-page and excerpt variants; their keys remain distinct.
    const revision = crypto.createHash("sha256").update(JSON.stringify([
      witness ? PDF_PREVIEW_VERSION : QUOTE_CARD_PREVIEW_VERSION, tokenFor(row), bibliographyWitness(row), witness?.version,
      process.env.PLATO_PREVIEW_PDF_MODE || "page",
    ])).digest("hex");
    const key = crypto.createHash("sha256").update(JSON.stringify([revision, token, variant])).digest("hex");
    const isCurrent = () => {
      const current = authorized(row.id, token, variant, style);
      return Boolean(current && contentRevision(current) === contentRevision(row) && bibliographyWitness(current) === bibliographyWitness(row) &&
        (!witness || pdfWitness(current)?.version === witness.version));
    };
    return { key, revision, isCurrent };
  }

  function cachedImage(row, witness, identity, ownerLookup = false) {
    const { key, revision, isCurrent } = identity;
    if (!isCurrent()) return null;
    if (witness && pdfCache) {
      try {
        const persisted = pdfCache.get(row.id, key, revision, isCurrent);
        if (persisted) return { ...persisted, sourceVersion: witness.version, bibliographyVersion: bibliographyWitness(row) };
      } catch (error) { cacheFailure(error); }
    }
    const cached = development && !ownerLookup ? undefined : cache.get(key);
    if (cached && cached.expires > Date.now()) {
      cache.delete(key); cache.set(key, cached);
      return { bytes: cached.bytes, kind: cached.kind, sourceVersion: witness?.version, bibliographyVersion: bibliographyWitness(row) };
    }
    forget(key);
    return null;
  }

  // Owner-only lookup: never calls render(), waits for an in-flight job, or
  // issues a new public share capability. A cache miss is an ordinary result.
  function cachedForOwner(id, ownerId, promote = false) {
    const row = getQuote(id);
    if (!row || row.user_id !== ownerId) return null;
    // The current retained PDF artwork is sufficient, regardless of whether
    // a public link was ever copied or another variant was rendered later.
    if (!promote) {
      for (const asset of assetStyles.all(row.id, contentRevision(row))) {
        if (asset.variant !== "pdf-excerpt") continue;
        const retained = durableImage(row, asset.variant, asset.style);
        if (retained) return retained;
      }
    }
    // Old cache entries still require their exact historical capability.
    if (!publicOrigin || !secret) return null;
    const shared = sharedState.get(row.id);
    if (!shared || shared.variant !== "pdf-excerpt" || !authorized(id, shared.capability, shared.variant, shared.style ?? undefined)) return null;
    const variant = shared.variant;
    const retained = durableImage(row, variant, shared.style ?? undefined);
    if (retained) return retained;
    // Never start a rendering job or search for an alternative variant here.
    let needsWitness = variant === "pdf-excerpt" && [...cache.values()].some((entry) =>
      entry.quoteId === row.id && entry.variant === variant && entry.expires > Date.now());
    if (variant === "pdf-excerpt" && pdfCache) {
      try { needsWitness = pdfCache.has(row.id) || needsWitness; }
      catch (error) { cacheFailure(error); }
    }
    if (variant === "pdf-excerpt" && !needsWitness) return null;
    const witness = needsWitness ? pdfWitness(row) : null;
    if (variant === "pdf-excerpt" && !witness) return null;
    const identity = cacheIdentity(row, shared.capability, variant, witness, shared.style ?? undefined);
    const result = cachedImage(row, witness, identity, true);
    const current = sharedState.get(row.id);
    if (!result || !identity.isCurrent() || current?.capability !== shared.capability || current.variant !== variant || current.style !== shared.style || result.kind !== "pdf-excerpt") return null;
    const style = shared.style ?? undefined;
    return (promote && retainAsset(row, variant, style, result, identity.isCurrent)) || { ...result, style };
  }

  async function subscribe(job, signal) {
    signal?.throwIfAborted();
    job.users += 1;
    let abort;
    try {
      if (!signal) return await job.promise;
      return await Promise.race([job.promise, new Promise((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener("abort", abort, { once: true });
      })]);
    } finally {
      if (abort) signal.removeEventListener("abort", abort);
      job.users -= 1;
      if (!job.users && !job.settled) job.controller.abort();
    }
  }

  async function image(row, token, variant, style, signal) {
    signal?.throwIfAborted();
    const retained = durableImage(row, variant, style);
    if (retained) return retained;
    const witness = variant === "quote-card" ? null : pdfWitness(row);
    const identity = cacheIdentity(row, token, variant, witness, style);
    const { key, revision, isCurrent } = identity;
    const cached = cachedImage(row, witness, identity);
    if (cached) return cached;
    const existing = inFlight.get(key);
    if (existing && !existing.controller.signal.aborted) return subscribe(existing, signal);
    if (existing) await existing.promise.catch(() => {});
    signal?.throwIfAborted();
    // A replacement may have arrived while the cancelled child was exiting.
    if (inFlight.has(key)) return image(row, token, variant, style, signal);
    if (inFlight.size >= MAX_RENDER_JOBS) return null;
    const job = { controller: new AbortController(), users: 0, settled: false, promise: null };
    job.promise = render(row, witness, variant, style, job.controller.signal).then((result) => {
      job.controller.signal.throwIfAborted();
      if (result.unavailable) return result;
      const { bytes, kind, ttl } = result;
      // Let development requests reflect edits to the renderer immediately.
      if (witness && pdfCache && (kind === "pdf-page" || kind === "pdf-excerpt")) {
        try { pdfCache.put(row.id, key, revision, result, isCurrent); }
        catch (error) { cacheFailure(error); }
      } else if (isCurrent()) {
        // Retain already-generated previews for the cache-only owner view even
        // when disk caching is disabled. Development public renders stay live.
        forget(key);
        cache.set(key, { bytes, kind, quoteId: row.id, variant, expires: Date.now() + ttl });
        cacheBytes += bytes.length;
        while (cache.size > CACHE_ENTRIES || cacheBytes > CACHE_BYTES) forget(cache.keys().next().value);
      }
      if (!isCurrent()) return { unavailable: true };
      return { bytes, kind, sourceVersion: witness?.version, bibliographyVersion: bibliographyWitness(row) };
    }).finally(() => { job.settled = true; if (inFlight.get(key) === job) inFlight.delete(key); });
    inFlight.set(key, job);
    return subscribe(job, signal);
  }

  function canPublish(id, image) {
    const current = getQuote(id);
    if (!current) return false;
    if (image.contentRevision) return contentRevision(current) === image.contentRevision;
    if (bibliographyWitness(current) !== image.bibliographyVersion) return false;
    return image.kind === "quote-card" || Boolean(image.sourceVersion && pdfWitness(current)?.version === image.sourceVersion);
  }

  // Upgrade identifiable legacy images before hosted-file changes or the old
  // cache's next pruning pass. Never guess the style or source of a legacy blob.
  if (pdfCache) {
    const candidates = db.prepare(`SELECT DISTINCT s.quote_id AS id, q.user_id FROM quote_share_state s
      JOIN work_quotes q ON q.id = s.quote_id JOIN quote_pdf_previews p ON p.quote_id = s.quote_id
      WHERE s.variant = 'pdf-excerpt' AND q.user_id IS NOT NULL`).all();
    for (const candidate of candidates) {
      try { cachedForOwner(candidate.id, candidate.user_id, true); }
      catch (error) { console.warn("Legacy quote preview promotion unavailable:", error.code || error.name); }
    }
  }

  async function createOwnedAsset(id, ownerId, args, signal) {
    const row = authorized(...args);
    if (!row || row.user_id !== ownerId || String(row.id) !== String(id)) return;
    const [, token, variant, style] = args;
    const existing = durableImage(row, variant, style);
    if (existing) return existing;
    const result = await image(row, token, variant, style, signal);
    signal?.throwIfAborted();
    if (!result || result.unavailable) return result;
    if (!canPublish(id, result)) return;
    return retainAsset(row, variant, style, result, () => Boolean(authorized(...args)));
  }

  return { issue, authorized, metadata, image, createOwnedAsset, cachedForOwner, listOwnedAssets, listSemanticSources, ownedAsset, canPublish };
}

module.exports = { createQuoteSharePreview };
