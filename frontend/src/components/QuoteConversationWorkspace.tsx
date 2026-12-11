import { CollectionEmpty, CollectionSearch } from "../ui/collection";
import { createAccountController, isCurrentAccountScope } from "../application/accountScope";
import { isPersonalWorkId } from "../../../shared/readerIdentity.mjs";
import { quotePageReference } from "../../../shared/knowledgeIdentity.mjs";
import type { PageAttachment } from "../services/quotePageContext";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import type { SavedQuoteAction } from "../ui/pdf";
import type { Quote } from "../types";
import type { AttachQuoteHandler, QuotePdfSource } from "../utils/quoteText";
import { useSharedQuery } from "../hooks/useSharedQuery";
import { deleteQuoteConversation, detachedConversationsQuery, saveQuoteConversation, updateQuoteConversation } from "../services/quoteConversationService";
import { useAuth } from "./AuthContext";
import { QuoteSharePreviewDialog } from "./QuoteSharePreviewDialog";
import { findPendingConversationKey, pendingConversationId, releasePendingConversation } from "../services/pendingConversationRequest";
import { AppIcon } from "../ui/icon";
import { findQuotePreview, type QuoteShareDestination } from "./quoteShareTransition";
import { CachedQuotePreview, cachedQuoteShareOrigin, type QuoteShareOrigin } from "./CachedQuotePreview";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import { QuoteConversation } from "./QuoteConversation";
import type { ConversationPresentation } from "../ui/conversation";
import { PanelBody, PanelButton, PanelHeader, PanelIssue, PanelSurface, PanelShell } from "../ui/panel";
import "./QuoteConversationWorkspace.css";

interface Props {
  workId: string;
  logicalWorkId?: string;
  bookTitle: string;
  bookSubtitle?: string;
  quotePublication?: (quote: Quote) => string | undefined;
  quotes: Quote[];
  initialQuoteId?: number | null;
  initialQuote?: Quote | null;
  onRefresh?: () => void;
  loadError?: string;
  guestBookmark?: boolean;
  conversationOpen: boolean;
  conversationPresentation?: ConversationPresentation;
  onDock?: () => void;
  onRevealConversation?: () => void;
  onRegisterAttachQuote?: (
    handler: AttachQuoteHandler | null,
  ) => void;
  onRegisterQuoteSaved?: (
    handler: ((options: { quoteId: number; share: boolean }) => void) | null,
  ) => void;
  onRegisterSavedQuoteAction?: (handler: ((action: SavedQuoteAction, id: number) => Promise<boolean | void>) | null) => void;
  onJumpToPage?: (pageNumber: number, quote: Quote) => boolean;
}

