const express = require("express");
const fs = require("node:fs/promises");
const { existsSync, readFileSync } = require("node:fs");
const path = require("node:path");
const { createHmac, randomBytes, timingSafeEqual } = require("node:crypto");
const { authenticateToken } = require("../middleware/auth");

const sources = [
  { id: "COLLINS-CCADF", name: "Collins COBUILD" },
  { id: "OALD10", name: "Oxford Advanced Learner’s" },
  { id: "Oxford-Collocations", name: "Oxford Collocations" },
  { id: "Oxford-Thesaurus", name: "Oxford Learner’s Thesaurus" },
  { id: "SANSEIDO-ACE3", name: "エースクラウン英和辞典" },
  { id: "SANSEIDO-ACE3-JE", name: "エースクラウン補足和英辞典" },
  { id: "Shogakukan-DJS", name: "大辞泉" },
  { id: "Shogakukan-NDS", name: "精選版 日本国語大辞典" },
];
const readerTheme = readFileSync(path.join(__dirname, "../styles/dictionary-reader.css"), "utf8");
const collocationsTheme = readFileSync(path.join(__dirname, "../styles/oxford-collocations.css"), "utf8");
const contrastScript = readFileSync(path.join(__dirname, "../assets/dictionary-contrast.js"), "utf8");
const repairContrast = `<script type="application/javascript">//<![CDATA[
${contrastScript}
//]]></script>`;
const darkDocument = '<meta name="color-scheme" content="dark"/>' +
  '<style>html { color-scheme: dark; background-color: var(--background, #1c1c1e); }</style>';
const entryFilename = /^\d{6}\.xhtml$/;
const drawerDocument = /^\/browser\/(?:\d{6}\.xhtml|(?:appendix|appendix-lists|usage)\/.+\.x?html)$/i;
const documentPolicy = [
  "sandbox allow-scripts",
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "media-src 'self' https://oald10.dictionarystore.com",
  "font-src 'self'",
  "frame-src 'self'",
  "base-uri 'none'",
].join("; ");

// The sandboxed frame can report its loaded document without sharing its origin.
const reportDocument = String.raw`<script type="application/javascript">//<![CDATA[
document.addEventListener("DOMContentLoaded", function () {
  var word;
  if (/\/\d{6}\.xhtml$/.test(location.pathname)) {
    var headword = document.querySelector("hw") ||
      document.querySelector("Headword, headword") || document.querySelector("xw, 見出");
    if (headword) {
      var label = headword.cloneNode(true);
      label.querySelectorAll("hwy, 分綴").forEach(function (node) { node.remove(); });
      word = label.textContent.replace(/\s+/g, " ").trim();
    }
  }
  window.parent.postMessage({type: "plato-dictionary-page", url: location.href, word: word}, "*");
  var pending = false;
  var root = document.scrollingElement || document.documentElement;
  function reportScroll() {
    pending = false;
    window.parent.postMessage({type: "plato-dictionary-scroll", before: Math.max(0, root.scrollTop), after: Math.max(0, root.scrollHeight - root.clientHeight - root.scrollTop)}, "*");
  }
  function scheduleScroll() {
    if (!pending) { pending = true; requestAnimationFrame(reportScroll); }
  }
  window.addEventListener("scroll", scheduleScroll, {passive: true});
  window.addEventListener("resize", scheduleScroll);
  window.addEventListener("load", scheduleScroll);
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(scheduleScroll).observe(document.body);
  window.addEventListener("message", function (event) {
    if (event.source !== window.parent || !event.data || event.data.type !== "plato-dictionary-measure" || !Number.isFinite(event.data.inset)) return;
    var inset = Math.max(0, Math.min(100, event.data.inset));
    var contentInset = Number.isFinite(event.data.contentInset) ? Math.max(0, Math.min(100, event.data.contentInset)) : 16;
    document.body.style.paddingBlockStart = (inset + contentInset) + "px";
    scheduleScroll();
  });
  scheduleScroll();
});
//]]></script>`;
const appendixTailBytes = 128 * 1024;
const normalize = (value) =>
  value.normalize("NFKC").toLowerCase().replace(/[·|ˈˌ]/g, "").trim();

