const { authenticateToken } = require("../middleware/auth");
const { jsonError } = require("../utils/errorHelpers");
const {
  createQuoteCrudService,
  QuoteServiceError,
} = require("../services/quoteCrudService");
const {
  createQuoteChatService,
} = require("../services/quoteChatService");

function registerWorkQuoteRoutes({ router, db, workService }) {
  const quoteCrudService = createQuoteCrudService({ db, workService });
  const quoteChatService = createQuoteChatService({
    db,
    workService,
    quoteCrudService,
  });

  router.get("/api/quote-chat/prompts", authenticateToken, (req, res) => {
    const prompts = db.prepare("SELECT id, title, brief, prompt FROM quote_prompts WHERE user_id = ? ORDER BY id DESC")
      .all(req.user.id);
    res.json({ success: true, prompts });
  });

  router.post("/api/quote-chat/prompts", authenticateToken, (req, res) => {
    const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
    const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
    const brief = typeof req.body?.brief === "string" ? req.body.brief.trim().slice(0, 400) : null;
    if (!title || title.length > 100 || !prompt || prompt.length > 8000) {
      return jsonError(res, 400, "Provide a short title and a reusable prompt.");
    }
    const saved = db.prepare(`INSERT INTO quote_prompts (user_id, title, brief, prompt)
      VALUES (?, ?, ?, ?) ON CONFLICT(user_id, prompt) DO UPDATE SET
        title = excluded.title, brief = coalesce(excluded.brief, quote_prompts.brief)
      RETURNING id, title, brief, prompt`).get(req.user.id, title, brief || null, prompt);
    res.json({ success: true, prompt: saved });
  });

  router.get("/api/works/:id/quotes", authenticateToken, (req, res) => {
    try {
      return res.json({ quotes: quoteCrudService.listPersonalQuotes(req.params.id, req.user.id) });
    } catch (error) {
      if (error instanceof QuoteServiceError) return jsonError(res, error.statusCode, error.message);
      throw error;
    }
  });

  router.post("/api/works/:id/quotes/import", authenticateToken, (req, res) => {
    const { quotes } = req.body ?? {};
    if (!Array.isArray(quotes) || !quotes.length || quotes.length > 50 || quotes.some((quote) =>
      !quote || typeof quote.text !== "string" || !quote.text.trim() ||
      typeof quote.id !== "string" || !/^[a-f0-9-]{36}$/i.test(quote.id))) {
      return jsonError(res, 400, "Supply up to 50 local quotes.");
    }
    try {
      quoteCrudService.importPersonalQuotes(req.params.id, req.user.id, quotes);
      return res.json({ success: true });
    } catch (error) {
      if (error instanceof QuoteServiceError) return jsonError(res, error.statusCode, error.message);
      throw error;
    }
  });

  router.post("/api/works/:id/quotes", authenticateToken, (req, res) => {
    try {
      const savedQuote = quoteCrudService.createQuote({
        workId: req.params.id,
        userId: req.user.id,
        rawQuote: req.body?.quote,
        pageNumberRaw: req.body?.pageNumber,
        explanation: req.body?.explanation,
        tags: req.body?.tags,
      });

      res.json({ success: true, quote: savedQuote });
    } catch (error) {
      if (error instanceof QuoteServiceError || error?.statusCode) {
        return jsonError(res, error.statusCode, error.message);
      }
      console.error("Failed to add quote:", error);
      res
        .status(500)
        .json({ error: error?.message || "Failed to add quote" });
    }
  });

  router.put("/api/quotes/:id", authenticateToken, (req, res) => {
    try {
      const updatedQuote = quoteCrudService.updateQuote({
        quoteId: req.params.id,
        userId: req.user.id,
        isAdmin: req.user.role === "admin",
        quote: req.body?.quote,
        explanation: req.body?.explanation,
        pageNumberRaw: req.body?.pageNumber,
        tags: req.body?.tags,
      });

      res.json({ success: true, quote: updatedQuote });
    } catch (error) {
      if (error instanceof QuoteServiceError || error?.statusCode) {
        return jsonError(res, error.statusCode, error.message);
      }
      res.status(500).json({ error: "Failed to update quote" });
    }
  });

  router.delete("/api/quotes/:id", authenticateToken, (req, res) => {
    try {
      quoteCrudService.deleteQuote({
        quoteId: req.params.id,
        userId: req.user.id,
        isAdmin: req.user.role === "admin",
      });

      res.json({ success: true });
    } catch (error) {
      if (error instanceof QuoteServiceError || error?.statusCode) {
        return jsonError(res, error.statusCode, error.message);
      }
      res.status(500).json({ error: "Failed to delete quote" });
    }
  });

  router.get("/api/quotes/:id/chat", authenticateToken, (req, res) => {
    try {
      const quoteChat = quoteCrudService.getQuoteChat({ quoteId: req.params.id, userId: req.user.id });
      res.json({ success: true, ...quoteChat });
    } catch (error) {
      if (error instanceof QuoteServiceError || error?.statusCode) {
        return jsonError(res, error.statusCode, error.message);
      }
      console.error("Failed to load quote chat:", error);
      res.status(500).json({ error: "Failed to load quote chat." });
    }
  });

  router.delete("/api/quotes/:id/chat", authenticateToken, (req, res) => {
    try {
      quoteCrudService.clearQuoteChat({
        quoteId: req.params.id,
        userId: req.user.id,
        isAdmin: req.user.role === "admin",
      });

      res.json({ success: true });
    } catch (error) {
      if (error instanceof QuoteServiceError || error?.statusCode) {
        return jsonError(res, error.statusCode, error.message);
      }
      console.error("Failed to clear quote chat:", error);
      res.status(500).json({ error: "Failed to clear quote chat." });
    }
  });

  router.get("/api/quote-chat/models", authenticateToken, async (_req, res) => {
    try {
      const modelCatalog = await quoteChatService.listQuoteChatModels();
      res.json({ success: true, ...modelCatalog });
    } catch (error) {
      console.error("Failed to load quote chat models:", error);
      res.status(500).json({ error: "Failed to load quote chat models." });
    }
  });

  router.post(
    "/api/works/:id/quotes/chat",
    authenticateToken,
    async (req, res) => {
      try {
        const result = await quoteChatService.sendQuoteChat({
          workId: req.params.id,
          userId: req.user.id,
          isAdmin: req.user.role === "admin",
          payload: req.body,
        });

        res.json({ success: true, ...result });
      } catch (error) {
        if (error instanceof QuoteServiceError && error.chatIssue) {
          return res.status(error.statusCode).json({ error: error.message, issue: error.chatIssue });
        }
        if (error instanceof QuoteServiceError || error?.statusCode) {
          return jsonError(res, error.statusCode, error.message);
        }
        console.error("Quote chat failed:", error);
        res.status(500).json({ error: "Failed to continue quote chat." });
      }
    },
  );
}

module.exports = { registerWorkQuoteRoutes };
