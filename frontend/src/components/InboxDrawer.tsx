import { useAuth } from "./AuthContext";
import { createAccountController, isCurrentAccountScope } from "../application/accountScope";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import type { InboxNotification } from "../types";
import { reportWorkFileIssue } from "../services/detailPageService";
import { inboxItemsQuery, invalidateInbox } from "../services/inboxQueries";
import { useSharedQuery } from "../hooks/useSharedQuery";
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

interface InboxActionResponse {
  success?: boolean;
  unread_count?: number;
  error?: string;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  workId: string | null;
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
  onBack,
}: Props) {
  const { scope } = useAuth();
  const navigate = useNavigate();
  const [reportWorkId, setReportWorkId] = useState<string | null>(null);
  const inbox = inboxItemsQuery(scope);
  const query = useSharedQuery(inbox, isOpen);
  const items = query.data ?? [];
  const isLoading = query.loading || (query.data === undefined && query.error === undefined);
  const [actionError, setActionError] = useState("");
  const loadError = query.error ? (query.error instanceof Error ? query.error.message : "Couldn’t load inbox.") : "";
  const [busy, setBusy] = useState<"archive" | "read" | "read-all">();
  const action = useRef(false);
  const presentation = useRef<AbortController | undefined>(undefined);

  const unreadCount = useMemo(
    () => items.filter((item) => !item.read_at).length,
    [items],
  );

  useEffect(() => {
    if (!isOpen) {
      setReportWorkId(null);
      return;
    }
    const controller = createAccountController(scope);
    presentation.current = controller;
    return () => {
      controller.abort();
      presentation.current = undefined;
    };
  }, [scope, isOpen]);

  // Read, archive and mark-all share one submission owner. Once a mutation
  // settles, even a lost response warrants revalidation of the server state.
  async function mutate(kind: "archive" | "read" | "read-all", path: string, apply: () => void, message: string) {
    if (action.current || !isCurrentAccountScope(scope)) return false;
    action.current = true;
    const current = () => isCurrentAccountScope(scope);
    setBusy(kind);
    setActionError("");
    try {
      const response = await request(path, { method: "POST" });
      const data = await readJsonSafe<InboxActionResponse>(response);
      if (!response.ok || !data?.success) throw new Error(getApiErrorMessage(data, message));
      if (!current()) return false;
      apply();
      return true;
    } catch (error) {
      if (current()) setActionError(error instanceof Error ? error.message : message);
      return false;
    } finally {
      action.current = false;
      setBusy(undefined);
      if (current()) invalidateInbox(scope);
    }
  }

  async function archiveMessage(id: number) {
    await mutate("archive", `/api/inbox/${id}/archive`, () => {
      inbox.update(current => current?.filter(item => item.id !== id));
    }, "Couldn’t archive message.");
  }

  const handleOpenNotification = async (item: InboxNotification) => {
    if (action.current) return;
    const owner = presentation.current;
    if (!owner || owner.signal.aborted) return;
    if (!item.read_at) {
      const success = await mutate("read", `/api/inbox/${item.id}/read`, () => {
        inbox.update(current => current?.map(entry => entry.id === item.id ? { ...entry, read_at: new Date().toISOString() } : entry));
      }, "Couldn’t update notification.");
      if (!success) return;
    }
    if (owner.signal.aborted || presentation.current !== owner) return;
    if (item.work_id) navigate(`/work/${encodeURIComponent(item.work_id)}`);
    onClose();
  };

  const handleMarkAllRead = async () => {
    await mutate("read-all", "/api/inbox/read-all", () => {
      inbox.update(current => current?.map(item => item.read_at ? item : { ...item, read_at: new Date().toISOString() }));
    }, "Couldn’t update inbox.");
  };

  const reporting = isOpen && workId !== null && workId === reportWorkId;

  if (reporting) {
    return <InboxIssueForm key={workId} workId={workId} onBack={() => setReportWorkId(null)} onDone={() => {
      setReportWorkId(null);
      invalidateInbox(scope);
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
      {(actionError || loadError) && <PanelIssue key={actionError || loadError} message={actionError || loadError} onDismiss={actionError ? () => setActionError("") : undefined} dismissible={Boolean(actionError)} action={!actionError && <button type="button" onClick={() => void inbox.refresh()}>Retry</button>} />}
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
                disabled={Boolean(busy)}
                onClick={() => void archiveMessage(item.id)}
              >
                <InboxArtwork kind="message" />
              </button>
              <button type="button" className="inbox-drawer__item-copy" disabled={Boolean(busy)} onClick={() => void handleOpenNotification(item)}>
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
            aria-label={(busy === "read-all") ? "Marking all notifications read" : "Mark all notifications read"}
            aria-busy={(busy === "read-all")}
            onClick={() => void handleMarkAllRead()}
            disabled={Boolean(busy) || unreadCount === 0}
          />
        }
      />
    </PanelSurface>
  );
}

function InboxIssueForm({ workId, onDone, onBack }: { workId: string; onDone: () => void; onBack: () => void }) {
  const { scope } = useAuth();
  const [details, setDetails] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending || !isCurrentAccountScope(scope)) return;
    if (!details.trim()) { setError("Describe the issue."); return; }
    setError("");
    setSending(true);
    try {
      const response = await reportWorkFileIssue(workId, { issueType: "other_issue", details: details.trim() });
      if (!response.success) throw new Error(response.error || "Couldn’t send report.");
      if (isCurrentAccountScope(scope)) onDone();
    } catch (cause) {
      if (isCurrentAccountScope(scope)) setError(cause instanceof Error ? cause.message : "Couldn’t send report.");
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
