export interface AppearanceColorPreset {
  id: string;
  label: string;
  hex: string;
}

export const APPEARANCE_COLOR_PRESETS: ReadonlyArray<AppearanceColorPreset> = [
  { id: "red", label: "Red", hex: "#e08283" },
  { id: "orange", label: "Orange", hex: "#e2a072" },
  { id: "yellow", label: "Yellow", hex: "#dbc377" },
  { id: "green", label: "Green", hex: "#86be96" },
  { id: "cyan", label: "Cyan", hex: "#74bec4" },
  { id: "blue", label: "Blue", hex: "#8fb5e8" },
  { id: "purple", label: "Purple", hex: "#b59ce0" },
];

// Reader ink is deliberately darker than the general appearance palette.
export const PDF_HIGHLIGHT_COLOR_PRESETS: ReadonlyArray<AppearanceColorPreset> = [
  { id: "red", label: "Red", hex: "#ca7576" },
  { id: "yellow", label: "Yellow", hex: "#c5b06b" },
  { id: "green", label: "Green", hex: "#79ab87" },
  { id: "blue", label: "Blue", hex: "#81a3d1" },
  { id: "purple", label: "Purple", hex: "#a38cca" },
];

export const DEFAULT_PDF_HIGHLIGHT_COLOR = "#81a3d1";
export const DEFAULT_CONVERSATION_ACCENT_COLOR = "#8fb5e8";

const HEX_COLOR_RE = /^[0-9a-f]{6}$/i;

/**
 * Normalizes a 6-digit hex color string (with or without leading `#`) to `#rrggbb`.
 * Returns `null` when the input is not a valid 6-digit hex color.
 */
export function normalizeHexColor(value: string): string | null {
  const cleaned = value.trim().replace(/^#/, "");
  if (!HEX_COLOR_RE.test(cleaned)) return null;
  return "#" + cleaned.toLowerCase();
}

/** Retain the semantic identity of marks and preferences saved using the
 * previous palette. Custom and retired colors remain readable. */
export function normalizePdfHighlightColor(value: string): string | null {
  const normalized = normalizeHexColor(value);
  const previous = APPEARANCE_COLOR_PRESETS.find(preset => preset.hex === normalized);
  return PDF_HIGHLIGHT_COLOR_PRESETS.find(preset => preset.id === previous?.id)?.hex ?? normalized;
}

export function findAppearancePreset(hex: string): AppearanceColorPreset | undefined {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return undefined;
  return APPEARANCE_COLOR_PRESETS.find((preset) => preset.hex === normalized);
}

export function describeAppearanceColor(hex: string): string {
  const preset = findAppearancePreset(hex);
  if (preset) return preset.label;
  const normalized = normalizeHexColor(hex);
  return normalized ? normalized.toUpperCase() : hex;
}

function linearizeChannel(channel255: number): number {
  const srgb = channel255 / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

/**
 * Returns a high-contrast ink color (`#10141c` or `#f4f7ff`) for text rendered
 * on top of the given `#rrggbb` accent background.
 */
export function accentContrastColor(hex: string): string {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return "#10141c";
  const r = Number.parseInt(normalized.slice(1, 3), 16);
  const g = Number.parseInt(normalized.slice(3, 5), 16);
  const b = Number.parseInt(normalized.slice(5, 7), 16);
  const luminance =
    0.2126 * linearizeChannel(r) +
    0.7152 * linearizeChannel(g) +
    0.0722 * linearizeChannel(b);
  return luminance > 0.18 ? "#10141c" : "#f4f7ff";
}
