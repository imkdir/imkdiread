import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Papa from "papaparse";
import { request } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import type { Quote } from "../types";
import { deleteQuoteConversation, saveQuoteConversation, updateQuoteConversation } from "../services/quoteConversationService";
import { showToast } from "../utils/toast";
import { useAuth } from "./AuthContext";
import { AppIcon } from "./AppIcon";
import { QuoteConversation } from "./QuoteConversation";
import { ReaderSlidePanel } from "./ReaderEdgeBookmarks";
import "./QuoteConversationWorkspace.css";

interface ProfileResponse {
  quotes?: Quote[];
}

function downloadCsv(filename: string, rows: Array<Record<string, unknown>>) {
  const csv = Papa.unparse(rows);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = filename;
  link.click();

  URL.revokeObjectURL(url);
}

interface Props {
  workId: string;
  quotes: Quote[];
  initialQuoteId?: number | null;
  onRefresh?: () => void;
  onDock?: () => void;
  onRevealConversation?: () => void;
  incomingDraft?: { token: number; quote: string } | null;
}

export function QuoteConversationWorkspace({
  workId, quotes, initialQuoteId = null, onRefresh, onDock,
  onRevealConversation, incomingDraft,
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

  const handleExportQuotes = async () => {
    try {
      const res = await request("/api/profile/me");
      const data = await readJsonSafe<ProfileResponse & { error?: string }>(
        res,
      );

      if (!res.ok) {
        throw new Error(getApiErrorMessage(data, "Failed to load quotes."));
      }

      const quotes = Array.isArray(data?.quotes) ? data.quotes : [];
      if (!quotes.length) {
        showToast("No quotes to export yet.");
        return;
      }

      downloadCsv(
        `quotes_export_${new Date().toISOString().split("T")[0]}.csv`,
        quotes.map((quote) => ({
          id: quote.id,
          work_id: quote.work_id,
          work_title: quote.work?.title || "",
          page_number: quote.page_number ?? "",
          quote: quote.quote,
          created_at: quote.created_at,
        })),
      );
    } catch (error) {
      console.error("Failed to export quotes", error);
      showToast(
        error instanceof Error ? error.message : "Failed to export quotes.",
        { tone: "error" },
      );
    }
  };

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
    <section className="reader-panel-surface reader-quotes" aria-label={user ? undefined : "Quotes"}>
      <header className="reader-quotes__header">
        <h2>Quotes</h2>
        {user && (
          <button
            type="button"
            aria-label="Export quotes"
            title="Export all your quotes as CSV"
            onClick={() => void handleExportQuotes()}
          >
            <AppIcon name="download" size={18} />
          </button>
        )}
      </header>
      {quotes.length === 0 && (
        <div className="reader-quotes__empty">
          <AppIcon name="quotation" size={36} aria-hidden="true" />
          <p>Press <kbd>{pasteShortcut}</kbd> to paste and save a quote.</p>
        </div>
      )}
      {!!quotes.length && <input type="search" aria-label="Filter quotes" placeholder="Filter quotes…" value={filter} onChange={(e) => setFilter(e.target.value)} />}
      <div className="reader-quotes__grid">
        {quotes.filter((note) => note.id === editing?.id || note.quote.toLowerCase().includes(filter.trim().toLowerCase())).map((note) => {
          const current = editing?.id === note.id ? editing : undefined;
          const hasChat = note.has_conversation ?? Boolean(note.explanation);
          const armed = confirmDelete === note.id;
          const originalPage = note.page_number?.toString() ?? "";
          return (
            <article className={`reader-quotes__note${current ? " is-expanded" : ""}`} key={note.id}>
              {current ? (
                <>
                  <div className="reader-quotes__editor" data-value={current.quote}>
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
                  className="reader-quotes__excerpt"
                  aria-expanded={false}
                  disabled={busy}
                  onClick={() => {
                    setEditing({ id: note.id, quote: note.quote, page: originalPage });
                    setConfirmDelete(null);
                  }}
                >
                  {note.quote}
                </button>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );

  if (!user) return notes;

  return (
    <>
      <QuoteConversation
        key={conversationKey}
        workId={workId}
        quote={quote}
        initialQuoteText={draft?.quote}
        onRefresh={onRefresh}
        onDock={onDock}
        onStartNew={() => startConversation(null)}
        useExternalWorkspaceDrawer
      />
      {createPortal(
        <ReaderSlidePanel kind="quotes" mode={notesOpen ? "open" : "closed"} panelRef={notesPanelRef} onToggle={() => notesOpen ? closeNotes() : setNotesOpen(true)}>
          {notes}
        </ReaderSlidePanel>,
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
