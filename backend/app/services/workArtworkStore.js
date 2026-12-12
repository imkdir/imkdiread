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
  db.transaction(() => {
    db.prepare("UPDATE works SET artwork_url = ? WHERE artwork_url = ?")
      .run(LIGHTHOUSE_URL, `/api/work-artwork/${LIGHTHOUSE_FILE}`);
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'work_artworks'").get()) return;
    const legacy = db.prepare("SELECT content_type AS contentType, bytes FROM work_artworks WHERE work_id = ?");
    const remove = db.prepare("DELETE FROM work_artworks WHERE work_id = ?");
    const assignments = db.prepare("SELECT id, artwork_url FROM works WHERE artwork_url LIKE '/api/works/%/artwork?v=%'").all();
    for (const { id, artwork_url: url } of assignments) {
      if (!url.startsWith(`/api/works/${encodeURIComponent(id)}/artwork?v=`)) continue;
      const image = legacy.get(id);
      if (!image) continue;
      const filename = artworkFilename(image);
      publish(filename, image.bytes);
      setUrl.run(`${ARTWORK_PATH}/${filename}`, id);
      remove.run(id);
    }
  }).immediate();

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
