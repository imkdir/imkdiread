import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import type { ConversationMessage, Quote } from "../types";
import { AppIcon } from "./AppIcon";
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
  type QuoteChatModelOption,
  type QuoteChatModel,
  type ThinkingLevel,
} from "../services/quoteConversationService";
import {
  parseAssistantMessageSections,
  renderAssistantBlocks,
} from "./quoteConversationMarkdown";
import { request } from "../utils/APIClient";
import { ConversationTools, type ComposerMenu } from "./ConversationTools";
import { splitPromptSuggestions, type ReusablePrompt } from "../utils/conversationPrompts";
import "./QuoteConversation.css";

export type QuoteConversationTheme = "dark" | "light";
export type QuoteConversationRenderMode = "modal" | "embedded";

const DEFAULT_QUOTE_CHAT_MODEL = DEFAULT_QUOTE_CHAT_MODELS[0].id;
const QUOTE_CONVERSATION_THEME_STORAGE_KEY = "quote-conversation-theme";
const MAX_QUOTE_TAGS = 30;

export interface QuoteConversationProps {
  isOpen?: boolean;
  workId: string;
  quote?: Quote | null;
  initialQuoteText?: string;
  initialPageNumber?: string;
  initialDrawerOpen?: boolean;
  initialInstruction?: string;
  forceScrollToBottomOnOpen?: boolean;
  onClose?: () => void;
  onCollapse?: () => void;
  onDock?: () => void;
  onRefresh?: () => void;
  renderMode?: QuoteConversationRenderMode;
  theme?: QuoteConversationTheme;
  onThemeChange?: (theme: QuoteConversationTheme) => void;
  readOnly?: boolean;
  forceDrawerClosed?: boolean;
  onDrawerOpenChange?: (isOpen: boolean) => void;
  useExternalWorkspaceDrawer?: boolean;
  onStartNew?: () => void;
}

function loadQuoteConversationTheme(): QuoteConversationTheme {
  if (typeof window === "undefined") {
    return "dark";
  }

  const stored = window.localStorage.getItem(
    QUOTE_CONVERSATION_THEME_STORAGE_KEY,
  );
  return stored === "light" ? "light" : "dark";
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

function resizeTextarea(
  textarea: HTMLTextAreaElement | null,
  options?: { maxLines?: number },
) {
  if (!textarea) {
    return;
  }

  const computedStyle = window.getComputedStyle(textarea);
  const lineHeight = Number.parseFloat(computedStyle.lineHeight) || 24;
  const borderTop = Number.parseFloat(computedStyle.borderTopWidth) || 0;
  const borderBottom = Number.parseFloat(computedStyle.borderBottomWidth) || 0;
  const maxLines = options?.maxLines;
  const maxHeight = maxLines
    ? lineHeight * maxLines + borderTop + borderBottom
    : Number.POSITIVE_INFINITY;

  textarea.style.height = "auto";
  const nextHeight = Math.min(textarea.scrollHeight, maxHeight);
  textarea.style.height = `${nextHeight}px`;
  textarea.style.overflowY =
    textarea.scrollHeight > maxHeight ? "auto" : "hidden";
}

function getLatestConversationTurn(messages: ConversationMessage[]) {
  let assistantIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === "assistant") {
      assistantIndex = index;
      break;
    }
  }

  let userIndex = -1;
  const searchStart =
    assistantIndex >= 0 ? assistantIndex - 1 : messages.length - 1;
  for (let index = searchStart; index >= 0; index -= 1) {
    if (messages[index]?.role === "user") {
      userIndex = index;
      break;
    }
  }

  const removableIds = new Set<number>();
  if (userIndex >= 0) {
    removableIds.add(messages[userIndex].id);
  }
  if (assistantIndex > userIndex) {
    removableIds.add(messages[assistantIndex].id);
  }

  return {
    userIndex,
    assistantIndex,
    userEntry: userIndex >= 0 ? messages[userIndex] : null,
    assistantEntry:
      assistantIndex > userIndex ? messages[assistantIndex] : null,
    remaining: messages.filter((message) => !removableIds.has(message.id)),
  };
}

interface ConversationTurnReplacementTarget {
  userEntryId: number;
  assistantEntryId: number | null;
  insertionIndex: number;
}

