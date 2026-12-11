import type { SelectionAction, SelectionPopup } from "./PdfSelectionOverlay";
import type { AppearanceColorPreset } from "../../services/appearance";

/** Presentation only: callers declare available operations and execute the chosen action. */
export function pdfSelectionActions(selectionPopup: SelectionPopup | null, highlightColor: string,
  presets: readonly AppearanceColorPreset[], { canAsk, canQuote, canLookup, canChangeHighlight, canHighlight }: {
    canAsk: boolean; canQuote: boolean; canLookup: boolean; canChangeHighlight: boolean; canHighlight: boolean;
  }): SelectionAction[] {
  const activeAppearance = selectionPopup?.highlightAppearance;
  return selectionPopup?.highlightPalette
    ? [
        { action: "back", icon: "chevron-backward", label: "Back" },
        ...presets.map((preset): SelectionAction => {
          const selected = activeAppearance?.style === "marker" && activeAppearance.color === preset.hex;
          return { action: `marker:${preset.id}`, icon: "highlighter", color: preset.hex,
            selected, label: selected ? `Remove ${preset.label.toLowerCase()} highlight` : `${preset.label} highlight` };
        }),
        { action: "underline", icon: activeAppearance?.style === "underline" ? "trash" : "underline", color: highlightColor, selected: activeAppearance?.style === "underline",
          label: activeAppearance?.style === "underline" ? "Remove underline" : "Underline" },
      ]
    : selectionPopup?.savedId !== undefined
    ? [{ action: "ask", icon: "conversation-filled", label: "Ask" }, { action: "share", icon: "share", label: "Share" }, { action: "delete", icon: "trash", label: "Delete" }]
    : [
        ...(canAsk ? [{ action: "ask", icon: "conversation-filled", label: "Ask" } as const] : []),
        ...(canQuote ? [{ action: "save", icon: "quotation", label: selectionPopup?.extension ? "Update quote" : "Quote" } as const] : []),
        ...(canLookup ? [{ action: "lookup", icon: "dictionary", label: "Lookup" } as const] : []),
        ...((selectionPopup?.highlightId !== undefined ? canChangeHighlight : canHighlight)
          ? [{ action: "highlight", icon: "highlighter", label: "Highlight" } as const] : []),
      ];
}

export function fitSelectionPopup(popup: SelectionPopup | null, bounds: DOMRect | undefined, frame: DOMRect | undefined, count: number) {
  // 32px buttons, 2px gaps, 3px padding and 1px border on each side.
  const popupWidth = bounds ? Math.min(34 * count + 6, bounds.width) : undefined;
  const visibleSelectionPopup = popup && bounds && frame && popupWidth
    ? { ...popup, x: Math.min(Math.max(popup.x, bounds.left - frame.left + popupWidth / 2), bounds.right - frame.left - popupWidth / 2) }
    : popup;
  return { popupWidth, visibleSelectionPopup };
}
