import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { personalAPI } from "../services/personalCatalogue";
import { profileActivity, type ProfileActivity, type ProfileReadingActivity } from "../services/profile";
import { PanelBody, PanelGroupedTable, PanelHeader, PanelNavButton, PanelPlaceholderCell, PanelSurface } from "../ui/panel";
import { PdfCover } from "./PdfCover";
import { ReadingProgressMeter } from "./ProgressBar";
import "./ProfileActivities.css";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeZone: "UTC" });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });

function ActivityEntry({ activity: { timestamp, page, total, notes } }: { activity: ProfileActivity }) {
  const time = new Date(timestamp);
  const pageLabel = page ? (total && total > 0 ? `Page ${page} of ${total}` : `Page ${page}`) : "Opened book";

  return (
    <li className="profile-activities__event">
      <div className="profile-activities__event-line">
        {page && total && total > 0 ? (
          <ReadingProgressMeter page={page} total={total} label={pageLabel} />
        ) : <span>{pageLabel}</span>}
        {!Number.isNaN(time.getTime()) && <time dateTime={timestamp}>{timeFormat.format(time)}</time>}
      </div>
      {notes && <p>{notes}</p>}
    </li>
  );
}

function WorkActivitiesRow({ activities }: { activities: ProfileActivity[] }) {
  const { title, cover, href } = activities[0];
  const progress = activities.filter(({ page }) => page && page > 0);
  const opened = activities.filter(({ page }) => !page || page <= 0);
  return (
    <li className="profile-activities__work">
      <PdfCover source={cover} className="profile-activities__cover" />
      <div className="profile-activities__work-body">
        <h3>{href ? <Link to={href}>{title}</Link> : title}</h3>
        {progress.length > 0 && (
          <ul className="profile-activities__events" aria-label="Reading progress">
            {progress.map((activity) => <ActivityEntry key={activity.id} activity={activity} />)}
          </ul>
        )}
        {opened.length > 0 && (
          <ul className="profile-activities__events" aria-label="Book openings">
            {opened.map((activity) => <ActivityEntry key={activity.id} activity={activity} />)}
          </ul>
        )}
      </div>
    </li>
  );
}

export function ProfileActivities({ day, onBack, local = [], unlisted = 0, publicEntries }: {
  day: string;
  onBack: () => void;
  local?: ProfileActivity[];
  unlisted?: number;
  publicEntries?: ProfileActivity[];
}) {
  const isPublic = publicEntries !== undefined;
  const [result, setResult] = useState<{ entries?: ProfileActivity[]; error?: string }>();

  useEffect(() => {
    if (isPublic) return;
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
  }, [day, isPublic]);

  const works = new Map<string, ProfileActivity[]>();
  const entries = [...(publicEntries ?? result?.entries ?? []), ...local]
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  for (const activity of entries) {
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
        <PanelGroupedTable className="profile-activities__list">
          {!isPublic && !result && <PanelPlaceholderCell role="status">Loading activities…</PanelPlaceholderCell>}
          {result?.error && <PanelPlaceholderCell role="alert" tone="danger">{result.error}</PanelPlaceholderCell>}
          {!works.size && !unlisted && (isPublic || result?.entries) && (
            <PanelPlaceholderCell>No reading activity on this date.</PanelPlaceholderCell>
          )}
          {works.size > 0 && (
            <ul className="profile-activities__works" aria-label="Books read on this date">
              {[...works].map(([key, activities]) => <WorkActivitiesRow key={key} activities={activities} />)}
            </ul>
          )}
          {unlisted > 0 && (
            <PanelPlaceholderCell>
              {unlisted} {unlisted === 1 ? "earlier session" : "earlier sessions"} without book details on this device.
            </PanelPlaceholderCell>
          )}
        </PanelGroupedTable>
      </PanelBody>
    </PanelSurface>
  );
}
