const { jsonError } = require("../utils/errorHelpers");
const { getReaderWork } = require("../services/readerWork");

const MAX_NOTE_LENGTH = 64000;
const associationIdPattern = /^[a-f0-9]{32}$/i;
const leafIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function registerWorkBookLeafRoutes({ router, db, authorization }) {
  const { authenticateToken } = authorization;
  const path = "/api/works/:workId/book-leaves/:associationId";
  const fields = "id, page_number AS page, note, side, revision, cover, deleted";

  // The physical association, not the Work's current public/private alias,
  // owns the leaf. Discovery promotion therefore keeps private leaves intact.
  function resolveSource(req) {
    const userId = req.user.id;
    const associationId = req.params.associationId;
    if (!associationIdPattern.test(associationId)) return null;
    const work = getReaderWork(db, req.params.workId, userId);
    if (!work) return null;
    const row = work.personal
      ? db.prepare("SELECT page_start, page_end FROM personal_catalogue_work_files WHERE user_id = ? AND work_id = ? AND id = ?").get(userId, work.storageId, associationId)
      : db.prepare("SELECT page_start, page_end FROM hosted_work_files WHERE work_id = ? AND id = ?").get(work.storageId, associationId);
    if (!row) return null;
    return { userId, associationId, row, workId: work.personal ? null : work.storageId, column: work.personal ? "private_association_id" : "hosted_association_id" };
  }
  function read(source, id) {
    return db.prepare(`SELECT ${fields} FROM reader_book_leaves WHERE user_id = ? AND ${source.column} = ? AND id = ?`)
      .get(source.userId, source.associationId, id);
  }

  router.get(path, authenticateToken, (req, res) => {
    try {
      const source = resolveSource(req);
      if (!source) return jsonError(res, 404, "PDF association not found.");
      const leaves = db.prepare(`SELECT ${fields} FROM reader_book_leaves WHERE user_id = ? AND ${source.column} = ? AND deleted = 0 ORDER BY rowid`)
        .all(source.userId, source.associationId);
      res.json({ success: true, leaves });
    } catch (error) {
      console.error("Failed to load book bookmarks:", error);
      jsonError(res, 500, "Couldn’t load book bookmarks.");
    }
  });

  // A client-generated leaf ID makes creation replay-safe. A revision witness
  // prevents a delayed draft from silently replacing another device's edit.
  router.put(`${path}/:leafId`, authenticateToken, (req, res) => {
    try {
      const source = resolveSource(req);
      if (!source) return jsonError(res, 404, "PDF association not found.");
      const id = req.params.leafId;
      const { page, note, side, revision, cover = null, deleted = 0 } = req.body ?? {};
      const validCover = cover === null || (typeof cover === "string" && cover.length <= 96000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(cover) && Buffer.from(cover.slice(23), "base64").subarray(0, 3).equals(Buffer.from([255, 216, 255])));
      if (!leafIdPattern.test(id) || !Number.isSafeInteger(page) || page < source.row.page_start ||
          (source.row.page_end !== null && page > source.row.page_end) || typeof note !== "string" ||
          note.length > MAX_NOTE_LENGTH || !validCover || (deleted !== 0 && deleted !== 1) || (deleted === 1 && (note !== "" || cover !== null)) || (side !== "right" && side !== "left") || !Number.isSafeInteger(revision) || revision < 0) {
        return jsonError(res, 400, "Invalid book bookmark or page.");
      }
      const outcome = db.transaction(() => {
        const existing = read(source, id);
        if (existing) {
          if (existing.page !== page) return { status: 409, error: "A bookmark cannot change its PDF page." };
          if (existing.note === note && existing.side === side && existing.cover === cover && existing.deleted === deleted && existing.revision >= revision) return { leaf: existing };
          if (existing.deleted || existing.revision !== revision) return { status: 409, error: "This bookmark changed on another device. Review the saved version before replacing it." };
          db.prepare(`UPDATE reader_book_leaves SET note = ?, side = ?, cover = ?, deleted = ?, revision = revision + 1 WHERE user_id = ? AND ${source.column} = ? AND id = ?`)
            .run(note, side, cover, deleted, source.userId, source.associationId, id);
        } else {
          if (revision !== 0 || db.prepare("SELECT 1 FROM reader_book_leaves WHERE user_id = ? AND id = ?").get(source.userId, id)) {
            return { status: 409, error: "The bookmark identity is no longer available." };
          }
          db.prepare(`INSERT INTO reader_book_leaves (user_id, id, ${source.column}, page_number, note, side, cover, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(source.userId, id, source.associationId, page, note, side, cover, deleted);
          if (!deleted) {
            // The leaf and its insertion event commit together. A replay reaches the update branch.
            db.prepare(`INSERT INTO user_reading_activities
              (user_id, work_id, association_id, book_leaf_id, current_page, created_at)
              VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%d %H:%M:%f', 'now'))`)
              .run(source.userId, source.workId, source.associationId, id, page);
          }
        }
        return { leaf: read(source, id) };
      }).immediate();
      if (outcome.error) return jsonError(res, outcome.status, outcome.error);
      res.json({ success: true, leaf: outcome.leaf });
    } catch (error) {
      console.error("Failed to save book bookmark:", error);
      jsonError(res, 500, "Couldn’t save the book bookmark.");
    }
  });
}
module.exports = { registerWorkBookLeafRoutes };
