const { authenticateToken } = require("../middleware/auth");
const { jsonError } = require("../utils/errorHelpers");
const {
  createQuoteCrudService,
  QuoteServiceError,
} = require("../services/quoteCrudService");
const {
  createQuoteChatService,
} = require("../services/quoteChatService");

function readToolFields(body) {
  return {
    title: typeof body?.title === "string" ? body.title.trim() : "",
    prompt: typeof body?.prompt === "string" ? body.prompt.trim() : "",
  };
}

function validToolFields(title, prompt) {
  return title.length > 0 && title.length <= 100 && prompt.length > 0 && prompt.length <= 8000;
}

function validExpectedTool(expected) {
  return expected === undefined || (expected && typeof expected.title === "string" &&
    typeof expected.prompt === "string" && (expected.source_prompt == null || typeof expected.source_prompt === "string"));
}

// Never place user credentials in payloads, URLs, logs or persistence.
function suppliedGeminiKey(req) {
  const key = req.get("X-Gemini-Api-Key");
  if (key === undefined) return undefined;
  if (!/^[A-Za-z0-9_-]{10,256}$/.test(key)) throw Object.assign(new Error("Invalid Gemini API key."), { statusCode: 400 });
  return key;
}

function registerWorkQuoteRoutes({ router, db, workService }) {
  const quoteCrudService = createQuoteCrudService({ db, workService });
  const quoteChatService = createQuoteChatService({
    db,
    workService,
    quoteCrudService,
  });

  router.get("/api/quote-chat/prompts", authenticateToken, (req, res) => {
    const prompts = db.prepare("SELECT id, title, brief, prompt, source_prompt FROM quote_prompts WHERE user_id = ? ORDER BY id DESC")
      .all(req.user.id);
    res.json({ success: true, prompts });
  });

  router.post("/api/quote-chat/prompts", authenticateToken, (req, res) => {
    const { title, prompt } = readToolFields(req.body);
    const brief = typeof req.body?.brief === "string" ? req.body.brief.trim().slice(0, 400) : null;
    if (!validToolFields(title, prompt)) {
      return jsonError(res, 400, "Provide a short title and a reusable prompt.");
    }
    const sourcePrompt = typeof req.body?.source_prompt === "string" ? req.body.source_prompt.trim() : null;
    if (sourcePrompt !== null && (!sourcePrompt || sourcePrompt.length > 8000)) {
      return jsonError(res, 400, "The original tool prompt is invalid.");
    }
    const original = sourcePrompt ?? prompt;
    const inserted = db.prepare(`INSERT INTO quote_prompts (user_id, title, brief, prompt, source_prompt)
      SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (
        SELECT 1 FROM quote_prompts WHERE user_id = ? AND coalesce(source_prompt, prompt) = ?
      ) ON CONFLICT(user_id, prompt) DO NOTHING RETURNING id, title, brief, prompt, source_prompt`)
      .get(req.user.id, title, brief || null, prompt, sourcePrompt, req.user.id, original);
    const saved = inserted ?? db.prepare(`SELECT id, title, brief, prompt, source_prompt FROM quote_prompts
      WHERE user_id = ? AND (source_prompt = ? OR prompt = ?)
      ORDER BY (source_prompt = ?) DESC LIMIT 1`).get(req.user.id, original, original, original);
    if (!saved || (sourcePrompt !== null && (saved.title !== title || saved.prompt !== prompt))) {
      return jsonError(res, 409, "A tool has already been saved for this suggestion or prompt.");
    }
    res.json({ success: true, prompt: saved });
  });

  router.put("/api/quote-chat/prompts/:id", authenticateToken, (req, res) => {
    const { title, prompt } = readToolFields(req.body);
    if (!validToolFields(title, prompt)) {
      return jsonError(res, 400, "Provide a short title and a reusable prompt.");
    }
    const expected = req.body?.expected;
    if (!validExpectedTool(expected)) return jsonError(res, 400, "Invalid tool revision.");
    try {
      const saved = db.prepare(`UPDATE quote_prompts
        SET title = ?, source_prompt = coalesce(source_prompt, prompt), prompt = ?
        WHERE id = ? AND user_id = ? AND (? = 0 OR (title = ? AND prompt = ? AND source_prompt IS ?))
        RETURNING id, title, brief, prompt, source_prompt`)
        .get(title, prompt, req.params.id, req.user.id, expected ? 1 : 0,
          expected?.title ?? null, expected?.prompt ?? null, expected?.source_prompt ?? null);
      if (!saved) return expected ? jsonError(res, 409, "The saved tool changed or was removed. Reopen its editor to review the latest version.") : jsonError(res, 404, "Tool not found.");
      return res.json({ success: true, prompt: saved });
    } catch (error) {
      if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
        return jsonError(res, 409, "You already have a tool with this prompt.");
      }
      throw error;
    }
  });

  router.delete("/api/quote-chat/prompts/:id", authenticateToken, (req, res) => {
    const expected = req.body?.expected;
    if (!validExpectedTool(expected)) return jsonError(res, 400, "Invalid tool revision.");
    const { changes } = db.prepare(`DELETE FROM quote_prompts WHERE id = ? AND user_id = ?
      AND (? = 0 OR (title = ? AND prompt = ? AND source_prompt IS ?))`)
      .run(req.params.id, req.user.id, expected ? 1 : 0,
        expected?.title ?? null, expected?.prompt ?? null, expected?.source_prompt ?? null);
    if (!changes) return expected ? jsonError(res, 409, "The saved tool changed or was removed. Review the latest version before removing it.") : jsonError(res, 404, "Tool not found.");
    return res.json({ success: true });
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
        sourcePdf: req.body?.sourcePdf,
        sourceAssociationId: req.body?.sourceAssociationId,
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

  router.post("/api/quote-chat/validate-key", authenticateToken, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const key = suppliedGeminiKey(req);
      if (!key) return jsonError(res, 400, "A Gemini API key is required.");
      const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", {
        headers: { "x-goog-api-key": key }, redirect: "error", signal: AbortSignal.timeout(10000),
      });
      await response.body?.cancel();
      if (response.ok) return res.json({ success: true });
      if (response.status === 429) return jsonError(res, 429, "Your Google AI Studio project request limit was reached.");
      if ([400, 401, 402, 403].includes(response.status)) return jsonError(res, 422, "Google rejected the key or project.");
      return jsonError(res, 503, "Could not validate the key.");
    } catch (error) {
      return jsonError(res, error?.statusCode === 400 ? 400 : 503, "Could not validate the key.");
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
      const controller = new AbortController();
      const disconnect = () => {
        if (!res.writableEnded) controller.abort();
      };
      res.once("close", disconnect);
      let userGeminiKey;
      try {
        userGeminiKey = suppliedGeminiKey(req);
        const result = await quoteChatService.sendQuoteChat({
          userGeminiKey,
          workId: req.params.id,
          userId: req.user.id,
          isAdmin: req.user.role === "admin",
          payload: req.body,
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;
        res.json({ success: true, ...result });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof QuoteServiceError && error.chatIssue) {
          return res.status(error.statusCode).json({ error: error.message, issue: error.chatIssue });
        }
        if (error instanceof QuoteServiceError || error?.statusCode) {
          return jsonError(res, error.statusCode, error.message);
        }
        // Provider errors may contain request metadata; never log a BYOK error object.
        if (!userGeminiKey) console.error("Quote chat failed:", error);
        else console.error("Quote chat failed for a user-supplied Gemini key.");
        res.status(500).json({ error: "Failed to continue quote chat." });
      } finally {
        res.off("close", disconnect);
      }
    },
  );
}

module.exports = { registerWorkQuoteRoutes };
