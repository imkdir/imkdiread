const { jsonError } = require("../utils/errorHelpers");
const { readImageUpload } = require("../utils/personalImageUpload");

function registerWorkArtworkRoutes({ router, artworkStore, authorization }) {
  const { authenticateToken, requireAdmin } = authorization;
  router.put("/api/works/:id/artwork", authenticateToken, requireAdmin, readImageUpload, (req, res) => {
    if (!req.image) return jsonError(res, 400, "Choose an image to upload.");
    const { expectedArtwork } = req.body;
    if (typeof expectedArtwork !== "string") return jsonError(res, 400, "Provide the artwork you reviewed.");
    const { status, url } = artworkStore.replace(req.params.id, expectedArtwork || null, req.image);
    if (status === 404) return jsonError(res, 404, "Work not found.");
    if (status === 409) return jsonError(res, 409, "The artwork changed. Review the current image before replacing it.");
    return res.json({ artwork_url: url });
  });
}

module.exports = { registerWorkArtworkRoutes };
