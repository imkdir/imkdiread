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
        aria-label="Search online" title="Search online" disabled={lookup.disabled} onClick={lookup.onSearch}><AppIcon name="search" size={28} /></button>,
      skeletonCount: lookup.pending ? 4 : 0,
    } : {})} />
    {lookup && !lookup.pending && lookup.status && <small role="status">{lookup.status}</small>}
    {after}
  </PanelFormField>;
}
