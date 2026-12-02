const multer = require("multer");
const { jsonError } = require("./errorHelpers");

const maxBytes = 6 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxBytes, files: 1, fieldSize: 32 * 1024, fields: 1 },
}).single("file");

function imageType(bytes) {
  if (bytes.length < 16) return;
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
}

function readPersonalImage(req, res, next) {
  if (!req.is("multipart/form-data")) return next();
  upload(req, res, (error) => {
    if (error?.code === "LIMIT_FILE_SIZE") return jsonError(res, 413, "Choose an image smaller than 6 MB.");
    if (error) return jsonError(res, 400, "Couldn’t read this image upload.");
    if (!req.file) return jsonError(res, 400, "Choose an image to upload.");
    const contentType = imageType(req.file.buffer);
    if (!contentType) return jsonError(res, 415, "Choose a PNG, JPEG, or WebP image.");
    req.image = { contentType, bytes: req.file.buffer };
    next();
  });
}

function sendPersonalImage(res, image) {
  if (!image) return jsonError(res, 404, "Image not found.");
  return res.set({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Type": image.content_type,
  }).send(image.bytes);
}

module.exports = { readPersonalImage, sendPersonalImage };
