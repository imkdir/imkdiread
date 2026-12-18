const { createHash } = require("node:crypto");

const isWorkCreationRequestId = value => typeof value === "string"
  && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);

function workIdBase({ title, authors }) {
  const slug = value => value.normalize("NFKD").toLowerCase().replace(/\p{M}+/gu, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  // Keep IDs in the catalogue's existing ASCII URL and filename namespace.
  const part = value => slug(value) || createHash("sha256").update(value.normalize("NFKC")).digest("hex").slice(0, 12);
  const bounded = (value, length) => value.slice(0, length).replace(/-+$/, "");
  const author = authors.find(name => name.trim());
  return author ? bounded(part(title), 100) + "-" + bounded(part(author), 48) : bounded(part(title), 149);
}

function createWorkIdAllocator(db) {
  const find = db.prepare("SELECT publication_year FROM works WHERE id = ?");
  return (metadata, publicationYear) => {
    const base = workIdBase(metadata);
    const existing = find.get(base);
    if (!existing) return { id: base };
    if (!Number.isSafeInteger(publicationYear) || publicationYear === 0 || Math.abs(publicationYear) > 9999) {
      return { status: 409, error: "This title and author already have a Work ID. Enter the publication year to create a distinct work." };
    }
    const year = publicationYear < 0 ? Math.abs(publicationYear) + "-bce" : publicationYear;
    const id = base + "-" + year;
    if (existing.publication_year === publicationYear || find.get(id)) {
      return { status: 409, error: "A Work ID already exists for this title, author, and publication year. Choose the existing work if this is another copy or edition." };
    }
    return { id };
  };
}

// Work creation must look up its receipt and choose an unused ID within the
// same immediate transaction as insertion. A draft UUID never becomes a URL.
function createWorkCreationReceipts(db) {
  const find = db.prepare("SELECT work_id, request_hash FROM logical_work_creations WHERE user_id = ? AND request_hash GLOB ?");
  const insert = db.prepare("INSERT INTO logical_work_creations (work_id, user_id, request_hash) VALUES (?, ?, ?)");
  return {
    get(userId, requestId) {
      const row = find.get(userId, requestId + ":*");
      if (!row) return null;
      const [, hash, version] = row.request_hash.split(":");
      return { id: row.work_id, hash, version };
    },
    save(userId, requestId, id, hash, version = "") {
      insert.run(id, userId, [requestId, hash, version].join(":"));
    },
  };
}

module.exports = { isWorkCreationRequestId, createWorkIdAllocator, createWorkCreationReceipts };
