import type { ReactNode, RefObject } from "react";
import type { PdfViewerEngine, ReaderLayoutMode, PdfHighlightAppearance } from "../../domain/pdf";
import type { SavedQuoteAnchor, SavedHighlightAnchor } from "./savedQuoteUnderlines";
export type { PdfViewerEngine, ReaderLayoutMode } from "../../domain/pdf";

export interface FocusGuideBookmark {
  page: number;
  saved: boolean;
  saving: boolean;
  onSave: () => Promise<boolean>;
  onRemove?: () => Promise<boolean>;
}

export interface CapturedQuote {
  quote: string;
  pageNumber: number | null;
  quoteId?: number;
}

export interface PdfBandCapture {
  captureViewportBand: (bandTop: number, bandBottom: number) => Promise<CapturedQuote | null>;
  goToPage: (pageNumber: number) => void;
  turnPage: (direction: 1 | -1) => void;
  focusReader: () => void;
  visiblePages: () => number[];
  thumbnail: (page: number) => Promise<File | undefined>;
  highlightExcerpt: (page: number, text: string) => void;
  clearExcerpt: () => void;
}

export type SavedQuoteAction = "ask" | "share" | "delete";

export interface PdfSidebarSlot {
  activeKind: string | null;
  closingKind: string | null;
  onMountSlots: (slots: { headerEl: HTMLElement; bodyEl: HTMLElement } | null) => void;
  onCloseAnimationEnd: () => void;
}

export interface PdfViewerProps<TSource = unknown> {
  engine: PdfViewerEngine;
  layout?: ReaderLayoutMode;
  loupeEnabled?: boolean;
  pageOne?: number | null;
  onSetPageOne?: (page: number | null) => Promise<void>;
  viewerUrl: string;
  blob?: Blob;
  savedQuoteAnchors?: readonly SavedQuoteAnchor[];
  savedHighlightAnchors?: readonly SavedHighlightAnchor[];
  highlightColor?: string;
  bookmarkPages?: readonly number[];
  pageBookmark?: FocusGuideBookmark;
  onCaptureQuote?: (captured: CapturedQuote) => boolean | void | Promise<boolean | void>;
  onSavedQuoteAction?: (action: SavedQuoteAction, quoteId: number) => Promise<boolean | void>;
  onSaveQuote?: (captured: CapturedQuote) => Promise<void> | void;
  onHighlight?: (captured: CapturedQuote, appearance: PdfHighlightAppearance) => Promise<void> | void;
  onUpdateHighlight?: (highlightId: number, appearance: PdfHighlightAppearance) => Promise<void> | void;
  onDeleteHighlight?: (highlightId: number) => Promise<boolean | void>;
  onLookupWord?: (text: string) => void;
  onPageChange?: (page: number, pageCount: number) => void;
  rightPanelEdge?: number | null;
  /** Pane drag has released its rail clearance; preserve the spread pose at lift-off. */
  panelRelease?: { id: string; spreadRect: DOMRectReadOnly; page: number };
  sidebarSlot?: PdfSidebarSlot;
  readerPreferencesOpen?: boolean;
  onToggleReaderPreferences?: () => void;
  renderBookLeaves?: (context: { page: number; stageRef: RefObject<HTMLDivElement | null>; containerRef: RefObject<HTMLDivElement | null> }) => ReactNode;
  documentSource?: TSource;
  documentRevision?: string;
  onRegisterBandCapture?: (handle: PdfBandCapture | null) => void;
  onFallbackToBuiltin?: () => void;
}
