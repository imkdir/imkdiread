const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const exec = promisify(execFile);

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const CACHE_BYTES = 24 * 1024 * 1024;
const CACHE_ENTRIES = 32;
const MAX_RENDER_JOBS = 2;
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

function createQuoteSharePreview({ db, staticDir, origin, secret }) {
  const publicOrigin = parseOrigin(origin);
  const read = db.prepare(`SELECT q.id, q.quote, q.page_number, q.user_id, q.work_id, w.title, w.dropbox_link,
    (SELECT group_concat(name, ', ') FROM (SELECT a.name FROM work_authors wa
      JOIN authors a ON a.id = wa.author_id WHERE wa.work_id = w.id ORDER BY a.name)) AS authors
    FROM work_quotes q JOIN works w ON w.id = q.work_id
    WHERE q.id = ? AND q.personal_work_id IS NULL`);
  const fileOwner = db.prepare(`SELECT id FROM works WHERE id = ? OR
    substr(?, 1, length(id) + 1) IN (id || '_', id || '-') ORDER BY length(id) DESC LIMIT 1`);
  const cache = new Map();
  const inFlight = new Map();
  let cacheBytes = 0;

  function getQuote(id) {
    if (!/^\d+$/.test(String(id)) || !Number.isSafeInteger(Number(id)) || Number(id) <= 0) return null;
    return read.get(Number(id)) ?? null;
  }

  // A preview link is an explicit, content-bound capability, not a login token.
  // Editing/deleting the quote or rotating the signing secret invalidates it.
  function tokenFor(row) {
    return crypto.createHmac("sha256", secret).update(JSON.stringify([
      "plato-quote-preview-v1", row.id, row.user_id, row.work_id, row.quote, row.page_number,
    ])).digest("base64url");
  }

  function authorized(id, token) {
    if (!publicOrigin || !secret || typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const row = getQuote(id);
    if (!row) return null;
    const expected = tokenFor(row);
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(token)) ? row : null;
  }

  function shareURL(row, token) {
    return `${publicOrigin}/quote/${row.id}?share=${encodeURIComponent(token)}`;
  }

  function issue(id, ownerId) {
    if (!publicOrigin || !secret) return { status: 503, error: "Quote sharing is not configured on this server." };
    const row = getQuote(id);
    if (!row || row.user_id !== ownerId) return { status: 404, error: "Shareable quote not found." };
    return { url: shareURL(row, tokenFor(row)) };
  }

  function metadata(row, token) {
    const url = shareURL(row, token);
    const image = `${publicOrigin}/api/quote-share/${row.id}/image.png?share=${encodeURIComponent(token)}`;
    const title = excerpt(`${row.title}${row.authors ? ` — ${row.authors}` : ""}`, 180);
    const description = excerpt(row.quote, 280);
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
    // There is no persisted quote-to-edition association. Only use a hosted PDF
    // when it is the sole plausible edition and its filename has an unambiguous
    // Work boundary. Never fetch a remote URL.
    if (!Number.isSafeInteger(row.page_number) || row.page_number < 1 || row.dropbox_link ||
        !row.work_id || path.basename(row.work_id) !== row.work_id || /[\\\x00-\x1f]/.test(row.work_id)) return null;
    try {
      const dir = path.join(staticDir, "files");
      const candidates = (await fs.readdir(dir)).filter((file) => file.startsWith(row.work_id) && /\.pdf$/i.test(file));
      if (candidates.length !== 1) return null;
      const name = candidates[0];
      const stem = name.slice(0, -4);
      if (fileOwner.get(stem, stem)?.id !== row.work_id) return null;
      const file = path.join(dir, name);
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.size > 200 * 1024 * 1024) return null;
      return { file, version: `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}` };
    } catch { return null; }
  }

  function renderCard(row) {
    // The renderer reads data on stdin, never through shell interpolation or argv.
    return new Promise((resolve, reject) => {
      const child = spawn(process.env.PLATO_PREVIEW_PYTHON || "python3", [path.join(__dirname, "../assets/renderQuotePreview.py")],
        { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
      const chunks = [];
      let size = 0;
      let failure;
      const stop = (error) => { failure = error; child.kill("SIGKILL"); };
      const timer = setTimeout(() => stop(new Error("Quote card renderer timed out.")), 10000);
      child.stdout.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_IMAGE_BYTES) stop(new Error("Preview image exceeds size limit."));
        else chunks.push(chunk);
      });
      child.on("error", (error) => { clearTimeout(timer); reject(error); });
      child.stdin.on("error", (error) => { if (!failure) stop(error); });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (failure || code !== 0) reject(failure || new Error("Quote card rendering failed."));
        else resolve(Buffer.concat(chunks));
      });
      child.stdin.end(JSON.stringify({ quote: row.quote.slice(0, 5000), title: row.title.slice(0, 500),
        authors: (row.authors || "").slice(0, 500), page: row.page_number }));
    });
  }

  async function render(row, witness) {
    if (witness) {
      try {
        const page = String(row.page_number);
        const { stdout } = await exec(process.env.PLATO_PREVIEW_PDFTOPPM || "pdftoppm",
          ["-f", page, "-l", page, "-scale-to", "1200", "-png", "-singlefile", witness.file],
          { encoding: "buffer", maxBuffer: MAX_IMAGE_BYTES, timeout: 10000, killSignal: "SIGKILL", windowsHide: true });
        const current = await pdfWitness(row);
        if (stdout.subarray(0, 8).equals(PNG_HEADER) && current?.version === witness.version) return { bytes: stdout, ttl: 300000 };
      } catch { /* Missing renderer, invalid page or damaged PDF: quote card fallback. */ }
    }
    const bytes = await renderCard(row);
    if (!bytes.subarray(0, 8).equals(PNG_HEADER)) throw new Error("Invalid quote preview image.");
    return { bytes, ttl: witness ? 30000 : 300000 };
  }

  function forget(key) {
    const entry = cache.get(key);
    if (entry) cacheBytes -= entry.bytes.length;
    cache.delete(key);
  }

  async function image(row, token) {
    const witness = await pdfWitness(row);
    const key = crypto.createHash("sha256").update(JSON.stringify([token, row.title, row.authors, witness?.version])).digest("hex");
    const cached = cache.get(key);
    if (cached && cached.expires > Date.now()) {
      cache.delete(key); cache.set(key, cached);
      return cached.bytes;
    }
    forget(key);
    if (inFlight.has(key)) return inFlight.get(key);
    if (inFlight.size >= MAX_RENDER_JOBS) return null;
    const job = render(row, witness).then(({ bytes, ttl }) => {
      cache.set(key, { bytes, expires: Date.now() + ttl });
      cacheBytes += bytes.length;
      while (cache.size > CACHE_ENTRIES || cacheBytes > CACHE_BYTES) forget(cache.keys().next().value);
      return bytes;
    }).finally(() => inFlight.delete(key));
    inFlight.set(key, job);
    return job;
  }

  return { issue, authorized, metadata, image };
}

module.exports = { createQuoteSharePreview };
