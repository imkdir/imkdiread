import type { SegmentedOption } from "./PanelControls";

export type CatalogueView = "list" | "cover";
export const catalogueViewOptions: ReadonlyArray<SegmentedOption<CatalogueView>> = [
  { value: "list", label: "List", icon: "list", iconSize: 16 },
  { value: "cover", label: "Covers", icon: "book-closed", iconSize: 16 },
];
