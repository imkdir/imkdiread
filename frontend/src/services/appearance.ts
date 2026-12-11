export interface AppearanceColorPreset {
  id: string;
  label: string;
  hex: string;
}

// Shared Reader and Conversation palette, sampled from the reference swatches.
export const APPEARANCE_COLOR_PRESETS: ReadonlyArray<AppearanceColorPreset> = [
  { id: "blue", label: "Blue", hex: "#2c67c8" },
  { id: "green", label: "Green", hex: "#49a250" },
  { id: "yellow", label: "Yellow", hex: "#d9a53b" },
  { id: "pink", label: "Pink", hex: "#f078ae" },
  { id: "orange", label: "Orange", hex: "#d36027" },
  { id: "purple", label: "Purple", hex: "#7a4bd2" },
  { id: "white", label: "White", hex: "#ffffff" },
];

export const PDF_HIGHLIGHT_COLOR_PRESETS = APPEARANCE_COLOR_PRESETS;
export const DEFAULT_PDF_HIGHLIGHT_COLOR = APPEARANCE_COLOR_PRESETS[0].hex;
export const DEFAULT_CONVERSATION_ACCENT_COLOR = DEFAULT_PDF_HIGHLIGHT_COLOR;

// Recognize both previously shipped palettes without rewriting stored marks.
const LEGACY_PRESET_IDS: Readonly<Record<string, string>> = {
  "#e08283": "pink", "#ca7576": "pink",
  "#e2a072": "orange",
  "#dbc377": "yellow", "#c5b06b": "yellow",
  "#86be96": "green", "#79ab87": "green",
  "#74bec4": "blue",
  "#8fb5e8": "blue", "#81a3d1": "blue",
  "#b59ce0": "purple", "#a38cca": "purple",
};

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

/** Keep old preset identities (retired Red/Cyan use Pink/Blue) while
 * preserving arbitrary legacy custom colors. */
export function normalizeAppearanceColor(value: string): string | null {
  const normalized = normalizeHexColor(value);
  if (!normalized) return null;
  const previousId = LEGACY_PRESET_IDS[normalized];
  return APPEARANCE_COLOR_PRESETS.find(preset => preset.id === previousId)?.hex ?? normalized;
}

export const normalizePdfHighlightColor = normalizeAppearanceColor;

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