export function QuoteConversationWorkspace({
  workId, logicalWorkId, bookTitle, bookSubtitle, quotePublication, quotes, initialQuoteId = null, initialQuote = null, onRefresh, onDock,
  onRevealConversation, onRegisterAttachQuote, onRegisterQuoteSaved, onRegisterSavedQuoteAction, onJumpToPage, loadError, guestBookmark = false, conversationOpen, conversationPresentation = "standalone",
}: Props) {
  const { user, scope } = useAuth();
  const { snapshot } = usePersonalLibrary();
  const [selectedId, setSelectedId] = useState(initialQuoteId);
  // Promotion from a draft must not change the mounted conversation session key.
  const activeConversationId = useRef<number | null>(initialQuoteId);
  const noteSession = useRef<AbortController | null>(null);
  const noteMutation = useRef(false);
  const attachQuoteRef = useRef<AttachQuoteHandler | null>(null);
  const registerAttachQuote = useCallback((handler: typeof attachQuoteRef.current) => {
    attachQuoteRef.current = handler;
    onRegisterAttachQuote?.(handler);
  }, [onRegisterAttachQuote]);
  useLayoutEffect(() => {
    const controller = createAccountController(scope);
    noteSession.current = controller;
    return () => { controller.abort(); noteSession.current = null; noteMutation.current = false; };
  }, [scope]);
  const onQuoteCommitted = useCallback((id: number) => { activeConversationId.current = id; }, []);
  const [preservedDraft, setPreservedDraft] = useState<({
    quotedTexts: string[];
    pageNumber: number | null;
    pageAttachments?: PageAttachment[];
  } & QuotePdfSource) | null>(null);
  const [conversationKey, setConversationKey] = useState(0);
  const [notesOpen, setNotesOpen] = useState(false);
  const detachedQuery = user && notesOpen ? detachedConversationsQuery(scope, workId) : undefined;
  const detached = useSharedQuery(detachedQuery, notesOpen);
  const [shareQuote, setShareQuote] = useState<{ id: number; origin?: QuoteShareOrigin } | null>(null);
  const shareActionRef = useRef<{ id: number; resolve: (success: boolean) => void; copied: boolean } | null>(null);
  useEffect(() => () => { shareActionRef.current?.resolve(false); shareActionRef.current = null; }, []);
  const closeShare = () => {
    const action = shareActionRef.current; shareActionRef.current = null;
    action?.resolve(action.copied);
    setShareQuote(null);
  };
  const [pendingPreviewId, setPendingPreviewId] = useState<number | null>(null);
  const [previewRevisions, setPreviewRevisions] = useState<Record<number, number>>({});
  const [quoteBookmarkPopToken, setQuoteBookmarkPopToken] = useState(0);
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<{
    id: number;
    quote: string;
    page: string;
    focusTarget?: "quote" | "page";
  }>();

  useLayoutEffect(() => {
    if (!onRegisterQuoteSaved) return;
    onRegisterQuoteSaved(({ quoteId, share }) => {
      setQuoteBookmarkPopToken((tokenCount) => tokenCount + 1);
      if (share && quoteId > 0) setShareQuote({ id: quoteId });
    });
    return () => onRegisterQuoteSaved(null);
  }, [onRegisterQuoteSaved]);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [noteError, setNoteError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pasteFeedback, setPasteFeedback] = useState<{ outcome: "success" | "error"; active: boolean }>();
  const pasteFeedbackTimerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(pasteFeedbackTimerRef.current), []);

  const triggerPasteFeedback = useCallback((outcome: "success" | "error") => {
    window.clearTimeout(pasteFeedbackTimerRef.current);
    setPasteFeedback({ outcome, active: true });
    pasteFeedbackTimerRef.current = window.setTimeout(() => {
      setPasteFeedback((current) => (current ? { ...current, active: false } : undefined));
    }, 950);
  }, []);
  const quoteQueue = useMemo(() => [...quotes]
    .sort((a, b) => b.created_at.replace(" ", "T").localeCompare(a.created_at.replace(" ", "T")) || b.id - a.id)
    .map((item) => ({
      id: item.id,
      text: item.quote.trim(),
      ...quotePageReference(item),
      hasConversation: Boolean(item.has_conversation ?? item.explanation),
    }))
    .filter(({ text }) => Boolean(text)), [quotes]);
  const quote = quotes.find(({ id }) => id === selectedId) ?? (initialQuote?.id === selectedId ? initialQuote : null);
  const notesPanelRef = useRef<HTMLElement>(null);

  const savePastedQuote = useCallback(async (text: string, options?: { silent?: boolean }) => {
    const session = noteSession.current;
    if (!session || session.signal.aborted || !isCurrentAccountScope(scope)) return false;
    if (noteMutation.current) {
      if (!options?.silent) setNoteError("Wait for the current change to finish, then paste again.");
      return false;
    }
    setNoteError("");
    noteMutation.current = true;
    setBusy(true);
    try {
      await saveQuoteConversation(workId, { quote: text }, session.signal);
      if (session.signal.aborted) return false;
      setFilter("");
      onRefresh?.();
      return true;
    } catch (error) {
      if (!session.signal.aborted && !options?.silent) {
        setNoteError(error instanceof Error ? error.message : "Couldn’t save quote.");
      }
      return false;
    } finally {
      if (!session.signal.aborted) { noteMutation.current = false; setBusy(false); }
    }
  }, [onRefresh, scope, workId]);

  async function pasteFromClipboard() {
    if (busy || noteMutation.current) return;
    if (!navigator.clipboard?.readText) {
      triggerPasteFeedback("error");
      return;
    }
    let text = "";
    try {
      text = (await navigator.clipboard.readText()).trim();
    } catch {
      triggerPasteFeedback("error");
      return;
    }
    if (!text) {
      triggerPasteFeedback("error");
      return;
    }
    const ok = await savePastedQuote(text, { silent: true });
    triggerPasteFeedback(ok ? "success" : "error");
  }

  useEffect(() => {
    if (notesOpen) notesPanelRef.current?.focus({ preventScroll: true });
  }, [notesOpen]);

  function closeNotes() {
    setConfirmDelete(null);
    setNotesOpen(false);
  }

  useEffect(() => {
    if (!notesOpen || (!user && !guestBookmark)) return;
    const escape = (event: Event) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      setConfirmDelete(null);
      setNotesOpen(false);
      document.getElementById("reader-quotes-bookmark")?.focus({ preventScroll: true });
    };
    window.addEventListener("app-escape", escape);
    return () => window.removeEventListener("app-escape", escape);
  }, [guestBookmark, notesOpen, user]);

  function startConversation(
    id: number | null,
    preserved?: { quotedTexts: string[]; pageNumber: number | null; pageAttachments?: PageAttachment[] } & QuotePdfSource,
  ) {
    // Reopening the active (possibly just-promoted) quote must not cancel its request or reset its composer.
    if (id === null || activeConversationId.current !== id) {
      activeConversationId.current = id;
      setSelectedId(id);
      setPreservedDraft(id === null ? (preserved ?? null) : null);
      setConversationKey((current) => current + 1);
    }
    if (id !== null) {
      closeNotes();
      onRevealConversation?.();
    }
  }

  async function saveNote(originalNote: Quote) {
    const session = noteSession.current;
    if (!session || session.signal.aborted || !isCurrentAccountScope(scope) || !editing || noteMutation.current || !editing.quote.trim()) return;
    setNoteError("");
    setConfirmDelete(null);
    const originalPage = originalNote.page_number?.toString() ?? "";
    if (editing.quote.trim() === originalNote.quote && editing.page.trim() === originalPage) {
      setEditing(undefined);
      return;
    }
    const page = editing.page.trim();
    const pageNumber = page ? Number(page) : null;
    if (pageNumber !== null && (!Number.isInteger(pageNumber) || pageNumber < 1)) {
      setNoteError("Enter a valid page number.");
      return;
    }
    noteMutation.current = true;
    setBusy(true);
    try {
      await updateQuoteConversation(editing.id, { quote: editing.quote.trim(), pageNumber }, session.signal);
      if (!session.signal.aborted) {
        setEditing(undefined);
        onRefresh?.();
      }
    } catch (error) {
      if (!session.signal.aborted) setNoteError(error instanceof Error ? error.message : "Couldn’t save quote.");
    } finally {
      if (!session.signal.aborted) { noteMutation.current = false; setBusy(false); }
    }
  }

  async function deleteNote(id: number, direct = false) {
    const session = noteSession.current;
    if (!session || session.signal.aborted || !isCurrentAccountScope(scope) || noteMutation.current) {
      if (direct) throw new Error("Quote workspace is busy or unavailable.");
      return;
    }
    setNoteError("");
    if (!direct && confirmDelete !== id) {
      setConfirmDelete(id);
      return;
    }
    noteMutation.current = true;
    setBusy(true);
    try {
      const conversationRetained = await deleteQuoteConversation(id, session.signal);
      if (session.signal.aborted) { if (direct) throw new Error("Quote workspace closed."); return; }
      setEditing((current) => current?.id === id ? undefined : current);
      setConfirmDelete(null);
      if (user?.id) {
        const key = findPendingConversationKey(user.id, workId, id, logicalWorkId);
        releasePendingConversation(scope, key, pendingConversationId(key));
      }
      if (!conversationRetained && activeConversationId.current === id) startConversation(null);
      onRefresh?.();
    } catch (error) {
      if (direct) throw error;
      if (!session.signal.aborted) setNoteError(error instanceof Error ? error.message : "Couldn’t delete quote.");
    } finally {
      if (!session.signal.aborted) { noteMutation.current = false; setBusy(false); }
    }
  }

  // Keep the registration stable across refreshes; the latest implementation
  // owns the actual workspace state and the normal deletion cleanup.
  const savedAction = useRef<(action: SavedQuoteAction, id: number) => Promise<boolean | void>>(async () => false);
  savedAction.current = async (action, id) => {
    if (!user || !quotes.some(quote => quote.id === id && quote.user_id === user.id) || noteSession.current?.signal.aborted !== false || !isCurrentAccountScope(scope)) throw new Error("Quote is unavailable.");
    if (action === "ask") { startConversation(id); return true; }
    if (action === "delete") { await deleteNote(id, true); return true; }
    if (shareQuote || shareActionRef.current) throw new Error("A share preview is already open.");
    return new Promise<boolean>(resolve => {
      shareActionRef.current = { id, resolve, copied: false };
      setShareQuote({ id });
    });
  };
  useLayoutEffect(() => {
    onRegisterSavedQuoteAction?.((action, id) => savedAction.current(action, id));
    return () => onRegisterSavedQuoteAction?.(null);
  }, [onRegisterSavedQuoteAction]);

  const visibleConversations = detached.data?.filter(thread => thread.title.toLowerCase().includes(filter.trim().toLowerCase())) ?? [];
  const visibleQuotes = quotes.filter((note) => note.id === editing?.id || note.quote.toLowerCase().includes(filter.trim().toLowerCase()));
  const useCachedPreviews = Boolean(user && notesOpen && snapshot.preferences.usePreviewForSharedQuotes);
  const revealSharedQuote: QuoteShareDestination = async ({ quoteId, kind, signal }) => {
    if (signal.aborted || noteSession.current?.signal.aborted !== false || !user || !isCurrentAccountScope(scope)) return null;
    if (kind !== "pdf-excerpt" || !snapshot.preferences.usePreviewForSharedQuotes ||
      quotes.some((note) => note.id === quoteId && isPersonalWorkId(note.work_id))) {
      setPreviewRevisions((current) => ({ ...current, [quoteId]: (current[quoteId] ?? 0) + 1 }));
      return null;
    }
    // Hide before the revision commit can mount the destination image. Keep
    // its geometry measurable throughout loading and the flight.
    flushSync(() => {
      setPendingPreviewId(quoteId);
      setPreviewRevisions((current) => ({ ...current, [quoteId]: (current[quoteId] ?? 0) + 1 }));
    });
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      signal.removeEventListener("abort", release);
      // Abort may happen during a React unmount, so do not flush in that path.
      if (signal.aborted) setPendingPreviewId((id) => id === quoteId ? null : id);
      else flushSync(() => setPendingPreviewId((id) => id === quoteId ? null : id));
    };
    signal.addEventListener("abort", release, { once: true });
    if (!quotes.some((note) => note.id === quoteId)) onRefresh?.();
    setFilter("");
    setNotesOpen(true);
    const panel = notesPanelRef.current;
    try {
      const image = panel ? await findQuotePreview(panel, quoteId, signal) : null;
      if (image && !signal.aborted) return { image, release };
    } catch { /* Fall back to confirmation. */ }
    release();
    return null;
  };
  const notes = (
    <PanelSurface className="reader-quotes" aria-label={user ? undefined : "Quotes"}>
      <PanelHeader layout="search" leading={
        <PanelButton
          variant="icon"
          bordered
          className="reader-quotes__paste-btn"
          data-paste-state={pasteFeedback?.active ? pasteFeedback.outcome : "idle"}
          aria-label="Paste quote from clipboard"
          title="Paste"
          disabled={busy}
          onClick={() => void pasteFromClipboard()}
        >
          <span className="reader-quotes__paste-glyph reader-quotes__paste-glyph--quote" aria-hidden="true">
            <AppIcon name="quotation" size={19} />
          </span>
          <span className="reader-quotes__paste-glyph reader-quotes__paste-glyph--result" aria-hidden="true">
            <AppIcon name={pasteFeedback?.outcome === "success" ? "check" : "close"} size={19} />
          </span>
        </PanelButton>
      }>
        <CollectionSearch
          aria-label="Find in quotes and conversations"
          placeholder={quotes.length === 0 && !detached.data?.length ? "Click quote button to paste" : "Find in quotes and conversations…"}
          value={filter}
          onValueChange={setFilter}
        />
      </PanelHeader>
      {(noteError || loadError) && <PanelIssue key={noteError || loadError} message={noteError || loadError || ""} dismissible={Boolean(noteError)} onDismiss={noteError ? () => setNoteError("") : undefined} action={!noteError && <button type="button" onClick={onRefresh}>Retry</button>} />}
      <PanelBody gap="sm">
        {!loadError && !visibleQuotes.length && !visibleConversations.length && !detached.loading && <CollectionEmpty as="div">{filter.trim() ? "No matching quotes." : "No saved quotes yet."}</CollectionEmpty>}
        <ul className="reader-quotes__list" aria-label="Saved quotes">
          {visibleQuotes.map((note) => {
            const current = editing?.id === note.id ? editing : undefined;
            const hasChat = note.has_conversation ?? Boolean(note.explanation);
            const armed = confirmDelete === note.id;
            const originalPage = note.page_number?.toString() ?? "";
            const attribution = quotePublication?.(note);
            return (
              <li className={current ? "reader-quotes__note is-editing" : "reader-quotes__note"} key={note.id} data-quote-id={note.id} data-share-pending={pendingPreviewId === note.id ? "true" : undefined}>
                {current ? (
                  <div className="reader-quotes__editor" data-value={current.quote}>
                    <textarea
                      autoFocus={current.focusTarget !== "page"}
                      aria-label="Quote text"
                      rows={1}
                      value={current.quote}
                      onFocus={() => setConfirmDelete(null)}
                      onPointerDown={() => setConfirmDelete(null)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          event.preventDefault();
                          event.stopPropagation();
                          setEditing(undefined);
                          setConfirmDelete(null);
                        }
                      }}
                      onChange={(e) => setEditing({ ...current, quote: e.target.value })}
                    />
                  </div>
                ) : (
                  <CachedQuotePreview key={JSON.stringify([user?.id, note.id, note.quote, note.page_number, note.source_pdf, note.source_association_id, attribution, previewRevisions[note.id] ?? 0])}
                    quoteId={note.id} text={note.quote} enabled={useCachedPreviews && !isPersonalWorkId(note.work_id)}
                    onOpenPage={note.page_number && onJumpToPage ? () => {
                      if (onJumpToPage(note.page_number!, note)) {
                        setNoteError("");
                        if (notesOpen) closeNotes();
                      } else {
                        setNoteError("The quoted PDF is unavailable.");
                      }
                    } : undefined} />
                )}
                <footer className="reader-quotes__actions">
                  <div className="reader-quotes__leading-actions">
                    {current ? (
                      <NoteAction
                        label="Save"
                        icon="check"
                        disabled={busy || !current.quote.trim()}
                        onClick={() => void saveNote(note)}
                      />
                    ) : (
                      <NoteAction
                        label="Edit"
                        icon="pencil-square"
                        disabled={busy}
                        onClick={() => {
                          setEditing({ id: note.id, quote: note.quote, page: originalPage });
                          setConfirmDelete(null);
                        }}
                      />
                    )}
                  </div>
                  {current ? (
                    <input
                      type="text"
                      autoFocus={current.focusTarget === "page"}
                      aria-label="Page number"
                      placeholder="Page"
                      inputMode="numeric"
                      value={current.page}
                      onFocus={() => setConfirmDelete(null)}
                      onPointerDown={() => setConfirmDelete(null)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          event.preventDefault();
                          event.stopPropagation();
                          setEditing(undefined);
                          setConfirmDelete(null);
                        } else if (event.key === "Enter" && !busy && current.quote.trim()) {
                          event.preventDefault();
                          void saveNote(note);
                        }
                      }}
                      onChange={(e) => setEditing({ ...current, page: e.target.value })}
                    />
                  ) : note.page_number ? (
                    <button
                      type="button"
                      className="reader-quotes__page"
                      aria-label={`Go to page ${note.page_number}`}
                      title={`Page ${note.page_number}`}
                      onClick={() => {
                        if (onJumpToPage?.(note.page_number!, note)) setNoteError("");
                        else setNoteError("The quoted PDF is unavailable.");
                      }}
                    >
                      {note.page_number}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="reader-quotes__page reader-quotes__page--empty"
                      aria-label="Add page number"
                      title="Page"
                      disabled={busy}
                      onClick={() => {
                        setEditing({
                          id: note.id,
                          quote: note.quote,
                          page: "",
                          focusTarget: "page",
                        });
                        setConfirmDelete(null);
                      }}
                    >
                      <AppIcon name="ornament-divider" className="reader-quotes__page-ornament" width={48} height={12} />
                    </button>
                  )}
                  <div className="reader-quotes__trailing-actions">
                    {!current && user && !isPersonalWorkId(note.work_id) && note.id > 0 && note.user_id === user.id && (
                      <NoteAction label="Share quote" tooltip="Share" icon="share" onClick={() => setShareQuote({ id: note.id, origin: cachedQuoteShareOrigin(notesPanelRef.current, note.id) })} />
                    )}
                    {current ? (
                      <NoteAction label={armed ? "Confirm" : "Delete"} icon="trash" armed={armed} disabled={busy} onClick={() => void deleteNote(note.id)} />
                    ) : user ? (
                      <NoteAction
                        label={hasChat ? "Open conversation" : "Add to conversation"}
                        tooltip={hasChat ? "Conversation" : "Discuss"}
                        icon="conversation"
                        onClick={() => {
                          if (hasChat) {
                            startConversation(note.id);
                          } else {
                            if (!attachQuoteRef.current?.({ quote: note.quote, ...quotePageReference(note) })) {
                              setNoteError("Finish the current conversation request before adding a quote.");
                              return;
                            }
                            setNoteError("");
                            closeNotes();
                            onRevealConversation?.();
                          }
                        }}
                      />
                    ) : null}
                  </div>
                </footer>
              </li>
            );
          })}
        </ul>
        {detached.error !== undefined && <PanelIssue message="Couldn’t load conversations."
          action={<button type="button" onClick={() => void detachedQuery?.refresh()}>Retry</button>} />}
        {visibleConversations.length > 0 && <section className="reader-quotes__detached" aria-label="Conversations">
          <h3>Conversations</h3>
          <ul className="reader-quotes__list">
            {visibleConversations.map(thread => <li key={thread.id}>
              <PanelButton variant="borderless" icon="conversation-filled" onClick={() => startConversation(thread.id)}>
                {thread.title || "Conversation"}
              </PanelButton>
            </li>)}
          </ul>
        </section>}
      </PanelBody>
    </PanelSurface>
  );

  const notesDocked = !user && !guestBookmark;
  const notesShell = (
    <PanelShell kind="quotes" size="standard" sidebarSlot mode={notesDocked ? "inline" : notesOpen ? "open" : "closed"}
      popToken={quoteBookmarkPopToken} panelRef={notesDocked ? undefined : notesPanelRef}
      onToggle={() => notesOpen ? closeNotes() : setNotesOpen(true)} onClose={closeNotes}>
      {notes}
    </PanelShell>
  );
  const notesBookmark = notesDocked ? null : createPortal(notesShell, document.body);

  if (!user) return notesDocked ? notesShell : notesBookmark;

  return (
    <>
      {shareQuote && <QuoteSharePreviewDialog key={shareQuote.id} quoteId={shareQuote.id} origin={shareQuote.origin} onShared={destination => { if (shareActionRef.current?.id === destination.quoteId) shareActionRef.current.copied = true; return revealSharedQuote(destination); }} onClose={closeShare} />}
      <QuoteConversation
        isOpen={conversationOpen}
        presentation={conversationPresentation}
        key={conversationKey}
        workId={workId}
        logicalWorkId={logicalWorkId}
        bookTitle={bookTitle}
        bookSubtitle={bookSubtitle}
        quoteQueue={quoteQueue}
        quote={quote}
        selectedQuoteId={selectedId}
        initialQuotedTexts={preservedDraft?.quotedTexts}
        initialPageAttachments={preservedDraft?.pageAttachments}
        initialPageNumber={preservedDraft?.pageNumber ?? null}
        initialPdfSource={preservedDraft ? {
          sourcePdf: preservedDraft.sourcePdf, sourceAssociationId: preservedDraft.sourceAssociationId,
        } : undefined}
        onRefresh={onRefresh}
        onShareDestination={revealSharedQuote}
        getShareOrigin={(id) => cachedQuoteShareOrigin(notesOpen ? notesPanelRef.current : null, id)}
        onQuoteCommitted={onQuoteCommitted}
        onOpenQuoteConversation={(id) => startConversation(id)}
        onRegisterAttachQuote={registerAttachQuote}
        onDock={onDock}
        onStartNew={(preserved) => startConversation(null, preserved)}
      />
      {notesBookmark}
    </>
  );
}

function NoteAction({ label, tooltip = label, icon, onClick, disabled, armed }: {
  label: string;
  tooltip?: string;
  icon: "conversation" | "check" | "trash" | "pencil-square" | "share";
  onClick: () => void;
  disabled?: boolean;
  armed?: boolean;
}) {
  return (
    <button type="button" aria-label={label} title={tooltip} className={armed ? "is-armed" : undefined} onClick={onClick} disabled={disabled}>
      <AppIcon name={armed && icon === "trash" ? "trash-confirm" : icon} size={16} />
    </button>
  );
}
