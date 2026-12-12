import type { ComponentProps, ReactNode } from "react";
import { CollectionEmpty, CollectionResults, CollectionSearch } from "../collection";
import { PanelBody, PanelSelectionMark, PanelTableCell } from "../panel";

/** A selectable table cell; selection identity and changes belong to the feature. */
export function PickerRow({ selected, ...props }: Omit<ComponentProps<typeof PanelTableCell>, "actions" | "aria-pressed"> & {
  selected: boolean;
}) {
  return <PanelTableCell {...props} aria-pressed={selected} actions={selected ? <PanelSelectionMark /> : undefined} />;
}

/** Searchable, immediately selectable inventory with an optional custom-entry action. */
export function SearchablePickerBody({ filter, onFilterChange, searchLabel, pending, emptyMessage, state, children, onCreate, createLabel }: {
  filter: string;
  onFilterChange: (value: string) => void;
  searchLabel: string;
  pending: ReactNode;
  emptyMessage: string;
  state: "loading" | "empty" | "ready";
  children: ReactNode;
  onCreate?: () => void;
  createLabel?: (name: string) => string;
}) {
  return <PanelBody gap="md">
    <CollectionSearch aria-label={searchLabel} placeholder={`${searchLabel}…`} value={filter} onValueChange={onFilterChange} />
    <CollectionResults state={state} pending={pending} empty={<CollectionEmpty>{emptyMessage}</CollectionEmpty>}>
      {children}
      {filter.trim() && onCreate && <PanelTableCell layout="inline" icon="plus" title={createLabel?.(filter.trim()) ?? `Add “${filter.trim()}”`} onClick={onCreate} />}
    </CollectionResults>
  </PanelBody>;
}
