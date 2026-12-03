import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../components/AuthContext";
import { isPersonalWorkId } from "../services/personalCatalogue";
import {
  ConversationRequestError,
  DEFAULT_QUOTE_CHAT_MODELS,
  fetchQuoteChat,
  fetchQuoteChatModels,
  sendQuoteChatMessage,
  type ConversationIssue,
  type QuoteChatModel,
  type QuoteChatModelOption,
  type QuoteChatRequest,
  type ThinkingLevel,
} from "../services/quoteConversationService";
import type { ConversationMessage, Quote } from "../types";
import { request } from "../utils/APIClient";
import { getDraftText, type ConversationDraft } from "../utils/conversationDraft";
import type { ReusablePrompt, SavedPrompt } from "../utils/conversationPrompts";
import {
  applyOptimisticTurnReplacement,
  applyResolvedTurnReplacement,
  createConversationMetaMessage,
  getLatestConversationEntry,
  getLatestConversationEntryId,
  getLatestConversationTurn,
  mergeTrailingMetaMessage,
} from "../utils/conversationTurns";

const DEFAULT_QUOTE_CHAT_MODEL = DEFAULT_QUOTE_CHAT_MODELS[0].id;

function normalizeConversationText(content: string) {
  return String(content || "").trim();
}

export interface UserConversationTurn {
  userMessage: string;
  quotedTexts: string[];
}

export interface FailedConversationTurn extends UserConversationTurn {
  issue: ConversationIssue;
  replaceLatestTurn: boolean;
  request: QuoteChatRequest;
}

export interface UseQuoteConversationOptions {
  isOpen?: boolean;
  workId: string;
  quote?: Quote | null;
  selectedQuoteId?: number | null;
  initialQuoteText?: string;
  forceScrollToBottomOnOpen?: boolean;
  readOnly?: boolean;
  onRefresh?: () => void;
}

