const express = require("express");
const fs = require("node:fs/promises");
const { authenticateToken } = require("../middleware/auth");
const { jsonError } = require("../utils/errorHelpers");
const { createQuoteSharePreview } = require("../services/quoteSharePreview");

function createQuoteShareRouter({ db, hostedPdfs, origin, secret, frontendIndex, development = false }) {
  const router = express.Router();
  const previews = createQuoteSharePreview({ db, hostedPdfs, origin, secret, development });
  const token = (req) => req.query.share;
  const variant = (req) => req.query.preview;
  const style = (req) => req.query.style;
  const privateResponse = (res) => res.set({
    "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff",
  });

  router.post("/api/quote-share/:id", authenticateToken, (req, res) => {
    privateResponse(res);
    const result = previews.issue(req.params.id, req.user.id, req.body?.style);
    if (result.error) return jsonError(res, result.status, result.error);
    return res.json(result);
  });

  router.post("/api/quote-share/:id/copied", authenticateToken, (req, res) => {
    privateResponse(res);
    if (!previews.markShared(req.params.id, req.user.id, req.body?.share, req.body?.preview, req.body?.style)) {
      return jsonError(res, 409, "The share link is no longer current.");
    }
    return res.json({ success: true });
  });

  router.get("/api/quote-share/:id/cached.png", authenticateToken, async (req, res) => {
    privateResponse(res);
    try {
      const image = await previews.cachedForOwner(req.params.id, req.user.id);
      if (!image || !previews.canPublish(req.params.id, image)) return res.status(404).end();
      return res.set("X-Plato-Preview-Kind", image.kind).type("image/png").send(image.bytes);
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

  router.get("/api/quote-share/:id/image.png", async (req, res) => {
    privateResponse(res);
    const row = previews.authorized(req.params.id, token(req), variant(req), style(req));
    if (!row) return res.status(404).end();
    const controller = new AbortController();
    const disconnect = () => controller.abort();
    res.once("close", disconnect);
    try {
      const image = await previews.image(row, token(req), variant(req), style(req), controller.signal);
      if (controller.signal.aborted) return;
      // Edits/deletion can race a slow PDF render. Recheck before publication.
      if (!previews.authorized(req.params.id, token(req), variant(req), style(req))) return res.status(404).end();
      if (!image) return res.set("Retry-After", "5").status(503).end();
      if (image.unavailable || !previews.canPublish(req.params.id, image)) return res.status(404).end();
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
