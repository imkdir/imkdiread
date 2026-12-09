const express = require("express");
const { jsonError } = require("../utils/errorHelpers");
const { asNonEmptyString } = require("../utils/validators");

function createTagsRouter({ authorization, db }) {
  const { authenticateToken, requireAdmin } = authorization;
  const router = express.Router();

  router.get("/api/tags/search", authenticateToken, (req, res) => {
    try {
      const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
      const seen = new Map();
      const addTag = (raw) => {
        if (typeof raw !== "string") return;
        const name = raw.trim();
        if (!name || name.startsWith("genre:")) return;
        const key = name.toLowerCase();
        if (!seen.has(key)) seen.set(key, name);
      };

      for (const row of db.prepare("SELECT name FROM tags ORDER BY name ASC").all()) {
        addTag(row.name);
      }
      for (const row of db.prepare("SELECT metadata FROM library_work_memberships WHERE user_id = ? AND logical_work_id IS NULL").all(req.user.id)) {
        try {
          const parsed = JSON.parse(row.metadata);
          if (Array.isArray(parsed?.tags)) {
            for (const tag of parsed.tags) addTag(tag);
          }
        } catch {
          /* Ignore malformed metadata rows. */
        }
      }

      let tags = Array.from(seen.values());
      if (q) {
        tags = tags.filter((tag) => tag.toLowerCase().includes(q));
      }
      tags.sort((left, right) => {
        if (q) {
          const leftPrefix = left.toLowerCase().startsWith(q) ? 0 : 1;
          const rightPrefix = right.toLowerCase().startsWith(q) ? 0 : 1;
          if (leftPrefix !== rightPrefix) return leftPrefix - rightPrefix;
        }
        return left.localeCompare(right, undefined, { sensitivity: "base" });
      });

      return res.json({ tags: tags.slice(0, 500) });
    } catch (error) {
      return jsonError(res, 500, "Failed to search tags.");
    }
  });

  router.get("/api/tags", authenticateToken, requireAdmin, (req, res) => {
    try {
      const tags = db
        .prepare("SELECT name FROM tags")
        .all()
        .map((r) => r.name);
      res.json(tags);
    } catch (error) {
      console.error("fetch tags failed,", error);
      res.status(500).json({ error: "Failed to load tags" });
    }
  });

  router.post("/api/tags", authenticateToken, requireAdmin, (req, res) => {
    try {
      const newTag = asNonEmptyString(req.body?.newTag);
      if (!newTag) return jsonError(res, 400, "Tag name required.");

      const existing = db
        .prepare("SELECT id FROM tags WHERE name = ?")
        .get(newTag);
      if (existing) return jsonError(res, 400, "Tag already exists.");

      db.prepare("INSERT INTO tags (name) VALUES (?)").run(newTag);
      const tags = db
        .prepare("SELECT name FROM tags ORDER BY name")
        .all()
        .map((r) => r.name);
      res.json({ success: true, tags });
    } catch (error) {
      jsonError(res, 500, "Failed to add tag.");
    }
  });

  router.put(
    "/api/tags/:oldName",
    authenticateToken,
    requireAdmin,
    (req, res) => {
    try {
      const oldName = req.params.oldName;
      const newName = asNonEmptyString(req.body?.newName);
      if (!newName) return jsonError(res, 400, "New tag name required.");

      db.prepare("INSERT OR IGNORE INTO tags (name) VALUES (?)").run(newName);
      const newTagId = db
        .prepare("SELECT id FROM tags WHERE name = ?")
        .get(newName).id;
      const oldTag = db
        .prepare("SELECT id FROM tags WHERE name = ?")
        .get(oldName);
      if (!oldTag) return jsonError(res, 404, "Tag not found.");

      db.transaction(() => {
        for (const w of db
          .prepare("SELECT work_id FROM work_tags WHERE tag_id = ?")
          .all(oldTag.id)) {
          db.prepare(
            "INSERT OR IGNORE INTO work_tags (work_id, tag_id) VALUES (?, ?)",
          ).run(w.work_id, newTagId);
        }
        db.prepare("DELETE FROM work_tags WHERE tag_id = ?").run(oldTag.id);
        db.prepare("DELETE FROM tags WHERE id = ?").run(oldTag.id);
      })();

      res.json({ success: true, message: `Renamed ${oldName} to ${newName}.` });
    } catch (error) {
      jsonError(res, 500, "Failed to rename tag.");
    }
  });

  router.delete(
    "/api/tags/:name",
    authenticateToken,
    requireAdmin,
    (req, res) => {
    try {
      db.transaction(() => {
        const tag = db
          .prepare("SELECT id FROM tags WHERE name = ?")
          .get(req.params.name);
        if (tag) {
          db.prepare("DELETE FROM tags WHERE id = ?").run(tag.id);
        }
      })();
      res.json({ success: true });
    } catch (error) {
      jsonError(res, 500, "Failed to delete tag.");
    }
  });

  return router;
}

module.exports = { createTagsRouter };
