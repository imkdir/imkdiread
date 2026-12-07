import type { ComponentProps, ReactNode } from "react";
import { PanelFormField } from "../../ui/panel";
import { AppIcon } from "../AppIcon";
import { BookCoverGrid } from "./BookCoverGrid";

/** Layout and lookup affordances only; selection, lookup and persistence stay with callers. */
export function EditorCoverFields({ lookup, before, after, ...grid }: ComponentProps<typeof BookCoverGrid> & {
  lookup?: { pending: boolean; disabled: boolean; status: string; onSearch: () => void };
  before?: ReactNode;
  after?: ReactNode;
}) {
  return <PanelFormField as="section" label="Cover" aria-label="Cover">
    {before}
    <BookCoverGrid {...grid} {...(lookup ? {
      trailingTile: !lookup.pending && <button type="button" className="personal-book-info__cover-choice personal-book-info__cover-search"
        data-result={lookup.status ? "true" : undefined}
        aria-label={lookup.status ? `Search online — ${lookup.status}` : "Search online"}
        title={lookup.status || "Search"} disabled={lookup.disabled} onClick={lookup.onSearch}>
        <AppIcon name="search" size={lookup.status ? 18 : 28} />
        {lookup.status && <span className="personal-book-info__cover-search-result">{lookup.status}</span>}
      </button>,
      skeletonCount: lookup.pending ? 4 : 0,
    } : {})} />
    {lookup && <span className="plato-skeleton-status" role="status">{lookup.pending ? "" : lookup.status}</span>}
    {after}
  </PanelFormField>;
}