function applyOptimisticTurnReplacement(
  messages: ConversationMessage[],
  replacementTarget: ConversationTurnReplacementTarget,
  userMessage: string,
) {
  return messages.flatMap((entry) => {
    if (
      replacementTarget.assistantEntryId !== null &&
      entry.id === replacementTarget.assistantEntryId
    ) {
      return [];
    }

    if (entry.id === replacementTarget.userEntryId) {
      return [{ ...entry, content: userMessage }];
    }

    return [entry];
  });
}

function applyResolvedTurnReplacement(
  messages: ConversationMessage[],
  replacementTarget: ConversationTurnReplacementTarget,
  replacementEntries: ConversationMessage[],
) {
  const filteredMessages = messages.filter((entry) => {
    if (entry.id === replacementTarget.userEntryId) {
      return false;
    }

    if (
      replacementTarget.assistantEntryId !== null &&
      entry.id === replacementTarget.assistantEntryId
    ) {
      return false;
    }

    return true;
  });

  const boundedInsertionIndex = Math.max(
    0,
    Math.min(replacementTarget.insertionIndex, filteredMessages.length),
  );

  return [
    ...filteredMessages.slice(0, boundedInsertionIndex),
    ...replacementEntries,
    ...filteredMessages.slice(boundedInsertionIndex),
  ];
}

function getLatestConversationEntry(messages: ConversationMessage[]) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role !== "meta") {
      return messages[index];
    }
  }

  return null;
}

function getLatestConversationEntryId(messages: ConversationMessage[]) {
  return getLatestConversationEntry(messages)?.id || 0;
}

function createConversationMetaMessage(
  id: number,
  metaType: NonNullable<ConversationMessage["meta_type"]>,
  content: string,
): ConversationMessage {
  return {
    id,
    role: "meta",
    content,
    created_at: new Date().toISOString(),
    quote_id: 0,
    meta_type: metaType,
    meta_display: "divider",
  };
}

function mergeTrailingMetaMessage(
  messages: ConversationMessage[],
  nextMessage: ConversationMessage,
) {
  let trailingStart = messages.length;
  while (trailingStart > 0 && messages[trailingStart - 1]?.role === "meta") {
    trailingStart -= 1;
  }

  const leadingMessages = messages.slice(0, trailingStart);
  const trailingMessages = messages.slice(trailingStart).filter((message) => {
    return !(
      message.role === "meta" &&
      message.meta_type &&
      message.meta_type === nextMessage.meta_type
    );
  });

  return [...leadingMessages, ...trailingMessages, nextMessage];
}

interface UserConversationTurn {
  userMessage: string;
  quotedTexts: string[];
}

interface FailedConversationTurn extends UserConversationTurn {
  errorMessage: string;
  replaceLatestTurn: boolean;
  model: QuoteChatModel;
  thinkingLevel?: ThinkingLevel;
}

