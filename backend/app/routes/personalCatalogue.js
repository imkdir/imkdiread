const { isWorkCreationRequestId, createWorkIdAllocator, createWorkCreationReceipts } = require("../utils/workCreation");
const { resolveAssociation } = require("../../../shared/fileAssociation.mjs");
const { isReadingRange } = require("../../../shared/readingRange.mjs");
const { fileBibliography, readBibliography } = require("../utils/bibliography");
const express = require("express");
const { createHash, randomUUID } = require("node:crypto");
const { jsonError } = require("../utils/errorHelpers");
const { uploadedCoverURL, canonicalizeMembershipQuotes, canonicalizeMembershipVocabulary, canonicalizeMembershipHighlights } = require("../services/readerWork");
const { readPersonalImage, sendPersonalImage } = require("../utils/personalImageUpload");
const { createBookMetadataLookup, isbn13, bookReference, bookCoverURL } = require("../services/bookMetadata");
const { validPublisher, rememberPublisher } = require("../services/publisherDirectory");

const text = (value, length) => typeof value === "string" ? value.trim().slice(0, length) : "";
const list = (value) => Array.isArray(value)
  ? [...new Set(value.map((entry) => text(entry, 120)).filter(Boolean))].slice(0, 16)
  : [];
const idList = (value) => Array.isArray(value)
  ? [...new Set(value.filter((entry) => Number.isInteger(entry) && entry > 0))].slice(0, 16)
  : [];

