const { createHash } = require("node:crypto");
const { jsonError } = require("../utils/errorHelpers");
const { readImageUpload, sendPersonalImage } = require("../utils/personalImageUpload");

function registerWorkArtworkRoutes({ router, db, authorization }) {
  const { allowGuestReader, authenticateToken, requireAdmin } = authorization;
  const endpoint = "/api/works/:id/artwork";
  const findWork = db.prepare("SELECT artwork_url FROM works WHERE id = ?");
  const findArtwork = db.prepare("SELECT content_type, bytes FROM work_artworks WHERE work_id = ?");
  const upsertArtwork = db.prepare(`
    INSERT INTO work_artworks (work_id, content_type, bytes) VALUES (?, ?, ?)
    ON CONFLICT(work_id) DO UPDATE SET content_type = excluded.content_type, bytes = excluded.bytes
  `);
  const setArtworkUrl = db.prepare("UPDATE works SET artwork_url = ? WHERE id = ?");
  const save = db.transaction((id, currentUrl, url, image) => {
    const work = findWork.get(id);
    if (!work) return "missing";
    if (work.artwork_url === url) return "saved";
    if (work.artwork_url !== currentUrl) return "conflict";
    upsertArtwork.run(id, image.contentType, image.bytes);
    setArtworkUrl.run(url, id);
    return "saved";
  }).immediate;

  router.get(endpoint, allowGuestReader, (req, res) => sendPersonalImage(res, findArtwork.get(req.params.id)));

  router.put(endpoint, authenticateToken, requireAdmin, readImageUpload, (req, res) => {
    if (!req.image) return jsonError(res, 400, "Choose an image to upload.");
    const { expectedArtwork } = req.body;
    if (typeof expectedArtwork !== "string") return jsonError(res, 400, "Provide the artwork you reviewed.");
    const { id } = req.params;
    const revision = createHash("sha256").update(req.image.bytes).digest("hex");
    const url = `/api/works/${encodeURIComponent(id)}/artwork?v=${revision}`;
    const result = save(id, expectedArtwork || null, url, req.image);
    if (result === "missing") return jsonError(res, 404, "Work not found.");
    if (result === "conflict") return jsonError(res, 409, "The artwork changed. Review the current image before replacing it.");
    return res.json({ artwork_url: url });
  });
}

module.exports = { registerWorkArtworkRoutes };
