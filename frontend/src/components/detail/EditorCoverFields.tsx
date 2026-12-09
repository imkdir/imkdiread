import type { ComponentProps, ReactNode } from "react";
import { PanelFormField, SkeletonStatus } from "../../ui/panel";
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
      trailingTile: <button type="button" className="personal-book-info__cover-choice personal-book-info__cover-search"
        data-result={!lookup.pending && lookup.status ? "true" : undefined}
        aria-label={lookup.pending ? "Searching online" : lookup.status ? `Search online — ${lookup.status}` : "Search online"}
        aria-busy={lookup.pending} title={lookup.pending ? "Searching online" : lookup.status || "Search"}
        disabled={lookup.disabled || lookup.pending} onClick={lookup.onSearch}>
        {lookup.pending ? <span className="plato-btn__activity" style={{ width: 28, height: 28 }} aria-hidden="true" /> : <>
          <AppIcon name="search" size={lookup.status ? 18 : 28} />
          {lookup.status && <span className="personal-book-info__cover-search-result">{lookup.status}</span>}
        </>}
      </button>,
    } : {})} />
    {lookup && <SkeletonStatus label={lookup.pending ? "Searching online" : lookup.status} />}
    {after}
  </PanelFormField>;
}
