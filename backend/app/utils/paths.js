const path = require("path");

const DEFAULT_MEDIA_DIR = path.resolve(__dirname, "../../../data/media");

function resolveMediaDir(override) {
  return path.resolve(override || process.env.MEDIA_DIR || DEFAULT_MEDIA_DIR);
}

module.exports = { resolveMediaDir };
