const express = require("express");
const fs = require("node:fs/promises");
const { jsonError } = require("../utils/errorHelpers");
const { validShortToken, allocateShortToken, shortShareLinks } = require("../services/shortShare");
const { suppliedGeminiKey } = require("../utils/geminiKey");
const { createQuoteSemanticSearch } = require("../services/quoteSemanticSearch");
const { createQuoteSharePreview } = require("../services/quoteSharePreview");

function createQuoteShareRouter({ authorization, db, hostedPdfs, origin, secret, frontendIndex, development = false }) {
  const { authenticateToken } = authorization;
  const router = express.Router();
  const previews = createQuoteSharePreview({ db, hostedPdfs, origin, secret, development });
  const semanticSearch = createQuoteSemanticSearch({ db, listSources: previews.listSemanticSources });
  const token = (req) => req.query.share;
  const variant = (req) => req.query.preview;
  const style = (req) => req.query.style;
  const privateResponse = (res) => res.set({
    "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff",
  });

  // The signed capability remains the authority for every alias resolution.
  const lookup = db.prepare("SELECT * FROM quote_share_links WHERE token = ?");
  const existing = db.prepare("SELECT token FROM quote_share_links WHERE quote_id = ? AND capability = ?");
  const insert = db.prepare(`INSERT INTO quote_share_links (token, quote_id, capability, variant, style)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(token) DO NOTHING`);
  const shorten = db.transaction((id, link) => {
    const long = new URL(link.url);
    const capability = long.searchParams.get("share");
    const kind = long.searchParams.get("preview");
    const style = long.searchParams.get("style");
    const short = existing.get(id, capability)?.token ?? allocateShortToken(key => insert.run(key, id, capability, kind, style));
    return { ...link, ...shortShareLinks(long.origin, "q", short) };
  });
  function resolveShort(key) {
    const record = validShortToken(key) && lookup.get(key);
    if (!record) return null;
    const args = [record.quote_id, record.capability, record.variant ?? undefined, record.style ?? undefined];
    const row = previews.authorized(...args);
    return row ? { row, args, record, links: shortShareLinks(new URL(origin).origin, "q", key) } : null;
  }

  router.post("/api/quote-share/:id", authenticateToken, (req, res) => {
    privateResponse(res);
    const result = previews.issue(req.params.id, req.user.id, req.body?.style);
    if (result.error) return jsonError(res, result.status, result.error);
    return res.json({ ...shorten.immediate(req.params.id, result), variants: result.variants.map(item => shorten.immediate(req.params.id, item)) });
  });

  router.post("/api/quote-share/:id/render", authenticateToken, async (req, res) => {
    privateResponse(res);
    const share = resolveShort(req.body?.shortToken);
    if (!share || String(share.record.quote_id) !== req.params.id || share.row.user_id !== req.user.id) {
      return jsonError(res, 404, "Preview unavailable.");
    }
    const controller = new AbortController();
    const disconnect = () => controller.abort();
    res.once("close", disconnect);
    try {
      const image = await previews.createOwnedAsset(req.params.id, req.user.id, share.args, controller.signal);
      if (controller.signal.aborted) return;
      if (!image || image.unavailable || !previews.canPublish(req.params.id, image)) return res.status(503).end();
      return res.set("X-Plato-Preview-Kind", image.kind).type("image/png").send(image.bytes);
    } catch (error) {
      if (!controller.signal.aborted) return res.status(503).end();
    } finally { res.off("close", disconnect); }
  });

  const ownedQuote = db.prepare("SELECT id FROM work_quotes WHERE id = ? AND user_id = ? AND quote_hidden = 0");
  const quoteTags = db.prepare("SELECT name FROM quote_tags WHERE quote_id = ? ORDER BY rowid");
  const addTag = db.prepare("INSERT OR IGNORE INTO quote_tags (quote_id, name) VALUES (?, ?)");
  const removeTag = db.prepare("DELETE FROM quote_tags WHERE quote_id = ? AND name = ?");
  const ownedTags = db.prepare(`SELECT t.name, t.created_at FROM quote_tags t
    JOIN work_quotes q ON q.id = t.quote_id WHERE q.user_id = ? ORDER BY t.created_at DESC, t.rowid DESC`);
  function tagCatalogue(owner) {
    const unique = new Map();
    for (const row of ownedTags.all(owner)) {
      const key = row.name.toLowerCase();
      if (!unique.has(key)) unique.set(key, row.name);
    }
    return [...unique.values()];
  }
  router.get("/api/quote-previews", authenticateToken, (req, res) => {
    privateResponse(res);
    return res.json({ notes: previews.listOwnedAssets(req.user.id), tags: tagCatalogue(req.user.id) });
  });
  router.post("/api/quote-previews/semantic-search", authenticateToken, async (req, res) => {
    privateResponse(res);
    const query = typeof req.body?.query === "string" ? req.body.query.trim() : "";
    if (!query || query.length > 500 || Buffer.byteLength(query) > 2000 || req.body?.confirmed !== true) {
      return jsonError(res, 400, "Provide a search of at most 500 characters and confirm Gemini search.");
    }
    const controller = new AbortController();
    const disconnect = () => controller.abort();
    res.once("close", disconnect);
    try {
      const apiKey = suppliedGeminiKey(req);
      if (!apiKey) return jsonError(res, 400, "Add your Gemini API key in Conversations settings to search by meaning.");
      const result = await semanticSearch.search({ owner: req.user.id, query, apiKey, signal: controller.signal });
      if (!controller.signal.aborted) return res.json(result);
    } catch (error) {
      if (controller.signal.aborted) return;
      // Do not expose or log provider request metadata.
      return jsonError(res, error.statusCode || 500, error.statusCode ? error.message : "Couldn’t search your quotes.");
    } finally {
      res.off("close", disconnect);
    }
  });
  const tagSelection = db.transaction((owner, ids, changes) => {
    if (ids.some(id => !ownedQuote.get(id, owner))) return { status: 404, error: "A selected quote is no longer available." };
    const plans = ids.map(id => {
      const before = quoteTags.all(id).map(row => row.name);
      const after = before.filter(name => changes.get(name.toLowerCase())?.present !== false);
      for (const [key, change] of changes) if (change.present && !after.some(name => name.toLowerCase() === key)) after.push(change.name);
      return { id, before, after };
    });
    if (plans.some(row => row.after.length > 30)) return { status: 400, error: "A selected quote would exceed 30 tags." };
    for (const row of plans) {
      for (const name of row.before) if (!row.after.includes(name)) removeTag.run(row.id, name);
      for (const name of row.after) if (!row.before.includes(name)) addTag.run(row.id, name);
    }
    return { notes: plans.map(({ id, after }) => ({ id, tags: after })), tags: tagCatalogue(owner) };
  });
  router.post("/api/quote-previews/tags", authenticateToken, (req, res) => {
    privateResponse(res);
    const ids = req.body?.ids;
    const input = req.body?.changes ?? [{ name: req.body?.tag, present: true }];
    if (!Array.isArray(ids) || !ids.length || ids.length > 1000 || ids.some(id => !Number.isSafeInteger(id) || id <= 0) ||
        !Array.isArray(input) || !input.length || input.length > 100) return jsonError(res, 400, "Invalid selection or hashtag.");
    const changes = new Map();
    for (const item of input) {
      const name = typeof item?.name === "string" ? item.name.trim().replace(/^#/, "").replace(/\s+/g, " ").trim() : "";
      if (!name || name.length > 80 || name.includes("#") || typeof item?.present !== "boolean" || changes.has(name.toLowerCase())) {
        return jsonError(res, 400, "Invalid hashtag change.");
      }
      changes.set(name.toLowerCase(), { name, present: item.present });
    }
    const result = tagSelection.immediate(req.user.id, [...new Set(ids)], changes);
    if (result.error) return jsonError(res, result.status, result.error);
    return res.json(result);
  });
  router.get("/api/quote-previews/:id/image.png", authenticateToken, async (req, res) => {
    privateResponse(res);
    const controller = new AbortController();
    const disconnect = () => controller.abort();
    res.once("close", disconnect);
    try {
      const image = await previews.ownedAsset(req.params.id, req.user.id, controller.signal);
      if (controller.signal.aborted) return;
      if (!image || !previews.canPublish(req.params.id, image)) return res.status(404).end();
      return res.type("image/png").send(image.bytes);
    } catch (error) {
      if (!controller.signal.aborted) return res.status(503).end();
    } finally { res.off("close", disconnect); }
  });

  router.get("/api/quote-share/:id/cached.png", authenticateToken, async (req, res) => {
    privateResponse(res);
    try {
      const image = await previews.cachedForOwner(req.params.id, req.user.id);
      if (!image || !previews.canPublish(req.params.id, image)) return res.status(404).end();
      return res.set({ "X-Plato-Preview-Kind": image.kind, "X-Plato-Preview-Style": image.style ?? "" }).type("image/png").send(image.bytes);
    } catch (error) {
      console.warn("Cached quote preview unavailable:", error.code || error.name);
      return res.status(404).end();
    }
  });

  // Used by Vite's development HTML transform; production uses the same metadata
  // directly in the built SPA's index. No user-agent sniffing or JS-dependent tags.
  router.get("/api/quote-share/:id/metadata", (req, res) => {
    privateResponse(res);
    const row = previews.authorized(req.params.id, token(req), variant(req), style(req));
    if (!row) return res.status(404).end();
    return res.type("text/plain").send(previews.metadata(row, token(req), variant(req), style(req)));
  });

  async function sendImage(req, res, args, stillAuthorized = () => previews.authorized(...args)) {
    privateResponse(res);
    const row = stillAuthorized();
    if (!row) return res.status(404).end();
    const controller = new AbortController();
    const disconnect = () => controller.abort();
    res.once("close", disconnect);
    try {
      const image = await previews.image(row, args[1], args[2], args[3], controller.signal);
      if (controller.signal.aborted) return;
      // Edits/deletion can race a slow PDF render. Recheck before publication.
      if (!stillAuthorized()) return res.status(404).end();
      if (!image) return res.set("Retry-After", "5").status(503).end();
      if (image.unavailable || !previews.canPublish(args[0], image)) return res.status(404).end();
      return res.set("X-Plato-Preview-Kind", image.kind).type("image/png").send(image.bytes);
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error("Quote preview rendering failed:", error.code || error.name);
      if (development) {
        return jsonError(res, 503, error.code === "ENOENT"
          ? "The local preview Python was unavailable. Check PLATO_PREVIEW_PYTHON or backend/.venv."
          : "The local preview renderer failed. Check the backend log for Python, Pillow, or Fontconfig errors.");
      }
      return res.status(503).end();
    } finally { res.off("close", disconnect); }
  }
  router.get("/api/quote-share/:id/image.png", (req, res) => sendImage(req, res, [req.params.id, token(req), variant(req), style(req)]));
  router.get("/api/share/q/:token/image.png", (req, res) => {
    privateResponse(res);
    const share = resolveShort(req.params.token);
    if (!share) return res.status(404).end();
    return sendImage(req, res, share.args, () => resolveShort(req.params.token)?.row);
  });
  router.get("/api/share/q/:token", (req, res) => {
    privateResponse(res);
    const share = resolveShort(req.params.token);
    return share ? res.json({ target: `/quote/${share.record.quote_id}` }) : res.status(404).end();
  });
  router.get("/api/share/q/:token/metadata", (req, res) => {
    privateResponse(res);
    const share = resolveShort(req.params.token);
    return share ? res.type("text/plain").send(previews.metadata(share.row, ...share.args.slice(1), share.links)) : res.status(404).end();
  });
  router.delete("/api/share/q/:token", authenticateToken, (req, res) => {
    privateResponse(res);
    const result = db.prepare(`DELETE FROM quote_share_links WHERE token = ? AND quote_id IN (SELECT id FROM work_quotes WHERE user_id = ?)`).run(req.params.token, req.user.id);
    return result.changes ? res.status(204).end() : res.status(404).end();
  });
  router.get("/q/:token", async (req, res) => {
    privateResponse(res);
    const share = resolveShort(req.params.token);
    if (!share) return res.status(404).end();
    try {
      const html = await fs.readFile(frontendIndex, "utf8");
      return res.type("html").send(html.replace(/<title\b[^>]*>[\s\S]*?<\/title>/i, "").replace(/<\/head>/i, () => `${previews.metadata(share.row, ...share.args.slice(1), share.links)}\n</head>`));
    } catch { return res.status(503).type("text/plain").send("Plato's frontend build is unavailable."); }
  });

  router.get(["/quote/:id", "/quotes/:id"], async (req, res) => {
    privateResponse(res);
    let html;
    try { html = await fs.readFile(frontendIndex, "utf8"); }
    catch { return res.status(503).type("text/plain").send("Plato's frontend build is unavailable."); }
    const row = previews.authorized(req.params.id, token(req), variant(req), style(req));
    if (row) html = html.replace(/<title\b[^>]*>[\s\S]*?<\/title>/i, "")
      .replace(/<\/head>/i, () => `${previews.metadata(row, token(req), variant(req), style(req))}\n</head>`);
    return res.type("html").send(html);
  });
  return router;
}

module.exports = { createQuoteShareRouter };
