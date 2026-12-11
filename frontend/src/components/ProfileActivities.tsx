import { CollectionEmpty } from "../ui/collection";
import { publicationPositionLabel } from "../domain/publication";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "./AuthContext";
import { isCurrentAccountScope } from "../application/accountScope";
import { queryRevision } from "../application/queryInvalidation";
import { QueryLifecycle } from "../application/queryLifecycle";
import { Link } from "react-router-dom";
import { personalAPI } from "../services/personalCatalogue";
import { profileActivity, type ProfileActivity, type ProfileReadingActivity } from "../services/profile";
import { SkeletonBlock, SkeletonLine, SkeletonStatus, PanelBody, PanelButton, PanelGroupedTable, PanelHeader, PanelIssue, PanelNavButton, PanelPlaceholderCell, PanelSurface } from "../ui/panel";
import { PdfCover } from "./PdfCover";
import { isReadingProgress, ReadingProgressMeter } from "../ui/publication";
import "./ProfileActivities.css";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeZone: "UTC" });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });

function ActivityEntry({ activity: { timestamp, page, total, notes, edition, volume, part, href, title, publicationTitle, kind, bookmarkPhoto } }: { activity: ProfileActivity }) {
  const position = publicationPositionLabel(volume, part);
  const time = new Date(timestamp);
  const hasProgress = page != null && total != null && isReadingProgress(page, total);
  const pageLabel = kind === "book-leaf" ? `Inserted bookmark · PDF page ${page}` : hasProgress ? `Page ${page} of ${total}` : kind === "session" ? "Reading session" : "Opened book";
  const progress = hasProgress ? <ReadingProgressMeter page={page} total={total} /> : <span>{pageLabel}</span>;
  return (
    <li className="profile-activities__event">
      <div className="profile-activities__event-line">
        {href ? <Link className="profile-activities__event-link" to={href} title={pageLabel} aria-label={`Open ${pageLabel}${edition ? ` · ${edition}` : ""}${position ? ` · ${position}` : ""}`}>{progress}</Link> : progress}
        {!Number.isNaN(time.getTime()) && <time dateTime={timestamp}>{timeFormat.format(time)}</time>}
      </div>
      {(publicationTitle && publicationTitle !== title || edition || volume || part) && <p>{[publicationTitle !== title ? publicationTitle : undefined, position, edition].filter(Boolean).join(" · ")}</p>}
      {notes && <p>{notes}</p>}
      {bookmarkPhoto && <img className="profile-activities__bookmark-photo" src={bookmarkPhoto} alt="Bookmark photo" loading="lazy" />}
    </li>
  );
}

function WorkActivitiesRow({ activities, onDelete, deleting }: { activities: ProfileActivity[]; onDelete?: () => void; deleting?: boolean }) {
  const { title, cover, href } = activities[0];
  const progress = activities.filter(({ kind, page, total }) => kind === "book-leaf" || isReadingProgress(page, total));
  const opened = activities.filter(({ kind, page, total }) => kind !== "book-leaf" && !isReadingProgress(page, total));
  const latestBookmark = progress[0];
  const reduced = useReducedMotion();
  return (
    <motion.li layout={!reduced} className="profile-activities__work">
      <AnimatePresence initial={false}>{onDelete && <motion.div className="profile-activities__delete" initial={reduced ? false : { width: 0, opacity: 0 }} animate={{ width: 42, opacity: 1 }} exit={reduced ? { width: 0, opacity: 0, transition: { duration: 0 } } : { width: 0, opacity: 0 }}>
        <PanelButton variant="borderless" tone="danger" icon="minus-circle-fill" iconSize={24} title="Delete" aria-label={`Delete activity for ${title}`} disabled={deleting} onClick={onDelete} />
      </motion.div>}</AnimatePresence>
      <div className="profile-activities__cover-wrap">
        <PdfCover source={latestBookmark?.cover ?? cover} className="profile-activities__cover" />
      </div>
      <div className="profile-activities__work-body">
        <h3>{href ? <Link to={href}>{title}</Link> : title}</h3>
        {progress.length > 0 && (
          <ul className="profile-activities__events" aria-label="Reading progress">
            {progress.map((activity) => <ActivityEntry key={activity.id} activity={activity} />)}
          </ul>
        )}
        {opened.length > 0 && (
          <ul className="profile-activities__events" aria-label="Reading sessions">
            {opened.map((activity) => <ActivityEntry key={activity.id} activity={activity} />)}
          </ul>
        )}
      </div>
    </motion.li>
  );
}

