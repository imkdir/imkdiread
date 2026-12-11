import type { QueuedConversationQuote } from "../domain/conversationPresentation";
import { acquireMutationResources, admitRecoverableMutation, recoveryExecuting, quoteRecord, conversationDraft } from "../application/mutationAdmission";
import { invalidateQueries } from "../application/queryInvalidation";
import { mutationIssue } from "../application/mutationLifecycle";
import { QueryLifecycle } from "../application/queryLifecycle";
import { useSharedQuery } from "./useSharedQuery";
import { createAccountController, isCurrentAccountScope } from "../application/accountScope";
import type { SelectedConversationTool, ReusablePrompt, SavedPrompt } from "../domain/knowledge";
import { readerScopeMatches, isPersonalWorkId } from "../../../shared/readerIdentity.mjs";
import { usePersonalLibraryInstance, usePdfDocumentStore } from "../components/PersonalLibraryContext";
import { QuotePageSourceContext } from "../components/QuotePageSourceContext";
import { assembleQuotePages, addPageAttachments, pageAttachmentKey, MAX_PAGE_ATTACHMENTS, type PageAttachment } from "../services/quotePageContext";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { geminiKeyHeaders, readGeminiKey } from "../services/conversationPreferences";
import { useDefaultConversationModel, useHasGeminiKey } from "./useConversationPreferences";
import { useAuth } from "../components/AuthContext";
import {
  ConversationRequestError,
  DEFAULT_QUOTE_CHAT_MODELS,
  fetchConversationHistory,
  clearQuoteChat,
  quoteChatModelsQuery,
  savedToolsQuery,
  saveConversationTool,
  deleteConversationTool,
  sendQuoteChatMessage,
  checkConversationReceipt,
  type ConversationIssue,
  type ConversationProgress,
  type QuoteChatModel,
  type QuoteChatRequest,
  type ThinkingLevel,
} from "../services/quoteConversationService";
import type { ConversationMessage, Quote } from "../types";
import { acknowledgeConversationHistory, findPendingConversationKey, readPendingConversation, retainPendingConversation, releasePendingConversation, pendingConversationId, pendingConversationWorkId, pendingConversationResources, conversationReceipt, restorePendingConversationAdmissions } from "../services/pendingConversationRequest";
import { getDraftText, type ConversationDraft } from "../utils/conversationDraft";
import { normalizeQuoteText, type AttachQuoteHandler, type QuotePdfSource } from "../utils/quoteText";
import { stripSelectedToolsFromMessage } from "../utils/conversationPrompts";
import {
  applyOptimisticTurnReplacement,
  applyResolvedTurnReplacement,
  createConversationMetaMessage,
  getLatestConversationEntry,
  getLatestConversationEntryId,
  getLatestConversationTurn,
  mergeTrailingMetaMessage,
  reconcileConversationHistory,
} from "../utils/conversationTurns";


const EMPTY_SAVED_PROMPTS: SavedPrompt[] = [];

function normalizeConversationText(content: string) {
  return String(content || "").trim();
}

type DraftAttachment = { kind: "quote"; text: string; queuedIds?: number[] }
  | { kind: "page"; ref: PageAttachment; captureId?: string; undone?: boolean };

function attachedPages(items: DraftAttachment[]) {
  return items.flatMap(item => item.kind === "page" && !item.undone ? [item.ref] : []);
}

function restoreDraftAttachments(texts: string[], pages: PageAttachment[], previous: DraftAttachment[] = []): DraftAttachment[] {
  // A reconstructed failed draft may still contain host-owned notes. Reuse
  // matching entries once, without putting their local IDs on the wire.
  const available = previous.filter(item => item.kind === "quote");
  const quotes = texts.map(text => {
    const index = available.findIndex(item => item.text === text);
    return index >= 0 ? available.splice(index, 1)[0] : { kind: "quote" as const, text };
  });
  return [...quotes, ...pages.map(ref => ({ kind: "page" as const, ref }))];
}

function appendDraftPages(items: DraftAttachment[], incoming: PageAttachment[], captureId?: string): DraftAttachment[] {
  const existing = attachedPages(items);
  const added = addPageAttachments(existing, incoming).slice(existing.length);
  return added.length ? [...items, ...added.map(ref => ({ kind: "page" as const, ref, captureId }))] : items;
}

export interface UserConversationTurn {
  userMessage: string;
  quotedTexts: string[];
  pageAttachments?: PageAttachment[];
  selectedTools?: SelectedConversationTool[];
}

export interface FailedConversationTurn extends UserConversationTurn {
  issue: ConversationIssue;
  replaceLatestTurn: boolean;
  request: QuoteChatRequest;
  receiptOnly?: boolean;
}

export interface UseQuoteConversationOptions {
  isOpen?: boolean;
  workId: string;
  logicalWorkId?: string;
  quote?: Quote | null;
  selectedQuoteId?: number | null;
  initialQuoteText?: string;
  initialQuotedTexts?: string[];
  queuedQuotes?: readonly QueuedConversationQuote[];
  onQueuedQuotesAdopted?: (ids: readonly number[]) => void;
  onQueuedQuotesRemoved?: (ids: readonly number[]) => void;
  initialPageAttachments?: PageAttachment[];
  initialPageNumber?: number | null;
  initialPdfSource?: QuotePdfSource;
  forceScrollToBottomOnOpen?: boolean;
  readOnly?: boolean;
  onRefresh?: () => void;
  onQuoteCommitted?: (id: number) => void;
  onRegisterAttachQuote?: (
    handler: AttachQuoteHandler | null,
  ) => void;
}

