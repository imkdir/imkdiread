const express = require("express");
const fs = require("node:fs/promises");
const { existsSync } = require("node:fs");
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
const entryFilename = /^\d{6}\.xhtml$/;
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
    router.use(`/api/dictionaries/assets/${id}/:access`, (req, res, next) => {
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
      next();
    }, express.static(directory, {
      index: false,
      redirect: false,
      cacheControl: false,
      setHeaders(res, filename) {
        res.setHeader("Cache-Control", "private, no-store");
        if (/\.x?html$/i.test(filename)) {
          res.setHeader("Content-Security-Policy", [
            "sandbox allow-scripts",
            "default-src 'none'",
            "script-src 'unsafe-inline'",
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data:",
            "media-src 'self' https://oald10.dictionarystore.com",
            "font-src 'self'",
            "frame-src 'self'",
            "base-uri 'none'",
          ].join("; "));
        }
      },
    }));
  }

  const indexPath = (id) => path.resolve(root, id, "browser", "index.xhtml");

  router.get("/api/dictionaries", authenticateToken, (_req, res) => {
    res.set("Cache-Control", "no-store").json({
      dictionaries: sources.filter(({ id }) => existsSync(indexPath(id)))
        .map((source) => ({ ...source, browserUrl: browserUrl(source.id) })),
    });
  });

  async function getIndex(id) {
    const filename = indexPath(id);
    const { mtimeMs, size } = await fs.stat(filename);
    const cached = indexes.get(id);
    if (cached?.mtimeMs === mtimeMs && cached.size === size) return cached.entries;
    const document = await fs.readFile(filename, "utf8");
    const raw = document.match(/^\s*var entries = (\[.*\]);\r?$/m)?.[1];
    if (!raw) throw new Error(`Missing headword index in ${id}`);
    const entries = JSON.parse(raw)
      .filter(({ file, word }) => entryFilename.test(file) && typeof word === "string")
      .map(({ file, word }) => ({ file, word, key: normalize(word) }));
    indexes.set(id, { mtimeMs, size, entries });
    return entries;
  }

  router.get("/api/dictionaries/:id/lookup", authenticateToken, async (req, res) => {
    const source = sources.find(({ id }) => id === req.params.id);
    if (!source) return res.status(404).json({ error: "Dictionary unavailable." });
    const query = typeof req.query.q === "string" ? normalize(req.query.q) : "";
    if (!query || query.length > 200) {
      return res.status(400).json({ error: "Enter a term of up to 200 characters." });
    }
    try {
      const entries = await getIndex(source.id);
      const exact = [];
      const prefix = [];
      for (const { key, file, word } of entries) {
        if (key === query) {
          if (exact.length < 30) exact.push({ file, word });
        } else if (key.startsWith(query) && prefix.length < 30) {
          prefix.push({ file, word });
        }
      }
      res.set("Cache-Control", "no-store").json({
        browserUrl: browserUrl(source.id),
        entries: exact.concat(prefix).slice(0, 30),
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
