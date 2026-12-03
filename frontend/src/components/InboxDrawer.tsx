import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import type { InboxNotification } from "../types";
import { fetchWorkById, reportWorkFileIssue, type WorkFileIssueType } from "../services/detailPageService";
import { request } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { catalogueSearchWork, type CatalogueWork } from "../services/personalCatalogue";
import { catalogueReviewQueues } from "../services/personalLibrary";
import { SearchResults } from "../pages/SearchResults";
import {
  PanelBody,
  PanelButton,
  PanelFooter,
  PanelGroupedTable,
  PanelHeader,
  PanelNavButton,
  PanelPlaceholderCell,
  PanelSurface,
  PanelTableCell,
  PanelTableCellAction,
} from "../ui/panel";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import { InboxArtwork } from "./InboxArtwork";
import { PdfArtwork } from "./PdfCover";
import "./BookmarkForm.css";
import "./InboxDrawer.css";

interface InboxResponse {
  items?: InboxNotification[];
  unread_count?: number;
  error?: string;
}

interface InboxActionResponse {
  success?: boolean;
  unread_count?: number;
  error?: string;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  workId: string | null;
  onUnreadCountChange?: (count: number) => void;
  onBack: () => void;
}

function formatNotificationTime(timestamp: string) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(timestamp));
  } catch {
    return timestamp;
  }
}

