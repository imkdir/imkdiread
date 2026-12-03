import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Quote } from "../types";
import { deleteQuoteConversation, saveQuoteConversation, updateQuoteConversation } from "../services/quoteConversationService";
import { showToast } from "../utils/toast";
import { useAuth } from "./AuthContext";
import { AppIcon } from "./AppIcon";
import { OpeningWord } from "./OpeningWord";
import { QuoteConversation } from "./QuoteConversation";
import { PanelSurface, SlidePanel } from "../ui/panel";
import "./QuoteConversationWorkspace.css";

interface Props {
  workId: string;
  bookTitle: string;
  quotes: Quote[];
  initialQuoteId?: number | null;
  onRefresh?: () => void;
  loadError?: string;
  onDock?: () => void;
  onRevealConversation?: () => void;
  incomingDraft?: { token: number; quote: string } | null;
}

export function QuoteConversationWorkspace({
  workId, bookTitle, quotes, initialQuoteId = null, onRefresh, onDock,
  onRevealConversation, incomingDraft, loadError,
}: Props) {
  const { user } = useAuth();
  const [selectedId, setSelectedId] = useState(initialQuoteId);
  const [draft, setDraft] = useState(incomingDraft ?? null);
  const [conversationKey, setConversationKey] = useState(0);
  const [notesOpen, setNotesOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<{ id: number; quote: string; page: string }>();
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const latestQuote = quotes.reduce<Quote | undefined>((latest, entry) => {
    if (!entry.quote.trim()) return latest;
    if (!latest) return entry;
    const order = entry.created_at.replace(" ", "T").localeCompare(latest.created_at.replace(" ", "T"));
    return order > 0 || (order === 0 && entry.id > latest.id) ? entry : latest;
  }, undefined);
  const quote = quotes.find(({ id }) => id === selectedId) ?? null;
  const pasteShortcut = /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? "⌘ + V" : "Ctrl + V";
  const notesPanelRef = useRef<HTMLElement>(null);
  const pasteInFlight = useRef(false);

  useEffect(() => {
    if (user && !notesOpen) return;
    if (notesOpen) notesPanelRef.current?.focus({ preventScroll: true });

    async function handlePaste(event: ClipboardEvent) {
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea"))) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      const text = event.clipboardData?.getData("text/plain").trim();
      if (!text || pasteInFlight.current) return;

      pasteInFlight.current = true;
      try {
        await saveQuoteConversation(workId, { quote: text });
        setFilter("");
        onRefresh?.();
        showToast("Quote saved.", { tone: "success" });
      } catch (error) {
        showToast(error instanceof Error ? error.message : "Could not save the pasted quote.", { tone: "error" });
      } finally {
        pasteInFlight.current = false;
      }
    }

    document.addEventListener("paste", handlePaste, true);
    return () => document.removeEventListener("paste", handlePaste, true);
  }, [notesOpen, onRefresh, user, workId]);

  function closeNotes() {
    setConfirmDelete(null);
    setNotesOpen(false);
  }

  function startConversation(id: number | null) {
    setSelectedId(id);
    setDraft(null);
    setConversationKey((current) => current + 1);
    if (id !== null) {
      closeNotes();
      onRevealConversation?.();
    }
  }

  async function saveNote() {
    if (!editing || busy || !editing.quote.trim()) return;
    setConfirmDelete(null);
    const page = editing.page.trim();
    const pageNumber = page ? Number(page) : null;
    if (pageNumber !== null && (!Number.isInteger(pageNumber) || pageNumber < 1)) {
      showToast("Enter a positive page number.", { tone: "error" });
      return;
    }
    setBusy(true);
    try {
      await updateQuoteConversation(editing.id, { quote: editing.quote.trim(), pageNumber });
      onRefresh?.();
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not save this quote.", { tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function deleteNote(id: number) {
    if (busy) return;
    if (confirmDelete !== id) {
      setConfirmDelete(id);
      return;
    }
    setBusy(true);
    try {
      await deleteQuoteConversation(id);
      setEditing((current) => current?.id === id ? undefined : current);
      setConfirmDelete(null);
      if (selectedId === id) startConversation(null);
      onRefresh?.();
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not delete this quote.", { tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  const notes = (
    <PanelSurface scroll="surface" className="reader-quotes" aria-label={user ? undefined : "Quotes"}>
      <header className="reader-quotes__header">
        <input
          className="reader-panel-search"
          type="search"
          aria-label="Find in quotes"
          placeholder="Find in quotes…"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
      </header>
      {loadError && <p role="alert" className="reader-quotes__empty">
        {loadError} <button type="button" onClick={onRefresh}>Retry</button>
      </p>}
      {!loadError && quotes.length === 0 && (
        <div className="reader-quotes__empty">
          <AppIcon name="quotation" size={36} aria-hidden="true" />
          <p>Press <kbd>{pasteShortcut}</kbd> to paste and save a quote.</p>
        </div>
      )}
      <ul className="reader-quotes__list" aria-label="Saved quotes">
        {quotes.filter((note) => note.id === editing?.id || note.quote.toLowerCase().includes(filter.trim().toLowerCase())).map((note) => {
          const current = editing?.id === note.id ? editing : undefined;
          const hasChat = note.has_conversation ?? Boolean(note.explanation);
          const armed = confirmDelete === note.id;
          const originalPage = note.page_number?.toString() ?? "";
          return (
            <li className={`reader-quotes__note${current ? " is-expanded" : ""}`} key={note.id}>
              {current ? (
                <>
                  <div className="reader-quotes__editor" data-value={current.quote}>
                    <div className="reader-prose reader-quotes__reading-text" aria-hidden="true">
                      <OpeningWord text={current.quote} />
                    </div>
                    <textarea
                      aria-label="Quote text"
                      rows={1}
                      value={current.quote}
                      onFocus={() => setConfirmDelete(null)}
                      onPointerDown={() => setConfirmDelete(null)}
                      onChange={(e) => setEditing({ ...current, quote: e.target.value })}
                    />
                  </div>
                  <footer className="reader-quotes__actions">
                    <div className="reader-quotes__leading-actions">
                      <NoteAction label="Collapse quote" icon="chevron-up" disabled={busy} onClick={() => {
                        setEditing(undefined);
                        setConfirmDelete(null);
                      }} />
                      {user && <NoteAction label={hasChat ? "View Conversation" : "Start Conversation"} icon="conversation" onClick={() => startConversation(note.id)} />}
                    </div>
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
                    <div className="reader-quotes__trailing-actions">
                      <NoteAction
                        label="Save quote"
                        icon="check"
                        disabled={busy || !current.quote.trim() || (current.quote.trim() === note.quote && current.page.trim() === originalPage)}
                        onClick={() => void saveNote()}
                      />
                      <NoteAction label={armed ? "Confirm delete" : "Delete"} icon="trash" armed={armed} disabled={busy} onClick={() => void deleteNote(note.id)} />
                    </div>
                  </footer>
                </>
              ) : (
                <button
                  type="button"
                  className="reader-prose reader-quote-preview reader-quote-preview-width reader-quotes__excerpt"
                  aria-expanded={false}
                  disabled={busy}
                  onClick={() => {
                    setEditing({ id: note.id, quote: note.quote, page: originalPage });
                    setConfirmDelete(null);
                  }}
                >
                  <OpeningWord text={note.quote} />
                </button>
              )}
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
        latestQuoteText={latestQuote?.quote}
        quote={quote}
        initialQuoteText={draft?.quote}
        onRefresh={onRefresh}
        onDock={onDock}
        onStartNew={() => startConversation(null)}
        useExternalWorkspaceDrawer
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
  icon: "conversation" | "check" | "trash" | "chevron-up";
  onClick: () => void;
  disabled?: boolean;
  armed?: boolean;
}) {
  return (
    <button type="button" aria-label={label} title={armed ? undefined : label} className={armed ? "is-armed" : undefined} onClick={onClick} disabled={disabled}>
      <AppIcon name={icon} size={16} />
    </button>
  );
}