function createDictionariesRouter({
  root = process.env.PLATO_DICTIONARY_ROOT ||
    path.join(__dirname, "..", "..", "..", "dictionaries"),
} = {}) {
  const router = express.Router();
  const signingKey = randomBytes(32);
  const indexes = new Map();

  function sign(id, expiry) {
    return createHmac("sha256", signingKey).update(`${id}:${expiry}`).digest();
  }

  function browserUrl(id) {
    // Frames and media cannot send the drawer's Authorization header. A signed
    // path grants temporary access and keeps the extract's relative URLs intact.
    const expiry = Date.now() + 2 * 60 * 60 * 1000;
    const signature = sign(id, expiry).toString("hex");
    return `/api/dictionaries/assets/${id}/${expiry}-${signature}/browser/`;
  }

  for (const { id } of sources) {
    const directory = path.resolve(root, id);
    router.use(`/api/dictionaries/assets/${id}/:access`, async (req, res, next) => {
      const match = /^(\d{13})-([0-9a-f]{64})$/.exec(req.params.access);
      if (!match || Number(match[1]) <= Date.now() ||
          !timingSafeEqual(Buffer.from(match[2], "hex"), sign(id, match[1]))) {
        return res.sendStatus(404);
      }
      let assetPath;
      try {
        assetPath = decodeURIComponent(req.path);
      } catch {
        return res.sendStatus(404);
      }
      if (assetPath.includes("\\") || assetPath.split("/").some(
        (part) => part === "." || part === "..",
      ) || (!assetPath.startsWith("/browser/") && !/^\/aac\/\d{6}\.aac$/.test(assetPath))) {
        return res.sendStatus(404);
      }
      res.set("Referrer-Policy", "no-referrer");
      res.set("X-Content-Type-Options", "nosniff");
      if (assetPath === "/browser/theme.css" && (req.method === "GET" || req.method === "HEAD")) {
        // Keep the exporter’s imports and apply reader styling without rewriting the extract.
        try {
          const theme = await fs.readFile(path.join(directory, "browser", "theme.css"), "utf8");
          const override = id === "Oxford-Collocations" ? collocationsTheme : "";
          return res.type("css").set("Cache-Control", "private, no-store")
            .send(`${theme}\n${readerTheme}\n${override}`);
        } catch (error) {
          if (error.code === "ENOENT") return res.sendStatus(404);
          return next(error);
        }
      }
      if (drawerDocument.test(assetPath) && !assetPath.split("/").some((part) => part.startsWith(".")) &&
          (req.method === "GET" || req.method === "HEAD")) {
        try {
          const document = await fs.readFile(path.join(directory, assetPath.slice(1)), "utf8");
          const page = document
            .replace(/<head\b[^>]*>/i, (open) => open + darkDocument)
            .replace(/<\/head\s*>/i, (close) => repairContrast + reportDocument + close);
          return res.type(assetPath.endsWith(".xhtml") ? "application/xhtml+xml" : "text/html")
            .set({ "Cache-Control": "private, no-store", "Content-Security-Policy": documentPolicy })
            .send(page);
        } catch (error) {
          if (error.code === "ENOENT" || error.code === "EISDIR") return res.sendStatus(404);
          return next(error);
        }
      }
      next();
    }, express.static(directory, {
      index: false,
      redirect: false,
      cacheControl: false,
      setHeaders(res, filename) {
        res.setHeader("Cache-Control", "private, no-store");
        if (/\.x?html$/i.test(filename)) {
          res.setHeader("Content-Security-Policy", documentPolicy);
        }
      },
    }));
  }

  const indexPath = (id) => path.resolve(root, id, "browser", "index.xhtml");

  const installedSources = () => sources.filter(({ id }) => existsSync(indexPath(id)));

  function cleanAppendices(nodes) {
    if (!Array.isArray(nodes)) return [];
    return nodes.flatMap((node) => {
      if (typeof node?.name !== "string") return [];
      const children = cleanAppendices(node.children);
      if (children.length) return [{ name: node.name, children }];
      const file = node.file;
      if (typeof file !== "string" || !/^(?:appendix|appendix-lists|usage)\/[^\\?#%:]+\.(?:x?html|pdf)$/i.test(file) ||
          file.split("/").some((part) => part === "." || part === ".." || !part)) return [];
      return [{ name: node.name, file }];
    });
  }

  async function getAppendices(id) {
    const handle = await fs.open(indexPath(id), "r");
    try {
      // The exporter puts the appendix manifest after the large headword index.
      const { size } = await handle.stat();
      const tail = Buffer.alloc(Math.min(size, appendixTailBytes));
      const { bytesRead } = await handle.read(tail, 0, tail.length, size - tail.length);
      const raw = tail.toString("utf8", 0, bytesRead).match(/^[\t ]*var appendices = (\[[^\r\n]*\]);\r?$/m)?.[1];
      return raw ? cleanAppendices(JSON.parse(raw)) : [];
    } finally {
      await handle.close();
    }
  }

  router.get("/api/dictionaries", authenticateToken, async (_req, res) => {
    const dictionaries = await Promise.all(installedSources().map(async (source) => {
      const url = browserUrl(source.id);
      const iconPath = path.resolve(root, source.id, "browser", "icon.png");
      const appendices = await getAppendices(source.id).catch((error) => {
        console.error("Failed to read dictionary appendices:", error);
        return [];
      });
      return { ...source, browserUrl: url, iconUrl: existsSync(iconPath) ? url + "icon.png" : null, appendices };
    }));
    res.set("Cache-Control", "no-store").json({ dictionaries });
  });

  async function getIndex(id) {
    const filename = indexPath(id);
    const { mtimeMs, size } = await fs.stat(filename);
    const cached = indexes.get(id);
    if (cached?.mtimeMs === mtimeMs && cached.size === size) return cached.entries;
    const entries = fs.readFile(filename, "utf8").then((document) => {
      const raw = document.match(/^[\t ]*var entries = (\[.*\]);\r?$/m)?.[1];
      if (!raw) throw new Error(`Missing headword index in ${id}`);
      return JSON.parse(raw)
        .filter(({ file, word }) => entryFilename.test(file) && typeof word === "string")
        .map(({ file, word }) => ({ file, word, key: normalize(word) }));
    });
    indexes.set(id, { mtimeMs, size, entries });
    try {
      return await entries;
    } catch (error) {
      if (indexes.get(id)?.entries === entries) indexes.delete(id);
      throw error;
    }
  }

  function findEntries(entries, query, limit, includeSubstring = false) {
    const exact = [];
    const prefix = [];
    const substring = [];
    for (const { key, file, word } of entries) {
      if (key === query) {
        exact.push({ file, word });
        if (exact.length === limit) break;
      } else if (key.startsWith(query)) {
        if (prefix.length < limit) prefix.push({ file, word });
      } else if (includeSubstring && substring.length < limit && key.includes(query)) {
        substring.push({ file, word });
      }
    }
    return exact.concat(prefix, substring).slice(0, limit);
  }

  router.get("/api/dictionaries/lookup", authenticateToken, async (req, res) => {
    const query = typeof req.query.q === "string" ? normalize(req.query.q) : "";
    if (!query || query.length > 200) {
      return res.status(400).json({ error: "Enter a term of up to 200 characters." });
    }
    const matches = [];
    const unavailable = [];
    const requested = typeof req.query.sources === "string" ? new Set(req.query.sources.split(",")) : null;
    // Cold indexes are loaded one at a time to keep lookup memory bounded.
    for (const { id } of installedSources()) {
      if (requested && !requested.has(id)) continue;
      if (res.destroyed) return;
      try {
        const entries = findEntries(await getIndex(id), query, 250, true);
        if (entries.length) matches.push({ id, browserUrl: browserUrl(id), entries });
      } catch (error) {
        console.error("Failed to search dictionary:", error);
        unavailable.push(id);
      }
    }
    res.set("Cache-Control", "no-store").json({ matches, unavailable });
  });

  router.get("/api/dictionaries/:id/lookup", authenticateToken, async (req, res) => {
    const source = sources.find(({ id }) => id === req.params.id);
    if (!source) return res.status(404).json({ error: "Dictionary unavailable." });
    const query = typeof req.query.q === "string" ? normalize(req.query.q) : "";
    if (!query || query.length > 200) {
      return res.status(400).json({ error: "Enter a term of up to 200 characters." });
    }
    try {
      res.set("Cache-Control", "no-store").json({
        browserUrl: browserUrl(source.id),
        entries: findEntries(await getIndex(source.id), query, 30),
      });
    } catch (error) {
      if (error.code === "ENOENT") {
        return res.status(404).json({ error: "Dictionary unavailable." });
      }
      console.error("Failed to read dictionary index:", error);
      res.status(500).json({ error: "Failed to load dictionary." });
    }
  });

  return router;
}

module.exports = { createDictionariesRouter };
