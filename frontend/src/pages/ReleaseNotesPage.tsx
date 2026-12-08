import { useEffect } from "react";
import { Link } from "react-router-dom";
import { AppIcon, type AppIconName } from "../components/AppIcon";
import releaseNotes from "../data/release-notes.json";
import "./ReleaseNotesPage.css";

// Authoring contract: edit data/release-notes.json, not this component.
// Each release contains an actual ISO calendar date (YYYY-MM-DD), an optional
// version, and changes in display order. Each change has a type (feature or
// fix), title, and optional description. Keep text plain; React escapes it.
// Group only verified releases; do not invent dates, versions, or features.
type ReleaseChange = {
  type: string;
  title: string;
  description?: string;
};

type ReleaseEntry = {
  date: string;
  version?: string;
  changes: readonly ReleaseChange[];
};

const changeStyles = {
  feature: { label: "Feature", icon: "model" },
  fix: { label: "Fix", icon: "check-circle" },
} satisfies Record<string, { label: string; icon: AppIconName }>;

const releases: readonly ReleaseEntry[] = releaseNotes.releases;
const timeline = [...releases].sort((a, b) => b.date.localeCompare(a.date));
const formatDate = new Intl.DateTimeFormat(undefined, {
  year: "numeric", month: "long", day: "numeric", timeZone: "UTC",
});

function releaseDate(value: string) {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) ? formatDate.format(date) : value;
}

function ChangeRow({ change }: { change: ReleaseChange }) {
  if (change.type !== "feature" && change.type !== "fix") return null;
  const { label, icon } = changeStyles[change.type];
  return (
    <li className={`release-notes__change release-notes__change--${change.type}`}>
      <AppIcon name={icon} size={20} className="release-notes__change-icon" />
      <div className="release-notes__change-text">
        <span className="release-notes__kind">{label}</span>
        <h3>{change.title}</h3>
        {change.description && <p>{change.description}</p>}
      </div>
    </li>
  );
}

export function ReleaseNotesPage() {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = "Release Notes · Plato";
    window.scrollTo(0, 0);
    return () => { document.title = previousTitle; };
  }, []);

  return (
    <main className="release-notes">
      <header className="release-notes__header">
        <Link to="/" className="release-notes__back" aria-label="Back to Home" title="Back to Home">
          <AppIcon name="arrow-left" size={20} />
        </Link>
        <h1>Release Notes</h1>
      </header>
      <ol className="release-notes__timeline" aria-label="Release timeline">
        {timeline.map((release, index) => {
          const headingId = `release-notes-heading-${index}`;
          return (
            <li key={`${release.date}:${release.version ?? ""}:${index}`} className="release-notes__release">
              <section aria-labelledby={headingId}>
                <header className="release-notes__release-header">
                  <h2 id={headingId}><time dateTime={release.date}>{releaseDate(release.date)}</time></h2>
                  {release.version && <span className="release-notes__version">{release.version}</span>}
                </header>
                <ul className="release-notes__changes">
                  {release.changes.map((change, changeIndex) => (
                    <ChangeRow key={`${changeIndex}:${change.title}`} change={change} />
                  ))}
                </ul>
              </section>
            </li>
          );
        })}
      </ol>
    </main>
  );
}