export function useQuoteConversation({
  isOpen = true,
  workId,
  quote,
  selectedQuoteId,
  initialQuoteText = "",
  forceScrollToBottomOnOpen = true,
  readOnly = false,
  onRefresh,
}: UseQuoteConversationOptions) {
  const { user } = useAuth();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const composerAreaRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLDivElement | null>(null);
  const replyRefs = useRef(new Map<number, HTMLDivElement | null>());
  const nextClientMessageIdRef = useRef(-1);
  const lastSeenReplyIdRef = useRef(0);
  const pendingScrollBehaviorRef = useRef<ScrollBehavior | null>(null);
  const pendingUnreadCheckRef = useRef(false);
  const didForceScrollOnOpenRef = useRef(false);
  const isSendInFlightRef = useRef(false);
  const sessionRef = useRef<AbortController | null>(null);
  const initialQuoteId = selectedQuoteId ?? quote?.id;
  const quoteIdRef = useRef(initialQuoteId);
  const initialScrollPolicy = useRef(forceScrollToBottomOnOpen);
  const promptMutationRevision = useRef(0);
  const requestIdempotencyRef = useRef(false);
  const promptChanges = useRef(new Map<number, { revision: number; prompt: SavedPrompt | null }>());
  const revisionRef = useRef<string | undefined>(undefined);
  const historyReadyRef = useRef(!initialQuoteId);
  const [historyReload, setHistoryReload] = useState(0);
  const [historyError, setHistoryError] = useState<string | null>(null);

  useLayoutEffect(() => {
    const session = new AbortController();
    sessionRef.current = session;
    return () => {
      session.abort();
      sessionRef.current = null;
    };
  }, []);

  const [activeQuote, setActiveQuote] = useState<Quote | null>(quote || null);
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [composer, setComposer] = useState<ConversationDraft>(() => !initialQuoteId && initialQuoteText ? [initialQuoteText] : []);
  const [quotedTexts, setQuotedTexts] = useState<string[]>([]);
  const [areQuotedTextsExpanded, setAreQuotedTextsExpanded] = useState(false);
  const [pendingUserMessage, setPendingUserMessage] = useState<UserConversationTurn | null>(null);
  const [failedTurn, setFailedTurn] = useState<FailedConversationTurn | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<number | null>(null);
  const [editingDraft, setEditingDraft] = useState("");
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel>();
  const [savedPrompts, setSavedPrompts] = useState<SavedPrompt[]>([]);
  const [modelOptions, setModelOptions] = useState<QuoteChatModelOption[]>(DEFAULT_QUOTE_CHAT_MODELS);
  const [selectedModel, setSelectedModel] = useState<QuoteChatModel>(DEFAULT_QUOTE_CHAT_MODEL);
  const [thinkingExpanded, setThinkingExpanded] = useState(false);
  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(Boolean(initialQuoteId));
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [bodyInsets, setBodyInsets] = useState({ top: 82, bottom: 186 });

  const toggleQuotedTexts = useCallback(() => {
    setAreQuotedTextsExpanded((expanded) => !expanded);
  }, []);

  const selectedModelOption =
    modelOptions.find((option) => option.id === selectedModel) ||
    DEFAULT_QUOTE_CHAT_MODELS.find((option) => option.id === selectedModel) ||
    null;
  const supportedThinking = selectedModelOption?.thinking_levels ?? [];
  const currentThinking =
    thinkingLevel && supportedThinking.includes(thinkingLevel)
      ? thinkingLevel
      : (supportedThinking[0] ?? "low");
  const isViewerConversationOwner =
    !readOnly && Boolean(user?.id) &&
    (!activeQuote?.id || !activeQuote.user_id || activeQuote.user_id === user?.id);

  const latestConversationEntryId = useMemo(() => getLatestConversationEntryId(messages), [messages]);
  const shareConversationPath =
    !isPersonalWorkId(workId) && activeQuote?.id
      ? `/work/${encodeURIComponent(workId)}/conversation/${activeQuote.id}`
      : null;
  const shareConversationUrl =
    typeof window !== "undefined" && shareConversationPath
      ? `${window.location.origin}${shareConversationPath}`
      : shareConversationPath;
  const hasConversationId = latestConversationEntryId > 0;
  const latestTurn = useMemo(() => getLatestConversationTurn(messages), [messages]);
  const latestUserMessageId = latestTurn.userEntry?.id ?? null;
  const isEditingMessageUnchanged =
    editingMessageId !== null &&
    normalizeConversationText(editingDraft) ===
      normalizeConversationText(latestTurn.userEntry?.content || "");

  useEffect(() => {
    if (!isOpen || !isViewerConversationOwner || !user?.id) return;
    const controller = new AbortController();
    const session = sessionRef.current;
    const revision = promptMutationRevision.current;
    void request("/api/quote-chat/prompts", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const data = (await response.json()) as { prompts: SavedPrompt[] };
        if (controller.signal.aborted || session?.signal.aborted) return;
        // Merge only mutations completed after admission of this list request.
        const newer = [...promptChanges.current.entries()]
          .filter(([, change]) => change.revision > revision)
          .sort((a, b) => b[1].revision - a[1].revision);
        const changedIds = new Set(newer.map(([id]) => id));
        setSavedPrompts([
          ...newer.flatMap(([, change]) => change.prompt ? [change.prompt] : []),
          ...data.prompts.filter((prompt) => !changedIds.has(prompt.id)),
        ]);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [isOpen, isViewerConversationOwner, user?.id]);

  const isNearBottom = () => {
    const body = bodyRef.current;
    if (!body) return true;
    return body.scrollHeight - (body.scrollTop + body.clientHeight) < 80;
  };

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    window.requestAnimationFrame(() => {
      const body = bodyRef.current;
      if (!body) return;
      body.scrollTo({ top: body.scrollHeight, behavior });
    });
  }, []);

  const updateUnreadReplyState = useCallback(() => {
    const latestReply = getLatestConversationEntry(messages);
    if (!latestReply) {
      setShowScrollToBottom(false);
      return;
    }

    const body = bodyRef.current;
    const replyNode = replyRefs.current.get(latestReply.id);
    if (body && replyNode) {
      const bodyRect = body.getBoundingClientRect();
      const replyRect = replyNode.getBoundingClientRect();
      const isVisible =
        replyRect.bottom > bodyRect.top + 8 && replyRect.top < bodyRect.bottom - 8;

      if (isVisible) {
        lastSeenReplyIdRef.current = Math.max(lastSeenReplyIdRef.current, latestReply.id);
        setShowScrollToBottom(false);
        return;
      }
    }

    setShowScrollToBottom(latestReply.id > lastSeenReplyIdRef.current);
  }, [messages]);

  // The parent keys this hook by account/work/selected quote (or draft).
  // A metadata refresh of the same quote must not reset a live conversation.
  useEffect(() => {
    if (!isOpen || !quoteIdRef.current) return;
    const controller = new AbortController();
    const quoteId = quoteIdRef.current;
    const session = sessionRef.current;
    historyReadyRef.current = false;
    setIsLoadingHistory(true);
    setHistoryError(null);
    void fetchQuoteChat(quoteId, controller.signal)
      .then((data) => {
        if (controller.signal.aborted || session?.signal.aborted) return;
        if (data.quote.work_id !== workId) throw new Error("This conversation belongs to another work.");
        revisionRef.current = data.revision;
        historyReadyRef.current = true;
        lastSeenReplyIdRef.current = getLatestConversationEntryId(data.conversations);
        pendingScrollBehaviorRef.current = initialScrollPolicy.current ? "auto" : null;
        setShowScrollToBottom(false);
        setActiveQuote(data.quote);
        setMessages(data.conversations);
        setEditingMessageId(null);
        setEditingDraft("");
      })
      .catch((loadError) => {
        if (!controller.signal.aborted && !session?.signal.aborted) setHistoryError(loadError instanceof Error ? loadError.message : "Failed to load quote chat.");
      })
      .finally(() => {
        if (!controller.signal.aborted && !session?.signal.aborted) setIsLoadingHistory(false);
      });
    return () => controller.abort();
  }, [historyReload, isOpen, workId]);

  function reloadHistory() {
    if (isSendInFlightRef.current || !quoteIdRef.current) return;
    historyReadyRef.current = false;
    setHistoryReload((current) => current + 1);
  }

  useEffect(() => {
    if (!isOpen) return;

    const controller = new AbortController();
    setIsLoadingModels(true);

    void fetchQuoteChatModels(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        requestIdempotencyRef.current = data.supportsRequestIdempotency;
        setModelOptions(data.models);
        setSelectedModel((current) => {
          const hasCurrentModel = data.models.some((option) => option.id === current);
          return hasCurrentModel ? current : data.defaultModel;
        });
      })
      .catch((loadError) => {
        if (controller.signal.aborted) return;
        setModelOptions(DEFAULT_QUOTE_CHAT_MODELS);
        setSelectedModel(DEFAULT_QUOTE_CHAT_MODEL);
        setActionError(loadError instanceof Error ? loadError.message : "Failed to load quote chat models.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoadingModels(false);
      });

    return () => {
      controller.abort();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !pendingUserMessage) return;
    setShowScrollToBottom(false);
    scrollToBottom("smooth");
  }, [isOpen, pendingUserMessage, scrollToBottom]);

  useEffect(() => {
    if (!isOpen) return;

    if (pendingScrollBehaviorRef.current) {
      const behavior = pendingScrollBehaviorRef.current;
      pendingScrollBehaviorRef.current = null;
      lastSeenReplyIdRef.current = Math.max(
        lastSeenReplyIdRef.current,
        getLatestConversationEntryId(messages),
      );
      setShowScrollToBottom(false);
      scrollToBottom(behavior);
      return;
    }

    if (pendingUnreadCheckRef.current) {
      pendingUnreadCheckRef.current = false;
      updateUnreadReplyState();
    }
  }, [isOpen, messages, scrollToBottom, updateUnreadReplyState]);

  useEffect(() => {
    if (
      !isOpen ||
      !forceScrollToBottomOnOpen ||
      isLoadingHistory ||
      didForceScrollOnOpenRef.current
    ) {
      return;
    }

    didForceScrollOnOpenRef.current = true;
    lastSeenReplyIdRef.current = Math.max(
      lastSeenReplyIdRef.current,
      getLatestConversationEntryId(messages),
    );
    setShowScrollToBottom(false);
    scrollToBottom("auto");
  }, [forceScrollToBottomOnOpen, isLoadingHistory, isOpen, messages, scrollToBottom]);

  const syncHeaderBackdrop = useCallback(() => {
    const header = headerRef.current;
    const body = bodyRef.current;
    if (!header || !body) return;
    const progress = Math.min(1, Math.max(0, body.scrollTop / 24));
    header.style.setProperty("--conv-header-backdrop", String(progress));
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) return;
    syncHeaderBackdrop();
  }, [isOpen, isLoadingHistory, messages.length, syncHeaderBackdrop]);

  useLayoutEffect(() => {
    if (!isOpen) return;

    const updateInsets = () => {
      const top = (headerRef.current?.offsetHeight || 0) + 24;
      const bottom = isViewerConversationOwner ? (composerAreaRef.current?.offsetHeight || 0) + 44 : 44;
      setBodyInsets((current) => current.top === top && current.bottom === bottom ? current : { top, bottom });
    };

    updateInsets();

    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => updateInsets()) : null;

    if (resizeObserver) {
      if (headerRef.current) resizeObserver.observe(headerRef.current);
      if (composerAreaRef.current) resizeObserver.observe(composerAreaRef.current);
    }

    window.addEventListener("resize", updateInsets);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", updateInsets);
    };
  }, [isOpen, isViewerConversationOwner]);

  const handleSend = async ({
    messageText,
    quotedTextsOverride,
    replaceLatestTurn = false,
    retryRequest,
  }: {
    messageText?: string;
    quotedTextsOverride?: string[];
    replaceLatestTurn?: boolean;
    retryRequest?: QuoteChatRequest;
  } = {}) => {
    const session = sessionRef.current;
    if (!isOpen || !session || session.signal.aborted || isSendInFlightRef.current || !historyReadyRef.current) return;

    if (!isViewerConversationOwner) {
      setError("This conversation is read-only for non-owners.");
      return;
    }

    const effectiveRawMessage = messageText ?? getDraftText(composer);
    const trimmedMessage = effectiveRawMessage.trim();
    const attachedTexts =
      quotedTextsOverride ??
      (replaceLatestTurn ? (latestTurn.userEntry?.quoted_texts ?? []) : quotedTexts);
    const effectiveThinking = supportedThinking.includes(currentThinking)
      ? currentThinking
      : undefined;
    const toolsForRequest =
      messageText === undefined
        ? composer.flatMap((part) => {
            if (typeof part !== "number") return [];
            const tool = savedPrompts.find(({ id }) => id === part);
            return tool ? [tool] : [];
          })
        : [];
    const messageForRequest = [
      trimmedMessage,
      ...toolsForRequest.map(({ title, prompt }) => `Selected tool: ${title}\n${prompt}`),
    ]
      .filter(Boolean)
      .join("\n\n");

    if (!messageForRequest && !attachedTexts.length) {
      setError("Please enter a message.");
      return;
    }

    const replacementTarget =
      replaceLatestTurn && latestTurn.userEntry
        ? {
            userEntryId: latestTurn.userEntry.id,
            assistantEntryId: latestTurn.assistantEntry?.id ?? null,
            insertionIndex:
              latestTurn.userIndex >= 0 ? latestTurn.userIndex : messages.length,
          }
        : null;
    if (replaceLatestTurn && !replacementTarget) return;

    // A retry must use the exact original operation, including its revision and model.
    // The ordinary Send action also reuses the operation if the failed draft was untouched.
    const matchingFailedRequest = failedTurn && (failedTurn.request.requestId || failedTurn.issue.retryable) &&
      failedTurn.replaceLatestTurn === replaceLatestTurn &&
      failedTurn.userMessage === messageForRequest &&
      JSON.stringify(failedTurn.quotedTexts) === JSON.stringify(attachedTexts)
      ? failedTurn.request : undefined;
    const requestPayload: QuoteChatRequest = retryRequest ?? matchingFailedRequest ?? {
      quoteId: activeQuote?.id,
      pageNumber: activeQuote?.page_number ?? null,
      tags: activeQuote?.tags ?? [],
      message: messageForRequest,
      quotedTexts: attachedTexts,
      tool: "chat",
      model: selectedModel,
      thinkingLevel: effectiveThinking,
      replaceLatestTurn,
      expectedRevision: revisionRef.current,
      requestId: requestIdempotencyRef.current ? globalThis.crypto?.randomUUID?.() : undefined,
    };
    setIsSending(true);
    isSendInFlightRef.current = true;
    setError(null);
    setFailedTurn(null);
    const sentTurn = { userMessage: messageForRequest, quotedTexts: attachedTexts };
    setPendingUserMessage(replaceLatestTurn ? null : sentTurn);
    setEditingMessageId(null);
    setEditingDraft("");
    if (replaceLatestTurn && replacementTarget) {
      setMessages((current) =>
        applyOptimisticTurnReplacement(current, replacementTarget, messageForRequest),
      );
    } else {
      setComposer([]);
      setQuotedTexts([]);
    }

    try {
      const isNewQuoteConversation = !requestPayload.quoteId;
      const data = await sendQuoteChatMessage(workId, requestPayload, session.signal);
      if (session.signal.aborted) return;
      quoteIdRef.current = data.quote.id;
      revisionRef.current = data.revision;

      const shouldStickToBottom = isNearBottom();
      if (shouldStickToBottom) {
        pendingScrollBehaviorRef.current = "smooth";
      } else {
        pendingUnreadCheckRef.current = true;
      }
      setActiveQuote(data.quote);
      setSelectedModel(data.model);
      setFailedTurn(null);
      const notice =
        data.notice &&
        createConversationMetaMessage(
          nextClientMessageIdRef.current--,
          "fallback",
          data.notice.title,
          data.notice.message,
        );
      const resolved = notice
        ? data.conversations.flatMap((entry) =>
            entry.role === "assistant" ? [notice, entry] : [entry],
          )
        : data.conversations;
      const replacedNotices = new Set(
        replacementTarget && latestTurn.assistantIndex > latestTurn.userIndex
          ? messages
              .slice(latestTurn.userIndex + 1, latestTurn.assistantIndex)
              .filter((entry) => entry.meta_type === "fallback")
              .map((entry) => entry.id)
          : [],
      );
      setMessages((prev) =>
        replacementTarget
          ? applyResolvedTurnReplacement(
              prev.filter((entry) => !replacedNotices.has(entry.id)),
              replacementTarget,
              resolved,
            )
          : [...prev, ...resolved],
      );
      if (isNewQuoteConversation || replaceLatestTurn || !hasConversationId) {
        // A consumer refresh failure is not a failed conversation commit.
        try { onRefresh?.(); } catch {
          setActionError("The reply was saved, but the quote list could not refresh.");
        }
      }
    } catch (sendError) {
      if (session.signal.aborted) return;
      const issue: ConversationIssue =
        sendError instanceof ConversationRequestError
          ? sendError.issue
          : {
              message:
                sendError instanceof Error
                  ? sendError.message
                  : "Plato couldn’t send the message.",
              retryable: false,
            };
      if (issue.conflict) {
        historyReadyRef.current = false;
        setHistoryError(issue.message);
      }
      if (replacementTarget) {
        // Restore the exact pre-edit ordering, including local model/fallback notices.
        setMessages(messages);
      } else {
        setComposer(composer);
        setQuotedTexts(attachedTexts);
      }
      setFailedTurn({
        ...sentTurn,
        issue,
        replaceLatestTurn,
        request: requestPayload,
      });
    } finally {
      if (!session.signal.aborted) {
        isSendInFlightRef.current = false;
        setPendingUserMessage(null);
        setIsSending(false);
      }
    }
  };

  const handleStartEditingLatestMessage = () => {
    if (!isViewerConversationOwner || !historyReadyRef.current || !latestTurn.userEntry || isSending || failedTurn) return;
    setEditingMessageId(latestTurn.userEntry.id);
    setEditingDraft(latestTurn.userEntry.content);
    setError(null);
    setFailedTurn(null);
  };

  const handleCancelEditingLatestMessage = () => {
    setEditingMessageId(null);
    setEditingDraft("");
    setError(null);
  };

  const handleDoneEditingLatestMessage = async () => {
    if (
      (!editingDraft.trim() && !latestTurn.userEntry?.quoted_texts?.length) ||
      isEditingMessageUnchanged ||
      isSending
    ) {
      return;
    }
    await handleSend({ messageText: editingDraft, replaceLatestTurn: true });
  };

  const handleCopyMessage = useCallback(async (content: string) => {
    const session = sessionRef.current;
    setActionError(null);
    try {
      await navigator.clipboard.writeText(content);
    } catch {
      if (!session?.signal.aborted) setActionError("Failed to copy response.");
    }
  }, []);

  const handleShareConversation = async () => {
    setActionError(null);
    if (!isViewerConversationOwner) return;
    if (!shareConversationUrl) {
      setActionError("Save the conversation first to share it.");
      return;
    }
    try {
      await navigator.clipboard.writeText(shareConversationUrl);
    } catch {
      setActionError("Failed to copy share link.");
    }
  };

  const handleCopyConversation = async () => {
    setActionError(null);
    if (!isViewerConversationOwner) return;
    const transcript = messages
      .filter((entry) => entry.role !== "meta")
      .map((entry) => `${entry.role === "assistant" ? "Assistant" : "You"}: ${entry.content}`)
      .join("\n\n");
    const header = [
      `Quote: ${activeQuote?.quote || "(unsaved quote)"}`,
      `Page: ${activeQuote?.page_number || "N/A"}`,
      `Tags: ${(activeQuote?.tags || []).join(", ") || "None"}`,
      `Quote ID: ${activeQuote?.id || "-"}`,
      `Conversation ID: ${latestConversationEntryId || "-"}`,
      shareConversationUrl ? `Share URL: ${shareConversationUrl}` : null,
    ]
      .filter(Boolean)
      .join("\n");

    try {
      await navigator.clipboard.writeText(`${header}\n\n${transcript}`.trim());
    } catch {
      setActionError("Failed to copy conversation.");
    }
  };

  const handleBodyScroll = () => {
    syncHeaderBackdrop();
    updateUnreadReplyState();
  };

  const handleModelSelectionChange = (nextModel: QuoteChatModel) => {
    if (!isViewerConversationOwner || isSendInFlightRef.current || nextModel === selectedModel) return;

    const nextModelOption =
      modelOptions.find((option) => option.id === nextModel) ||
      DEFAULT_QUOTE_CHAT_MODELS.find((option) => option.id === nextModel) ||
      null;

    setSelectedModel(nextModel);
    if (!nextModelOption) return;

    setMessages((current) =>
      mergeTrailingMetaMessage(
        current,
        createConversationMetaMessage(
          nextClientMessageIdRef.current--,
          "model",
          `Switched to ${nextModelOption.label}`,
        ),
      ),
    );
  };

  const writeTool = useCallback(async function writeTool(
    method: "POST" | "PUT",
    tool: ReusablePrompt,
    id?: number,
    sourcePrompt?: string,
  ) {
    const session = sessionRef.current;
    const response = await request(
      id ? `/api/quote-chat/prompts/${id}` : "/api/quote-chat/prompts",
      {
        method,
        signal: session?.signal,
        body: JSON.stringify({ ...tool, source_prompt: sourcePrompt }),
      },
    );
    if (!response.ok) {
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new Error(data?.error || "Could not save the tool.");
    }
    const { prompt } = (await response.json()) as { prompt: SavedPrompt };
    if (!session?.signal.aborted) {
      promptChanges.current.set(prompt.id, { revision: ++promptMutationRevision.current, prompt });
      setSavedPrompts((items) => [prompt, ...items.filter((item) => item.id !== prompt.id)]);
    }
    return prompt;
  }, []);

  const addTool = useCallback(async (tool: ReusablePrompt, sourcePrompt?: string) => {
    await writeTool("POST", tool, undefined, sourcePrompt);
  }, [writeTool]);

  const updateTool = useCallback(async (tool: SavedPrompt, draft: ReusablePrompt) => {
    await writeTool("PUT", draft, tool.id);
  }, [writeTool]);

  const removeTool = useCallback(async (tool: SavedPrompt) => {
    const session = sessionRef.current;
    const response = await request(`/api/quote-chat/prompts/${tool.id}`, { method: "DELETE", signal: session?.signal });
    if (!response.ok) throw new Error("Could not remove the tool.");
    if (session?.signal.aborted) return;
    promptChanges.current.set(tool.id, { revision: ++promptMutationRevision.current, prompt: null });
    setSavedPrompts((items) => items.filter((item) => item.id !== tool.id));
    setComposer((draft) => draft.filter((part) => part !== tool.id));
  }, []);
  const toolActions = useMemo(() => isViewerConversationOwner
    ? { add: addTool, remove: removeTool, update: updateTool }
    : undefined, [isViewerConversationOwner, addTool, removeTool, updateTool]);

  const handleRetryFailedTurn = async () => {
    if (!isViewerConversationOwner || !failedTurn?.issue.retryable || !historyReadyRef.current || isSending) return;
    await handleSend({
      messageText: failedTurn.userMessage,
      quotedTextsOverride: failedTurn.quotedTexts,
      replaceLatestTurn: failedTurn.replaceLatestTurn,
      retryRequest: failedTurn.request,
    });
  };

  function attachQuotedText(text: string) {
    if (!activeQuote?.id && composer.length === 1 && composer[0] === initialQuoteText) {
      setComposer([]);
    }
    setQuotedTexts((current) => [...current, text]);
    setError(null);
    setFailedTurn(null);
  }

  function jumpToLatest() {
    lastSeenReplyIdRef.current = Math.max(
      lastSeenReplyIdRef.current,
      getLatestConversationEntryId(messages),
    );
    setShowScrollToBottom(false);
    scrollToBottom("smooth");
  }

  const setReplyRef = useCallback((id: number, node: HTMLDivElement | null) => {
    if (node) replyRefs.current.set(id, node);
    else replyRefs.current.delete(id);
  }, []);

  const activeQuoteText = activeQuote?.quote?.trim();

  return {
    refs: { bodyRef, headerRef, composerAreaRef, composerRef },
    activeQuote,
    activeQuoteText,
    messages,
    composer,
    setComposer,
    quotedTexts,
    setQuotedTexts,
    areQuotedTextsExpanded,
    toggleQuotedTexts,
    pendingUserMessage,
    failedTurn,
    setFailedTurn,
    editingMessageId,
    editingDraft,
    setEditingDraft,
    savedPrompts,
    modelOptions,
    selectedModel,
    selectedModelOption,
    supportedThinking,
    currentThinking,
    setThinkingLevel,
    thinkingExpanded,
    setThinkingExpanded,
    isLoadingModels,
    isLoadingHistory,
    historyError,
    reloadHistory,
    isSending,
    error,
    setError,
    actionError,
    setActionError,
    showScrollToBottom,
    bodyInsets,
    isViewerConversationOwner,
    shareConversationUrl,
    hasConversationId,
    latestUserMessageId,
    isEditingMessageUnchanged,
    setReplyRef,
    attachQuotedText,
    handleBodyScroll,
    handleModelSelectionChange,
    handleSend,
    handleRetryFailedTurn,
    handleStartEditingLatestMessage,
    handleCancelEditingLatestMessage,
    handleDoneEditingLatestMessage,
    handleCopyMessage,
    handleShareConversation,
    handleCopyConversation,
    jumpToLatest,
    toolActions,
  };
}
