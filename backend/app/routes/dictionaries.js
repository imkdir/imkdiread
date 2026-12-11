const express = require("express");
const { createHmac, randomBytes, timingSafeEqual } = require("node:crypto");
const { createDictionaryLibrary, sources, normalize, validFile } = require("../services/dictionaryLibrary");
const documentPolicy = "sandbox; default-src 'none'; style-src 'self'; img-src 'self' data:; media-src 'self'";
const signingWindow = 60 * 60 * 1000;

function createDictionariesRouter({
  authorization,
  root,
} = {}) {
  const { authenticateToken } = authorization;
  const router = express.Router();
  const signingKey = randomBytes(32);
  const library = createDictionaryLibrary(root);

  function sign(id, expiry) {
    return createHmac("sha256", signingKey).update(`${id}:${expiry}`).digest();
  }

  function browserUrl(id) {
    // Keep asset URLs stable across catalogue, search and detail requests so
    // the browser can reuse images and recordings between entries.
    const expiry = (Math.floor(Date.now() / signingWindow) + 2) * signingWindow;
    const signature = sign(id, expiry).toString("hex");
    return `/api/dictionaries/assets/${id}/${expiry}-${signature}/browser/`;
  }

  for (const { id } of sources) {
    const directory = library.directory(id);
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
      const seconds = Math.floor((Number(match[1]) - Date.now()) / 1000);
      res.set({
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": `private, max-age=${Math.min(3600, Math.max(0, seconds))}`,
      });
      next();
    }, express.static(directory, {
      index: false,
      redirect: false,
      cacheControl: false,
      setHeaders(res, filename) {
        if (/\.(?:x?html|svg)$/i.test(filename)) res.setHeader("Content-Security-Policy", documentPolicy);
      },
    }));
  }

  router.get("/api/dictionaries", authenticateToken, async (_req, res) => {
    const dictionaries = (await library.catalogue()).map(({ hasIcon, ...source }) => {
      const url = browserUrl(source.id);
      return { ...source, browserUrl: url, iconUrl: hasIcon ? url + "icon.png" : null };
    });
    res.set("Cache-Control", "no-store").json({ dictionaries });
  });

  router.get("/api/dictionaries/lookup", authenticateToken, async (req, res) => {
    const query = typeof req.query.q === "string" ? normalize(req.query.q) : "";
    if (!query || query.length > 200) {
      return res.status(400).json({ error: "Enter a term of up to 200 characters." });
    }
    const matches = [];
    const unavailable = [];
    const requested = typeof req.query.sources === "string" ? new Set(req.query.sources.split(",")) : null;
    // Cold indexes are loaded one at a time to keep lookup memory bounded.
    for (const { id } of library.installedSources()) {
      if (requested && !requested.has(id)) continue;
      if (res.destroyed) return;
      try {
        const entries = await library.lookup(id, query, 250, true);
        if (entries.length) matches.push({ id, browserUrl: browserUrl(id), entries });
      } catch (error) {
        console.error("Failed to search dictionary:", error);
        unavailable.push(id);
      }
    }
    res.set("Cache-Control", "no-store").json({ matches, unavailable });
  });

  router.get("/api/dictionaries/pronunciations", authenticateToken, async (req, res) => {
    const word = typeof req.query.word === "string" ? req.query.word.trim() : "";
    if (!word || word.length > 200) return res.status(400).json({ error: "Enter a term of up to 200 characters." });
    const clips = await library.pronunciations(word, () => res.destroyed);
    if (res.destroyed) return;
    const recordings = clips.map(({ id, file, ...clip }) => ({
      ...clip, url: browserUrl(id).replace(/browser\/$/, "aac/") + file,
    }));
    res.set("Cache-Control", "no-store").json({ recordings });
  });

  router.get("/api/dictionaries/:id/document", authenticateToken, async (req, res) => {
    const { id } = req.params;
    const { file } = req.query;
    if (!sources.some(source => source.id === id) || !validFile(file) || /\.pdf$/i.test(file)) {
      return res.status(404).json({ error: "Dictionary document unavailable." });
    }
    try {
      const document = await library.readDocument(id, file);
      if (!document) return res.status(422).json({ error: "Couldn’t read dictionary document." });
      res.set("Cache-Control", "no-store").json({ ...document, browserUrl: browserUrl(id) });
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "EISDIR") {
        return res.status(404).json({ error: "Dictionary document unavailable." });
      }
      throw error;
    }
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
        entries: await library.lookup(source.id, query, 30),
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
