const { isPersonalWorkId } = require("../../../shared/readerIdentity.mjs");
const { isReadingRange, hostedReadingRange, containsReadingPage } = require("../../../shared/readingRange.mjs");
const { names } = require("../utils/bibliography");
const express = require("express");
const fs = require("fs");
const path = require("path");
const { createHash, randomUUID } = require("node:crypto");
const os = require("node:os");
const multer = require("multer");
const { registerWorkQuoteRoutes } = require("./workQuotes");
const { registerWorkHighlightRoutes } = require("./workHighlights");
const { registerWorkBookLeafRoutes } = require("./workBookLeaves");
const { registerWorkArtworkRoutes } = require("./workArtwork");
const { validPublisher } = require("../services/publisherDirectory");
const { getReaderWork, quoteForReader } = require("../services/readerWork");
const { isHostedPdfFilename } = require("../services/hostedPdfFiles");
const { jsonError } = require("../utils/errorHelpers");
const { LookupError, lookupContext, lookupWithFreeDictionary } = require("../utils/contextLookup");
const { normalizeIllustrationSubject, lookupDictionaryIllustration } = require("../utils/dictionaryIllustration");
const { fetchWithTimeout } = require("../utils/fetchWithTimeout");
const { getPublicPath } = require("../utils/paths");
const {
  asNonEmptyString,
  asOptionalString,
  asStringArray,
} = require("../utils/validators");

const workCoversDir = getPublicPath("imgs", "covers");
if (!fs.existsSync(workCoversDir)) {
  fs.mkdirSync(workCoversDir, { recursive: true });
}

const workFileStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, os.tmpdir()),
  filename: (_req, _file, cb) => cb(null, `plato-upload-${randomUUID()}`),
});

const workFileUpload = multer({
  storage: workFileStorage,
  limits: { fileSize: 200 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const isPdf =
      file.mimetype === "application/pdf" ||
      path.extname(file.originalname).toLowerCase() === ".pdf";

    cb(null, isPdf);
  },
});

const COVER_EXTENSIONS = [".png", ".jpg", ".webp"];
const fileCoverUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 6 * 1024 * 1024 } });
const fileCoverType = {
  ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp",
};
const validAssociationId = value => typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
const validRevision = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function coverExtension(file) {
  const ext = path.extname(file.originalname || "").toLowerCase();
  if (file.mimetype === "image/jpeg" || ext === ".jpg" || ext === ".jpeg") return ".jpg";
  if (file.mimetype === "image/webp" || ext === ".webp") return ".webp";
  if (file.mimetype === "image/png" || ext === ".png") return ".png";
  return null;
}

function coverExtensionFromContentType(contentType = "") {
  const normalized = contentType.split(";")[0].trim().toLowerCase();
  if (normalized === "image/jpeg") return ".jpg";
  if (normalized === "image/webp") return ".webp";
  if (normalized === "image/png") return ".png";
  return null;
}

function removeSiblingCovers(workId, keepFilename) {
  for (const ext of COVER_EXTENSIONS) {
    const filename = `${workId}${ext}`;
    if (filename === keepFilename) continue;
    const candidate = path.join(workCoversDir, filename);
    if (fs.existsSync(candidate)) fs.unlinkSync(candidate);
  }
}

const workCoverUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    cb(null, Boolean(coverExtension(file)));
  },
});

