import { useEffect, useState } from "react";
import type { Work } from "../types";
import { personalAPI } from "../services/personalCatalogue";
import { PanelBody, PanelButton, PanelGroupedTable, PanelHeader, PanelIssue, PanelNavButton, PanelSurface, PanelTableCell, PanelTableSkeleton } from "../ui/panel";
import { PdfCover } from "./PdfCover";
import { WorkInfoEditor } from "./detail/WorkInfoEditor";
import "./AuthorsDashboard.css";

export function CatalogueDashboard({ active, onBack }: { active: boolean; onBack: () => void }) {
  const [works, setWorks] = useState<Work[]>([]);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<{ work: Work; newWork: boolean }>();
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setLoading(true); setError("");
    void personalAPI<Work[]>("/api/admin/catalogue", { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setWorks(data);
    }).catch((cause) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn’t load Catalogue.");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [active, revision]);
  function back() { setEditing(undefined); setRevision((value) => value + 1); }
  if (editing) return <WorkInfoEditor key={editing.work.id} work={editing.work} newWork={editing.newWork} active={active} onBack={back} onSaved={back} />;
  const term = filter.trim().toLocaleLowerCase();
  const visible = works.filter((work) => [work.title, ...work.authors].join(" ").toLocaleLowerCase().includes(term));
  return <PanelSurface className="authors-dashboard">
    <PanelHeader title="Catalogue" leading={<PanelNavButton direction="back" aria-label="Back to Profile" onClick={onBack} />}
      trailing={<PanelButton variant="icon" bordered icon="plus" aria-label="Add book" title="Add" onClick={() => setEditing({ newWork: true,
        work: { id: `book-${crypto.randomUUID()}`, title: "", authors: [], tags: [], page_count: 0, files: {} } })} />} />
    <PanelBody gap="md">
      <input type="search" className="reader-panel-search" aria-label="Find in catalogue" placeholder="Find in catalogue…" value={filter} onChange={(event) => setFilter(event.currentTarget.value)} />
      {loading && !works.length ? <PanelTableSkeleton label="Loading Catalogue" rowClassName="authors-dashboard__row" avatarClassName="catalogue-dashboard__cover" trailing /> : visible.length ?
        <PanelGroupedTable>{visible.map((work) => <PanelTableCell key={work.id} layout="inline" className="authors-dashboard__row" title={work.title || work.id} icon={<PdfCover source={work.cover_img_url || undefined} className="catalogue-dashboard__cover" />}
          subtitle={Object.keys(work.files ?? {}).length} onClick={() => setEditing({ work, newWork: false })} />)}</PanelGroupedTable> :
        !error && <p className="authors-dashboard__status plato-page-empty" role="status">{term ? "No matching books." : "No books yet."}</p>}
    </PanelBody>
    {error && <PanelIssue key={error} message={error} dismissible={false} action={<button type="button" onClick={() => setRevision(value => value + 1)}>Retry</button>} />}
  </PanelSurface>;
}
