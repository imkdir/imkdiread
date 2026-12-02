const express = require("express");
const { randomUUID } = require("node:crypto");
const { authenticateToken } = require("../middleware/auth");
const { jsonError } = require("../utils/errorHelpers");
const { createBookMetadataLookup, isbn13, bookReference, bookCoverURL } = require("../services/bookMetadata");

const text = (value, length) => typeof value === "string" ? value.trim().slice(0, length) : "";
const list = (value) => Array.isArray(value)
  ? [...new Set(value.map((entry) => text(entry, 120)).filter(Boolean))].slice(0, 16)
  : [];

function workMetadata(input) {
  return {
    title: text(input?.title, 240),
    authors: list(input?.authors),
    tags: list(input?.tags),
    description: text(input?.description, 2400),
    reference: bookReference(input?.reference),
    coverUrl: bookCoverURL(input?.coverUrl, input?.reference) || undefined,
  };
}

function editionMetadata(input) {
  return {
    publisher: text(input?.publisher, 160),
    year: text(input?.year, 16),
    language: text(input?.language, 80),
    isbn: text(input?.isbn, 32),
  };
}

function validFile(input) {
  const sourceId = input?.sourceId;
  const path = input?.path;
  return typeof sourceId === "string" && /^[a-z0-9_-]{1,100}$/i.test(sourceId)
    && typeof path === "string" && path.length <= 2048 && /\.pdf$/i.test(path)
    && path.split("/").every((part) => part && !part.startsWith(".") && !/[\\\u0000-\u001f\u007f]/.test(part));
}