function workMetadata(input) {
  return {
    title: text(input?.title, 240),
    authors: list(input?.authors),
    translators: list(input?.translators), editors: list(input?.editors),
    tags: list(input?.tags),
    description: text(input?.description, 2400),
    publicationYear: input?.publicationYear === null ? null : Number.isSafeInteger(input?.publicationYear) && input.publicationYear !== 0 && Math.abs(input.publicationYear) <= 9999 ? input.publicationYear : undefined,
    pageOne: Number.isSafeInteger(input?.pageOne) && input.pageOne >= 1 ? input.pageOne : undefined,
    pageCount: Number.isSafeInteger(input?.pageCount) && input.pageCount >= 0 ? input.pageCount : undefined,
    reference: bookReference(input?.reference),
    coverUrl: bookCoverURL(input?.coverUrl) || undefined,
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

function createPersonalCatalogueRouter({ authorization, db, workService, lookup = createBookMetadataLookup() }) {
  const { authenticateToken, isAdministrator } = authorization;
  const router = express.Router();
  function metadataFromInput(input) {
    const metadata = workMetadata(input);
    if (metadata.reference?.provider === "catalogue") {
      const exists = db.prepare("SELECT id FROM works WHERE id = ?").get(metadata.reference.id);
      const url = exists && workService.getWorkCoverUrl(metadata.reference.id);
      if (url && input.coverUrl === url) metadata.coverUrl = url;
    }
    return metadata;
  }
  function catalogueMatches(title, author) {
    if (!title) return [];
    const rows = db.prepare(`SELECT * FROM works WHERE instr(lower(title), lower(?)) > 0 OR (length(title) > 2 AND instr(lower(?), lower(title)) > 0)
      ORDER BY CASE WHEN lower(title) = lower(?) THEN 0 ELSE 1 END, title LIMIT 30`).all(title, title, title);
    return rows.map((row) => workService.processWork(workService.getWorkWithRelations(row, null, { includeQuotes: false })))
      .filter((work) => !author || work.authors.some((name) => name.toLowerCase().includes(author.toLowerCase())))
      .slice(0, 12).map((work) => ({ reference: { provider: "catalogue", id: work.id },
        work: { title: work.title, authors: work.authors, translators: work.translators, editors: work.editors, tags: work.tags, description: work.introduction || "", publicationYear: work.publication_year },
        coverUrl: work.cover_img_url || "" }));
  }
  router.use("/api/personal-catalogue", authenticateToken);

  const workRows = `SELECT w.*, c.work_id IS NOT NULL AS uploaded_cover
    FROM library_work_memberships w LEFT JOIN personal_catalogue_covers c ON c.work_id = w.id`;
  const findWork = db.prepare(workRows + " WHERE w.user_id = ? AND w.id = ?");
  const getCover = db.prepare(`SELECT c.content_type, c.bytes FROM personal_catalogue_covers c
    JOIN library_work_memberships w ON w.id = c.work_id WHERE w.user_id = ? AND w.id = ?`);
  const saveCover = db.prepare(`INSERT INTO personal_catalogue_covers (work_id, content_type, bytes)
    VALUES (?, ?, ?) ON CONFLICT(work_id) DO UPDATE SET content_type = excluded.content_type, bytes = excluded.bytes`);
  const deleteCover = db.prepare("DELETE FROM personal_catalogue_covers WHERE work_id = ?");
  const findPdf = db.prepare("SELECT id FROM personal_catalogue_pdf_files WHERE user_id = ? AND source_id = ? AND path = ?");
  const fileRows = `SELECT a.id AS association_id, a.work_id, a.file_id, a.bibliography, a.edition, a.edition_label, a.volume_index, a.part_index, a.page_start, a.page_end, a.page_one_marked, f.source_id, f.path, c.revision AS cover_revision, c.pdf_page AS cover_pdf_page
    FROM personal_catalogue_work_files a JOIN personal_catalogue_pdf_files f ON f.user_id = a.user_id AND f.id = a.file_id
    LEFT JOIN personal_catalogue_file_covers c ON c.user_id = a.user_id AND c.association_id = a.id`;
  const filesForWork = db.prepare(fileRows + " WHERE a.user_id = ? AND a.work_id = ? ORDER BY f.source_id, f.path, a.page_start, a.id");
  const linksForWorkPdf = db.prepare(`SELECT id, page_start, page_end FROM personal_catalogue_work_files
    WHERE user_id = ? AND work_id = ? AND file_id = ?`);
  const catalogueRows = db.prepare(workRows + " WHERE w.user_id = ? ORDER BY w.updated_at DESC");
  const catalogueFiles = db.prepare(fileRows + " WHERE a.user_id = ? ORDER BY f.source_id, f.path, a.page_start, a.id");
  const insertWork = db.prepare("INSERT INTO library_work_memberships (id, user_id, metadata, provenance) VALUES (?, ?, ?, ?)");
  const insertPdf = db.prepare("INSERT INTO personal_catalogue_pdf_files (user_id, source_id, path) VALUES (?, ?, ?) RETURNING id");
  const insertWorkFile = db.prepare("INSERT INTO personal_catalogue_work_files (user_id, work_id, file_id, edition) VALUES (?, ?, ?, ?)");
  const updateEdition = db.prepare("UPDATE personal_catalogue_work_files SET edition = ? WHERE user_id = ? AND id = ?");
  const advanceRevision = db.prepare("UPDATE library_work_memberships SET revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND id = ?");
  const findAuthorById = db.prepare("SELECT * FROM authors WHERE id = ?");
  const findAuthorByName = db.prepare("SELECT * FROM authors WHERE name = ? COLLATE NOCASE");
  const insertAuthor = db.prepare("INSERT OR IGNORE INTO authors (name) VALUES (?)");
  const clearWorkAuthors = db.prepare("DELETE FROM personal_catalogue_work_authors WHERE user_id = ? AND work_id = ?");
  const insertWorkAuthor = db.prepare("INSERT OR IGNORE INTO personal_catalogue_work_authors (user_id, work_id, author_id, position) VALUES (?, ?, ?, ?)");
  const linkedAuthorsForWork = db.prepare(`SELECT a.* FROM personal_catalogue_work_authors pwa
    JOIN authors a ON a.id = pwa.author_id
    WHERE pwa.user_id = ? AND pwa.work_id = ?
    ORDER BY pwa.position ASC`);
  const ongoing = new Set();

  function authorAvatarUrl(authorRow) {
    if (workService?.getAuthorAvatarUrl) return workService.getAuthorAvatarUrl(authorRow);
    return typeof authorRow?.avatar_url === "string" ? authorRow.avatar_url : null;
  }

  function enrichAuthors(authorRows) {
    const authorIds = authorRows.map((entry) => entry.id);
    const authorAvatars = Object.fromEntries(
      authorRows.map((entry) => [entry.name, authorAvatarUrl(entry)]).filter(([, url]) => Boolean(url)),
    );
    const authorBios = Object.fromEntries(
      authorRows.filter((entry) => entry.bio?.trim()).map((entry) => [entry.name, entry.bio]),
    );
    const authorQuotes = Object.fromEntries(
      authorRows
        .filter((entry) => entry.bio_quote?.trim())
        .map((entry) => [entry.name, { text: entry.bio_quote, source: entry.bio_quote_source?.trim() || "" }]),
    );
    return { authorIds, authorAvatars, authorBios, authorQuotes };
  }

  function syncPersonalWorkAuthors(userId, workId, authorNames = [], authorIds = []) {
    clearWorkAuthors.run(userId, workId);
    const resolved = [];
    const seen = new Set();
    for (const authorId of idList(authorIds)) {
      const row = findAuthorById.get(authorId);
      if (row && !seen.has(row.id)) {
        seen.add(row.id);
        resolved.push(row);
      }
    }
    for (const rawName of list(authorNames)) {
      if (resolved.some((entry) => entry.name.toLowerCase() === rawName.toLowerCase())) continue;
      let row = findAuthorByName.get(rawName);
      if (!row) {
        insertAuthor.run(rawName);
        row = findAuthorByName.get(rawName);
      }
      if (row && !seen.has(row.id)) {
        seen.add(row.id);
        resolved.push(row);
      }
    }
    resolved.forEach((entry, index) => {
      insertWorkAuthor.run(userId, workId, entry.id, index);
    });
    return resolved.map((entry) => entry.name);
  }

  const retainedRecords = db.prepare(`SELECT EXISTS (SELECT 1 FROM work_quotes WHERE COALESCE(private_source_membership_id, personal_work_id) = ? AND user_id = ?)
    OR EXISTS (SELECT 1 FROM work_conversations WHERE COALESCE(private_source_membership_id, personal_work_id) = ? AND user_id = ?)
    OR EXISTS (SELECT 1 FROM vocabularies WHERE personal_work_id = ? AND user_id = ?) AS present`);
  function work(row, files) {
    if (row.logical_work_id) {
      const canonical = db.prepare("SELECT * FROM works WHERE id = ?").get(row.logical_work_id);
      const book = workService.processWork(workService.getWorkWithRelations(canonical, row.user_id, { includeQuotes: false, includeAuthorDetails: true }));
      return { id: row.id, catalogueWorkId: canonical.id, title: book.title, authors: book.authors, translators: book.translators, editors: book.editors, tags: book.tags,
        description: book.introduction || "", publicationYear: book.publication_year, authorAvatars: book.author_avatars, authorBios: book.author_bios,
        authorQuotes: book.author_quotes, coverUrl: book.cover_img_url, hostedFiles: book.file_associations, volumes: book.volumes,
        hostedFileUrls: book.files, activity: { read: Boolean(book.read), liked: Boolean(book.liked), shelved: Boolean(book.shelved), rating: book.rating },
        revision: row.revision, provenance: "manual", files };
    }
    const metadata = JSON.parse(row.metadata);
    const linked = linkedAuthorsForWork.all(row.user_id, row.id);
    const fallbackAuthors = linked.length
      ? linked
      : (Array.isArray(metadata.authors) ? metadata.authors.map((name) => findAuthorByName.get(name)).filter(Boolean) : []);
    const authors = linked.length ? linked.map((entry) => entry.name) : (metadata.authors ?? []);
    const { authorIds, authorAvatars, authorBios, authorQuotes } = enrichAuthors(fallbackAuthors);
    const coverUrl = row.uploaded_cover ? uploadedCoverURL(row.id, row.revision) : metadata.coverUrl;
    const coverPdfPage = row.uploaded_cover ? metadata.coverPdfPage : undefined;
    return {
      id: row.id,
      ...metadata,
      authors,
      authorIds,
      authorAvatars,
      authorBios,
      authorQuotes,
      coverUrl,
      coverPdfPage,
      revision: row.revision,
      provenance: row.provenance,
      hasLegacyRecords: Boolean(retainedRecords.get(row.id, row.user_id, row.id, row.user_id, row.id, row.user_id).present),
      files,
    };
  }

  function file(row) {
    return {
      ...readBibliography(row.bibliography),
      associationId: row.association_id,
      fileId: row.file_id,
      sourceId: row.source_id,
      path: row.path,
      edition: JSON.parse(row.edition),
      editionLabel: row.edition_label,
      volumeIndex: row.volume_index,
      partIndex: row.part_index,
      coverUrl: row.cover_revision ? `/api/personal-catalogue/file-covers/${row.association_id}?v=${row.cover_revision}` : undefined,
      coverPdfPage: row.cover_pdf_page ?? undefined,
      pageRange: { start: row.page_start, end: row.page_end },
      pageOneMarked: row.page_one_marked,
    };
  }

  const physicalFiles = db.prepare("SELECT id AS fileId, source_id AS sourceId, path FROM personal_catalogue_pdf_files WHERE user_id = ? ORDER BY source_id, path");
  const readCatalogue = db.transaction((id) => {
    const works = catalogueRows.all(id);
    const files = catalogueFiles.all(id);
    const grouped = new Map();
    for (const row of files) {
      const entries = grouped.get(row.work_id) ?? [];
      entries.push(file(row));
      grouped.set(row.work_id, entries);
    }
    return { works: works.map((row) => work(row, grouped.get(row.id) ?? [])), pdfFiles: physicalFiles.all(id) };
  });
  router.get("/api/personal-catalogue", (req, res) => {
    res.json(readCatalogue(req.user.id));
  });

  function readWork(id, workId) {
    const row = findWork.get(id, workId);
    return row && work(row, filesForWork.all(id, workId).map(file));
  }

  router.get("/api/personal-catalogue/works/:id", (req, res) => {
    const catalogueWork = readWork(req.user.id, req.params.id);
    if (!catalogueWork) return jsonError(res, 404, "Library Work not found.");
    res.set("Cache-Control", "private, no-store").json({ catalogueWork });
  });

  function workPdfLinks(userId, workId, { sourceId, path }) {
    const pdf = findPdf.get(userId, sourceId, path);
    return pdf ? linksForWorkPdf.all(userId, workId, pdf.id) : [];
  }

  // Physical discovery owns inventory only. It must never create a Work or
  // attach a PDF to one; that is an explicit Work Info Save operation.
  const discover = db.transaction((userId, inputs) => inputs.map(({ sourceId, path }) => {
    const { id } = findPdf.get(userId, sourceId, path) ?? insertPdf.get(userId, sourceId, path);
    return { fileId: id, sourceId, path };
  }));

  router.post("/api/personal-catalogue/discover", (req, res) => {
    const files = req.body?.files;
    if (!Array.isArray(files) || files.length < 1 || files.length > 24 || !files.every(validFile)) {
      return jsonError(res, 400, "Supply up to 24 discovered PDF files.");
    }
    res.json({ pdfFiles: discover.immediate(req.user.id, files) });
  });

  router.get("/api/personal-catalogue/lookup", async (req, res) => {
    const rawISBN = text(req.query.isbn, 40);
    const isbn = isbn13(rawISBN);
    const title = text(req.query.title, 240);
    const author = text(req.query.author, 120);
    if (rawISBN && !isbn && !title) return jsonError(res, 400, "Enter a valid ISBN-10 or ISBN-13.");
    if (!isbn && !title) return jsonError(res, 400, "Enter a title or ISBN to find metadata.");
    const id = req.user.id;
    if (ongoing.has(id)) return jsonError(res, 429, "A metadata lookup is already running.");
    ongoing.add(id);
    try {
      let result = await lookup(isbn ? { isbn, title: "", author: "" } : { isbn, title, author });
      if (isbn && title && !result.matches.some((match) => match.reference.provider === "open-library" && match.coverUrl)) {
        result = await lookup({ isbn: "", title, author });
      }
      res.json({ ...result, matches: [...catalogueMatches(title, author), ...result.matches] });
    } catch {
      const matches = catalogueMatches(title, author);
      if (matches.length) return res.json({ matches, unavailable: ["open-library", "google-books"], googleConfigured: false });
      jsonError(res, 502, "Couldn’t look up book metadata. Try again.");
    } finally {
      ongoing.delete(id);
    }
  });

  // Explicit attachment, unlike discovery, is allowed to share an existing physical PDF.
  // Only already-discovered files owned by this account are admitted.
  const ownedPdf = db.prepare("SELECT id FROM personal_catalogue_pdf_files WHERE user_id = ? AND id = ?");
  const linkedContainer = db.prepare("SELECT id AS personal_work_id FROM library_work_memberships WHERE user_id = ? AND logical_work_id = ?");
  const linkContainer = db.prepare("UPDATE library_work_memberships SET logical_work_id = ? WHERE user_id = ? AND id = ? AND logical_work_id IS NULL");
  const canonicalExists = db.prepare("SELECT id FROM works WHERE id = ?");
  // Work search is independent of hosted file availability. A filename may include
  // an edition or volume suffix, so also match a title contained in the query.
  const logicalWorkSearch = (req, res) => {
    const normalize = value => value.normalize("NFKC").toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
    const filter = normalize(text(req.query.q, 240));
    const rows = db.prepare(`SELECT id, title FROM works ORDER BY title COLLATE NOCASE, id`).all();
    const words = filter.split(" ").filter(word => word.length > 2);
    const ranked = rows.map(row => {
      const title = normalize(row.title);
      const score = !filter ? 1 : title === filter ? 100 : title && (title.includes(filter) || filter.includes(title)) ? 80 :
        words.length && words.every(word => title.includes(word)) ? 60 : 0;
      return { row, score };
    }).filter(entry => entry.score > 0).sort((a, b) => b.score - a.score);
    res.json({ works: ranked.slice(0, 100).map(entry => entry.row) });
  };
  router.get("/api/personal-catalogue/logical-works", logicalWorkSearch);
  // A discovery container is a compatibility key, not another public Work.
  // Reuse a single-file discovery container when possible, preserving its local
  // bookmark key, covers and intellectual records rather than copying them.
  function reusableDiscovery(userId, source, ids) {
    if (!source || typeof source.id !== "string" || !Number.isSafeInteger(source.revision)) return null;
    const row = findWork.get(userId, source.id);
    if (!row || row.revision !== source.revision || row.provenance !== "discovered" ||
        row.logical_work_id) return null;
    const files = filesForWork.all(userId, source.id);
    return files.length === 1 && ids.includes(files[0].file_id) ? source.id : null;
  }
  function attachLogicalFiles(userId, catalogueId, ids, source) {
    if (!canonicalExists.get(catalogueId) || ids.some(id => !ownedPdf.get(userId, id))) return null;
    let workId = linkedContainer.get(userId, catalogueId)?.personal_work_id;
    if (!workId) {
      workId = reusableDiscovery(userId, source, ids);
      if (!workId) {
        workId = randomUUID();
        insertWork.run(workId, userId, "{}", "manual");
      }
      linkContainer.run(catalogueId, userId, workId);
      canonicalizeMembershipQuotes(db, userId, workId, catalogueId);
      canonicalizeMembershipVocabulary(db, userId, workId, catalogueId);
      canonicalizeMembershipHighlights(db, userId, workId, catalogueId);
      advanceRevision.run(userId, workId);
    }
    let changed = false;
    for (const id of ids) {
      if (linksForWorkPdf.all(userId, workId, id).length) continue;
      insertWorkFile.run(userId, workId, id, JSON.stringify(editionMetadata()));
      changed = true;
    }
    if (changed) advanceRevision.run(userId, workId);
    return readWork(userId, workId);
  }
  const attachCatalogueFiles = db.transaction((userId, catalogueId, ids, source, expectedRevision) => {
    if (expectedRevision !== undefined) {
      const linked = linkedContainer.get(userId, catalogueId);
      const revision = linked ? findWork.get(userId, linked.personal_work_id)?.revision : null;
      if (revision !== expectedRevision || (!linked && source && !reusableDiscovery(userId, source, ids))) return { conflict: true };
    }
    return attachLogicalFiles(userId, catalogueId, ids, source);
  });
  const validFileIds = ids => Array.isArray(ids) && ids.length > 0 && ids.length <= 100 && ids.every(id => typeof id === "string" && /^[a-f0-9]{32}$/.test(id));
  const attachLogical = (req, res) => {
    const { fileIds, source, expectedRevision } = req.body ?? {};
    if (!validFileIds(fileIds))
      return jsonError(res, 400, "Choose up to 100 library PDFs.");
    const catalogueWork = attachCatalogueFiles.immediate(req.user.id, req.params.id, [...new Set(fileIds)], source, expectedRevision);
    if (catalogueWork?.conflict) return jsonError(res, 409, "Library associations changed. Reopen Work Info.");
    if (!catalogueWork) return jsonError(res, 404, "Work or library file not found.");
    res.json({ catalogueWork });
  };
  router.post("/api/personal-catalogue/logical-works/:id/files", attachLogical);

  // Creation and initial private file attachment commit together.
  const allocateWorkId = createWorkIdAllocator(db);
  const creationReceipts = createWorkCreationReceipts(db);
  const createLogical = db.transaction((userId, input, metadata, image) => {
    const ids = [...new Set(input.fileIds)];
    if (ids.some(id => !ownedPdf.get(userId, id))) return { status: 404 };
    const receipt = creationReceipts.get(userId, input.requestId);
    if (receipt) {
      if (receipt.hash !== input.requestHash) return { status: 409 };
      const linked = linkedContainer.get(userId, receipt.id);
      return linked ? { requestId: input.requestId, catalogueWork: readWork(userId, linked.personal_work_id) } : { status: 409 };
    }
    if (input.source && !reusableDiscovery(userId, input.source, ids)) return { status: 409 };
    const allocation = allocateWorkId(metadata, metadata.publicationYear);
    if (allocation.status) return allocation;
    const { id } = allocation;
    db.prepare("INSERT INTO works (id, title, introduction, publication_year, page_count) VALUES (?, ?, ?, ?, 0)").run(id, metadata.title, metadata.description, metadata.publicationYear ?? null);
    db.prepare("UPDATE works SET translators = ?, editors = ? WHERE id = ?").run(JSON.stringify(metadata.translators), JSON.stringify(metadata.editors), id);
    workService.syncAuthors(id, metadata.authors);
    workService.syncTags(id, metadata.tags, "work_tags", "work_id");
    // Only explicitly chosen cover artwork may become public. The private
    // PDF path, page reference, filename and prior private cover never do.
    if (image || metadata.coverUrl) db.prepare(`INSERT INTO logical_work_covers (work_id, revision, content_type, bytes, external_url)
      VALUES (?, ?, ?, ?, ?)`).run(id, randomUUID(), image?.contentType ?? null, image?.bytes ?? null, image ? null : metadata.coverUrl);
    creationReceipts.save(userId, input.requestId, id, input.requestHash);
    return { requestId: input.requestId, catalogueWork: attachLogicalFiles(userId, id, ids, input.source) };
  });
  router.post("/api/personal-catalogue/logical-works", readPersonalImage, (req, res) => {
    let input = req.body;
    if (req.image) { try { input = JSON.parse(req.body.metadata); } catch { return jsonError(res, 400, "Work Info is missing."); } }
    const metadata = workMetadata(input?.work);
    if (input?.work?.publicationYear !== undefined && metadata.publicationYear === undefined) return jsonError(res, 400, "Enter a valid publication year.");
    if (!metadata.title || !isWorkCreationRequestId(input?.requestId) || !validFileIds(input?.fileIds))
      return jsonError(res, 400, "Enter a title and select library PDFs.");
    if (input.work.coverUrl && !metadata.coverUrl && !req.image) return jsonError(res, 400, "Choose an uploaded image or an Open Library cover.");
    const hash = createHash("sha256").update(JSON.stringify(["library", metadata, [...new Set(input.fileIds)].sort(), input.source ?? null]));
    if (req.image) hash.update(req.image.bytes);
    const result = createLogical.immediate(req.user.id, { ...input, requestHash: hash.digest("hex") }, metadata, req.image);
    if (result.status) return jsonError(res, result.status, result.error ?? (result.status === 409 ? "This Work creation has changed. Reopen the Work picker." : "Library file not found."));
    res.json(result);
  });
  const attachExisting = db.transaction((userId, workId, revision, fileIds) => {
    const target = findWork.get(userId, workId);
    if (!target) return 404;
    if (target.revision !== revision) return 409;
    const paths = fileIds.map(id => ownedPdf.get(userId, id));
    if (paths.some(row => !row)) return 404;
    let changed = false;
    for (const { id } of paths) {
      if (linksForWorkPdf.all(userId, workId, id).length) continue;
      insertWorkFile.run(userId, workId, id, JSON.stringify(editionMetadata()));
      changed = true;
    }
    if (changed) advanceRevision.run(userId, workId);
    return 200;
  });
  router.post("/api/personal-catalogue/works/:id/files", (req, res) => {
    const { revision, fileIds } = req.body ?? {};
    if (!Number.isSafeInteger(revision) || !Array.isArray(fileIds) || !fileIds.length || fileIds.length > 100 ||
        !fileIds.every(id => typeof id === "string" && /^[a-f0-9]{32}$/i.test(id))) return jsonError(res, 400, "Choose up to 100 library PDFs.");
    const status = attachExisting.immediate(req.user.id, req.params.id, revision, [...new Set(fileIds)]);
    if (status !== 200) return jsonError(res, status, status === 409 ? "Work changed. Reopen Work Info." : "Work or PDF not found.");
    res.json({ catalogueWork: readWork(req.user.id, req.params.id) });
  });

  const detachPersonalFile = db.transaction((userId, workId, associationId, revision) => {
    const target = findWork.get(userId, workId);
    if (!target) return 404;
    if (target.revision !== revision) return 409;
    const result = db.prepare("DELETE FROM personal_catalogue_work_files WHERE user_id = ? AND work_id = ? AND id = ?")
      .run(userId, workId, associationId);
    if (!result.changes) return 404;
    advanceRevision.run(userId, workId);
    return 200;
  });
  router.delete("/api/personal-catalogue/works/:id/files/:associationId", (req, res) => {
    const revision = req.body?.revision;
    if (!Number.isSafeInteger(revision) || !/^[a-f0-9]{32}$/.test(req.params.associationId)) return jsonError(res, 400, "Review the file association before removing it.");
    const status = detachPersonalFile.immediate(req.user.id, req.params.id, req.params.associationId, revision);
    if (status !== 200) return jsonError(res, status, status === 409 ? "Work changed. Reopen Work Info." : "File association not found.");
    res.json({ catalogueWork: readWork(req.user.id, req.params.id) });
  });

  const updateFileInfo = db.transaction((userId, workId, associationId, input, image) => {
    const work = findWork.get(userId, workId);
    if (!work) return 404;
    if (work.revision !== input.revision) return 409;
    const link = db.prepare("SELECT id, edition, part_index, page_start, page_one_marked FROM personal_catalogue_work_files WHERE user_id = ? AND work_id = ? AND id = ?").get(userId, workId, associationId);
    if (!link) return 404;
    const { firstPage, endPage, volumeIndex, coverPage } = input;
    db.prepare("UPDATE personal_catalogue_work_files SET page_start = ?, page_end = ?, edition_label = ?, volume_index = ?, part_index = ?, page_one_marked = ? WHERE user_id = ? AND id = ?")
      .run(firstPage, endPage, text(input.editionLabel, 240) || null, volumeIndex, input.partIndex === undefined ? link.part_index : input.partIndex, input.pageOneMarked === undefined ? (firstPage === link.page_start ? link.page_one_marked : 1) : input.pageOneMarked, userId, associationId);
    if (input.publisher !== undefined) {
      const edition = { ...JSON.parse(link.edition), publisher: rememberPublisher(db, input.publisher) };
      db.prepare("UPDATE personal_catalogue_work_files SET edition = ? WHERE user_id = ? AND id = ?").run(JSON.stringify(edition), userId, associationId);
    }
    if (image) db.prepare(`INSERT INTO personal_catalogue_file_covers (user_id, association_id, revision, content_type, bytes, pdf_page)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, association_id) DO UPDATE SET revision = excluded.revision,
      content_type = excluded.content_type, bytes = excluded.bytes, pdf_page = excluded.pdf_page`)
      .run(userId, associationId, randomUUID(), image.contentType, image.bytes, coverPage ?? null);
    else if (input.clearCover === true) db.prepare("DELETE FROM personal_catalogue_file_covers WHERE user_id = ? AND association_id = ?").run(userId, associationId);
    if (["title", "authors", "translators", "editors", "introduction"].some(key => key in input)) db.prepare("UPDATE personal_catalogue_work_files SET bibliography = ? WHERE user_id = ? AND id = ?").run(JSON.stringify(fileBibliography(input)), userId, associationId);
    advanceRevision.run(userId, workId);
    return 200;
  });
  router.put("/api/personal-catalogue/works/:id/files/:associationId", readPersonalImage, (req, res) => {
    let input = req.body;
    if (req.image) {
      try { input = JSON.parse(req.body.metadata); }
      catch { return jsonError(res, 400, "File Info is missing from the upload."); }
    }
    const positive = n => Number.isSafeInteger(n) && n >= 1;
    if (!input || !Number.isSafeInteger(input.revision) || !isReadingRange({ start: input.firstPage, end: input.endPage }) || (input.pageOneMarked !== undefined && ![0, 1].includes(input.pageOneMarked)) || (input.pageOneMarked === 0 && input.firstPage !== 1) ||
        (input.volumeIndex !== null && !positive(input.volumeIndex)) || (input.partIndex != null && !positive(input.partIndex)) || (input.coverPage != null && !positive(input.coverPage)))
      return jsonError(res, 400, "Check the reading range, volume and part numbers.");
    if (input.publisher !== undefined && !isAdministrator(req.user)) return jsonError(res, 403, "Admin privileges required to change the publisher.");
    if (!validPublisher(input.publisher)) return jsonError(res, 400, "Enter a valid publisher name up to 160 characters.");
    const status = updateFileInfo.immediate(req.user.id, req.params.id, req.params.associationId, input, req.image);
    if (status !== 200) return jsonError(res, status, status === 409 ? "Work changed. Reopen File Info." : "File or page not found.");
    res.json({ catalogueWork: readWork(req.user.id, req.params.id) });
  });
  router.get("/api/personal-catalogue/file-covers/:associationId", (req, res) => sendPersonalImage(res,
    db.prepare("SELECT content_type, bytes FROM personal_catalogue_file_covers WHERE user_id = ? AND association_id = ? AND revision = ?")
      .get(req.user.id, req.params.associationId, String(req.query.v ?? ""))));

  const deleteWork = db.prepare(`DELETE FROM library_work_memberships
    WHERE user_id = ? AND id = ?
      AND (? IS NULL OR revision = ?)
      AND logical_work_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM work_quotes q WHERE q.user_id = library_work_memberships.user_id AND q.personal_work_id = library_work_memberships.id)
      AND NOT EXISTS (SELECT 1 FROM work_conversations c WHERE c.user_id = library_work_memberships.user_id AND c.personal_work_id = library_work_memberships.id)
      AND NOT EXISTS (SELECT 1 FROM vocabularies v WHERE v.user_id = library_work_memberships.user_id AND v.personal_work_id = library_work_memberships.id)`);
  const removeWorks = db.transaction((userId, ids, revisions) =>
    ids.filter((id) => {
      const revision = revisions?.[id] ?? null;
      return deleteWork.run(userId, id, revision, revision).changes !== 0;
    }));
  function handleRemoveWorks(req, res) {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
        !ids.every((id) => typeof id === "string" && /^[a-f0-9-]{36}$/i.test(id))) {
      return jsonError(res, 400, "Select up to 100 items to remove.");
    }
    const revisions = req.body?.revisions;
    if (revisions !== undefined && (!revisions || typeof revisions !== "object" || Array.isArray(revisions) ||
        !ids.every((id) => Object.hasOwn(revisions, id) && Number.isSafeInteger(revisions[id]) && revisions[id] > 0))) {
      return jsonError(res, 400, "Supply the current revision for each item.");
    }
    res.json({ removed: removeWorks(req.user.id, ids, revisions) });
  }
  router.delete("/api/personal-catalogue/works", handleRemoveWorks);
  router.delete("/api/personal-catalogue/drafts", handleRemoveWorks);

  router.get("/api/personal-catalogue/works/:id/cover", (req, res) => {
    return sendPersonalImage(res, getCover.get(req.user.id, req.params.id));
  });

  const updateWork = db.transaction((id, workId, input, metadata, image) => {
    const existing = findWork.get(id, workId);
    if (!existing) return 404;
    if (input.revision !== existing.revision) return 409;
    if (db.prepare("SELECT 1 FROM library_work_memberships WHERE user_id = ? AND id = ? AND logical_work_id IS NOT NULL").get(id, workId)) return 403;

    const previous = JSON.parse(existing.metadata);
    if (input.work?.translators === undefined) metadata.translators = previous.translators ?? [];
    if (input.work?.editors === undefined) metadata.editors = previous.editors ?? [];
    if (metadata.publicationYear === undefined) metadata.publicationYear = previous.publicationYear;
    metadata.pageCount ??= previous.pageCount;
    metadata.pageOne ??= previous.pageOne;
    if (!image && input.replaceCover !== true && !metadata.coverUrl) metadata.coverUrl = previous.coverUrl;
    const coverPdfPage = input.coverPdfPage;
    if (image && coverPdfPage !== undefined) {
      if (!validFile(coverPdfPage) || !Number.isSafeInteger(coverPdfPage.page) || coverPdfPage.page < 1) return 400;
      const { sourceId, path, page } = coverPdfPage;
      const links = workPdfLinks(id, workId, coverPdfPage);
      if (!links.length) return 404;
      metadata.coverPdfPage = { sourceId, path, page };
    } else if (!image && !(metadata.coverUrl && input.replaceCover === true)) {
      metadata.coverPdfPage = previous.coverPdfPage;
    }

    const fileInput = input.file;
    if (fileInput) {
      if (!validFile(fileInput)) return 404;
      const links = workPdfLinks(id, workId, fileInput);
      const requestedId = fileInput.associationId;
      // Null was not an implicit selection in this endpoint.
      if (requestedId === null) return 404;
      const resolved = resolveAssociation(links, requestedId, link => link.id);
      if (resolved.kind !== "resolved") return resolved.kind === "ambiguous" ? 422 : 404;
      const link = resolved.association;
      updateEdition.run(JSON.stringify(editionMetadata(input.edition)), id, link.id);
    }
    if (image) saveCover.run(workId, image.contentType, image.bytes);
    else if (metadata.coverUrl && input.replaceCover === true) deleteCover.run(workId);
    metadata.authors = syncPersonalWorkAuthors(id, workId, metadata.authors, input.work?.authorIds);
    db.prepare(`UPDATE library_work_memberships SET metadata = ?, provenance = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND id = ?`).run(JSON.stringify(metadata),
        existing.provenance === "gemini-pending" ? "gemini-reviewed" : existing.provenance === "discovered" ? "manual" : existing.provenance,
        id, workId);
    return 200;
  });

  router.put("/api/personal-catalogue/works/:id", readPersonalImage, (req, res) => {
    let input = req.body;
    if (req.image) {
      try { input = JSON.parse(req.body.metadata); }
      catch { return jsonError(res, 400, "Work Info is missing from the upload."); }
    }
    const metadata = metadataFromInput(input?.work);
    if (input?.work?.publicationYear !== undefined && metadata.publicationYear === undefined) return jsonError(res, 400, "Enter a valid publication year.");
    if (!metadata.title) return jsonError(res, 400, "Enter a title.");
    if (input.work.pageOne !== undefined && metadata.pageOne === undefined) return jsonError(res, 400, "Page one must be a positive integer.");
    if (input.work.pageCount !== undefined && metadata.pageCount === undefined) {
      return jsonError(res, 400, "Enter a whole number of pages, starting at zero.");
    }
    const status = updateWork.immediate(req.user.id, req.params.id, input, metadata, req.image);
    if (status === 403) return jsonError(res, status, "Edit the canonical Catalogue Work instead.");
    if (status === 400) return jsonError(res, status, "Choose a valid PDF page for the cover.");
    if (status === 404) return jsonError(res, status, "Work or edition not found.");
    if (status === 409) return jsonError(res, status, "This work changed on another device. Reload it before saving.");
    if (status === 422) return jsonError(res, status, "Choose the PDF association to update its edition.");
    res.json({ success: true, catalogueWork: readWork(req.user.id, req.params.id) });
  });

  return router;
}

module.exports = { createPersonalCatalogueRouter };