export function ProfileActivities({ day, onBack, local = [], unlisted = 0, onDeleteLocal }: {
  day: string;
  onBack: () => void;
  local?: ProfileActivity[];
  unlisted?: number;
  onDeleteLocal?: (activity: ProfileActivity) => boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [result, setResult] = useState<{ entries?: ProfileActivity[]; error?: string }>();

  const { scope } = useAuth();
  const activeQuery = useRef<QueryLifecycle<{ activities: ProfileReadingActivity[] }> | undefined>(undefined);
  const activitiesQuery = useMemo(() => new QueryLifecycle({
    scope,
    key: "profile-activities:" + day,
    retrieve: signal => personalAPI<{ activities: ProfileReadingActivity[] }>(
      "/api/profile/me/activities?" + new URLSearchParams({ day }), { signal },
    ),
    publish: ({ activities }) => setResult({ entries: activities.map(profileActivity) }),
    publishError: error => setResult(previous => ({ ...previous, error: error instanceof Error ? error.message : "Couldn’t load activities." })),
  }), [day, scope]);

  useEffect(() => {
    activeQuery.current = activitiesQuery;
    void activitiesQuery.load();
    const unsubscribe = queryRevision(scope, "profileActivities").subscribe(() => { void activitiesQuery.refresh(); });
    return () => {
      unsubscribe();
      if (activeQuery.current === activitiesQuery) activeQuery.current = undefined;
      activitiesQuery.cancel();
    };
  }, [activitiesQuery, scope]);

  const works = new Map<string, ProfileActivity[]>();
  const entries = [...(result?.entries ?? []), ...local]
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  async function remove(activity: ProfileActivity) {
    const current = () => activeQuery.current === activitiesQuery && isCurrentAccountScope(scope);
    if (deleting || !current()) return;
    setDeleting(true); setDeleteError("");
    try {
      if (activity.localKey !== undefined) {
        if (!onDeleteLocal?.(activity)) throw new Error("Activity changed. Reopen this day and retry.");
      } else {
        if (activity.serverId === undefined) throw new Error("Activity has no identifier.");
        await personalAPI(`/api/profile/me/activities/${activity.serverId}`, { method: "DELETE", body: JSON.stringify({ timestamp: activity.timestamp }) });
        if (!current()) return;
        activitiesQuery.invalidate();
        setResult(current => current && ({ ...current, entries: current.entries?.filter(entry => entry.id !== activity.id) }));
        void activitiesQuery.load();
      }
    } catch (error) { if (current()) setDeleteError(error instanceof Error ? error.message : "Couldn’t delete activity."); }
    finally { if (current()) setDeleting(false); }
  }
  // Legacy histories may contain a sequence of unclassified opening/page
  // updates. Present at most one visit per known association per day, while
  // retaining every explicit bookmark and all underlying history records.
  const explicitOpenings = new Set(entries.filter(entry => entry.kind === "opened" && entry.publicationKey).map(entry => entry.publicationKey));
  const visits = new Set<string>();
  for (const activity of entries) {
    const key = activity.publicationKey;
    if (key && activity.kind !== "bookmark" && activity.kind !== "book-leaf") {
      if (activity.kind === "session" && explicitOpenings.has(key) || visits.has(key)) continue;
      visits.add(key);
    }
    const group = works.get(activity.workKey);
    if (group) group.push(activity);
    else works.set(activity.workKey, [activity]);
  }

  return (
    <PanelSurface>
      <PanelHeader title="Activities" leading={
        <PanelNavButton aria-label="Back to Profile" title="Back" onClick={onBack} />
      } trailing={<PanelButton variant="icon" icon={editing ? "check" : "pencil-square"} title={editing ? "Done" : "Edit"} aria-label={editing ? "Finish editing activities" : "Edit activities"} aria-pressed={editing} onClick={() => setEditing(value => !value)} />} />
      <PanelBody gap="sm">
        <p className="profile-activities__date">{dateFormat.format(new Date(day + "T00:00:00Z"))}</p>
        {!result && <SkeletonStatus label="Loading activities" />}
        {!works.size && !unlisted && result?.entries ? (
          <CollectionEmpty>No activity on this day.</CollectionEmpty>
        ) : <PanelGroupedTable className="profile-activities__list" busy={!result}>
          {(works.size > 0 || !result) && (
            <ul className="profile-activities__works" aria-label="Books read on this day">
              {editing ? entries.map(activity => <WorkActivitiesRow key={activity.id} activities={[activity]} onDelete={() => void remove(activity)} deleting={deleting} />)
                : [...works.values()].map(activities => <WorkActivitiesRow key={activities[0].workKey} activities={activities} />)}
              {!result && Array.from({ length: 3 }, (_, i) => <li key={`pending-${i}`} className="profile-activities__work" aria-hidden="true">
                <SkeletonBlock className="profile-activities__cover" />
                <div className="profile-activities__work-body">
                  <h3><SkeletonLine width="75%" /></h3>
                  <ul className="profile-activities__events"><li className="profile-activities__event"><div className="profile-activities__event-line"><SkeletonLine width="85%" /><time><SkeletonLine width="8ch" /></time></div></li></ul>
                </div>
              </li>)}
            </ul>
          )}
          {unlisted > 0 && (
            <PanelPlaceholderCell>
              {unlisted} {unlisted === 1 ? "earlier session" : "earlier sessions"} not on this device.
            </PanelPlaceholderCell>
          )}
        </PanelGroupedTable>}
      </PanelBody>
      {(deleteError || result?.error) && <PanelIssue key={deleteError || result?.error} message={deleteError || result?.error || ""}
        onDismiss={deleteError ? () => setDeleteError("") : undefined} dismissible={Boolean(deleteError)}
        action={!deleteError && <button type="button" onClick={() => void activitiesQuery.refresh()}>Retry</button>} />}
    </PanelSurface>
  );
}
