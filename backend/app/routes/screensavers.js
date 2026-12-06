const express = require("express");
const fs = require("fs");
const path = require("path");
const multer = require("multer");
const { randomUUID } = require("node:crypto");
const { authenticateToken, requireAdmin } = require("../middleware/auth");
const { getPublicPath } = require("../utils/paths");
const { jsonError } = require("../utils/errorHelpers");
const { readWallpaperImage, sendPersonalImage } = require("../utils/personalImageUpload");
const { listBuiltinPhotoFiles, seedBuiltinPhotos } = require("../utils/builtinPhotos");

function createScreensaverRouter({ backendUrl, db, staticDir }) {
  const router = express.Router();
  const screensaverDir = staticDir
    ? path.join(staticDir, "imgs", "screensavers")
    : getPublicPath("imgs", "screensavers");

  seedBuiltinPhotos(screensaverDir);

  const screensaverUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, screensaverDir),
      filename: (_req, file, cb) => {
        const extension = path.extname(file.originalname).toLowerCase() || ".png";
        const baseName = path
          .basename(file.originalname, path.extname(file.originalname))
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 80);
        const timestamp = Date.now();

        cb(null, `${baseName || "screensaver"}-${timestamp}${extension}`);
      },
    }),
    limits: { fileSize: 25 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      cb(null, file.mimetype.startsWith("image/"));
    },
  });

  router.get("/api/screensavers", (req, res) => {
    try {
      const files = listBuiltinPhotoFiles(screensaverDir);
      const index = files.length ? Math.floor(Math.random() * files.length) : 0;
      res.json({
        images: files.map((img) => `${backendUrl}/imgs/screensavers/${encodeURIComponent(img)}`),
        index,
      });
    } catch (error) {
      console.error("Screensaver API crashed:", error.message);
      res.status(500).json({ error: "Failed to load screensavers" });
    }
  });

  router.post(
    "/api/screensavers",
    authenticateToken,
    requireAdmin,
    screensaverUpload.single("file"),
    (req, res) => {
      try {
        if (!req.file) {
          return res.status(400).json({ error: "Image file is required." });
        }

        return res.json({
          success: true,
          image: `${backendUrl}/imgs/screensavers/${req.file.filename}`,
          filename: req.file.filename,
        });
      } catch (error) {
        console.error("Screensaver upload failed:", error.message);
        return res.status(500).json({ error: "Failed to upload screensaver." });
      }
    },
  );

  router.delete("/api/screensavers/:filename", authenticateToken, requireAdmin, (req, res) => {
    const filename = String(req.params.filename || "");
    if (!filename || filename.startsWith(".") || path.basename(filename) !== filename) {
      return jsonError(res, 400, "Invalid screensaver filename.");
    }
    const targetPath = path.join(screensaverDir, filename);
    if (!fs.existsSync(targetPath)) {
      return jsonError(res, 404, "Screensaver not found.");
    }
    try {
      fs.unlinkSync(targetPath);
      return res.json({ success: true });
    } catch (error) {
      console.error("Screensaver delete failed:", error.message);
      return jsonError(res, 500, "Failed to delete screensaver.");
    }
  });

  const wallpaperURL = (id) => "/api/screensavers/personal/" + id;
  const insertWallpaper = db.prepare("INSERT INTO personal_wallpapers (id, user_id, content_type, bytes) VALUES (?, ?, ?, ?)");
  const insertThumbnail = db.prepare("INSERT INTO personal_wallpaper_thumbnails (wallpaper_id, content_type, bytes) VALUES (?, ?, ?)");
  const saveWallpaper = db.transaction((id, userId, image, thumbnail) => {
    insertWallpaper.run(id, userId, image.contentType, image.bytes);
    if (thumbnail) insertThumbnail.run(id, thumbnail.contentType, thumbnail.bytes);
  });
  const findWallpaper = db.prepare("SELECT content_type, bytes FROM personal_wallpapers WHERE user_id = ? AND id = ?");
  const findThumbnail = db.prepare(`SELECT t.content_type, t.bytes FROM personal_wallpaper_thumbnails t
    JOIN personal_wallpapers w ON w.id = t.wallpaper_id WHERE w.user_id = ? AND w.id = ?`);
  router.use("/api/screensavers/personal", authenticateToken, (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  router.get("/api/screensavers/personal", (req, res) => {
    const rows = db.prepare("SELECT id FROM personal_wallpapers WHERE user_id = ? ORDER BY rowid DESC").all(req.user.id);
    const removed = new Set(
      db.prepare("SELECT filename FROM user_removed_builtin_photos WHERE user_id = ?")
        .all(req.user.id)
        .map(({ filename }) => filename),
    );
    const builtinImages = listBuiltinPhotoFiles(screensaverDir)
      .filter((filename) => !removed.has(filename))
      .map((filename) => ({
        filename,
        url: `${backendUrl}/imgs/screensavers/${encodeURIComponent(filename)}`,
      }));
    res.json({ images: rows.map(({ id }) => wallpaperURL(id)), builtinImages });
  });
  router.post("/api/screensavers/personal", readWallpaperImage, (req, res) => {
    if (!req.image) return jsonError(res, 400, "Choose an image to upload.");
    const id = randomUUID();
    saveWallpaper(id, req.user.id, req.image, req.thumbnail);
    res.status(201).json({ image: wallpaperURL(id) });
  });
  router.delete("/api/screensavers/personal/builtin/:filename", (req, res) => {
    const filename = String(req.params.filename || "");
    if (!filename || filename.startsWith(".") || path.basename(filename) !== filename) {
      return jsonError(res, 400, "Invalid photo filename.");
    }
    if (!listBuiltinPhotoFiles(screensaverDir).includes(filename)) {
      return jsonError(res, 404, "Image not found.");
    }
    db.prepare("INSERT OR IGNORE INTO user_removed_builtin_photos (user_id, filename) VALUES (?, ?)")
      .run(req.user.id, filename);
    return res.json({ success: true });
  });
  router.get("/api/screensavers/personal/:id", (req, res) => {
    const id = req.params.id;
    const userId = req.user.id;
    const thumbnail = req.query.size === "thumbnail" ? findThumbnail.get(userId, id) : undefined;
    const image = thumbnail ?? findWallpaper.get(userId, id);
    return sendPersonalImage(res, image);
  });
  router.delete("/api/screensavers/personal/:id", (req, res) => {
    const result = db.prepare("DELETE FROM personal_wallpapers WHERE user_id = ? AND id = ?")
      .run(req.user.id, req.params.id);
    if (!result.changes) return jsonError(res, 404, "Image not found.");
    res.json({ success: true });
  });

  return router;
}

module.exports = { createScreensaverRouter };
