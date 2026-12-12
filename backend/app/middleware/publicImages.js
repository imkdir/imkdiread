const fs = require("node:fs/promises");
const path = require("node:path");

const variantPath = /^\/(covers|screensavers|work-artwork|avatars|users\/(?:avatars|banners))\/([^/]+\.(?:jpe?g|png|webp))$/i;
const advertisesWebp = /(?:^|,)\s*image\/webp\s*(?:;|,|$)/i;

async function regularFile(filename) {
  try {
    const stat = await fs.lstat(filename, { bigint: true });
    return stat.isFile() ? stat : undefined;
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return;
    throw error;
  }
}

function publicImageVariants(directory) {
  return async (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    let pathname;
    try { pathname = decodeURIComponent(req.path); } catch { return next(); }
    const match = variantPath.exec(pathname);
    if (!match) return next();
    const [, folder, filename] = match;
    if (filename.startsWith(".") || /[\\\p{Cc}]/u.test(filename)) return next();

    const size = req.query.size;
    if (size === "original") return next();
    res.vary("Accept");
    const previewOnly = size === "preview";
    const preferThumb = size === "thumbnail" || (previewOnly && folder === "covers");
    const missingVariant = () => previewOnly ? res.set("Cache-Control", "no-store").status(404).end() : next();
    if (!advertisesWebp.test(req.get("Accept") ?? "") || !req.accepts("image/webp")) return missingVariant();

    const folderPath = path.join(directory, folder);
    const original = await regularFile(path.join(folderPath, filename));
    if (!original) return missingVariant();
    for (const kind of preferThumb ? ["thumb", "preview"] : ["preview"]) {
      const sibling = path.join(folderPath, `.plato-image-${filename}.${kind}.webp`);
      const stat = await regularFile(sibling);
      if (stat?.mtimeNs !== original.ctimeNs) continue;
      return res.sendFile(sibling, { dotfiles: "allow" }, error => {
        if (!error || req.aborted || res.destroyed) return;
        if (!res.headersSent && error.status === 404) return missingVariant();
        next(error);
      });
    }
    return missingVariant();
  };
}

module.exports = { publicImageVariants };
