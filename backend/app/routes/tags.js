const express = require("express");
const { jsonError } = require("../utils/errorHelpers");
const { asNonEmptyString } = require("../utils/validators");
const { readWorkMetadataSnapshot } = require("../services/workMetadataSnapshot");

function createTagsRouter({ authorization, db, workService }) {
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

      const canonical = new Set();
      for (const row of db.prepare("SELECT name FROM tags ORDER BY name ASC").all()) {
        addTag(row.name);
        canonical.add(row.name.trim().toLowerCase());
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

      tags = tags.slice(0, 500);
      return res.json({ tags, catalogueTags: tags.filter(name => canonical.has(name.toLowerCase())) });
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

  const findTag = db.prepare("SELECT id, name FROM tags WHERE name = ?");
  const allTagNames = db.prepare("SELECT name FROM tags ORDER BY name COLLATE NOCASE, name");
  const changeTag = db.transaction((oldName, newName, witness) => {
    const old = findTag.get(oldName);
    if (!old) return { status: 404, error: "Genre not found." };
    if (newName !== null && newName !== old.name && allTagNames.all().some(
      row => row.name !== old.name && row.name.toLowerCase() === newName.toLowerCase(),
    )) return { status: 409, error: "That genre already exists." };

    const before = witness && readWorkMetadataSnapshot(db, workService, witness.id)?.version;
    if (newName === null) {
      // Foreign keys remove all work_tags links in the same transaction.
      db.prepare("DELETE FROM tags WHERE id = ?").run(old.id);
    } else if (old.name !== newName) {
      // The tag keeps its ID and its original position on every Work.
      db.prepare("UPDATE tags SET name = ? WHERE id = ?").run(newName, old.id);
    }
    const metadataVersion = before && before === witness.version
      ? { id: witness.id, before, after: readWorkMetadataSnapshot(db, workService, witness.id).version }
      : undefined;
    return { success: true, oldName: old.name, newName, metadataVersion };
  });

  function editGenre(req, res, newName) {
    const { workId, workVersion } = req.query;
    const witness = typeof workId === "string" && typeof workVersion === "string" && /^[a-f0-9]{64}$/.test(workVersion)
      ? { id: workId, version: workVersion } : undefined;
    try {
      const result = changeTag.immediate(req.params.name, newName, witness);
      return result.status ? jsonError(res, result.status, result.error) : res.json(result);
    } catch (error) {
      console.error("Failed to edit genre:", error);
      return jsonError(res, 500, newName === null ? "Failed to remove genre." : "Failed to rename genre.");
    }
  }

  router.put("/api/tags/:name", authenticateToken, requireAdmin, (req, res) => {
    const newName = asNonEmptyString(req.body?.newName);
    if (!newName || newName.length > 120 || /^genre:/i.test(newName)) return jsonError(res, 400, "Enter a genre name up to 120 characters.");
    return editGenre(req, res, newName);
  });

  router.delete("/api/tags/:name", authenticateToken, requireAdmin, (req, res) => editGenre(req, res, null));

  return router;
}

module.exports = { createTagsRouter };
