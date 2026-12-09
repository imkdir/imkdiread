const express = require("express");
const multer = require("multer");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const { jsonError } = require("../utils/errorHelpers");
const { validShortToken, allocateShortToken, shortShareLinks } = require("../services/shortShare");
const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const escape = value => String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
function createWorkShareRouter({ authorization, db, origin, frontendIndex }) {
  const { authenticateToken } = authorization;
  const router = express.Router();
  let publicOrigin;
  try { const url = new URL(origin); if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash) publicOrigin = url.origin; } catch {}
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 0 } }).single("image");
  const headers = res => res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff" });
  const find = (id, token) => /^[a-f0-9]{64}$/.test(token) ? db.prepare("SELECT s.token, s.width, s.height, w.id AS work_id, w.title FROM work_share_snapshots s JOIN works w ON w.id = s.work_id WHERE s.work_id = ? AND s.token = ?").get(id, token) : undefined;
  const metadata = (row, links = { url: `${publicOrigin}/work-share/${encodeURIComponent(row.work_id)}/${row.token}`, imageUrl: `${publicOrigin}/api/work-share/${encodeURIComponent(row.work_id)}/${row.token}/image.png` }) => {
    const { url, imageUrl: image } = links;
    const authors = db.prepare("SELECT a.name FROM authors a JOIN work_authors wa ON wa.author_id = a.id WHERE wa.work_id = ? ORDER BY wa.rowid").all(row.work_id).map(author => author.name);
    const title = [row.title, authors.join(", ")].filter(Boolean).join(" · ");
    return `<title>${escape(row.title)} · Plato</title>\n<meta property="og:type" content="website">\n<meta property="og:title" content="${escape(title)}">\n<meta property="og:url" content="${escape(url)}">\n${image ? `<meta property="og:image" content="${escape(image)}">\n<meta property="og:image:width" content="${row.width}">\n<meta property="og:image:height" content="${row.height}">\n<meta name="twitter:card" content="summary_large_image">\n<meta name="twitter:image" content="${escape(image)}">` : `<meta name="twitter:card" content="summary">`}`;
  };
  const lookup = db.prepare(`SELECT l.token AS short_token, l.work_id, l.snapshot_token, w.title, s.width, s.height
    FROM work_share_links l JOIN works w ON w.id = l.work_id
    LEFT JOIN work_share_snapshots s ON s.token = l.snapshot_token AND s.work_id = l.work_id AND s.user_id = l.user_id
    WHERE l.token = ? AND (l.snapshot_token IS NULL OR s.token IS NOT NULL)`);
  const insertLink = db.prepare(`INSERT INTO work_share_links (token, user_id, work_id, snapshot_token)
    VALUES (?, ?, ?, ?) ON CONFLICT(token) DO NOTHING`);
  function resolveShort(token) {
    return validShortToken(token) && publicOrigin ? lookup.get(token) : null;
  }
  function links(row) { return shortShareLinks(publicOrigin, "w", row.short_token, Boolean(row.snapshot_token)); }
  const plainLink = db.transaction((owner, id) => {
    const existing = db.prepare("SELECT token FROM work_share_links WHERE user_id = ? AND work_id = ? AND snapshot_token IS NULL").get(owner, id);
    return existing?.token ?? allocateShortToken(token => insertLink.run(token, owner, id, null));
  });
  const createSnapshot = db.transaction((owner, id, width, height, bytes) => {
    const snapshot = crypto.randomBytes(32).toString("hex");
    db.prepare("INSERT INTO work_share_snapshots (token, user_id, work_id, width, height, image) VALUES (?, ?, ?, ?, ?, ?)").run(snapshot, owner, id, width, height, bytes);
    return allocateShortToken(token => insertLink.run(token, owner, id, snapshot));
  });
  router.post("/api/work-share/:id/link", authenticateToken, (req, res) => {
    headers(res);
    if (!publicOrigin) return jsonError(res, 503, "Work sharing is not configured.");
    if (!db.prepare("SELECT 1 FROM works WHERE id = ?").get(req.params.id)) return jsonError(res, 404, "Work not found.");
    return res.json(shortShareLinks(publicOrigin, "w", plainLink.immediate(req.user.id, req.params.id), false));
  });
  router.get("/api/share/w/:token", (req, res) => {
    headers(res); const row = resolveShort(req.params.token);
    return row ? res.json({ target: `/work/${encodeURIComponent(row.work_id)}` }) : res.status(404).end();
  });
  router.get("/api/share/w/:token/metadata", (req, res) => {
    headers(res); const row = resolveShort(req.params.token);
    return row ? res.type("text/plain").send(metadata(row, links(row))) : res.status(404).end();
  });
  router.get("/api/share/w/:token/image.png", (req, res) => {
    headers(res); const row = resolveShort(req.params.token);
    if (!row?.snapshot_token) return res.status(404).end();
    const image = db.prepare("SELECT image FROM work_share_snapshots WHERE token = ?").get(row.snapshot_token);
    return res.type("image/png").send(image.image);
  });
  router.delete("/api/share/w/:token", authenticateToken, (req, res) => {
    headers(res);
    const removed = db.transaction(() => {
      const row = db.prepare("SELECT snapshot_token FROM work_share_links WHERE token = ? AND user_id = ?").get(req.params.token, req.user.id);
      if (!row) return false;
      if (row.snapshot_token) db.prepare("DELETE FROM work_share_snapshots WHERE token = ? AND user_id = ?").run(row.snapshot_token, req.user.id);
      else db.prepare("DELETE FROM work_share_links WHERE token = ? AND user_id = ?").run(req.params.token, req.user.id);
      return true;
    }).immediate();
    return removed ? res.status(204).end() : res.status(404).end();
  });
  router.get("/w/:token", async (req, res) => {
    headers(res); const row = resolveShort(req.params.token);
    if (!row) return res.status(404).end();
    try {
      const html = await fs.readFile(frontendIndex, "utf8");
      return res.type("html").send(html.replace(/<title\b[^>]*>[\s\S]*?<\/title>/i, "").replace(/<\/head>/i, () => `${metadata(row, links(row))}\n</head>`));
    } catch { return res.status(503).type("text/plain").send("Plato's frontend build is unavailable."); }
  });
  router.post("/api/work-share/:id", authenticateToken, (req, res, next) => {
    headers(res);
    if (!publicOrigin) return jsonError(res, 503, "Work sharing is not configured.");
    if (!db.prepare("SELECT 1 FROM works WHERE id = ?").get(req.params.id)) return jsonError(res, 404, "Work not found.");
    if (db.prepare("SELECT count(*) AS count FROM work_share_snapshots WHERE user_id = ? AND created_at >= datetime('now', '-1 day')").get(req.user.id).count >= 50) return jsonError(res, 429, "Too many Work shares today.");
    upload(req, res, error => {
      if (error) return jsonError(res, 400, "Work preview must be a PNG under 8 MB.");
      const bytes = req.file?.buffer;
      if (!bytes || bytes.length < 33 || !bytes.subarray(0, 8).equals(pngHeader) || bytes.toString("ascii", 12, 16) !== "IHDR") return jsonError(res, 400, "Invalid Work preview.");
      const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
      if (!width || !height || width > 1024 || height > 8192) return jsonError(res, 400, "Invalid Work preview dimensions.");
      try {
        const token = createSnapshot.immediate(req.user.id, req.params.id, width, height, bytes);
        return res.json(shortShareLinks(publicOrigin, "w", token));
      } catch (error) { next(error); }
    });
  });
  router.get("/api/work-share/:id/:token/image.png", (req, res) => {
    headers(res); const row = find(req.params.id, req.params.token);
    if (!row) return res.status(404).end();
    const image = db.prepare("SELECT image FROM work_share_snapshots WHERE token = ?").get(row.token);
    return res.type("image/png").send(image.image);
  });
  router.get("/api/work-share/:id/:token/metadata", (req, res) => {
    headers(res); const row = find(req.params.id, req.params.token);
    return row && publicOrigin ? res.type("text/plain").send(metadata(row)) : res.status(404).end();
  });
  router.get("/work-share/:id/:token", async (req, res) => {
    headers(res); const row = find(req.params.id, req.params.token);
    if (!row || !publicOrigin) return res.status(404).end();
    try {
      const html = await fs.readFile(frontendIndex, "utf8");
      return res.type("html").send(html.replace(/<title\b[^>]*>[\s\S]*?<\/title>/i, "").replace(/<\/head>/i, () => `${metadata(row)}\n</head>`));
    } catch { return res.status(503).type("text/plain").send("Plato's frontend build is unavailable."); }
  });
  return router;
}
module.exports = { createWorkShareRouter };
