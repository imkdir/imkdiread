const { createReaderPreferenceStore } = require("../services/readerPreferences");
const express = require("express");
const fs = require("fs");
const path = require("path");
const multer = require("multer");
const { randomUUID } = require("node:crypto");
const { personalReaderId } = require("../../../shared/readerIdentity.mjs");
const { jsonError } = require("../utils/errorHelpers");
const { asOptionalString } = require("../utils/validators");

const bannerPrefix = "/imgs/users/banners/";
const avatarPrefix = "/imgs/users/avatars/";

const uploadAvatar = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
}).single("avatar");

const uploadBanner = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
}).single("banner");

function avatarExtension(file) {
  if (!file?.buffer) return null;
  const { mimetype, buffer } = file;
  if (mimetype === "image/jpeg" && buffer.subarray(0, 3).toString("hex") === "ffd8ff") {
    return ".jpg";
  }
  if (mimetype === "image/png" && buffer.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") {
    return ".png";
  }
  if (
    mimetype === "image/webp" &&
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return ".webp";
  }
  return null;
}

function createProfileRouter({ authorization, db, workService, mediaDir }) {
  const { authenticateToken } = authorization;
  const router = express.Router();
  const avatarDir = path.join(mediaDir, "imgs", "users", "avatars");
  const bannerDir = path.join(mediaDir, "imgs", "users", "banners");

  const readingDays = db.prepare(`
    SELECT date(created_at) AS day, COUNT(*) AS count
    FROM user_reading_activities
    WHERE user_id = ? AND history_hidden = 0 AND date(created_at) BETWEEN date('now', '-112 days') AND date('now')
    AND (book_leaf_id IS NULL OR (? AND EXISTS (SELECT 1 FROM reader_book_leaves b WHERE b.user_id = user_reading_activities.user_id AND b.id = book_leaf_id)))
    GROUP BY day
    ORDER BY day
  `);
  const findUser = db.prepare("SELECT id FROM users WHERE username = ?");
  const relationshipStats = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM user_follows WHERE follower_id = @target) AS following,
      (SELECT COUNT(*) FROM user_follows WHERE followed_id = @target) AS followers,
      EXISTS(SELECT 1 FROM user_follows WHERE follower_id = @viewer AND followed_id = @target) AS isFollowing
  `);
  const relationships = (target, viewer) => {
    const result = relationshipStats.get({ target, viewer });
    return { ...result, isFollowing: Boolean(result.isFollowing) };
  };

  const loadProfileData = (userId, options = {}) => {
    const includeQuotes = options.includeQuotes !== false;
    const includeActivities = options.includeActivities !== false;
    const publicView = !!options.publicView;

    const userInfo = db
      .prepare(
        `
      SELECT id, username, role, email, avatar_url, is_email_public, tagline, banner_url
      FROM users WHERE id = ?
    `,
      )
      .get(userId);

    if (!userInfo) return null;

    const interactedBookRows = db
      .prepare(
        `
      SELECT DISTINCT p.* FROM works p
      LEFT JOIN user_work_interactions i ON p.id = i.work_id AND i.user_id = ?
      LEFT JOIN work_quotes q ON p.id = q.work_id AND q.user_id = ? AND q.private_source_membership_id IS NULL AND q.quote_hidden = 0
      LEFT JOIN user_reading_activities a ON p.id = a.work_id AND a.user_id = ?
      WHERE i.user_id IS NOT NULL OR q.user_id IS NOT NULL OR a.user_id IS NOT NULL
    `,
      )
      .all(userId, userId, userId);

    const processedBooks = interactedBookRows
      .map((row) => workService.getWorkWithRelations(row, userId))
      .map(workService.processWork);

    const reading = processedBooks.filter(
      (b) => b.current_page > 0 && !b.read && !b.shelved,
    );
    const shelved = processedBooks.filter((b) => b.shelved);
    const favorites = processedBooks.filter((b) => b.liked);

    let quotes = [];
    if (includeQuotes) {
      const rawQuotes = db
        .prepare(
          `
      SELECT * FROM work_quotes
      WHERE user_id = ? AND work_id IS NOT NULL AND private_source_membership_id IS NULL AND quote_hidden = 0
      ORDER BY created_at DESC
    `,
        )
        .all(userId);

      quotes = rawQuotes
        .filter((r) => r.quote.length)
        .map((quote) => {
          const matchingBook = processedBooks.find(
            (b) => b.id === quote.work_id,
          );
          return {
            ...quote,
            work: matchingBook || null,
          };
        });
    }

    let activities = [];
    if (includeActivities) {
      const rawActivities = db
        .prepare(
          `
      SELECT *
      FROM user_reading_activities
      WHERE user_id = ? AND history_hidden = 0 AND book_leaf_id IS NULL
      ORDER BY datetime(created_at) DESC, rowid DESC
    `,
        )
        .all(userId);

      activities = rawActivities.map((activity) => {
        const matchingBook = processedBooks.find(
          (book) => book.id === activity.work_id,
        );

        return {
          ...activity,
          work: matchingBook || null,
        };
      });
    }

    return {
      userInfo: publicView
        ? {
            ...userInfo,
            email:
              userInfo.email && userInfo.is_email_public ? userInfo.email : null,
          }
        : userInfo,
      reading,
      shelved,
      favorites,
      quotes,
      activities,
    };
  };

  const readerPreferences = createReaderPreferenceStore(db);
  router.get("/api/profile/me/reader-preferences", authenticateToken, (req, res) => {
    res.json({ preferences: readerPreferences.read(req.user.id) });
  });
  router.patch("/api/profile/me/reader-preferences", authenticateToken, (req, res) => {
    if (req.query.seed !== undefined && req.query.seed !== "1") return jsonError(res, 400, "Invalid reader preference seed mode.");
    const preferences = readerPreferences.merge(req.user.id, req.body, { seed: req.query.seed === "1" });
    if (!preferences) return jsonError(res, 400, "No valid reader preferences.");
    res.json({ preferences });
  });

  router.get("/api/profile/me/summary", authenticateToken, (req, res) => {
    const user = db.prepare(
      "SELECT username, avatar_url AS avatarURL, banner_url AS bannerURL, tagline FROM users WHERE id = ?"
    ).get(req.user.id);
    if (!user) return jsonError(res, 404, "Profile not found.");

    res.set("Cache-Control", "private, no-store").json({
      ...user,
      readingDays: readingDays.all(req.user.id, 1),
      relationships: relationships(req.user.id, req.user.id),
    });
  });

  router.get("/api/profile/me/activities", authenticateToken, (req, res) => {
    const day = req.query.day;
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
        db.prepare("SELECT date(?) AS day").get(day).day !== day) {
      return jsonError(res, 400, "Choose a valid activity date.");
    }
    const activities = db.prepare(`
      SELECT a.rowid AS id, a.work_id,
        COALESCE(w.title, linked.title, CASE WHEN json_valid(m.metadata) THEN json_extract(m.metadata, '$.title') END) AS work_title,
        CASE WHEN a.book_leaf_id IS NULL THEN a.notes ELSE b.note END AS notes,
        b.cover AS bookmark_photo, a.book_leaf_id, m.id AS membership_id,
        a.current_page, a.page_count, a.created_at,
        a.association_id, a.file_context, CASE WHEN json_valid(f.bibliography) THEN json_extract(f.bibliography, '$.title') END AS file_title, f.edition, f.page_start, c.revision AS cover_revision, f.part_index, v.position AS volume_index
      FROM user_reading_activities a
      LEFT JOIN works w ON w.id = a.work_id
      LEFT JOIN reader_book_leaves b ON b.user_id = a.user_id AND b.id = a.book_leaf_id
      LEFT JOIN personal_catalogue_work_files p ON p.user_id = a.user_id AND p.id = b.private_association_id
      LEFT JOIN library_work_memberships m ON m.id = p.work_id AND m.user_id = p.user_id
      LEFT JOIN works linked ON linked.id = m.logical_work_id
      LEFT JOIN hosted_work_files f ON f.work_id = a.work_id AND f.id = a.association_id
      LEFT JOIN hosted_volume_work_files l ON l.work_id = f.work_id AND l.association_id = f.id
      LEFT JOIN hosted_work_volumes v ON v.work_id = l.work_id AND v.id = l.volume_id
      LEFT JOIN hosted_work_file_covers c ON c.association_id = f.id
      WHERE a.user_id = ? AND a.history_hidden = 0 AND date(a.created_at) = ?
        AND (a.book_leaf_id IS NULL OR b.id IS NOT NULL)
      ORDER BY datetime(a.created_at) DESC, a.rowid DESC
    `).all(req.user.id, day);
    const covers = new Map();
    for (const activity of activities) {
      if (activity.membership_id) activity.reader_work_id = personalReaderId(activity.membership_id);
      delete activity.membership_id;
      if (activity.work_id && !covers.has(activity.work_id)) covers.set(activity.work_id, workService.getWorkCoverUrl(activity.work_id));
      activity.work_cover_url = covers.get(activity.work_id);
      activity.file_cover_url = activity.association_id && activity.cover_revision ? `/api/work-file-covers/${encodeURIComponent(activity.association_id)}/${encodeURIComponent(activity.cover_revision)}` : null;
      delete activity.cover_revision;
      if (activity.file_context) {
        // Historic snapshots can be absent or malformed. Keep the current
        // association fallback rather than failing the entire day's history.
        let context;
        try { context = JSON.parse(activity.file_context); } catch { /* legacy data */ }
        if (context && typeof context === "object" && !Array.isArray(context)) {
          if ("title" in context && (context.title === null || typeof context.title === "string")) activity.file_title = context.title;
          if ("edition" in context && (context.edition === null || typeof context.edition === "string")) activity.edition = context.edition;
          if ("volume" in context && (context.volume === null || Number.isSafeInteger(context.volume))) activity.volume_index = context.volume;
          if ("part" in context && (context.part === null || Number.isSafeInteger(context.part))) activity.part_index = context.part;
          if (Number.isSafeInteger(context.start) && context.start > 0) activity.page_start = context.start;
        }
      }
      delete activity.file_context;
    }
    res.set("Cache-Control", "private, no-store").json({ activities });
  });

  router.delete("/api/profile/me/activities/:id", authenticateToken, (req, res) => {
    const id = Number(req.params.id);
    const { timestamp } = req.body ?? {};
    if (!Number.isSafeInteger(id) || id <= 0 || typeof timestamp !== "string" || !Number.isFinite(Date.parse(timestamp))) return jsonError(res, 400, "Invalid activity.");
    const result = db.prepare(`UPDATE user_reading_activities SET history_hidden = 1 WHERE rowid = ? AND user_id = ? AND history_hidden = 0 AND strftime('%Y-%m-%d %H:%M:%f', created_at) = strftime('%Y-%m-%d %H:%M:%f', ?)`).run(id, req.user.id, timestamp);
    if (!result.changes) return jsonError(res, 404, "Activity not found.");
    res.json({ success: true });
  });

  router.put("/api/profile/me/summary", authenticateToken, (req, res) => {
    const { tagline } = req.body ?? {};
    if (typeof tagline !== "string" || [...tagline].length > 160) {
      return jsonError(res, 400, "Tagline must be 160 characters or fewer.");
    }
    const result = db.prepare("UPDATE users SET tagline = ? WHERE id = ?")
      .run(tagline.trim() || null, req.user.id);
    if (!result.changes) return jsonError(res, 404, "Profile not found.");
    res.json({ success: true });
  });

  router.get("/api/profile/me", authenticateToken, (req, res) => {
    try {
      const data = loadProfileData(req.user.id, {
        includeQuotes: true,
        includeActivities: true,
      });
      res.json(data);
    } catch (error) {
      console.error("Profile Fetch Error:", error);
      res.status(500).json({ error: "Failed to load profile data." });
    }
  });

  router.get("/api/profiles/:username", authenticateToken, (req, res) => {
    try {
      const targetUser = findUser.get(req.params.username);

      if (!targetUser) {
        return res.status(404).json({ error: "Profile not found." });
      }

      const data = loadProfileData(targetUser.id, {
        includeQuotes: true,
        includeActivities: true,
        publicView: true,
      });

      res.set("Cache-Control", "private, no-store").json({
        userInfo: data.userInfo,
        readingDays: readingDays.all(targetUser.id, Number(req.user.id === targetUser.id)),
        relationships: relationships(targetUser.id, req.user.id),
        reading: data.reading,
        shelved: data.shelved,
        favorites: data.favorites,
        quotes: data.quotes,
        activities: data.activities,
      });
    } catch (error) {
      console.error("Public Profile Fetch Error:", error);
      res.status(500).json({ error: "Failed to load public profile data." });
    }
  });

  router.get("/api/profiles/:username/relationships/:kind", authenticateToken, (req, res) => {
    const { username, kind } = req.params;
    if (kind !== "following" && kind !== "followers") return jsonError(res, 404, "Relationship list not found.");
    const target = findUser.get(username);
    if (!target) return jsonError(res, 404, "Profile not found.");
    const following = kind === "following";
    const users = db.prepare(`
      SELECT u.id, u.username, u.avatar_url
      FROM user_follows f
      JOIN users u ON u.id = f.${following ? "followed_id" : "follower_id"}
      WHERE f.${following ? "follower_id" : "followed_id"} = ?
      ORDER BY u.username COLLATE NOCASE, u.id
    `).all(target.id);
    res.set("Cache-Control", "private, no-store").json({ users });
  });

  router.put("/api/profiles/:username/follow", authenticateToken, (req, res) => {
    const { following } = req.body ?? {};
    if (typeof following !== "boolean") return jsonError(res, 400, "Choose whether to follow this profile.");
    const viewer = req.user.id;
    const target = findUser.get(req.params.username);
    if (!target) return jsonError(res, 404, "Profile not found.");
    if (viewer === target.id) return jsonError(res, 400, "You can’t follow your own profile.");
    db.transaction(() => {
      if (following) {
        db.prepare("INSERT OR IGNORE INTO user_follows (follower_id, followed_id) VALUES (?, ?)").run(viewer, target.id);
      } else {
        db.prepare("DELETE FROM user_follows WHERE follower_id = ? AND followed_id = ?").run(viewer, target.id);
      }
    })();
    res.set("Cache-Control", "private, no-store").json({ relationships: relationships(target.id, viewer) });
  });

  router.put("/api/profile/me", authenticateToken, (req, res) => {
    try {
      const userId = req.user.id;
      const { email, is_email_public } = req.body;
      const normalizedEmail = asOptionalString(email);

      if (email !== undefined && email !== null && typeof email !== "string") {
        return jsonError(res, 400, "email must be a string when provided.");
      }
      if (
        is_email_public !== undefined &&
        is_email_public !== null &&
        typeof is_email_public !== "boolean"
      ) {
        return jsonError(
          res,
          400,
          "is_email_public must be a boolean when provided.",
        );
      }

      const isPublic = is_email_public ? 1 : 0;

      db.prepare(
        `
      UPDATE users
      SET email = ?, is_email_public = ?
      WHERE id = ?
    `,
      ).run(normalizedEmail, isPublic, userId);

      const updatedUser = db
        .prepare(
          "SELECT id, username, email, avatar_url, role, is_email_public FROM users WHERE id = ?",
        )
        .get(userId);

      res.json({
        success: true,
        user: {
          ...updatedUser,
          is_email_public: Boolean(updatedUser?.is_email_public),
        },
      });
    } catch (error) {
      res.status(500).json({ error: "Failed to update profile settings" });
    }
  });

  router.post(
    "/api/profile/avatar",
    authenticateToken,
    (req, res, next) => {
      uploadAvatar(req, res, (error) => {
        if (error) return jsonError(res, error.code === "LIMIT_FILE_SIZE" ? 413 : 400, "Choose a JPEG, PNG, or WebP avatar under 5 MB.");
        next();
      });
    },
    async (req, res) => {
      const image = req.file;
      if (!image) {
        return res.status(400).json({ error: "No image provided" });
      }
      const ext = avatarExtension(image);
      if (!ext) {
        return jsonError(res, 400, "Choose a JPEG, PNG, or WebP avatar.");
      }
      const filename = randomUUID() + ext;
      const filePath = path.join(avatarDir, filename);
      const avatarUrl = avatarPrefix + filename;
      const previous = db.prepare("SELECT avatar_url FROM users WHERE id = ?").get(req.user.id);
      if (!previous) return jsonError(res, 404, "Profile not found.");
      try {
        await fs.promises.mkdir(avatarDir, { recursive: true });
        await fs.promises.writeFile(filePath, image.buffer, { flag: "wx" });
        const replaced = db.transaction(() => {
          const updatedUser = db.prepare("SELECT avatar_url FROM users WHERE id = ?").get(req.user.id);
          if (!updatedUser) return undefined;
          db.prepare("UPDATE users SET avatar_url = ? WHERE id = ?").run(avatarUrl, req.user.id);
          return updatedUser;
        })();
        if (!replaced) {
          await fs.promises.rm(filePath, { force: true });
          return jsonError(res, 404, "Profile not found.");
        }
        const old = replaced.avatar_url;
        if (old?.startsWith(avatarPrefix)) {
          const oldName = old.slice(avatarPrefix.length);
          if (oldName && !oldName.includes("/") && !oldName.includes("\\") && oldName !== "." && oldName !== "..") {
            await fs.promises.rm(path.join(avatarDir, oldName), { force: true }).catch(() => {});
          }
        }
        res.json({ success: true, avatar_url: avatarUrl });
      } catch (error) {
        await fs.promises.rm(filePath, { force: true }).catch(() => {});
        console.error("Avatar upload failed:", error.code ?? error.name);
        res.status(500).json({ error: "Failed to set avatar" });
      }
    },
  );

  router.post("/api/profile/banner", authenticateToken, (req, res, next) => {
    uploadBanner(req, res, (error) => {
      if (error) return jsonError(res, error.code === "LIMIT_FILE_SIZE" ? 413 : 400, "Choose a JPEG banner under 5 MB.");
      next();
    });
  }, async (req, res) => {
    const image = req.file;
    if (image?.mimetype !== "image/jpeg" || image.buffer.subarray(0, 3).toString("hex") !== "ffd8ff") {
      return jsonError(res, 400, "Choose a JPEG banner.");
    }
    const filename = randomUUID() + ".jpg";
    const filePath = path.join(bannerDir, filename);
    const bannerURL = bannerPrefix + filename;
    const previous = db.prepare("SELECT banner_url FROM users WHERE id = ?").get(req.user.id);
    if (!previous) return jsonError(res, 404, "Profile not found.");
    try {
      await fs.promises.mkdir(bannerDir, { recursive: true });
      await fs.promises.writeFile(filePath, image.buffer, { flag: "wx" });
      const replaced = db.transaction(() => {
        const updatedUser = db.prepare("SELECT banner_url FROM users WHERE id = ?").get(req.user.id);
        if (!updatedUser) return undefined;
        db.prepare("UPDATE users SET banner_url = ? WHERE id = ?").run(bannerURL, req.user.id);
        return updatedUser;
      })();
      if (!replaced) {
        await fs.promises.rm(filePath, { force: true });
        return jsonError(res, 404, "Profile not found.");
      }
      const old = replaced.banner_url;
      if (old?.startsWith(bannerPrefix) && /^[a-f0-9-]{36}\.jpg$/.test(old.slice(bannerPrefix.length))) {
        await fs.promises.rm(path.join(bannerDir, path.basename(old)), { force: true }).catch(() => {});
      }
      res.json({ bannerURL });
    } catch (error) {
      await fs.promises.rm(filePath, { force: true }).catch(() => {});
      console.error("Banner upload failed:", error.code ?? error.name);
      jsonError(res, 500, "Couldn’t save the banner.");
    }
  });

  return router;
}

module.exports = { createProfileRouter };
