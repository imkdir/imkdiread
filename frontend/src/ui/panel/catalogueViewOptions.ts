import type { SegmentedOption } from "./PanelControls";

export type CatalogueView = "grid" | "text";
export const catalogueViewOptions: ReadonlyArray<SegmentedOption<CatalogueView>> = [
  { value: "grid", label: "Grid", icon: "grid", iconSize: 16 },
  { value: "text", label: "Text", icon: "text-word-spacing", iconSize: 16 },
];
