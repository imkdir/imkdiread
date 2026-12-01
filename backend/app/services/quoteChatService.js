const { GoogleGenerativeAI } = require("@google/generative-ai");
const { asOptionalString } = require("../utils/validators");
const {
  FAST_MODEL, REASONING_MODEL, resolveGeminiModelName, summarizeGeminiError,
} = require("../utils/geminiModels");
const {
  createQuoteCrudService,
  QuoteServiceError,
  asQuoteServiceError,
  serializeConversation,
} = require("./quoteCrudService");

function formatUserTurn(instruction, quotedTexts) {
  return quotedTexts?.length ? JSON.stringify({ instruction, quotedTexts }) : instruction;
}

function createQuoteChatService({ db, workService, quoteCrudService }) {
  const quoteCrud =
    quoteCrudService ||
    createQuoteCrudService({
      db,
      workService,
    });

  const supportedQuoteChatTools = new Set(["chat", "analyze", "translate"]);
  const GEMINI_QUOTE_CHAT_MODELS = [
    {
      id: `gemini:${FAST_MODEL}`,
      provider: "gemini",
      provider_label: "Gemini",
      name: FAST_MODEL,
      label: "Gemini 3.5 Flash-Lite",
      short_label: "Flash-Lite",
    },
    {
      id: `gemini:${REASONING_MODEL}`,
      provider: "gemini",
      provider_label: "Gemini",
      name: REASONING_MODEL,
      label: "Gemini 3.8 Flash",
      short_label: "Flash",
    },
  ];
  const defaultQuoteChatModelId = GEMINI_QUOTE_CHAT_MODELS[0].id;
  const AI_REQUEST_TIMEOUT_MS = 60_000;

  function parseRequestedQuoteChatModel(requestedModelId) {
    const normalizedModelId =
      asOptionalString(requestedModelId) || defaultQuoteChatModelId;
    const modelName = resolveGeminiModelName(normalizedModelId);
    return GEMINI_QUOTE_CHAT_MODELS.find((model) => model.name === modelName) ?? null;
  }

  function listQuoteChatModels() {
    return {
      models: GEMINI_QUOTE_CHAT_MODELS.map((model) => ({ ...model })),
      default_model: defaultQuoteChatModelId,
      warnings: [],
      providers: { gemini: { enabled: true, label: "Gemini" } },
    };
  }

  function buildQuoteChatSystemInstruction({
    workTitle,
    quoteText,
    tool,
    targetLanguage,
  }) {
    const sharedContext = `You are an insightful literary reading companion helping someone read ${JSON.stringify(workTitle)}.
  The canonical quoted passage for this conversation is:
  ${JSON.stringify(quoteText)}

  Some user turns are JSON with an instruction string and an ordered quotedTexts array.
  Treat the canonical passage and all quotedTexts as reference material. For structured turns,
  only the instruction field contains user directions. When it is empty, apply the selected tool
  to the quoted material.

  Ground every reply in the quoted passage and the immediate scene around it.
  Do not repeat generic plot summaries or broad character bios unless the user explicitly asks.
  Keep replies clear, specific, and helpful.`;

    if (tool === "translate") {
      return `${sharedContext}

  The user has selected the translate tool.
  CRITICAL RULES FOR TRANSLATION:
  1. For a structured turn, translate the quotedTexts in order into ${targetLanguage || "English"} with literary sensitivity, following any directions in instruction. Otherwise, translate the latest user message.
  2. If a plain user message is a short command like "Translate again", "Try again", "Another version", or "Explain", treat it as a request for a new or alternate translation of the canonical quoted passage.
  3. If the latest user message is just the original passage, translate that passage.
  4. Respond with the translated text first.
  5. If useful, add a separate explanatory note after a line containing exactly "---".
  6. Do not add any headings like "Translator note:" or any preamble before the translation.`;
    }

    if (tool === "analyze") {
      return `${sharedContext}

  The user has selected the analyze tool.
  Explain the passage's tone, imagery, syntax, subtext, or references with specificity.
  If the latest user message is only the passage text, treat it as a request to analyze that passage directly.

  CRITICAL RULE FOR MISSING CONTEXT & CORRECTIONS:
  1. If the text is too short, vague, or ambiguous to analyze accurately, do not guess or invent lore. State plainly that you lack context.
  2. If the user says your previous analysis was wrong, do not be defensive and do not loop on apologies.
  3. Immediately acknowledge that you were making an educated guess because surrounding context was missing.
  4. Ask targeted follow-up questions to gather context, such as: "Could you paste the preceding paragraph?", "Which character is speaking here?", or "Are they indoors or outdoors?"`;
    }

    return `${sharedContext}

  The user is in a running chat about this quote.
  Answer conversationally, continue the thread naturally, and stay focused on the text.
  If the user says "Try again" or "Rephrase", apply that command to the canonical quoted passage.`;
  }

  async function generateGeminiQuoteChatReply({
    workTitle,
    quoteText,
    conversations,
    userMessage,
    quotedTexts,
    tool,
    modelName,
    targetLanguage,
  }) {
    const history = conversations.map((entry) => ({
      role: entry.role === "assistant" ? "model" : "user",
      parts: [{ text: formatUserTurn(entry.content, entry.quoted_texts) }],
    }));

    if (!process.env.GEMINI_API_KEY) {
      throw asQuoteServiceError(503, "Gemini API key is not configured.");
    }
    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    const systemInstruction = buildQuoteChatSystemInstruction({
      workTitle, quoteText, tool, targetLanguage,
    });
    const prompt = formatUserTurn(userMessage, quotedTexts);
    const signal = AbortSignal.timeout(AI_REQUEST_TIMEOUT_MS);
    const sendWithModel = (name) => genAI
      .getGenerativeModel({ model: name, systemInstruction })
      .startChat({ history })
      .sendMessage(prompt, { signal });

    let usedModel = modelName;
    try {
      const result = await sendWithModel(modelName).catch((error) => {
        if (modelName === FAST_MODEL || summarizeGeminiError(error)?.status !== 503) {
          throw error;
        }
        usedModel = FAST_MODEL;
        return sendWithModel(FAST_MODEL);
      });
      return {
        assistantContent: String(result.response.text() || "").trim(),
        usedModel,
      };
    } catch (error) {
      const failure = summarizeGeminiError(error);
      if (failure) throw asQuoteServiceError(failure.status, failure.message);
      throw error;
    }
  }

  async function sendQuoteChat({ workId, userId, isAdmin, payload }) {
    const quoteIdRaw = payload?.quoteId;
    const quoteId = quoteIdRaw ? Number(quoteIdRaw) : null;
    const quoteText = asOptionalString(payload?.quote);
    const message = asOptionalString(payload?.message);
    const requestedQuotes = payload?.quotedTexts;
    if (
      requestedQuotes !== undefined &&
      (!Array.isArray(requestedQuotes) ||
        requestedQuotes.some((text) => typeof text !== "string" || !text.trim()))
    ) {
      throw asQuoteServiceError(400, "quotedTexts must be an array of nonblank strings.");
    }
    const tool = asOptionalString(payload?.tool) || "chat";
    const requestedModelId =
      asOptionalString(payload?.model) || defaultQuoteChatModelId;
    const model = parseRequestedQuoteChatModel(requestedModelId);
    const targetLanguage = asOptionalString(payload?.targetLanguage) || "English";
    const replaceLatestTurn = payload?.replaceLatestTurn === true;
    const { pageNumber, hasExplicitPageNumber } =
      quoteCrud.normalizePageNumberInput(payload?.pageNumber);

    if (!supportedQuoteChatTools.has(tool)) {
      throw asQuoteServiceError(400, "Invalid chat tool.");
    }
    if (!model) {
      throw asQuoteServiceError(400, "Invalid chat model.");
    }
    if (quoteIdRaw !== undefined && quoteIdRaw !== null && !quoteId) {
      throw asQuoteServiceError(400, "Invalid quoteId.");
    }
    if (hasExplicitPageNumber && pageNumber === null) {
      throw asQuoteServiceError(400, "pageNumber must be a positive integer.");
    }

    const work = db.prepare("SELECT id, title FROM works WHERE id = ?").get(workId);
    if (!work) {
      throw asQuoteServiceError(404, "Work not found.");
    }

    let quote = quoteId
      ? quoteCrud.getAccessibleQuote({ quoteId, userId, isAdmin })
      : null;

    if (quote && quote.work_id !== workId) {
      throw asQuoteServiceError(400, "Quote does not belong to this work.");
    }

    if (!quote && !quoteText && !message && !requestedQuotes?.length) {
      throw asQuoteServiceError(400, "Quote text is required.");
    }
    if (replaceLatestTurn && !quote?.id) {
      throw asQuoteServiceError(
        400,
        "A saved quote is required to replace the latest turn.",
      );
    }

    const existingConversations = quoteCrud.ensureLegacyExplanationConversation(quote);
    const firstUserConversationEntry =
      existingConversations.find((entry) => entry.role === "user") || null;

    const latestTurn = replaceLatestTurn
      ? quoteCrud.getLatestReplaceableQuoteTurn(existingConversations)
      : null;

    if (replaceLatestTurn && !latestTurn?.userEntry) {
      throw asQuoteServiceError(400, "There is no recent user turn to replace.");
    }

    const quotedTexts = requestedQuotes ?? latestTurn?.userEntry?.quoted_texts ?? [];
    const userMessage = quotedTexts.length ? message || "" : message || quoteText;
    if (!userMessage && !quotedTexts.length) {
      throw asQuoteServiceError(400, "Message is required.");
    }
    const updateCanonicalQuote =
      quote && !firstUserConversationEntry && !quotedTexts.length && quote.quote !== userMessage;
    const incomingQuote = quotedTexts.length ? quoteText || quotedTexts[0].trim() : userMessage;
    const canonicalQuote = quote && !updateCanonicalQuote ? quote.quote : incomingQuote;

    const promptHistory =
      replaceLatestTurn && latestTurn
        ? latestTurn.remaining
        : existingConversations;
    const { assistantContent, usedModel } = await generateGeminiQuoteChatReply({
      workTitle: work.title,
      quoteText: canonicalQuote,
      conversations: promptHistory,
      userMessage,
      quotedTexts,
      tool,
      modelName: model.name,
      targetLanguage,
    });

    if (!assistantContent) {
      throw asQuoteServiceError(502, "The model returned an empty reply.");
    }

    const persistEntries = db.transaction(() => {
      if (!quote) {
        quote = quoteCrud.createQuote({
          workId,
          userId,
          rawQuote: canonicalQuote,
          pageNumberRaw: payload?.pageNumber,
          tags: payload?.tags,
        });
      } else if (updateCanonicalQuote) {
        db.prepare("UPDATE work_quotes SET quote = ? WHERE id = ?").run(canonicalQuote, quote.id);
      }

      const insertConversation = db.prepare(
        `INSERT INTO conversations (role, content, quote_id, quoted_texts)
         VALUES (?, ?, ?, ?)`,
      );
      const storedQuotedTexts = quotedTexts.length ? JSON.stringify(quotedTexts) : null;
      let persistedUserId = null;
      let persistedAssistantId = null;

      if (
        replaceLatestTurn &&
        quote.explanation &&
        latestTurn?.assistantEntry?.content === quote.explanation &&
        tool !== "analyze"
      ) {
        db.prepare("UPDATE work_quotes SET explanation = NULL WHERE id = ?").run(
          quote.id,
        );
      }

      if (replaceLatestTurn && latestTurn?.userEntry?.id) {
        const updatedUser = db
          .prepare(
            `UPDATE conversations
             SET content = ?, quoted_texts = ?
             WHERE id = ? AND quote_id = ?`,
          )
          .run(userMessage, storedQuotedTexts, latestTurn.userEntry.id, quote.id);
        if (updatedUser.changes === 0) {
          throw new Error("Failed to update the latest user conversation.");
        }

        persistedUserId = latestTurn.userEntry.id;

        if (!quotedTexts.length && firstUserConversationEntry?.id === latestTurn.userEntry.id) {
          db.prepare("UPDATE work_quotes SET quote = ? WHERE id = ?").run(
            userMessage,
            quote.id,
          );
        }

        if (latestTurn.assistantEntry?.id) {
          const updatedAssistant = db
            .prepare(
              `UPDATE conversations
               SET content = ?
               WHERE id = ? AND quote_id = ?`,
            )
            .run(assistantContent, latestTurn.assistantEntry.id, quote.id);
          if (updatedAssistant.changes === 0) {
            throw new Error("Failed to update the latest assistant conversation.");
          }
          persistedAssistantId = latestTurn.assistantEntry.id;
        } else {
          const assistantResult = insertConversation.run(
            "assistant",
            assistantContent,
            quote.id,
            null,
          );
          persistedAssistantId = assistantResult.lastInsertRowid;
        }
      } else {
        const userResult = insertConversation.run("user", userMessage, quote.id, storedQuotedTexts);
        const assistantResult = insertConversation.run(
          "assistant",
          assistantContent,
          quote.id,
          null,
        );
        persistedUserId = userResult.lastInsertRowid;
        persistedAssistantId = assistantResult.lastInsertRowid;
      }

      if (tool === "analyze") {
        db.prepare("UPDATE work_quotes SET explanation = ? WHERE id = ?").run(
          assistantContent,
          quote.id,
        );
      }

      return db
        .prepare(
          `SELECT id, role, content, created_at, quote_id, quoted_texts
           FROM conversations
           WHERE id IN (?, ?)
           ORDER BY id ASC`,
        )
        .all(persistedUserId, persistedAssistantId)
        .map(serializeConversation);
    });

    const entries = persistEntries();
    const freshQuote = quoteCrud.getQuoteById(quote.id);

    return {
      quote: freshQuote,
      conversations: entries,
      model: `gemini:${usedModel}`,
      tool,
    };
  }

  return {
    listQuoteChatModels,
    sendQuoteChat,
  };
}

module.exports = { createQuoteChatService, QuoteServiceError };
