const express = require("express");
const fs = require("fs");
const path = require("path");
const multer = require("multer");
const { jsonError } = require("../utils/errorHelpers");
const { asNonEmptyString, asOptionalString } = require("../utils/validators");
const { getPublicPath } = require("../utils/paths");
const { createAuthorMetadataLookup } = require("../services/bookMetadata");

const authorAvatarsDir = getPublicPath("imgs", "avatars");
if (!fs.existsSync(authorAvatarsDir)) {
  fs.mkdirSync(authorAvatarsDir, { recursive: true });
}

function createAuthorsRouter({ authorization, db, workService, authorLookup = createAuthorMetadataLookup() }) {
  const { authenticateToken, allowGuestReader, requireAdmin, isAdministrator } = authorization;
  const router = express.Router();

  const parseAuthorId = (value) => {
    const authorId = Number(value);
    if (!Number.isInteger(authorId) || authorId <= 0) return null;
    return authorId;
  };

  const getAuthorById = (value) => {
    const authorId = parseAuthorId(value);
    if (!authorId) return null;
    return (
      db.prepare("SELECT * FROM authors WHERE id = ?").get(authorId) || null
    );
  };

  const getAvatarPath = (goodreadsId) => {
    if (!goodreadsId) return null;
    return path.join(authorAvatarsDir, `${goodreadsId}.png`);
  };

  const getLocalAvatarPath = (avatarUrl) => {
    if (typeof avatarUrl !== "string" || !avatarUrl.startsWith("/imgs/avatars/")) return null;
    const filename = path.basename(avatarUrl);
    if (!filename || filename.startsWith(".")) return null;
    return path.join(authorAvatarsDir, filename);
  };

  const renameAuthorAvatarIfNeeded = (authorId, previousGoodreadsId, nextGoodreadsId) => {
    if (
      !previousGoodreadsId ||
      !nextGoodreadsId ||
      previousGoodreadsId === nextGoodreadsId
    ) {
      return;
    }

    const previousPath = getAvatarPath(previousGoodreadsId);
    const nextPath = getAvatarPath(nextGoodreadsId);
    if (!previousPath || !nextPath) return;

    if (fs.existsSync(previousPath) && !fs.existsSync(nextPath)) {
      fs.renameSync(previousPath, nextPath);
      db.prepare("UPDATE authors SET avatar_url = ? WHERE id = ? AND avatar_url = ?")
        .run(`/imgs/avatars/${nextGoodreadsId}.png`, authorId, `/imgs/avatars/${previousGoodreadsId}.png`);
    }
  };

  const removeAuthorAvatarIfItExists = (author) => {
    const legacyPath = getAvatarPath(author?.goodreads_id);
    if (legacyPath && fs.existsSync(legacyPath)) {
      fs.unlinkSync(legacyPath);
    }
    const localPath = getLocalAvatarPath(author?.avatar_url);
    if (localPath && localPath !== legacyPath && fs.existsSync(localPath)) {
      fs.unlinkSync(localPath);
    }
  };

  const avatarExtension = (file) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (file.mimetype === "image/jpeg" || ext === ".jpg" || ext === ".jpeg") return ".jpg";
    if (file.mimetype === "image/webp" || ext === ".webp") return ".webp";
    if (file.mimetype === "image/png" || ext === ".png") return ".png";
    return null;
  };

  const authorAvatarUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, authorAvatarsDir),
      filename: (req, file, cb) => {
        const author = getAuthorById(req.params?.id);
        if (!author) {
          cb(new Error("Author not found."));
          return;
        }
        const ext = avatarExtension(file) || ".png";
        if (author.goodreads_id && ext === ".png") {
          cb(null, `${author.goodreads_id}.png`);
          return;
        }
        cb(null, `author-${author.id}${ext}`);
      },
    }),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      cb(null, Boolean(avatarExtension(file)));
    },
  });

  function serializeAuthorForPicker(row) {
    const processed = workService.processAuthor(row);
    return {
      id: processed.id,
      name: processed.name,
      bio: processed.bio || "",
      bio_quote: processed.bio_quote || "",
      bio_quote_source: processed.bio_quote_source || "",
      open_library_id: processed.open_library_id || "",
      avatar_img_url: processed.avatar_img_url || null,
    };
  }

  function upsertAuthor({ name, bio = "", avatarUrl = "", openLibraryId = "" }) {
    const cleanedName = typeof name === "string" ? name.trim().slice(0, 120) : "";
    const cleanedOlid = typeof openLibraryId === "string" ? openLibraryId.trim() : "";
    const existing =
      (cleanedOlid && db.prepare("SELECT * FROM authors WHERE open_library_id = ?").get(cleanedOlid)) ||
      (cleanedName && db.prepare("SELECT * FROM authors WHERE name = ? COLLATE NOCASE").get(cleanedName)) ||
      null;

    if (!existing) {
      if (!cleanedName) return null;
      const result = db.prepare(
        "INSERT INTO authors (name, bio, avatar_url, open_library_id) VALUES (?, ?, ?, ?)",
      ).run(
        cleanedName,
        bio ? bio : null,
        avatarUrl ? avatarUrl : null,
        cleanedOlid ? cleanedOlid : null,
      );
      return db.prepare("SELECT * FROM authors WHERE id = ?").get(Number(result.lastInsertRowid));
    }

    const nextBio = existing.bio?.trim() ? existing.bio : (bio || existing.bio || null);
    const hasExistingAvatar = Boolean(workService.getAuthorAvatarUrl(existing));
    const nextAvatarUrl = hasExistingAvatar
      ? existing.avatar_url
      : (avatarUrl || existing.avatar_url || null);
    const nextOlid = existing.open_library_id?.trim() ? existing.open_library_id : (cleanedOlid || null);

    if (
      nextBio !== existing.bio ||
      nextAvatarUrl !== existing.avatar_url ||
      nextOlid !== existing.open_library_id
    ) {
      db.prepare(
        "UPDATE authors SET bio = ?, avatar_url = ?, open_library_id = ? WHERE id = ?",
      ).run(nextBio, nextAvatarUrl, nextOlid, existing.id);
    }

    return db.prepare("SELECT * FROM authors WHERE id = ?").get(existing.id);
  }

  // Exact author presentation is read-only. Guests may resolve authors already
  // associated with a public Work; signed-in users also see their own private
  // personal-catalogue authors; private editor-only records of others stay private.
  const authorVisibilitySql = `(
    ? = 1
    OR nullif(a.open_library_id, '') IS NOT NULL
    OR EXISTS (SELECT 1 FROM work_authors wa WHERE wa.author_id = a.id)
    OR (? IS NOT NULL AND EXISTS (
      SELECT 1 FROM personal_catalogue_work_authors pa WHERE pa.author_id = a.id AND pa.user_id = ?
    ))
  )`;

  router.get("/api/authors/exact", allowGuestReader, (req, res) => {
    const name = asOptionalString(req.query.name)?.trim();
    if (!name || name.length > 200) return res.json({ author: null });
    const adminFlag = isAdministrator(req.user) ? 1 : 0;
    const userId = req.user?.id ?? null;
    const rows = db.prepare(`SELECT a.* FROM authors a WHERE a.name = ? COLLATE NOCASE AND ${authorVisibilitySql} LIMIT 2`)
      .all(name, adminFlag, userId, userId);
    if (rows.length !== 1) return res.json({ author: null });
    const author = workService.processAuthor(rows[0]);
    return res.json({ author: isAdministrator(req.user) ? serializeAuthorForPicker(rows[0]) : author.avatar_img_url ? { id: author.id, name: author.name, avatar_img_url: author.avatar_img_url, bio: author.bio } : null });
  });

  router.get("/api/authors/search", authenticateToken, (req, res) => {
    try {
      const query = asOptionalString(req.query.q) || "";
      const adminFlag = isAdministrator(req.user) ? 1 : 0;
      const userId = req.user?.id ?? null;
      const rows = query
        ? db.prepare(
            `SELECT a.* FROM authors a
             WHERE a.name LIKE ? COLLATE NOCASE
               AND ${authorVisibilitySql}
             ORDER BY CASE WHEN a.name LIKE ? COLLATE NOCASE THEN 0 ELSE 1 END, a.name ASC
             LIMIT 500`,
          ).all(`%${query}%`, adminFlag, userId, userId, `${query}%`)
        : db.prepare(
            `SELECT a.* FROM authors a
             WHERE ${authorVisibilitySql}
             ORDER BY a.name ASC
             LIMIT 500`,
          ).all(adminFlag, userId, userId);
      return res.json({ authors: rows.map(serializeAuthorForPicker) });
    } catch (error) {
      return jsonError(res, 500, "Failed to search authors.");
    }
  });

  async function authorCandidates(body) {
    const rawAuthors = Array.isArray(body?.authors) ? body.authors : [];
    const title = asOptionalString(body?.title) || "";
    const isbn = asOptionalString(body?.isbn) || "";

    let candidates = rawAuthors
      .map((entry) => {
        if (typeof entry === "string") return { name: entry.trim().slice(0, 120), openLibraryId: "" };
        if (entry && typeof entry === "object") {
          return {
            name: typeof entry.name === "string" ? entry.name.trim().slice(0, 120) : "",
            openLibraryId: typeof entry.openLibraryId === "string" ? entry.openLibraryId.trim() : "",
          };
        }
        return null;
      })
      .filter((entry) => entry && (entry.name || entry.openLibraryId))
      .slice(0, 8);

    if (!candidates.length && (title || isbn)) {
      candidates = await authorLookup.findBookAuthors({ title, isbn }).catch(() => []);
    }
    return candidates;
  }

  function existingAuthor(candidate) {
    return (candidate.openLibraryId && db.prepare("SELECT * FROM authors WHERE open_library_id = ?").get(candidate.openLibraryId)) ||
      (candidate.name && db.prepare("SELECT * FROM authors WHERE name = ? COLLATE NOCASE").get(candidate.name)) || null;
  }

  // Draft preparation may consult providers, but never creates or enriches a row.
  router.post("/api/authors/suggest", authenticateToken, async (req, res) => {
    try {
      const candidates = await authorCandidates(req.body);
      const suggestions = [];
      const seen = new Set();
      for (const candidate of candidates) {
        const existing = existingAuthor(candidate);
        const details = !existing && !candidate.name ? await authorLookup.fetchAuthorDetails(candidate).catch(() => null) : null;
        const name = existing?.name || candidate.name || details?.name;
        if (!name) continue;
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        const record = existing ? serializeAuthorForPicker(existing) : null;
        suggestions.push({ name, id: record?.id, avatarUrl: record?.avatar_img_url, bio: record?.bio,
          openLibraryId: record?.open_library_id || candidate.openLibraryId || details?.openLibraryId || undefined });
      }
      return res.json({ authors: suggestions });
    } catch {
      return jsonError(res, 500, "Failed to suggest authors.");
    }
  });

  // Explicit durable enrichment. Do not call this from a retrieval lifecycle.
  router.post("/api/authors/resolve", authenticateToken, async (req, res) => {
    try {
      const candidates = await authorCandidates(req.body);

      const resolved = [];
      const seenIds = new Set();

      for (const candidate of candidates) {
        const existing = existingAuthor(candidate);

        let savedRow = existing;
        const alreadyEnriched = Boolean(
          existing &&
          (existing.open_library_id || (existing.bio?.trim() && workService.getAuthorAvatarUrl(existing))),
        );

        if (!alreadyEnriched) {
          const details = await authorLookup.fetchAuthorDetails(candidate).catch(() => null);
          const merged = {
            name: existing?.name || details?.name || candidate.name || "",
            bio: details?.bio || "",
            avatarUrl: details?.avatarUrl || "",
            openLibraryId: details?.openLibraryId || candidate.openLibraryId || "",
          };
          if (merged.name) {
            savedRow = upsertAuthor(merged);
          }
        }

        if (savedRow && !seenIds.has(savedRow.id)) {
          seenIds.add(savedRow.id);
          resolved.push(serializeAuthorForPicker(savedRow));
        }
      }

      return res.json({ authors: resolved });
    } catch (error) {
      return jsonError(res, 500, "Failed to resolve authors.");
    }
  });

  router.get("/api/authors", authenticateToken, requireAdmin, (req, res) => {
    try {
      const rows = db.prepare("SELECT * FROM authors ORDER BY name").all();
      res.json(
        rows
          .map((row) => workService.getAuthorWithRelations(row, req.user?.id))
          .map(workService.processAuthor),
      );
    } catch (error) {
      res.status(500).json({ error: "Failed to load authors" });
    }
  });

  router.post("/api/authors", authenticateToken, requireAdmin, (req, res) => {
    try {
      const authorName = asNonEmptyString(req.body?.name);
      const bio = asOptionalString(req.body?.bio);
      const bioQuote = asOptionalString(req.body?.bio_quote);
      const bioQuoteSource = asOptionalString(req.body?.bio_quote_source);
      const goodreadsId = asOptionalString(req.body?.goodreads_id) || "";
      if (!authorName) return jsonError(res, 400, "Author name is required.");

      if (
        db
          .prepare("SELECT id FROM authors WHERE name = ? COLLATE NOCASE")
          .get(authorName)
      ) {
        return jsonError(res, 400, "Author already exists.");
      }

      let authorId = null;
      db.transaction(() => {
        db.prepare(
          "INSERT INTO authors (name, bio, bio_quote, bio_quote_source, goodreads_id) VALUES (?, ?, ?, ?, ?)",
        ).run(authorName, bio, bioQuote, bioQuoteSource, goodreadsId);
        authorId = db.prepare("SELECT last_insert_rowid() as id").get().id;
      })();

      const author = workService.processAuthor(
        workService.getAuthorWithRelations(
          db.prepare("SELECT * FROM authors WHERE id = ?").get(authorId),
          req.user?.id,
        ),
      );
      res.json({ success: true, author });
    } catch (error) {
      jsonError(res, 500, "Failed to add author");
    }
  });

  router.post(
    "/api/authors/:id/avatar",
    authenticateToken,
    requireAdmin,
    authorAvatarUpload.single("file"),
    (req, res) => {
      try {
        const author = getAuthorById(req.params.id);

        if (!author) {
          return jsonError(res, 404, "Author not found.");
        }

        if (!req.file) {
          return jsonError(res, 400, "A PNG, JPEG, or WebP avatar image is required.");
        }

        const nextAvatarUrl = `/imgs/avatars/${req.file.filename}`;
        const previousLocalPath = getLocalAvatarPath(author.avatar_url);
        const nextLocalPath = getLocalAvatarPath(nextAvatarUrl);
        if (previousLocalPath && previousLocalPath !== nextLocalPath && fs.existsSync(previousLocalPath)) {
          fs.unlinkSync(previousLocalPath);
        }

        db.prepare("UPDATE authors SET avatar_url = ? WHERE id = ?").run(nextAvatarUrl, author.id);

        res.json({
          success: true,
          avatar_img_url: workService.getAuthorAvatarUrl({ ...author, avatar_url: nextAvatarUrl }),
        });
      } catch (error) {
        console.error("Failed to upload author avatar:", error);
        jsonError(res, 500, "Failed to upload author avatar.");
      }
    },
  );

  router.post("/api/authors/:id/follow", authenticateToken, (req, res) => {
    try {
      const author = getAuthorById(req.params.id);
      const userId = req.user.id;
      if (typeof req.body?.followed !== "boolean") {
        return jsonError(res, 400, "followed must be a boolean.");
      }
      const followed = req.body.followed ? 1 : 0;

      if (!author) {
        return res.status(404).json({ error: "Author not found." });
      }

      db.prepare(
        `INSERT INTO user_author_interactions (user_id, author_id, followed)
          VALUES (?, ?, ?)
          ON CONFLICT(user_id, author_id)
          DO UPDATE SET followed = excluded.followed`,
      ).run(userId, author.id, followed);

      res.json({ success: true, followed: !!followed });
    } catch (error) {
      console.error("Failed to update author follow:", error);
      res.status(500).json({ error: "Failed to update follow status." });
    }
  });

  router.put(
    "/api/authors/:id",
    authenticateToken,
    requireAdmin,
    (req, res) => {
      try {
        const existingAuthor = getAuthorById(req.params.id);
        if (!existingAuthor) {
          return res.status(404).json({ error: "Author not found." });
        }

        const nextName = asNonEmptyString(req.body?.name);
        const nextBio = req.body?.bio === undefined ? existingAuthor.bio : asOptionalString(req.body?.bio);
        const nextBioQuote = req.body?.bio_quote === undefined
          ? existingAuthor.bio_quote
          : asOptionalString(req.body?.bio_quote);
        const nextBioQuoteSource = req.body?.bio_quote_source === undefined
          ? existingAuthor.bio_quote_source
          : asOptionalString(req.body?.bio_quote_source);
        const nextGoodreadsId = req.body?.goodreads_id === undefined
          ? (existingAuthor.goodreads_id || "")
          : (asOptionalString(req.body?.goodreads_id) || "");

        if (!nextName) {
          return jsonError(res, 400, "Author name is required.");
        }
        if (
          req.body?.bio !== undefined &&
          req.body?.bio !== null &&
          typeof req.body?.bio !== "string"
        ) {
          return jsonError(res, 400, "bio must be a string when provided.");
        }
        if (
          req.body?.bio_quote !== undefined &&
          req.body?.bio_quote !== null &&
          typeof req.body?.bio_quote !== "string"
        ) {
          return jsonError(res, 400, "bio_quote must be a string when provided.");
        }
        if (
          req.body?.bio_quote_source !== undefined &&
          req.body?.bio_quote_source !== null &&
          typeof req.body?.bio_quote_source !== "string"
        ) {
          return jsonError(res, 400, "bio_quote_source must be a string when provided.");
        }
        if (
          req.body?.goodreads_id !== undefined &&
          req.body?.goodreads_id !== null &&
          typeof req.body?.goodreads_id !== "string"
        ) {
          return jsonError(
            res,
            400,
            "goodreads_id must be a string when provided.",
          );
        }

        const nameConflict = db
          .prepare(
            "SELECT id FROM authors WHERE name = ? COLLATE NOCASE AND id != ?",
          )
          .get(nextName, existingAuthor.id);
        if (nameConflict) {
          return jsonError(res, 400, "Another author already uses that name.");
        }

        db.transaction(() => {
          db.prepare(
            "UPDATE authors SET name = ?, bio = ?, bio_quote = ?, bio_quote_source = ?, goodreads_id = ? WHERE id = ?",
          ).run(nextName, nextBio, nextBioQuote, nextBioQuoteSource, nextGoodreadsId, existingAuthor.id);
        })();

        renameAuthorAvatarIfNeeded(
          existingAuthor.id,
          existingAuthor.goodreads_id,
          nextGoodreadsId || null,
        );

        const author = workService.processAuthor(
          workService.getAuthorWithRelations(
            db
              .prepare("SELECT * FROM authors WHERE id = ?")
              .get(existingAuthor.id),
            req.user?.id,
          ),
        );
        res.json({ success: true, author });
      } catch (error) {
        jsonError(res, 500, "Failed to update author");
      }
    },
  );

  router.put(
    "/api/authors/:id/goodreads-id",
    authenticateToken,
    requireAdmin,
    (req, res) => {
      try {
        const author = getAuthorById(req.params.id);
        if (!author) {
          return res.status(404).json({ error: "Author not found." });
        }

        const goodreadsId = asNonEmptyString(req.body?.goodreads_id);
        if (!goodreadsId) {
          return jsonError(res, 400, "goodreads_id is required.");
        }

        db.prepare("UPDATE authors SET goodreads_id = ? WHERE id = ?").run(
          goodreadsId,
          author.id,
        );
        renameAuthorAvatarIfNeeded(author.id, author.goodreads_id, goodreadsId);

        res.json({ success: true, goodreads_id: goodreadsId });
      } catch (error) {
        jsonError(res, 500, "Failed to update author Goodreads ID");
      }
    },
  );

  router.delete(
    "/api/authors/:id",
    authenticateToken,
    requireAdmin,
    (req, res) => {
      try {
        const author = getAuthorById(req.params.id);
        if (!author) {
          return res.status(404).json({ error: "Author not found." });
        }

        db.transaction(() => {
          db.prepare("DELETE FROM work_authors WHERE author_id = ?").run(
            author.id,
          );
          db.prepare("DELETE FROM personal_catalogue_work_authors WHERE author_id = ?").run(
            author.id,
          );
          db.prepare(
            "DELETE FROM user_author_interactions WHERE author_id = ?",
          ).run(author.id);
          db.prepare("DELETE FROM authors WHERE id = ?").run(author.id);
        })();

        removeAuthorAvatarIfItExists(author);

        res.json({ success: true });
      } catch (error) {
        jsonError(res, 500, "Failed to delete author");
      }
    },
  );

  return router;
}

module.exports = { createAuthorsRouter };
