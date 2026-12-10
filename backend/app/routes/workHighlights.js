const { jsonError } = require("../utils/errorHelpers");
const { getReaderWork, highlightForReader } = require("../services/readerWork");

const MAX_HIGHLIGHT_LENGTH = 12000;

function highlightAppearance(body) {
  const style = body?.style === undefined ? "underline" : body.style;
  const color = body?.color === undefined ? null : body.color;
  if (style !== "marker" && style !== "underline") return null;
  if (color !== null && (typeof color !== "string" || !/^#[a-f0-9]{6}$/i.test(color))) return null;
  if (style === "marker" && color === null) return null;
  return { style, color: color?.toLowerCase() ?? null };
}

function registerWorkHighlightRoutes({ router, db, workService, authorization }) {
  const { authenticateToken } = authorization;

  function scopeWhere(book) {
    if (book.personal) {
      return {
        clause: "(personal_work_id = ? OR private_source_membership_id = ?)",
        params: [book.storageId, book.storageId],
      };
    }
    return {
      clause: "work_id = ? AND private_source_membership_id IS NULL",
      params: [book.storageId],
    };
  }

  function validateSource(book, userId, pageNumber, sourcePdf, sourceAssociationId) {
    if (sourcePdf != null) {
      if (
        book.personal ||
        typeof sourcePdf !== "string" ||
        !workService.hostedPdfs.sourcesForPage(book.storageId, pageNumber, sourcePdf).length
      ) {
        return "Choose a page from a linked PDF for this Work.";
      }
    }
    if (sourceAssociationId != null) {
      if (!book.personal || typeof sourceAssociationId !== "string" || !/^[a-f0-9]{32}$/.test(sourceAssociationId)) {
        return "Choose a PDF link and page from this personal Work.";
      }
      const matched = db
        .prepare(
          `SELECT 1 FROM personal_catalogue_work_files
           WHERE user_id = ? AND work_id = ? AND id = ? AND page_start <= ? AND (page_end IS NULL OR page_end >= ?)`,
        )
        .get(userId, book.storageId, sourceAssociationId, pageNumber, pageNumber);
      if (!matched) return "The highlight’s PDF link or page is unavailable for this Work.";
    }
    return null;
  }

  router.get("/api/works/:workId/highlights", authenticateToken, (req, res) => {
    try {
      const userId = req.user.id;
      const book = getReaderWork(db, req.params.workId, userId);
      if (!book) return jsonError(res, 404, "Work not found.");

      const scope = scopeWhere(book);
      const rows = db
        .prepare(
          `SELECT id, user_id, work_id, personal_work_id, private_source_membership_id,
                  text, page_number, source_pdf, source_association_id, style, color, created_at
           FROM work_pdf_highlights
           WHERE user_id = ? AND ${scope.clause}
           ORDER BY id ASC`,
        )
        .all(userId, ...scope.params);

      res.json({ success: true, highlights: rows.map(highlightForReader) });
    } catch (error) {
      console.error("Failed to fetch highlights:", error);
      jsonError(res, 500, "Failed to load highlights.");
    }
  });

  router.post("/api/works/:workId/highlights", authenticateToken, (req, res) => {
    try {
      const userId = req.user.id;
      const book = getReaderWork(db, req.params.workId, userId);
      if (!book) return jsonError(res, 404, "Work not found.");

      const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
      if (!text || text.length > MAX_HIGHLIGHT_LENGTH) {
        return jsonError(res, 400, "Highlight text must be between 1 and 12,000 characters.");
      }

      const rawPage = req.body?.pageNumber;
      const pageNumber = typeof rawPage === "number" ? rawPage : Number(rawPage);
      if (!Number.isSafeInteger(pageNumber) || pageNumber < 1) {
        return jsonError(res, 400, "pageNumber must be a positive integer.");
      }

      const appearance = highlightAppearance(req.body);
      if (!appearance) return jsonError(res, 400, "Invalid highlight appearance.");

      const sourcePdf = req.body?.sourcePdf ?? null;
      const sourceAssociationId = req.body?.sourceAssociationId ?? null;
      const sourceError = validateSource(book, userId, pageNumber, sourcePdf, sourceAssociationId);
      if (sourceError) return jsonError(res, 400, sourceError);

      let workIdCol = null;
      let personalWorkId = null;
      let privateMembershipId = null;
      if (!book.personal) {
        workIdCol = book.storageId;
      } else if (book.logicalId && book.logicalId !== book.id) {
        workIdCol = book.logicalId;
        privateMembershipId = book.storageId;
      } else {
        personalWorkId = book.storageId;
      }

      const existing = db
        .prepare(
          `SELECT id, user_id, work_id, personal_work_id, private_source_membership_id,
                  text, page_number, source_pdf, source_association_id, style, color, created_at
           FROM work_pdf_highlights
           WHERE user_id = ?
             AND work_id IS ?
             AND personal_work_id IS ?
             AND private_source_membership_id IS ?
             AND source_pdf IS ?
             AND source_association_id IS ?
             AND page_number = ?
             AND text = ?`,
        )
        .get(userId, workIdCol, personalWorkId, privateMembershipId, sourcePdf, sourceAssociationId, pageNumber, text);

      if (existing) {
        return res.status(200).json({ success: true, highlight: highlightForReader(existing) });
      }

      const result = db
        .prepare(
          `INSERT INTO work_pdf_highlights (
             user_id, work_id, personal_work_id, private_source_membership_id,
             text, page_number, source_pdf, source_association_id, style, color
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(userId, workIdCol, personalWorkId, privateMembershipId, text, pageNumber, sourcePdf, sourceAssociationId, appearance.style, appearance.color);

      const inserted = db
        .prepare(
          `SELECT id, user_id, work_id, personal_work_id, private_source_membership_id,
                  text, page_number, source_pdf, source_association_id, style, color, created_at
           FROM work_pdf_highlights
           WHERE id = ?`,
        )
        .get(result.lastInsertRowid);

      res.status(201).json({ success: true, highlight: highlightForReader(inserted) });
    } catch (error) {
      console.error("Failed to create highlight:", error);
      jsonError(res, 500, "Failed to save highlight.");
    }
  });

  router.patch("/api/works/:workId/highlights/:highlightId", authenticateToken, (req, res) => {
    try {
      const userId = req.user.id;
      const highlightId = Number(req.params.highlightId);
      if (!Number.isSafeInteger(highlightId) || highlightId < 1) return jsonError(res, 400, "Invalid highlight ID.");
      const appearance = highlightAppearance(req.body);
      if (!appearance || req.body?.style === undefined) return jsonError(res, 400, "Invalid highlight appearance.");
      const book = getReaderWork(db, req.params.workId, userId);
      if (!book) return jsonError(res, 404, "Work not found.");
      const scope = scopeWhere(book);
      const result = db.prepare(`UPDATE work_pdf_highlights SET style = ?, color = ? WHERE id = ? AND user_id = ? AND ${scope.clause}`)
        .run(appearance.style, appearance.color, highlightId, userId, ...scope.params);
      if (!result.changes) return jsonError(res, 404, "Highlight not found.");
      res.json({ success: true });
    } catch (error) {
      console.error("Failed to update highlight:", error);
      jsonError(res, 500, "Failed to update highlight.");
    }
  });

  router.delete("/api/works/:workId/highlights/:highlightId", authenticateToken, (req, res) => {
    try {
      const userId = req.user.id;
      const highlightId = Number(req.params.highlightId);
      if (!Number.isSafeInteger(highlightId) || highlightId < 1) {
        return jsonError(res, 400, "Invalid highlight ID.");
      }

      const book = getReaderWork(db, req.params.workId, userId);
      if (!book) return jsonError(res, 404, "Work not found.");

      const scope = scopeWhere(book);
      const result = db
        .prepare(`DELETE FROM work_pdf_highlights WHERE id = ? AND user_id = ? AND ${scope.clause}`)
        .run(highlightId, userId, ...scope.params);

      if (result.changes === 0) {
        return jsonError(res, 404, "Highlight not found.");
      }

      res.json({ success: true });
    } catch (error) {
      console.error("Failed to delete highlight:", error);
      jsonError(res, 500, "Failed to remove highlight.");
    }
  });
}

module.exports = { registerWorkHighlightRoutes };
