const express = require("express");
const fs = require("node:fs/promises");
const { authenticateToken } = require("../middleware/auth");
const { jsonError } = require("../utils/errorHelpers");
const { createQuoteSharePreview } = require("../services/quoteSharePreview");

function createQuoteShareRouter({ db, staticDir, origin, secret, frontendIndex }) {
  const router = express.Router();
  const previews = createQuoteSharePreview({ db, staticDir, origin, secret });
  const token = (req) => req.query.share;
  const privateResponse = (res) => res.set({
    "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff",
  });

  router.post("/api/quote-share/:id", authenticateToken, (req, res) => {
    privateResponse(res);
    const result = previews.issue(req.params.id, req.user.id);
    if (result.error) return jsonError(res, result.status, result.error);
    return res.json(result);
  });

  // Used by Vite's development HTML transform; production uses the same metadata
  // directly in the built SPA's index. No user-agent sniffing or JS-dependent tags.
  router.get("/api/quote-share/:id/metadata", (req, res) => {
    privateResponse(res);
    const row = previews.authorized(req.params.id, token(req));
    if (!row) return res.status(404).end();
    return res.type("text/plain").send(previews.metadata(row, token(req)));
  });

  router.get("/api/quote-share/:id/image.png", async (req, res) => {
    privateResponse(res);
    const row = previews.authorized(req.params.id, token(req));
    if (!row) return res.status(404).end();
    try {
      const image = await previews.image(row, token(req));
      // Edits/deletion can race a slow PDF render. Recheck before publication.
      if (!previews.authorized(req.params.id, token(req))) return res.status(404).end();
      if (!image) return res.set("Retry-After", "5").status(503).end();
      return res.set("X-Plato-Preview-Kind", image.kind).type("image/png").send(image.bytes);
    } catch (error) {
      console.error("Quote preview rendering failed:", error.code || error.name);
      return res.status(503).end();
    }
  });

  router.get(["/quote/:id", "/quotes/:id"], async (req, res) => {
    privateResponse(res);
    let html;
    try { html = await fs.readFile(frontendIndex, "utf8"); }
    catch { return res.status(503).type("text/plain").send("Plato's frontend build is unavailable."); }
    const row = previews.authorized(req.params.id, token(req));
    if (row) html = html.replace(/<title\b[^>]*>[\s\S]*?<\/title>/i, "")
      .replace(/<\/head>/i, () => `${previews.metadata(row, token(req))}\n</head>`);
    return res.type("html").send(html);
  });
  return router;
}

module.exports = { createQuoteShareRouter };
