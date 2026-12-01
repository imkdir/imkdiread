import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import type { InboxNotification } from "../types";
import { fetchWorkById, reportWorkFileIssue, type WorkFileIssueType } from "../services/detailPageService";
import { request } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { showToast } from "../utils/toast";
import { AppIcon } from "./AppIcon";
import { ReaderSlidePanel } from "./ReaderEdgeBookmarks";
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
  onToggle: () => void;
  onClose: () => void;
  workId: string | null;
  unreadInboxCount: number;
  onUnreadCountChange?: (count: number) => void;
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
  onToggle,
  onClose,
  workId,
  unreadInboxCount,
  onUnreadCountChange,
}: Props) {
  const navigate = useNavigate();
  const [reportWorkId, setReportWorkId] = useState<string | null>(null);
  const [items, setItems] = useState<InboxNotification[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isMarkingAllRead, setIsMarkingAllRead] = useState(false);

  const unreadCount = useMemo(
    () => items.filter((item) => !item.read_at).length,
    [items],
  );

  const fetchInbox = useCallback(async () => {
    setIsLoading(true);

    try {
      const res = await request("/api/inbox");
      const data = await readJsonSafe<InboxResponse>(res);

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
      console.error("Failed to load inbox", error);
      showToast(
        error instanceof Error ? error.message : "Failed to load inbox.",
        { tone: "error" },
      );
    } finally {
      setIsLoading(false);
    }
  }, [onUnreadCountChange]);

  useEffect(() => {
    if (isOpen) {
      void fetchInbox();
    } else {
      setReportWorkId(null);
    }
  }, [fetchInbox, isOpen]);

  const handleOpenNotification = async (item: InboxNotification) => {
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
      showToast(
        error instanceof Error
          ? error.message
          : "Failed to update notification.",
        { tone: "error" },
      );
    }
  };

  const handleMarkAllRead = async () => {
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
      showToast(
        error instanceof Error ? error.message : "Failed to update inbox.",
        { tone: "error" },
      );
    } finally {
      setIsMarkingAllRead(false);
    }
  };

  const reporting = isOpen && workId !== null && workId === reportWorkId;

  return (
    <ReaderSlidePanel kind="inbox" mode={isOpen ? "open" : "closed"} onToggle={onToggle} hasUnread={unreadInboxCount > 0}>
      <div className="reader-panel-surface inbox-drawer">
        <header className="inbox-drawer__header">
          <h2>{reporting ? "Report an issue" : "Inbox"}</h2>
          <button
            type="button"
            className="inbox-drawer__report"
            aria-label={reporting ? "Back to Inbox" : "Report issues"}
            title={reporting ? "Back to Inbox" : workId ? "Report issues" : "Open a book to report an issue"}
            onClick={() => setReportWorkId(reporting ? null : workId)}
            disabled={!workId}
          >
            <AppIcon name={reporting ? "arrow-left" : "edit"} size={18} />
          </button>
        </header>
        {reporting ? (
          <InboxIssueForm key={workId} workId={workId} onDone={() => {
            setReportWorkId(null);
            void fetchInbox();
          }} />
        ) : (
          <>
            <div className="inbox-drawer__toolbar">
              <p className="inbox-drawer__summary">
                {unreadCount > 0
                  ? `${unreadCount} unread`
                  : "All caught up for now."}
              </p>
            </div>

            <div className="inbox-drawer__list">
              {isLoading ? (
                <div className="inbox-drawer__empty">Loading inbox...</div>
              ) : items.length === 0 ? (
                <div className="inbox-drawer__empty">
                  No notifications yet.
                </div>
              ) : (
                items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`inbox-drawer__item ${item.read_at ? "inbox-drawer__item--read" : ""}`}
                    onClick={() => {
                      void handleOpenNotification(item);
                    }}
                  >
                    <div className="inbox-drawer__item-icon">
                      <AppIcon name="inbox" title="Notification" size={16} />
                    </div>
                    <div className="inbox-drawer__item-copy">
                      <div className="inbox-drawer__item-header">
                        <span className="inbox-drawer__item-title">
                          {item.title}
                        </span>
                        {!item.read_at && (
                          <span
                            className="inbox-drawer__item-dot"
                            aria-hidden="true"
                          />
                        )}
                      </div>
                      <p className="inbox-drawer__item-body">{item.body}</p>
                      <span className="inbox-drawer__item-time">
                        {formatNotificationTime(item.created_at)}
                      </span>
                    </div>
                  </button>
                ))
              )}
            </div>

            {items.length > 0 && (
              <button
                type="button"
                className="inbox-drawer__mark-all"
                onClick={() => {
                  void handleMarkAllRead();
                }}
                disabled={isMarkingAllRead || unreadCount === 0}
              >
                {isMarkingAllRead ? "Updating…" : "Mark all as read"}
              </button>
            )}
          </>
        )}
      </div>
    </ReaderSlidePanel>
  );
}

function InboxIssueForm({ workId, onDone }: { workId: string; onDone: () => void }) {
  const [title, setTitle] = useState("");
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
      setTitle(work.title);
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
      showToast("Report sent.", { tone: "success" });
      onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send the report.");
    } finally {
      setSending(false);
    }
  }

  return (
    <form className="inbox-drawer__issue-form" onSubmit={submit} noValidate>
      {title && <p className="inbox-drawer__issue-book">{title}</p>}
      <fieldset disabled={sending}>
        <legend>Issue type</legend>
        <div className="inbox-drawer__issue-types">
          {([
            ["blank_or_missing_pages", "Blank or missing pages"],
            ["other_issue", "Other issue"],
          ] as const).map(([type, label]) => (
            <button
              type="button"
              key={type}
              aria-pressed={issueType === type}
              onClick={() => {
                setIssueType(type);
                setError("");
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <label>
          {isPdfIssue ? "PDF page number" : "Description"}
          {isPdfIssue ? (
            <input type="number" min={1} inputMode="numeric" value={page ?? ""} onChange={(event) => setPage(event.target.value)} />
          ) : (
            <textarea rows={4} value={details} onChange={(event) => setDetails(event.target.value)} />
          )}
        </label>
      </fieldset>
      {error && <p className="inbox-drawer__issue-error" role="alert">{error}</p>}
      <button type="submit" className="inbox-drawer__mark-all" disabled={sending}>
        {sending ? "Sending…" : "Send report"}
      </button>
    </form>
  );
}
