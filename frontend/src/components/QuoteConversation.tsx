import { PanelButton } from "../ui/panel";
import { isPersonalWorkId } from "../services/personalCatalogue";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import type { ConversationMessage, Quote } from "../types";
import { AppIcon } from "./AppIcon";
import { OpeningWord } from "./OpeningWord";
import { showToast } from "../utils/toast";
import { useAuth } from "./AuthContext";
import {
  deleteQuoteConversation,
  fetchQuoteChat,
  fetchQuoteChatModels,
  saveQuoteConversation,
  updateQuoteConversation,
  sendQuoteChatMessage,
  DEFAULT_QUOTE_CHAT_MODELS,
  ConversationRequestError,
  type ConversationIssue,
  type QuoteChatModelOption,
  type QuoteChatModel,
  type ThinkingLevel,
} from "../services/quoteConversationService";
import { ConversationReply } from "./ConversationReply";
import { request } from "../utils/APIClient";
import type { ComposerMenu } from "./ConversationTools";
import { ConversationComposer } from "./ConversationComposer";
import { ConversationDivider, ConversationFailure } from "./ConversationNotice";
import { QuotedTextCards } from "./QuotedTextCards";
import { resizeTextarea } from "../utils/resizeConversationTextarea";
import {
  applyOptimisticTurnReplacement, applyResolvedTurnReplacement, createConversationMetaMessage,
  getLatestConversationEntry, getLatestConversationEntryId, getLatestConversationTurn, mergeTrailingMetaMessage,
} from "../utils/conversationTurns";
import type { ReusablePrompt } from "../utils/conversationPrompts";
import "./QuoteConversation.css";

export type QuoteConversationRenderMode = "modal" | "embedded";

const DEFAULT_QUOTE_CHAT_MODEL = DEFAULT_QUOTE_CHAT_MODELS[0].id;
const MAX_QUOTE_TAGS = 30;

export interface QuoteConversationProps {
  isOpen?: boolean;
  workId: string;
  bookTitle?: string;
  quoteQueue?: string[];
  quote?: Quote | null;
  initialQuoteText?: string;
  initialPageNumber?: string;
  initialDrawerOpen?: boolean;
  initialInstruction?: string;
  forceScrollToBottomOnOpen?: boolean;
  onClose?: () => void;
  onDock?: () => void;
  onRefresh?: () => void;
  renderMode?: QuoteConversationRenderMode;
  readOnly?: boolean;
  forceDrawerClosed?: boolean;
  onDrawerOpenChange?: (isOpen: boolean) => void;
  useExternalWorkspaceDrawer?: boolean;
  onStartNew?: () => void;
}

function formatMessageContent(content: string) {
  return String(content || "")
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}

function normalizeConversationText(content: string) {
  return String(content || "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeQuoteTagLabel(value: string) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeQuoteTagList(tags: string[]) {
  const normalized: string[] = [];
  const seen = new Set<string>();

  for (const tag of tags) {
    const compact = normalizeQuoteTagLabel(tag);
    if (!compact) {
      continue;
    }

    const dedupeKey = compact.toLowerCase();
    if (seen.has(dedupeKey)) {
      continue;
    }

    normalized.push(compact);
    seen.add(dedupeKey);
  }

  return normalized;
}

function parsePageNumberValue(value: string) {
  const trimmed = String(value || "").trim();
  if (!trimmed) {
    return null;
  }

  if (!/^\d+$/.test(trimmed)) {
    return null;
  }

  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }

  return parsed;
}

interface UserConversationTurn {
  userMessage: string;
  quotedTexts: string[];
}

interface FailedConversationTurn extends UserConversationTurn {
  issue: ConversationIssue;
  replaceLatestTurn: boolean;
}