function createPersonalCatalogueRouter({ db, lookup = createBookMetadataLookup() }) {
  const router = express.Router();
  router.use("/api/personal-catalogue", authenticateToken, (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });

  const findWork = db.prepare("SELECT * FROM personal_catalogue_works WHERE user_id = ? AND id = ?");
  const findFile = db.prepare("SELECT * FROM personal_catalogue_files WHERE user_id = ? AND source_id = ? AND path = ?");
  const ongoing = new Set();

  function work(row, files) {
    return { id: row.id, ...JSON.parse(row.metadata), revision: row.revision, provenance: row.provenance, files };
  }

  function file(row) {
    return { sourceId: row.source_id, path: row.path, edition: JSON.parse(row.edition) };
  }

  router.get("/api/personal-catalogue", (req, res) => {
    const id = req.user.id;
    const works = db.prepare("SELECT * FROM personal_catalogue_works WHERE user_id = ? ORDER BY updated_at DESC").all(id);
    const files = db.prepare("SELECT * FROM personal_catalogue_files WHERE user_id = ? ORDER BY source_id, path").all(id);
    const grouped = new Map();
    for (const row of files) {
      const entries = grouped.get(row.work_id) ?? [];
      entries.push(file(row));
      grouped.set(row.work_id, entries);
    }
    res.json({ works: works.map((row) => work(row, grouped.get(row.id) ?? [])) });
  });

  function readWork(id, workId) {
    const row = findWork.get(id, workId);
    return row && work(row, db.prepare("SELECT * FROM personal_catalogue_files WHERE user_id = ? AND work_id = ?")
      .all(id, workId).map(file));
  }

  const discover = db.transaction((id, inputs) => {
    const ids = new Set();
    for (const input of inputs) {
      const existing = findFile.get(id, input.sourceId, input.path);
      if (existing) {
        ids.add(existing.work_id);
        continue;
      }
      const workId = randomUUID();
      const metadata = workMetadata({ title: text(input.title, 240) || input.path.split("/").at(-1).slice(0, -4) || "Untitled PDF" });
      db.prepare("INSERT INTO personal_catalogue_works (id, user_id, metadata, provenance) VALUES (?, ?, ?, 'discovered')")
        .run(workId, id, JSON.stringify(metadata));
      db.prepare("INSERT INTO personal_catalogue_files (user_id, source_id, path, work_id, edition) VALUES (?, ?, ?, ?, ?)")
        .run(id, input.sourceId, input.path, workId, JSON.stringify(editionMetadata()));
      ids.add(workId);
    }
    return [...ids].map((workId) => readWork(id, workId));
  });

  router.post("/api/personal-catalogue/discover", (req, res) => {
    const files = req.body?.files;
    if (!Array.isArray(files) || files.length < 1 || files.length > 24 || !files.every(validFile)) {
      return jsonError(res, 400, "Supply up to 24 discovered PDF files.");
    }
    res.json({ works: discover(req.user.id, files) });
  });

  router.get("/api/personal-catalogue/lookup", async (req, res) => {
    const rawISBN = text(req.query.isbn, 40);
    const isbn = isbn13(rawISBN);
    const title = text(req.query.title, 240);
    const author = text(req.query.author, 120);
    if (rawISBN && !isbn) return jsonError(res, 400, "Enter a valid ISBN-10 or ISBN-13.");
    if (!isbn && !title) return jsonError(res, 400, "Enter a title or ISBN to find metadata.");
    const id = req.user.id;
    if (ongoing.has(id)) return jsonError(res, 429, "A metadata lookup is already running.");
    ongoing.add(id);
    try {
      res.json(await lookup(isbn ? { isbn, title: "", author: "" } : { isbn, title, author }));
    } catch {
      jsonError(res, 502, "Couldn’t look up book metadata. Try again.");
    } finally {
      ongoing.delete(id);
    }
  });

  const addFile = db.transaction((id, input) => {
    const existing = findFile.get(id, input.sourceId, input.path);
    if (existing) return existing.work_id;

    let workId = input.workId;
    if (workId) {
      if (!findWork.get(id, workId)) return null;
    } else {
      workId = randomUUID();
      db.prepare("INSERT INTO personal_catalogue_works (id, user_id, metadata, provenance) VALUES (?, ?, ?, ?)")
        .run(workId, id, JSON.stringify(workMetadata(input.work)), input.suggested === true ? "gemini-reviewed" : "manual");
    }
    db.prepare("INSERT INTO personal_catalogue_files (user_id, source_id, path, work_id, edition) VALUES (?, ?, ?, ?, ?)")
      .run(id, input.sourceId, input.path, workId, JSON.stringify(editionMetadata(input.edition)));
    return workId;
  });

  router.post("/api/personal-catalogue/files", (req, res) => {
    const input = req.body;
    if (!validFile(input) || (input.workId !== undefined && typeof input.workId !== "string")
      || (!input.workId && !workMetadata(input.work).title)) {
      return jsonError(res, 400, "Select a PDF and supply a work title or choose an existing work.");
    }
    const workId = addFile(req.user.id, input);
    if (!workId) return jsonError(res, 404, "Work not found.");
    res.json({ workId });
  });

  const updateWork = db.transaction((id, workId, input, metadata) => {
    const existing = findWork.get(id, workId);
    if (!existing) return 404;
    if (input.revision !== existing.revision) return 409;

    const fileInput = input.file;
    if (fileInput) {
      const attached = validFile(fileInput) && findFile.get(id, fileInput.sourceId, fileInput.path);
      if (!attached || attached.work_id !== workId) return 404;
      db.prepare("UPDATE personal_catalogue_files SET edition = ? WHERE user_id = ? AND source_id = ? AND path = ?")
        .run(JSON.stringify(editionMetadata(input.edition)), id, fileInput.sourceId, fileInput.path);
    }
    db.prepare(`UPDATE personal_catalogue_works SET metadata = ?, provenance = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND id = ?`).run(JSON.stringify(metadata),
        existing.provenance === "gemini-pending" ? "gemini-reviewed" : existing.provenance === "discovered" ? "manual" : existing.provenance,
        id, workId);
    return 200;
  });

  router.put("/api/personal-catalogue/works/:id", (req, res) => {
    const metadata = workMetadata(req.body?.work);
    if (!metadata.title) return jsonError(res, 400, "Enter a title.");
    const status = updateWork(req.user.id, req.params.id, req.body, metadata);
    if (status === 404) return jsonError(res, status, "Work or edition not found.");
    if (status === 409) return jsonError(res, status, "This work changed on another device. Reload it before saving.");
    res.json({ success: true, catalogueWork: readWork(req.user.id, req.params.id) });
  });

  return router;
}

module.exports = { createPersonalCatalogueRouter };
