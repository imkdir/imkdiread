const express = require("express");
const { createQuoteSearchService } = require("../services/quoteSearchService");
const { createConversationSearchService } = require("../services/conversationSearchService");
const { suppliedGeminiKey } = require("../utils/geminiKey");
const { jsonError } = require("../utils/errorHelpers");

function createQuoteSearchRouter({ authorization, db }) {
  const router = express.Router();
  const { authenticateToken } = authorization;
  router.post("/api/quotes/search", authenticateToken, handler(createQuoteSearchService({ db }), true, "quotes"));
  router.post("/api/conversations/search", authenticateToken,
    handler(createConversationSearchService({ db }), "conversation-messages", "conversations"));
  return router;
}

function handler(search, confirmation, subject) {
  return async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const query = typeof req.body?.query === "string" ? req.body.query.trim() : "";
    const mode = req.body?.mode ?? "meaning";
    if (!query || query.length > 500 || Buffer.byteLength(query) > 2000 || !["meaning", "keyword"].includes(mode)) {
      return jsonError(res, 400, "Provide a search of at most 500 characters.");
    }
    const controller = new AbortController();
    const disconnect = () => controller.abort();
    res.once("close", disconnect);
    try {
      const owner = req.user.id;
      // Keyword is the no-provider fallback, never an automatic retry after
      // an embedding error or an unconfirmed transmission of private text.
      if (mode === "keyword") return res.json({ status: "ready", matches: search.keywordSearch(owner, query) });
      if (req.body?.confirmed !== confirmation) return jsonError(res, 400, "Confirm searching with Gemini first.");
      const apiKey = suppliedGeminiKey(req);
      if (!apiKey) return jsonError(res, 400, "Add your Gemini API key in Conversations settings to search by meaning.");
      const result = await search.meaningSearch({ owner, query, apiKey, signal: controller.signal });
      if (!controller.signal.aborted) return res.json(result);
    } catch (error) {
      if (controller.signal.aborted) return;
      return jsonError(res, error.statusCode || 500, error.statusCode ? error.message : `Couldn’t search your ${subject}.`);
    } finally {
      res.off("close", disconnect);
    }
  };
}

module.exports = { createQuoteSearchRouter };
