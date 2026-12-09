import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import type { InboxNotification } from "../types";
import { reportWorkFileIssue } from "../services/detailPageService";
import { request } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import {
  SkeletonBlock, SkeletonLine, SkeletonStatus,
  PanelBody,
  PanelButton,
  PanelFooter,
  PanelHeader,
  PanelIssue,
  PanelNavButton,
  PanelSurface,
} from "../ui/panel";
import { InboxArtwork } from "./InboxArtwork";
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
        throw new Error(getApiErrorMessage(data, "Couldn’t load inbox."));
      }

      const nextItems = Array.isArray(data?.items) ? data.items : [];
      setItems(nextItems);
      onUnreadCountChange?.(
        data?.unread_count ??
          nextItems.filter((item) => !item.read_at).length,
      );
    } catch (error) {
      if (!signal?.aborted) setLoadError(error instanceof Error ? error.message : "Couldn’t load inbox.");
    } finally {
      if (!signal?.aborted) setIsLoading(false);
    }
  }, [onUnreadCountChange]);

  useEffect(() => {
    if (!isOpen) {
      setReportWorkId(null);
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
        throw new Error(getApiErrorMessage(data, "Couldn’t archive message."));
      }
      setItems((current) => current.filter((item) => item.id !== id));
      onUnreadCountChange?.(data.unread_count ?? 0);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Couldn’t archive message.");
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
            getApiErrorMessage(data, "Couldn’t update notification."),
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
          : "Couldn’t update notification.");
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
        throw new Error(getApiErrorMessage(data, "Couldn’t update inbox."));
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
      setActionError(error instanceof Error ? error.message : "Couldn’t update inbox.");
    } finally {
      setIsMarkingAllRead(false);
    }
  };

  const reporting = isOpen && workId !== null && workId === reportWorkId;

  if (reporting) {
    return <InboxIssueForm key={workId} workId={workId} onBack={() => setReportWorkId(null)} onDone={() => {
      setReportWorkId(null);
      void fetchInbox();
    }} />;
  }

  return (
    <PanelSurface className="inbox-drawer">
      <PanelHeader
        leading={
          <PanelNavButton
            direction="back"
            aria-label="Back to Profile"
            title="Back"
            onClick={onBack}
          />
        }
        title="Inbox"
        trailing={
          <PanelButton
            variant="icon"
            bordered
            icon="pencil-square"
            tone="accent"
            aria-label="Report issue"
            title={workId ? "Report" : "Open a book first"}
            onClick={() => setReportWorkId(workId)}
            disabled={!workId}
          />
        }
      />
      {unreadCount > 0 && <p className="inbox-drawer__summary">{unreadCount} unread</p>}
      {(actionError || loadError) && <PanelIssue key={actionError || loadError} message={actionError || loadError} onDismiss={actionError ? () => setActionError("") : undefined} dismissible={Boolean(actionError)} action={!actionError && <button type="button" onClick={() => void fetchInbox()}>Retry</button>} />}
      <PanelBody gap="sm" className="inbox-drawer__list">
        {isLoading && !items.length ? (
          <>
            <SkeletonStatus label="Loading inbox" />
            {Array.from({ length: 4 }, (_, i) => <article key={i} className="inbox-drawer__item inbox-drawer__item--skeleton" aria-hidden="true">
              <div className="inbox-drawer__archive"><SkeletonBlock width={40} height={40} /></div>
              <div className="inbox-drawer__item-copy">
                <div className="inbox-drawer__item-header"><span className="inbox-drawer__item-title" style={{ width: "100%" }}><SkeletonLine width="72%" /></span></div>
                <span className="inbox-drawer__item-body"><SkeletonLine /><SkeletonLine width="64%" /></span>
                <span className="inbox-drawer__item-time"><SkeletonLine width="30%" /></span>
              </div>
            </article>)}
          </>
        ) : items.length === 0 ? (
          !loadError && <p className="inbox-drawer__empty" role="status">All caught up.</p>
        ) : (
          items.map((item) => (
            <article key={item.id} className={`inbox-drawer__item ${item.read_at ? "inbox-drawer__item--read" : ""}`}>
              <button
                type="button"
                className="inbox-drawer__archive"
                aria-label={`Archive message: ${item.title}`}
                title="Archive"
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
        trailing={
          <PanelButton
            variant="icon"
            icon="archive"
            title="Mark all read"
            aria-label={isMarkingAllRead ? "Marking all notifications read" : "Mark all notifications read"}
            aria-busy={isMarkingAllRead}
            onClick={() => void handleMarkAllRead()}
            disabled={isMarkingAllRead || unreadCount === 0}
          />
        }
      />
    </PanelSurface>
  );
}

function InboxIssueForm({ workId, onDone, onBack }: { workId: string; onDone: () => void; onBack: () => void }) {
  const [details, setDetails] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending) return;
    if (!details.trim()) { setError("Describe the issue."); return; }
    setError("");
    setSending(true);
    try {
      const response = await reportWorkFileIssue(workId, { issueType: "other_issue", details: details.trim() });
      if (!response.success) throw new Error(response.error || "Couldn’t send report.");
      onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t send report.");
    } finally {
      setSending(false);
    }
  }

  return (
    <PanelSurface className="inbox-drawer--report">
      <PanelHeader title="Report issue" leading={<PanelNavButton direction="back" aria-label="Back to Inbox" title="Back" disabled={sending} onClick={onBack} />} />
      {error && <PanelIssue message={error} onDismiss={() => setError("")} />}
      <PanelBody className="bookmark-form-panel">
        <form className="bookmark-form" onSubmit={submit} noValidate>
          <div className="bookmark-form__hero inbox-drawer__issue-hero">
            <InboxArtwork kind="other-issue" />
          </div>
          <div className="plato-form-field bookmark-form__fields inbox-drawer__issue-fields">
            <textarea rows={4} aria-label="Describe the issue" placeholder="Describe the issue" value={details}
              onChange={event => setDetails(event.target.value)} />
          </div>
          <div className="bookmark-form__footer">
            <div className="bookmark-form__actions">
              <PanelButton type="submit" variant="icon" bordered icon="paper-plane" title="Send" aria-label="Send issue report" loading={sending} disabled={sending || !details.trim()} />
            </div>
          </div>
        </form>
      </PanelBody>
    </PanelSurface>
  );
}
