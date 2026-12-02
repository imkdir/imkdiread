const validPart = (name) => name && name !== "." && name !== ".." && !/[\\\u0000-\u001f\u007f]/.test(name);
const relativeMediaPath = (path) => typeof path === "string" && path.length <= 2048 && path.split("/").every(validPart);
const supportedMedia = (path) => /\.(?:pdf|jpg|jpeg|png|webp|gif|heic|heif|tif|tiff|bmp|avif)$/i.test(path);

module.exports = { relativeMediaPath, supportedMedia };