export function QuoteConversation({
  isOpen = true,
  workId,
  bookTitle,
  quoteQueue,
  quote,
  initialQuoteText = "",
  initialPageNumber = "",
  initialDrawerOpen = false,
  initialInstruction,
  forceScrollToBottomOnOpen = true,
  onClose,
  onDock,
  onRefresh,
  renderMode = "embedded",
  readOnly = false,
  forceDrawerClosed = false,
  onDrawerOpenChange,
  useExternalWorkspaceDrawer = false,
  onStartNew,
}: QuoteConversationProps) {
  const { user } = useAuth();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const composerAreaRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const editingTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const replyRefs = useRef(new Map<number, HTMLDivElement | null>());
  const nextClientMessageIdRef = useRef(-1);
  const lastSeenReplyIdRef = useRef(0);
  const pendingScrollBehaviorRef = useRef<ScrollBehavior | null>(null);
  const pendingUnreadCheckRef = useRef(false);
  const didForceScrollOnOpenRef = useRef(false);
  const isSendInFlightRef = useRef(false);
  const unsavedDrawerBaselineRef = useRef<{
    quoteText: string;
    pageNumber: string;
    tags: string[];
  }>({
    quoteText: "",
    pageNumber: "",
    tags: [],
  });
  const [activeQuote, setActiveQuote] = useState<Quote | null>(quote || null);
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [composer, setComposer] = useState("");
  const [quotedTexts, setQuotedTexts] = useState<string[]>([]);
  const [areQuotedTextsExpanded, setAreQuotedTextsExpanded] = useState(false);
  const toggleQuotedTexts = () =>
    setAreQuotedTextsExpanded((expanded) => !expanded);
  const [pendingUserMessage, setPendingUserMessage] =
    useState<UserConversationTurn | null>(null);
  const [failedTurn, setFailedTurn] = useState<FailedConversationTurn | null>(
    null,
  );
  const [editingMessageId, setEditingMessageId] = useState<number | null>(null);
  const [editingDraft, setEditingDraft] = useState("");
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel>();
  const [selectedTools, setSelectedTools] = useState<ReusablePrompt[]>([]);
  const [savedPrompts, setSavedPrompts] = useState<ReusablePrompt[]>([]);
  const [modelOptions, setModelOptions] = useState<QuoteChatModelOption[]>(
    DEFAULT_QUOTE_CHAT_MODELS,
  );
  const [selectedModel, setSelectedModel] = useState<QuoteChatModel>(
    DEFAULT_QUOTE_CHAT_MODEL,
  );
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [drawerQuoteText, setDrawerQuoteText] = useState("");
  const [drawerPageNumber, setDrawerPageNumber] = useState("");
  const [drawerTags, setDrawerTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState("");
  const [editingTagIndex, setEditingTagIndex] = useState<number | null>(null);
  const [editingTagDraft, setEditingTagDraft] = useState("");
  const [isPageNumberInputActive, setIsPageNumberInputActive] = useState(false);
  const [composerMenu, setComposerMenu] = useState<ComposerMenu>(null);
  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [isMetadataSaving, setIsMetadataSaving] = useState(false);
  const [isSavingConversation, setIsSavingConversation] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [bodyInsets, setBodyInsets] = useState({ top: 94, bottom: 186 });
  const selectedModelOption =
    modelOptions.find((option) => option.id === selectedModel) ||
    DEFAULT_QUOTE_CHAT_MODELS.find((option) => option.id === selectedModel) ||
    null;
  const supportedThinking = selectedModelOption?.thinking_levels ?? [];
  const currentThinking = thinkingLevel && supportedThinking.includes(thinkingLevel)
    ? thinkingLevel : supportedThinking[0] ?? "low";
  const isViewerConversationOwner =
    !readOnly &&
    (!activeQuote?.id ||
      !activeQuote.user_id ||
      activeQuote.user_id === user?.id);
  const latestConversationEntryId = getLatestConversationEntryId(messages);
  const shareConversationPath = !isPersonalWorkId(workId) && activeQuote?.id
    ? `/work/${encodeURIComponent(workId)}/conversation/${activeQuote.id}`
    : null;
  const shareConversationUrl =
    typeof window !== "undefined" && shareConversationPath
      ? `${window.location.origin}${shareConversationPath}`
      : shareConversationPath;
  const hasConversationId = latestConversationEntryId > 0;
  const latestTurn = useMemo(
    () => getLatestConversationTurn(messages),
    [messages],
  );
  const latestUserMessageId = latestTurn.userEntry?.id ?? null;
  const isEditingMessageUnchanged =
    editingMessageId !== null &&
    normalizeConversationText(editingDraft) ===
      normalizeConversationText(latestTurn.userEntry?.content || "");
  useEffect(() => {
    if (!isOpen || !isViewerConversationOwner || !user?.id) return;
    const controller = new AbortController();
    void request("/api/quote-chat/prompts", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const data = await response.json() as { prompts: ReusablePrompt[] };
        if (!controller.signal.aborted) setSavedPrompts(data.prompts);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [isOpen, isViewerConversationOwner, user?.id]);

  const isDrawerDirty = useMemo(() => {
    const currentQuoteText = String(drawerQuoteText || "");
    const currentPage = String(drawerPageNumber || "").trim();
    const currentTags = normalizeQuoteTagList(drawerTags);

    if (!activeQuote?.id) {
      const baseline = unsavedDrawerBaselineRef.current;
      const quoteChanged = currentQuoteText !== baseline.quoteText;
      const pageChanged = currentPage !== baseline.pageNumber;
      const tagsChanged =
        currentTags.length !== baseline.tags.length ||
        currentTags.some((tag, index) => tag !== baseline.tags[index]);
      return quoteChanged || pageChanged || tagsChanged;
    }

    const quoteChanged = currentQuoteText !== String(activeQuote.quote || "");
    const savedPage = activeQuote.page_number
      ? String(activeQuote.page_number)
      : "";
    const pageChanged = currentPage !== savedPage;
    const savedTags = normalizeQuoteTagList(activeQuote.tags || []);
    const tagsChanged =
      currentTags.length !== savedTags.length ||
      currentTags.some((tag, index) => tag !== savedTags[index]);

    return quoteChanged || pageChanged || tagsChanged;
  }, [activeQuote, drawerPageNumber, drawerQuoteText, drawerTags]);

  useEffect(() => {
    if (forceDrawerClosed && isDrawerOpen) {
      setIsDrawerOpen(false);
    }
  }, [forceDrawerClosed, isDrawerOpen]);

  useEffect(() => {
    onDrawerOpenChange?.(isDrawerOpen);
  }, [isDrawerOpen, onDrawerOpenChange]);

  const isNearBottom = () => {
    const body = bodyRef.current;
    if (!body) {
      return true;
    }

    return body.scrollHeight - (body.scrollTop + body.clientHeight) < 80;
  };

  const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
    window.requestAnimationFrame(() => {
      const body = bodyRef.current;
      if (!body) {
        return;
      }

      body.scrollTo({
        top: body.scrollHeight,
        behavior,
      });
    });
  };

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
        replyRect.bottom > bodyRect.top + 8 &&
        replyRect.top < bodyRect.bottom - 8;

      if (isVisible) {
        lastSeenReplyIdRef.current = Math.max(
          lastSeenReplyIdRef.current,
          latestReply.id,
        );
        setShowScrollToBottom(false);
        return;
      }
    }

    setShowScrollToBottom(latestReply.id > lastSeenReplyIdRef.current);
  }, [messages]);

  useEffect(() => {
    if (!isOpen) {
      didForceScrollOnOpenRef.current = false;
      return;
    }

    setActiveQuote(quote || null);
    setMessages([]);
    setError(null);
    setPendingUserMessage(null);
    setFailedTurn(null);
    setEditingMessageId(null);
    setEditingDraft("");
    setShowScrollToBottom(false);
    setIsDrawerOpen(initialDrawerOpen);
    setDrawerQuoteText(quote?.quote || initialQuoteText || "");
    setDrawerPageNumber(
      quote?.page_number
        ? String(quote.page_number)
        : String(initialPageNumber || "").trim(),
    );
    const nextTags = normalizeQuoteTagList(quote?.tags || []);
    setDrawerTags(nextTags);
    unsavedDrawerBaselineRef.current = {
      quoteText: quote?.quote || initialQuoteText || "",
      pageNumber: quote?.page_number
        ? String(quote.page_number)
        : String(initialPageNumber || "").trim(),
      tags: nextTags,
    };
    setTagDraft("");
    setEditingTagIndex(null);
    setEditingTagDraft("");
    setIsPageNumberInputActive(false);
    setComposerMenu(null);
    setModelOptions(DEFAULT_QUOTE_CHAT_MODELS);
    setSelectedModel(DEFAULT_QUOTE_CHAT_MODEL);
    setSelectedTools([]);
    setComposer(quote?.id ? "" : initialInstruction ?? initialQuoteText);
    setQuotedTexts(initialInstruction && initialQuoteText ? [initialQuoteText] : []);
    setAreQuotedTextsExpanded(false);
    setIsSavingConversation(false);
    if (!forceScrollToBottomOnOpen) {
      window.requestAnimationFrame(() => {
        bodyRef.current?.scrollTo({ top: 0, behavior: "auto" });
      });
    }

    if (!quote?.id) {
      setIsLoadingHistory(false);
      return;
    }

    setIsLoadingHistory(true);
    void fetchQuoteChat(quote.id)
      .then((data) => {
        lastSeenReplyIdRef.current = getLatestConversationEntryId(
          data.conversations,
        );
        pendingScrollBehaviorRef.current = forceScrollToBottomOnOpen
          ? "auto"
          : null;
        setShowScrollToBottom(false);
        setActiveQuote(data.quote);
        setDrawerQuoteText(data.quote.quote || "");
        setDrawerPageNumber(
          data.quote.page_number ? String(data.quote.page_number) : "",
        );
        setDrawerTags(normalizeQuoteTagList(data.quote.tags || []));
        setMessages(data.conversations);
        setFailedTurn(null);
      })
      .catch((loadError) => {
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Failed to load quote chat.",
        );
      })
      .finally(() => {
        setIsLoadingHistory(false);
      });
  }, [
    forceScrollToBottomOnOpen,
    initialDrawerOpen,
    initialPageNumber,
    initialQuoteText,
    initialInstruction,
    isOpen,
    quote,
  ]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    let isCancelled = false;
    setIsLoadingModels(true);

    void fetchQuoteChatModels()
      .then((data) => {
        if (isCancelled) {
          return;
        }

        setModelOptions(data.models);
        setSelectedModel((current) => {
          const hasCurrentModel = data.models.some(
            (option) => option.id === current,
          );
          return hasCurrentModel ? current : data.defaultModel;
        });
      })
      .catch((loadError) => {
        if (isCancelled) {
          return;
        }

        setModelOptions(DEFAULT_QUOTE_CHAT_MODELS);
        setSelectedModel(DEFAULT_QUOTE_CHAT_MODEL);
        showToast(
          loadError instanceof Error
            ? loadError.message
            : "Failed to load quote chat models.",
          { tone: "error" },
        );
      })
      .finally(() => {
        if (!isCancelled) {
          setIsLoadingModels(false);
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !pendingUserMessage) {
      return;
    }

    setShowScrollToBottom(false);
    scrollToBottom("smooth");
  }, [isOpen, pendingUserMessage]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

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
  }, [isOpen, messages, updateUnreadReplyState]);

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
  }, [forceScrollToBottomOnOpen, isLoadingHistory, isOpen, messages]);

  useLayoutEffect(() => {
    if (!isOpen) {
      return;
    }

    const updateInsets = () => {
      setBodyInsets({
        top: (headerRef.current?.offsetHeight || 0) + 24,
        bottom: isViewerConversationOwner
          ? (composerAreaRef.current?.offsetHeight || 0) + 44
          : 44,
      });
    };

    updateInsets();

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            updateInsets();
          })
        : null;

    if (resizeObserver) {
      if (headerRef.current) {
        resizeObserver.observe(headerRef.current);
      }
      if (composerAreaRef.current) {
        resizeObserver.observe(composerAreaRef.current);
      }
    }

    window.addEventListener("resize", updateInsets);

    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", updateInsets);
    };
  }, [isOpen, isViewerConversationOwner]);

  useEffect(() => {
    if (editingMessageId === null) {
      return;
    }

    window.requestAnimationFrame(() => {
      resizeTextarea(editingTextareaRef.current);
    });
  }, [editingDraft, editingMessageId]);

  useEffect(() => {
    window.requestAnimationFrame(() => {
      resizeTextarea(composerRef.current, { maxLines: 5 });
    });
  }, [composer, isOpen]);

  const handleSend = async ({
    messageText,
    quotedTextsOverride,
    replaceLatestTurn = false,
  }: {
    messageText?: string;
    quotedTextsOverride?: string[];
    replaceLatestTurn?: boolean;
  } = {}) => {
    if (isSendInFlightRef.current) {
      return;
    }

    if (!isViewerConversationOwner) {
      setError("This conversation is read-only for non-owners.");
      return;
    }

    const effectiveRawMessage = String((messageText ?? composer) || "");
    const trimmedMessage = effectiveRawMessage.trim();
    const attachedTexts = quotedTextsOverride ??
      (replaceLatestTurn ? latestTurn.userEntry?.quoted_texts ?? [] : quotedTexts);
    const normalizedDrawerQuote = String(drawerQuoteText || "").trim();
    const effectiveThinking = supportedThinking.includes(currentThinking) ? currentThinking : undefined;
    const toolsForRequest = messageText === undefined ? selectedTools : [];
    const messageForRequest = [
      trimmedMessage,
      ...toolsForRequest.map(({ title, prompt }) => `Selected tool: ${title}\n${prompt}`),
    ].filter(Boolean).join("\n\n");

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
              latestTurn.userIndex >= 0
                ? latestTurn.userIndex
                : messages.length,
          }
        : null;
    const replacedEntries = replacementTarget
      ? messages.filter((entry) =>
          entry.id === replacementTarget.userEntryId ||
          entry.id === replacementTarget.assistantEntryId,
        )
      : [];
    const normalizedPageNumber = drawerPageNumber.trim();
    const parsedPageNumber = normalizedPageNumber
      ? Number(normalizedPageNumber)
      : null;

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
        applyOptimisticTurnReplacement(
          current,
          replacementTarget,
          messageForRequest,
        ),
      );
    } else {
      setComposer("");
      setSelectedTools([]);
      setQuotedTexts([]);
    }

    try {
      const quoteForRequest = activeQuote;
      const isNewQuoteConversation = !quoteForRequest?.id;
      if (
        isNewQuoteConversation &&
        normalizedPageNumber &&
        (parsedPageNumber === null ||
          !Number.isInteger(parsedPageNumber) ||
          parsedPageNumber <= 0)
      ) {
        throw new Error("Page number must be a positive integer.");
      }

      const data = await sendQuoteChatMessage(workId, {
        quoteId: quoteForRequest?.id,
        quote: quoteForRequest?.id ? undefined : normalizedDrawerQuote || undefined,
        pageNumber: quoteForRequest?.page_number ?? parsedPageNumber,
        tags: drawerTags,
        message: messageForRequest,
        quotedTexts: attachedTexts,
        tool: "chat",
        model: selectedModel,
        thinkingLevel: effectiveThinking,
        replaceLatestTurn,
      });

      const shouldStickToBottom = isNearBottom();
      if (shouldStickToBottom) {
        pendingScrollBehaviorRef.current = "smooth";
      } else {
        pendingUnreadCheckRef.current = true;
      }
      setActiveQuote(data.quote);
      setDrawerQuoteText(data.quote.quote || "");
      setDrawerPageNumber(
        data.quote.page_number ? String(data.quote.page_number) : "",
      );
      setDrawerTags(normalizeQuoteTagList(data.quote.tags || []));
      setSelectedModel(data.model);
      setFailedTurn(null);
      const notice = data.notice && createConversationMetaMessage(
        nextClientMessageIdRef.current--, "fallback", data.notice.title, data.notice.message,
      );
      const resolved = notice
        ? data.conversations.flatMap((entry) => entry.role === "assistant" ? [notice, entry] : [entry])
        : data.conversations;
      const replacedNotices = new Set(replacementTarget && latestTurn.assistantIndex > latestTurn.userIndex
        ? messages.slice(latestTurn.userIndex + 1, latestTurn.assistantIndex)
          .filter((entry) => entry.meta_type === "fallback").map((entry) => entry.id)
        : []);
      setMessages((prev) => replacementTarget
        ? applyResolvedTurnReplacement(prev.filter((entry) => !replacedNotices.has(entry.id)), replacementTarget, resolved)
        : [...prev, ...resolved]);
      if (
        isNewQuoteConversation ||
        replaceLatestTurn ||
        !hasConversationId
      ) {
        onRefresh?.();
      }
    } catch (sendError) {
      const issue = sendError instanceof ConversationRequestError ? sendError.issue : {
        message: sendError instanceof Error ? sendError.message : "Plato couldn’t send the message.",
        retryable: false,
      };
      if (replacementTarget) {
        setMessages((current) =>
          applyResolvedTurnReplacement(current, replacementTarget, replacedEntries),
        );
      } else {
        setComposer(composer);
        setSelectedTools(selectedTools);
        setQuotedTexts(attachedTexts);
      }
      setFailedTurn({
        ...sentTurn,
        issue,
        replaceLatestTurn,
      });
    } finally {
      isSendInFlightRef.current = false;
      setPendingUserMessage(null);
      setIsSending(false);
      setIsSavingConversation(false);
    }
  };

  const handleStartEditingLatestMessage = () => {
    if (
      !isViewerConversationOwner ||
      !latestTurn.userEntry ||
      isSending ||
      failedTurn
    ) {
      return;
    }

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

    await handleSend({
      messageText: editingDraft,
      replaceLatestTurn: true,
    });
  };

  const handleClear = async () => {
    if (!isViewerConversationOwner || !activeQuote?.id || isClearing) {
      return;
    }

    if (!window.confirm("Delete this conversation and quote?")) {
      return;
    }

    setIsClearing(true);
    setError(null);
    try {
      await deleteQuoteConversation(activeQuote.id);
      onRefresh?.();
      showToast("Conversation deleted.", { tone: "success" });
      onClose?.();
    } catch (clearError) {
      setError(
        clearError instanceof Error
          ? clearError.message
          : "Failed to delete conversation.",
      );
    } finally {
      setIsClearing(false);
    }
  };

  const handleCopyMessage = async (content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      showToast("Copied to clipboard.", { tone: "success" });
    } catch {
      showToast("Failed to copy response.", { tone: "error" });
    }
  };

  const handleShareConversation = async () => {
    if (!isViewerConversationOwner) {
      return;
    }

    if (!shareConversationUrl) {
      showToast("Save the conversation first to share it.", { tone: "error" });
      return;
    }

    try {
      await navigator.clipboard.writeText(shareConversationUrl);
      showToast("Share link copied.", { tone: "success" });
    } catch {
      showToast("Failed to copy share link.", { tone: "error" });
    }
  };

  const persistQuoteMetadata = useCallback(
    async ({
      nextQuoteText,
      nextPageNumberText,
      nextTags,
    }: {
      nextQuoteText: string;
      nextPageNumberText: string;
      nextTags: string[];
    }) => {
      if (!isViewerConversationOwner) {
        return false;
      }

      const normalizedTags = normalizeQuoteTagList(nextTags).slice(
        0,
        MAX_QUOTE_TAGS,
      );
      const pageNumberInput = String(nextPageNumberText || "").trim();
      const parsedPageNumber = parsePageNumberValue(pageNumberInput);
      if (pageNumberInput && parsedPageNumber === null) {
        setError("Page number must be a positive integer.");
        return false;
      }

      const normalizedQuoteText = String(nextQuoteText || "").trim();
      if (!normalizedQuoteText) {
        setError("Quote text is required.");
        return false;
      }

      if (!activeQuote?.id) {
        setIsSavingConversation(true);
        setError(null);
        try {
          const savedQuote = await saveQuoteConversation(workId, {
            quote: normalizedQuoteText,
            pageNumber: pageNumberInput ? parsedPageNumber : null,
            tags: normalizedTags,
          });
          setActiveQuote(savedQuote);
          setDrawerQuoteText(savedQuote.quote || normalizedQuoteText);
          setDrawerPageNumber(
            savedQuote.page_number ? String(savedQuote.page_number) : "",
          );
          setDrawerTags(normalizeQuoteTagList(savedQuote.tags || []));
          onRefresh?.();
          return true;
        } catch (saveError) {
          setError(
            saveError instanceof Error
              ? saveError.message
              : "Failed to save quote.",
          );
          return false;
        } finally {
          setIsSavingConversation(false);
        }
      }

      const currentPageNumber = activeQuote.page_number ?? null;
      const nextPageNumber = pageNumberInput ? parsedPageNumber : null;
      const currentQuoteText = String(activeQuote.quote || "").trim();
      const currentTags = normalizeQuoteTagList(activeQuote.tags || []);
      const tagsChanged =
        currentTags.length !== normalizedTags.length ||
        currentTags.some((tag, index) => tag !== normalizedTags[index]);
      const quoteChanged = currentQuoteText !== normalizedQuoteText;

      if (
        currentPageNumber === nextPageNumber &&
        !tagsChanged &&
        !quoteChanged
      ) {
        return true;
      }

      setIsMetadataSaving(true);
      setError(null);
      try {
        const updatedQuote = await updateQuoteConversation(activeQuote.id, {
          quote: normalizedQuoteText,
          pageNumber: nextPageNumber,
          explanation: activeQuote.explanation || null,
          tags: normalizedTags,
        });

        setActiveQuote(updatedQuote);
        setDrawerQuoteText(updatedQuote.quote || normalizedQuoteText);
        setDrawerPageNumber(
          updatedQuote.page_number ? String(updatedQuote.page_number) : "",
        );
        setDrawerTags(normalizeQuoteTagList(updatedQuote.tags || []));
        onRefresh?.();
        return true;
      } catch (metadataError) {
        setError(
          metadataError instanceof Error
            ? metadataError.message
            : "Failed to update quote metadata.",
        );
        return false;
      } finally {
        setIsMetadataSaving(false);
      }
    },
    [activeQuote, isViewerConversationOwner, onRefresh, workId],
  );

  const handleDrawerAction = async () => {
    if (
      isDrawerOpen &&
      isDrawerDirty &&
      isViewerConversationOwner &&
      !isMetadataSaving &&
      !isSavingConversation
    ) {
      const didSave = await persistQuoteMetadata({
        nextQuoteText: drawerQuoteText,
        nextPageNumberText: drawerPageNumber,
        nextTags: drawerTags,
      });

      if (didSave) {
        showToast("Changes saved.", { tone: "success" });
        setIsDrawerOpen(false);
      }
      return;
    }

    setIsDrawerOpen((current) => !current);
  };

  const handleAddTag = () => {
    if (!isViewerConversationOwner) {
      return;
    }

    const normalizedTag = normalizeQuoteTagLabel(tagDraft);
    if (!normalizedTag) {
      setTagDraft("");
      return;
    }

    const existing = normalizeQuoteTagList(drawerTags);
    if (
      existing.some((tag) => tag.toLowerCase() === normalizedTag.toLowerCase())
    ) {
      setTagDraft("");
      return;
    }

    if (existing.length >= MAX_QUOTE_TAGS) {
      showToast(`You can add up to ${MAX_QUOTE_TAGS} tags.`, {
        tone: "error",
      });
      return;
    }

    const nextTags = [...existing, normalizedTag];
    setDrawerTags(nextTags);
    setTagDraft("");
  };

  const handleRemoveTag = (index: number) => {
    if (!isViewerConversationOwner) {
      return;
    }

    const previous = [...drawerTags];
    if (index < 0 || index >= previous.length) {
      return;
    }

    const nextTags = previous.filter((_, tagIndex) => tagIndex !== index);
    setDrawerTags(nextTags);
    if (editingTagIndex === index) {
      setEditingTagIndex(null);
      setEditingTagDraft("");
    }
  };

  const handleCommitTagEdit = () => {
    if (!isViewerConversationOwner || editingTagIndex === null) {
      return;
    }

    const previous = [...drawerTags];
    const compactTag = normalizeQuoteTagLabel(editingTagDraft);
    let nextTags = [...previous];
    nextTags.splice(editingTagIndex, 1, compactTag);
    nextTags = normalizeQuoteTagList(nextTags);

    if (nextTags.length > MAX_QUOTE_TAGS) {
      showToast(`You can add up to ${MAX_QUOTE_TAGS} tags.`, {
        tone: "error",
      });
      return;
    }

    setDrawerTags(nextTags);
    setEditingTagIndex(null);
    setEditingTagDraft("");
  };

  const handleCopyConversation = async () => {
    if (!isViewerConversationOwner) {
      return;
    }

    const transcript = messages
      .filter((entry) => entry.role !== "meta")
      .map((entry) => {
        const speaker = entry.role === "assistant" ? "Assistant" : "You";
        return `${speaker}: ${entry.content}`;
      })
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
      showToast("Conversation copied.", { tone: "success" });
    } catch {
      showToast("Failed to copy conversation.", { tone: "error" });
    }
  };

  const handleBodyScroll = () => {
    updateUnreadReplyState();
  };

  const handleModelSelectionChange = (nextModel: QuoteChatModel) => {
    if (!isViewerConversationOwner) {
      return;
    }

    if (nextModel === selectedModel) {
      return;
    }

    const nextModelOption =
      modelOptions.find((option) => option.id === nextModel) ||
      DEFAULT_QUOTE_CHAT_MODELS.find((option) => option.id === nextModel) ||
      null;

    setSelectedModel(nextModel);

    if (!nextModelOption) {
      return;
    }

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

  async function savePrompt(prompt: ReusablePrompt) {
    try {
      const response = await request("/api/quote-chat/prompts", { method: "POST", body: JSON.stringify(prompt) });
      if (!response.ok) throw new Error("Could not save the tool.");
      const data = await response.json() as { prompt: ReusablePrompt };
      setSavedPrompts((items) => [data.prompt, ...items.filter((item) => item.prompt !== data.prompt.prompt)]);
      showToast("Tool saved.", { tone: "success" });
    } catch {
      showToast("Could not save the tool.", { tone: "error" });
    }
  }

  const handleRetryFailedTurn = async () => {
    if (
      !isViewerConversationOwner ||
      !failedTurn ||
      isSending ||
      isSavingConversation
    ) {
      return;
    }

    await handleSend({
      messageText: failedTurn.userMessage,
      quotedTextsOverride: failedTurn.quotedTexts,
      replaceLatestTurn: failedTurn.replaceLatestTurn,
    });
  };

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (!isSending && !isSavingConversation) {
        void handleSend();
      }
    }
  };

  const handleLatestMessageEditKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
  ) => {
    if (event.key === "Escape") {
      event.preventDefault();
      handleCancelEditingLatestMessage();
      return;
    }

    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void handleDoneEditingLatestMessage();
    }
  };

  function attachQuotedText(text: string) {
    if (!activeQuote?.id && composer === initialQuoteText) setComposer("");
    setQuotedTexts((current) => [...current, text]);
    setError(null);
    setFailedTurn(null);
  }

  const selectedQuotes = new Set(quotedTexts.map((text) => text.trim()));
  const activeQuoteText = activeQuote?.quote?.trim();
  const emptyChatQuote = (quoteQueue ?? (activeQuoteText ? [activeQuoteText] : []))
    .find((text) => !selectedQuotes.has(text));
  const isInternalDrawerEnabled = !useExternalWorkspaceDrawer;
  const modalContent = (
    <div
      className={`quote-chat ${
        isInternalDrawerEnabled && isDrawerOpen ? "quote-chat--drawer-open" : ""
      }`}
      onClick={() => setComposerMenu(null)}
    >
      <div ref={headerRef} className="quote-chat__header">
        {isViewerConversationOwner ? (
          <select
            value={selectedModel}
            disabled={isSending || isLoadingModels}
            className="quote-chat__model-select"
            onClick={(event) => event.stopPropagation()}
            onChange={(event) =>
              handleModelSelectionChange(event.target.value as QuoteChatModel)
            }
          >
            {(isLoadingModels ? [] : modelOptions).map((option) => (
              <option
                key={option.id}
                value={option.id}
              >
                {option.label}
              </option>
            ))}
            {isLoadingModels ? (
              <option value={selectedModel}>
                {selectedModelOption?.label || "Loading models..."}
              </option>
            ) : null}
          </select>
        ) : (
          <div />
        )}

        <div
          className="quote-chat__header-actions"
          onClick={(event) => event.stopPropagation()}
        >
          {onDock ? (
            <button
              type="button"
              className="quote-chat__header-action"
              onClick={onDock}
              aria-label="Show conversations beside the PDF"
              title="Show conversations beside the PDF"
            >
              <AppIcon name="arrow-left" size={16} />
            </button>
          ) : null}
          {isViewerConversationOwner ? (
            <>
              {!isPersonalWorkId(workId) && (
                <button
                  type="button"
                  className="quote-chat__header-action"
                  onClick={() => void handleShareConversation()}
                  disabled={!shareConversationUrl || !hasConversationId}
                  aria-label="Share this conversation"
                >
                  <AppIcon name="share" size={16} />
                </button>
              )}

              <button
                type="button"
                className="quote-chat__header-action"
                onClick={() => void handleCopyConversation()}
                aria-label="Copy conversation"
                disabled={!hasConversationId}
              >
                <AppIcon name="copy" size={16} />
              </button>

            </>
          ) : null}

          {!readOnly && (onStartNew || isInternalDrawerEnabled) && (
            <button type="button" className="quote-chat__header-action"
              onClick={onStartNew ?? (() => void handleDrawerAction())}
              aria-label={onStartNew ? "Start New Conversation" : "Quote info"}
              title={onStartNew ? "Start New Conversation" : "Quote info"}
              disabled={(Boolean(onStartNew) && !hasConversationId) || isSending || isMetadataSaving || isSavingConversation}>
              <AppIcon name={onStartNew ? "edit" : "info-circle"} size={16} />
            </button>
          )}
        </div>
      </div>

      {isInternalDrawerEnabled ? (
        <aside
          id="quote-chat-options-drawer"
          className={`quote-chat__drawer ${
            isDrawerOpen ? "quote-chat__drawer--open" : ""
          }`}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="quote-chat__drawer-content">
            <div className="quote-chat__drawer-section">
              <p className="quote-chat__drawer-label">Quote</p>
              <textarea
                className="quote-chat__drawer-quote-input"
                value={drawerQuoteText}
                disabled={!isViewerConversationOwner || isMetadataSaving}
                placeholder="Quote text"
                rows={8}
                onChange={(event) => {
                  setDrawerQuoteText(event.target.value);
                  if (error) {
                    setError(null);
                  }
                }}
              />
            </div>

            <div className="quote-chat__drawer-section">
              <p className="quote-chat__drawer-label">Page Number</p>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                id="quote-chat-page-number"
                name="qcm-page-number"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                data-1p-ignore="true"
                data-lpignore="true"
                data-bwignore="true"
                data-form-type="other"
                className="quote-chat__drawer-input"
                value={drawerPageNumber}
                placeholder="Add page number"
                disabled={!isViewerConversationOwner || isMetadataSaving}
                readOnly={!isPageNumberInputActive}
                onPointerDown={() => {
                  if (isViewerConversationOwner && !isMetadataSaving) {
                    setIsPageNumberInputActive(true);
                  }
                }}
                onFocus={() => {
                  if (isViewerConversationOwner && !isMetadataSaving) {
                    setIsPageNumberInputActive(true);
                  }
                }}
                onBlur={() => setIsPageNumberInputActive(false)}
                onChange={(event) => {
                  setDrawerPageNumber(event.target.value.replace(/[^\d]/g, ""));
                  if (error) {
                    setError(null);
                  }
                }}
              />
            </div>

            <div className="quote-chat__drawer-section">
              <p className="quote-chat__drawer-label">Tags</p>
              <div className="quote-chat__tag-list">
                {drawerTags.map((tag, index) => {
                  const isEditingTag = editingTagIndex === index;

                  return (
                    <div
                      className="quote-chat__tag-chip"
                      key={`${tag}-${index}`}
                    >
                      {isEditingTag ? (
                        <input
                          type="text"
                          className="quote-chat__tag-chip-input"
                          value={editingTagDraft}
                          autoFocus
                          onChange={(event) =>
                            setEditingTagDraft(event.target.value)
                          }
                          onBlur={handleCommitTagEdit}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              handleCommitTagEdit();
                            }
                            if (event.key === "Escape") {
                              event.preventDefault();
                              setEditingTagIndex(null);
                              setEditingTagDraft("");
                            }
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          className="quote-chat__tag-chip-label"
                          onClick={() => {
                            if (!isViewerConversationOwner) {
                              return;
                            }

                            setEditingTagIndex(index);
                            setEditingTagDraft(tag);
                          }}
                        >
                          {tag}
                        </button>
                      )}
                      <button
                        type="button"
                        className="quote-chat__tag-chip-remove"
                        aria-label={`Remove ${tag} tag`}
                        onClick={() => handleRemoveTag(index)}
                        disabled={
                          !isViewerConversationOwner || isMetadataSaving
                        }
                      >
                        <AppIcon name="close" size={9} />
                      </button>
                    </div>
                  );
                })}

                <input
                  type="text"
                  className="quote-chat__tag-input"
                  value={tagDraft}
                  disabled={!isViewerConversationOwner || isMetadataSaving}
                  placeholder="Add tag..."
                  onChange={(event) => setTagDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      handleAddTag();
                    }
                  }}
                  onBlur={() => {
                    if (tagDraft.trim()) {
                      handleAddTag();
                    }
                  }}
                />
              </div>
            </div>
          </div>
        </aside>
      ) : null}

      {isInternalDrawerEnabled && activeQuote?.id && isDrawerOpen ? (
        <button
          type="button"
          className="quote-chat__delete-fab"
          onClick={() => void handleClear()}
          disabled={!isViewerConversationOwner || isClearing}
          aria-label="Delete conversation"
          title="Delete conversation"
        >
          <AppIcon name="trash" size={14} />
        </button>
      ) : null}

      <div
        ref={bodyRef}
        className="quote-chat__body"
        onScroll={handleBodyScroll}
        style={{
          paddingTop: `${bodyInsets.top}px`,
          paddingBottom: `${bodyInsets.bottom}px`,
        }}
      >
        {isLoadingHistory ? (
          <div className="quote-chat__empty">Loading conversation...</div>
        ) : (
          <>
            {messages.map((message) => {
              if (message.role === "meta") {
                return <ConversationDivider key={message.id} title={message.content} message={message.meta_detail} />;
              }

              const isLatestEditableUser =
                isViewerConversationOwner &&
                message.role === "user" &&
                message.id === latestUserMessageId;
              const isEditingLatestUser =
                isLatestEditableUser && editingMessageId === message.id;
              const isUserMessage = message.role === "user";
              const isAssistantMessage = message.role === "assistant";
              const rowClassName = [
                "quote-chat-message",
                `quote-chat-message--${message.role}`,
                isLatestEditableUser ? "quote-chat-message--editable" : "",
                isAssistantMessage ? "quote-chat-message--copyable" : "",
                isEditingLatestUser ? "quote-chat-message--editing" : "",
              ]
                .filter(Boolean)
                .join(" ");

              return (
                <div
                  key={message.id}
                  ref={(node) => {
                    if (node) {
                      replyRefs.current.set(message.id, node);
                    } else {
                      replyRefs.current.delete(message.id);
                    }
                  }}
                  className={rowClassName}
                >
                  {isUserMessage && !isEditingLatestUser ? (
                    <div className="quote-chat-message__hover-actions">
                      <button
                        type="button"
                        className="quote-chat-message__hover-button"
                        onClick={() =>
                          void handleCopyMessage(
                            [...(message.quoted_texts ?? []), message.content]
                              .filter(Boolean)
                              .join("\n\n"),
                          )
                        }
                        disabled={isSending}
                        aria-label="Copy message"
                        title="Copy message"
                      >
                        <AppIcon name="copy" size={22} />
                      </button>
                      {isLatestEditableUser &&
                      !pendingUserMessage &&
                      !failedTurn ? (
                        <button
                          type="button"
                          className="quote-chat-message__hover-button"
                          onClick={handleStartEditingLatestMessage}
                          disabled={isSending}
                          aria-label="Edit latest message"
                          title="Edit latest message"
                        >
                          <AppIcon name="edit" size={18} />
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="quote-chat-message__bubble">
                    {isUserMessage ? (
                      <QuotedTextCards
                        texts={message.quoted_texts ?? []}
                        expanded={areQuotedTextsExpanded}
                        onToggle={toggleQuotedTexts}
                      />
                    ) : null}
                    {isEditingLatestUser ? (
                      <>
                        <div className="quote-chat-message__edit-shell">
                          <textarea
                            ref={(node) => {
                              editingTextareaRef.current = node;
                              resizeTextarea(node);
                            }}
                            value={editingDraft}
                            onChange={(event) => {
                              setEditingDraft(event.target.value);
                              resizeTextarea(event.currentTarget);
                            }}
                            onKeyDown={handleLatestMessageEditKeyDown}
                            className="quote-chat-message__edit-input"
                            autoFocus
                          />
                        </div>
                        <div className="quote-chat-message__edit-actions">
                          <button
                            type="button"
                            className="quote-chat-message__edit-button quote-chat-message__edit-button--ghost"
                            onClick={handleCancelEditingLatestMessage}
                            disabled={isSending}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="quote-chat-message__edit-button quote-chat-message__edit-button--primary"
                            onClick={() =>
                              void handleDoneEditingLatestMessage()
                            }
                            disabled={
                              isSending ||
                              (!editingDraft.trim() && !message.quoted_texts?.length) ||
                              isEditingMessageUnchanged
                            }
                          >
                            Update
                          </button>
                        </div>
                      </>
                    ) : isAssistantMessage ? (
                      <ConversationReply message={message} savedPrompts={savedPrompts}
                        onSavePrompt={isViewerConversationOwner ? (prompt) => void savePrompt(prompt) : undefined} />
                    ) : (
                      <>
                        {formatMessageContent(message.content).map(
                          (paragraph, index) => (
                            <p
                              key={`${message.id}-${index}`}
                              className="quote-chat-message__text"
                            >
                              {paragraph}
                            </p>
                          ),
                        )}
                      </>
                    )}
                  </div>
                  {isAssistantMessage ? (
                    <button
                      type="button"
                      className="quote-chat-message__copy-action"
                      onClick={() => void handleCopyMessage(message.content)}
                      aria-label="Copy response"
                      title="Copy response"
                    >
                      <AppIcon name="copy" size={22} />
                    </button>
                  ) : null}
                </div>
              );
            })}
            {pendingUserMessage ? (
              <div className="quote-chat-message quote-chat-message--user">
                <div className="quote-chat-message__bubble">
                  <QuotedTextCards
                    texts={pendingUserMessage.quotedTexts}
                    expanded={areQuotedTextsExpanded}
                    onToggle={toggleQuotedTexts}
                  />
                  {formatMessageContent(pendingUserMessage.userMessage).map(
                    (paragraph, index) => (
                      <p
                        key={`pending-${index}`}
                        className="quote-chat-message__text"
                      >
                        {paragraph}
                      </p>
                    ),
                  )}
                </div>
              </div>
            ) : null}
            {isSending ? (
              <div className="quote-chat-message quote-chat-message--assistant">
                <div
                  className="quote-chat-message__loading-bubble"
                  aria-label="Generating response"
                >
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            ) : null}
            {!isSending && failedTurn ? (
              <>
                {failedTurn.replaceLatestTurn ? (
                  <div className="quote-chat-message quote-chat-message--user">
                    <div className="quote-chat-message__bubble">
                      <QuotedTextCards
                        texts={failedTurn.quotedTexts}
                        expanded={areQuotedTextsExpanded}
                        onToggle={toggleQuotedTexts}
                      />
                      {formatMessageContent(failedTurn.userMessage).map(
                        (paragraph, index) => (
                          <p
                            key={`failed-user-${index}`}
                            className="quote-chat-message__text"
                          >
                            {paragraph}
                          </p>
                        ),
                      )}
                    </div>
                  </div>
                ) : null}
                <ConversationFailure issue={failedTurn.issue} disabled={isSavingConversation}
                  onRetry={() => void handleRetryFailedTurn()} />
              </>
            ) : null}
            {!messages.length && !pendingUserMessage && !failedTurn ? (
              <div className="quote-chat__empty quote-chat__empty--placeholder">
                {emptyChatQuote ? (
                  <div className="quote-chat__quote-preview reader-quote-preview-width">
                    <blockquote key={emptyChatQuote} className="reader-prose reader-quote-preview">
                      <OpeningWord text={emptyChatQuote} />
                    </blockquote>
                    {isViewerConversationOwner && (
                      <div className="quote-chat__quote-preview-action">
                        <PanelButton variant="bordered" size="sm" onClick={() => {
                          attachQuotedText(emptyChatQuote);
                          composerRef.current?.focus();
                        }}>
                          {quotedTexts.length ? "Add to conversation" : "Start a conversation"}
                        </PanelButton>
                      </div>
                    )}
                  </div>
                ) : bookTitle}
              </div>
            ) : null}
          </>
        )}
      </div>

      {!showScrollToBottom ? null : (
        <button
          type="button"
          className="quote-chat__scroll-to-bottom"
          style={{
            bottom: `${Math.max(bodyInsets.bottom - 16, 96)}px`,
          }}
          onClick={(event) => {
            event.stopPropagation();
            lastSeenReplyIdRef.current = Math.max(
              lastSeenReplyIdRef.current,
              getLatestConversationEntryId(messages),
            );
            setShowScrollToBottom(false);
            scrollToBottom("smooth");
          }}
        >
          New replies below
        </button>
      )}

      {isViewerConversationOwner ? (
        <ConversationComposer
          areaRef={composerAreaRef}
          inputRef={composerRef}
          value={composer}
          texts={quotedTexts}
          expanded={areQuotedTextsExpanded}
          onToggle={toggleQuotedTexts}
          onRemove={(index) => {
            setQuotedTexts((current) => current.filter((_, item) => item !== index));
            setFailedTurn(null);
          }}
          onPaste={attachQuotedText}
          onChange={(value) => {
            setComposer(value);
            setError(null);
            setFailedTurn(null);
          }}
          onKeyDown={handleComposerKeyDown}
          placeholder="Paste quotes from book, @ to use tools, ask anything..."
          sending={isSending}
          saving={isSavingConversation}
          error={error}
          menu={composerMenu}
          setMenu={setComposerMenu}
          tools={savedPrompts}
          selectedTools={selectedTools}
          onSelectTool={(tool, nextValue) => {
            setComposer(nextValue);
            setSelectedTools((current) => [...current, tool]);
            setFailedTurn(null);
            setError(null);
          }}
          onRemoveTool={(tool) => {
            setSelectedTools((current) => current.filter(({ prompt }) => prompt !== tool.prompt));
            setFailedTurn(null);
            setError(null);
          }}
          levels={supportedThinking}
          thinking={currentThinking}
          onThinkingChange={setThinkingLevel}
          onSend={() => void handleSend()}
        />
      ) : null}
    </div>
  );

  if (renderMode === "modal") {
    return modalContent;
  }

  return (
    <div className="quote-chat-card quote-chat-card--embedded">
      {modalContent}
    </div>
  );
}