export function useQuoteConversation({
  isOpen = true,
  workId,
  logicalWorkId,
  quote,
  selectedQuoteId,
  initialQuoteText = "",
  initialQuotedTexts = [],
  queuedQuotes,
  onQueuedQuotesAdopted,
  onQueuedQuotesRemoved,
  initialPageAttachments,
  initialPageNumber = null,
  initialPdfSource,
  forceScrollToBottomOnOpen = true,
  readOnly = false,
  onRefresh,
  onQuoteCommitted,
  onRegisterAttachQuote,
}: UseQuoteConversationOptions) {
  const { user, scope } = useAuth();
  const library = usePersonalLibraryInstance();
  const pdfStore = usePdfDocumentStore();
  const pageSources = useContext(QuotePageSourceContext);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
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
  const location = useLocation();
  const searchTarget = location.state?.searchQuoteId === initialQuoteId && Number.isSafeInteger(location.state?.searchMessageId) ? Number(location.state.searchMessageId) : undefined;
  const initialScrollPolicy = useRef(forceScrollToBottomOnOpen && !searchTarget);
  const focusedSearchTarget = useRef<number | undefined>(undefined);
  const recoveryKey = user?.id && !readOnly ? findPendingConversationKey(user.id, workId, initialQuoteId, logicalWorkId,
    initialQuoteId ? undefined : library.getSnapshot().catalogue.find(work => work.catalogueWorkId === (logicalWorkId || workId))?.id) : null;
  const [recoveredRequest] = useState(() => readPendingConversation(recoveryKey));
  const [recoveredId] = useState(() => pendingConversationId(recoveryKey));
  const pendingStorageRef = useRef<string | null>(recoveredId ? recoveryKey : null);
  const hasLoadedHistoryRef = useRef(false);
  const scrollFrameRef = useRef<number | null>(null);
  const revisionRef = useRef<string | undefined>(undefined);
  const historyReadyRef = useRef(!initialQuoteId);
  const [historyReload, setHistoryReload] = useState(0);
  const [historyError, setHistoryError] = useState<string | null>(null);

  useLayoutEffect(() => {
    const session = createAccountController(scope);
    sessionRef.current = session;
    return () => {
      session.abort();
      sessionRef.current = null;
    };
  }, [scope]);

  const [activeQuote, setActiveQuote] = useState<Quote | null>(quote || null);
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const temporarySession = useRef(false);
  const [composer, setComposer] = useState<ConversationDraft>(() => recoveredRequest
    ? (recoveredRequest.replaceLatestTurn ? [] : [recoveredRequest.message])
    : !initialQuoteId && initialQuoteText ? [initialQuoteText] : []);
  const [draftAttachments, setDraftAttachments] = useState<DraftAttachment[]>(() => {
    const texts = recoveredRequest?.replaceLatestTurn ? [] : recoveredRequest?.quotedTexts ?? initialQuotedTexts ?? [];
    const pages = recoveredRequest?.pageAttachments ?? initialPageAttachments ??
      (initialQuotedTexts[0]?.trim() && initialQuotedTexts[0].length <= 600 && initialPageNumber && (initialPdfSource?.sourcePdf || initialPdfSource?.sourceAssociationId)
        ? [{ pageNumber: initialPageNumber, ...initialPdfSource }] : []);
    return restoreDraftAttachments(texts, pages);
  });
  const quotedTexts = useMemo(() => draftAttachments.flatMap(item => item.kind === "quote" ? [item.text] : []), [draftAttachments]);
  const pageAttachments = useMemo(() => attachedPages(draftAttachments), [draftAttachments]);
  const orderedAttachments = useMemo(() => {
    let quoteIndex = 0;
    const ordered: ({ kind: "quote"; index: number } | { kind: "page"; ref: PageAttachment })[] = [];
    for (const item of draftAttachments) {
      if (item.kind === "quote") ordered.push({ kind: "quote", index: quoteIndex++ });
      else if (!item.undone) ordered.push(item);
    }
    return ordered;
  }, [draftAttachments]);
  const [areQuotedTextsExpanded, setAreQuotedTextsExpanded] = useState(false);
  const [editingQuoteIndex, setEditingQuoteIndex] = useState<number | null>(null);
  const [editingQuoteDraft, setEditingQuoteDraft] = useState("");
  const pendingPageNumberRef = useRef<number | null>(initialPageNumber ?? null);
  const capturedLocations = useRef(new Map<string, { pageNumber: number } & QuotePdfSource>(
    initialQuotedTexts[0] && initialPageNumber && (initialPdfSource?.sourcePdf || initialPdfSource?.sourceAssociationId)
      ? [[normalizeQuoteText(initialQuotedTexts[0]), { pageNumber: initialPageNumber, ...initialPdfSource }]]
      : [],
  ));
  // Saved conversations restore this independently of the pending request/draft.
  const [contextLimit, setContextLimit] = useState(false);
  const [pendingUserMessage, setPendingUserMessage] = useState<UserConversationTurn | null>(null);
  const [failedTurn, setFailedTurn] = useState<FailedConversationTurn | null>(() => recoveredRequest ? {
    userMessage: recoveredRequest.message,
    quotedTexts: recoveredRequest.quotedTexts ?? [],
    selectedTools: recoveredRequest.selectedTools,
    pageAttachments: recoveredRequest.pageAttachments,
    replaceLatestTurn: Boolean(recoveredRequest.replaceLatestTurn),
    request: recoveredRequest,
    issue: { message: "Previous request may have finished. Retry to recover the same request, or dismiss to abandon recovery.", retryable: true },
  } : recoveredId ? {
    userMessage: "", quotedTexts: [], replaceLatestTurn: false, receiptOnly: true,
    request: { message: "", model: "", tool: "chat", requestId: recoveredId },
    issue: { message: "A send from your earlier session may have finished. Retry to check its receipt, or dismiss to abandon recovery.", retryable: true },
  } : null);
  const [editingMessageId, setEditingMessageId] = useState<number | null>(null);
  const [editingDraft, setEditingDraft] = useState("");
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel>();
  const modelsActive = isOpen && !readOnly && Boolean(user?.id);
  const models = useSharedQuery(modelsActive ? quoteChatModelsQuery(scope) : undefined);
  const modelCapabilities = models.error === undefined ? models.data : undefined;
  const usingUserKey = useHasGeminiKey(user?.id);
  const modelOptions = (modelCapabilities?.models ?? DEFAULT_QUOTE_CHAT_MODELS.filter(model => !model.requires_user_key))
    .filter(model => !model.requires_user_key || usingUserKey);
  const supportsRequestRecovery = modelCapabilities?.supportsRequestIdempotency === true;
  const isLoadingModels = modelsActive && (models.loading || (models.data === undefined && models.error === undefined));
  const preferredModel = useDefaultConversationModel(user?.id);
  const [modelSelection, setModelSelection] = useState({ preference: preferredModel, model: preferredModel });
  const candidateModel = modelSelection.preference === preferredModel ? modelSelection.model : preferredModel;
  const selectedModel = modelOptions.some(option => option.id === candidateModel) ? candidateModel
    : modelOptions.find(option => option.id === preferredModel)?.id ?? modelOptions[0]?.id ?? DEFAULT_QUOTE_CHAT_MODELS[0].id;
  if (modelSelection.preference !== preferredModel) setModelSelection({ preference: preferredModel, model: preferredModel });
  const setSelectedModel = (model: QuoteChatModel) => setModelSelection(current =>
    current.preference === preferredModel ? { preference: preferredModel, model } : current);
  const [thinkingExpanded, setThinkingExpanded] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(Boolean(initialQuoteId));
  const [isSending, setIsSending] = useState(false);
  const [requestProgress, setRequestProgress] = useState<ConversationProgress>("responding");
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [bodyInsets, setBodyInsets] = useState({
    top: 82,
    bottom: 186,
    headerHeight: 58,
    composerHeight: 142,
  });

  const toggleQuotedTexts = useCallback(() => {
    setAreQuotedTextsExpanded((expanded) => !expanded);
  }, []);

  const selectedModelOption =
    modelOptions.find((option) => option.id === selectedModel) ||
    null;
  const supportedThinking = selectedModelOption?.thinking_levels ?? [];
  const currentThinking =
    thinkingLevel && supportedThinking.includes(thinkingLevel)
      ? thinkingLevel
      : (supportedThinking[0] ?? "low");
  const isViewerConversationOwner =
    !readOnly && Boolean(user?.id) &&
    (!activeQuote?.id || !activeQuote.user_id || activeQuote.user_id === user?.id);

  const latestConversationEntry = useMemo(() => getLatestConversationEntry(messages), [messages]);
  const latestConversationEntryId = latestConversationEntry?.id ?? 0;
  const shareConversationPath =
    !activeQuote?.quote_hidden && !isPersonalWorkId(activeQuote?.work_id ?? workId) && activeQuote?.id
      ? `/quote/${activeQuote.id}`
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
      normalizeConversationText(stripSelectedToolsFromMessage(latestTurn.userEntry?.content || ""));

  const toolsOwner = isOpen && isViewerConversationOwner && user?.id ? savedToolsQuery(scope) : undefined;
  const tools = useSharedQuery(toolsOwner);
  const savedPrompts = isViewerConversationOwner ? tools.data ?? EMPTY_SAVED_PROMPTS : EMPTY_SAVED_PROMPTS;
  const toolLoadError = !isViewerConversationOwner || tools.error === undefined ? null : tools.error instanceof Error ? tools.error.message : "Couldn’t load saved tools.";

  const isNearBottom = () => {
    const body = bodyRef.current;
    if (!body) return true;
    return body.scrollHeight - (body.scrollTop + body.clientHeight) < 80;
  };

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const session = sessionRef.current;
    window.requestAnimationFrame(() => {
      if (session?.signal.aborted) return;
      const body = bodyRef.current;
      if (!body) return;
      body.scrollTo({ top: body.scrollHeight, behavior });
    });
  }, []);

  const updateUnreadReplyState = useCallback(() => {
    const latestReply = latestConversationEntry;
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
  }, [latestConversationEntry]);

  // The parent keys this hook by account/work/selected quote (or draft).
  // A metadata refresh of the same quote must not reset a live conversation.
  useEffect(() => {
    if (!isOpen || !quoteIdRef.current) return;
    const quoteId = quoteIdRef.current;
    const session = sessionRef.current;
    historyReadyRef.current = false;
    setIsLoadingHistory(true);
    setHistoryError(null);
    const history = new QueryLifecycle({
      scope, key: JSON.stringify(["conversationHistory", workId, logicalWorkId, quoteId]),
      isActive: () => Boolean(session && !session.signal.aborted && quoteIdRef.current === quoteId),
      retrieve: signal => fetchConversationHistory(quoteId, signal),
      publish: data => {
        if (!readerScopeMatches({ id: data.quote.work_id, logicalId: data.quote.logical_work_id },
          { id: workId, logicalId: logicalWorkId })) throw new Error("This conversation belongs to another book.");
        revisionRef.current = data.revision;
        setContextLimit(Boolean(data.contextLimit));
        // A known terminal response is not an interrupted request that needs replay.
        if (!readOnly && !isSendInFlightRef.current && acknowledgeConversationHistory(scope, pendingStorageRef.current, data.contextLimit?.requestId)) {
          pendingStorageRef.current = null;
          setFailedTurn(null);
        }
        historyReadyRef.current = true;
        if (!hasLoadedHistoryRef.current) {
          lastSeenReplyIdRef.current = getLatestConversationEntryId(data.conversations);
          pendingScrollBehaviorRef.current = initialScrollPolicy.current ? "auto" : null;
          hasLoadedHistoryRef.current = true;
          setShowScrollToBottom(false);
        } else if (isNearBottom()) {
          pendingScrollBehaviorRef.current = "auto";
        } else {
          pendingUnreadCheckRef.current = true;
        }
        setActiveQuote(data.quote);
        setMessages(previous => reconcileConversationHistory(previous, data.conversations));
        setEditingMessageId(null);
        setEditingDraft("");
      },
      publishError: loadError => setHistoryError(loadError instanceof Error ? loadError.message : "Couldn’t load conversation."),
      onSettled: () => setIsLoadingHistory(false),
    });
    void history.load();
    return () => history.cancel();
  }, [historyReload, isOpen, workId, logicalWorkId, scope, readOnly]);

  async function deleteChat() {
    const session = sessionRef.current;
    const id = quoteIdRef.current;
    if (!id || !session || session.signal.aborted || isSendInFlightRef.current || !historyReadyRef.current || !isViewerConversationOwner || activeQuote?.user_id !== user?.id) return false;
    isSendInFlightRef.current = true;
    setIsSending(true); setActionError(null);
    try {
      const quoteRetained = await clearQuoteChat(id, session.signal);
      if (session.signal.aborted) return false;
      historyReadyRef.current = false;
      setMessages([]); setFailedTurn(null); setContextLimit(false); setPendingUserMessage(null);
      setEditingMessageId(null); setEditingDraft("");
      if (quoteRetained) {
        setActiveQuote(current => current && ({ ...current, explanation: null, has_conversation: false }));
        setHistoryReload(current => current + 1);
      } else {
        quoteIdRef.current = undefined;
        revisionRef.current = undefined;
        historyReadyRef.current = true;
        setActiveQuote(null);
      }
      onRefresh?.();
      return true;
    } catch (error) {
      if (!session.signal.aborted) setActionError(error instanceof Error ? error.message : "Couldn’t delete conversation.");
      return false;
    } finally {
      isSendInFlightRef.current = false;
      if (!session.signal.aborted) setIsSending(false);
    }
  }

  function reloadHistory() {
    if (isSendInFlightRef.current || !quoteIdRef.current) return;
    historyReadyRef.current = false;
    setHistoryReload((current) => current + 1);
  }

  useEffect(() => {
    if (modelsActive && models.error !== undefined) {
      setActionError(models.error instanceof Error ? models.error.message : "Couldn’t load models.");
    }
  }, [modelsActive, models.error]);

  useEffect(() => {
    if (!isOpen || !pendingUserMessage) return;
    setShowScrollToBottom(false);
    scrollToBottom("smooth");
  }, [isOpen, pendingUserMessage, scrollToBottom]);

  useEffect(() => {
    if (!isOpen || isLoadingHistory) return;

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
  }, [isOpen, isLoadingHistory, messages, scrollToBottom, updateUnreadReplyState]);

  useEffect(() => {
    if (
      !isOpen ||
      !forceScrollToBottomOnOpen || searchTarget !== undefined ||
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
  }, [forceScrollToBottomOnOpen, isLoadingHistory, isOpen, messages, scrollToBottom, searchTarget]);

  useEffect(() => {
    if (!isOpen || isLoadingHistory || searchTarget === undefined || focusedSearchTarget.current === searchTarget) return;
    const body = bodyRef.current;
    const node = replyRefs.current.get(searchTarget);
    if (!body || !node) return;
    focusedSearchTarget.current = searchTarget;
    const frame = requestAnimationFrame(() => {
      if (!body.isConnected || !node.isConnected) return;
      body.scrollTop += node.getBoundingClientRect().top - body.getBoundingClientRect().top - Math.max(24, (body.clientHeight - node.offsetHeight) / 2);
    });
    return () => { cancelAnimationFrame(frame); focusedSearchTarget.current = undefined; };
  }, [isOpen, isLoadingHistory, messages, searchTarget]);

  const syncHeaderBackdrop = useCallback(() => {
    const header = headerRef.current;
    const body = bodyRef.current;
    if (!header) return;
    if (editingQuoteIndex !== null) {
      if (header.style.getPropertyValue("--conv-header-backdrop") !== "0") {
        header.style.setProperty("--conv-header-backdrop", "0");
      }
      return;
    }
    if (!body) return;
    const progress = Math.min(1, Math.max(0, body.scrollTop / 24));
    const value = String(progress);
    if (header.style.getPropertyValue("--conv-header-backdrop") !== value) header.style.setProperty("--conv-header-backdrop", value);
  }, [editingQuoteIndex]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    syncHeaderBackdrop();
  }, [isOpen, isLoadingHistory, messages.length, syncHeaderBackdrop]);

  useLayoutEffect(() => {
    if (!isOpen) return;

    const updateInsets = () => {
      const headerHeight = headerRef.current?.offsetHeight || 0;
      const composerHeight = isViewerConversationOwner ? (composerAreaRef.current?.offsetHeight || 0) : 0;
      const top = headerHeight + 24;
      const bottom = composerHeight + 44;
      setBodyInsets((current) =>
        current.top === top &&
        current.bottom === bottom &&
        current.headerHeight === headerHeight &&
        current.composerHeight === composerHeight
          ? current
          : { top, bottom, headerHeight, composerHeight },
      );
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
    if (!isOpen || !session || session.signal.aborted || isSendInFlightRef.current || !historyReadyRef.current || isLoadingModels) return;

    if (!scope.token || !isCurrentAccountScope(scope)) {
      setError("The account session has changed. Reopen the conversation before sending.");
      return;
    }
    if (failedTurn?.request.requestId && !retryRequest) return;
    if (retryRequest?.requestId && !supportsRequestRecovery) return;
    if (retryRequest?.requestId && readPendingConversation(pendingStorageRef.current)?.requestId !== retryRequest.requestId) {
      pendingStorageRef.current = null;
      setFailedTurn(null);
      setError("This recovery is no longer pending. Review your saved conversation before sending again.");
      reloadHistory();
      return;
    }
    if (!isViewerConversationOwner) return;

    const effectiveRawMessage = messageText ?? getDraftText(composer);
    const trimmedMessage = effectiveRawMessage.trim();
    const attachedTexts =
      retryRequest?.quotedTexts ?? quotedTextsOverride ??
      (replaceLatestTurn ? (latestTurn.userEntry?.quoted_texts ?? []) : quotedTexts);
    const effectiveThinking = supportedThinking.includes(currentThinking)
      ? currentThinking
      : undefined;
    if (messageText === undefined && composer.some((part) => typeof part === "number" && !savedPrompts.some(({ id }) => id === part))) {
      setError("A selected tool is no longer available. Remove it from the message or reload your tools.");
      return;
    }
    let textOffset = 0;
    const toolsForRequest =
      messageText === undefined
        ? composer.flatMap((part) => {
            if (typeof part !== "number") { textOffset += part.length; return []; }
            const tool = savedPrompts.find(({ id }) => id === part);
            return tool ? [{ ...tool, offset: textOffset }] : [];
          })
        : [];
    const selectedToolsForRequest =
      retryRequest?.selectedTools ??
      (replaceLatestTurn
        ? latestTurn.userEntry?.selected_tools
        : toolsForRequest.map(({ title, prompt, offset }) => ({ title, prompt, offset })));
    const messageForRequest = selectedToolsForRequest?.length ? effectiveRawMessage : trimmedMessage;

    if (!messageForRequest.trim() && !selectedToolsForRequest?.length) {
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
    if (replaceLatestTurn && !replacementTarget && !retryRequest) return;

    // A retry must use the exact original operation, including its revision and model.
    // The ordinary Send action also reuses the operation if the failed draft was untouched.
    const matchingFailedRequest = failedTurn && (failedTurn.request.requestId || failedTurn.issue.retryable) &&
      failedTurn.replaceLatestTurn === replaceLatestTurn &&
      failedTurn.userMessage === messageForRequest &&
      JSON.stringify(failedTurn.quotedTexts) === JSON.stringify(attachedTexts) &&
      JSON.stringify(failedTurn.request.pageAttachments ?? []) === JSON.stringify(pageAttachments) &&
      JSON.stringify(failedTurn.request.selectedTools ?? []) === JSON.stringify(selectedToolsForRequest ?? [])
      ? failedTurn.request : undefined;
    const firstLocation = attachedTexts[0] ? capturedLocations.current.get(normalizeQuoteText(attachedTexts[0])) : undefined;
    const isTemporary = temporarySession.current || (!activeQuote?.id && !attachedTexts.length);
    if (isTemporary && !modelCapabilities?.supportsTemporaryChats) {
      setError("Temporary chats require the updated conversation service. Reload after updating Plato.");
      return;
    }
    const temporaryHistory = isTemporary ? (replaceLatestTurn ? messages.slice(0, latestTurn.userIndex) : messages)
      .filter(entry => entry.role !== "meta") : undefined;
    const requestPayload: QuoteChatRequest = retryRequest ?? matchingFailedRequest ?? {
      temporaryHistory,
      quoteId: activeQuote?.id,
      pageNumber: activeQuote?.page_number ?? firstLocation?.pageNumber ?? pendingPageNumberRef.current ?? initialPageNumber ?? null,
      sourcePdf: activeQuote?.id ? undefined : firstLocation?.sourcePdf,
      sourceAssociationId: activeQuote?.id ? undefined : firstLocation?.sourceAssociationId,
      tags: activeQuote?.tags ?? [],
      message: messageForRequest,
      quotedTexts: attachedTexts,
      pageAttachments: replaceLatestTurn ? latestTurn.userEntry?.page_attachments : pageAttachments,
      selectedTools: selectedToolsForRequest?.length ? selectedToolsForRequest : undefined,
      tool: "chat",
      model: selectedModel,
      thinkingLevel: effectiveThinking,
      replaceLatestTurn,
      expectedRevision: revisionRef.current,
      requestId: !isTemporary && supportsRequestRecovery ? globalThis.crypto?.randomUUID?.() : undefined,
    };
    const storageKey = user?.id && requestPayload.requestId && !requestPayload.temporaryHistory
      ? findPendingConversationKey(user.id, workId, requestPayload.quoteId, logicalWorkId,
        requestPayload.quoteId ? undefined : library.getSnapshot().catalogue.find(work => work.catalogueWorkId === (logicalWorkId || workId))?.id) : null;
    if (storageKey) {
      const existing = pendingConversationId(storageKey);
      if (existing && existing !== requestPayload.requestId) {
        setError("An earlier request is awaiting recovery. Reopen this conversation before sending another message.");
        return;
      }
    }
    restorePendingConversationAdmissions(scope);
    const priorPending = readPendingConversation(storageKey)?.requestId === requestPayload.requestId && Boolean(requestPayload.requestId);
    const resources = storageKey ? pendingConversationResources(storageKey) : [requestPayload.quoteId ? quoteRecord(requestPayload.quoteId) : conversationDraft(logicalWorkId || workId)];
    const recovery = storageKey && requestPayload.requestId ? admitRecoverableMutation(scope, conversationReceipt(requestPayload.requestId), resources) : undefined;
    const release = storageKey ? (recovery ? () => {} : undefined) : requestPayload.temporaryHistory ? () => {} : acquireMutationResources(scope, resources);
    if (!release) { setError("Another change to this conversation is in progress or awaiting recovery."); return; }
    let dispatched = false;
    let terminal = false;
    if (storageKey) {
      pendingStorageRef.current = storageKey;
      retainPendingConversation(storageKey, requestPayload);
    }
    setRequestProgress("responding");
    setIsSending(true);
    isSendInFlightRef.current = true;
    setError(null);
    setFailedTurn(null);
    setEditingQuoteIndex(null);
    setEditingQuoteDraft("");
    const sentTurn = { userMessage: messageForRequest, quotedTexts: attachedTexts, selectedTools: requestPayload.selectedTools, pageAttachments: requestPayload.pageAttachments };
    setPendingUserMessage(replaceLatestTurn ? null : sentTurn);
    setEditingMessageId(null);
    setEditingDraft("");
    if (replaceLatestTurn && replacementTarget && !retryRequest) {
      setMessages((current) =>
        applyOptimisticTurnReplacement(current, replacementTarget, messageForRequest),
      );
    } else if (!replaceLatestTurn) {
      setComposer([]);
      setDraftAttachments([]);
    }

    try {
      const isNewQuoteConversation = !requestPayload.quoteId;
      const key = readGeminiKey(user?.id);
      // Replay uses the original route as well as the original body: both are
      // part of the backend receipt hash, even when opened via another alias.
      const operationWorkId = pendingConversationWorkId(storageKey) ?? workId;
      const headers = key ? geminiKeyHeaders(`/api/works/${encodeURIComponent(operationWorkId)}/quotes/chat`, key) : undefined;
      // A follow-up usually has no new attachments. Rehydrate the actual previously
      // captured edition pages, newest turn first, without adding visible attachments.
      const priorTurns = (requestPayload.temporaryHistory ?? (replaceLatestTurn
        ? messages.slice(0, latestTurn.userIndex) : messages)).filter(entry => entry.role === "user");
      const references = addPageAttachments([], [
        ...(requestPayload.pageAttachments ?? []),
        ...priorTurns.slice().reverse().flatMap(entry => entry.page_attachments ?? []),
      ]);
      const candidates = references.map(ref => ({ quote: "", ref }));
      // Optional page evidence lives only in the request, never in the recoverable operation.
      const evidence = new AbortController();
      const abortEvidence = () => evidence.abort(session.signal.reason);
      session.signal.addEventListener("abort", abortEvidence, { once: true });
      if (session.signal.aborted) abortEvidence();
      const evidenceDeadline = window.setTimeout(() => evidence.abort(), Math.min(15_000, 8_000 + Math.max(0, candidates.length - 2) * 1500));
      const pages = await assembleQuotePages(candidates, workId, library, pdfStore, evidence.signal, pageSources.current, pageSources.hosted ?? (activeQuote?.work?.files
          ? Object.fromEntries(Object.entries(activeQuote.work.files).map(([filename, url]) => [filename, { url }])) : undefined))
        .catch(error => { if (session.signal.aborted) throw error; return []; })
        .finally(() => { window.clearTimeout(evidenceDeadline); session.signal.removeEventListener("abort", abortEvidence); });
      session.signal.throwIfAborted();
      dispatched = true;
      const data = await sendQuoteChatMessage(operationWorkId, requestPayload, requestPayload.temporaryHistory ? session.signal : scope.signal, headers,
        modelCapabilities?.supportsContextProgress ? stage => { if (!session.signal.aborted) setRequestProgress(stage); } : undefined, pages);
      terminal = true;
      releasePendingConversation(scope, storageKey, requestPayload.requestId);
      if (session.signal.aborted || !isCurrentAccountScope(scope)) return;
      pendingStorageRef.current = null;
      temporarySession.current = data.quote === null;
      if (data.quote) {
        quoteIdRef.current = data.quote.id;
        revisionRef.current = data.revision;
        hasLoadedHistoryRef.current = true;
        onQuoteCommitted?.(data.quote.id);
      }

      const shouldStickToBottom = isNearBottom();
      if (shouldStickToBottom) {
        pendingScrollBehaviorRef.current = "smooth";
      } else {
        pendingUnreadCheckRef.current = true;
      }
      setActiveQuote(data.quote);
      setSelectedModel(data.model);
      setContextLimit(Boolean(data.contextLimit));
      setFailedTurn(null);
      for (const text of attachedTexts) capturedLocations.current.delete(normalizeQuoteText(text));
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
      setMessages((prev) => {
        if (data.history) {
          const replyId = data.conversations.find(item => item.role === "assistant")?.id;
          const replayHistory = notice ? data.history.flatMap(entry =>
            entry.id === replyId ? [notice, entry] : [entry]) : data.history;
          return reconcileConversationHistory(prev, replayHistory);
        }
        // Older receipt-capable servers return only the committed pair. The pair
        // may already be in the freshly hydrated history after a reload.
        if (retryRequest && data.conversations.every(entry => prev.some(old => old.id === entry.id && old.content === entry.content))) return prev;
        return replacementTarget
          ? applyResolvedTurnReplacement(
              prev.filter((entry) => !replacedNotices.has(entry.id)),
              replacementTarget,
              resolved,
            )
          : [...prev, ...resolved];
      });
      if (data.quote && (isNewQuoteConversation || replaceLatestTurn || !hasConversationId)) {
        onRefresh?.();
      }
    } catch (sendError) {
      const terminalIssue = sendError instanceof ConversationRequestError && (sendError.issue.code === "context_limit" || sendError.issue.code === "receipt_superseded");
      terminal = terminal || terminalIssue || (!dispatched && !priorPending);
      if (terminal) releasePendingConversation(scope, storageKey, requestPayload.requestId);
      if (session.signal.aborted || !isCurrentAccountScope(scope)) return;
      if (terminal && !terminalIssue && dispatched) {
        pendingStorageRef.current = null;
        setError("The reply was acknowledged but could not be displayed. Reopen the conversation.");
        historyReadyRef.current = false;
        setHistoryReload(value => value + 1);
        return;
      }
      const issue: ConversationIssue =
        sendError instanceof ConversationRequestError
          ? sendError.issue
          : {
              message:
                sendError instanceof Error
                  ? sendError.message
                  : "Couldn’t send message.",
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
        setDraftAttachments(JSON.stringify(attachedTexts) === JSON.stringify(quotedTexts) &&
          JSON.stringify(requestPayload.pageAttachments ?? []) === JSON.stringify(pageAttachments)
          ? draftAttachments : restoreDraftAttachments(attachedTexts, requestPayload.pageAttachments ?? [], draftAttachments));
      }
      if (issue.code === "context_limit") {
        // This is definitive, not an uncertain receipt. Keep the draft editable,
        // and keep the terminal state even when the user edits or reopens it.
        pendingStorageRef.current = null;
        setContextLimit(true);
        setFailedTurn(null);
        if (isNearBottom()) scrollToBottom("auto");
        return;
      }
      if (terminal) pendingStorageRef.current = null;
      setFailedTurn({
        ...sentTurn,
        issue,
        replaceLatestTurn,
        request: terminal ? { ...requestPayload, requestId: undefined } : requestPayload,
      });
    } finally {
      // A request cancelled during preparation has not dispatched a new write;
      // an earlier recovered request is still unresolved in that case.
      if (!dispatched && !priorPending) {
        terminal = true;
        releasePendingConversation(scope, storageKey, requestPayload.requestId);
      }
      recovery?.finish(terminal);
      release();
      if (dispatched && !requestPayload.temporaryHistory) {
        try { invalidateQueries(scope, "quoteContent"); }
        catch { if (!session.signal.aborted) setActionError("Couldn’t refresh saved quotes. Reload to review the saved state."); }
      }
      if (!session.signal.aborted) {
        isSendInFlightRef.current = false;
        setPendingUserMessage(null);
        setRequestProgress("responding");
        setIsSending(false);
      }
    }
  };

  const handleStartEditingLatestMessage = () => {
    if (!isViewerConversationOwner || !historyReadyRef.current || !latestTurn.userEntry || isSending || failedTurn) return;
    setEditingMessageId(latestTurn.userEntry.id);
    setEditingDraft(stripSelectedToolsFromMessage(latestTurn.userEntry.content));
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
      (!editingDraft.trim() &&
        !latestTurn.userEntry?.selected_tools?.length) ||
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
      if (!session?.signal.aborted) setActionError("Couldn’t copy message.");
    }
  }, []);

  const handleCopyConversation = async () => {
    setActionError(null);
    if (!isViewerConversationOwner) return;
    const transcript = messages
      .filter((entry) => entry.role !== "meta")
      .map((entry) => {
        if (entry.role === "assistant") return `Assistant: ${entry.content}`;
        const body = [
          ...(entry.quoted_texts ?? []),
          stripSelectedToolsFromMessage(entry.content),
        ]
          .filter(Boolean)
          .join("\n\n");
        return body ? `You: ${body}` : null;
      })
      .filter(Boolean)
      .join("\n\n");
    const header = [
      `Quote: ${activeQuote?.quote || "(unsaved quote)"}`,
      `Page: ${activeQuote?.page_number || "N/A"}`,
      `Tags: ${(activeQuote?.tags || []).join(", ") || "None"}`,
      `Quote ID: ${activeQuote?.id || "-"}`,
      `Conversation ID: ${latestConversationEntryId || "-"}`,
      shareConversationUrl ? `Quote URL: ${shareConversationUrl}` : null,
    ]
      .filter(Boolean)
      .join("\n");

    try {
      await navigator.clipboard.writeText(`${header}\n\n${transcript}`.trim());
    } catch {
      setActionError("Couldn’t copy conversation.");
    }
  };

  const handleBodyScroll = () => {
    if (scrollFrameRef.current !== null) return;
    const session = sessionRef.current;
    scrollFrameRef.current = window.requestAnimationFrame(() => {
      scrollFrameRef.current = null;
      if (session?.signal.aborted) return;
      syncHeaderBackdrop();
      updateUnreadReplyState();
    });
  };

  useLayoutEffect(() => () => {
    if (scrollFrameRef.current !== null) window.cancelAnimationFrame(scrollFrameRef.current);
    scrollFrameRef.current = null;
  }, [updateUnreadReplyState]);

  const handleModelSelectionChange = (nextModel: QuoteChatModel) => {
    if (!isViewerConversationOwner || isSendInFlightRef.current || nextModel === selectedModel) return;

    const nextModelOption = modelOptions.find((option) => option.id === nextModel);
    if (!nextModelOption) return;
    setSelectedModel(nextModel);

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

  const mutateTool = useCallback(async (operation: (signal: AbortSignal) => Promise<SavedPrompt | null>, removedId?: number) => {
    const session = sessionRef.current;
    if (!session || session.signal.aborted || !scope.token || !isCurrentAccountScope(scope)) {
      throw new Error("The conversation session is no longer active.");
    }
    const owner = savedToolsQuery(scope);
    const outcome = await owner.mutate({
      prepare: () => undefined,
      execute: (_, signal) => operation(signal),
      reconcile: prompt => {
        const id = prompt?.id ?? removedId;
        if (id === undefined) return;
        owner.update(items => items === undefined ? undefined : prompt
          ? [prompt, ...items.filter(item => item.id !== id)]
          : items.filter(item => item.id !== id));
        // Selected tokens stay visible as unavailable until explicitly removed.
      },
    });
    // Account-owned publication has already happened. Only the originating
    // presentation may receive the local issue; retirement does not cancel a write.
    if (session.signal.aborted || !isCurrentAccountScope(scope)) return;
    const issue = mutationIssue(outcome, "Couldn’t update saved tools.");
    if (issue && outcome.kind === "acknowledged") setActionError(issue);
    else if (issue) throw new Error(issue);
  }, [scope]);

  const addTool = useCallback(async (tool: ReusablePrompt, sourcePrompt?: string) => {
    await mutateTool((signal) => saveConversationTool(tool, signal, undefined, sourcePrompt));
  }, [mutateTool]);

  const updateTool = useCallback(async (tool: SavedPrompt, draft: ReusablePrompt) => {
    await mutateTool((signal) => saveConversationTool(draft, signal, tool));
  }, [mutateTool]);

  const removeTool = useCallback(async (tool: SavedPrompt) => {
    await mutateTool(async (signal) => { await deleteConversationTool(tool, signal); return null; }, tool.id);
  }, [mutateTool]);
  const toolActions = useMemo(() => isViewerConversationOwner
    ? { add: addTool, remove: removeTool, update: updateTool, reportError: setActionError }
    : undefined, [isViewerConversationOwner, addTool, removeTool, updateTool]);

  const handleRetryFailedTurn = async () => {
    if (!isViewerConversationOwner || !failedTurn?.issue.retryable || isSendInFlightRef.current) return;
    if (failedTurn.receiptOnly) {
      const key = pendingStorageRef.current;
      const id = failedTurn.request.requestId;
      const session = sessionRef.current;
      if (!key || !id || pendingConversationId(key) !== id || !session || session.signal.aborted) return;
      const lease = admitRecoverableMutation(scope, conversationReceipt(id), pendingConversationResources(key));
      if (!lease) return;
      let terminal = false;
      isSendInFlightRef.current = true;
      setIsSending(true);
      try {
        const receipt = await checkConversationReceipt(id, scope.signal);
        if (!isCurrentAccountScope(scope)) return;
        if (receipt.state === "unconfirmed") {
          if (!session.signal.aborted) setError("The earlier send is still unconfirmed. Check again or abandon recovery.");
          return;
        }
        terminal = true;
        releasePendingConversation(scope, key, id);
        if (session.signal.aborted) return;
        pendingStorageRef.current = null;
        setFailedTurn(null);
        setError(receipt.state === "rejected" ? "The earlier send was not saved." :
          receipt.quoteId ? null : "The earlier send was saved, but its conversation is no longer available.");
        if (receipt.quoteId) {
          quoteIdRef.current = receipt.quoteId;
          historyReadyRef.current = false;
          setHistoryReload(current => current + 1);
          onQuoteCommitted?.(receipt.quoteId);
        }
      } catch (error) {
        if (!session.signal.aborted) setError(error instanceof Error ? error.message : "Couldn’t check the conversation receipt.");
      } finally {
        lease.finish(terminal);
        if (terminal) {
          try { invalidateQueries(scope, "quoteContent"); }
          catch { if (!session.signal.aborted) setActionError("Couldn’t refresh saved quotes. Reload to review the saved state."); }
        }
        isSendInFlightRef.current = false;
        if (!session.signal.aborted) setIsSending(false);
      }
      return;
    }
    if (!historyReadyRef.current) return;
    await handleSend({
      messageText: failedTurn.userMessage,
      quotedTextsOverride: failedTurn.quotedTexts,
      replaceLatestTurn: failedTurn.replaceLatestTurn,
      retryRequest: failedTurn.request,
    });
  };

  function dismissFailedTurn() {
    if (failedTurn?.request.requestId) {
      if (recoveryExecuting(scope, conversationReceipt(failedTurn.request.requestId))) { setError("The earlier request is still in progress."); return; }
      // Abandoning a receipt is a user decision, not proof of non-commit.
      if (!window.confirm("The earlier request may already have been saved. Abandon recovery? Review saved quotes or reload the conversation before sending again.")) return;
      releasePendingConversation(scope, pendingStorageRef.current, failedTurn.request.requestId);
      invalidateQueries(scope, "quoteContent");
      reloadHistory();
    }
    pendingStorageRef.current = null;
    setFailedTurn(null);
  }

  function attachQuotedTexts(captured: readonly Parameters<AttachQuoteHandler>[0][]) {
    if (failedTurn?.request.requestId || isSendInFlightRef.current || !isViewerConversationOwner) return false;
    const seen = new Set(quotedTexts.map(normalizeQuoteText));
    const additions: { captured: Parameters<AttachQuoteHandler>[0]; comparisonText: string }[] = [];
    let valid = false;
    for (const item of captured) {
      const comparisonText = normalizeQuoteText(item.quote);
      if (!comparisonText) continue;
      valid = true;
      if (seen.has(comparisonText)) continue;
      seen.add(comparisonText);
      additions.push({ captured: item, comparisonText });
    }
    if (!additions.length) return valid;
    if (!activeQuote?.id && composer.length === 1 && composer[0] === initialQuoteText) {
      setComposer([]);
    }
    for (const { captured: { pageNumber, sourcePdf, sourceAssociationId }, comparisonText } of additions) {
      if (pageNumber != null && (sourcePdf || sourceAssociationId)) {
        capturedLocations.current.set(comparisonText, { pageNumber, sourcePdf, sourceAssociationId });
      }
      if (pageNumber != null && pendingPageNumberRef.current == null) pendingPageNumberRef.current = pageNumber;
    }
    setDraftAttachments(current => {
      const present = new Set(current.flatMap(item => item.kind === "quote" ? [normalizeQuoteText(item.text)] : []));
      let next = [...current];
      for (const { captured: { quote: text, pageNumber, sourcePdf, sourceAssociationId }, comparisonText } of additions) {
        if (present.has(comparisonText)) continue;
        present.add(comparisonText);
        next.push({ kind: "quote", text });
        if (text.length <= 600 && pageNumber != null && (sourcePdf || sourceAssociationId)) {
          next = appendDraftPages(next, [{ pageNumber, sourcePdf, sourceAssociationId }]);
        }
      }
      return next;
    });
    setError(null);
    setFailedTurn(null);
    return true;
  }

  function attachQuotedText(captured: Parameters<AttachQuoteHandler>[0]) {
    return attachQuotedTexts([captured]);
  }

  const attachQuoteHandlerRef = useRef(attachQuotedText);
  useLayoutEffect(() => {
    attachQuoteHandlerRef.current = attachQuotedText;
  });

  useLayoutEffect(() => {
    if (!onRegisterAttachQuote) return;
    onRegisterAttachQuote((captured) => attachQuoteHandlerRef.current(captured));
    return () => onRegisterAttachQuote(null);
  }, [onRegisterAttachQuote]);

  // A host can queue quotations while a send or receipt recovery owns the
  // current draft. Never alter the request being executed or replayed.
  useLayoutEffect(() => {
    if (!isOpen || isSending || isSendInFlightRef.current || failedTurn || isLoadingHistory || historyError || !historyReadyRef.current || !queuedQuotes?.length || !onQueuedQuotesAdopted) return;
    // A saved conversation already carries its anchor. Acknowledge that
    // queue entry without adding it to the draft or removing its stack card.
    const hasSavedConversation = activeQuote?.has_conversation || activeQuote?.explanation ||
      messages.some(message => message.role !== "meta");
    const handled = hasSavedConversation ? queuedQuotes.filter(item => item.id === activeQuote?.id).map(item => item.id) : [];
    const valid = queuedQuotes.filter(item => !handled.includes(item.id) && normalizeQuoteText(item.text));
    if (valid.length && attachQuotedTexts(valid.map(item => ({ quote: item.text })))) {
      // Preserve host identity on the actual draft entry, including when the
      // text was already attached. Editing the text does not change that identity.
      setDraftAttachments(current => {
        const pending = new Map<string, number[]>();
        for (const item of valid) {
          const key = normalizeQuoteText(item.text);
          pending.set(key, [...(pending.get(key) ?? []), item.id]);
        }
        return current.map(item => {
          if (item.kind !== "quote") return item;
          const key = normalizeQuoteText(item.text), ids = pending.get(key);
          if (!ids) return item;
          pending.delete(key);
          return { ...item, queuedIds: [...new Set([...(item.queuedIds ?? []), ...ids])] };
        });
      });
      handled.push(...valid.map(item => item.id));
    }
    if (handled.length) onQueuedQuotesAdopted(handled);
  });

  function handleStartEditingQuote(index: number) {
    if (isSending || failedTurn?.request.requestId) return;
    const text = quotedTexts[index];
    if (text === undefined) return;
    setEditingQuoteIndex(index);
    setEditingQuoteDraft(text);
  }

  function handleCancelEditingQuote() {
    setEditingQuoteIndex(null);
    setEditingQuoteDraft("");
  }

  function handleSaveEditingQuote() {
    const trimmed = editingQuoteDraft.trim();
    if (editingQuoteIndex === null || !trimmed || isSending) return;
    const original = normalizeQuoteText(quotedTexts[editingQuoteIndex] ?? "");
    const location = capturedLocations.current.get(original);
    if (location) {
      capturedLocations.current.delete(original);
      capturedLocations.current.set(normalizeQuoteText(trimmed), location);
    }
    setDraftAttachments(current => {
      let index = 0;
      return current.map(item => item.kind === "quote" && index++ === editingQuoteIndex ? { ...item, text: trimmed } : item);
    });
    setEditingQuoteIndex(null);
    setEditingQuoteDraft("");
    composerRef.current?.focus();
  }

  function handleRemoveQuotedText(index: number) {
    if (isSendInFlightRef.current || failedTurn?.request.requestId) return;
    const removed = draftAttachments.filter(item => item.kind === "quote")[index];
    if (!removed || removed.kind !== "quote") return;
    capturedLocations.current.delete(normalizeQuoteText(removed.text));
    setDraftAttachments(current => {
      let quoteIndex = 0;
      return current.filter(item => item.kind !== "quote" || quoteIndex++ !== index);
    });
    setEditingQuoteIndex((current) => {
      if (current === null) return null;
      if (current === index) {
        setEditingQuoteDraft("");
        return null;
      }
      return current > index ? current - 1 : current;
    });
    // Notify only explicit removal, not optimistic clearing on send. A
    // previously sent quotation is still part of the conversation stack.
    if (removed.queuedIds?.length) onQueuedQuotesRemoved?.(removed.queuedIds);
    dismissFailedTurn();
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
    pageAttachments,
    orderedAttachments,
    captureVisiblePages: pageSources.visiblePages && pageAttachments.length < MAX_PAGE_ATTACHMENTS ? (captureId: string) => {
      if (!isSendInFlightRef.current && !failedTurn?.request.requestId && isViewerConversationOwner) {
        const visible = pageSources.visiblePages?.() ?? [];
        setDraftAttachments(current => appendDraftPages(current.filter(item => item.kind !== "page" || !item.undone), visible, captureId));
      }
    } : undefined,
    setPageCaptureUndone: (captureId: string, undone: boolean) => setDraftAttachments(current => {
      const captured = current.flatMap(item => item.kind === "page" && item.captureId === captureId && item.undone ? [item.ref] : []);
      const existing = attachedPages(current);
      const restored = undone ? [] : addPageAttachments(existing, captured).slice(existing.length);
      const restoredKeys = new Set(restored.map(pageAttachmentKey));
      return current.map(item => item.kind === "page" && item.captureId === captureId &&
        (undone || restoredKeys.has(pageAttachmentKey(item.ref))) ? { ...item, undone } : item);
    }),
    removePageAttachment: (ref: PageAttachment) => setDraftAttachments(current => current.filter(item => item.kind !== "page" || pageAttachmentKey(item.ref) !== pageAttachmentKey(ref))),
    areQuotedTextsExpanded,
    toggleQuotedTexts,
    pendingUserMessage,
    failedTurn,
    contextLimit,
    supportsRequestRecovery,
    dismissFailedTurn,
    editingMessageId,
    editingDraft,
    setEditingDraft,
    editingQuoteIndex,
    editingQuoteDraft,
    setEditingQuoteDraft,
    handleStartEditingQuote,
    handleCancelEditingQuote,
    handleSaveEditingQuote,
    handleRemoveQuotedText,
    getPendingQuoteLocation: () => capturedLocations.current.get(normalizeQuoteText(quotedTexts[0] ?? "")) ??
      { pageNumber: pendingPageNumberRef.current },
    savedPrompts,
    toolLoadError,
    reloadTools: () => toolsOwner?.refresh(),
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
    deleteChat,
    isSending,
    requestProgress,
    error,
    setError,
    actionError,
    setActionError,
    showScrollToBottom,
    bodyInsets,
    isViewerConversationOwner,
    shareConversationUrl,
    canShareQuote: Boolean(shareConversationUrl && activeQuote?.id && activeQuote.id > 0 && user?.id && activeQuote.user_id === user.id),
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
    handleCopyConversation,
    jumpToLatest,
    toolActions,
  };
}
