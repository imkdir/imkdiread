import type { ComponentProps, ReactNode } from "react";
import { PanelFormField, SkeletonStatus } from "../../ui/panel";
import { ArtworkSearchChoice } from "../../ui/artwork/ArtworkSelection";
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
      trailingTile: <ArtworkSearchChoice {...lookup} />,
    } : {})} />
    {lookup && <SkeletonStatus label={lookup.pending ? "Searching online" : lookup.status} />}
    {after}
  </PanelFormField>;
}
