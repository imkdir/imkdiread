const fs = require("fs");
const path = require("path");

const BUILTIN_PHOTOS_SOURCE_DIR = path.join(__dirname, "..", "assets", "builtin-photos");
const IMAGE_EXTENSION_RE = /\.(jpe?g|png|webp|gif|avif)$/i;

function listBuiltinPhotoFiles(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => {
      if (name.startsWith(".") || !IMAGE_EXTENSION_RE.test(name)) return false;
      try {
        return fs.statSync(path.join(dir, name)).isFile();
      } catch {
        return false;
      }
    })
    .sort((a, b) => a.localeCompare(b));
}

function seedBuiltinPhotos(targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  const existing = listBuiltinPhotoFiles(targetDir);
  if (existing.length > 0) {
    return { seeded: [], existingCount: existing.length };
  }

  const sources = listBuiltinPhotoFiles(BUILTIN_PHOTOS_SOURCE_DIR);
  const seeded = [];
  for (const filename of sources) {
    fs.copyFileSync(
      path.join(BUILTIN_PHOTOS_SOURCE_DIR, filename),
      path.join(targetDir, filename),
    );
    seeded.push(filename);
  }
  return { seeded, existingCount: 0 };
}

module.exports = {
  BUILTIN_PHOTOS_SOURCE_DIR,
  listBuiltinPhotoFiles,
  seedBuiltinPhotos,
};
