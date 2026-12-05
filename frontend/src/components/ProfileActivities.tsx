import { publicationPositionLabel } from "../utils/filePresentation";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { personalAPI } from "../services/personalCatalogue";
import { profileActivity, type ProfileActivity, type ProfileReadingActivity } from "../services/profile";
import { SkeletonBlock, SkeletonLine, SkeletonStatus, PanelBody, PanelGroupedTable, PanelHeader, PanelNavButton, PanelPlaceholderCell, PanelSurface } from "../ui/panel";
import { PdfCover } from "./PdfCover";
import { isReadingProgress, ReadingProgressMeter } from "./ReadingProgress";
import "./ProfileActivities.css";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeZone: "UTC" });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });

function ActivityEntry({ activity: { timestamp, page, total, notes, edition, volume, part, href, title, publicationTitle, kind } }: { activity: ProfileActivity }) {
  const position = publicationPositionLabel(volume, part);
  const time = new Date(timestamp);
  const hasProgress = page != null && total != null && isReadingProgress(page, total);
  const pageLabel = hasProgress ? `Page ${page} of ${total}` : kind === "session" ? "Reading session" : "Opened book";
  const progress = hasProgress ? <ReadingProgressMeter page={page} total={total} /> : <span>{pageLabel}</span>;
  return (
    <li className="profile-activities__event">
      <div className="profile-activities__event-line">
        {href ? <Link className="profile-activities__event-link" to={href} title={pageLabel} aria-label={`Open ${pageLabel}${edition ? ` · ${edition}` : ""}${position ? ` · ${position}` : ""}`}>{progress}</Link> : progress}
        {!Number.isNaN(time.getTime()) && <time dateTime={timestamp}>{timeFormat.format(time)}</time>}
      </div>
      {(publicationTitle && publicationTitle !== title || edition || volume || part) && <p>{[publicationTitle !== title ? publicationTitle : undefined, position, edition].filter(Boolean).join(" · ")}</p>}
      {notes && <p>{notes}</p>}
    </li>
  );
}

function WorkActivitiesRow({ activities }: { activities: ProfileActivity[] }) {
  const { title, cover, href } = activities[0];
  const progress = activities.filter(({ page, total }) => isReadingProgress(page, total));
  const opened = activities.filter(({ page, total }) => !isReadingProgress(page, total));
  const latestBookmark = progress[0];
  return (
    <li className="profile-activities__work">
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
    </li>
  );
}

export function ProfileActivities({ day, onBack, local = [], unlisted = 0 }: {
  day: string;
  onBack: () => void;
  local?: ProfileActivity[];
  unlisted?: number;
}) {
  const [result, setResult] = useState<{ entries?: ProfileActivity[]; error?: string }>();

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ day });
    void personalAPI<{ activities: ProfileReadingActivity[] }>(
      "/api/profile/me/activities?" + query, { signal: controller.signal },
    ).then(({ activities }) => {
      if (!controller.signal.aborted) setResult({ entries: activities.map(profileActivity) });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setResult({ error: error instanceof Error ? error.message : "Couldn’t load activities." });
    });
    return () => controller.abort();
  }, [day]);

  const works = new Map<string, ProfileActivity[]>();
  const entries = [...(result?.entries ?? []), ...local]
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  // Legacy histories may contain a sequence of unclassified opening/page
  // updates. Present at most one visit per known association per day, while
  // retaining every explicit bookmark and all underlying history records.
  const explicitOpenings = new Set(entries.filter(entry => entry.kind === "opened" && entry.publicationKey).map(entry => entry.publicationKey));
  const visits = new Set<string>();
  for (const activity of entries) {
    const key = activity.publicationKey;
    if (key && activity.kind !== "bookmark") {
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
        <PanelNavButton aria-label="Back to Profile" title="Back to Profile" onClick={onBack} />
      } />
      <PanelBody gap="sm">
        <p className="profile-activities__date">{dateFormat.format(new Date(day + "T00:00:00Z"))}</p>
        {!result && <SkeletonStatus label="Loading activities" />}
        {!works.size && !unlisted && result?.entries ? (
          <p className="plato-page-empty" role="status">No activity on this day.</p>
        ) : <PanelGroupedTable className="profile-activities__list" busy={!result}>
          {result?.error && <PanelPlaceholderCell role="alert" tone="danger">{result.error}</PanelPlaceholderCell>}
          {(works.size > 0 || !result) && (
            <ul className="profile-activities__works" aria-label="Books read on this day">
              {[...works].map(([key, activities]) => <WorkActivitiesRow key={key} activities={activities} />)}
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
    </PanelSurface>
  );
}
