import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Quote } from "../types";
import { deleteQuoteConversation, saveQuoteConversation, updateQuoteConversation } from "../services/quoteConversationService";
import { useAuth } from "./AuthContext";
import { pendingConversationKey, readPendingConversation, releasePendingConversation } from "../services/pendingConversationRequest";
import { AppIcon } from "./AppIcon";
import { OpeningWord } from "./OpeningWord";
import { QuoteConversation } from "./QuoteConversation";
import { PanelButton, PanelSurface, SlidePanel } from "../ui/panel";
import "./QuoteConversationWorkspace.css";

interface Props {
  workId: string;
  bookTitle: string;
  quotes: Quote[];
  initialQuoteId?: number | null;
  initialQuote?: Quote | null;
  onRefresh?: () => void;
  loadError?: string;
  onDock?: () => void;
  onRevealConversation?: () => void;
  incomingDraft?: { token: number; quote: string; pageNumber?: number | null } | null;
}

export function QuoteConversationWorkspace({
  workId, bookTitle, quotes, initialQuoteId = null, initialQuote = null, onRefresh, onDock,
  onRevealConversation, incomingDraft, loadError,
}: Props) {
  const { user, token } = useAuth();
  const [selectedId, setSelectedId] = useState(initialQuoteId);
  // Promotion from a draft must not change the mounted conversation session key.
  const activeConversationId = useRef<number | null>(initialQuoteId);
  const noteSession = useRef<AbortController | null>(null);
  const noteMutation = useRef(false);
  useLayoutEffect(() => {
    const controller = new AbortController();
    noteSession.current = controller;
    return () => { controller.abort(); noteSession.current = null; noteMutation.current = false; };
  }, []);
  const onQuoteCommitted = useCallback((id: number) => { activeConversationId.current = id; }, []);
  const [draft, setDraft] = useState(incomingDraft ?? null);
  const [conversationKey, setConversationKey] = useState(0);
  const [notesOpen, setNotesOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<{ id: number; quote: string; page: string }>();
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [noteError, setNoteError] = useState("");
  const [busy, setBusy] = useState(false);
  const quoteQueue = useMemo(() => [...quotes]
    .sort((a, b) => b.created_at.replace(" ", "T").localeCompare(a.created_at.replace(" ", "T")) || b.id - a.id)
    .map((item) => ({
      id: item.id,
      text: item.quote.trim(),
      hasConversation: Boolean(item.has_conversation ?? item.explanation),
    }))
    .filter(({ text }) => Boolean(text)), [quotes]);
  const quote = quotes.find(({ id }) => id === selectedId) ?? (initialQuote?.id === selectedId ? initialQuote : null);
  const notesPanelRef = useRef<HTMLElement>(null);

  const savePastedQuote = useCallback(async (text: string) => {
    const session = noteSession.current;
    if (!session || session.signal.aborted || localStorage.getItem("token") !== token) return;
    if (noteMutation.current) {
      setNoteError("Wait for the current change to finish, then paste again.");
      return;
    }
    setNoteError("");
    noteMutation.current = true;
    setBusy(true);
    try {
      await saveQuoteConversation(workId, { quote: text }, session.signal);
      if (session.signal.aborted) return;
      setFilter("");
      onRefresh?.();
    } catch (error) {
      if (!session.signal.aborted) setNoteError(error instanceof Error ? error.message : "Couldn’t save quote.");
    } finally {
      if (!session.signal.aborted) { noteMutation.current = false; setBusy(false); }
    }
  }, [onRefresh, token, workId]);

  async function pasteFromClipboard() {
    if (busy || noteMutation.current) {
      setNoteError("Wait for the current change to finish, then paste again.");
      return;
    }
    if (!navigator.clipboard?.readText) {
      setNoteError("Clipboard access isn’t available in this browser.");
      return;
    }
    let text = "";
    try {
      text = (await navigator.clipboard.readText()).trim();
    } catch {
      setNoteError("Couldn’t read clipboard.");
      return;
    }
    if (!text) {
      setNoteError("Clipboard is empty.");
      return;
    }
    await savePastedQuote(text);
  }

  useEffect(() => {
    if (user && !notesOpen) return;
    if (notesOpen) notesPanelRef.current?.focus({ preventScroll: true });

    async function handlePaste(event: ClipboardEvent) {
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea"))) {
        return;
      }

      const text = event.clipboardData?.getData("text/plain").trim();
      if (event.defaultPrevented || !text) return;
      event.preventDefault();
      event.stopPropagation();
      await savePastedQuote(text);
    }

    document.addEventListener("paste", handlePaste, true);
    return () => document.removeEventListener("paste", handlePaste, true);
  }, [notesOpen, savePastedQuote, user]);

  function closeNotes() {
    setConfirmDelete(null);
    setNotesOpen(false);
  }

  function startConversation(id: number | null) {
    // Reopening the active (possibly just-promoted) quote must not cancel its request or reset its composer.
    if (id === null || activeConversationId.current !== id) {
      activeConversationId.current = id;
      setSelectedId(id);
      setDraft(null);
      setConversationKey((current) => current + 1);
    }
    if (id !== null) {
      closeNotes();
      onRevealConversation?.();
    }
  }

  async function saveNote(originalNote: Quote) {
    const session = noteSession.current;
    if (!session || session.signal.aborted || localStorage.getItem("token") !== token || !editing || noteMutation.current || !editing.quote.trim()) return;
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

  async function deleteNote(id: number) {
    const session = noteSession.current;
    if (!session || session.signal.aborted || localStorage.getItem("token") !== token || noteMutation.current) return;
    setNoteError("");
    if (confirmDelete !== id) {
      setConfirmDelete(id);
      return;
    }
    noteMutation.current = true;
    setBusy(true);
    try {
      await deleteQuoteConversation(id, session.signal);
      if (session.signal.aborted) return;
      setEditing((current) => current?.id === id ? undefined : current);
      setConfirmDelete(null);
      if (user?.id) {
        const key = pendingConversationKey(user.id, workId, id);
        releasePendingConversation(key, readPendingConversation(key)?.requestId);
      }
      if (activeConversationId.current === id) startConversation(null);
      onRefresh?.();
    } catch (error) {
      if (!session.signal.aborted) setNoteError(error instanceof Error ? error.message : "Couldn’t delete quote.");
    } finally {
      if (!session.signal.aborted) { noteMutation.current = false; setBusy(false); }
    }
  }

  const notes = (
    <PanelSurface scroll="surface" className="reader-quotes" aria-label={user ? undefined : "Quotes"}>
      <header className="reader-quotes__header">
        <PanelButton
          variant="icon"
          bordered
          icon="quotation"
          iconSize={19}
          className="reader-quotes__paste-btn"
          aria-label="Paste quote from clipboard"
          title="Paste quote from clipboard"
          disabled={busy}
          onClick={() => void pasteFromClipboard()}
        />
        <input
          className="reader-panel-search"
          type="search"
          aria-label="Find in quotes"
          placeholder={quotes.length === 0 ? "Click quote button to paste" : "Find in quotes…"}
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
      </header>
      {noteError && <p role="alert" className="reader-quotes__error">{noteError}</p>}
      {loadError && <p role="alert" className="reader-quotes__empty">
        {loadError} <button type="button" onClick={onRefresh}>Retry</button>
      </p>}
      <ul className="reader-quotes__list" aria-label="Saved quotes">
        {quotes.filter((note) => note.id === editing?.id || note.quote.toLowerCase().includes(filter.trim().toLowerCase())).map((note) => {
          const current = editing?.id === note.id ? editing : undefined;
          const hasChat = note.has_conversation ?? Boolean(note.explanation);
          const armed = confirmDelete === note.id;
          const originalPage = note.page_number?.toString() ?? "";
          return (
            <li className="reader-quotes__note" key={note.id}>
              {current ? (
                <div className="reader-quotes__editor" data-value={current.quote}>
                  <textarea
                    autoFocus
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
                <div className="reader-prose reader-quotes__reading-text">
                  <OpeningWord text={note.quote} />
                </div>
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
                      icon="edit"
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
                    aria-label="Page number"
                    placeholder="Page"
                    inputMode="numeric"
                    value={current.page}
                    onFocus={() => setConfirmDelete(null)}
                    onPointerDown={() => setConfirmDelete(null)}
                    onChange={(e) => setEditing({ ...current, page: e.target.value })}
                  />
                ) : note.page_number ? (
                  <span className="reader-quotes__page">{note.page_number}</span>
                ) : null}
                <div className="reader-quotes__trailing-actions">
                  {current ? (
                    <NoteAction label={armed ? "Confirm" : "Delete"} icon="trash" armed={armed} disabled={busy} onClick={() => void deleteNote(note.id)} />
                  ) : user ? (
                    <NoteAction
                      label={hasChat ? "Open conversation" : "Start conversation"}
                      icon="conversation"
                      onClick={() => startConversation(note.id)}
                    />
                  ) : null}
                </div>
              </footer>
            </li>
          );
        })}
      </ul>
    </PanelSurface>
  );

  if (!user) return notes;

  return (
    <>
      <QuoteConversation
        key={conversationKey}
        workId={workId}
        bookTitle={bookTitle}
        quoteQueue={quoteQueue}
        quote={quote}
        selectedQuoteId={selectedId}
        initialQuoteText={draft?.quote}
        initialPageNumber={draft?.pageNumber}
        onRefresh={onRefresh}
        onQuoteCommitted={onQuoteCommitted}
        onOpenQuoteConversation={(id) => startConversation(id)}
        onDock={onDock}
        onStartNew={() => startConversation(null)}
      />
      {createPortal(
        <SlidePanel kind="quotes" size="standard" mode={notesOpen ? "open" : "closed"} panelRef={notesPanelRef} onToggle={() => notesOpen ? closeNotes() : setNotesOpen(true)}>
          {notes}
        </SlidePanel>,
        document.body,
      )}
    </>
  );
}

function NoteAction({ label, icon, onClick, disabled, armed }: {
  label: string;
  icon: "conversation" | "check" | "trash" | "edit";
  onClick: () => void;
  disabled?: boolean;
  armed?: boolean;
}) {
  return (
    <button type="button" aria-label={label} title={label} className={armed ? "is-armed" : undefined} onClick={onClick} disabled={disabled}>
      <AppIcon name={icon} size={16} />
    </button>
  );
}
