import type { FocusGuideBookmark } from "../../ui/pdf";
import { createContext, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { AppIcon } from "../../ui/icon";
import { DEFAULT_READING_GUIDE_APPEARANCE, type ReadingGuideAppearance } from "../../services/personalLibrary";
import { useAuth } from "../AuthContext";
import { BookmarkAnchor, BookmarkHandle } from "../../ui/panel";
import "./FocusGuide.css";

interface FocusSettings {
  enabled: boolean;
  focusTopRatio: number;
  focusHeightRatio: number;
}

type FocusBand = Pick<FocusSettings, "focusTopRatio" | "focusHeightRatio">;
type DragMode = "move" | "top" | "bottom";

const storageKeyPrefix = "detail-reading-focus-settings";
const focusStorageKey = (accountId?: string) => `${storageKeyPrefix}.${accountId ?? "guest"}`;
const defaults: FocusSettings = {
  enabled: false,
  focusTopRatio: .38,
  focusHeightRatio: .24,
};
const minBandHeight = .12;
const maxBandHeight = .7;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function numberOr(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function loadSettings(accountId?: string): FocusSettings {
  try {
    const stored: Partial<FocusSettings> = JSON.parse(window.localStorage.getItem(focusStorageKey(accountId)) ?? "{}");
    const height = clamp(
      numberOr(stored.focusHeightRatio, defaults.focusHeightRatio),
      minBandHeight, maxBandHeight,
    );
    return {
      enabled: stored.enabled === true,
      focusTopRatio: clamp(
        numberOr(stored.focusTopRatio, defaults.focusTopRatio),
        0, 1 - height,
      ),
      focusHeightRatio: height,
    };
  } catch {
    return defaults;
  }
}

function getToolbarHeight() {
  const userAgent = navigator.userAgent;
  const isSafari = /Safari/i.test(userAgent) && !/Chrome|Chromium|CriOS|Edg|OPR|OPiOS|FxiOS/i.test(userAgent);
  return isSafari ? 0 : 56;
}

function moveBand({ focusTopRatio: top, focusHeightRatio: height }: FocusBand, mode: DragMode, delta: number): FocusBand {
  const bottom = top + height;
  if (mode === "move") {
    return { focusTopRatio: clamp(top + delta, 0, 1 - height), focusHeightRatio: height };
  }
  // Resize from the dragged edge. Once the size limit is reached, the
  // opposite edge follows so the same gesture translates the whole strip.
  const edge = mode === "top" ? clamp(top + delta, 0, 1) : clamp(bottom + delta, 0, 1);
  const nextHeight = clamp(mode === "top" ? bottom - edge : edge - top, minBandHeight, maxBandHeight);
  const nextTop = mode === "top" ? edge : edge - nextHeight;
  return { focusTopRatio: clamp(nextTop, 0, 1 - nextHeight), focusHeightRatio: nextHeight };
}

type ViewerHeader = { toolbar: number; total: number };

// eslint-disable-next-line react-refresh/only-export-components
export const FocusViewerContext = createContext<{
  reportHeader: (header: ViewerHeader | null) => void;
  getBandRect: () => DOMRect | undefined;
} | null>(null);

export function FocusGuide({
  children,
  supported = true,
  toolbarHeight: customToolbarHeight,
  hideControlsUntilHover = false,
  appearance = DEFAULT_READING_GUIDE_APPEARANCE,
  onAskBand,
  onSaveBand,
  onOpenPreferences,
  bookmark,
}: {
  children: React.ReactNode;
  supported?: boolean;
  toolbarHeight?: number;
  hideControlsUntilHover?: boolean;
  appearance?: Readonly<ReadingGuideAppearance>;
  onAskBand?: (bandTop: number, bandBottom: number) => Promise<boolean>;
  onSaveBand?: (bandTop: number, bandBottom: number) => Promise<boolean>;
  onOpenPreferences?: () => void;
  bookmark?: FocusGuideBookmark;
}) {
  const { user } = useAuth();
  const accountId = user?.id;
  const [saved, setSaved] = useState(() => loadSettings(accountId));
  useEffect(() => {
    setSaved(loadSettings(accountId));
  }, [accountId]);
  const [isDragging, setIsDragging] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [bookmarkPending, setBookmarkPending] = useState(false);
  const bookmarkMutation = useRef(false);
  const [notice, setNotice] = useState("");
  const overlayRef = useRef<HTMLDivElement>(null);
  const bandRef = useRef<HTMLDivElement>(null);
  const noticeTimerRef = useRef<number | undefined>(undefined);
  const dragRef = useRef<{ pointerId: number; mode: DragMode; y: number; band: FocusBand } | null>(null);
  const active = saved;
  const [viewerHeader, setViewerHeader] = useState<ViewerHeader | null>(null);
  const reportHeader = useCallback((header: ViewerHeader | null) => {
    setViewerHeader(previous => previous?.toolbar === header?.toolbar && previous?.total === header?.total ? previous : header);
  }, []);
  const getBandRect = useCallback(() => bandRef.current?.getBoundingClientRect(), []);
  const viewerContext = useMemo(() => ({ reportHeader, getBandRect }), [reportHeader, getBandRect]);
  const toolbarHeight = customToolbarHeight === undefined ? getToolbarHeight() : viewerHeader?.toolbar ?? customToolbarHeight;
  const headerHeight = customToolbarHeight === undefined ? toolbarHeight : viewerHeader?.total ?? toolbarHeight;

  useEffect(() => () => window.clearTimeout(noticeTimerRef.current), []);

  useEffect(() => {
    if (isDragging) return;
    try {
      window.localStorage.setItem(focusStorageKey(accountId), JSON.stringify(saved));
    } catch {
      // The guide still works for this page when storage is unavailable.
    }
  }, [accountId, saved, isDragging]);

  function toggleGuide() {
    stopDrag();
    setSaved((current) => ({ ...current, enabled: !current.enabled }));
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, mode: DragMode) {
    const height = overlayRef.current?.clientHeight;
    if (event.button !== 0 || !event.isPrimary || !height || dragRef.current) return;
    event.preventDefault();
    dragRef.current = { pointerId: event.pointerId, mode, y: event.clientY, band: saved };
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsDragging(true);
  }

  function stopDrag(event?: PointerEvent<HTMLDivElement>) {
    if (event && dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setIsDragging(false);
  }

  function continueDrag(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (drag?.pointerId !== event.pointerId) return;
    const height = overlayRef.current?.clientHeight;
    if (!height) return;
    const band = moveBand(drag.band, event.altKey ? "move" : drag.mode, (event.clientY - drag.y) / height);
    drag.y = event.clientY;
    drag.band = band;
    setSaved(current => ({ ...current, ...band }));
  }

  function nudgeBand(event: KeyboardEvent<HTMLButtonElement>, mode: DragMode) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const delta = event.key === "ArrowUp" ? -.015 : .015;
    setSaved((current) => ({ ...current, ...moveBand(current, event.shiftKey || event.altKey ? "move" : mode, delta) }));
  }

  function showNotice(text: string) {
    setNotice(text);
    window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(""), 2500);
  }

  async function captureBand(action: "ask" | "save") {
    const handler = action === "ask" ? onAskBand : onSaveBand;
    if (!handler || isCapturing || !bandRef.current) return;
    const rect = bandRef.current.getBoundingClientRect();
    setIsCapturing(true);
    setNotice("");
    window.clearTimeout(noticeTimerRef.current);
    try {
      const captured = await handler(rect.top, rect.bottom);
      if (!captured) showNotice("No text in reading guide");
    } catch {
      if (action === "save") showNotice("Couldn’t save quote");
    } finally {
      setIsCapturing(false);
    }
  }

  async function saveBookmark() {
    if (!bookmark || bookmark.saving || bookmarkMutation.current || (bookmark.saved && !bookmark.onRemove)) return;
    const removing = bookmark.saved;
    bookmarkMutation.current = true;
    setBookmarkPending(true);
    setNotice("");
    window.clearTimeout(noticeTimerRef.current);
    try {
      const ok = await (removing ? bookmark.onRemove!() : bookmark.onSave());
      if (!ok) showNotice(removing ? "Couldn’t remove bookmark" : "Couldn’t save page");
    } catch {
      showNotice(removing ? "Couldn’t remove bookmark" : "Couldn’t save page");
    } finally {
      bookmarkMutation.current = false;
      setBookmarkPending(false);
    }
  }

  const tint = (color: string, opacity: number) => color + Math.round(opacity * 255).toString(16).padStart(2, "0");
  const maskColor = tint(appearance.maskColor, appearance.maskOpacity);
  const stripColor = tint(appearance.stripTint, appearance.stripOpacity);
  const top = active.focusTopRatio * 100;
  const height = active.focusHeightRatio * 100;

  return (
    <>
      {supported && <BookmarkAnchor kind="reading-focus">
        <BookmarkHandle kind="reading-focus" isOpen={saved.enabled} onToggle={toggleGuide} />
      </BookmarkAnchor>}

      <div className="detail-pdf-frame-wrapper">
        <FocusViewerContext.Provider value={viewerContext}>{children}</FocusViewerContext.Provider>
        {supported && active.enabled && (
          <div className={isDragging ? "focus-guide__overlay is-dragging" : "focus-guide__overlay"}
            ref={overlayRef} style={{ insetBlockStart: headerHeight }}
            onPointerMove={continueDrag} onPointerUp={stopDrag} onPointerCancel={stopDrag} onLostPointerCapture={stopDrag}>
            <div className="focus-guide__mask" style={{ insetBlockStart: 0, height: top + "%", backgroundColor: maskColor }} />
            <div ref={bandRef} className="focus-guide__band" data-at-top={top < .001 || undefined} data-at-bottom={top + height > 99.999 || undefined} style={{ top: top + "%", height: height + "%", backgroundColor: stripColor }}>
              {(["top", "bottom"] as const).map(mode => (
                <button type="button" key={mode} className={"focus-guide__handle focus-guide__handle--" + mode}
                  aria-label={`Resize reading guide ${mode} edge (Option-drag or Shift+Arrow to move)`} title="Resize (Option to move)"
                  aria-keyshortcuts="ArrowUp ArrowDown Shift+ArrowUp Shift+ArrowDown Alt+ArrowUp Alt+ArrowDown"
                  onPointerDown={event => startDrag(event, mode)} onKeyDown={event => nudgeBand(event, mode)} />
              ))}
              <div className={`focus-guide__bar${active.focusTopRatio < 0.08 ? " focus-guide__bar--inside" : ""}${hideControlsUntilHover ? " focus-guide__bar--hover" : ""}`}>
                <div className="focus-guide__bar-leading">
                  {onAskBand && (
                    <button
                      type="button"
                      className="focus-guide__capture focus-guide__capture--ask"
                      aria-label="Ask about Reading Guide text"
                      title="Ask"
                      disabled={isCapturing}
                      onClick={() => void captureBand("ask")}
                    >
                      <AppIcon name="conversation" size={16} className="focus-guide__resting-icon" />
                      <AppIcon name="conversation-filled" size={16} className="focus-guide__highlight-icon" />
                    </button>
                  )}
                  {onSaveBand && (
                    <button
                      type="button"
                      className="focus-guide__capture focus-guide__capture--quote"
                      aria-label="Save quote from Reading Guide"
                      title="Quote"
                      disabled={isCapturing}
                      onClick={() => void captureBand("save")}
                    >
                      <AppIcon name="quotation" size={16} />
                    </button>
                  )}
                  {bookmark && (
                    <button
                      type="button"
                      className="focus-guide__bookmark"
                      aria-label={bookmark.saved ? `Remove bookmark on page ${bookmark.page}` : `Save reading progress (page ${bookmark.page})`}
                      title={bookmark.saved ? `Remove bookmark on page ${bookmark.page}` : `Bookmark page ${bookmark.page}`}
                      aria-pressed={bookmark.saved}
                      disabled={bookmark.saving || bookmarkPending || (bookmark.saved && !bookmark.onRemove)}
                      onClick={() => void saveBookmark()}
                    >
                      <AppIcon name={bookmark.saved ? "bookmark-filled" : "bookmark"} size={16} className="focus-guide__resting-icon" />
                      {!bookmark.saved && <AppIcon name="bookmark-filled" size={16} className="focus-guide__highlight-icon" />}
                    </button>
                  )}
                  {notice && (
                    <span className="focus-guide__notice" role="status">{notice}</span>
                  )}
                </div>
                {onOpenPreferences && (
                  <button type="button" className="focus-guide__capture focus-guide__capture--settings"
                    aria-label="Reading Guide preferences" title="Reading Guide preferences" onClick={onOpenPreferences}>
                    <AppIcon name="settings" size={16} />
                  </button>
                )}
              </div>
            </div>
            <div className="focus-guide__mask" style={{ insetBlockEnd: 0, height: Math.max(0, 100 - top - height) + "%", backgroundColor: maskColor }} />
          </div>
        )}
      </div>
    </>
  );
}