function createWorksRouter({ authorization, db, workService, inboxService }) {
  const { authenticateToken, allowGuestReader, requireAdmin, isAdministrator } = authorization;
  const { hostedPdfs } = workService;
  const filesDir = hostedPdfs.directory;
  fs.mkdirSync(filesDir, { recursive: true });
  const router = express.Router();
  function sortWorksByTitle(works) {
    return [...works].sort((left, right) =>
      String(left?.title || left?.id || "").localeCompare(String(right?.title || right?.id || ""), undefined, {
        sensitivity: "base",
      }),
    );
  }

  function pickRandomWorks(works, limit) {
    const shuffled = [...works];

    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1));
      [shuffled[index], shuffled[swapIndex]] = [
        shuffled[swapIndex],
        shuffled[index],
      ];
    }

    return shuffled.slice(0, limit);
  }

  function showcaseWorks(works) {
    const time = (value) => Date.parse(/^\d{4}-\d{2}-\d{2} \d/.test(value || "") ? value.replace(" ", "T") + "Z" : value) || 0;
    const available = works.filter((work) => !work.read && Object.keys(work.files || {}).length > 0);
    const reading = available.filter((work) => Number(work.current_page) > 0)
      .sort((a, b) => time(b.progress_saved_at) - time(a.progress_saved_at) || String(a.title).localeCompare(String(b.title)));
    const suggestions = available.filter((work) => !Number(work.current_page) && work.cover_img_url);
    return [...reading, ...pickRandomWorks(suggestions, 8)];
  }

  function workCoverVersion(id) {
    const stored = db.prepare("SELECT revision FROM logical_work_covers WHERE work_id = ?").get(id);
    const files = COVER_EXTENSIONS.flatMap(ext => {
      try {
        const stat = fs.statSync(path.join(workCoversDir, id + ext), { bigint: true });
        return [[ext, String(stat.ino), String(stat.size), String(stat.ctimeNs)]];
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        return [];
      }
    });
    if (!files.length && !stored) return null;
    return createHash("sha256").update(JSON.stringify([stored, files])).digest("hex");
  }

  function replaceWorkCover(req, res, ext, bytes, pdfFile = null, pdfPage = null) {
    const id = req.params.id;
    if (!db.prepare("SELECT 1 FROM works WHERE id = ?").get(id)) return jsonError(res, 404, "Work not found.");
    const raw = req.body?.expectedVersion;
    const expected = req.is("multipart/form-data") && raw === "" ? null : raw;
    if (expected !== undefined && expected !== null && !validRevision(expected)) {
      return jsonError(res, 400, "Provide a valid Work cover version.");
    }
    const filename = id + ext;
    const staged = path.join(workCoversDir, "." + randomUUID());
    try {
      fs.writeFileSync(staged, bytes, { flag: "wx" });
      const version = db.transaction(() => {
        if (expected !== undefined && workCoverVersion(id) !== expected) return null;
        fs.renameSync(staged, path.join(workCoversDir, filename));
        removeSiblingCovers(id, filename);
        db.prepare("DELETE FROM logical_work_covers WHERE work_id = ?").run(id);
        db.prepare("UPDATE works SET cover_pdf_file = ?, cover_pdf_page = ? WHERE id = ?").run(pdfFile, pdfPage, id);
        return workCoverVersion(id);
      }).immediate();
      if (!version) return jsonError(res, 409, "The Work cover changed. Reopen Work Info to review it.");
      return res.json({ success: true, url: `/imgs/covers/${filename}`, version });
    } finally {
      try { fs.unlinkSync(staged); } catch (error) { if (error.code !== "ENOENT") throw error; }
    }
  }

  function adminWorkVersions(id) {
    const coverOrigin = db.prepare("SELECT cover_pdf_file, cover_pdf_page FROM works WHERE id = ?").get(id);
    return {
      ...coverOrigin,
      cover_version: workCoverVersion(id),
      metadata_version: metadataSnapshot(id)?.version,
      file_details: hostedPdfs.fileDetails(id),
      file_versions: Object.fromEntries(hostedPdfs.associationsForWork(id).map(({ filename }) => [filename, hostedPdfs.versionForWork(id, filename)])),
      file_document_versions: hostedPdfs.documentVersionsForWork(id),
    };
  }

  function parseWorkPayload(rawWork) {
    if (!rawWork || typeof rawWork !== "object") {
      return { error: "Invalid work payload." };
    }

    const id = asNonEmptyString(rawWork.id);
    const title = asNonEmptyString(rawWork.title);
    if (!id || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/.test(id)) return { error: "Invalid Work ID." };
    if (!title) return { error: "Work title is required." };

    const pageCountNum = Number(rawWork.page_count ?? 0);
    if (!Number.isFinite(pageCountNum) || pageCountNum < 0) {
      return { error: "page_count must be a non-negative number." };
    }

    const publicationYear = rawWork.publication_year;
    if (publicationYear != null && (!Number.isSafeInteger(publicationYear) || publicationYear === 0 || Math.abs(publicationYear) > 9999)) return { error: "Enter a valid publication year." };
    const pageOne = rawWork.page_one;
    if (pageOne !== undefined && (!Number.isSafeInteger(pageOne) || pageOne < 1)) return { error: "page_one must be a positive integer." };

    const authors =
      rawWork.authors === undefined ? [] : asStringArray(rawWork.authors);
    if (authors === null)
      return { error: "authors must be an array of strings." };

    const tags = rawWork.tags === undefined ? [] : asStringArray(rawWork.tags);
    if (tags === null) return { error: "tags must be an array of strings." };

    if (
      (rawWork.goodreads_id !== undefined &&
        rawWork.goodreads_id !== null &&
        typeof rawWork.goodreads_id !== "string") ||
      (rawWork.dropbox_link !== undefined &&
        rawWork.dropbox_link !== null &&
        typeof rawWork.dropbox_link !== "string") ||
      (rawWork.amazon_asin !== undefined &&
        rawWork.amazon_asin !== null &&
        typeof rawWork.amazon_asin !== "string") ||
      (rawWork.introduction != null && typeof rawWork.introduction !== "string")
    ) {
      return { error: "Optional work fields must be strings when provided." };
    }

    return {
      work: {
        id,
        title,
        goodreads_id: asOptionalString(rawWork.goodreads_id),
        page_count: Math.floor(pageCountNum),
        page_one: pageOne,
        publication_year: publicationYear,
        dropbox_link: null,
        amazon_asin: asOptionalString(rawWork.amazon_asin),
        introduction: rawWork.introduction === undefined ? undefined : asOptionalString(rawWork.introduction),
        authors,
        translators: rawWork.translators === undefined ? undefined : names(rawWork.translators),
        editors: rawWork.editors === undefined ? undefined : names(rawWork.editors),
        tags,
      },
    };
  }

  function readerWork(row, user, options = {}) {
    const work = workService.processWork(workService.getWorkWithRelations(row, user?.id, {
      ...options,
      includeQuotes: Boolean(user) && options.includeQuotes !== false,
      includeLinkedPrivateQuotes: Boolean(user),
    }));
    if (user) return work;

    const {
      id, title, authors, translators, editors, tags, page_count, page_one, publication_year, cover_img_url, artwork_url, introduction,
      files, volumes, file_info, file_associations, author_avatars, author_bios, author_quotes,
    } = work;
    return {
      id, title, authors, translators, editors, tags, page_count, page_one, publication_year, cover_img_url, artwork_url, introduction,
      files, file_associations, ...(volumes ? { volumes } : {}), ...(file_info ? { file_info } : {}), author_avatars, author_bios, author_quotes, quotes: [],
    };
  }

  registerWorkQuoteRoutes({ router, db, workService, authorization });
  registerWorkHighlightRoutes({ router, db, workService, authorization });
  registerWorkBookLeafRoutes({ router, db, authorization });
  registerWorkArtworkRoutes({ router, db, authorization });

  router.get("/api/publishers", authenticateToken, requireAdmin, (_req, res) => {
    const publishers = db.prepare("SELECT name FROM publishers ORDER BY name_key").pluck().all();
    res.json({ publishers });
  });

  router.get("/api/reader/home", authenticateToken, (req, res) => {
    try {
      const userId = req.user.id;
      const recent = db.prepare(
        `SELECT a.work_id AS id, w.dropbox_link
         FROM user_reading_activities a
         JOIN works w ON w.id = a.work_id
         JOIN hosted_work_files f ON f.id = a.association_id AND f.work_id = a.work_id
         WHERE a.user_id = ? AND a.history_hidden = 0 AND a.current_page > 0 AND a.page_count >= a.current_page
         ORDER BY datetime(a.created_at) DESC, a.rowid DESC`,
      ).all(userId).find(workService.isWorkAvailable);
      if (recent) return res.json({ workId: recent.id });

      const shelved = db.prepare(
        `SELECT i.work_id AS id, w.dropbox_link
         FROM user_work_interactions i
         JOIN works w ON w.id = i.work_id
         WHERE i.user_id = ? AND i.shelved = 1
         ORDER BY i.shelved_at DESC, i.rowid DESC`,
      ).all(userId).find(workService.isWorkAvailable);
      if (shelved) return res.json({ workId: shelved.id });

      const visited = db.prepare(
        `SELECT a.work_id AS id, w.dropbox_link
         FROM user_reading_activities a
         JOIN works w ON w.id = a.work_id
         WHERE a.user_id = ? AND a.history_hidden = 0
         ORDER BY datetime(a.created_at) DESC, a.rowid DESC`,
      ).all(userId).find(workService.isWorkAvailable);
      if (visited) return res.json({ workId: visited.id });

      const availableWorks = db.prepare("SELECT id, dropbox_link FROM works")
        .all()
        .filter(workService.isWorkAvailable);
      const random = availableWorks[Math.floor(Math.random() * availableWorks.length)];
      res.json({ workId: random?.id ?? null });
    } catch (error) {
      console.error("Failed to select home work:", error);
      jsonError(res, 500, "Failed to find a book to open.");
    }
  });

  // A user-initiated discovery draw, restricted to readable public works.
  router.get("/api/reader/serendipity", allowGuestReader, (req, res) => {
    try {
      const exclude = typeof req.query.exclude === "string" ? req.query.exclude : "";
      const candidates = db.prepare("SELECT id FROM works ORDER BY RANDOM()").all();
      const chosen = candidates.find(work => work.id !== exclude && workService.isWorkAvailable(work))
        ?? candidates.find(work => work.id === exclude && workService.isWorkAvailable(work));
      res.json({ workId: chosen?.id ?? null });
    } catch {
      jsonError(res, 500, "Couldn’t find a book to discover.");
    }
  });

  router.get("/api/explore", allowGuestReader, (req, res) => {
    try {
      const rows = db.prepare("SELECT * FROM works").all();
      const section = req.query.section;
      const scoped = section === "showcase" || section === "catalogue";
      const workForDisplay = (row) => readerWork(row, req.user, { includeQuotes: !scoped, includeFileProgress: section === "catalogue" });

      if (section === "showcase") {
        return res.json({ showcase: showcaseWorks(rows.filter(workService.isWorkAvailable).map(workForDisplay)) });
      }

      const works = rows.map(workForDisplay);
      const hostedWorks = works.filter(work => Object.keys(work.files ?? {}).length > 0);
      const hasCover = work => Boolean(work.cover_img_url || work.file_associations?.some(file => work.files?.[file.filename] && file.cover_url));
      const worksWithCover = hostedWorks.filter(hasCover);
      const catalogue = {
        with_cover: sortWorksByTitle(worksWithCover),
        without_cover: sortWorksByTitle(hostedWorks.filter(work => !hasCover(work))),
      };

      if (section === "catalogue") return res.json({ catalogue });

      res.json({ showcase: showcaseWorks(works), catalogue });
    } catch (error) {
      res.status(500).json({ error: "Failed to generate explore feed" });
    }
  });

  function searchReaderWorks(query, user, shelf, guestWorkIds, pagination) {
    if (!query && !shelf && !guestWorkIds) return [];
    if (guestWorkIds && !guestWorkIds.length) return [];

    const term = `%${query}%`;
    const filter = shelf
      ? `AND EXISTS (SELECT 1 FROM user_work_interactions i
          WHERE i.work_id = works.id AND i.user_id = ? AND i.${shelf} = 1)`
      : guestWorkIds ? `AND works.id IN (${guestWorkIds.map(() => "?").join(",")})` : "";
    const restriction = shelf ? [user.id] : guestWorkIds ?? [];
    return db.prepare(`
      SELECT DISTINCT works.* FROM works
      LEFT JOIN work_tags ON works.id = work_tags.work_id
      LEFT JOIN tags ON work_tags.tag_id = tags.id
      LEFT JOIN work_authors ON works.id = work_authors.work_id
      LEFT JOIN authors ON work_authors.author_id = authors.id
      WHERE (works.id LIKE ? COLLATE NOCASE
         OR works.title LIKE ? COLLATE NOCASE
         OR tags.name LIKE ? COLLATE NOCASE
         OR REPLACE(REPLACE(tags.name, 'genre:', ''), '-', ' ') LIKE ? COLLATE NOCASE
         OR authors.name LIKE ? COLLATE NOCASE
         OR EXISTS (SELECT 1 FROM json_each(works.translators) WHERE value LIKE ? COLLATE NOCASE)
         OR EXISTS (SELECT 1 FROM json_each(works.editors) WHERE value LIKE ? COLLATE NOCASE)
         OR EXISTS (SELECT 1 FROM hosted_work_files f WHERE f.work_id = works.id AND (json_extract(f.bibliography, '$.title') LIKE ? COLLATE NOCASE OR EXISTS (SELECT 1 FROM json_each(f.bibliography, '$.authors') WHERE value LIKE ? COLLATE NOCASE) OR EXISTS (SELECT 1 FROM json_each(f.bibliography, '$.translators') WHERE value LIKE ? COLLATE NOCASE) OR EXISTS (SELECT 1 FROM json_each(f.bibliography, '$.editors') WHERE value LIKE ? COLLATE NOCASE))))
      ${filter}
      ORDER BY works.id ASC
      ${pagination ? "LIMIT ? OFFSET ?" : shelf || guestWorkIds ? "" : "LIMIT 100"}
    `).all(...Array(11).fill(term), ...restriction, ...(pagination ? [pagination.limit, pagination.offset] : []))
      .map((row) => readerWork(row, user, { includeQuotes: !pagination && !shelf && !guestWorkIds, includeFileProgress: Boolean(user) }));
  }

  // Domains are paged independently so a long transcript search cannot block
  // catalogue results. Never return another account's quote or transcript.
  router.get("/api/search/all", allowGuestReader, (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const kind = req.query.kind;
    const offset = Number(req.query.offset ?? 0);
    const limit = 24;
    if (!q || q.length > 500 || !["works", "authors", "quotes", "conversations"].includes(kind) || !Number.isSafeInteger(offset) || offset < 0) {
      return jsonError(res, 400, "Invalid search.");
    }
    const userId = req.user?.id;
    try {
      let rows;
      if (kind === "works") {
        const shelf = req.query.shelf;
        if (shelf !== undefined && (!userId || !["read", "liked", "shelved"].includes(shelf))) return jsonError(res, 400, "Invalid shelf.");
        rows = searchReaderWorks(q, req.user, shelf, undefined, { limit: limit + 1, offset });
      } else if (kind === "authors") {
        rows = db.prepare(`SELECT a.* FROM authors a
          WHERE (instr(lower(a.name), lower(?)) > 0 OR instr(lower(coalesce(a.bio, '')), lower(?)) > 0)
          AND (EXISTS (SELECT 1 FROM work_authors wa WHERE wa.author_id = a.id)
            OR EXISTS (SELECT 1 FROM personal_catalogue_work_authors pa WHERE pa.author_id = a.id AND pa.user_id = ?))
          ORDER BY CASE WHEN a.name = ? COLLATE NOCASE THEN 0 WHEN instr(lower(a.name), lower(?)) > 0 THEN 1 ELSE 2 END, a.name COLLATE NOCASE, a.id LIMIT ? OFFSET ?`)
          .all(q, q, userId ?? null, q, q, limit + 1, offset).map(row => {
            const { id, name, bio, avatar_img_url } = workService.processAuthor(row);
            return { id, name, bio, avatar_img_url };
          });
      } else if (!userId) {
        rows = [];
      } else {
        const readerId = typeof req.query.workId === "string" ? req.query.workId : "";
        const scope = readerId && readerId.length <= 240 ? getReaderWork(db, readerId, userId) : undefined;
        if (!scope) return res.json({ results: [], nextOffset: null });
        // Match the logical Work, including older private membership quotes.
        // An unlinked private Work is restricted to its owned membership.
        const canonicalId = isPersonalWorkId(scope.logicalId) ? null : scope.logicalId;
        const membershipId = scope.personal ? scope.storageId : null;
        const scopeClause = `AND (q.work_id = ? OR (q.work_id IS NULL AND (m.logical_work_id = ? OR (m.logical_work_id IS NULL AND q.personal_work_id = ?))))`;
        if (kind === "quotes") {
          rows = db.prepare(`SELECT q.id, q.quote, q.work_id, q.personal_work_id, q.private_source_membership_id, q.page_number,
            w.title AS work_title, CASE WHEN json_valid(m.metadata) THEN json_extract(m.metadata, '$.title') END AS personal_title
            FROM work_quotes q LEFT JOIN works w ON w.id = q.work_id
            LEFT JOIN library_work_memberships m ON m.id = coalesce(q.private_source_membership_id, q.personal_work_id) AND m.user_id = q.user_id
            WHERE q.user_id = ? AND q.quote_hidden = 0 AND instr(lower(q.quote), lower(?)) > 0 ${scopeClause}
            ORDER BY q.id DESC LIMIT ? OFFSET ?`).all(userId, q, canonicalId, canonicalId, membershipId, limit + 1, offset).map(row => {
              const { work_title, personal_title, ...quote } = row;
              return { ...quoteForReader(quote), title: work_title ?? personal_title ?? "Quote" };
            });
        } else {
          rows = db.prepare(`SELECT c.id, c.quote_id, c.role, c.content, q.work_id, q.personal_work_id, q.private_source_membership_id,
            w.title AS work_title, CASE WHEN json_valid(m.metadata) THEN json_extract(m.metadata, '$.title') END AS personal_title
            FROM conversations c JOIN work_conversations q ON q.id = c.quote_id
            LEFT JOIN works w ON w.id = q.work_id
            LEFT JOIN library_work_memberships m ON m.id = coalesce(q.private_source_membership_id, q.personal_work_id) AND m.user_id = q.user_id
            WHERE q.user_id = ? AND c.role IN ('user', 'assistant') AND instr(lower(c.content), lower(?)) > 0 ${scopeClause}
            ORDER BY c.id DESC LIMIT ? OFFSET ?`).all(userId, q, canonicalId, canonicalId, membershipId, limit + 1, offset).map(row => {
              const { work_title, personal_title, ...entry } = row;
              return { ...quoteForReader(entry), title: work_title ?? personal_title ?? "Conversation" };
            });
        }
      }
      res.json({ results: rows.slice(0, limit), nextOffset: rows.length > limit ? offset + limit : null });
    } catch (error) {
      console.error("Multi-domain search failed:", error);
      return jsonError(res, 500, "Search failed.");
    }
  });

  router.get("/api/search", allowGuestReader, (req, res) => {
    try {
      const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
      const shelf = req.query.shelf;
      if (shelf !== undefined && !["read", "liked", "shelved"].includes(shelf)) {
        return jsonError(res, 400, "Unknown shelf filter.");
      }
      if (shelf && !req.user) return jsonError(res, 401, "Sign in to search account shelves.");
      // Paged Work search is independent of the multi-domain API. Existing
      // unpaged consumers retain their original response and projection.
      if (req.query.offset !== undefined) {
        const offset = Number(req.query.offset);
        if (typeof req.query.offset !== "string" || !query || query.length > 500 || !Number.isSafeInteger(offset) || offset < 0) {
          return jsonError(res, 400, "Invalid search.");
        }
        const limit = 24;
        const rows = searchReaderWorks(query, req.user, shelf, undefined, { limit: limit + 1, offset });
        return res.json({ results: rows.slice(0, limit), nextOffset: rows.length > limit ? offset + limit : null });
      }
      res.json({ results: searchReaderWorks(query, req.user, shelf) });
    } catch (error) {
      res.status(500).json({ error: "Search failed" });
    }
  });

  router.post("/api/search", allowGuestReader, (req, res) => {
    const { q, workIds } = req.body ?? {};
    if (!Array.isArray(workIds) || workIds.length > 250 ||
        workIds.some((id) => typeof id !== "string" || !id || id.length > 240)) {
      return jsonError(res, 400, "Invalid saved works.");
    }
    try {
      const query = typeof q === "string" ? q.trim() : "";
      res.json({ results: searchReaderWorks(query, req.user, undefined, workIds) });
    } catch (error) {
      res.status(500).json({ error: "Search failed" });
    }
  });

  router.get("/api/collection/:keyword", authenticateToken, (req, res) => {
    try {
      const keyword = req.params.keyword;
      const authorRow = db
        .prepare("SELECT * FROM authors WHERE name = ?")
        .get(keyword);

      let matchedRows = [];
      let profile = null;

      if (authorRow) {
        profile = workService.processAuthor(
          workService.getAuthorWithRelations(authorRow, req.user?.id),
        );
        matchedRows = db
          .prepare(
            `
        SELECT works.*
        FROM works
        JOIN work_authors ON works.id = work_authors.work_id
        WHERE work_authors.author_id = ?
      `,
          )
          .all(authorRow.id);
      } else {
        matchedRows = db
          .prepare(
            `
        SELECT works.* FROM works JOIN work_tags ON works.id = work_tags.work_id JOIN tags ON work_tags.tag_id = tags.id WHERE tags.name = ?
      `,
          )
          .all(keyword);
      }

      res.json({
        works: matchedRows
          .map((row) => workService.getWorkWithRelations(row, req.user?.id))
          .map(workService.processWork),
        profile,
      });
    } catch (error) {
      res.status(500).json({ error: "Failed to load collection" });
    }
  });

  router.get("/api/admin/catalogue", authenticateToken, requireAdmin, (_req, res) => {
    try {
      res.json(sortWorksByTitle(db.prepare("SELECT * FROM works").all().map((row) => ({ ...readerWork(row, null, { includeQuotes: false }), ...adminWorkVersions(row.id) }))));
    } catch { jsonError(res, 500, "Couldn’t load Catalogue."); }
  });

  router.get("/api/logical-work-covers/:id/:revision", (req, res) => {
    const image = db.prepare("SELECT content_type, bytes FROM logical_work_covers WHERE work_id = ? AND revision = ? AND bytes IS NOT NULL").get(req.params.id, req.params.revision);
    if (!image) return jsonError(res, 404, "Cover not found.");
    res.set({ "Cache-Control": "public, max-age=86400", "Content-Type": image.content_type, "X-Content-Type-Options": "nosniff" }).send(image.bytes);
  });

  router.get("/api/works", authenticateToken, (req, res) => {
    try {
      res.json(
        db
          .prepare("SELECT * FROM works")
          .all()
          .map((row) => workService.getWorkWithRelations(row, req.user?.id))
          .map(workService.processWork),
      );
    } catch (error) {
      res.status(500).json({ error: "Failed to load works" });
    }
  });

  router.get("/api/works/:id", allowGuestReader, (req, res) => {
    try {
      const workRow = db
        .prepare("SELECT * FROM works WHERE id = ?")
        .get(req.params.id);
      if (!workRow) return res.status(404).json({ error: "Work not found" });

      res.json({ ...readerWork(workRow, req.user, { includeAuthorDetails: true, includeFileProgress: true, includeFileBookmarks: true }), ...(isAdministrator(req.user) ? adminWorkVersions(workRow.id) : { file_document_versions: hostedPdfs.documentVersionsForWork(workRow.id) }) });
    } catch (error) {
      res.status(500).json({ error: "Failed to load work" });
    }
  });

  function metadataSnapshot(id) {
    const row = db.prepare(
      "SELECT id, title, page_count, page_one, publication_year, goodreads_id, dropbox_link, amazon_asin, introduction, translators, editors FROM works WHERE id = ?",
    ).get(id);
    if (!row) return null;
    const { authors, translators, editors, tags } = workService.getWorkWithRelations(row, null, { includeQuotes: false });
    const metadata = { ...row, page_count: row.page_count ?? 0, authors, translators, editors, tags };
    const version = createHash("sha256").update(JSON.stringify(metadata)).digest("hex");
    return { metadata, version };
  }

  router.get("/api/works/:id/metadata", authenticateToken, requireAdmin, (req, res) => {
    const snapshot = metadataSnapshot(req.params.id);
    return snapshot ? res.json(snapshot) : jsonError(res, 404, "Work not found.");
  });

  router.put("/api/works/:id/metadata", authenticateToken, requireAdmin, (req, res) => {
    const { id } = req.params;
    const expectedVersion = req.body?.expectedVersion;
    if (expectedVersion !== null && (typeof expectedVersion !== "string" || !/^[a-f0-9]{64}$/.test(expectedVersion))) {
      return jsonError(res, 400, "Provide the version you reviewed, or null to create a work.");
    }
    if (req.body?.id !== id) return jsonError(res, 400, "Work ID must match the destination.");
    const parsed = parseWorkPayload(req.body);
    if (parsed.error) return jsonError(res, 400, parsed.error);
    const { work } = parsed;
    let saved;
    try {
      saved = db.transaction(() => {
        const current = metadataSnapshot(id);
        if ((current?.version ?? null) !== expectedVersion) return null;
        const wasAvailable = workService.isWorkAvailable(current?.metadata);
        db.prepare(`
          INSERT INTO works (id, title, page_count, goodreads_id, dropbox_link, amazon_asin, introduction)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            title = excluded.title, page_count = CASE WHEN ? THEN excluded.page_count ELSE works.page_count END, goodreads_id = excluded.goodreads_id,
            amazon_asin = excluded.amazon_asin,
            introduction = excluded.introduction
        `).run(id, work.title, work.page_count, work.goodreads_id, work.dropbox_link,
          work.amazon_asin, work.introduction ?? null, Number(req.body.page_count !== undefined));
        if (work.publication_year !== undefined) db.prepare("UPDATE works SET publication_year = ? WHERE id = ?").run(work.publication_year, id);
        if (work.page_one !== undefined) db.prepare("UPDATE works SET page_one = ? WHERE id = ?").run(work.page_one, id);
        for (const role of ["translators", "editors"]) if (work[role] !== undefined) db.prepare(`UPDATE works SET ${role} = ? WHERE id = ?`).run(JSON.stringify(work[role]), id);
        workService.syncAuthors(id, work.authors);
        workService.syncTags(id, work.tags, "work_tags", "work_id");
        return { snapshot: metadataSnapshot(id), created: !current, wasAvailable };
      }).immediate();
    } catch (error) {
      console.error("Failed to save work metadata:", error);
      return jsonError(res, 500, "Failed to save work metadata.");
    }
    if (!saved) return jsonError(res, 409, "Work metadata changed. Review the latest version and try again.");
    try {
      if (saved.created) workService.refreshWorkFileCache();
      inboxService.notifyWorkAvailabilityIfNeeded(id, saved.wasAvailable);
    } catch (error) {
      console.error("Failed to refresh work availability after saving metadata:", error);
    }
    return res.status(saved.created ? 201 : 200).json(saved.snapshot);
  });

  router.post("/api/works", authenticateToken, requireAdmin, (req, res) => {
    try {
      const parsed = parseWorkPayload(req.body);
      if (parsed.error) return jsonError(res, 400, parsed.error);
      const work = parsed.work;

      db.transaction(() => {
        db.prepare(
          `
        INSERT INTO works (id, title, goodreads_id, page_count, dropbox_link, amazon_asin, introduction)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `,
        ).run(
          work.id,
          work.title,
          work.goodreads_id || null,
          work.page_count,
          work.dropbox_link || null,
          work.amazon_asin || null,
          work.introduction ?? null,
        );

        if (work.publication_year !== undefined) db.prepare("UPDATE works SET publication_year = ? WHERE id = ?").run(work.publication_year, work.id);
        if (work.page_one !== undefined) db.prepare("UPDATE works SET page_one = ? WHERE id = ?").run(work.page_one, work.id);
        for (const role of ["translators", "editors"]) if (work[role] !== undefined) db.prepare(`UPDATE works SET ${role} = ? WHERE id = ?`).run(JSON.stringify(work[role]), work.id);
        workService.syncAuthors(work.id, work.authors);
        workService.syncTags(work.id, work.tags, "work_tags", "work_id");
      })();
      workService.refreshWorkFileCache();
      res.json({ success: true });
    } catch (error) {
      jsonError(res, 500, "Failed to add work");
    }
  });

  router.post(
    "/api/works/rescan",
    authenticateToken,
    requireAdmin,
    (_req, res) => {
      try {
        const stats = workService.refreshWorkFileCache();
        res.json({ success: true, ...stats });
      } catch (error) {
        console.error("Failed to rescan work files:", error);
        jsonError(res, 500, "Failed to rescan work files.");
      }
    },
  );

  router.put("/api/works/:id", authenticateToken, requireAdmin, (req, res) => {
    try {
      const id = req.params.id;
      const parsed = parseWorkPayload(req.body);
      if (parsed.error) return jsonError(res, 400, parsed.error);
      const work = parsed.work;
      const existingWork = db
        .prepare("SELECT * FROM works WHERE id = ?")
        .get(id);
      if (!existingWork) {
        return jsonError(res, 404, "Work not found");
      }
      const wasAvailable = workService.isWorkAvailable(existingWork);
      if (req.body.page_count === undefined) work.page_count = existingWork.page_count ?? 0;

      const executeWorkUpdate = () => {
        if (work.id !== id) {
          db.prepare(
            `UPDATE works SET id = ?, title = ?, goodreads_id = ?, page_count = ?, amazon_asin = ? WHERE id = ?`,
          ).run(
            work.id,
            work.title || null,
            work.goodreads_id || null,
            work.page_count,
            work.amazon_asin || null,
            id,
          );

          db.prepare(
            "UPDATE work_authors SET work_id = ? WHERE work_id = ?",
          ).run(work.id, id);
          db.prepare("UPDATE work_tags SET work_id = ? WHERE work_id = ?").run(
            work.id,
            id,
          );
          db.prepare(
            "UPDATE work_quotes SET work_id = ? WHERE work_id = ?",
          ).run(work.id, id);
          db.prepare("UPDATE work_conversations SET work_id = ? WHERE work_id = ?").run(work.id, id);
          db.prepare(
            "UPDATE user_reading_activities SET work_id = ? WHERE work_id = ?",
          ).run(work.id, id);
          db.prepare(
            "UPDATE user_work_interactions SET work_id = ? WHERE work_id = ?",
          ).run(work.id, id);
          db.prepare("UPDATE library_work_memberships SET logical_work_id = ? WHERE logical_work_id = ?").run(work.id, id);
          db.prepare("UPDATE hosted_work_files SET work_id = ? WHERE work_id = ?").run(work.id, id);
          db.prepare("UPDATE hosted_work_volumes SET work_id = ? WHERE work_id = ?").run(work.id, id);
          db.prepare("UPDATE hosted_volume_work_files SET work_id = ? WHERE work_id = ?").run(work.id, id);
        } else {
          db.prepare(
            `UPDATE works SET title = ?, goodreads_id = ?, page_count = ?, amazon_asin = ? WHERE id = ?`,
          ).run(
            work.title || null,
            work.goodreads_id || null,
            work.page_count,
            work.amazon_asin || null,
            id,
          );
        }

        if (work.introduction !== undefined) {
          db.prepare("UPDATE works SET introduction = ? WHERE id = ?").run(work.introduction, work.id);
        }
        if (work.publication_year !== undefined) db.prepare("UPDATE works SET publication_year = ? WHERE id = ?").run(work.publication_year, work.id);
        if (work.page_one !== undefined) db.prepare("UPDATE works SET page_one = ? WHERE id = ?").run(work.page_one, work.id);
        for (const role of ["translators", "editors"]) if (work[role] !== undefined) db.prepare(`UPDATE works SET ${role} = ? WHERE id = ?`).run(JSON.stringify(work[role]), work.id);
        workService.syncAuthors(work.id, work.authors);
        workService.syncTags(work.id, work.tags, "work_tags", "work_id");
      };

      if (work.id !== id) {
        db.prepare("PRAGMA foreign_keys=OFF;").run();
        try {
          db.transaction(executeWorkUpdate)();
        } finally {
          db.prepare("PRAGMA foreign_keys=ON;").run();
        }
      } else {
        db.transaction(executeWorkUpdate)();
      }

      workService.refreshWorkFileCache();
      inboxService.notifyWorkAvailabilityIfNeeded(work.id, wasAvailable);
      res.json({ success: true });
    } catch (error) {
      console.error(error);
      jsonError(res, 500, "Failed to update work");
    }
  });

  router.post("/api/works/:id/dropbox-link", authenticateToken, requireAdmin, (_req, res) =>
    jsonError(res, 410, "Catalogue Dropbox links are retired. Upload a PDF or use a personal Dropbox folder."));

  router.put(
    "/api/works/:id/goodreads-id",
    authenticateToken,
    requireAdmin,
    (req, res) => {
      try {
        const workId = req.params.id;
        const goodreadsId = asNonEmptyString(req.body?.goodreads_id);
        if (!goodreadsId) {
          return jsonError(res, 400, "goodreads_id is required.");
        }

        const workRow = db
          .prepare("SELECT id FROM works WHERE id = ?")
          .get(workId);
        if (!workRow) {
          return jsonError(res, 404, "Work not found.");
        }

        db.prepare("UPDATE works SET goodreads_id = ? WHERE id = ?").run(
          goodreadsId,
          workId,
        );

        res.json({ success: true, goodreads_id: goodreadsId });
      } catch (error) {
        console.error("Failed to save Goodreads ID:", error);
        jsonError(res, 500, "Failed to save Goodreads ID.");
      }
    },
  );

  router.post(
    "/api/works/:id/cover",
    authenticateToken,
    requireAdmin,
    async (req, res, next) => {
      if (req.is("application/json") && typeof req.body?.url === "string") {
        try {
          const workId = req.params.id;
          const workRow = db
            .prepare("SELECT id FROM works WHERE id = ?")
            .get(workId);
          if (!workRow) {
            return jsonError(res, 404, "Work not found.");
          }

          let parsedUrl;
          try {
            parsedUrl = new URL(req.body.url);
          } catch {
            return jsonError(res, 400, "Enter a valid Open Library cover URL.");
          }
          if (parsedUrl.protocol !== "https:" || parsedUrl.hostname !== "covers.openlibrary.org") {
            return jsonError(res, 400, "Only Open Library cover URLs are supported.");
          }

          const upstream = await fetchWithTimeout(parsedUrl.toString(), {}, 15_000);
          if (!upstream.ok) {
            return jsonError(res, 502, "Couldn’t fetch cover image.");
          }
          const ext = coverExtensionFromContentType(upstream.headers.get("content-type") || "");
          if (!ext) {
            return jsonError(res, 415, "Cover image must be PNG, JPEG, or WebP.");
          }
          const bytes = Buffer.from(await upstream.arrayBuffer());
          if (!bytes.length || bytes.length > 6 * 1024 * 1024) {
            return jsonError(res, 413, "Choose a cover smaller than 6 MB.");
          }

          return replaceWorkCover(req, res, ext, bytes);
        } catch (error) {
          console.error("Failed to download work cover:", error);
          return jsonError(res, 502, "Couldn’t save cover image.");
        }
      }
      return workCoverUpload.single("file")(req, res, next);
    },
    (req, res) => {
      try {
        const workId = req.params.id;

        const workRow = db
          .prepare("SELECT id FROM works WHERE id = ?")
          .get(workId);
        if (!workRow) {
          return jsonError(res, 404, "Work not found.");
        }

        if (!req.file) {
          return jsonError(res, 400, "A PNG, JPEG, or WebP cover image is required.");
        }

        const pdfFile = req.body?.pdfFile;
        const pdfPage = Number(req.body?.pdfPage);
        const validOrigin = isHostedPdfFilename(pdfFile) && Number.isSafeInteger(pdfPage) && pdfPage > 0 &&
          hostedPdfs.sourcesForPage(workId, null, pdfFile).length > 0;
        return replaceWorkCover(req, res, coverExtension(req.file), req.file.buffer,
          validOrigin ? pdfFile : null, validOrigin ? pdfPage : null);
      } catch (error) {
        console.error("Failed to upload work cover:", error);
        jsonError(res, 500, "Failed to upload cover.");
      }
    },
  );

  router.get("/api/work-file-covers/:associationId/:revision", (req, res) => {
    const { associationId, revision } = req.params;
    const cover = validAssociationId(associationId) && validRevision(revision) && hostedPdfs.getFileCover(associationId, revision);
    if (!cover) return res.sendStatus(404);
    res.set("Cache-Control", "public, max-age=86400").set("X-Content-Type-Options", "nosniff").type(cover.content_type).send(cover.image);
  });

  function updateFileCover(req, res, cover) {
    const { id, associationId } = req.params;
    const expected = req.body?.expectedRevision === "" ? null : req.body?.expectedRevision;
    if (!validAssociationId(associationId) || (expected !== null && !validRevision(expected))) {
      return jsonError(res, 400, "Provide the file cover version you reviewed.");
    }
    const result = hostedPdfs.changeFileCover(id, associationId, expected, cover);
    if (result.status === 404) return jsonError(res, 404, "File not found for this Work.");
    if (result.status === 409) return jsonError(res, 409, "The file cover changed. Reopen Work Info to review it.");
    if (result.status === 400) return jsonError(res, 400, "Choose a valid physical PDF page.");
    return res.json({ ...result, associationVersion: hostedPdfs.associationWitness(id, associationId) });
  }

  const fileCoverPath = "/api/works/:id/file-details/:associationId/cover";
  router.put(fileCoverPath, authenticateToken, requireAdmin, fileCoverUpload.single("file"), (req, res) => {
    const contentType = req.file && fileCoverType[coverExtension(req.file)];
    const image = req.file?.buffer;
    const page = req.body?.pdfPage === undefined ? null : Number(req.body.pdfPage);
    if (!contentType || !image?.length || (page !== null && (!Number.isSafeInteger(page) || page < 1))) {
      return jsonError(res, 400, "Choose a PNG, JPEG, or WebP image and a valid PDF page.");
    }
    return updateFileCover(req, res, { page, contentType, image });
  });
  router.delete(fileCoverPath, authenticateToken, requireAdmin, (req, res) => updateFileCover(req, res, null));

  router.put("/api/works/:id/file-details", authenticateToken, requireAdmin, (req, res) => {
    const { expectedVersion, files } = req.body ?? {};
    const positiveInteger = value => Number.isSafeInteger(value) && value > 0;
    const validText = value => typeof value === "string" && value.trim().length > 0 && value.trim().length <= 240;
    if (expectedVersion !== null && !validRevision(expectedVersion)) {
      return jsonError(res, 400, "Provide the file details version you reviewed.");
    }
    if (!Array.isArray(files) || files.some(file => !file || !validAssociationId(file.id) ||
        (file.volume_index !== null && !positiveInteger(file.volume_index)) || (file.part_index != null && !positiveInteger(file.part_index)) || (file.edition !== null && !validText(file.edition)) ||
        (file.page_one_marked !== undefined && ![0, 1].includes(file.page_one_marked)) || (file.page_one_marked === 0 && file.page_start !== 1) ||
        !isReadingRange(hostedReadingRange(file))) ||
        new Set(files.map(file => file.id)).size !== files.length) {
      return jsonError(res, 400, "Check the volume and part numbers, edition, and PDF page range for each file.");
    }
    if (files.some(file => !validPublisher(file.publisher))) return jsonError(res, 400, "Enter a valid publisher name up to 160 characters.");
    const { id } = req.params;
    try {
      const status = hostedPdfs.saveFileDetails(id, expectedVersion, files.map(file => ({ ...file, edition: file.edition?.trim() ?? null })));
      if (status === 404) return jsonError(res, status, "Work not found.");
      if (status === 409) return jsonError(res, status, "File or volume details changed. Reopen Work Info to review them.");
      const details = hostedPdfs.fileDetails(id);
      const updated = new Set(files.map(file => file.id));
      const fileVersions = Object.fromEntries(details.files.filter(file => updated.has(file.id))
        .map(file => [file.filename, hostedPdfs.versionForWork(id, file.filename)]));
      res.json({ ...details, fileVersions, fileDocumentVersions: hostedPdfs.documentVersionsForWork(id) });
    } catch (error) {
      console.error("Failed to save work file details:", error);
      jsonError(res, 500, "Failed to save file details.");
    }
  });

  // Receipt lookup is account-scoped, independent of the current association.
  // A missing row does not assert that an in-flight upload cannot still commit.
  function uploadReceiptResponse(req, res) {
    const { requestId } = req.params;
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId)) return jsonError(res, 400, "Invalid upload request ID.");
    let committed = Boolean(db.prepare("SELECT 1 FROM hosted_upload_receipts WHERE user_id = ? AND request_id = ?").get(req.user.id, requestId));
    if (!committed && req.method === "POST") {
      const recovered = hostedPdfs.recoverPublishedUpload(req.user.id, requestId, workService.isWorkAvailable);
      if (recovered) {
        committed = true;
        try { inboxService.notifyWorkAvailabilityIfNeeded(recovered.workId, recovered.wasAvailable); }
        catch (error) { console.error("Failed to notify readers about the recovered PDF:", error); }
      }
    }
    res.set("Cache-Control", "no-store");
    res.json({ requestId, committed });
  }
  router.get("/api/hosted-upload-receipts/:requestId", authenticateToken, requireAdmin, uploadReceiptResponse);
  router.post("/api/hosted-upload-receipts/:requestId", authenticateToken, requireAdmin, uploadReceiptResponse);

  router.post("/api/works/:id/files", authenticateToken, requireAdmin,
    (req, res, next) => {
      if (!db.prepare("SELECT id FROM works WHERE id = ?").get(req.params.id)) return jsonError(res, 404, "Work not found.");
      next();
    }, workFileUpload.single("file"), async (req, res) => {
      try {
        const id = req.params.id;
        if (!req.file) return jsonError(res, 400, "Choose a PDF with a valid filename.");
        if (!db.prepare("SELECT id FROM works WHERE id = ?").get(id)) return jsonError(res, 404, "Work not found.");
        const header = Buffer.alloc(5);
        const fd = fs.openSync(req.file.path, "r");
        try { fs.readSync(fd, header, 0, 5, 0); } finally { fs.closeSync(fd); }
        if (header.toString() !== "%PDF-") return jsonError(res, 400, "Choose a valid PDF file.");
        const original = req.body?.filename ?? req.file.originalname;
        if (!isHostedPdfFilename(original)) return jsonError(res, 400, "Choose a PDF with a valid filename.");
        const originalStem = original.slice(0, -4);
        const hasWorkPrefix = originalStem === id || originalStem.startsWith(id + "_") || originalStem.startsWith(id + "-");
        const filename = req.body?.exactFilename === "true" || hasWorkPrefix ? original : `${id}_${original}`;
        if (!isHostedPdfFilename(filename) || Buffer.byteLength(filename) > 240) return jsonError(res, 400, "The PDF filename is invalid or too long.");
        const requestId = req.body?.requestId;
        if (requestId !== undefined && (typeof requestId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId))) return jsonError(res, 400, "Invalid upload request ID.");
        const staged = path.join(filesDir, `.upload-${randomUUID()}`);
        let wasAvailable;
        let associationId;
        let replayed = false;
        try {
          await fs.promises.copyFile(req.file.path, staged, fs.constants.COPYFILE_EXCL);
          const hash = createHash("sha256").update(JSON.stringify([id, filename]));
          for await (const chunk of fs.createReadStream(staged)) hash.update(chunk);
          const requestHash = hash.digest("hex");
          // Legacy clients can finish a partial publication by resending the
          // same bytes. Completed duplicates still produce their usual conflict.
          const receipt = { userId: req.user.id, requestId: requestId ?? `legacy:${requestHash}`, requestHash };
          wasAvailable = workService.isWorkAvailable(id);
          const result = hostedPdfs.publishUpload(id, filename, staged, receipt);
          const { status } = result;
          if (status === 404) return jsonError(res, status, "The Work changed while the file was uploading.");
          if (status === 503) return jsonError(res, status, "The same upload is still publishing. Retry the original request.");
          if (result.intentConflict) return jsonError(res, 409, "This upload request ID belongs to a different file.");
          if (!requestId && result.replayed) return res.status(409).json({ receiptConflict: false, error: "A file with this name already exists." });
          if (status === 409) return res.status(409).json({ receiptConflict: Boolean(result.receiptConflict), error: result.receiptConflict ? "The upload already committed but its request or file changed. Reopen Work Info." : "A file with this name already exists." });
          associationId = result.associationId;
          replayed = result.replayed === true;
        } finally { try { fs.unlinkSync(staged); } catch {} }
        try { if (!replayed) inboxService.notifyWorkAvailabilityIfNeeded(id, wasAvailable); }
        catch (error) { console.error("Failed to notify readers about the uploaded PDF:", error); }
        res.json({ success: true, filename, associationId, associationVersion: hostedPdfs.associationWitness(id, associationId), version: hostedPdfs.versionForWork(id, filename), documentVersion: hostedPdfs.documentVersionsForWork(id)[filename], url: `/files/${encodeURIComponent(filename)}`, documentUrl: workService.getWorkFiles(id)[filename] });
      } catch (error) { console.error("Failed to upload PDF:", error); jsonError(res, 500, "Failed to upload file."); }
      finally { if (req.file) try { fs.unlinkSync(req.file.path); } catch {} }
    });

  const associationPath = "/api/works/:id/file-details/:associationId";
  function mutateAssociation(req, res, rename) {
    const { id, associationId } = req.params;
    const { expectedWitness, expectedVersion, expectedDetailsVersion, filename } = req.body ?? {};
    if (!validAssociationId(associationId) || !validRevision(expectedWitness) ||
        (expectedVersion !== null && !validRevision(expectedVersion)) ||
        (expectedDetailsVersion !== undefined && expectedDetailsVersion !== null && !validRevision(expectedDetailsVersion)) ||
        (rename && (!isHostedPdfFilename(filename) || Buffer.byteLength(filename) > 240))) {
      return jsonError(res, 400, "Review the file identity and filename.");
    }
    try {
      const status = rename ? hostedPdfs.renameFile(id, associationId, filename, expectedWitness, expectedVersion, expectedDetailsVersion)
        : hostedPdfs.detachAssociation(id, associationId, expectedWitness, expectedVersion, expectedDetailsVersion);
      if (status === 404) return jsonError(res, status, "File association not found.");
      if (status === 409) return jsonError(res, status, "File changed, is unavailable for rename, or the new name is in use. Reopen Work Info.");
      const details = hostedPdfs.fileDetails(id);
      res.json({ success: true, ...details, fileVersions: Object.fromEntries(details.files.map(file =>
        [file.filename, hostedPdfs.versionForWork(id, file.filename)])), fileDocumentVersions: hostedPdfs.documentVersionsForWork(id), fileUrls: workService.getWorkFiles(id) });
    } catch (error) {
      console.error("Failed to modify hosted PDF association:", error);
      jsonError(res, 500, "Could not modify the PDF association.");
    }
  }
  router.patch(associationPath, authenticateToken, requireAdmin, (req, res) => mutateAssociation(req, res, true));
  router.delete(associationPath, authenticateToken, requireAdmin, (req, res) => mutateAssociation(req, res, false));

  router.delete("/api/works/:id/files/:filename", authenticateToken, requireAdmin, (req, res) => {
    const { id, filename } = req.params;
    if (!isHostedPdfFilename(filename)) return jsonError(res, 400, "Invalid PDF filename.");
    try {
      const previousDetailsVersion = hostedPdfs.fileDetails(id).version;
      const status = hostedPdfs.detach(id, filename, req.body?.expectedVersion);
      if (status === 404) return jsonError(res, status, "File not found for this Work.");
      if (status === 409) return jsonError(res, status, "This PDF link changed. Reopen Work Info before removing it.");
      res.json({ success: true, previousDetailsVersion, detailsVersion: hostedPdfs.fileDetails(id).version });
    } catch (error) { console.error("Failed to detach PDF:", error); jsonError(res, 500, "Failed to remove PDF link."); }
  });

  router.post(
    "/api/works/bulk-import",
    authenticateToken,
    requireAdmin,
    (req, res) => {
      try {
        const works = req.body;
        if (!Array.isArray(works))
          return jsonError(res, 400, "Expected an array");

        const parsedWorks = [];
        for (const rawWork of works) {
          const parsed = parseWorkPayload(rawWork);
          if (parsed.error) return jsonError(res, 400, parsed.error);
          parsedWorks.push(parsed.work);
        }

        db.transaction(() => {
          for (const work of parsedWorks) {
            if (!db.prepare("SELECT id FROM works WHERE id = ?").get(work.id)) {
              db.prepare(
                "INSERT INTO works (id, title, goodreads_id, page_count) VALUES (?, ?, ?, ?)",
              ).run(
                work.id,
                work.title,
                work.goodreads_id || null,
                work.page_count,
              );
            } else {
              db.prepare(
                "UPDATE works SET title = ?, goodreads_id = ?, page_count = ? WHERE id = ?",
              ).run(
                work.title || null,
                work.goodreads_id || null,
                work.page_count,
                work.id,
              );
            }
            if (work.introduction !== undefined) {
              db.prepare("UPDATE works SET introduction = ? WHERE id = ?").run(work.introduction, work.id);
            }
            if (work.publication_year !== undefined) db.prepare("UPDATE works SET publication_year = ? WHERE id = ?").run(work.publication_year, work.id);
            if (work.page_one !== undefined) db.prepare("UPDATE works SET page_one = ? WHERE id = ?").run(work.page_one, work.id);
            for (const role of ["translators", "editors"]) if (work[role] !== undefined) db.prepare(`UPDATE works SET ${role} = ? WHERE id = ?`).run(JSON.stringify(work[role]), work.id);
            workService.syncAuthors(work.id, work.authors);
            workService.syncTags(work.id, work.tags, "work_tags", "work_id");
          }
        })();
        workService.refreshWorkFileCache();
        res.json({
          success: true,
          message: `Imported ${parsedWorks.length} works successfully`,
        });
      } catch (error) {
        console.error(error);
        jsonError(res, 500, "Failed to bulk import works");
      }
    },
  );

  router.post(
    "/api/works/bulk-tags",
    authenticateToken,
    requireAdmin,
    (req, res) => {
      try {
        const { workIds, tags } = req.body;
        const normalizedWorkIds = asStringArray(workIds);
        const normalizedTags = asStringArray(tags);
        if (
          !normalizedWorkIds ||
          !normalizedTags ||
          !normalizedWorkIds.length ||
          !normalizedTags.length
        ) {
          return jsonError(res, 400, "Invalid payload.");
        }

        db.transaction(() => {
          for (const workId of normalizedWorkIds) {
            if (db.prepare("SELECT id FROM works WHERE id = ?").get(workId)) {
              for (const tag of normalizedTags) {
                db.prepare("INSERT OR IGNORE INTO tags (name) VALUES (?)").run(
                  tag,
                );
                const tagId = db
                  .prepare("SELECT id FROM tags WHERE name = ?")
                  .get(tag).id;
                db.prepare(
                  "INSERT OR IGNORE INTO work_tags (work_id, tag_id) VALUES (?, ?)",
                ).run(workId, tagId);
              }
            }
          }
        })();
        res.json({ success: true });
      } catch (error) {
        jsonError(res, 500, "Failed to bulk update tags.");
      }
    },
  );

  router.post("/api/works/:id", authenticateToken, (req, res) => {
    try {
      const workId = req.params.id;
      const userId = req.user.id;
      const { action, value, notifyWant } = req.body;

      if (!["read", "liked", "shelved", "rating"].includes(action)) {
        return jsonError(res, 400, "Invalid action");
      }
      let safeValue = value;
      if (action === "rating") {
        const numericValue = Number(value);
        if (
          !Number.isInteger(numericValue) ||
          numericValue < 0 ||
          numericValue > 10
        ) {
          return jsonError(
            res,
            400,
            "rating must be an integer between 0 and 10.",
          );
        }
        safeValue = numericValue;
      } else {
        if (typeof value !== "boolean") {
          return jsonError(res, 400, `${action} must be a boolean.`);
        }
        safeValue = value ? 1 : 0;
      }

      db.transaction(() => {
        const wantsBook = action === "shelved" && safeValue === 1 && notifyWant === true;
        const alreadyShelved = action === "shelved" && db.prepare(
          "SELECT shelved FROM user_work_interactions WHERE user_id = ? AND work_id = ?",
        ).get(userId, workId)?.shelved;

        db.prepare(
          `INSERT INTO user_work_interactions (user_id, work_id, ${action})
           VALUES (?, ?, ?)
           ON CONFLICT(user_id, work_id) DO UPDATE SET ${action} = excluded.${action}`,
        ).run(userId, workId, safeValue);

        if (action === "shelved") {
          if (!safeValue || !alreadyShelved) {
            db.prepare(
              `UPDATE user_work_interactions
               SET shelved_at = CASE WHEN ? = 1 THEN strftime('%Y-%m-%d %H:%M:%f', 'now') ELSE NULL END
               WHERE user_id = ? AND work_id = ?`,
            ).run(safeValue, userId, workId);
          }
          inboxService.syncAvailabilityAlert(userId, workId, Boolean(safeValue));
        }
        if (wantsBook && !alreadyShelved) {
          inboxService.notifyAdminsOfWantedWork({
            workId,
            userId,
            username: req.user.username,
          });
        }
      })();

      res.json({ success: true });
    } catch (error) {
      console.error("Interaction error:", error);
      jsonError(res, 500, "Failed to update interaction");
    }
  });

  router.post(
    "/api/works/:id/report-file-issue",
    authenticateToken,
    (req, res) => {
      try {
        const workId = req.params.id;
        const workRow = db
          .prepare("SELECT id FROM works WHERE id = ?")
          .get(workId);
        if (!workRow) {
          return jsonError(res, 404, "Work not found.");
        }

        const issueType = asOptionalString(req.body?.issue_type);
        const normalizedIssueType =
          issueType === "other_issue"
            ? "other_issue"
            : "blank_or_missing_pages";
        const details = asOptionalString(req.body?.details);
        const pageNumber =
          normalizedIssueType === "blank_or_missing_pages"
            ? Number(req.body?.page_number)
            : null;

        if (
          normalizedIssueType === "blank_or_missing_pages" &&
          (!Number.isInteger(pageNumber) || pageNumber <= 0)
        ) {
          return jsonError(res, 400, "A valid PDF page number is required.");
        }

        if (normalizedIssueType === "other_issue" && !details) {
          return jsonError(res, 400, "Please describe the issue.");
        }

        const result = inboxService.notifyAdminsOfWorkFileIssue({
          workId,
          reporterUserId: req.user.id,
          reporterUsername: req.user.username,
          issueType: normalizedIssueType,
          pageNumber,
          details,
        });

        res.json({
          success: true,
          notified_admins: result.created,
        });
      } catch (error) {
        if (error?.statusCode) {
          return jsonError(res, error.statusCode, error.message);
        }
        console.error("Failed to report work file issue:", error);
        return jsonError(res, 500, "Failed to report PDF issue.");
      }
    },
  );

  router.delete(
    "/api/works/:id",
    authenticateToken,
    requireAdmin,
    (req, res) => {
      try {
        const id = req.params.id;
        if (db.prepare("SELECT 1 FROM library_work_memberships WHERE logical_work_id = ?").get(id))
          return jsonError(res, 409, "This Work is linked to personal libraries. Retain its metadata and remove hosted files instead.");
        db.transaction(() => {
          db.prepare("DELETE FROM work_authors WHERE work_id = ?").run(id);
          db.prepare("DELETE FROM work_tags WHERE work_id = ?").run(id);
          db.prepare("DELETE FROM work_quotes WHERE work_id = ?").run(id);
          db.prepare(
            "DELETE FROM user_reading_activities WHERE work_id = ?",
          ).run(id);
          db.prepare("DELETE FROM works WHERE id = ?").run(id);
        })();
        workService.refreshWorkFileCache();
        res.json({ success: true });
      } catch (error) {
        jsonError(res, 500, "Failed to delete work");
      }
    },
  );

  router.delete("/api/works/:id/progress/bookmark", authenticateToken, (req, res) => {
    const { associationId, pageNumber } = req.body ?? {};
    if (typeof associationId !== "string" || !associationId || !Number.isSafeInteger(pageNumber) || pageNumber < 1) {
      return jsonError(res, 400, "Invalid bookmark.");
    }
    try {
      const file = db.prepare("SELECT page_start, page_end FROM hosted_work_files WHERE id = ? AND work_id = ?").get(associationId, req.params.id);
      if (!file || !containsReadingPage(hostedReadingRange(file), pageNumber)) return jsonError(res, 404, "Bookmark source not found.");
      // Keep resume progress, matching the existing Profile activity deletion contract.
      db.prepare(`UPDATE user_reading_activities SET history_hidden = 1
        WHERE user_id = ? AND work_id = ? AND association_id = ? AND current_page = ?
          AND page_count >= current_page AND history_hidden = 0`).run(req.user.id, req.params.id, associationId, pageNumber);
      res.json({ success: true });
    } catch {
      return jsonError(res, 500, "Couldn’t remove bookmark.");
    }
  });

  router.post("/api/works/:id/progress", authenticateToken, (req, res) => {
    try {
      const result = workService.recordReadingActivity(
        req.params.id,
        req.user.id,
        workService.normalizePageNumber(req.body.pageNumber),
        req.body.note || "",
        { associationId: req.body.associationId },
      );
      res.json({ success: true, ...result });
    } catch (error) {
      console.error("Failed to save progress:", error);
      res.status(error.statusCode || 500).json({
        error: error.message || "Failed to save progress update",
      });
    }
  });

  router.post(
    "/api/works/:id/progress/finish",
    authenticateToken,
    (req, res) => {
      try {
        const result = workService.recordReadingActivity(
          req.params.id,
          req.user.id,
          null,
          req.body.note || "",
          { markFinished: true, associationId: req.body.associationId },
        );
        res.json({ success: true, ...result });
      } catch (error) {
        console.error("Failed to finish work:", error);
        res.status(error.statusCode || 500).json({
          error: error.message || "Failed to finish work",
        });
      }
    },
  );

  // ============================================================================
  // DOMAIN: VOCABULARIES
  // ============================================================================

  // ============================================================================
  // DOMAIN: CONTEXT LOOKUP
  // ============================================================================

  // Illustration is supplemental: no Gemini request, no definition mutation.
  router.post("/api/works/:id/context/illustration", authenticateToken, async (req, res) => {
    const subject = normalizeIllustrationSubject(req.body?.subject);
    if (!subject) return res.status(400).json({ error: "Invalid illustration subject." });
    if (!getReaderWork(db, req.params.id, req.user.id)) return res.status(404).json({ error: "Work not found" });
    const controller = new AbortController();
    const cancel = () => { if (!res.writableEnded) controller.abort(); };
    res.on("close", cancel);
    try {
      const illustration = await lookupDictionaryIllustration(subject, controller.signal);
      if (!controller.signal.aborted) res.set("Cache-Control", "private, no-store").json({ illustration });
    } catch {
      if (!controller.signal.aborted) res.status(502).json({ error: "Illustration temporarily unavailable." });
    } finally {
      res.off("close", cancel);
    }
  });

  router.post(
    "/api/works/:id/context/lookup",
    authenticateToken,
    async (req, res) => {
      const controller = new AbortController();
      const cancel = () => { if (!res.writableEnded) controller.abort(); };
      res.on("close", cancel);
      try {
        const workId = req.params.id;
        const word = asNonEmptyString(req.body?.word);
        const provider =
          asOptionalString(req.body?.provider) ||
          asOptionalString(req.body?.mode) ||
          "gemini";
        if (!word) return res.status(400).json({ error: "Word is required" });
        if (word.length > 200) return res.status(400).json({ error: "Enter a term of up to 200 characters." });
        if (!["gemini", "context", "free-dictionary"].includes(provider)) {
          return res.status(400).json({ error: "Invalid lookup provider." });
        }

        const work = getReaderWork(db, workId, req.user.id);
        if (!work) return res.status(404).json({ error: "Work not found" });

        const lookup = provider === "free-dictionary"
          ? await lookupWithFreeDictionary(word, { signal: controller.signal })
          : await lookupContext({
            word,
            workTitle: work.title,
            apiKey: process.env.GEMINI_API_KEY?.trim(),
            signal: controller.signal,
            deferIllustration: req.body?.deferIllustration === true,
          });

        if (controller.signal.aborted) return;
        return res.set("Cache-Control", "private, no-store").json({
          success: true,
          provider: lookup.provider,
          result: lookup.result,
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        // Expected provider outcomes are already classified and returned to the client.
        if (error instanceof LookupError) {
          return res.status(error.status).json({ error: error.message, ...(error.status === 404 ? { code: "word_not_found" } : {}) });
        }

        console.error("Context lookup failed:", error);
        res.status(500).json({
          error: "Failed to look up the selected term.",
        });
      } finally {
        res.off("close", cancel);
      }
    },
  );

  // Resolve one logical vocabulary scope, keeping private rows visible only to their owner.
  function vocabularyScope(book) {
    return { catalogueId: book.personal ? (book.logicalId !== book.id ? book.logicalId : null) : book.id,
      privateId: book.personal && book.logicalId === book.id ? book.storageId : null };
  }
  function vocabularyOwner(book, userId, word) {
    const scope = vocabularyScope(book);
    if (!scope.catalogueId) return { column: "personal_work_id", storageId: scope.privateId, privateContext: 1 };
    const ownPrivate = book.personal || Boolean(db.prepare(`SELECT 1 FROM vocabularies
      WHERE user_id = ? AND work_id = ? AND word = ? AND private_context = 1`).get(userId, scope.catalogueId, word));
    return { column: "work_id", storageId: scope.catalogueId, privateContext: Number(ownPrivate) };
  }
  function vocabularyConflict(owner) {
    return owner.column === "work_id" ? "user_id, work_id, word, private_context" : "user_id, personal_work_id, word";
  }

  // 1. GET all vocabularies for a specific work (Community + Personal)
  router.get("/api/works/:id/vocabularies", authenticateToken, (req, res) => {
    try {
      const workId = req.params.id;
      const personal = isPersonalWorkId(workId) || req.query.scope === "personal";
      const book = getReaderWork(db, workId, req.user.id);
      if (!book) return jsonError(res, 404, "Work not found.");
      const scope = vocabularyScope(book);
      const vocabs = db.prepare(`SELECT v.*, u.username, u.avatar_url FROM vocabularies v JOIN users u ON v.user_id = u.id
        WHERE ((v.work_id = ? AND (v.user_id = ? OR (? = 0 AND v.private_context = 0))) OR (v.personal_work_id = ? AND v.user_id = ?))
        ORDER BY v.private_context DESC, v.created_at DESC, v.id DESC`).all(scope.catalogueId, req.user.id, Number(personal), scope.privateId, req.user.id);
      const seen = new Set();
      const unique = vocabs.filter(v => {
        const key = JSON.stringify([v.user_id, v.word]);
        if (seen.has(key)) return false;
        seen.add(key); return true;
      });

      // Parse the JSON string back into an object before sending to React
      const parsedVocabs = unique.map(({ personal_work_id: _personalId, private_context: _privateContext, ...v }) => ({
        ...v, work_id: workId,
        word_data: v.word_data ? JSON.parse(v.word_data) : null,
      }));

      res.json({
        vocabularies: parsedVocabs,
        ...(book && {
          book: {
            title: book.title,
            coverUrl: scope.catalogueId ? workService.getWorkCoverUrl(scope.catalogueId) : book.coverUrl,
          },
        }),
      });
    } catch (error) {
      console.error("Failed to fetch vocabularies:", error);
      res.status(500).json({ error: "Failed to fetch vocabularies" });
    }
  });

  // Import a folder export in one transaction, preserving any existing words.
  router.post("/api/works/:id/vocabularies/import", authenticateToken, (req, res) => {
    const workId = req.params.id;
    const { format, vocabularies } = req.body || {};
    if (format !== "plato-vocabulary-v1" || !Array.isArray(vocabularies) ||
        !vocabularies.length || vocabularies.length > 2000) {
      return jsonError(res, 400, "Choose a Plato vocabulary JSON file with 1–2,000 words.");
    }

    const rows = [];
    for (const item of vocabularies) {
      const word = asNonEmptyString(item?.word);
      const data = item?.word_data;
      if (!word || word.length > 300 || !data || !Array.isArray(data.meanings) ||
          !data.meanings.every((meaning) =>
            typeof meaning?.partOfSpeech === "string" &&
            Array.isArray(meaning.definitions) && meaning.definitions.length > 0 &&
            meaning.definitions.every((entry) => typeof entry?.definition === "string")
          ) || (data.phonetic != null && typeof data.phonetic !== "string")) {
        return jsonError(res, 400, "The file contains an invalid vocabulary entry.");
      }
      // Allow the data used for bookmark imports and omit model-specific URLs.
      rows.push([word.toLowerCase(), JSON.stringify({
        word,
        phonetic: data.phonetic,
        meanings: data.meanings.map(({ partOfSpeech, definitions }) => ({
          partOfSpeech,
          definitions: definitions.map(({ definition }) => ({ definition })),
        })),
        bookmarks: Array.isArray(data.bookmarks) ? data.bookmarks : undefined,
      })]);
    }

    try {
      const book = getReaderWork(db, workId, req.user.id);
      if (!book) return jsonError(res, 404, "Work not found.");
      const imported = db.transaction(() => {
        let count = 0;
        for (const [word, serialized] of rows) {
          const scope = vocabularyScope(book);
          if (db.prepare("SELECT 1 FROM vocabularies WHERE user_id = ? AND word = ? AND (work_id = ? OR personal_work_id = ?)").get(req.user.id, word, scope.catalogueId, scope.privateId)) continue;
          const owner = vocabularyOwner(book, req.user.id, word);
          count += db.prepare(`INSERT INTO vocabularies (user_id, ${owner.column}, word, word_data, private_context)
            VALUES (?, ?, ?, ?, ?) ON CONFLICT(${vocabularyConflict(owner)}) DO NOTHING`)
            .run(req.user.id, owner.storageId, word, serialized, owner.privateContext).changes;
        }
        return count;
      })();
      return res.json({ imported, skipped: rows.length - imported });
    } catch (error) {
      console.error("Failed to import vocabulary:", error);
      return jsonError(res, 500, "Failed to import vocabulary.");
    }
  });

  // 2. POST (Save) a new vocabulary word
  router.post("/api/works/:id/vocabularies", authenticateToken, (req, res) => {
    try {
      const workId = req.params.id;
      const userId = req.user.id;
      const { word_data } = req.body;
      const word = asNonEmptyString(req.body.word)?.toLowerCase();
      if (!word) return res.status(400).json({ error: "Word is required" });
      const book = getReaderWork(db, workId, userId);
      if (!book) return jsonError(res, 404, "Work not found.");

      const owner = vocabularyOwner(book, userId, word);
      const wordDataStr =
        typeof word_data === "object" ? JSON.stringify(word_data) : word_data;

      // ON CONFLICT DO UPDATE allows a user to "overwrite" or re-save a word without crashing
      db.prepare(
        `
          INSERT INTO vocabularies (user_id, ${owner.column}, word, word_data, private_context)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(${vocabularyConflict(owner)}) DO UPDATE SET word_data = excluded.word_data
        `,
      ).run(userId, owner.storageId, word, wordDataStr, owner.privateContext);

      // Fetch the full record back out to return to the frontend
      const savedVocab = db
        .prepare(
          `
          SELECT v.*, u.username, u.avatar_url
          FROM vocabularies v
          JOIN users u ON v.user_id = u.id
          WHERE v.user_id = ? AND v.${owner.column} = ? AND v.word = ? AND v.private_context = ?
        `,
        )
        .get(userId, owner.storageId, word, owner.privateContext);

      savedVocab.work_id = workId;
      delete savedVocab.personal_work_id;
      delete savedVocab.private_context;
      savedVocab.word_data = JSON.parse(savedVocab.word_data);

      res.json({ success: true, vocabulary: savedVocab });
    } catch (error) {
      console.error("Failed to save vocabulary:", error);
      res.status(500).json({ error: "Failed to save vocabulary" });
    }
  });

  // 3. DELETE a vocabulary word
  router.delete(
    "/api/works/:workId/vocabularies/:wordId",
    authenticateToken,
    (req, res) => {
      try {
        const { workId, wordId } = req.params;
        const userId = req.user.id;

        const book = getReaderWork(db, workId, userId);
        if (!book) return jsonError(res, 404, "Work not found.");
        const scope = vocabularyScope(book);
        const result = db.prepare(`DELETE FROM vocabularies WHERE id = ? AND user_id = ? AND (work_id = ? OR personal_work_id = ?)`)
          .run(wordId, userId, scope.catalogueId, scope.privateId);

        if (result.changes === 0) {
          return res
            .status(403)
            .json({ error: "Unauthorized or word not found" });
        }

        res.json({ success: true });
      } catch (error) {
        console.error("Failed to delete vocabulary:", error);
        res.status(500).json({ error: "Failed to delete vocabulary" });
      }
    },
  );

  return router;
}

module.exports = { createWorksRouter };
