const { workContributors } = require("../utils/bibliography");
const { quoteForReader } = require("./readerWork");
const { createHostedPdfFiles } = require("./hostedPdfFiles");
const fs = require("fs");
const { getPublicPath } = require("../utils/paths");
const path = require("path");

function createWorkService({ db, BACKEND_URL, staticDir }) {
  const GENRE_TAG_PREFIX = "genre:";
  const workFilesDir = staticDir ? path.join(staticDir, "files") : getPublicPath("files");
  const hostedPdfs = createHostedPdfFiles({ db, directory: workFilesDir });

  const getStaticUrlIfItExists = (subDirs, filename) => {
    if (!filename) return null;
    const filepath = getPublicPath(...subDirs, filename);
    return fs.existsSync(filepath)
      ? `${BACKEND_URL}/${subDirs.join("/")}/${filename}`
      : null;
  };

  function getGenreBackgroundUrl(tags = []) {
    const genreTags = Array.isArray(tags)
      ? tags
          .filter(
            (tag) =>
              typeof tag === "string" && tag.startsWith(GENRE_TAG_PREFIX),
          )
          .map((tag) => tag.slice(GENRE_TAG_PREFIX.length))
      : [];

    for (const genreTag of genreTags) {
      const match = getStaticUrlIfItExists(
        ["imgs", "genres"],
        `${genreTag}.png`,
      );
      if (match) return match;
    }

    return getStaticUrlIfItExists(["imgs", "genres"], "default.png");
  }

  function getWorkFileNames(workId) {
    return hostedPdfs.namesForWork(workId);
  }

  function stripWorkIdFromFilename(filename, workId) {
    let label = filename.replace(/\.[^/.]+$/, "");
    const lowerLabel = label.toLowerCase();
    const lowerPrefix = workId.toLowerCase();

    if (lowerLabel.startsWith(`${lowerPrefix}_`)) {
      label = label.slice(workId.length + 1);
    } else if (lowerLabel.startsWith(lowerPrefix)) {
      label = label.slice(workId.length);
    }

    return label.replace(/^_+/, "");
  }

  function getWorkFileSortKey(filename, workId) {
    const label = stripWorkIdFromFilename(filename, workId);
    if (!label) {
      return {
        isBaseFile: true,
        hasVersion: false,
        number: Number.NEGATIVE_INFINITY,
        suffix: "",
        label: workId,
      };
    }

    const segments = label.split(/[_\s-]+/).filter(Boolean);
    const versionSegment = segments.find((segment) =>
      /^(\d+)([a-z]+)?$/i.test(segment),
    );

    if (!versionSegment) {
      return {
        isBaseFile: false,
        hasVersion: false,
        number: Number.POSITIVE_INFINITY,
        suffix: "",
        label,
      };
    }

    const match = versionSegment.match(/^(\d+)([a-z]+)?$/i);
    const number = Number.parseInt(match?.[1] || "", 10);

    return {
      isBaseFile: false,
      hasVersion: Number.isInteger(number),
      number: Number.isInteger(number) ? number : Number.POSITIVE_INFINITY,
      suffix: (match?.[2] || "").toUpperCase(),
      label,
    };
  }

  function compareWorkFilenames(leftFilename, rightFilename, workId) {
    const left = getWorkFileSortKey(leftFilename, workId);
    const right = getWorkFileSortKey(rightFilename, workId);

    if (left.isBaseFile !== right.isBaseFile) {
      return left.isBaseFile ? -1 : 1;
    }

    if (left.hasVersion && right.hasVersion) {
      if (left.number !== right.number) {
        return left.number - right.number;
      }

      if (left.suffix !== right.suffix) {
        if (!left.suffix) return -1;
        if (!right.suffix) return 1;
        return left.suffix.localeCompare(right.suffix, undefined, {
          sensitivity: "base",
        });
      }
    } else if (left.hasVersion !== right.hasVersion) {
      return left.hasVersion ? -1 : 1;
    }

    return left.label.localeCompare(right.label, undefined, {
      numeric: true,
      sensitivity: "base",
    });
  }

  function getWorkFiles(workId, volumes = hostedPdfs.volumes(workId)) {
    const positions = new Map();
    for (const { position, files } of volumes) {
      for (const { filename } of files) {
        if (!positions.has(filename)) positions.set(filename, position);
      }
    }
    const filenames = getWorkFileNames(workId).sort((left, right) => {
      const leftPosition = positions.get(left) ?? Infinity;
      const rightPosition = positions.get(right) ?? Infinity;
      return leftPosition === rightPosition
        ? compareWorkFilenames(left, right, workId)
        : leftPosition - rightPosition;
    });
    const files = {};

    for (const filename of filenames) files[filename] = `${BACKEND_URL}/files/${encodeURIComponent(filename)}`;

    return files;
  }

  function isWorkAvailable(workOrId) {
    if (!workOrId) return false;

    const workId = typeof workOrId === "string" ? workOrId : workOrId.id;
    return getWorkFileNames(workId).length > 0;
  }

  function getWorkCoverUrl(workId) {
    if (!workId) return null;
    for (const ext of [".png", ".jpg", ".webp"]) {
      const url = getStaticUrlIfItExists(["imgs", "covers"], `${workId}${ext}`);
      if (url) return url;
    }
    const cover = db.prepare("SELECT revision, external_url FROM logical_work_covers WHERE work_id = ?").get(workId);
    return cover ? cover.external_url || `${BACKEND_URL}/api/logical-work-covers/${encodeURIComponent(workId)}/${cover.revision}` : null;
  }

  function processWork(work) {
    const { dropbox_link: _legacyDropbox, ...metadata } = work;
    const volumes = hostedPdfs.volumes(work.id);
    const fileInfo = hostedPdfs.filePresentation(work.id);
    const associations = hostedPdfs.associationsForWork(work.id);
    const progressFile = associations.find(file => file.id === work.progress_association_id);
    return {
      ...metadata,
      // Old reader clients expect a physical end index here; never use the
      // stored legacy Work metadata as the reader extent.
      page_count: associations.length === 1 ? associations[0].page_end ?? 0 : 0,
      cover_img_url: getWorkCoverUrl(work.id),
      background_img_url: getGenreBackgroundUrl(work.tags),
      files: getWorkFiles(work.id, volumes),
      file_associations: associations,
      ...(progressFile && work.progress_end > 0 ? { progress_page_range: { start: progressFile.page_start, end: Math.min(progressFile.page_end ?? Infinity, work.progress_end) } } : {}),
      ...(Object.keys(fileInfo).length ? { file_info: fileInfo } : {}),
      ...(volumes.length ? { volumes } : {}),
    };
  }

  // All author projections use the same physical image revision, not an
  // editor-local timestamp. Metadata-only edits retain the same image URL.
  function versionedAvatarUrl(filename) {
    try {
      const stat = fs.statSync(getPublicPath("imgs", "avatars", filename), { bigint: true });
      if (!stat.isFile()) return null;
      return `${BACKEND_URL}/imgs/avatars/${filename}?v=${stat.mtimeNs}-${stat.size}`;
    } catch {
      return null;
    }
  }

  function getAuthorAvatarUrl(authorOrGoodreadsId) {
    if (typeof authorOrGoodreadsId === "string") {
      return versionedAvatarUrl(`${authorOrGoodreadsId}.png`);
    }
    if (!authorOrGoodreadsId || typeof authorOrGoodreadsId !== "object") return null;

    const { goodreads_id: goodreadsId, avatar_url: avatarUrl } = authorOrGoodreadsId;
    if (typeof avatarUrl === "string" && avatarUrl.startsWith("/imgs/")) {
      const localUrl = versionedAvatarUrl(path.basename(avatarUrl));
      if (localUrl) return localUrl;
    }
    if (goodreadsId) {
      const legacyUrl = versionedAvatarUrl(`${goodreadsId}.png`);
      if (legacyUrl) return legacyUrl;
    }
    if (typeof avatarUrl === "string" && /^https?:\/\//i.test(avatarUrl)) {
      return avatarUrl;
    }
    return null;
  }

  function processAuthor(author) {
    return {
      ...author,
      avatar_img_url: getAuthorAvatarUrl(author),
    };
  }

  function syncTags(entityId, tags, pivotTable, entityColumn) {
    if (!tags || !Array.isArray(tags)) return;
    db.prepare(`DELETE FROM ${pivotTable} WHERE ${entityColumn} = ?`).run(
      entityId,
    );

    for (const tag of tags) {
      db.prepare("INSERT OR IGNORE INTO tags (name) VALUES (?)").run(tag);
      const tagId = db
        .prepare("SELECT id FROM tags WHERE name = ?")
        .get(tag).id;
      db.prepare(
        `INSERT OR IGNORE INTO ${pivotTable} (${entityColumn}, tag_id) VALUES (?, ?)`,
      ).run(entityId, tagId);
    }
  }

  function syncAuthors(workId, authors) {
    if (!authors || !Array.isArray(authors)) return;
    db.prepare("DELETE FROM work_authors WHERE work_id = ?").run(workId);
    for (const authorName of authors) {
      db.prepare("INSERT OR IGNORE INTO authors (name) VALUES (?)").run(
        authorName,
      );
      const author = db
        .prepare("SELECT id FROM authors WHERE name = ?")
        .get(authorName);
      if (!author) continue;
      db.prepare(
        "INSERT OR IGNORE INTO work_authors (work_id, author_id) VALUES (?, ?)",
      ).run(workId, author.id);
    }
  }

  function getWorkQuotes(workId, userId, includeLinkedPrivateQuotes = false) {
    const quoteSelect = `SELECT work_quotes.*,
      EXISTS (SELECT 1 FROM conversations WHERE quote_id = work_quotes.id AND role = 'assistant')
        AS has_conversation
      FROM work_quotes WHERE work_id = ? AND (private_source_membership_id IS NULL OR ? = 1)`;
    const quoteRows = userId
      ? db
          .prepare(
            `${quoteSelect} AND user_id = ? ORDER BY created_at DESC, id DESC`,
          )
          .all(workId, Number(includeLinkedPrivateQuotes), userId)
      : db
          .prepare(
            `${quoteSelect} ORDER BY created_at DESC`,
          )
          .all(workId, 0);
    const selectQuoteTags = db.prepare(
      `SELECT name
       FROM quote_tags
       WHERE quote_id = ?
       ORDER BY rowid ASC`,
    );
    return quoteRows.map((quoteRow) => ({
      ...quoteForReader(quoteRow),
      has_conversation: Boolean(quoteRow.has_conversation || quoteRow.explanation),
      tags: selectQuoteTags.all(quoteRow.id).map((row) => row.name),
    }));
  }

  function getWorkWithRelations(
    workRow,
    userId = null,
    { includeQuotes = true, includeAuthorDetails = false, includeFileProgress = false, includeFileBookmarks = false, includeLinkedPrivateQuotes = false } = {},
  ) {
    const authorRows = db
      .prepare(
        `SELECT authors.name${includeAuthorDetails ? ", authors.goodreads_id, authors.avatar_url, authors.bio, authors.bio_quote, authors.bio_quote_source" : ""}
         FROM work_authors
         JOIN authors ON work_authors.author_id = authors.id
         WHERE work_authors.work_id = ?
         ORDER BY authors.name ASC`,
      )
      .all(workRow.id);

    const tags = db
      .prepare(
        `SELECT tags.name
         FROM work_tags
         JOIN tags ON work_tags.tag_id = tags.id
         WHERE work_id = ?
         ORDER BY work_tags.rowid ASC`,
      )
      .all(workRow.id)
      .map((r) => r.name);

    const quotes = includeQuotes ? getWorkQuotes(workRow.id, userId, includeLinkedPrivateQuotes) : [];

    let userStats = { read: 0, liked: 0, shelved: 0, rating: 0 };
    let latestReadingActivity = null;
    let savedProgress = null;
    let fileProgress = {};
    const fileBookmarks = Object.create(null);
    if (userId) {
      const stats = db
        .prepare(
          "SELECT read, liked, shelved, rating FROM user_work_interactions WHERE user_id = ? AND work_id = ?",
        )
        .get(userId, workRow.id);
      if (stats) userStats = stats;

      latestReadingActivity = db
        .prepare(
          `SELECT user_id, work_id, notes, current_page, page_count, created_at, association_id
           FROM user_reading_activities
           WHERE user_id = ? AND work_id = ? AND history_hidden = 0
           ORDER BY datetime(created_at) DESC, rowid DESC
           LIMIT 1`,
        )
        .get(userId, workRow.id);
      savedProgress = db.prepare(`
        SELECT current_page, created_at, association_id, page_count FROM user_reading_activities
        WHERE user_id = ? AND work_id = ? AND current_page > 0 AND page_count >= current_page
          AND EXISTS (SELECT 1 FROM hosted_work_files f WHERE f.id = user_reading_activities.association_id AND f.work_id = user_reading_activities.work_id
            AND current_page >= f.page_start AND (f.page_end IS NULL OR current_page <= f.page_end))
        ORDER BY datetime(created_at) DESC, rowid DESC LIMIT 1
      `).get(userId, workRow.id);
      if (includeFileProgress) {
        const rows = db.prepare(`SELECT association_id, current_page, page_count, created_at FROM (
          SELECT a.association_id, a.current_page, a.page_count, a.created_at,
            row_number() OVER (PARTITION BY a.association_id ORDER BY a.created_at DESC, a.rowid DESC) AS rank
          FROM user_reading_activities a JOIN hosted_work_files f ON f.id = a.association_id AND f.work_id = a.work_id
          WHERE a.user_id = ? AND a.work_id = ? AND a.current_page >= f.page_start AND a.page_count >= a.current_page AND (f.page_end IS NULL OR a.current_page <= f.page_end)
        ) WHERE rank = 1`).all(userId, workRow.id);
        fileProgress = Object.fromEntries(rows.map(({ association_id, ...progress }) => [association_id, progress]));
      }
      if (includeFileBookmarks) {
        const rows = db.prepare(`SELECT DISTINCT a.association_id, a.current_page
          FROM user_reading_activities a JOIN hosted_work_files f ON f.id = a.association_id AND f.work_id = a.work_id
          WHERE a.user_id = ? AND a.work_id = ? AND a.history_hidden = 0 AND a.current_page > 0
            AND a.current_page >= f.page_start AND a.page_count >= a.current_page
            AND (f.page_end IS NULL OR a.current_page <= f.page_end)
          ORDER BY a.association_id, a.current_page`).all(userId, workRow.id);
        for (const { association_id, current_page } of rows) (fileBookmarks[association_id] ??= []).push(current_page);
      }
    }

    const authorAvatars = includeAuthorDetails
      ? Object.fromEntries(
          authorRows
            .map((row) => [row.name, getAuthorAvatarUrl(row)])
            .filter(([, url]) => url),
        )
      : undefined;

    const authorBios = includeAuthorDetails
      ? Object.fromEntries(authorRows.filter(({ bio }) => bio?.trim()).map(({ name, bio }) => [name, bio]))
      : undefined;

    const authorQuotes = includeAuthorDetails
      ? Object.fromEntries(authorRows
        .filter(({ bio_quote }) => bio_quote?.trim())
        .map(({ name, bio_quote, bio_quote_source }) => [name, { text: bio_quote, source: bio_quote_source?.trim() || "" }]))
      : undefined;

    return {
      ...workRow,
      ...workContributors(workRow),
      authors: authorRows.map(({ name }) => name),
      ...(authorAvatars && { author_avatars: authorAvatars, author_bios: authorBios, author_quotes: authorQuotes }),
      tags,
      quotes,
      current_page: savedProgress?.current_page || 0,
      progress_saved_at: savedProgress?.created_at ?? null,
      progress_association_id: savedProgress?.association_id ?? null,
      progress_end: savedProgress?.page_count ?? null,
      ...(includeFileProgress ? { file_progress: fileProgress } : {}),
      ...(includeFileBookmarks ? { file_bookmarks: fileBookmarks } : {}),
      latest_reading_activity: latestReadingActivity,
      ...userStats,
    };
  }

  function getAuthorWithRelations(authorRow, userId = null) {
    if (!authorRow) return null;

    const count = db
      .prepare("SELECT COUNT(*) as count FROM work_authors WHERE author_id = ?")
      .get(authorRow.id).count;

    let followed = false;
    if (userId) {
      const row = db
        .prepare(
          "SELECT followed FROM user_author_interactions WHERE user_id = ? AND author_id = ?",
        )
        .get(userId, authorRow.id);
      followed = !!row?.followed;
    }

    return { ...authorRow, works_count: count, followed };
  }

  function normalizePageNumber(value) {
    const pageNumber = Number(value);
    if (!Number.isFinite(pageNumber) || pageNumber <= 0) return null;
    return Math.floor(pageNumber);
  }

  function normalizeProgressNotes(note) {
    const trimmed = typeof note === "string" ? note.trim() : "";
    return trimmed;
  }

  hostedPdfs.refresh();

  function ensureUserWorkInteraction(userId, workId) {
    db.prepare(
      `INSERT OR IGNORE INTO user_work_interactions (user_id, work_id) VALUES (?, ?)`,
    ).run(userId, workId);
  }

  function recordReadingActivity(
    workId,
    userId,
    pageNumber,
    note = "",
    options = {},
  ) {
    const fail = (message, statusCode = 400) => { throw Object.assign(new Error(message), { statusCode }); };
    return db.transaction(() => {
      if (!db.prepare("SELECT 1 FROM works WHERE id = ?").get(workId)) fail("Work not found", 404);
      const links = hostedPdfs.associationsForWork(workId);
      const file = options.associationId ? links.find(({ id }) => id === options.associationId)
        : links.length === 1 ? links[0] : undefined;
      if (!file || !hostedPdfs.isPublished(file.filename)) fail("Select an available PDF before saving progress.", 409);
      const pdfLength = options.pdfPageCount;
      if (pdfLength !== undefined && (!Number.isSafeInteger(pdfLength) || pdfLength < file.page_start)) fail("Invalid PDF page count.");
      // The configured end is authoritative; an actual viewer count may narrow it.
      // Unbounded associations require a document count, never the Work's aggregate count.
      const totalPages = Math.min(file.page_end ?? Infinity, pdfLength ?? Infinity);
      if (!Number.isSafeInteger(totalPages) || totalPages < file.page_start) fail("The PDF page count is not available.");
      const safePageNumber = options.markFinished ? totalPages : pageNumber;
      if (!Number.isSafeInteger(safePageNumber) || safePageNumber < file.page_start || safePageNumber > totalPages) {
        fail(`Enter a PDF page between ${file.page_start} and ${totalPages}.`);
      }
      const notes = normalizeProgressNotes(note);
      const timestamp = new Date().toISOString().replace("T", " ").slice(0, 23);
      const previous = db.prepare(`SELECT current_page, page_count, notes, created_at, file_context, history_hidden FROM user_reading_activities
        WHERE user_id = ? AND work_id = ? AND association_id = ? AND date(created_at) = date(?)
        ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(userId, workId, file.id, timestamp);
      const fileContext = JSON.stringify({ edition: file.edition ?? null, volume: file.volume_index ?? null, part: file.part_index ?? null, start: file.page_start, title: file.title?.trim() || null });
      const changed = !previous || previous.history_hidden || previous.file_context !== fileContext || previous.current_page !== safePageNumber || previous.page_count !== totalPages || normalizeProgressNotes(previous.notes) !== notes;
      if (changed) {
        db.prepare(`INSERT INTO user_reading_activities
          (user_id, work_id, association_id, notes, current_page, page_count, created_at, file_context)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(userId, workId, file.id, notes, safePageNumber, totalPages, timestamp, fileContext);
      }
      ensureUserWorkInteraction(userId, workId);
      // Completing one of several files does not finish the logical Work.
      const privateCount = db.prepare(`SELECT count(*) AS n FROM library_work_memberships l
        JOIN personal_catalogue_work_files f ON f.user_id = l.user_id AND f.work_id = l.id
        WHERE l.user_id = ? AND l.logical_work_id = ?`).get(userId, workId).n;
      const finished = options.markFinished || (links.length + privateCount === 1 && safePageNumber === totalPages);
      db.prepare(`UPDATE user_work_interactions SET shelved = 0, shelved_at = NULL,
        read = CASE WHEN ? THEN 1 ELSE read END WHERE user_id = ? AND work_id = ?`).run(Number(finished), userId, workId);
      const { read } = db.prepare("SELECT read FROM user_work_interactions WHERE user_id = ? AND work_id = ?").get(userId, workId);
      return { association_id: file.id, page_number: safePageNumber, page_count: totalPages, progress_saved_at: changed ? timestamp : previous.created_at, read: Boolean(read) };
    }).immediate();
  }

  return {
    getStaticUrlIfItExists,
    processWork,
    getWorkCoverUrl,
    getAuthorAvatarUrl,
    processAuthor,
    getWorkWithRelations,
    getAuthorWithRelations,
    syncTags,
    syncAuthors,
    normalizePageNumber,
    normalizeProgressNotes,
    ensureUserWorkInteraction,
    recordReadingActivity,
    getGenreBackgroundUrl,
    getWorkFileNames,
    getWorkFiles,
    isWorkAvailable,
    refreshWorkFileCache: hostedPdfs.refresh,
    hostedPdfs,
  };
}

module.exports = { createWorkService };
