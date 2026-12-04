const crypto = require("node:crypto");
const { existsSync } = require("node:fs");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const exec = promisify(execFile);
const { createPdfPreviewCache } = require("./pdfPreviewCache");

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_LAYOUT_BYTES = 4 * 1024 * 1024;
const CACHE_BYTES = 24 * 1024 * 1024;
const CACHE_ENTRIES = 32;
const MAX_RENDER_JOBS = 2;
// Bump when changing either PDF renderer or its output geometry.
const PREVIEW_VERSION = 4;
const PREVIEW_VARIANTS = new Set(["pdf-excerpt", "quote-card"]);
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

function createQuoteSharePreview({ db, staticDir, origin, secret, development = false }) {
  const publicOrigin = parseOrigin(origin);
  const localPython = path.resolve(__dirname, "../../.venv/bin/python3");
  const python = process.env.PLATO_PREVIEW_PYTHON ||
    (development && existsSync(localPython) ? localPython : "python3");
  const read = db.prepare(`SELECT q.id, q.quote, q.page_number, q.source_pdf, q.user_id, q.work_id, w.title, w.dropbox_link,
    (SELECT group_concat(name, ', ') FROM (SELECT a.name FROM work_authors wa
      JOIN authors a ON a.id = wa.author_id WHERE wa.work_id = w.id ORDER BY a.name)) AS authors
    FROM work_quotes q JOIN works w ON w.id = q.work_id
    WHERE q.id = ? AND q.personal_work_id IS NULL`);
  const fileOwner = db.prepare(`SELECT id FROM works WHERE id = ? OR
    substr(?, 1, length(id) + 1) IN (id || '_', id || '-') ORDER BY length(id) DESC LIMIT 1`);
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
    try { pdfCache = createPdfPreviewCache(db, PREVIEW_VERSION); }
    catch (error) { cacheFailure(error); }
  }

  function getQuote(id) {
    if (!/^\d+$/.test(String(id)) || !Number.isSafeInteger(Number(id)) || Number(id) <= 0) return null;
    return read.get(Number(id)) ?? null;
  }

  // A preview link is an explicit, content-bound capability, not a login token.
  // Editing/deleting the quote or rotating the signing secret invalidates it.
  function tokenFor(row, variant) {
    return crypto.createHmac("sha256", secret).update(JSON.stringify([
      "plato-quote-preview-v1", row.id, row.user_id, row.work_id, row.quote, row.page_number, ...(row.source_pdf ? [row.source_pdf] : []),
      ...(variant ? [{ preview: variant }] : []),
    ])).digest("base64url");
  }

  function authorized(id, token, variant) {
    if (variant !== undefined && !PREVIEW_VARIANTS.has(variant)) return null;
    if (!publicOrigin || !secret || typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const row = getQuote(id);
    if (!row) return null;
    const expected = tokenFor(row, variant);
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(token)) ? row : null;
  }

  function previewLinks(row, token, variant) {
    const params = new URLSearchParams({ share: token, v: String(PREVIEW_VERSION) });
    if (variant) params.set("preview", variant);
    return {
      url: `${publicOrigin}/quote/${row.id}?${params}`,
      imageUrl: `${publicOrigin}/api/quote-share/${row.id}/image.png?${params}`,
    };
  }

  function previewDetails(row) {
    return {
      title: excerpt(`${row.title}${row.authors ? ` — ${row.authors}` : ""}`, 180),
      description: excerpt(row.quote, 280),
    };
  }

  function issue(id, ownerId) {
    if (!publicOrigin || !secret) return { status: 503, error: "Quote sharing is not configured on this server." };
    const row = getQuote(id);
    if (!row || row.user_id !== ownerId) return { status: 404, error: "Shareable quote not found." };
    const variants = Number.isSafeInteger(row.page_number) && row.page_number > 0 && row.quote.length <= 5000
      ? ["pdf-excerpt", "quote-card"] : ["quote-card"];
    return {
      ...previewLinks(row, tokenFor(row)),
      ...previewDetails(row),
      variants: variants.map((kind) => ({ kind, ...previewLinks(row, tokenFor(row, kind), kind) })),
    };
  }

  function metadata(row, token, variant) {
    const { url, imageUrl: image } = previewLinks(row, token, variant);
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

  async function pdfWitness(row) {
    if (!Number.isSafeInteger(row.page_number) || row.page_number < 1 ||
        !row.work_id || path.basename(row.work_id) !== row.work_id || /[\\\x00-\x1f]/.test(row.work_id)) return null;
    try {
      const dir = path.join(staticDir, "files");
      const names = row.source_pdf ? [row.source_pdf] : (await fs.readdir(dir))
        .filter((file) => file.startsWith(row.work_id) && /\.pdf$/i.test(file)).sort();
      const candidates = names.filter((name) => {
        if (path.basename(name) !== name || !/\.pdf$/i.test(name) || /[\\\x00-\x1f]/.test(name)) return false;
        const stem = name.slice(0, -4);
        return fileOwner.get(stem, stem)?.id === row.work_id;
      });
      if (!candidates.length || candidates.length > 8) return null;
      const files = [];
      for (const name of candidates) {
        const file = path.join(dir, name);
        const stat = await fs.lstat(file);
        if (!stat.isFile() || stat.size > 200 * 1024 * 1024) return null;
        files.push({ file, version: [name, stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs] });
      }
      return { files, version: JSON.stringify(files.map(({ version }) => version)) };
    } catch { return null; }
  }

  function runRenderer(script, data, timeout = 10000) {
    // The renderer reads data on stdin, never through shell interpolation or argv.
    return new Promise((resolve, reject) => {
      const child = spawn(python, ["-B", path.join(__dirname, "../assets", script)],
        { stdio: ["pipe", "pipe", development ? "inherit" : "ignore"], windowsHide: true });
      const chunks = [];
      let size = 0;
      let failure;
      const stop = (error) => { failure = error; child.kill("SIGKILL"); };
      const timer = setTimeout(() => stop(new Error("Quote preview renderer timed out.")), timeout);
      child.stdout.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_IMAGE_BYTES) stop(new Error("Preview image exceeds size limit."));
        else chunks.push(chunk);
      });
      child.on("error", (error) => { clearTimeout(timer); reject(error); });
      child.stdin.on("error", (error) => { if (!failure) stop(error); });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (failure || code !== 0) reject(failure || new Error("Quote preview rendering failed."));
        else resolve(Buffer.concat(chunks));
      });
      child.stdin.end(JSON.stringify(data));
    });
  }

  async function pageLayout(file, page, timeout) {
    const { stdout } = await exec(process.env.PLATO_PREVIEW_PDFTOTEXT || "pdftotext",
      ["-f", page, "-l", page, "-bbox-layout", "-cropbox", file, "-"],
      { encoding: "utf8", maxBuffer: MAX_LAYOUT_BYTES, timeout, killSignal: "SIGKILL", windowsHide: true });
    return stdout;
  }

  async function chooseEdition(row, witness, page) {
    if (row.source_pdf || (witness.files.length === 1 && !row.dropbox_link)) return witness.files[0];
    if (row.quote.length > 5000) return null;
    const deadline = Date.now() + 8000;
    let match;
    for (const { file } of witness.files) {
      const remaining = () => Math.max(1, deadline - Date.now());
      if (deadline <= Date.now()) return null;
      let layout;
      try {
        layout = await pageLayout(file, page, remaining());
      } catch (error) {
        if (/Wrong page range/i.test(error.stderr ?? "")) continue;
        throw error;
      }
      const found = await runRenderer("renderPdfQuotePreview.py", {
        quote: row.quote, layout, matchOnly: true,
      }, remaining());
      if (found.toString() === "1") {
        if (match) return null;
        match = { file, layout };
      }
    }
    return match;
  }

  async function render(row, witness, variant) {
    if (witness) {
      try {
        const page = String(row.page_number);
        const edition = await chooseEdition(row, witness, page);
        if (edition) {
          let bytes;
          let kind;
          if (variant === "pdf-excerpt" || process.env.PLATO_PREVIEW_PDF_MODE === "excerpt") {
            if (row.quote.length <= 5000) {
              const layout = edition.layout ?? await pageLayout(edition.file, page, 5000);
              bytes = await runRenderer("renderPdfQuotePreview.py", {
                quote: row.quote, file: edition.file, page: row.page_number, layout,
              });
              kind = "pdf-excerpt";
            }
          } else {
            ({ stdout: bytes } = await exec(process.env.PLATO_PREVIEW_PDFTOPPM || "pdftoppm",
              ["-f", page, "-l", page, "-scale-to", "1200", "-hide-annotations", "-png", "-singlefile", edition.file],
              { encoding: "buffer", maxBuffer: MAX_IMAGE_BYTES, timeout: 10000, killSignal: "SIGKILL", windowsHide: true }));
            kind = "pdf-page";
          }
          if (bytes?.subarray(0, 8).equals(PNG_HEADER) && (await pdfWitness(row))?.version === witness.version) {
            return { bytes, kind, ttl: 300000 };
          }
        }
      } catch { /* An unreadable page or renderer failure leaves the quote card as the preview. */ }
    }
    if (variant === "pdf-excerpt") return { unavailable: true };
    const bytes = await runRenderer("renderQuotePreview.py", {
      quote: row.quote.slice(0, 5000), title: row.title.slice(0, 500),
      authors: (row.authors || "").slice(0, 500), page: row.page_number,
    });
    if (!bytes.subarray(0, 8).equals(PNG_HEADER)) throw new Error("Invalid quote preview image.");
    return { bytes, kind: "quote-card", ttl: witness ? 30000 : 300000 };
  }

  function forget(key) {
    const entry = cache.get(key);
    if (entry) cacheBytes -= entry.bytes.length;
    cache.delete(key);
  }

  function cacheIdentity(row, token, variant, witness) {
    // Renderer changes, signed content, bibliography, rendering mode and the
    // physical PDF witness all participate in cache identity. The revision is
    // shared by full-page and excerpt variants; their keys remain distinct.
    const revision = crypto.createHash("sha256").update(JSON.stringify([
      PREVIEW_VERSION, tokenFor(row), row.title, row.authors, row.dropbox_link, witness?.version,
      process.env.PLATO_PREVIEW_PDF_MODE || "page",
    ])).digest("hex");
    const key = crypto.createHash("sha256").update(JSON.stringify([revision, token, variant])).digest("hex");
    const isCurrent = () => {
      const current = authorized(row.id, token, variant);
      return Boolean(current && current.title === row.title && current.authors === row.authors && current.dropbox_link === row.dropbox_link);
    };
    return { key, revision, isCurrent };
  }

  function cachedImage(row, witness, identity) {
    const { key, revision, isCurrent } = identity;
    if (!isCurrent()) return null;
    if (witness && pdfCache) {
      try {
        const persisted = pdfCache.get(row.id, key, revision, isCurrent);
        if (persisted) return persisted;
      } catch (error) { cacheFailure(error); }
    }
    const cached = development ? undefined : cache.get(key);
    if (cached && cached.expires > Date.now()) {
      cache.delete(key); cache.set(key, cached);
      return { bytes: cached.bytes, kind: cached.kind };
    }
    forget(key);
    return null;
  }

  // Owner-only lookup: never calls render(), waits for an in-flight job, or
  // issues a new public share capability. A cache miss is an ordinary result.
  async function cachedForOwner(id, ownerId) {
    const row = getQuote(id);
    if (!row || row.user_id !== ownerId || !publicOrigin || !secret) return null;
    // Cheap admission: do not walk the PDF directory for quotes with no
    // possible cached page/excerpt. The witness is still required for a hit.
    let needsWitness = !development && [...cache.values()].some((entry) => entry.quoteId === row.id && entry.variant !== "quote-card" && entry.expires > Date.now());
    if (pdfCache) {
      try { needsWitness = pdfCache.has(row.id) || needsWitness; }
      catch (error) { cacheFailure(error); }
    }
    const witness = needsWitness ? await pdfWitness(row) : null;
    for (const variant of ["pdf-excerpt", undefined, "quote-card"]) {
      if (variant === "pdf-excerpt" && !witness) continue;
      const source = variant === "quote-card" ? null : witness;
      const identity = cacheIdentity(row, tokenFor(row, variant), variant, source);
      const result = cachedImage(row, source, identity);
      if (result && identity.isCurrent()) return result;
    }
    return null;
  }

  async function image(row, token, variant) {
    const witness = variant === "quote-card" ? null : await pdfWitness(row);
    const identity = cacheIdentity(row, token, variant, witness);
    const { key, revision, isCurrent } = identity;
    const cached = cachedImage(row, witness, identity);
    if (cached) return cached;
    if (inFlight.has(key)) return inFlight.get(key);
    if (inFlight.size >= MAX_RENDER_JOBS) return null;
    const job = render(row, witness, variant).then((result) => {
      if (result.unavailable) return result;
      const { bytes, kind, ttl } = result;
      // Let development requests reflect edits to the renderer immediately.
      if (witness && pdfCache && (kind === "pdf-page" || kind === "pdf-excerpt")) {
        try { pdfCache.put(row.id, key, revision, result, isCurrent); }
        catch (error) { cacheFailure(error); }
      } else if (!development && kind === "quote-card" && isCurrent()) {
        cache.set(key, { bytes, kind, quoteId: row.id, variant, expires: Date.now() + ttl });
        cacheBytes += bytes.length;
        while (cache.size > CACHE_ENTRIES || cacheBytes > CACHE_BYTES) forget(cache.keys().next().value);
      }
      return { bytes, kind };
    }).finally(() => inFlight.delete(key));
    inFlight.set(key, job);
    return job;
  }

  return { issue, authorized, metadata, image, cachedForOwner };
}

module.exports = { createQuoteSharePreview };
