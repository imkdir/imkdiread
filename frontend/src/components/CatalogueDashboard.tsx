import { accountQuery } from "../application/sharedQuery";
import { useSharedQuery } from "../hooks/useSharedQuery";
import { useAuth } from "./AuthContext";
import { useState } from "react";
import type { Work } from "../types";
import { personalAPI } from "../services/personalCatalogue";
import { PanelBody, PanelButton, PanelGroupedTable, PanelHeader, PanelIssue, PanelNavButton, PanelSurface, PanelTableCell, PanelTableSkeleton } from "../ui/panel";
import { PdfCover } from "./PdfCover";
import { WorkInfoEditor } from "./detail/WorkInfoEditor";
import "./AuthorsDashboard.css";

const adminCatalogueQuery = accountQuery<Work[]>("admin-catalogue", signal => personalAPI<Work[]>("/api/admin/catalogue", { signal }), undefined, "adminCatalogue");

export function CatalogueDashboard({ active, onBack }: { active: boolean; onBack: () => void }) {
  const { scope, user } = useAuth();
  const owner = adminCatalogueQuery(scope);
  const [filter, setFilter] = useState("");
  const [draft, setDraft] = useState<{ generation: number; work: Work; newWork: boolean }>();
  const editing = draft?.generation === scope.generation && user?.role === "admin" ? draft : undefined;
  const setEditing = (value: { work: Work; newWork: boolean } | undefined) => setDraft(value ? { ...value, generation: scope.generation } : undefined);
  const list = useSharedQuery(user?.role === "admin" ? owner : undefined, active && !editing);
  const works = list.data ?? [];
  const error = list.error === undefined ? "" : list.error instanceof Error ? list.error.message : "Couldn’t load Catalogue.";
  const loading = list.loading || (list.data === undefined && list.error === undefined);
  function back() { setEditing(undefined); }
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
    {error && <PanelIssue key={error} message={error} dismissible={false} action={<button type="button" onClick={() => void owner.refresh()}>Retry</button>} />}
  </PanelSurface>;
}
