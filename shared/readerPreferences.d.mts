export interface ReaderPreferenceValues {
  pdfViewer: "builtin" | "pdfjs";
  readerLayout: "continuous" | "single" | "double";
  readerSideButton: "lower-next" | "upper-next";
  pdfHighlightColor: string;
  hideFocusControlsUntilHover: boolean;
  readingGuideAppearance: { maskColor: string; maskOpacity: number; stripTint: string; stripOpacity: number };
  conversationAccentColor: string;
  conversationFontSize: number;
  increaseContrast: boolean;
  reduceTransparency: boolean;
  hideConversationControlsUntilHover: boolean;
  showQuotesAsPdfClips: boolean;
  clearDictionarySearchOnOpen: boolean;
  dictionarySearchSources: { id: string; enabled: boolean }[];
  catalogueView: "grid" | "text";
  focusEnabled: boolean;
  focusTopRatio: number;
  focusHeightRatio: number;
  readerCompanionOnRight: boolean;
  defaultConversationModel: string;
  readerWallpaperKey: string;
}
export type ReaderPreferencePatch = Partial<ReaderPreferenceValues>;
export function readerPreferencePatch(value: unknown): ReaderPreferencePatch;
