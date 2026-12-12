const multer = require("multer");
const { jsonError } = require("./errorHelpers");

const maxBytes = 6 * 1024 * 1024;
const thumbnailMaxBytes = 256 * 1024;
const imageUpload = (files) => multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxBytes, files, fieldSize: 32 * 1024, fields: 1 },
});
const upload = imageUpload(1).single("file");
const uploadWallpaper = imageUpload(2).fields([{ name: "file", maxCount: 1 }, { name: "thumbnail", maxCount: 1 }]);

function imageType(bytes) {
  if (bytes.length < 16) return;
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
}

function readImage(parse) {
  return (req, res, next) => {
    if (!req.is("multipart/form-data")) return next();
    parse(req, res, (error) => {
      if (error?.code === "LIMIT_FILE_SIZE") return jsonError(res, 413, "Choose an image smaller than 6 MB.");
      if (error) return jsonError(res, 400, "Couldn’t read this image upload.");
      const file = req.file ?? req.files?.file?.[0];
      if (!file) return jsonError(res, 400, "Choose an image to upload.");
      const contentType = imageType(file.buffer);
      if (!contentType) return jsonError(res, 415, "Choose a PNG, JPEG, or WebP image.");
      req.image = { contentType, bytes: file.buffer };
      const thumbnail = req.files?.thumbnail?.[0];
      if (thumbnail && thumbnail.size <= thumbnailMaxBytes && thumbnail.size < file.size) {
        const thumbnailType = imageType(thumbnail.buffer);
        if (thumbnailType) req.thumbnail = { contentType: thumbnailType, bytes: thumbnail.buffer };
      }
      next();
    });
  };
}

const readImageUpload = readImage(upload);
const readWallpaperImage = readImage(uploadWallpaper);

function sendPersonalImage(res, image) {
  if (!image) return jsonError(res, 404, "Image not found.");
  return res.set({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Type": image.content_type,
  }).send(image.bytes);
}

module.exports = { readImageUpload, readPersonalImage: readImageUpload, readWallpaperImage, sendPersonalImage };
