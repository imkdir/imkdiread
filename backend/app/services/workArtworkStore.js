const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");

const ARTWORK_PATH = "/imgs/work-artwork";
const LIGHTHOUSE_FILE = "to-the-lighthouse.png";
const LIGHTHOUSE_URL = `${ARTWORK_PATH}/${LIGHTHOUSE_FILE}`;
const EXTENSIONS = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

function artworkFilename({ bytes, contentType }) {
  const extension = EXTENSIONS[contentType];
  if (!extension) throw new Error("Unsupported Work artwork format.");
  const hash = createHash("sha256").update(bytes).digest("hex");
  return `${hash}.${extension}`;
}

function createWorkArtworkStore(db, mediaDir) {
  const directory = path.join(mediaDir, "imgs", "work-artwork");
  fs.mkdirSync(directory, { recursive: true });

  function publish(filename, bytes) {
    const target = path.join(directory, filename);
    if (fs.existsSync(target)) return;
    const staged = path.join(directory, `.upload-${randomUUID()}`);
    try {
      fs.writeFileSync(staged, bytes, { flag: "wx" });
      fs.linkSync(staged, target);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    } finally {
      fs.rmSync(staged, { force: true });
    }
  }

  const setUrl = db.prepare("UPDATE works SET artwork_url = ? WHERE id = ?");
  const findWork = db.prepare("SELECT artwork_url FROM works WHERE id = ?");
  const replace = db.transaction((id, expectedUrl, image, filename) => {
    const work = findWork.get(id);
    if (!work) return { status: 404 };
    const url = `${ARTWORK_PATH}/${filename}`;
    if (work.artwork_url !== url && work.artwork_url !== expectedUrl) return { status: 409 };
    publish(filename, image.bytes);
    if (work.artwork_url !== url) setUrl.run(url, id);
    return { url };
  }).immediate;

  return { replace: (id, expectedUrl, image) => replace(id, expectedUrl, image, artworkFilename(image)) };
}

module.exports = { createWorkArtworkStore, LIGHTHOUSE_URL };
