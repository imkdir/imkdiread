const express = require("express");
const { createPalaceSearchService } = require("../services/palaceSearchService");
const { suppliedGeminiKey } = require("../utils/geminiKey");
const { jsonError } = require("../utils/errorHelpers");

const modes = ["meaning", "keyword"];
const MAX_DAY_MS = 25 * 60 * 60 * 1000;
const MAX_CALENDAR_MS = 32 * 24 * 60 * 60 * 1000;

function utcBoundary(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

function validRange(start, end, limit) {
  return utcBoundary(start) && utcBoundary(end) && start < end && Date.parse(end) - Date.parse(start) <= limit;
}

function createPalaceSearchRouter({ authorization, db, openQueryCache }) {
  const router = express.Router();
  const { search, day, activity } = createPalaceSearchService({ db, openQueryCache });
  router.get("/api/palace/day", authorization.authenticateToken, (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const { start, end } = req.query;
    if (!validRange(start, end, MAX_DAY_MS)) {
      return jsonError(res, 400, "Provide a valid local day.");
    }
    try {
      return res.json(day({ owner: req.user.id, range: { start, end } }));
    } catch {
      return jsonError(res, 500, "Couldn’t load this day in Memory Palace.");
    }
  });
  router.get("/api/palace/calendar-activity", authorization.authenticateToken, (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const { start, end } = req.query;
    if (!validRange(start, end, MAX_CALENDAR_MS)) {
      return jsonError(res, 400, "Provide a valid calendar range of at most 32 days.");
    }
    try {
      return res.json(activity({ owner: req.user.id, range: { start, end } }));
    } catch {
      return jsonError(res, 500, "Couldn’t load calendar activity in Memory Palace.");
    }
  });
  router.post("/api/palace/search", authorization.authenticateToken, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const { query: raw, quotes: quoteMode, conversations: conversationMode, confirmed,
      quoteDateStart: start, quoteDateEnd: end } = req.body ?? {};
    const query = typeof raw === "string" ? raw.trim() : "";
    if (!query || query.length > 500 || Buffer.byteLength(query) > 2000) {
      return jsonError(res, 400, "Provide a search of at most 500 characters.");
    }
    const hasDate = start !== undefined || end !== undefined;
    const validConversationMode = hasDate ? conversationMode === "excluded" : modes.includes(conversationMode);
    if (!modes.includes(quoteMode) || !validConversationMode) {
      return jsonError(res, 400, "Specify how to search each collection.");
    }
    if (hasDate && (!utcBoundary(start) || !utcBoundary(end) || start >= end)) {
      return jsonError(res, 400, "Provide a valid date range to search quotes.");
    }
    const approved = [];
    if (quoteMode === "meaning") approved.push("quotes");
    if (conversationMode === "meaning") approved.push("conversations");
    const confirmations = confirmed === undefined ? [] : confirmed;
    if (!Array.isArray(confirmations) || confirmations.length !== approved.length ||
        !approved.every(corpus => confirmations.includes(corpus))) {
      return jsonError(res, 400, "Confirm each collection to search with Gemini first.");
    }
    const controller = new AbortController();
    const disconnect = () => controller.abort();
    res.once("close", disconnect);
    try {
      // A credential is not consent; only the explicitly confirmed
      // collections may use Gemini or stored vectors.
      const usesGemini = approved.length > 0;
      const apiKey = usesGemini ? suppliedGeminiKey(req) : undefined;
      if (usesGemini && !apiKey) return jsonError(res, 400, "Add your Gemini API key in Conversations settings to search by meaning.");
      const result = await search({ owner: req.user.id, query, quoteMode, conversationMode,
        range: hasDate ? { start, end } : undefined, apiKey, signal: controller.signal });
      if (!controller.signal.aborted) return res.json(result);
    } catch (error) {
      if (controller.signal.aborted) return;
      return jsonError(res, error.statusCode || 500, error.statusCode ? error.message : "Couldn’t search Memory Palace.");
    } finally {
      res.off("close", disconnect);
    }
  });
  return router;
}

module.exports = { createPalaceSearchRouter };