export function InboxDrawer({
  isOpen,
  onClose,
  workId,
  onUnreadCountChange,
  onBack,
}: Props) {
  const navigate = useNavigate();
  const { library, snapshot } = usePersonalLibrary();
  const { pending, unavailable, waiting } = catalogueReviewQueues(snapshot);
  const [showUnreachable, setShowUnreachable] = useState(false);
  const discoveryError = snapshot.discoveryError || snapshot.catalogueError;
  const [reportWorkId, setReportWorkId] = useState<string | null>(null);
  const [items, setItems] = useState<InboxNotification[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [actionError, setActionError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [archiving, setArchiving] = useState(false);
  const [isMarkingAllRead, setIsMarkingAllRead] = useState(false);

  const unreadCount = useMemo(
    () => items.filter((item) => !item.read_at).length,
    [items],
  );

  const fetchInbox = useCallback(async (signal?: AbortSignal) => {
    setIsLoading(true);
    setLoadError("");

    try {
      const res = await request("/api/inbox", { signal });
      const data = await readJsonSafe<InboxResponse>(res);
      if (signal?.aborted) return;

      if (!res.ok) {
        throw new Error(getApiErrorMessage(data, "Failed to load inbox."));
      }

      const nextItems = Array.isArray(data?.items) ? data.items : [];
      setItems(nextItems);
      onUnreadCountChange?.(
        data?.unread_count ??
          nextItems.filter((item) => !item.read_at).length,
      );
    } catch (error) {
      if (!signal?.aborted) setLoadError(error instanceof Error ? error.message : "Failed to load inbox.");
    } finally {
      if (!signal?.aborted) setIsLoading(false);
    }
  }, [onUnreadCountChange]);

  useEffect(() => {
    if (!isOpen) {
      setReportWorkId(null);
      setShowUnreachable(false);
      return;
    }
    const controller = new AbortController();
    void fetchInbox(controller.signal);
    return () => controller.abort();
  }, [fetchInbox, isOpen]);

  async function archiveMessage(id: number) {
    if (archiving) return;
    setActionError("");
    setArchiving(true);
    try {
      const response = await request(`/api/inbox/${id}/archive`, { method: "POST" });
      const data = await readJsonSafe<InboxActionResponse>(response);
      if (!response.ok || !data?.success) {
        throw new Error(getApiErrorMessage(data, "Could not archive the message."));
      }
      setItems((current) => current.filter((item) => item.id !== id));
      onUnreadCountChange?.(data.unread_count ?? 0);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not archive the message.");
    } finally {
      setArchiving(false);
    }
  }

  const handleOpenNotification = async (item: InboxNotification) => {
    setActionError("");
    try {
      if (!item.read_at) {
        const res = await request(`/api/inbox/${item.id}/read`, {
          method: "POST",
        });
        const data = await readJsonSafe<InboxActionResponse>(res);

        if (!res.ok || !data?.success) {
          throw new Error(
            getApiErrorMessage(data, "Failed to update notification."),
          );
        }

        setItems((current) =>
          current.map((entry) =>
            entry.id === item.id
              ? { ...entry, read_at: new Date().toISOString() }
              : entry,
          ),
        );
        onUnreadCountChange?.(
          data.unread_count ?? Math.max(0, unreadCount - 1),
        );
      }

      if (item.work_id) {
        navigate(`/work/${encodeURIComponent(item.work_id)}`);
      }
      onClose();
    } catch (error) {
      console.error("Failed to open inbox notification", error);
      setActionError(error instanceof Error
          ? error.message
          : "Failed to update notification.");
    }
  };

  const handleMarkAllRead = async () => {
    setActionError("");
    setIsMarkingAllRead(true);

    try {
      const res = await request("/api/inbox/read-all", {
        method: "POST",
      });
      const data = await readJsonSafe<InboxActionResponse>(res);

      if (!res.ok || !data?.success) {
        throw new Error(getApiErrorMessage(data, "Failed to update inbox."));
      }

      setItems((current) =>
        current.map((item) => ({
          ...item,
          read_at: item.read_at || new Date().toISOString(),
        })),
      );
      onUnreadCountChange?.(0);
    } catch (error) {
      console.error("Failed to mark inbox as read", error);
      setActionError(error instanceof Error ? error.message : "Failed to update inbox.");
    } finally {
      setIsMarkingAllRead(false);
    }
  };

  const reporting = isOpen && workId !== null && workId === reportWorkId;

  if (reporting) {
    return (
      <PanelSurface className="inbox-drawer--report">
        <PanelHeader
          leading={
            <PanelNavButton
              direction="back"
              aria-label="Back to Inbox"
              title="Back to Inbox"
              onClick={() => setReportWorkId(null)}
            />
          }
          title="Report Issue"
        />
        <PanelBody className="bookmark-form-panel">
          <InboxIssueForm key={workId} workId={workId} onDone={() => {
            setReportWorkId(null);
            void fetchInbox();
          }} />
        </PanelBody>
      </PanelSurface>
    );
  }

  if (showUnreachable) {
    return <UnreachableDrafts drafts={unavailable} onRemove={(ids) => library.removeDrafts(ids)}
      onBack={() => setShowUnreachable(false)} />;
  }

  return (
    <PanelSurface className="inbox-drawer">
      <PanelHeader
        leading={
          <PanelNavButton
            direction="back"
            aria-label="Back to Profile"
            title="Back to Profile"
            onClick={onBack}
          />
        }
        title="Inbox"
        trailing={
          <PanelButton
            variant="icon"
            bordered
            icon="edit"
            tone="accent"
            aria-label="Report issues"
            title={workId ? "Report issues" : "Open a book to report an issue"}
            onClick={() => setReportWorkId(workId)}
            disabled={!workId}
          />
        }
      />
      {unreadCount > 0 && <p className="inbox-drawer__summary">{unreadCount} unread</p>}
      <PanelBody gap="sm" className="inbox-drawer__list">
        {actionError && <p role="alert" className="bookmark-form__error">{actionError}</p>}
        {(pending.length > 0 || waiting.length > 0 || discoveryError) && (
          <section className="inbox-catalogue" aria-label="Catalogue review">
            {discoveryError && (
              <p role="alert">
                {discoveryError}{" "}
                <PanelButton variant="text" size="sm" onClick={() => library.retryDiscovery()}>Retry</PanelButton>
              </p>
            )}
            {waiting.length > 0 && <p role="status">
              {waiting.length} {waiting.length === 1 ? "draft is" : "drafts are"} awaiting Location access or scanning. {" "}
              <PanelButton variant="text" size="sm" onClick={() => window.dispatchEvent(new Event("open-reader-sources"))}>Locations</PanelButton>
            </p>}
            {pending.length > 0 && <SearchResults works={pending.map((work) => catalogueSearchWork(work))} label="Works to confirm" inBookmark
              compact catalogueReview onSearch={(query) => window.dispatchEvent(new CustomEvent("open-search-drawer", { detail: { query } }))}
              onShelve={() => {}} />}
          </section>
        )}
        {isLoading ? (
          <p className="inbox-drawer__empty" role="status">Loading inbox…</p>
        ) : loadError ? (
          <p className="inbox-drawer__empty" role="status">{loadError}</p>
        ) : items.length === 0 ? pending.length > 0 || waiting.length > 0 ? null : (
          <div className="inbox-drawer__empty" role="status">
            <InboxArtwork kind="empty" />
            <span>All caught up.</span>
          </div>
        ) : (
          items.map((item) => (
            <article key={item.id} className={`inbox-drawer__item ${item.read_at ? "inbox-drawer__item--read" : ""}`}>
              <button
                type="button"
                className="inbox-drawer__archive"
                aria-label={`Archive message: ${item.title}`}
                title="Archive message"
                disabled={archiving}
                onClick={() => void archiveMessage(item.id)}
              >
                <InboxArtwork kind="message" />
              </button>
              <button type="button" className="inbox-drawer__item-copy" onClick={() => void handleOpenNotification(item)}>
                <span className="inbox-drawer__item-header">
                  <span className="inbox-drawer__item-title">{item.title}</span>
                  {!item.read_at && <span className="inbox-drawer__item-dot" aria-hidden="true" />}
                </span>
                <span className="inbox-drawer__item-body">{item.body}</span>
                <span className="inbox-drawer__item-time">{formatNotificationTime(item.created_at)}</span>
              </button>
            </article>
          ))
        )}
      </PanelBody>

      <PanelFooter
        leading={unavailable.length > 0 && (
          <PanelButton variant="borderless" size="sm" onClick={() => setShowUnreachable(true)}>
            Unreachable
          </PanelButton>
        )}
        trailing={
          <PanelButton
            variant="borderless"
            size="sm"
            tone="accent"
            onClick={() => void handleMarkAllRead()}
            disabled={isMarkingAllRead || unreadCount === 0}
          >
            {isMarkingAllRead ? "Updating…" : "Mark all read"}
          </PanelButton>
        }
      />
    </PanelSurface>
  );
}

function UnreachableDrafts({ drafts, onRemove, onBack }: {
  drafts: CatalogueWork[];
  onRemove: (ids: string[]) => Promise<void>;
  onBack: () => void;
}) {
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");

  async function remove(ids: string[]) {
    setRemoving(true);
    setError("");
    try { await onRemove(ids); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn’t remove this draft."); }
    finally { setRemoving(false); }
  }

  return (
    <PanelSurface className="inbox-drawer">
      <PanelHeader
        leading={<PanelNavButton aria-label="Back to Inbox" title="Back to Inbox" onClick={onBack} />}
        title="Unreachable"
      />
      <PanelBody gap="sm">
        <PanelGroupedTable className="inbox-catalogue__drafts">
          <PanelPlaceholderCell>
            {drafts.length ? "These PDFs are missing from scanned folders or their Locations are no longer listed on this device. Removing a draft does not exclude its file from future discovery. Drafts with saved quotations or vocabulary are retained." : "No unreachable drafts."}
          </PanelPlaceholderCell>
          {drafts.map((draft) => (
            <PanelTableCell
              key={draft.id}
              icon={<PdfArtwork variant="angel" className="inbox-catalogue__draft-icon" />}
              title={draft.title}
              actions={
                <PanelTableCellAction
                  icon="minus-circle"
                  tone="danger"
                  disabled={removing}
                  aria-label={"Remove draft " + draft.title}
                  onClick={() => {
                    if (window.confirm("Remove this unreachable draft? If its PDF returns, it may be discovered again.")) void remove([draft.id]);
                  }}
                />
              }
            />
          ))}
        </PanelGroupedTable>
        {error && <p className="inbox-catalogue__draft-error" role="alert">{error}</p>}
      </PanelBody>
      {drafts.length > 1 && (
        <PanelFooter trailing={
          <PanelButton
            variant="borderless"
            size="sm"
            tone="danger"
            disabled={removing}
            onClick={() => {
              if (window.confirm("Clear all " + drafts.length + " unreachable drafts? Returning PDFs may be discovered again.")) {
                void remove(drafts.map(({ id }) => id));
              }
            }}
          >
            Clear unreachable drafts
          </PanelButton>
        } />
      )}
    </PanelSurface>
  );
}

function InboxIssueForm({ workId, onDone }: { workId: string; onDone: () => void }) {
  const [issueType, setIssueType] = useState<WorkFileIssueType>("blank_or_missing_pages");
  const [page, setPage] = useState<string>();
  const [details, setDetails] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const isPdfIssue = issueType === "blank_or_missing_pages";

  useEffect(() => {
    let active = true;
    void fetchWorkById(workId).then((work) => {
      if (!active || !work) return;
      setPage((current) => current ?? (work.current_page ? String(work.current_page) : ""));
    }).catch(() => {});
    return () => { active = false; };
  }, [workId]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending) return;

    const pageNumber = Number(page);
    if (isPdfIssue && (!Number.isInteger(pageNumber) || pageNumber < 1)) {
      setError("Enter a positive PDF page number.");
      return;
    }
    if (!isPdfIssue && !details.trim()) {
      setError("Describe the issue.");
      return;
    }

    setError("");
    setSending(true);
    try {
      const response = await reportWorkFileIssue(workId, {
        issueType,
        ...(isPdfIssue ? { pageNumber } : { details: details.trim() }),
      });
      if (!response.success) throw new Error(response.error || "Could not send the report.");
      onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send the report.");
    } finally {
      setSending(false);
    }
  }

  const nextIssueLabel = isPdfIssue ? "Other issue" : "Blank or missing pages";

  return (
    <form className="bookmark-form" onSubmit={submit} noValidate>
      <div className="bookmark-form__hero inbox-drawer__issue-hero">
        <InboxArtwork kind={isPdfIssue ? "missing-pages" : "other-issue"} />
      </div>
      <div className="bookmark-form__fields inbox-drawer__issue-fields" data-page-issue={isPdfIssue}>
        {isPdfIssue ? (
          <>
            <h2 className="inbox-drawer__issue-tagline">Blank or missing pages</h2>
            <input
              type="number"
              aria-label="PDF page number"
              placeholder="PDF page number"
              min={1}
              inputMode="numeric"
              value={page ?? ""}
              onChange={(event) => setPage(event.target.value)}
            />
          </>
        ) : (
          <textarea
            rows={4}
            aria-label="Describe the issue"
            placeholder="Describe the issue"
            value={details}
            onChange={(event) => setDetails(event.target.value)}
          />
        )}
      </div>
      <div className="bookmark-form__footer">
        <div className="bookmark-form__actions">
          <button
            type="button"
            disabled={sending}
            onClick={() => {
              setIssueType(isPdfIssue ? "other_issue" : "blank_or_missing_pages");
              setError("");
            }}
          >{nextIssueLabel}</button>
          <button type="submit" disabled={sending}>{sending ? "Sending…" : "Send"}</button>
        </div>
        {error && <p className="bookmark-form__error" role="alert">{error}</p>}
      </div>
    </form>
  );
}
