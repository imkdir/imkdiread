const { containsReadingPage, hostedReadingRange } = require("../../../shared/readingRange.mjs");
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { v4: uuidv4 } = require("uuid");
const { jsonError } = require("../utils/errorHelpers");
const { asNonEmptyString } = require("../utils/validators");

function sessionFor(user) {
  const { id, username, role } = user;
  const account = { id, username, role };
  return { token: jwt.sign(account, process.env.JWT_SECRET, { algorithm: "HS256", expiresIn: "7d" }), user: account };
}

function createAuthRouter({ db }) {
  const router = express.Router();
  router.use("/api/auth", (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });

  const addReading = db.prepare(`INSERT INTO user_reading_activities
    (user_id, work_id, association_id, notes, current_page, page_count, created_at, file_context) VALUES (?, ?, ?, '', ?, ?, ?, ?)`);
  const addInteraction = db.prepare(`INSERT INTO user_work_interactions
    (user_id, work_id, read, liked, shelved, shelved_at, rating) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const addQuote = db.prepare(`INSERT INTO work_quotes
    (user_id, work_id, quote, page_number, created_at) VALUES (?, ?, ?, ?, ?)`);
  const readWork = db.prepare("SELECT page_count FROM works WHERE id = ?");
  const readAssociation = db.prepare(`SELECT a.page_start, a.page_end, a.edition, a.part_index, v.position AS volume_index FROM hosted_work_files a
    LEFT JOIN hosted_volume_work_files l ON l.work_id = a.work_id AND l.association_id = a.id
    LEFT JOIN hosted_work_volumes v ON v.work_id = l.work_id AND v.id = l.volume_id
    WHERE a.work_id = ? AND a.id = ?`);

  function dateFromBrowser(value) {
    const time = typeof value === "string" ? Date.parse(value) : NaN;
    return new Date(Number.isFinite(time) ? Math.min(Date.now(), time) : Date.now())
      .toISOString().replace("T", " ").slice(0, 23);
  }

  function importGuestActivity(userId, records) {
    const imported = new Set();
    for (const record of records) {
      if (typeof record?.workId !== "string" || imported.has(record.workId)) continue;
      const work = readWork.get(record.workId);
      if (!work) continue;

      const pageCount = Number(work.page_count) || 0;
      const page = Number.isSafeInteger(record.page) && record.page > 0 && pageCount > 0
        ? Math.min(record.page, pageCount)
        : 0;
      const openedAt = dateFromBrowser(record.openedAt);
      const fileProgress = Object.entries(record.fileProgress ?? {});
      // Historical guest records have no edition witness. Retain them as history,
      // but never attach a guessed association. New bookmarks import individually.
      if (!fileProgress.length && (record.openedAt || page)) addReading.run(userId, record.workId, null, page, pageCount,
        page && record.progressSavedAt ? dateFromBrowser(record.progressSavedAt) : openedAt, null);
      for (const [id, progress] of fileProgress) {
        const file = readAssociation.get(record.workId, id);
        if (!file || !Number.isSafeInteger(progress?.current_page) || !Number.isSafeInteger(progress?.page_count)) continue;
        const end = progress.page_count;
        if (!containsReadingPage(hostedReadingRange(file), progress.current_page) || progress.current_page > end) continue;
        addReading.run(userId, record.workId, id, progress.current_page, end, dateFromBrowser(progress.created_at), JSON.stringify({ edition: file.edition ?? null, volume: file.volume_index ?? null, part: file.part_index ?? null, start: file.page_start }));
      }
      const rating = Number.isInteger(record.rating) && record.rating >= 0 && record.rating <= 10 ? record.rating : 0;
      const read = typeof record.read === "boolean" ? record.read : pageCount > 0 && page >= pageCount;
      const shelved = record.shelved === true;
      if (read || shelved || record.liked === true || rating) {
        addInteraction.run(userId, record.workId, Number(read), Number(record.liked === true),
          Number(shelved), shelved ? dateFromBrowser(record.shelvedAt) : null, rating);
      }

      for (const quote of record.quotes ?? []) {
        const text = typeof quote?.quote === "string" ? quote.quote.trim() : "";
        if (!text) continue;
        const pageNumber = Number.isSafeInteger(quote.page_number) && quote.page_number > 0 ? quote.page_number : null;
        addQuote.run(userId, record.workId, text, pageNumber, dateFromBrowser(quote.created_at));
      }
      imported.add(record.workId);
    }
    return [...imported];
  }

  router.post("/api/auth/register", async (req, res) => {
    try {
      const username = asNonEmptyString(req.body?.username);
      const password = asNonEmptyString(req.body?.password);
      const inviteCode = asNonEmptyString(req.body?.inviteCode);
      const activity = req.body?.guestActivity ?? [];

      if (!username || !password || !inviteCode) {
        return jsonError(res, 400, "username, password, and inviteCode are required.");
      }

      if (inviteCode !== process.env.GUEST_INVITE_CODE) {
        return jsonError(res, 403, "Invalid invitation code.");
      }

      if (!Array.isArray(activity) || activity.length > 250 || activity.some((record) =>
        !record || typeof record.workId !== "string" || record.workId.length > 240 ||
        (record.fileProgress !== undefined && (!record.fileProgress || typeof record.fileProgress !== "object" || Array.isArray(record.fileProgress) || Object.keys(record.fileProgress).length > 250)) ||
        (record.quotes !== undefined && (!Array.isArray(record.quotes) || record.quotes.length > 150 ||
          record.quotes.some((quote) => typeof quote?.quote !== "string" || quote.quote.length > 12000)))
      )) {
        return jsonError(res, 400, "This browser's reading activity could not be imported.");
      }

      const existingUser = db
        .prepare("SELECT id FROM users WHERE username = ?")
        .get(username);
      if (existingUser) {
        return jsonError(res, 400, "Username is already taken.");
      }

      const salt = await bcrypt.genSalt(10);
      const passwordHash = await bcrypt.hash(password, salt);
      const userId = uuidv4();

      const session = sessionFor({ id: userId, username, role: "guest" });
      const importedWorkIds = db.transaction(() => {
        db.prepare("INSERT INTO users (id, username, password_hash, role) VALUES (?, ?, ?, ?)")
          .run(userId, username, passwordHash, "guest");
        return importGuestActivity(userId, activity);
      })();

      res.json({ success: true, ...session, importedWorkIds });
    } catch (error) {
      jsonError(res, 500, "Failed to register user.");
    }
  });

  router.post("/api/auth/login", async (req, res) => {
    try {
      const username = asNonEmptyString(req.body?.username);
      const password = asNonEmptyString(req.body?.password);
      if (!username || !password) {
        return jsonError(res, 400, "username and password are required.");
      }

      const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username);
      if (!user) {
        return jsonError(res, 400, "Invalid username or password.");
      }

      const validPassword = await bcrypt.compare(password, user.password_hash);
      if (!validPassword) {
        return jsonError(res, 400, "Invalid username or password.");
      }

      res.json(sessionFor(user));
    } catch (error) {
      jsonError(res, 500, "Failed to log in.");
    }
  });

  return router;
}

module.exports = { createAuthRouter };