function QuotedTextCards({
  texts,
  expanded,
  onToggle,
  onRemove,
}: {
  texts: string[];
  expanded: boolean;
  onToggle: () => void;
  onRemove?: (index: number) => void;
}) {
  const groupId = useId();
  if (!texts.length) return null;

  return (
    <div className="quote-chat__quoted-texts" role="group" aria-label="Quoted texts">
      {texts.map((text, index) => {
        const number = index + 1;
        const textId = `${groupId}-${number}`;
        return (
          <div className="quote-chat__quoted-card" key={index}>
            <button
              type="button"
              className="quote-chat__quoted-toggle"
              aria-label={`Quoted text ${number}`}
              aria-expanded={expanded}
              aria-controls={textId}
              aria-describedby={expanded ? textId : undefined}
              onClick={onToggle}
            >
              <span id={textId} className="quote-chat__quoted-text">
                {text}
              </span>
              <span className="quote-chat__quoted-badge" aria-hidden="true">
                {number}
              </span>
            </button>
            {onRemove ? (
              <button
                type="button"
                className="quote-chat__quoted-remove"
                aria-label={`Remove quoted text ${number}`}
                onClick={() => onRemove(index)}
              >
                ×
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function QuoteConversation({
  isOpen = true,
  workId,
  quote,
  initialQuoteText = "",
  initialPageNumber = "",
  initialDrawerOpen = false,
  initialInstruction,
  forceScrollToBottomOnOpen = true,
  onClose,
  onCollapse,
  onDock,
  onRefresh,
  renderMode = "embedded",
  theme: controlledTheme,
  onThemeChange,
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
  const [savedPrompts, setSavedPrompts] = useState<ReusablePrompt[]>([]);
  const [modelOptions, setModelOptions] = useState<QuoteChatModelOption[]>(
    DEFAULT_QUOTE_CHAT_MODELS,
  );
  const [selectedModel, setSelectedModel] = useState<QuoteChatModel>(
    DEFAULT_QUOTE_CHAT_MODEL,
  );
  const [internalTheme, setInternalTheme] = useState<QuoteConversationTheme>(
    loadQuoteConversationTheme,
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
  const theme = controlledTheme ?? internalTheme;
  const handleThemeChange = useCallback(
    (nextTheme: QuoteConversationTheme) => {
      if (controlledTheme === undefined) {
        setInternalTheme(nextTheme);
      }
      onThemeChange?.(nextTheme);
    },
    [controlledTheme, onThemeChange],
  );

  const selectedModelOption =
    modelOptions.find((option) => option.id === selectedModel) ||
    DEFAULT_QUOTE_CHAT_MODELS.find((option) => option.id === selectedModel) ||
    null;
  const supportedThinking = selectedModelOption?.thinking_levels ?? [];
  const preferredThinking = selectedModelOption?.name === "gemini-3.5-flash-lite" ? "minimal"
    : ["gemini-4-hydrogen", "gemini-4-neon"].includes(selectedModelOption?.name ?? "") ? "high" : "medium";
  const currentThinking = thinkingLevel && supportedThinking.includes(thinkingLevel)
    ? thinkingLevel : supportedThinking.includes(preferredThinking) ? preferredThinking : supportedThinking[0] ?? "medium";
  const isViewerConversationOwner =
    !readOnly &&
    (!activeQuote?.id ||
      !activeQuote.user_id ||
      activeQuote.user_id === user?.id);
  const latestConversationEntryId = getLatestConversationEntryId(messages);
  const shareConversationPath = activeQuote?.id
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
    window.localStorage.setItem(QUOTE_CONVERSATION_THEME_STORAGE_KEY, theme);
  }, [theme]);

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
    modelOverride,
    thinkingOverride,
  }: {
    messageText?: string;
    quotedTextsOverride?: string[];
    replaceLatestTurn?: boolean;
    modelOverride?: QuoteChatModel;
    thinkingOverride?: ThinkingLevel;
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
    const effectiveModel = modelOverride ?? selectedModel;
    const effectiveThinking = thinkingOverride ??
      (supportedThinking.includes(currentThinking) ? currentThinking : undefined);
    const messageForRequest = trimmedMessage;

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
        model: effectiveModel,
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
      setMessages((prev) =>
        replaceLatestTurn && replacementTarget
          ? applyResolvedTurnReplacement(
              prev,
              replacementTarget,
              data.conversations,
            )
          : [...prev, ...data.conversations],
      );
      if (
        isNewQuoteConversation ||
        replaceLatestTurn ||
        !hasConversationId
      ) {
        onRefresh?.();
      }
    } catch (sendError) {
      const errorMessage =
        sendError instanceof Error
          ? sendError.message
          : "Failed to send quote chat.";
      if (replacementTarget) {
        setMessages((current) =>
          applyResolvedTurnReplacement(current, replacementTarget, replacedEntries),
        );
      } else {
        setComposer(messageForRequest);
        setQuotedTexts(attachedTexts);
      }
      setFailedTurn({
        ...sentTurn,
        errorMessage,
        replaceLatestTurn,
        model: effectiveModel,
        thinkingLevel: effectiveThinking,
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
      if (!response.ok) throw new Error("Could not save the prompt.");
      const data = await response.json() as { prompt: ReusablePrompt };
      setSavedPrompts((items) => [data.prompt, ...items.filter((item) => item.prompt !== data.prompt.prompt)]);
      showToast("Prompt saved to tools.", { tone: "success" });
    } catch {
      showToast("Could not save the prompt.", { tone: "error" });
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

    setSelectedModel(failedTurn.model);
    setThinkingLevel(failedTurn.thinkingLevel);

    await handleSend({
      messageText: failedTurn.userMessage,
      quotedTextsOverride: failedTurn.quotedTexts,
      replaceLatestTurn: failedTurn.replaceLatestTurn,
      modelOverride: failedTurn.model,
      thinkingOverride: failedTurn.thinkingLevel,
    });
  };

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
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

  const cardClassName = `quote-chat-card quote-chat-card--${theme}`;
  const isInternalDrawerEnabled = !useExternalWorkspaceDrawer;
  const modalContent = (
    <div
      className={`quote-chat quote-chat--${theme} ${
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
          {onCollapse ? (
            <button
              type="button"
              className="quote-chat__header-action"
              onClick={onCollapse}
              aria-label="Collapse conversations"
              title="Collapse conversations"
            >
              <AppIcon name="close" size={16} />
            </button>
          ) : null}
          {isViewerConversationOwner ? (
            <>
              <button
                type="button"
                className="quote-chat__header-action"
                onClick={() => void handleShareConversation()}
                disabled={!shareConversationUrl || !hasConversationId}
                aria-label="Share this conversation"
              >
                <AppIcon name="share" size={16} />
              </button>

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
              disabled={isSending || isMetadataSaving || isSavingConversation}>
              {onStartNew ? (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              ) : <AppIcon name="info-circle" size={16} />}
            </button>
          )}
          {onStartNew && (
            <button type="button" className="quote-chat__header-action"
              aria-label={theme === "dark" ? "Light theme" : "Dark theme"}
              title={theme === "dark" ? "Light theme" : "Dark theme"}
              onClick={() => handleThemeChange(theme === "dark" ? "light" : "dark")}>
              <AppIcon name={theme === "dark" ? "sun" : "moon"} size={16} />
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

      {isInternalDrawerEnabled && isDrawerOpen ? (
        <div
          className="quote-chat__drawer-bottom-controls"
          onClick={(event) => event.stopPropagation()}
        >
          <div
            className="quote-chat__theme-toggle quote-chat__theme-toggle--compact"
            role="group"
            aria-label="Theme"
          >
            <button
              type="button"
              className={`quote-chat__theme-option ${
                theme === "dark" ? "quote-chat__theme-option--active" : ""
              }`}
              onClick={() => handleThemeChange("dark")}
              aria-label="Dark theme"
              title="Dark theme"
            >
              <AppIcon name="moon" size={12} />
            </button>
            <button
              type="button"
              className={`quote-chat__theme-option ${
                theme === "light" ? "quote-chat__theme-option--active" : ""
              }`}
              onClick={() => handleThemeChange("light")}
              aria-label="Light theme"
              title="Light theme"
            >
              <AppIcon name="sun" size={12} />
            </button>
          </div>
        </div>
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
                return (
                  <div
                    key={message.id}
                    className="quote-chat-message quote-chat-message--meta"
                  >
                    <div className="quote-chat-message__meta-divider">
                      <span>{message.content}</span>
                    </div>
                  </div>
                );
              }

              const isLatestEditableUser =
                isViewerConversationOwner &&
                message.role === "user" &&
                message.id === latestUserMessageId;
              const isEditingLatestUser =
                isLatestEditableUser && editingMessageId === message.id;
              const isUserMessage = message.role === "user";
              const isAssistantMessage = message.role === "assistant";
              const suggestions = isAssistantMessage ? splitPromptSuggestions(message.content) : null;
              const assistantSections = suggestions ? parseAssistantMessageSections(suggestions.answer) : null;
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
                      <div className="quote-chat-message__rich-content">
                        {renderAssistantBlocks(
                          assistantSections?.contentBlocks || [],
                          `${message.id}-content`,
                        )}
                        {suggestions?.prompts.map((prompt, index) => (
                          <div className="conversation-prompt-card" key={index}>
                            <strong>{prompt.title}</strong>
                            <p>{prompt.prompt}</p>
                            {isViewerConversationOwner && (
                              <button type="button" className="quote-chat__inline-item"
                                disabled={savedPrompts.some((item) => item.prompt === prompt.prompt)}
                                onClick={() => void savePrompt(prompt)}>
                                {savedPrompts.some((item) => item.prompt === prompt.prompt) ? "Saved to tools" : "Save to tools"}
                              </button>
                            )}
                          </div>
                        ))}
                        {assistantSections?.translatorNoteBlocks?.length ? (
                          <div className="quote-chat-message__note-card">
                            <p className="quote-chat-message__note-label">
                              Translator note
                            </p>
                            <div className="quote-chat-message__note-content">
                              {renderAssistantBlocks(
                                assistantSections.translatorNoteBlocks,
                                `${message.id}-note`,
                              )}
                            </div>
                          </div>
                        ) : null}
                      </div>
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
                <div className="quote-chat-message quote-chat-message--assistant quote-chat-message--retryable">
                  <div className="quote-chat-message__bubble">
                    <div className="quote-chat-message__error-card">
                      {formatMessageContent(failedTurn.errorMessage).map(
                        (paragraph, index) => (
                          <p
                            key={`failed-error-${index}`}
                            className="quote-chat-message__error-text"
                          >
                            {paragraph}
                          </p>
                        ),
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="quote-chat-message__retry-action"
                    onClick={() => void handleRetryFailedTurn()}
                    disabled={isSending || isSavingConversation}
                    aria-label="Try again"
                    title="Try again"
                  >
                    <AppIcon name="retry" size={20} />
                  </button>
                </div>
              </>
            ) : null}
            {!messages.length && !pendingUserMessage && !failedTurn ? (
              <div className="quote-chat__empty">
                {activeQuote
                  ? "Start asking about this quote."
                  : "Paste a quote, choose a tool if you want one, and send."}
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
        <div ref={composerAreaRef} className="quote-chat__composer">
          <div className="quote-chat__composer-frame">
            <QuotedTextCards
              texts={quotedTexts}
              expanded={areQuotedTextsExpanded}
              onToggle={toggleQuotedTexts}
              onRemove={(index) => {
                setQuotedTexts((current) => current.filter((_, item) => item !== index));
                setFailedTurn(null);
              }}
            />
            <textarea
              ref={(node) => {
                composerRef.current = node;
                resizeTextarea(node, { maxLines: 5 });
              }}
              value={composer}
              onPaste={(event) => {
                const text = event.clipboardData.getData("text/plain");
                if (!text.trim()) return;
                event.preventDefault();
                if (!activeQuote?.id && composer === initialQuoteText) setComposer("");
                setQuotedTexts((current) => [...current, text]);
                setError(null);
                setFailedTurn(null);
              }}
              onChange={(event) => {
                setComposer(event.target.value);
                setError(null);
                if (failedTurn) {
                  setFailedTurn(null);
                }
                resizeTextarea(event.currentTarget, { maxLines: 5 });
              }}
              onKeyDown={handleComposerKeyDown}
              className="quote-chat__textarea"
              placeholder={
                activeQuote
                  ? "Ask a follow-up about this quote..."
                  : "Paste your quote here..."
              }
              disabled={isSending || isSavingConversation}
              autoFocus
            />

            <div className="quote-chat__controls">
              <ConversationTools
                disabled={isSending || isSavingConversation}
                menu={composerMenu}
                setMenu={setComposerMenu}
                prompts={savedPrompts}
                onInsert={(prompt) => {
                  setComposer((current) => current.trim() ? `${current}

${prompt}` : prompt);
                  setFailedTurn(null);
                  setError(null);
                  composerRef.current?.focus();
                }}
                levels={supportedThinking}
                thinking={currentThinking}
                onThinkingChange={setThinkingLevel}
              />

              <button
                type="button"
                className="quote-chat__send quote-chat__send--icon"
                onClick={() => void handleSend()}
                disabled={
                  isSending ||
                  isSavingConversation ||
                  (!composer.trim() && !quotedTexts.length)
                }
                aria-label={isSending ? "Sending message" : "Send message"}
                title={isSending ? "Sending..." : "Send"}
              >
                <AppIcon name="send" size={22} />
              </button>
            </div>
          </div>

          {error && <p className="quote-chat__error">{error}</p>}
        </div>
      ) : null}
    </div>
  );

  if (renderMode === "modal") {
    return modalContent;
  }

  return (
    <div className={`${cardClassName} quote-chat-card--embedded`}>
      {modalContent}
    </div>
  );
}
