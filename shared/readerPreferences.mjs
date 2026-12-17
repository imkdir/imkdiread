import { conversationModels } from "./conversationModels.mjs";

// Account sync accepts only reader presentation fields: never local files,
// search permissions, provider keys, or reading activity.
export function readerPreferencePatch(value) {
  const patch = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return patch;
  const hex = v => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : undefined;
  const opacity = (v, max) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max;
  if (["builtin", "pdfjs"].includes(value.pdfViewer)) patch.pdfViewer = value.pdfViewer;
  if (["continuous", "single", "double"].includes(value.readerLayout)) patch.readerLayout = value.readerLayout;
  if (["lower-next", "upper-next"].includes(value.readerSideButton)) patch.readerSideButton = value.readerSideButton;
  const highlight = hex(value.pdfHighlightColor);
  if (highlight) patch.pdfHighlightColor = highlight;
  if (typeof value.hideFocusControlsUntilHover === "boolean") patch.hideFocusControlsUntilHover = value.hideFocusControlsUntilHover;
  const guide = value.readingGuideAppearance;
  if (guide && hex(guide.maskColor) && hex(guide.stripTint) && opacity(guide.maskOpacity, 1) && opacity(guide.stripOpacity, 0.5)) {
    patch.readingGuideAppearance = { maskColor: hex(guide.maskColor), maskOpacity: guide.maskOpacity,
      stripTint: hex(guide.stripTint), stripOpacity: guide.stripOpacity };
  }
  for (const key of ["increaseContrast", "reduceTransparency", "hideConversationControlsUntilHover",
    "showQuotesAsPdfClips", "clearDictionarySearchOnOpen", "focusEnabled", "readerCompanionOnRight"]) {
    if (typeof value[key] === "boolean") patch[key] = value[key];
  }
  const accent = hex(value.conversationAccentColor);
  if (accent) patch.conversationAccentColor = accent;
  if (Number.isInteger(value.conversationFontSize) && value.conversationFontSize >= 12 && value.conversationFontSize <= 24) {
    patch.conversationFontSize = value.conversationFontSize;
  }
  if (value.catalogueView === "grid" || value.catalogueView === "text") patch.catalogueView = value.catalogueView;
  if (opacity(value.focusTopRatio, 1)) patch.focusTopRatio = value.focusTopRatio;
  if (opacity(value.focusHeightRatio, 0.7) && value.focusHeightRatio >= 0.12) patch.focusHeightRatio = value.focusHeightRatio;
  if (conversationModels.some(model => model.id === value.defaultConversationModel)) patch.defaultConversationModel = value.defaultConversationModel;
  const wallpaper = value.readerWallpaperKey;
  if (typeof wallpaper === "string" && (/^builtin:[\p{L}\p{N}][\p{L}\p{N}_. -]{0,119}$/u.test(wallpaper) ||
    /^\/api\/screensavers\/personal\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(wallpaper))) {
    patch.readerWallpaperKey = wallpaper;
  }
  if (Array.isArray(value.dictionarySearchSources)) {
    const sources = new Map();
    for (const { id, enabled } of value.dictionarySearchSources.filter(entry => entry && typeof entry === "object").slice(0, 100)) {
      if (typeof id === "string" && /^[\p{L}\p{N}_.: -]{1,100}$/u.test(id) && typeof enabled === "boolean" && !sources.has(id)) {
        sources.set(id, enabled);
      }
    }
    patch.dictionarySearchSources = [...sources].map(([id, enabled]) => ({ id, enabled }));
  }
  return patch;
}
