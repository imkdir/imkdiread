import type { SegmentedOption } from "./PanelControls";

export type CatalogueView = "list" | "text";
export const catalogueViewOptions: ReadonlyArray<SegmentedOption<CatalogueView>> = [
  { value: "list", label: "List", icon: "list", iconSize: 16 },
  { value: "text", label: "Text", icon: "text-word-spacing", iconSize: 16 },
];
