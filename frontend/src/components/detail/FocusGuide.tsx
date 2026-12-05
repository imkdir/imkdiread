import { createContext, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { AppIcon } from "../AppIcon";
import { BookmarkAnchor, BookmarkHandle } from "../../ui/panel";
import "./FocusGuide.css";

interface FocusSettings {
  enabled: boolean;
  maskColor: string;
  maskOpacity: number;
  focusTopRatio: number;
  focusHeightRatio: number;
}

type FocusBand = Pick<FocusSettings, "focusTopRatio" | "focusHeightRatio">;
type DragMode = "move" | "top" | "bottom";

const storageKey = "detail-reading-focus-settings";
const defaults: FocusSettings = {
  enabled: false,
  maskColor: "#000000",
  maskOpacity: .72,
  focusTopRatio: .38,
  focusHeightRatio: .24,
};
const minBandHeight = .12;
const maxBandHeight = .7;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function readColor(text: string) {
  const trimmed = text.trim();
  return /^#?[0-9a-f]{6}$/i.test(trimmed) ? "#" + trimmed.replace(/^#/, "").toLowerCase() : null;
}

function numberOr(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function loadSettings(): FocusSettings {
  try {
    const stored: Partial<FocusSettings> = JSON.parse(window.localStorage.getItem(storageKey) ?? "{}");
    const height = clamp(
      numberOr(stored.focusHeightRatio, defaults.focusHeightRatio),
      minBandHeight, maxBandHeight,
    );
    return {
      enabled: stored.enabled === true,
      maskColor: typeof stored.maskColor === "string" ? readColor(stored.maskColor) ?? defaults.maskColor : defaults.maskColor,
      maskOpacity: clamp(numberOr(stored.maskOpacity, defaults.maskOpacity), 0, 1),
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

function formatOpacity(opacity: number) {
  return String(Math.round(opacity * 100));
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
  if (mode === "top") {
    const nextTop = clamp(top + delta, Math.max(0, bottom - maxBandHeight), bottom - minBandHeight);
    return { focusTopRatio: nextTop, focusHeightRatio: bottom - nextTop };
  }
  return { focusTopRatio: top, focusHeightRatio: clamp(height + delta, minBandHeight, Math.min(maxBandHeight, 1 - top)) };
}

type ViewerHeader = { toolbar: number; total: number };

export const FocusViewerContext = createContext<{
  reportHeader: (header: ViewerHeader | null) => void;
  getBandRect: () => DOMRect | undefined;
} | null>(null);

export interface FocusGuideBookmark {
  page: number;
  saved: boolean;
  saving: boolean;
  onSave: () => Promise<boolean>;
}

export function FocusGuide({
  children,
  toolbarHeight: customToolbarHeight,
  hideControlsUntilHover = false,
  onAskBand,
  onSaveBand,
  bookmark,
}: {
  children: React.ReactNode;
  toolbarHeight?: number;
  hideControlsUntilHover?: boolean;
  onAskBand?: (bandTop: number, bandBottom: number) => Promise<boolean>;
  onSaveBand?: (bandTop: number, bandBottom: number) => Promise<boolean>;
  bookmark?: FocusGuideBookmark;
}) {
  const [saved, setSaved] = useState(loadSettings);
  const [draft, setDraft] = useState(saved);
  const [isEditing, setIsEditing] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [notice, setNotice] = useState("");
  const [hexText, setHexText] = useState(saved.maskColor);
  const [opacityText, setOpacityText] = useState(formatOpacity(saved.maskOpacity));
  const overlayRef = useRef<HTMLDivElement>(null);
  const bandRef = useRef<HTMLDivElement>(null);
  const noticeTimerRef = useRef<number | undefined>(undefined);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const hexInputRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<{ pointerId: number; mode: DragMode; y: number; height: number; band: FocusBand } | null>(null);
  const active = isEditing ? draft : saved;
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
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(saved));
    } catch {
      // The guide still works for this page when storage is unavailable.
    }
  }, [saved]);

  function toggleGuide() {
    stopDrag();
    setIsEditing(false);
    setSaved((current) => ({ ...current, enabled: !current.enabled }));
  }

  function startEditing() {
    setDraft(saved);
    setHexText(saved.maskColor);
    setOpacityText(formatOpacity(saved.maskOpacity));
    setIsEditing(true);
    window.requestAnimationFrame(() => hexInputRef.current?.focus({ preventScroll: true }));
  }

  function finishEditing() {
    stopDrag();
    setIsEditing(false);
    window.requestAnimationFrame(() => settingsButtonRef.current?.focus({ preventScroll: true }));
  }

  function saveChanges() {
    setSaved(draft);
    finishEditing();
  }

  function handleEscape(event: KeyboardEvent) {
    if (event.key !== "Escape" || !isEditing) return;
    event.stopPropagation();
    finishEditing();
  }

  function setMaskColor(text: string) {
    setHexText(text);
    const maskColor = readColor(text);
    if (maskColor) setDraft((current) => ({ ...current, maskColor }));
  }

  function setMaskOpacity(text: string) {
    setOpacityText(text);
    const percent = Number(text);
    if (!text.trim() || !Number.isFinite(percent) || percent < 0 || percent > 100) return;
    setDraft((current) => ({ ...current, maskOpacity: percent / 100 }));
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, mode: DragMode) {
    const height = overlayRef.current?.clientHeight;
    if (event.button !== 0 || !event.isPrimary || !height) return;
    event.preventDefault();
    dragRef.current = { pointerId: event.pointerId, mode, y: event.clientY, height, band: draft };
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
    const band = moveBand(drag.band, drag.mode, (event.clientY - drag.y) / drag.height);
    setDraft((current) => ({ ...current, ...band }));
  }

  function nudgeBand(event: KeyboardEvent<HTMLButtonElement>, mode: DragMode) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const delta = event.key === "ArrowUp" ? -.015 : .015;
    setDraft((current) => ({ ...current, ...moveBand(current, mode, delta) }));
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
      if (!captured) showNotice("No text in focus band");
    } catch {
      if (action === "save") showNotice("Couldn’t save quote");
    } finally {
      setIsCapturing(false);
    }
  }

  async function saveBookmark() {
    if (!bookmark || bookmark.saving) return;
    const ok = await bookmark.onSave();
    showNotice(ok ? `Saved p. ${bookmark.page}` : "Couldn’t save page");
  }

  const maskColor = "color-mix(in srgb, " + active.maskColor + " " + active.maskOpacity * 100 + "%, transparent)";
  const top = active.focusTopRatio * 100;
  const height = active.focusHeightRatio * 100;

  return (
    <>
      <BookmarkAnchor kind="reading-focus">
        <BookmarkHandle kind="reading-focus" isOpen={saved.enabled} onToggle={toggleGuide} />
      </BookmarkAnchor>

      <div className="detail-pdf-frame-wrapper">
        <FocusViewerContext.Provider value={viewerContext}>{children}</FocusViewerContext.Provider>
        <div id="reader-reading-focus-panel" className={`focus-guide__header${customToolbarHeight !== undefined ? " focus-guide__header--pdfjs" : ""}`} role="group" aria-label="Focus Guide" hidden={!isEditing}
          style={customToolbarHeight !== undefined ? { height: toolbarHeight } : { minHeight: Math.max(toolbarHeight, 36) }} onKeyDown={handleEscape}>
          {isEditing && (
            <>
              <div className="focus-guide__controls">
                <div className="focus-guide__color" role="group" aria-label="Mask Color">
                  <span className="focus-guide__label">Mask Color</span>
                  <input type="color" aria-label="Mask color" value={draft.maskColor} onChange={(event) => setMaskColor(event.target.value)} />
                  <input ref={hexInputRef} type="text" aria-label="Mask color hex" spellCheck={false} maxLength={7} value={hexText}
                    onBlur={() => setHexText(draft.maskColor)} onChange={(event) => setMaskColor(event.target.value)} />
                </div>
                <div className="focus-guide__opacity" role="group" aria-label="Mask Opacity">
                  <span className="focus-guide__label">Mask Opacity</span>
                  <input type="range" aria-label="Mask opacity" min={0} max={100} value={Math.round(draft.maskOpacity * 100)}
                    onChange={(event) => setMaskOpacity(event.target.value)} />
                  <label className="focus-guide__opacity-value">
                    <input type="number" aria-label="Mask opacity percentage" min={0} max={100} step={1} value={opacityText}
                      onBlur={() => setOpacityText(formatOpacity(draft.maskOpacity))} onChange={(event) => setMaskOpacity(event.target.value)} />
                    <span aria-hidden="true">%</span>
                  </label>
                </div>
              </div>
              <button type="button" className="focus-guide__save" aria-label="Save Focus Guide" title="Save" onClick={saveChanges}>
                <AppIcon name="check" size={17} />
              </button>
            </>
          )}
        </div>

        {active.enabled && (
          <div className={isDragging ? "focus-guide__overlay is-dragging" : "focus-guide__overlay"}
            ref={overlayRef} style={{ insetBlockStart: headerHeight }}
            onPointerMove={continueDrag} onPointerUp={stopDrag} onPointerCancel={stopDrag} onLostPointerCapture={stopDrag}
            onKeyDown={handleEscape}>
            <div className="focus-guide__mask" style={{ insetBlockStart: 0, height: top + "%", backgroundColor: maskColor }} />
            <div ref={bandRef} className="focus-guide__band" style={{ top: top + "%", height: height + "%" }}>
              {isEditing ? (
                ([
                  ["top", "Resize focus band top"],
                  ["move", "Move focus band"],
                  ["bottom", "Resize focus band bottom"],
                ] as const).map(([mode, label]) => (
                  <button type="button" key={mode} className={"focus-guide__handle focus-guide__handle--" + mode} aria-label={label} title={mode === "move" ? "Move" : "Resize"}
                    onPointerDown={(event) => startDrag(event, mode)}
                    onKeyDown={(event) => nudgeBand(event, mode)}
                  />
                ))
              ) : (
                <div className={`focus-guide__bar${active.focusTopRatio < 0.08 ? " focus-guide__bar--inside" : ""}${hideControlsUntilHover ? " focus-guide__bar--hover" : ""}`}>
                  <div className="focus-guide__bar-leading">
                    {onAskBand && (
                      <button
                        type="button"
                        className="focus-guide__capture"
                        aria-label="Ask about Focus Guide text"
                        title="Ask"
                        disabled={isCapturing}
                        onClick={() => void captureBand("ask")}
                      >
                        <AppIcon name="conversation" size={16} />
                      </button>
                    )}
                    {onSaveBand && (
                      <button
                        type="button"
                        className="focus-guide__capture"
                        aria-label="Save quote from Focus Guide"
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
                        aria-label={bookmark.saved ? `Page ${bookmark.page} bookmarked` : `Save reading progress (page ${bookmark.page})`}
                        title={bookmark.saved ? `Page ${bookmark.page} bookmarked` : `Bookmark page ${bookmark.page}`}
                        aria-pressed={bookmark.saved}
                        disabled={bookmark.saving}
                        onClick={() => void saveBookmark()}
                      >
                        <AppIcon name={bookmark.saved ? "bookmark-filled" : "bookmark"} size={16} />
                      </button>
                    )}
                    {notice && (
                      <span className="focus-guide__notice" role="status">{notice}</span>
                    )}
                  </div>
                  <div className="focus-guide__bar-spacer" aria-hidden="true" />
                  <button
                    ref={settingsButtonRef}
                    type="button"
                    className="focus-guide__settings"
                    aria-label="Customize Focus Guide"
                    title="Customize"
                    onClick={startEditing}
                  >
                    <AppIcon name="settings" size={17} />
                  </button>
                </div>
              )}
            </div>
            <div className="focus-guide__mask" style={{ insetBlockEnd: 0, height: Math.max(0, 100 - top - height) + "%", backgroundColor: maskColor }} />
          </div>
        )}
      </div>
    </>
  );
}
