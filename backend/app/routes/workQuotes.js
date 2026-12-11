const { jsonError } = require("../utils/errorHelpers");
const {
  createQuoteCrudService,
  QuoteServiceError,
} = require("../services/quoteCrudService");
const {
  createQuoteChatService,
} = require("../services/quoteChatService");

const { createReaderSourceAdmission } = require("../services/readerSourceAdmission");
const { createWorkConversationService } = require("../services/workConversationService");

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
  // Treat provider credentials as opaque tokens. In particular, the newer
  // Google authorization keys contain a period. Reject only unsafe header
  // values (including combined duplicate headers) and excessive length.
  if (key.length > 2048 || !/^[\x21-\x7e]+$/.test(key) || key.includes(",")) {
    throw Object.assign(new Error("Invalid Gemini API key format."), { statusCode: 400 });
  }
  return key;
}

function registerWorkQuoteRoutes({ router, db, workService, authorization }) {
  const { authenticateToken, isAdministrator } = authorization;
  const quoteCrudService = createQuoteCrudService({ db, workService });
  const sourceAdmission = createReaderSourceAdmission({ db, workService });
  const workConversationService = createWorkConversationService({ db, sourceAdmission });
  const quoteChatService = createQuoteChatService({
    db,
    workService,
    sourceAdmission,
    workConversationService,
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

  router.get("/api/works/:id/conversations", authenticateToken, (req, res) => {
    try {
      const conversations = workConversationService.listWorkConversations(req.params.id, req.user.id);
      return res.set("Cache-Control", "private, no-store").json({ conversations });
    } catch (error) {
      if (error instanceof QuoteServiceError) return jsonError(res, error.statusCode, error.message);
      throw error;
    }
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
        requestId: req.body?.requestId,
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
        isAdmin: isAdministrator(req.user),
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
      const conversationRetained = quoteCrudService.deleteQuote({
        quoteId: req.params.id,
        userId: req.user.id,
        isAdmin: isAdministrator(req.user),
      });

      res.json({ success: true, conversationRetained });
    } catch (error) {
      if (error instanceof QuoteServiceError || error?.statusCode) {
        return jsonError(res, error.statusCode, error.message);
      }
      res.status(500).json({ error: "Failed to delete quote" });
    }
  });

  router.get("/api/quotes/:id", authenticateToken, (req, res) => {
    try {
      const quote = quoteCrudService.getQuoteResource({ quoteId: req.params.id, userId: req.user.id });
      res.json({ success: true, quote });
    } catch (error) {
      if (error instanceof QuoteServiceError || error?.statusCode) return jsonError(res, error.statusCode, error.message);
      console.error("Failed to load quote:", error);
      res.status(500).json({ error: "Failed to load quote." });
    }
  });

  router.get("/api/conversations/:id", authenticateToken, (req, res) => {
    try {
      const quoteChat = workConversationService.getConversation({ quoteId: req.params.id, userId: req.user.id });
      res.set("Cache-Control", "private, no-store").json({ success: true, ...quoteChat });
    } catch (error) {
      if (error instanceof QuoteServiceError || error?.statusCode) {
        return jsonError(res, error.statusCode, error.message);
      }
      console.error("Failed to load quote chat:", error);
      res.status(500).json({ error: "Failed to load quote chat." });
    }
  });

  router.put("/api/conversations/:id/title", authenticateToken, (req, res) => {
    const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
    const expected = req.body?.expected;
    if (!title || title.length > 160 || (typeof expected !== "string" || !expected || expected.length > 160))
      return jsonError(res, 400, "Provide a conversation title of up to 160 characters.");
    try { return res.json({ success: true, title: workConversationService.renameConversation(req.params.id, req.user.id, title, expected) }); }
    catch (error) { if (error instanceof QuoteServiceError) return jsonError(res, error.statusCode, error.message); throw error; }
  });

  router.delete("/api/conversations/:id", authenticateToken, (req, res) => {
    try {
      const quoteRetained = workConversationService.deleteConversation({
        quoteId: req.params.id,
        userId: req.user.id,
        isAdmin: isAdministrator(req.user),
      });

      res.json({ success: true, quoteRetained });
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
    const fail = (status, code, message) => res.status(status).json({ error: message, code });
    try {
      const key = suppliedGeminiKey(req);
      if (!key) return fail(400, "key_missing", "The API key did not reach Plato’s server.");
      const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", {
        headers: { "x-goog-api-key": key }, redirect: "error", signal: AbortSignal.timeout(10000),
      });
      if (response.ok) {
        await response.body?.cancel();
        return res.json({ success: true });
      }
      // Never return or log the provider body: it may contain request metadata.
      // Only fixed, actionable classifications leave this endpoint.
      const body = await response.json().catch(() => null);
      const providerError = body?.error;
      const details = Array.isArray(providerError?.details) ? providerError.details : [];
      const reasons = details.map(detail => String(detail?.reason ?? "")).join(" ");
      const message = typeof providerError?.message === "string" ? providerError.message : "";
      if (response.status === 429) return fail(429, "quota", "Your Google AI Studio project has reached its request limit. Try again later.");
      if (/FREE_TIER_VERIFICATION_REQUIRED/i.test(reasons) || /project verification|verify your project/i.test(message)) {
        return fail(422, "verification", "Verify your project in Google AI Studio, then try again.");
      }
      if (/LOCATION_POLICY/i.test(reasons) || /user location|location is not supported|region is not supported/i.test(message)) {
        return fail(422, "region", "Google rejected the request from Plato’s server region. Check Gemini API regional availability.");
      }
      if (/BILLING_DISABLED|BILLING_NOT_ENABLED/i.test(reasons) || response.status === 402 || /billing|free tier is not available/i.test(message)) {
        return fail(422, "billing", "Google reports a billing or free-tier restriction for this project. Check Google AI Studio.");
      }
      if (/API_KEY_INVALID|API_KEY_EXPIRED/i.test(reasons) || /api key not valid|invalid api key|api key expired/i.test(message)) {
        return fail(422, "key_rejected", "Google rejected this API key. Check or recreate it in Google AI Studio.");
      }
      if ([400, 401, 403].includes(response.status) && providerError) {
        return fail(422, "project_access", "Google denied access. Check the key, API restrictions and project permissions in Google AI Studio.");
      }
      return fail(503, "provider_unavailable", "Google’s key validation service is unavailable. Try again later.");
    } catch (error) {
      if (error?.statusCode === 400) return fail(400, "key_format", "The key contains unsupported whitespace or header characters, or is too long.");
      return fail(503, "provider_unavailable", "Plato could not reach Google to validate the key. Try again later.");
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

  router.get("/api/quote-chat/receipts/:requestId", authenticateToken, (req, res) => {
    const { requestId } = req.params;
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId)) return jsonError(res, 400, "Invalid request ID.");
    return res.json({ requestId, ...quoteChatService.conversationReceiptStatus(req.user.id, requestId) });
  });

  router.get("/api/quote-chat/progress/:requestId", authenticateToken, (req, res) => {
    res.set("Cache-Control", "no-store");
    // The progress map is request- and account-scoped; no provider credentials or text.
    res.json({ stage: quoteChatService.getRequestProgress(req.user.id, req.params.requestId) });
  });

  router.post(
    "/api/works/:id/conversations/chat",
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
          isAdmin: isAdministrator(req.user),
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
