const { containsReadingPage, hostedReadingRange } = require("../../../shared/readingRange.mjs");
const { createReaderPreferenceStore } = require("../services/readerPreferences");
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
  const readerPreferences = createReaderPreferenceStore(db);
  const addSignupNotice = process.env.PLATO_SIGNUP_NOTICES === "1"
    ? db.prepare("INSERT INTO signup_notices (id, queued_at) VALUES (?, ?)") : null;
  router.use("/api/auth", (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });

  let outstandingSignups = 0;
  const addReading = db.prepare(`INSERT INTO user_reading_activities
    (user_id, work_id, association_id, notes, current_page, page_count, created_at, file_context, history_hidden)
    VALUES (?, ?, ?, '', ?, ?, ?, ?, ?)`);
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

  const editionBookmarkLimit = 1_000; // Keep in step with the browser’s per-edition limit.
  function isGuestFileMap(value) {
    return value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length <= 250;
  }

  function importGuestActivity(userId, records) {
    const processed = new Set();
    const imported = [];
    for (const record of records) {
      if (typeof record?.workId !== "string" || processed.has(record.workId)) continue;
      processed.add(record.workId);
      const work = readWork.get(record.workId);
      if (!work) continue;

      const pageCount = Number(work.page_count) || 0;
      const page = Number.isSafeInteger(record.page) && record.page > 0 && pageCount > 0
        ? Math.min(record.page, pageCount)
        : 0;
      const openedAt = dateFromBrowser(record.openedAt);
      const fileBookmarks = record.fileBookmarks === undefined
        ? Object.entries(record.fileProgress ?? {}).map(([id, progress]) => [id, [progress]])
        : Object.entries(record.fileBookmarks);
      // Historical guest progress without an edition witness remains history,
      // never a bookmark on a guessed physical file.
      if (!fileBookmarks.length && (record.openedAt || page)) addReading.run(userId, record.workId, null, page, pageCount,
        page && record.progressSavedAt ? dateFromBrowser(record.progressSavedAt) : openedAt, null, 0);
      let complete = true;
      const reading = [];
      for (const [id, marks] of fileBookmarks) {
        const file = readAssociation.get(record.workId, id);
        const context = file && JSON.stringify({ edition: file.edition ?? null, volume: file.volume_index ?? null, part: file.part_index ?? null, start: file.page_start });
        const byPage = new Map();
        for (const mark of marks) {
          if (!file || !containsReadingPage(hostedReadingRange(file), mark?.current_page) ||
              !Number.isSafeInteger(mark.page_count) || mark.page_count < mark.current_page) {
            complete = false;
            continue;
          }
          const timestamp = dateFromBrowser(mark.created_at);
          const previous = byPage.get(mark.current_page);
          if (!previous || timestamp >= previous.timestamp) byPage.set(mark.current_page, {
            id, page: mark.current_page, end: mark.page_count, timestamp, context, hidden: Number(mark.hidden === true),
          });
        }
        reading.push(...byPage.values());
      }
      // Account resume uses row order to break same-second timestamp ties.
      reading.sort((a, b) => a.timestamp.localeCompare(b.timestamp) ||
        Number(a.id === record.progressAssociationId) - Number(b.id === record.progressAssociationId));
      for (const mark of reading) addReading.run(userId, record.workId, mark.id, mark.page, mark.end, mark.timestamp, mark.context, mark.hidden);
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
      // Do not clear a browser record if its edition was detached before signup.
      if (complete) imported.push(record.workId);
    }
    return imported;
  }

  router.post("/api/auth/register", async (req, res) => {
    try {
      const username = asNonEmptyString(req.body?.username);
      const password = asNonEmptyString(req.body?.password);
      const passwordConfirmation = req.body?.passwordConfirmation;
      const activity = req.body?.guestActivity ?? [];

      if (!username || !password || typeof passwordConfirmation !== "string") {
        return jsonError(res, 400, "Enter a username and confirm your password.");
      }
      if (req.body.password !== passwordConfirmation) {
        return jsonError(res, 400, "Passwords do not match.");
      }
      if (username.length > 64 || password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
        return jsonError(res, 400, "Use a username of up to 64 characters and a password of at least 8 characters and at most 72 UTF-8 bytes.");
      }

      if (!Array.isArray(activity) || activity.length > 250 || activity.some((record) =>
        !record || typeof record.workId !== "string" || record.workId.length > 240 ||
        (record.fileProgress !== undefined && !isGuestFileMap(record.fileProgress)) ||
        (record.fileBookmarks !== undefined && (!isGuestFileMap(record.fileBookmarks) ||
          Object.values(record.fileBookmarks).some((marks) => !Array.isArray(marks) || marks.length > editionBookmarkLimit))) ||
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

      // Bound concurrent hashing for the public route. The edge can also
      // rate-limit repeated requests; no forwarded IP is trusted here.
      if (outstandingSignups >= 4) {
        res.set("Retry-After", "2");
        return jsonError(res, 429, "Sign up is busy. Try again in a moment.");
      }
      let passwordHash;
      outstandingSignups += 1;
      try {
        passwordHash = await bcrypt.hash(password, 10);
      } finally {
        outstandingSignups -= 1;
      }
      const userId = uuidv4();

      const session = sessionFor({ id: userId, username, role: "guest" });
      const importedWorkIds = db.transaction(() => {
        const inserted = db.prepare(
          "INSERT INTO users (id, username, password_hash, role) VALUES (?, ?, ?, ?) ON CONFLICT(username) DO NOTHING"
        ).run(userId, username, passwordHash, "guest");
        if (inserted.changes === 0) return null;
        readerPreferences.merge(userId, req.body?.readerPreferences);
        const imported = importGuestActivity(userId, activity);
        // A notice follows the committed signup, but holds no account identifier.
        addSignupNotice?.run(uuidv4(), Date.now());
        return imported;
      })();
      if (!importedWorkIds) return jsonError(res, 400, "Username is already taken.");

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
