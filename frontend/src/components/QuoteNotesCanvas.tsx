import { QuotationArtwork } from "../ui/quotation";
import { CollectionSearch } from "../ui/collection";
import { memo, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { createPortal, flushSync } from "react-dom";
import { SlidePanel, BookmarkAnchor, BookmarkHandle, FloatingDrawer, PanelSurface, PanelHeader, PanelIssue, PanelButton, PanelNavButton } from "../ui/panel";
import { isCurrentAccountScope } from "../application/accountScope";
import { mutationIssue } from "../application/mutationLifecycle";
import { useAuth } from "./AuthContext";
import { useSharedQuery } from "../hooks/useSharedQuery";
import { SearchConsent } from "../ui/collection/SearchConsent";
import { usePalaceSearch } from "../hooks/usePalaceSearch";
import { usePalaceDay, type PalaceDayConversation } from "../hooks/usePalaceDay";
import { usePalaceCalendarActivity } from "../hooks/usePalaceCalendarActivity";
import { CALENDAR_SKELETON_CYCLE_MS, useCalendarConversationSkeleton } from "../hooks/useCalendarConversationSkeleton";
import { ConversationDayRows } from "../ui/conversation/ConversationHistory";
import { fetchQuotePreviewImage, quotePreviewsQuery, saveQuotePreviewTags, type PreviewSize, type QuoteNote, type TagChange } from "../services/quotePreviewsService";
import { AppIcon } from "../ui/icon";
import { QuoteConversation } from "./QuoteConversation";
import { palaceChatLayout, palaceChatStackSlot, type PalaceChatBounds } from "./palaceChatLayout";
import { createPalaceNoteMotion, containMotion, motionBounds, releaseVelocity, sampleMotion, type PalaceNoteMotion } from "./palaceNoteMotion";
import "./QuoteNotesCanvas.css";

const PALACE_SHORTCUTS = [
  { title: "Modes", rows: [[["S"], "Toggle Selection"], [["R"], "Resume Review"], [["C"], "Chat with reviewed or selected notes"], [["⌘", "K"], "Open Search or Tags"], [["Esc"], "Back or return quote to its origin"]] },
  { title: "Review", rows: [] },
  { title: "Selection", rows: [
    [["⌥", " while held"], "Gather and carry notes; release to spread"],
    [["Drag"], "Throw selected notes together"],
    [["⇧", " while marqueeing"], "Add or exclude notes"],
    [["⇧", "-click"], "Toggle an individual note"],
    [["Space"], "Open selected notes in the grid"], [["Esc"], "Return from grid or clear selection"],
  ] },
  { title: "Search", rows: [[["#"], "Find a hashtag"], [["@"], "Find an author"], [['"'], "Find a work title"]] },
] as const;

const PLACEMENT_KEYS = [
  ["Space", "Review queue (end)"], ["I", "Top center"], ["J", "Bottom left"], ["K", "Bottom center"], ["L", "Bottom right"],
] as const;

type PalacePanel = "calendar" | "search";
type SchedulePreview = (load: () => Promise<void>, recovery: boolean, priority: () => number) => void;
type Point = { x: number; y: number };
type Placement = { point: Point; stack: number; layer: number };
type Placements = Record<number, Placement>;
const NO_PLACEMENTS: Placements = {};
type Bounds = { left: number; top: number; right: number; bottom: number };
type Marquee = { start: Point; end: Point; pointerId: number; additive: boolean; hit?: number; base: number[]; papers: { id: number; bounds: Bounds }[] };
type Carry = { ids: number[]; point: Point };
type GroupMotion = {
  members: { id: number; node: HTMLButtonElement; offset: Point }[];
  point: Point; origin: Point; start: Point; samples: (Point & { time: number })[];
  pointerId?: number; hit: number; moved: boolean; topLayer: number;
};
type GridView = { ids: number[]; level: number; direction: 1 | -1 };
type GridSlot = { point: Point; width: number; height: number };
type PalaceChat = {
  open: boolean;
  anchor: QuoteNote | { workId: string; title: string; target: { conversationId: number; messageId?: number } };
  ids: number[];
  queued: { id: number; text: string }[];
};

function usePalaceChat(notes: QuoteNote[] | undefined) {
  const [chat, setChat] = useState<PalaceChat>();
  const adoptedChatQuotes = useCallback((ids: readonly number[]) => {
    const adopted = new Set(ids);
    setChat(current => current && ({ ...current, queued: current.queued.filter(item => !adopted.has(item.id)) }));
  }, []);
  const removedChatQuotes = useCallback((ids: readonly number[]) => {
    const removed = new Set(ids);
    setChat(current => {
      if (!current) return current;
      const nextIds = current.ids.filter(id => !removed.has(id));
      const nextQueued = current.queued.filter(item => !removed.has(item.id));
      if ("target" in current.anchor || !removed.has(current.anchor.id)) {
        return { ...current, ids: nextIds, queued: nextQueued };
      }
      if (!nextIds.length) {
        return { ...current, open: false, ids: [], queued: [] };
      }
      const nextAnchor = notes?.find(note => note.id === nextIds[0]);
      if (!nextAnchor) {
        return { ...current, open: false, ids: [], queued: [] };
      }
      return { ...current, anchor: nextAnchor, ids: nextIds, queued: nextQueued };
    });
  }, [notes]);
  return { chat, setChat, onAdopted: adoptedChatQuotes, onRemoved: removedChatQuotes };
}

function PalaceChatPane({ chat, layout, zIndex, onAdopted, onRemoved }: {
  chat: PalaceChat;
  layout: ReturnType<typeof palaceChatLayout>["drawer"];
  zIndex: number;
  onAdopted: (ids: readonly number[]) => void;
  onRemoved: (ids: readonly number[]) => void;
}) {
  const target = "target" in chat.anchor ? chat.anchor.target : undefined;
  const searchTarget = useMemo(() => target?.messageId === undefined ? undefined : { messageId: target.messageId }, [target]);
  return (
    <FloatingDrawer
      isOpen={chat.open}
      chrome="none"
      keepMounted
      className="palace-chat-pane"
      style={{ zIndex }}
      aria-label="Quotation conversation"
      defaultPlacement="center"
      defaultSize={layout.defaultSize}
      defaultTop={layout.defaultTop}
      minSize={{ width: 320, height: 260 }}
      viewportInsets={layout.insets}
    >
      {({ startDrag }) => (
        <QuoteConversation
          isOpen={chat.open}
          focusComposerOnOpen={!target}
          selectedQuoteId={target?.conversationId}
          searchTarget={searchTarget}
          forceScrollToBottomOnOpen={Boolean(target && !searchTarget)}
          onHeaderPointerDown={startDrag}
          workId={chat.anchor.workId}
          bookTitle={chat.anchor.title}
          queuedQuotes={chat.queued}
          onQueuedQuotesAdopted={onAdopted}
          onQueuedQuotesRemoved={onRemoved}
        />
      )}
    </FloatingDrawer>
  );
}

const tagKey = (name: string) => name.toLowerCase();
const cleanTag = (value: string) => value.trim().replace(/^#/, "").replace(/\s+/g, " ").trim();
const intersects = (a: Bounds, b: Bounds) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const contains = (a: Bounds, b: Bounds) => a.left <= b.left && a.right >= b.right && a.top <= b.top && a.bottom >= b.bottom;
const footprint = (p: Point, w: number, h: number): Bounds => ({ left: p.x-w/2, right: p.x+w/2, top: p.y-h/2, bottom: p.y+h/2 });
const union = (a: Bounds, b: Bounds): Bounds => ({ left: Math.min(a.left,b.left), top: Math.min(a.top,b.top), right: Math.max(a.right,b.right), bottom: Math.max(a.bottom,b.bottom) });
const rectangle = (a: Point,b: Point): Bounds => ({ left: Math.min(a.x,b.x), top: Math.min(a.y,b.y), right: Math.max(a.x,b.x), bottom: Math.max(a.y,b.y) });
function marqueeSelection(gesture: Marquee, end: Point) {
  const bounds = rectangle(gesture.start, end);
  const ids = new Set(gesture.additive ? gesture.base : []);
  for (const paper of gesture.papers) if (intersects(bounds, paper.bounds)) {
    if (ids.has(paper.id)) ids.delete(paper.id); else ids.add(paper.id);
  }
  return [...ids];
}
const FALLBACK_HEIGHT = 238;
const TEXT_PAPER_WIDTH = 260;
const GUTTER = 28;
const REVIEW_STACK = 0;
const REVIEW_TOP = 84;
const FOCUS_STEPS = [0, .55, 1] as const;
type Focus = { id: number; level: number; direction: 1 | -1 };
type SourceReturn = { level: number; stackLeft: number; stackRight: number; startY: number };

function textReviewScale(viewportWidth: number, level: number) {
  const start = Math.min(480, viewportWidth * .80);
  const end = Math.min(820, viewportWidth * .90);
  return Math.max(.01, (start + (end - start) * FOCUS_STEPS[level]) / TEXT_PAPER_WIDTH);
}

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(low, value), Math.max(low, high));

type Artwork = PreviewSize & { url: string };

// PNG dimensions are available before decoding the image, so the artwork and
// its drag bounds can enter the layout together, without a square intermediary.
async function pngSize(blob: Blob) {
  const header = new DataView(await blob.slice(0, 24).arrayBuffer());
  if (header.byteLength !== 24 || header.getUint32(0) !== 0x89504e47 ||
      header.getUint32(4) !== 0x0d0a1a0a || header.getUint32(12) !== 0x49484452) return undefined;
  const width = header.getUint32(16), height = header.getUint32(20);
  return width > 0 && height > 0 ? { width, height } : undefined;
}

// Bend only the departing sheet. Slices sample its actual image and converge
// back to its flat geometry; the papers at the destination never move.
function InwardCurl({ artwork, width, height }: { artwork: Artwork; width: number; height: number }) {
  const count = 24, size = width / count;
  // A broad flat middle with two shallow, mirrored edge bends. Both edges
  // turn toward the viewer, but their Y rotations have opposite signs.
  // Integrate the strip tangents so adjoining artwork stays contiguous.
  let x = 0, z = 0;
  const slices: { x: number; z: number; angle: number }[] = [];
  for (let i = 0; i < count; i++) {
    const t = (i + .5) / count;
    const edge = Math.max(0, (Math.abs(t - .5) - .22) / .28);
    const angle = Math.sign(t - .5) * .72 * edge ** 1.4;
    slices.push({ x, z, angle });
    x += size * Math.cos(angle); z += size * Math.sin(angle);
  }
  const centerOffset = (width - x) / 2;
  const middleDepth = slices[Math.floor(count / 2)].z;
  return <span className="quote-note__inward-curl" aria-hidden="true">{slices.map((slice, i) => {
    const style = { width: size + .35, height, "--slice-artwork": `url(${JSON.stringify(artwork.url)})`,
      "--slice-size": `${width}px ${height}px`, "--slice-position": `${-i * size}px 0`,
      "--slice-flat": `translate3d(${i * size}px,0,0)`,
      "--slice-bent": `translate3d(${slice.x + centerOffset}px,0,${slice.z - middleDepth}px) rotateY(${-slice.angle}rad)` } as CSSProperties;
    return <span key={i} style={style} />;
  })}</span>;
}

type ReviewCard = Pick<QuoteNote, "id" | "text" | "title" | "previewSize" | "needsRecovery"> & { textOnly?: true };

const Note = memo(function Note({ note, dimensions, onDimensions, initial, maxEdge, canvasWidth, canvasHeight, viewportHeight,
  focusLevel, focusDirection, focusY, dismissed, under, sourceReturn, visible, gridMode, gridSlot, chatSlot, chatArea, selected, selectionMode, initialRank, zIndex, dragLayer, carried, carryPoint, motion, onGrab, onActivate, onPlace, schedulePreview }: {
  note: ReviewCard; dimensions?: PreviewSize; onDimensions: (id: number, size: PreviewSize) => void; initial?: Point; maxEdge: number; canvasWidth: number; canvasHeight: number;
  viewportHeight: number; focusLevel?: number; focusDirection?: 1 | -1; focusY?: number; dismissed: boolean; under: boolean; sourceReturn?: SourceReturn; visible: boolean; gridMode: boolean; gridSlot?: GridSlot; chatSlot?: GridSlot; chatArea?: PalaceChatBounds; selected: boolean; selectionMode: boolean; initialRank: number; zIndex: number; dragLayer: number; carried?: number; carryPoint?: Point;
  motion: PalaceNoteMotion; onGrab: (ids: readonly number[]) => void; onActivate: (id: number) => void; onPlace: (id: number, point: Point, clientPoint?: Point, inertial?: boolean) => boolean;
  schedulePreview: SchedulePreview;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [dragPosition, setDragPosition] = useState<Point>();
  const [chatRest, setChatRest] = useState<Point>();
  const [flightRevision, setFlightRevision] = useState(0);
  // Explicit review sorting changes the underlying placement. Do not keep a
  // transient chat-flight endpoint ahead of that newly authored placement.
  const [prevInitial, setPrevInitial] = useState(initial);
  if (prevInitial !== initial) {
    setPrevInitial(initial);
    setChatRest(undefined);
  }
  const latestPlace = useRef(onPlace);
  useLayoutEffect(() => { latestPlace.current = onPlace; }, [onPlace]);
  function clearFlightPaint() {
    const node = ref.current;
    node?.style.removeProperty("--palace-flight-transform");
    node?.style.removeProperty("--palace-flight-layer");
    node?.removeAttribute("data-inertia");
  }
  // Clear the imperative projection only after React adopts the resting point.
  useLayoutEffect(clearFlightPaint, [flightRevision]);
  useLayoutEffect(() => () => { motion.take(note.id); }, [motion, note.id]);
  const [artwork, setArtwork] = useState<Artwork>();
  const knownDimensions = useRef(dimensions);
  useLayoutEffect(() => { knownDimensions.current = dimensions; }, [dimensions]);
  const [inViewport, setInViewport] = useState(false);
  const [visitedViewport, setVisitedViewport] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number; origin: Point; moved?: Point; samples: (Point & { time: number })[] } | undefined>(undefined);
  const suppressClick = useRef(false);
  const chatProjected = Boolean(chatArea || chatSlot);
  const hasChatSlot = Boolean(chatSlot);
  const [prevChatProjection, setPrevChatProjection] = useState({ chatProjected, hasChatSlot, motion, id: note.id });
  if (prevChatProjection.chatProjected !== chatProjected || prevChatProjection.hasChatSlot !== hasChatSlot ||
      prevChatProjection.motion !== motion || prevChatProjection.id !== note.id) {
    setPrevChatProjection({ chatProjected, hasChatSlot, motion, id: note.id });
    setChatRest(undefined);
    setDragPosition(undefined);
  }
  const externalOwner = !(visible && !gridMode && !selectionMode && focusLevel === undefined && carried === undefined);
  const [prevExternalOwner, setPrevExternalOwner] = useState({ externalOwner, motion, id: note.id });
  if (prevExternalOwner.externalOwner !== externalOwner || prevExternalOwner.motion !== motion || prevExternalOwner.id !== note.id) {
    setPrevExternalOwner({ externalOwner, motion, id: note.id });
    if (externalOwner) setDragPosition(undefined);
  }
  // Closing the pane must not let a captured pointer settle a paper into the
  // ordinary review queue after its transient chat projection has retired.
  useLayoutEffect(() => {
    motion.take(note.id);
    clearFlightPaint();
    const active = drag.current;
    if (!active) return;
    drag.current = undefined;
    const node = ref.current;
    if (node?.hasPointerCapture(active.id)) node.releasePointerCapture(active.id);
  }, [chatProjected, hasChatSlot, motion, note.id]);
  // A hidden, focused, grid or carried note has a different projection owner.
  useLayoutEffect(() => {
    if (!externalOwner) return;
    motion.take(note.id);
    clearFlightPaint();
    const active = drag.current;
    if (!active) return;
    drag.current = undefined;
    const node = ref.current;
    if (node?.hasPointerCapture(active.id)) node.releasePointerCapture(active.id);
  }, [externalOwner, motion, note.id]);
  const focused = focusLevel !== undefined;
  const readingText = focused && !artwork;
  const [textPaperHeight, setTextPaperHeight] = useState<number>();
  useLayoutEffect(() => {
    if (artwork) return;
    const paper = ref.current?.querySelector<HTMLElement>(":scope > .quote-note__fallback");
    if (!paper) return;
    // Measure the full, unscaled paper, never the viewport that clips it
    // during review. The same footprint drives placement and zoom.
    const measure = () => {
      const measured = paper.offsetHeight;
      if (measured > 0) setTextPaperHeight(previous => previous === measured ? previous : measured);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(paper);
    return () => observer.disconnect();
  }, [artwork, note.id, note.text, note.title]);
  useLayoutEffect(() => {
    if (readingText && ref.current) ref.current.scrollTop = 0;
  }, [readingText, note.id]);
  const dragging = dragPosition !== undefined;
  // Both images and text have one intrinsic sheet size. Projections do
  // not change a text sheet's line breaks, padding or aspect ratio.
  const scale = dimensions ? Math.min(1, maxEdge / Math.max(dimensions.width, dimensions.height)) : 1;
  const width = artwork ? dimensions ? dimensions.width * scale : maxEdge : TEXT_PAPER_WIDTH;
  const imageHeight = dimensions ? dimensions.height * scale : Math.min(FALLBACK_HEIGHT, maxEdge);
  const height = artwork ? imageHeight : textPaperHeight ?? 90;
  const ambientScale = Math.min(.86, Math.max(1, canvasWidth - GUTTER) / width,
    Math.max(1, canvasHeight - GUTTER) / height,
    canvasWidth * .52 / width, viewportHeight * .48 / height);
  const bound = (point: Point): Point => containMotion(point, motionBounds(canvasWidth, canvasHeight, width * ambientScale / 2, height * ambientScale / 2));
  const offset = Math.min(12, initialRank * 1.5);
  const position = bound((chatArea ? undefined : dragPosition) ?? initial ?? { x: GUTTER + width * ambientScale / 2 + offset, y: REVIEW_TOP + height * ambientScale / 2 + offset });
  const fit = Math.max(.01, Math.min(canvasWidth * .86 / width, viewportHeight * .83 / height));
  const firstFocusScale = Math.min(fit, Math.max(ambientScale * 1.12, fit * .62));
  const focusScale = readingText ? textReviewScale(canvasWidth, focusLevel ?? 0)
    : firstFocusScale + (fit - firstFocusScale) * FOCUS_STEPS[focusLevel ?? 0];
  const carryOffset = Math.min(12, (carried ?? 0) * 1.5);
  const areaWidth = chatArea ? chatArea.right - chatArea.left : canvasWidth;
  const areaHeight = chatArea ? chatArea.bottom - chatArea.top : canvasHeight;
  const chatScale = Math.min(ambientScale, areaWidth * .78 / width, areaHeight * .78 / height);
  const chatCenter = chatArea ? {
    x: clamp(chatArea.left + position.x / canvasWidth * areaWidth, chatArea.left + width * chatScale / 2, chatArea.right - width * chatScale / 2),
    y: clamp(chatArea.top + position.y / canvasHeight * areaHeight, chatArea.top + height * chatScale / 2, chatArea.bottom - height * chatScale / 2),
  } : position;
  const slot = chatSlot ?? gridSlot;
  const chatMotionBounds = motionBounds(canvasWidth, canvasHeight, width * chatScale / 2, height * chatScale / 2);
  const chatBound = (point: Point) => containMotion(point, chatMotionBounds);
  const center = slot?.point ?? (focused ? { x: canvasWidth / 2, y: focusY ?? viewportHeight / 2 } : chatArea ? dragPosition ? chatBound(dragPosition) : chatBound(chatRest ?? chatCenter) : carryPoint ? bound({ x: carryPoint.x + carryOffset, y: carryPoint.y + carryOffset }) : position);
  const projection = slot ? Math.min(slot.width / width, slot.height / height) : focused ? focusScale : chatArea ? chatScale : ambientScale * (carried !== undefined ? 1.035 : 1);
  const flightGeometry = useRef({ bounds: motionBounds(canvasWidth, canvasHeight, width * projection / 2, height * projection / 2), scale: projection, layer: dragLayer });
  useLayoutEffect(() => {
    flightGeometry.current = { bounds: motionBounds(canvasWidth, canvasHeight, width * projection / 2, height * projection / 2), scale: projection, layer: dragLayer };
  }, [canvasWidth, canvasHeight, width, height, projection, dragLayer]);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => {
      const intersectsViewport = entry.isIntersecting;
      setInViewport(intersectsViewport);
      if (intersectsViewport) setVisitedViewport(true);
    }, { rootMargin: gridMode ? "0px" : "160px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [gridMode]);
  // The spatial canvas retains visited previews as before. Grid exploration
  // owns only visible artwork; its dimensions survive image eviction.
  const shouldLoad = !note.textOnly && (gridMode ? visible && inViewport : visitedViewport);
  const [prevArtworkKey, setPrevArtworkKey] = useState({ id: note.id, needsRecovery: note.needsRecovery, onDimensions, schedulePreview, shouldLoad });
  if (prevArtworkKey.id !== note.id || prevArtworkKey.needsRecovery !== note.needsRecovery ||
      prevArtworkKey.onDimensions !== onDimensions || prevArtworkKey.schedulePreview !== schedulePreview ||
      prevArtworkKey.shouldLoad !== shouldLoad) {
    setPrevArtworkKey({ id: note.id, needsRecovery: note.needsRecovery, onDimensions, schedulePreview, shouldLoad });
    setArtwork(undefined);
  }
  useEffect(() => {
    const node = ref.current;
    if (!shouldLoad || !node) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    const load = async () => {
      if (controller.signal.aborted) return;
      await fetchQuotePreviewImage(note.id, controller.signal, note.needsRecovery ? 35000 : 10000).then(async blob => {
        if (!blob || controller.signal.aborted) return;
        const size = await pngSize(blob);
        if (!size || controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        if (knownDimensions.current?.width !== size.width || knownDimensions.current?.height !== size.height) onDimensions(note.id, size);
        setArtwork({ url: objectUrl, ...size });
      }).catch(() => { /* the source quote remains visible if the artwork cannot be loaded */ });
    };
    schedulePreview(load, note.needsRecovery, () => controller.signal.aborted ? -1 : node.hasAttribute("data-focused") ? 2 : 1);
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [note.id, note.needsRecovery, onDimensions, schedulePreview, shouldLoad]);

  function start(event: PointerEvent<HTMLButtonElement>) {
    if (gridSlot || chatSlot || selectionMode || !event.isPrimary || event.button !== 0 || drag.current) return;
    suppressClick.current = false;
    if (focused) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const caught = motion.take(note.id);
    // Use the paper's actual displayed center if a previous CSS projection
    // is still settling; a grab must not jump to its animation endpoint.
    const frame = event.currentTarget.getBoundingClientRect();
    const parent = event.currentTarget.offsetParent?.getBoundingClientRect();
    const displayed = parent && { x: (frame.left + frame.right) / 2 - parent.left, y: (frame.top + frame.bottom) / 2 - parent.top };
    const origin = caught ?? displayed ?? (chatArea ? chatBound(chatRest ?? chatCenter) : position);
    const samples: (Point & { time: number })[] = [];
    sampleMotion(samples, { x: event.clientX, y: event.clientY }, event.timeStamp);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, origin, moved: caught, samples };
    if (caught) {
      suppressClick.current = true;
      setDragPosition(caught);
      setFlightRevision(value => value + 1);
    }
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    sampleMotion(active.samples, { x: event.clientX, y: event.clientY }, event.timeStamp);
    const dx = event.clientX - active.x, dy = event.clientY - active.y;
    if (!active.moved && Math.hypot(dx, dy) < 6) return;
    if (!active.moved) onGrab([note.id]);
    active.moved = (chatArea ? chatBound : bound)({ x: active.origin.x + dx, y: active.origin.y + dy });
    suppressClick.current = true;
    setDragPosition(active.moved);
  }
  function finish(event: PointerEvent<HTMLButtonElement>, cancelled = false) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    drag.current = undefined;
    if (!active.moved) { setDragPosition(undefined); return; }
    const point = cancelled ? active.moved : (chatArea ? chatBound : bound)({ x: active.origin.x + event.clientX - active.x, y: active.origin.y + event.clientY - active.y });
    // A deliberate drop is admitted before inertia, never by a bouncing card
    // that merely crosses the stack. Ordinary chat movement is transient.
    if (chatArea && !cancelled && latestPlace.current(note.id, point, { x: event.clientX, y: event.clientY })) {
      setDragPosition(undefined); return;
    }
    const last = active.samples.at(-1);
    if (!cancelled && last && (last.x !== event.clientX || last.y !== event.clientY)) {
      sampleMotion(active.samples, { x: event.clientX, y: event.clientY }, event.timeStamp);
    }
    const velocity = cancelled ? { x: 0, y: 0 } : releaseVelocity(active.samples, event.timeStamp);
    const settleFlight = (landing: Point, natural: boolean) => {
      const commit = () => {
        if (chatArea) setChatRest(containMotion(landing, flightGeometry.current.bounds));
        else latestPlace.current(note.id, landing, undefined, natural);
        setDragPosition(undefined);
        setFlightRevision(value => value + 1);
      };
      // A natural landing publishes once, before the next flight in this
      // frame reads the updated pile geometry. No per-frame React updates.
      if (natural) flushSync(commit); else commit();
    };
    const launched = motion.launch(note.id, {
      point, velocity,
      bounds: () => flightGeometry.current.bounds,
      paint: next => {
        const node = ref.current;
        if (!node) return;
        node.style.setProperty("--palace-flight-transform", transformAt(next, flightGeometry.current.scale));
        node.style.setProperty("--palace-flight-layer", String(flightGeometry.current.layer));
        node.setAttribute("data-inertia", "");
      },
      settle: settleFlight,
    });
    if (launched) setDragPosition(undefined);
    else settleFlight(point, false);
  }
  const transformAt = (point: Point, scale: number) => `translate3d(${point.x}px, ${point.y}px, 0) translate(-50%, -50%) scale(${scale})`;
  const carryTransform = carryPoint ? `translate3d(${carryAxis("x", width * projection, canvasWidth, carryPoint.x)}, ${carryAxis("y", height * projection, canvasHeight, carryPoint.y)}, 0) translate(-50%, -50%) scale(${projection})` : undefined;
  function carryAxis(axis: "x" | "y", extent: number, available: number, fallback: number) {
    const half = extent / 2;
    return `clamp(${half}px, calc(var(--carry-${axis}, ${fallback}px) + ${carryOffset}px), ${Math.max(half, available - half)}px)`;
  }
  const returnScale = sourceReturn === undefined ? ambientScale
    : artwork ? firstFocusScale + (fit - firstFocusScale) * FOCUS_STEPS[sourceReturn.level]
    : textReviewScale(canvasWidth, sourceReturn.level);
  // Clear the entire destination footprint, not just a fraction of this
  // sheet's width. On narrow canvases shrink the approach as needed; never
  // clamp it back over the pile. The slide restores the resting scale.
  const stageLeft = Math.max(sourceReturn?.stackRight ?? 0, position.x + width * ambientScale / 2) + 18;
  const stageRight = Math.min(sourceReturn?.stackLeft ?? canvasWidth, position.x - width * ambientScale / 2) - 18;
  const rightRoom = canvasWidth - stageLeft - GUTTER / 2;
  const leftRoom = stageRight - GUTTER / 2;
  const approachFromRight = rightRoom >= leftRoom;
  const stageScale = Math.max(.01, Math.min(ambientScale, Math.max(rightRoom, leftRoom) / width));
  const stageX = approachFromRight ? stageLeft + width * stageScale / 2 : stageRight - width * stageScale / 2;
  const style = {
    width,
    height: artwork ? height : "auto",
    // The overflow box is capped in paper coordinates; the inner paper
    // keeps its full height and is uniformly scaled by the transform.
    maxHeight: readingText ? viewportHeight * .83 / focusScale
      : !artwork && textPaperHeight !== undefined ? textPaperHeight + 1 : undefined,
    zIndex: chatProjected && !focused
      ? `min(calc(var(--palace-pane-layer) - 1), var(--palace-group-layer, var(--palace-flight-layer, ${dragging ? dragLayer : zIndex})))`
      : `var(--palace-group-layer, var(--palace-flight-layer, ${dragging ? dragLayer : zIndex}))`,
    "--dog-ear-size": `${Math.min(24, width * .22, height * .28)}px`,
    transform: `var(--palace-group-transform, var(--palace-flight-transform, ${carryTransform ?? transformAt(center, projection)}))`,
    ...(sourceReturn === undefined ? {} : {
      "--return-front-layer": dragLayer - 2,
      "--return-end-layer": zIndex,
      "--return-start": transformAt({ x: canvasWidth / 2, y: sourceReturn.startY }, returnScale),
      "--return-end": transformAt(center, projection),
      "--return-approach": transformAt({ x: stageX, y: position.y }, stageScale),
    }),
  } as CSSProperties;
  return <button type="button" ref={ref} className="quote-note" tabIndex={visible && carried === undefined && !gridSlot && !chatSlot ? undefined : -1} aria-hidden={!visible || undefined} data-hidden={!visible || undefined} data-grid={Boolean(gridSlot) || undefined} data-chat-stacked={Boolean(chatSlot) || undefined} data-source-return={sourceReturn !== undefined || undefined} data-dragging={dragging || undefined}
    data-focused={focused || undefined} data-zoom-out={focused && focusLevel !== 0 && (focusDirection === -1 || focusLevel === FOCUS_STEPS.length - 1) || undefined} data-dismissed={dismissed || undefined}
    data-under={under && !focused && !dragging || undefined} data-selected={visible && selected && !gridSlot && carried === undefined || undefined}
    data-carried={carried !== undefined || undefined} data-note-id={note.id} data-text-only={note.textOnly} data-rest-x={position.x} data-rest-y={position.y} data-rest-width={width * ambientScale} data-rest-height={height * ambientScale} style={style}
    aria-label={`${chatSlot ? "Conversation note: " : ""}${note.title}: ${note.text}`} aria-pressed={gridSlot || chatSlot ? undefined : selectionMode ? selected : focused}
    onPointerDown={start} onPointerMove={move} onPointerUp={event => finish(event)} onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => finish(event, true)}
    onClick={event => {
      if (event.detail !== 0 && suppressClick.current) { suppressClick.current = false; return; }
      if (!gridSlot && !chatSlot && (!selectionMode || event.detail === 0)) onActivate(note.id);
    }}
    onKeyDown={event => {
      if (focused || selectionMode || gridSlot || chatArea || chatSlot) return;
      const distance = event.shiftKey ? 36 : 12;
      const delta = event.key === "ArrowLeft" ? [-distance, 0] : event.key === "ArrowRight" ? [distance, 0]
        : event.key === "ArrowUp" ? [0, -distance] : event.key === "ArrowDown" ? [0, distance] : undefined;
      if (!delta) return;
      event.preventDefault(); event.stopPropagation();
      const caught = motion.take(note.id);
      if (caught) setFlightRevision(value => value + 1);
      const origin = caught ?? position;
      onPlace(note.id, bound({ x: origin.x + delta[0], y: origin.y + delta[1] }));
    }}>
    {under && !focused && !dragging && artwork && <InwardCurl artwork={artwork} width={width} height={height} />}
    <QuotationArtwork url={artwork?.url} text={note.text} title={note.title} onError={() => setArtwork(undefined)} />
  </button>;
});

function dateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function quoteDate(value: string | null) {
  if (!value) return "";
  // SQLite CURRENT_TIMESTAMP is UTC. Keep the calendar in the reader's local day.
  const date = new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value) ? value.replace(" ", "T") + "Z" : value);
  return Number.isNaN(date.getTime()) ? "" : dateKey(date);
}
const EMPTY_DAY_CONVERSATIONS: readonly PalaceDayConversation[] = [];
function QuoteCalendar({ notes, selected, onSelect, conversations, loading, error, onRetry, activeId, onConversation, open }: {
  notes: readonly QuoteNote[]; selected: string; onSelect: (day: string) => void;
  conversations: readonly PalaceDayConversation[]; loading: boolean; error?: string; onRetry: () => void;
  activeId?: number; onConversation: (conversation: PalaceDayConversation) => void; open: boolean;
}) {
  const { scope } = useAuth();
  const [month, setMonth] = useState(() => { const d = selected ? new Date(selected + "T12:00:00") : new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const year = month.getFullYear(), m = month.getMonth();
  const activity = usePalaceCalendarActivity(scope, open, month.toISOString(), new Date(year, m + 1, 1).toISOString());
  const quoteDays = useMemo(() => new Set((activity?.quoteDates ?? notes.map(note => note.createdAt)).map(quoteDate)), [activity, notes]);
  const conversationDays = useMemo(() => new Set(activity?.conversationDates.map(quoteDate)), [activity]);
  const skeleton = useCalendarConversationSkeleton(open ? selected : "", loading);
  const start = new Date(year, m, 1).getDay();
  const total = new Date(year, m + 1, 0).getDate();
  const formatter = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
  return <div className="palace-calendar">
    <div className="palace-calendar__header">
      <PanelNavButton direction="back" aria-label="Previous month" onClick={() => setMonth(new Date(year, m - 1, 1))} />
      <strong>{formatter.format(month)}</strong>
      <PanelButton variant="icon" icon="chevron-forward" aria-label="Next month" onClick={() => setMonth(new Date(year, m + 1, 1))} />
    </div>
    <div className="palace-calendar__grid">
      {Array.from({ length: 7 }, (_, i) => <span className="palace-calendar__weekday" key={`day-${i}`}>{new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(new Date(2024, 0, 7 + i))}</span>)}
      {Array.from({ length: start }, (_, i) => <span key={`blank-${i}`} />)}
      {Array.from({ length: total }, (_, i) => {
        const day = dateKey(new Date(year, m, i + 1));
        const hasQuotes = quoteDays.has(day), hasConversations = conversationDays.has(day);
        const description = hasQuotes ? hasConversations ? "quotes and conversations" : "quotes"
          : hasConversations ? "conversations" : "";
        return <button type="button" key={day} aria-label={description ? `${day}, ${description}` : day}
          aria-pressed={selected === day} data-has-activity={Boolean(description) || undefined}
          onClick={() => onSelect(selected === day ? "" : day)}>{i + 1}</button>;
      })}
    </div>
    {selected && <section className="palace-calendar__conversations" aria-label="Conversations on the selected day" aria-busy={skeleton.visible || loading}>
      {skeleton.visible ? <div className="conv-history__rows" role="status" aria-label="Loading conversations">
        <div className="conv-history__row" aria-hidden="true">
          <div className="conv-history__open">
            <span className="palace-calendar__skeleton" onAnimationIteration={skeleton.onLap}
              style={{ "--palace-skeleton-cycle": `${CALENDAR_SKELETON_CYCLE_MS}ms` } as CSSProperties} />
          </div>
        </div>
      </div> : loading ? null
        : error ? <p role="alert">{error} <PanelButton variant="text" onClick={onRetry}>Retry</PanelButton></p>
        : conversations.length ? <ConversationDayRows rows={conversations} activeId={activeId} onOpen={id => {
          const conversation = conversations.find(row => row.id === id);
          if (conversation) onConversation(conversation);
        }} />
        : <p>No conversations that day.</p>}
    </section>}
  </div>;
}

export function QuoteNotesCanvas({ onClose }: { onClose: () => void }) {
  const { scope } = useAuth();
  const previewOwner = quotePreviewsQuery(scope);
  const previewSnapshot = useSharedQuery(previewOwner, true);
  const notes = previewSnapshot.data?.notes;
  const recentTags = previewSnapshot.data?.tags;
  const error = Boolean(previewSnapshot.error && !notes);
  // Retain dimensions, not image data, when grid artwork leaves the viewport.
  const [learnedSizes, setLearnedSizes] = useState<Record<number, PreviewSize>>({});
  const onDimensions = useCallback((id: number, size: PreviewSize) => {
    setLearnedSizes(previous => previous[id]?.width === size.width && previous[id]?.height === size.height
      ? previous : { ...previous, [id]: size });
  }, []);
  const previewSizes = useMemo(() => {
    const sizes = new Map<number, PreviewSize>();
    for (const note of notes ?? []) {
      const size = learnedSizes[note.id] ?? note.previewSize;
      if (size && size.width > 0 && size.height > 0) sizes.set(note.id, size);
    }
    return sizes;
  }, [notes, learnedSizes]);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const canvas = useRef<HTMLDivElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const motion = useMemo(createPalaceNoteMotion, []);
  useLayoutEffect(() => () => motion.dispose(), [motion]);
  const [focus, setFocus] = useState<Focus>();
  // Keep a suspended quotation draft and its queue out of a retrieved thread.
  const draft = usePalaceChat(notes);
  const retrieved = usePalaceChat(notes);
  const { chat, setChat } = retrieved.chat?.open ? retrieved : draft;
  const chatOpen = Boolean(chat?.open);
  const hasChat = Boolean(draft.chat || retrieved.chat);
  const chatScroll = useRef(0);
  const chatReturnFocus = useRef<Focus | undefined>(undefined);
  const chatLayout = useMemo(() => palaceChatLayout(width, height), [width, height]);
  const chatRanks = useMemo(() => new Map(chat?.ids.map((id, index) => [id, index]) ?? []), [chat?.ids]);
  useLayoutEffect(() => {
    if (!chatOpen) return;
    if (canvas.current) canvas.current.scrollTop = 0;
    setScrollTop(0);
  }, [chatOpen]);
  const [palaceReviewStack, setPalaceReviewStack] = useState(REVIEW_STACK);
  // undefined = idle; null = explicit Review request; a number excludes the outgoing note.
  const [advanceAfter, setAdvanceAfter] = useState<number | null>();
  const [scrollTop, setScrollTop] = useState(0);
  const [panel, setPanel] = useState<PalacePanel>();
  const [query, setQuery] = useState("");
  const [exactMatch, setExactMatch] = useState<string>();
  const [date, setDate] = useState("");
  const day = usePalaceDay(scope, date);
  const [selectionMode, setSelectionMode] = useState(false);
  const tagEditing = selectionMode && !chatOpen;
  const searchOpen = panel === "search" && !tagEditing;
  const search = usePalaceSearch(scope, searchOpen, date);
  const [selected, setSelected] = useState<number[]>([]);
  const [marquee, setMarquee] = useState<Marquee>();
  const gesture = useRef<Marquee | undefined>(undefined);
  const groupMotion = useRef<GroupMotion | undefined>(undefined);
  const [tag, setTag] = useState("");
  const [changes, setChanges] = useState<TagChange[]>([]);
  const [carry, setCarry] = useState<Carry>();
  const carryRef = useRef<Carry | undefined>(undefined);
  const pointer = useRef<Point | undefined>(undefined);
  function updateCarry(value?: Carry) {
    carryRef.current = value ? { ...value } : undefined;
    setCarry(value);
    if (!value) {
      board.current?.style.removeProperty("--carry-x");
      board.current?.style.removeProperty("--carry-y");
      board.current?.style.removeProperty("--carry-duration");
    }
  }
  const [grid, setGrid] = useState<GridView>();
  const gridExitTimer = useRef<number | undefined>(undefined);
  const gridZoomAnchor = useRef<{ id: number; offset: number } | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(gridExitTimer.current), []);
  const selectionKey = [...selected].sort((a,b) => a-b).join(",");
  const [tagError, setTagError] = useState("");
  useEffect(() => { setChanges([]); setTagError(""); }, [selectionKey]);
  const [savingTag, setSavingTag] = useState(false);
  const savingTagRef = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const helpDialog = useRef<HTMLDialogElement>(null);
  function closeHelp() { helpDialog.current?.close(); }
  const closePanel = (kind: PalacePanel) => setPanel(current => current === kind ? undefined : current);
  const togglePanel = (kind: PalacePanel) => setPanel(current => current === kind ? undefined : kind);
  const searchPrefix = query.trim().charAt(0);
  const searchKind = searchPrefix === "#" ? "tag" : searchPrefix === "@" ? "author" : searchPrefix === '"' ? "work" : "text";
  const searchText = searchKind === "text" ? query.trim() : query.trim().slice(1);
  const normalizedQuery = (searchKind === "work" ? searchText.replace(/"$/, "") : searchText).trim().toLocaleLowerCase();
  const hashtags = useMemo(() => {
    const unique = new Map<string, string>();
    for (const note of notes ?? []) for (const name of note.tags ?? []) {
      const key = name.toLocaleLowerCase(); if (!unique.has(key)) unique.set(key, name);
    }
    return [...unique.values()].sort((a, b) => a.localeCompare(b));
  }, [notes]);
  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    const ids = new Set(selected);
    for (const note of notes ?? []) if (ids.has(note.id)) {
      for (const key of new Set(note.tags.map(tagKey))) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [notes, selected]);
  const tagRows = useMemo(() => {
    const names = new Map<string, string>();
    for (const name of [...(recentTags ?? []), ...hashtags, ...changes.map(change => change.name)]) {
      if (!names.has(tagKey(name))) names.set(tagKey(name), name);
    }
    const needle = tagKey(cleanTag(tag));
    return [...names.values()].filter(name => !needle || tagKey(name).includes(needle));
  }, [recentTags, hashtags, changes, tag]);
  const bibliographicNames = useMemo(() => {
    const authors = new Set<string>(), works = new Set<string>();
    for (const note of notes ?? []) {
      for (const name of note.authors ?? []) if (name) authors.add(name);
      if (note.title) works.add(note.title);
    }
    const sorted = (values: Set<string>) => [...values].sort((a, b) => a.localeCompare(b));
    return { authors: sorted(authors), works: sorted(works) };
  }, [notes]);
  const searchNames = searchKind === "tag" ? hashtags : searchKind === "author" ? bibliographicNames.authors : searchKind === "work" ? bibliographicNames.works : [];
  const matchingNames = searchNames.filter(name => !normalizedQuery || name.toLocaleLowerCase().includes(normalizedQuery));
  const newTag = cleanTag(tag);
  const canCreateTag = Boolean(newTag && newTag.length <= 80 && !newTag.includes("#") && !tagRows.length);
  function toggleTag(name: string) {
    if (!selected.length || savingTagRef.current) return;
    const key = tagKey(name), count = tagCounts.get(key) ?? 0;
    setChanges(previous => {
      const staged = previous.find(change => tagKey(change.name) === key);
      const next = previous.filter(change => tagKey(change.name) !== key);
      // A staged click can be undone; untouched mixed membership is preserved.
      if (staged) {
        if (count > 0 && count < selected.length && staged.present) return [...next, { name, present: false }];
        return next;
      }
      return [...next, { name, present: count !== selected.length }];
    });
  }
  const submitted = searchKind === "text" ? search.result : undefined;
  const dayReview = Boolean(date && searchKind === "text" && !submitted);
  const reviewProjectionKey = submitted ? JSON.stringify(["search", searchText, submitted.day, submitted.revision])
    : dayReview ? JSON.stringify(["day", date]) : null;
  const reviewStack = reviewProjectionKey !== null ? REVIEW_STACK : palaceReviewStack;
  const queryOwner = useMemo(() => reviewProjectionKey === null ? null : Symbol(reviewProjectionKey), [reviewProjectionKey]);
  const searchRunning = searchOpen && search.running;
  const canSubmitSearch = searchOpen && searchKind === "text" && Boolean(query.trim()) &&
    (!submitted || submitted.degraded === "gemini-quota") && !searchRunning && !search.consentOpen;
  const searchAction = searchRunning
    ? `Cancel search${search.progress ? ` · ${search.progress.indexed}/${search.progress.total} indexed` : ""}`
    : search.consentOpen ? "Dismiss search request"
    : canSubmitSearch ? submitted?.degraded ? "Retry search"
      : date ? "Search quotes from the selected day" : "Search quotes and conversations"
    : searchOpen ? "Close search" : "Search Memory Palace";
  function submitSearch() {
    if (canSubmitSearch) search.search(query);
  }
  const showNames = !tagEditing && !search.consentOpen && matchingNames.length > 0;
  const showResults = !tagEditing && !search.consentOpen;
  const searchRows = useMemo(() => submitted?.matches.filter(match => match.kind === "quote"), [submitted]);
  const palaceCards = useMemo(() => notes?.filter(note => {
    if (date && quoteDate(note.createdAt) !== date) return false;
    if (searchKind === "text" || !normalizedQuery && !exactMatch) return true;
    const names = searchKind === "tag" ? note.tags ?? [] : searchKind === "author" ? note.authors ?? [] : [note.title];
    return names.some(name => exactMatch ? name.toLocaleLowerCase() === exactMatch : name.toLocaleLowerCase().includes(normalizedQuery));
  }), [notes, date, normalizedQuery, exactMatch, searchKind]);
  const projectedCards = useMemo(() => {
    const rows = searchRows ?? (dayReview ? day.rows?.quotes ?? [] : undefined);
    if (!rows) return undefined;
    const inventory = new Map(notes?.map(note => [note.id, note]) ?? []);
    return rows.map((match): ReviewCard => {
      const paper = inventory.get(match.id);
      // Artwork is valid for this hit only if it still represents that body.
      return paper?.text === match.text ? paper : {
        id: match.id, title: match.title, text: match.text, needsRecovery: false, textOnly: true,
      };
    });
  }, [searchRows, notes, dayReview, day.rows]);
  const filtered = projectedCards ?? palaceCards;
  const visibleIDs = useMemo(() => new Set(filtered?.map(card => card.id) ?? []), [filtered]);
  const selectableIDs = useMemo(() => new Set(filtered?.filter(card => !("textOnly" in card)).map(card => card.id) ?? []), [filtered]);
  const [retainedNotes, setRetainedNotes] = useState<QuoteNote[]>([]);
  const renderedNotes = useMemo(() => {
    const merged = new Map<number, ReviewCard>(projectedCards ? [] : retainedNotes.map(note => [note.id, note] as const));
    for (const note of filtered ?? []) merged.set(note.id, note);
    if (chatOpen) for (const note of notes ?? []) if (chatRanks.has(note.id)) merged.set(note.id, note);
    return [...merged.values()];
  }, [filtered, retainedNotes, chatOpen, notes, chatRanks, projectedCards]);
  useEffect(() => {
    if (projectedCards) return;
    const next = palaceCards ?? [];
    setRetainedNotes(previous => {
      const merged = new Map(previous.map(note => [note.id, note]));
      for (const note of next) merged.set(note.id, note);
      return [...merged.values()];
    });
    const timer = window.setTimeout(() => setRetainedNotes(next), 360);
    return () => window.clearTimeout(timer);
  }, [palaceCards, projectedCards]);
  const filterTerm = searchKind === "text" ? submitted ? normalizedQuery : "" : normalizedQuery;
  const filterActive = Boolean(date || filterTerm || exactMatch);
  const filterKey = filterActive ? JSON.stringify([date, filterTerm, exactMatch, searchKind]) : "all";
  useEffect(() => {
    if (canvas.current) canvas.current.scrollTop = 0;
    setScrollTop(0);
    setAdvanceAfter(undefined);
    updateCarry();
    window.clearTimeout(gridExitTimer.current);
    gridZoomAnchor.current = undefined;
    setGrid(undefined);
  }, [filterKey]);
  useEffect(() => {
    if (focus && !visibleIDs.has(focus.id)) setFocus(undefined);
  }, [visibleIDs, focus]);
  useEffect(() => {
    // Search may take focus; the explicitly opened tag editor leaves the canvas shortcuts available.
    if (panel === "search" && !tagEditing) searchRef.current?.focus({ preventScroll: true });
  }, [panel, tagEditing]);
  async function saveTag() {
    if (!changes.length || savingTagRef.current || !selected.length || !isCurrentAccountScope(scope)) return;
    if (selected.length > 1000) { setTagError("Select at most 1,000 quotes per hashtag assignment."); return; }
    const ids = [...selected];
    const attemptScope = scope;
    savingTagRef.current = true; setSavingTag(true); setTagError("");
    try {
      const outcome = await saveQuotePreviewTags(attemptScope, ids, changes);
      if (!isCurrentAccountScope(attemptScope)) return;
      if (outcome.kind === "acknowledged") {
        setChanges([]); setTag("");
      } else {
        setTagError(mutationIssue(outcome, "Couldn’t save hashtag.") ?? "Couldn’t save hashtag.");
      }
    } finally {
      savingTagRef.current = false;
      if (isCurrentAccountScope(attemptScope)) setSavingTag(false);
    }
  }
  // A query borrows the normal review machinery with a fresh spatial ledger.
  // Clearing it restores the Palace; delayed gestures cannot write to a new query.
  const [palacePositions, setPalacePositions] = useState<Placements>({});
  const [queryLayout, setQueryLayout] = useState<{ owner: symbol | null; positions: Placements }>({ owner: null, positions: NO_PLACEMENTS });
  const positions = queryOwner === null ? palacePositions : queryLayout.owner === queryOwner ? queryLayout.positions : NO_PLACEMENTS;
  function setPositions(update: (previous: Placements) => Placements) {
    if (queryOwner === null) setPalacePositions(update);
    else setQueryLayout(previous => previous.owner !== queryOwner ? previous : {
      owner: queryOwner, positions: update(previous.positions),
    });
  }
  const [departures, setDepartures] = useState<Record<number, { under: boolean; token: number; sourceReturn?: SourceReturn }>>({});
  const departureTimers = useRef(new Map<number, number>());
  const nextDeparture = useRef(0);
  const nextStackID = useRef(-1);
  useEffect(() => () => { for (const timer of departureTimers.current.values()) window.clearTimeout(timer); }, []);
  useLayoutEffect(() => {
    setQueryLayout({ owner: queryOwner, positions: NO_PLACEMENTS });
    setFocus(undefined);
    setAdvanceAfter(undefined);
    setSelected([]);
    setGrid(undefined);
    setMarquee(undefined);
    const pointerId = gesture.current?.pointerId ?? groupMotion.current?.pointerId;
    gesture.current = undefined;
    groupMotion.current = undefined;
    motion.take("selection");
    if (pointerId !== undefined && board.current?.hasPointerCapture(pointerId)) board.current.releasePointerCapture(pointerId);
    carryRef.current = undefined;
    setCarry(undefined);
    for (const timer of departureTimers.current.values()) window.clearTimeout(timer);
    departureTimers.current.clear();
    setDepartures({});
  }, [queryOwner, motion]);
  const schedulePreview = useMemo<SchedulePreview>(() => {
    // A pile puts every paper near the viewport at once. Bound durable
    // image reads independently from the serialized recovery renderer.
    type Job = { load: () => Promise<void>; priority: () => number };
    const queues = { durable: [] as Job[], recovery: [] as Job[] };
    const running = { durable: 0, recovery: 0 };
    function drain(lane: keyof typeof queues) {
      const queue = queues[lane], limit = lane === "durable" ? 4 : 1;
      while (running[lane] < limit && queue.length) {
        let best = 0;
        for (let i = 1; i < queue.length; i++) if (queue[i].priority() > queue[best].priority()) best = i;
        const [job] = queue.splice(best, 1);
        if (job.priority() < 0) continue;
        running[lane]++;
        void job.load().finally(() => { running[lane]--; drain(lane); });
      }
    }
    return (load, recovery, priority) => { const lane = recovery ? "recovery" : "durable"; queues[lane].push({ load, priority }); drain(lane); };
  }, []);
  useEffect(() => {
    const node = canvas.current;
    if (!node) return;
    const observer = new ResizeObserver(() => { setWidth(node.clientWidth); setHeight(node.clientHeight); });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const noteEdge = Math.min(260, Math.max(1, width - GUTTER * 2));
  const gridIDs = useMemo(() => new Set(grid?.ids ?? []), [grid]);
  const gridLayout = useMemo(() => {
    const slots = new Map<number, GridSlot>();
    if (!grid || width <= 0) return { slots, height };
    const gutter = 20, top = 80;
    const available = Math.max(1, width - gutter * 2 - 48);
    const minimum = Math.min(220, available * .62);
    const maximum = Math.min(520, available);
    const target = minimum + (maximum - minimum) * FOCUS_STEPS[grid.level];
    const columns = Math.max(1, Math.floor((available + gutter) / (target + gutter)));
    const cellWidth = Math.min(target, (available - (columns - 1) * gutter) / columns);
    const left = gutter + (available - columns * cellWidth - (columns - 1) * gutter) / 2;
    // Absolute slots keep the same animated note elements for grid entry,
    // zoom and Escape. Unlike a row grid, each column advances independently.
    const bottoms = Array<number>(columns).fill(top);
    for (const id of grid.ids) {
      let column = 0;
      for (let i = 1; i < columns; i++) if (bottoms[i] < bottoms[column]) column = i;
      const size = previewSizes.get(id);
      const ratio = size ? size.height / size.width : Math.min(FALLBACK_HEIGHT, noteEdge) / noteEdge;
      const cellHeight = cellWidth * ratio;
      slots.set(id, {
        point: { x: left + column * (cellWidth + gutter) + cellWidth / 2,
          y: bottoms[column] + cellHeight / 2 },
        width: cellWidth, height: cellHeight,
      });
      bottoms[column] += cellHeight + gutter;
    }
    return { slots, height: Math.max(height, ...bottoms) };
  }, [grid, width, height, noteEdge, previewSizes]);
  const boardHeight = chatOpen ? height : gridLayout.height;
  const gridZoomDirection = grid ? grid.level === FOCUS_STEPS.length - 1 ? -1 : grid.level === 0 ? 1 : grid.direction : 1;
  function zoomGrid() {
    if (!grid) return;
    const node = canvas.current;
    if (node) {
      const top = node.scrollTop;
      // Masonry has no row index. Anchor to the visually nearest note at
      // the viewport's leading edge, with a left-to-right tie break.
      const candidates = [...gridLayout.slots].filter(([, slot]) => slot.point.y + slot.height / 2 > top);
      const distance = (slot: GridSlot) => Math.abs(slot.point.y - slot.height / 2 - top);
      candidates.sort(([, a], [, b]) => distance(a) - distance(b) || a.point.x - b.point.x);
      const anchor = candidates[0];
      if (anchor) gridZoomAnchor.current = { id: anchor[0], offset: anchor[1].point.y - anchor[1].height / 2 - top };
    }
    setGrid({ ...grid, level: grid.level + gridZoomDirection, direction: gridZoomDirection });
  }
  useLayoutEffect(() => {
    const anchor = gridZoomAnchor.current;
    gridZoomAnchor.current = undefined;
    if (!anchor || !canvas.current) return;
    const slot = gridLayout.slots.get(anchor.id);
    if (slot) canvas.current.scrollTop = Math.max(0, slot.point.y - slot.height / 2 - anchor.offset);
  }, [gridLayout]);
  const placementInventory = projectedCards ?? notes;
  const initialOrder = useMemo(() => new Map((placementInventory ?? []).map((note, i) => [note.id, i])), [placementInventory]);
  const layer = placementInventory?.length ?? 0;
  const noteLayer = (id: number) => positions[id]?.layer ?? layer - (initialOrder.get(id) ?? 0);
  // A filtered-out stack is not empty. Only actual removal of its last
  // member resets the default, and that must not start a new review.
  useEffect(() => {
    if (reviewProjectionKey !== null || !notes || focus || reviewStack === REVIEW_STACK) return;
    if (notes.some(note => (positions[note.id]?.stack ?? REVIEW_STACK) === reviewStack)) return;
    setAdvanceAfter(undefined);
    setPalaceReviewStack(REVIEW_STACK);
  }, [notes, positions, reviewStack, focus, reviewProjectionKey]);
  // Advance against committed placements, not the outgoing sheet's old layer.
  // If a rapid sequence leaves the next source sheet in flight, wait for its
  // departure to finish rather than interrupt its return animation.
  useEffect(() => {
    if (chatOpen || advanceAfter === undefined || selectionMode || focus || grid || !filtered) return;
    const remaining = filtered.filter(note => note.id !== advanceAfter && (positions[note.id]?.stack ?? REVIEW_STACK) === reviewStack)
      .sort((a, b) => (positions[b.id]?.layer ?? layer - (initialOrder.get(b.id) ?? 0)) -
        (positions[a.id]?.layer ?? layer - (initialOrder.get(a.id) ?? 0)));
    if (!remaining.length) { setAdvanceAfter(undefined); return; }
    const next = remaining[0];
    if (departures[next.id] || board.current?.querySelector(`.quote-note[data-note-id="${next.id}"][data-inertia]`)) return;
    setAdvanceAfter(undefined);
    setFocus({ id: next.id, level: 0, direction: 1 });
    setScrollTop(canvas.current?.scrollTop ?? 0);
  }, [chatOpen, advanceAfter, selectionMode, focus, grid, filtered, positions, departures, layer, initialOrder, reviewStack]);
  function parkNoteFocus() {
    // A button focused by pointer would otherwise gain a focus-visible ring on
    // Space and can retain it after the sheet has already landed.
    if (document.activeElement instanceof HTMLElement &&
        document.activeElement.matches(".quote-note")) board.current?.focus({ preventScroll: true });
  }

  const pointAt = (clientX: number, clientY: number): Point => {
    const rect = board.current?.getBoundingClientRect();
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
  };
  const readNotes = () => Array.from(board.current?.querySelectorAll<HTMLButtonElement>(".quote-note[data-note-id]:not([data-hidden]):not([data-chat-stacked])") ?? []).map(node => {
    const id = Number(node.dataset.noteId);
    const w = Number(node.dataset.restWidth), h = Number(node.dataset.restHeight);
    const point = { x: Number(node.dataset.restX), y: Number(node.dataset.restY) };
    return { id, w, h, point, moving: node.hasAttribute("data-inertia") || node.hasAttribute("data-dragging") || node.hasAttribute("data-group-motion"), bounds: footprint(point, w, h), stack: positions[id]?.stack ?? REVIEW_STACK, layer: noteLayer(id) };
  });
  function sourceReturnGeometry(id: number, level: number, papers: ReturnType<typeof readNotes>, stack = REVIEW_STACK): SourceReturn {
    const members = papers.filter(paper => paper.id !== id && paper.stack === stack);
    return {
      level,
      stackLeft: members.reduce((left, paper) => Math.min(left, paper.bounds.left), width),
      stackRight: members.reduce((right, paper) => Math.max(right, paper.bounds.right), 0),
      startY: (canvas.current?.scrollTop ?? 0) + height / 2,
    };
  }
  function retireDepartures(ids: readonly number[]) {
    const retired = ids.filter(id => departureTimers.current.has(id));
    if (!retired.length) return;
    for (const id of retired) { window.clearTimeout(departureTimers.current.get(id)); departureTimers.current.delete(id); }
    setDepartures(previous => {
      const next = { ...previous };
      for (const id of retired) delete next[id];
      return next;
    });
  }
  function markDeparture(id: number, under: boolean, sourceReturn?: SourceReturn) {
    const token = ++nextDeparture.current;
    window.clearTimeout(departureTimers.current.get(id));
    setDepartures(previous => ({ ...previous, [id]: { under, token, sourceReturn } }));
    departureTimers.current.set(id, window.setTimeout(() => {
      setDepartures(previous => { if (previous[id]?.token !== token) return previous; const next = { ...previous }; delete next[id]; return next; });
      departureTimers.current.delete(id);
    }, under ? 1240 : 850));
  }
  function reviewPoint(paper: { w: number; h: number }): Point {
    return { x: clamp(GUTTER + paper.w / 2, paper.w / 2 + GUTTER / 2, width - paper.w / 2 - GUTTER / 2),
      y: clamp(REVIEW_TOP + paper.h / 2, paper.h / 2 + GUTTER / 2, height - paper.h / 2 - GUTTER / 2) };
  }
  function reviewDestination(target: Point, landing: Bounds, paper: { w: number; h: number }, papers: ReturnType<typeof readNotes>, moving: Set<number>) {
    // Reserve the source corner even when the review queue is empty or filtered out.
    const home = footprint(reviewPoint(paper), paper.w, paper.h);
    const atHome = target.x <= home.right + GUTTER / 2 && target.y <= home.bottom + GUTTER / 2;
    return atHome || papers.some(other => !moving.has(other.id) && !other.moving && other.stack === REVIEW_STACK && intersects(landing, other.bounds));
  }
  function enqueueReview(ids: number[], papers: ReturnType<typeof readNotes>, stack = REVIEW_STACK) {
    const moving = new Set(ids);
    const byID = new Map(papers.map(paper => [paper.id, paper]));
    // Include hidden members so a filtered view cannot jump the queue.
    const bottom = (placementInventory ?? []).reduce((min, note) => !moving.has(note.id) && (positions[note.id]?.stack ?? REVIEW_STACK) === stack
      ? Math.min(min, noteLayer(note.id)) : min, 0) - 1;
    setPositions(previous => {
      const next = { ...previous };
      ids.forEach((id, index) => {
        const paper = byID.get(id);
        if (paper) next[id] = { point: stack === REVIEW_STACK ? reviewPoint(paper) : paper.point, stack, layer: bottom - (ids.length - 1 - index) };
      });
      return next;
    });
  }
  function settle(id: number, target: Point, animate: boolean, leaving?: number, designated = false) {
    const papers = readNotes(), moving = papers.find(paper => paper.id === id);
    if (!moving) return;
    const point = containMotion(target, motionBounds(width, height, moving.w / 2, moving.h / 2));
    const landing = footprint(point, moving.w, moving.h);
    if (!designated && reviewDestination(target, landing, moving, papers, new Set([id]))) {
      enqueueReview([id], papers);
      if (animate) markDeparture(id, true, focus?.id === id ? sourceReturnGeometry(id, focus.level, papers) : undefined);
      return;
    }
    const groups = new Map<number, { bounds: Bounds; members: typeof papers }>();
    for (const paper of papers) {
      // Explicit sorting keys should not be captured by the broad top-left
      // queue target on a compact viewport. Space is the queue shortcut.
      if (paper.id === id || paper.id === leaving || paper.moving || (designated && paper.stack === REVIEW_STACK)) continue;
      const group = groups.get(paper.stack);
      if (group) { group.bounds = union(group.bounds, paper.bounds); group.members.push(paper); }
      else groups.set(paper.stack, { bounds: paper.bounds, members: [paper] });
    }
    const hitGroups = [...groups].filter(([, group]) => group.members.some(paper => intersects(landing, paper.bounds)));
    const covered = hitGroups.filter(([, group]) => contains(landing, group.bounds));
    const under = covered.length > 0;
    // Preserve the active identity when overlapping groups merge.
    const stack = hitGroups.find(([groupID]) => groupID === reviewStack)?.[0] ?? hitGroups[0]?.[0] ?? nextStackID.current--;
    // Never lower the other papers or lift them out of the way. The new sheet
    // goes below every completely covered pile, otherwise above all papers.
    const destinationLayer = under ? covered.reduce((min, [, group]) => group.members.reduce((low, p) => Math.min(low, p.layer), min), Infinity) - 1
      : Object.values(positions).reduce((max, p) => Math.max(max, p.layer), layer) + 1;
    setPositions(previous => {
      const next = { ...previous, [id]: { point, stack, layer: destinationLayer } };
      for (const [groupID, group] of hitGroups) {
        if (groupID === stack) continue;
        for (const paper of group.members) next[paper.id] = { point: paper.point, stack, layer: paper.layer };
      }
      return next;
    });
    if (animate) markDeparture(id, under);
  }
  function addChatNote(id: number) {
    const note = notes?.find(item => item.id === id);
    if (!note || reviewProjectionKey !== null && !selectableIDs.has(id)) return;
    setChat(current => !current?.open || current.ids.includes(id) ? current : {
      ...current, ids: [...current.ids, id], queued: [...current.queued, { id, text: note.text }],
    });
  }
  function openChat() {
    if (savingTagRef.current || gesture.current || groupMotion.current?.pointerId !== undefined || carryRef.current || board.current?.querySelector("[data-dragging]")) return;
    if (chatOpen) {
      if (focus) { addChatNote(focus.id); finishViewing(focus.id, false); }
      return;
    }
    const ids = selected.length ? selected : focus ? [focus.id] : [];
    const inventory = new Map(notes?.map(note => [note.id, note]) ?? []);
    const members = ids.flatMap(id => { const note = inventory.get(id); return note && selectableIDs.has(id) && note.workId ? [note] : []; });
    const anchor = members[0];
    if (!anchor) return;
    motion.settleAll();
    chatScroll.current = canvas.current?.scrollTop ?? 0;
    chatReturnFocus.current = focus;
    parkNoteFocus();
    setFocus(undefined);
    setPanel(undefined);
    setAdvanceAfter(undefined);
    setChat(current => {
      const same = current && "id" in current.anchor && current.anchor.id === anchor.id && current.anchor.workId === anchor.workId;
      const existing = same ? current.ids : [];
      return { open: true, anchor, ids: [...new Set([...existing, ...members.map(note => note.id)])],
        queued: [...(same ? current.queued : []), ...members.filter(note => !existing.includes(note.id)).map(note => ({ id: note.id, text: note.text }))] };
    });
  }
  function closeChat(restoreReview = true) {
    motion.settleAll();
    const previousFocus = chatReturnFocus.current;
    chatReturnFocus.current = undefined;
    const available = previousFocus && (visibleIDs.has(previousFocus.id) || searchRows?.some(match => match.id === previousFocus.id));
    setFocus(restoreReview && available ? previousFocus : undefined);
    setAdvanceAfter(undefined);
    setScrollTop(chatScroll.current);
    setChat(current => current && ({ ...current, open: false }));
    board.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (hasChat && !chatOpen && canvas.current) canvas.current.scrollTop = chatScroll.current;
  }, [hasChat, chatOpen]);
  function place(id: number, point: Point, clientPoint?: Point, inertial = false) {
    if (chatOpen) {
      const drop = clientPoint ? pointAt(clientPoint.x, clientPoint.y) : point;
      const target = chatLayout.stack;
      const overlay = clientPoint && document.elementFromPoint(clientPoint.x, clientPoint.y)?.closest(".palace-chat-pane, .plato-slide-panel, .plato-bookmark, .quote-notes-home__close");
      if (!overlay && drop.x >= target.left && drop.x <= target.right && drop.y >= target.top && drop.y <= target.bottom) { addChatNote(id); return true; }
      return false;
    }
    // A throw settles at its physical endpoint; a deliberate slow drop still
    // participates in the original review-queue placement contract.
    settle(id, point, false, undefined, inertial);
    return true;
  }
  function activate(id: number) {
    motion.settleAll();
    if (chatOpen && chatRanks.has(id)) return;
    if (chatOpen) board.current?.focus({ preventScroll: true });
    if (!chatOpen && selectionMode) { if (selectableIDs.has(id)) select([id], false); return; }
    setAdvanceAfter(undefined);
    if (focus?.id === id) {
      const direction = focus.level === FOCUS_STEPS.length - 1 ? -1 : focus.level === 0 ? 1 : focus.direction;
      setFocus({ id, level: focus.level + direction, direction }); return;
    }
    if (focus) {
      const target = readNotes().find(paper => paper.id === id)?.point;
      settle(focus.id, target ?? { x: width / 2, y: height / 2 }, true, id);
    }
    beginReview(id);
  }
  function beginReview(id: number) {
    // Explicitly opening a sheet begins review of its own pile, not the
    // permanent source corner. Automatic advances leave this identity alone.
    if (reviewProjectionKey === null && visibleIDs.has(id)) setPalaceReviewStack(positions[id]?.stack ?? REVIEW_STACK);
    // Reopening a sheet interrupts any outstanding departure animation.
    window.clearTimeout(departureTimers.current.get(id)); departureTimers.current.delete(id);
    setDepartures(previous => { const next = { ...previous }; delete next[id]; return next; });
    setFocus({ id, level: 0, direction: 1 });
    setScrollTop(chatOpen ? chatScroll.current : canvas.current?.scrollTop ?? 0);
  }
  function reviewSearchHit(id: number) {
    if (!isCurrentAccountScope(scope) || !visibleIDs.has(id)) return;
    motion.settleAll();
    if (chatOpen) closeChat(false);
    if (selectionMode) leaveSelection();
    closePanel("search");
    board.current?.focus({ preventScroll: true });
    setAdvanceAfter(undefined);
    beginReview(id);
  }
  function selectCalendarDay(next: string) {
    if (savingTagRef.current || next === date || !isCurrentAccountScope(scope)) return;
    motion.settleAll();
    if (chatOpen) closeChat(false);
    if (selectionMode) leaveSelection();
    search.clear();
    setQuery("");
    setExactMatch(undefined);
    setDate(next);
  }
  function openPalaceConversation(match: { workId: string; workTitle: string; conversationId: number; messageId?: number },
    from: PalacePanel) {
    if (!isCurrentAccountScope(scope)) return;
    motion.settleAll();
    if (!chatOpen) {
      chatScroll.current = canvas.current?.scrollTop ?? 0;
      chatReturnFocus.current = focus;
    }
    closePanel(from);
    board.current?.focus({ preventScroll: true });
    setFocus(undefined);
    setAdvanceAfter(undefined);
    draft.setChat(current => current?.open ? { ...current, open: false } : current);
    retrieved.setChat(current => {
      const anchor = { workId: match.workId, title: match.workTitle,
        target: { conversationId: match.conversationId, messageId: match.messageId } };
      const same = current && "target" in current.anchor && current.anchor.workId === match.workId &&
        current.anchor.target.conversationId === match.conversationId;
      return same ? { ...current, open: true, anchor } : { open: true, anchor, ids: [], queued: [] };
    });
  }
  function finishViewing(id: number, advance: boolean) {
    parkNoteFocus();
    setFocus(undefined);
    setAdvanceAfter(advance && !selectionMode && !chatOpen ? id : undefined);
  }
  function dismiss(point?: Point, designated = false) {
    if (!focus) return;
    settle(focus.id, point ?? { x: width * .76, y: height * .76 }, true, undefined, designated);
    finishViewing(focus.id, true);
  }
  function cancelViewing() {
    if (!focus) return;
    const id = focus.id;
    if (chatOpen || reviewProjectionKey !== null) { finishViewing(id, false); return; }
    const paper = readNotes().find(item => item.id === id);
    // Viewing never removes the resting placement. Escape is cancellation,
    // not another sorting action. Review cancellation restores the queue head.
    if (paper?.stack === reviewStack) {
      const top = Object.values(positions).reduce((max, item) => Math.max(max, item.layer), layer) + 1;
      setPositions(previous => ({ ...previous, [id]: { point: paper.point, stack: paper.stack, layer: top } }));
    }
    markDeparture(id, false);
    finishViewing(id, false);
  }
  function returnToSource(advance = true, destination = REVIEW_STACK) {
    if (!focus) return;
    const papers = readNotes();
    const moving = papers.find(paper => paper.id === focus.id);
    if (!moving) { finishViewing(focus.id, false); return; }
    enqueueReview([focus.id], papers, destination);
    markDeparture(focus.id, true, sourceReturnGeometry(focus.id, focus.level, papers, destination));
    finishViewing(focus.id, advance);
  }
  function openGrid() {
    if (grid || carry || !selected.length || savingTagRef.current || groupMotion.current?.pointerId !== undefined) return;
    motion.settleAll();
    const papers = readNotes();
    const ids = new Set(selected);
    // A single selected sheet represents its pile; a marquee may explicitly
    // select a subset or several piles.
    if (selected.length === 1) {
      const paper = papers.find(item => item.id === selected[0]);
      if (paper) for (const item of papers) if (item.stack === paper.stack) ids.add(item.id);
    }
    const ordered = papers.filter(paper => ids.has(paper.id)).sort((a,b) => b.layer-a.layer).map(paper => paper.id);
    if (!ordered.length) return;
    setGrid({ ids: ordered, level: 0, direction: 1 });
  }
  function closeGrid() {
    if (!grid) return;
    window.clearTimeout(gridExitTimer.current);
    const node = canvas.current;
    const finish = () => { if (node) node.scrollTop = 0; setScrollTop(0); setGrid(undefined); };
    if (node && node.scrollTop > 0 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      node.scrollTo({ top: 0, behavior: "smooth" });
      gridExitTimer.current = window.setTimeout(finish, 340);
    } else finish();
  }
  function select(ids: number[], additive: boolean) {
    if (savingTagRef.current) return;
    setTagError("");
    setSelected(previous => {
      if (!additive) return ids;
      const next = new Set(previous);
      for (const id of ids) { if (next.has(id)) next.delete(id); else next.add(id); }
      return [...next];
    });
  }
  const clearSelection = () => { if (savingTagRef.current) return; stopGroup(); setSelected([]); setChanges([]); setTag(""); setTagError(""); };
  function leaveSelection() {
    closeGrid();
    setSelectionMode(false);
    updateCarry();
    clearSelection();
    setMarquee(undefined);
    const pointerId = gesture.current?.pointerId;
    gesture.current = undefined;
    if (pointerId !== undefined && board.current?.hasPointerCapture(pointerId)) board.current.releasePointerCapture(pointerId);
  }
  function toggleSelection() {
    if (savingTagRef.current) return;
    motion.settleAll();
    // The bookmark is a tool switch, not the keyboard owner. Preserve normal
    // Tab focus until activation, then hand keyboard input back to the board.
    board.current?.focus({ preventScroll: true });
    closePanel("search");
    if (selectionMode) { leaveSelection(); return; }
    setAdvanceAfter(undefined);
    if (focus) returnToSource(false, reviewStack);
    setSelectionMode(true);
  }
  function resumeReview() {
    if (savingTagRef.current) return;
    motion.settleAll();
    board.current?.focus({ preventScroll: true });
    closePanel("search");
    if (selectionMode) leaveSelection();
    if (!focus) setAdvanceAfter(null);
  }
  useEffect(() => {
    if (carryRef.current?.ids.some(id => !selectableIDs.has(id))) updateCarry();
    setSelected(previous => { const next = previous.filter(id => selectableIDs.has(id)); return next.length === previous.length ? previous : next; });
  }, [selectableIDs]);
  function liftSelection() {
    if (!selectionMode || grid || carryRef.current || !selected.length || gesture.current || groupMotion.current?.pointerId !== undefined || savingTagRef.current) return;
    motion.settleAll();
    const selectedSet = new Set(selected);
    const papers = readNotes().filter(paper => selectedSet.has(paper.id));
    if (!papers.length) return;
    const bounds = papers.map(paper => paper.bounds).reduce(union);
    const rect = canvas.current?.getBoundingClientRect();
    const cursor = pointer.current;
    const point = cursor && rect && cursor.x >= rect.left && cursor.x <= rect.right && cursor.y >= rect.top && cursor.y <= rect.bottom
      ? pointAt(cursor.x, cursor.y) : { x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2 };
    const ids = papers.sort((a, b) => a.layer - b.layer).map(paper => paper.id);
    board.current?.focus({ preventScroll: true });
    closePanel("search");
    updateCarry({ ids, point });
    moveCarry(point);
  }
  function moveCarry(point: Point) {
    const active = carryRef.current;
    if (!active) return;
    active.point = point;
    board.current?.style.setProperty("--carry-x", `${point.x}px`);
    board.current?.style.setProperty("--carry-y", `${point.y}px`);
  }
  function safePlacement(target: Point, offsets: Bounds, margin = GUTTER / 2 + 2) {
    const viewport = canvas.current?.getBoundingClientRect();
    const origin = board.current?.getBoundingClientRect();
    const visible: Bounds = viewport && origin ? {
      left: viewport.left-origin.left, right: viewport.right-origin.left,
      top: viewport.top-origin.top, bottom: viewport.bottom-origin.top,
    } : { left: 0, top: 0, right: width, bottom: height };
    const obstacles = Array.from(document.querySelectorAll<HTMLElement>(
      ".quote-notes-home__close, .quote-notes-home__help, .plato-bookmark, .plato-slide-panel:not(.is-closed) .plato-slide-panel__content"
    )).flatMap(node => {
      const rect = node.getBoundingClientRect();
      if (!origin || !rect.width || !rect.height || getComputedStyle(node).visibility === "hidden" || getComputedStyle(node).display === "none") return [];
      const bounds = { left: rect.left-origin.left-8, right: rect.right-origin.left+8, top: rect.top-origin.top-8, bottom: rect.bottom-origin.top+8 };
      return intersects(bounds, visible) ? [bounds] : [];
    });
    const fitAxis = (value: number, low: number, high: number) => low <= high ? clamp(value, low, high) : (low + high) / 2;
    const boundCenter = (point: Point): Point => ({
      x: fitAxis(point.x, visible.left+margin-offsets.left, visible.right-margin-offsets.right),
      y: fitAxis(point.y, visible.top+margin-offsets.top, visible.bottom-margin-offsets.bottom),
    });
    const center = boundCenter(target);
    const xs = [center.x, ...obstacles.flatMap(b => [b.left-offsets.right, b.right-offsets.left])];
    const ys = [center.y, ...obstacles.flatMap(b => [b.top-offsets.bottom, b.bottom-offsets.top])];
    const overlapArea = (a: Bounds, b: Bounds) => Math.max(0, Math.min(a.right,b.right)-Math.max(a.left,b.left)) * Math.max(0, Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top));
    function score(point: Point) {
      const bounds = { left: point.x+offsets.left, right: point.x+offsets.right, top: point.y+offsets.top, bottom: point.y+offsets.bottom };
      return obstacles.reduce((sum, obstacle) => sum + overlapArea(bounds, obstacle), 0) * 1000 + Math.hypot(point.x-center.x, point.y-center.y);
    }
    let landingCenter = center;
    for (const x of xs) for (const y of ys) {
      const candidate = boundCenter({ x, y });
      if (score(candidate) < score(landingCenter)) landingCenter = candidate;
    }
    return { center: landingCenter, visible, margin, fitAxis };
  }
  function keyboardPlacement(key: string) {
    if (!["i", "j", "k", "l"].includes(key)) return undefined;
    const paper = readNotes().find(item => item.id === focus?.id);
    if (!paper) return undefined;
    const viewport = canvas.current?.getBoundingClientRect();
    const origin = board.current?.getBoundingClientRect();
    const left = viewport && origin ? viewport.left - origin.left : 0;
    const right = viewport && origin ? viewport.right - origin.left : width;
    const top = viewport && origin ? viewport.top - origin.top : 0;
    const bottom = viewport && origin ? viewport.bottom - origin.top : height;
    const target = key === "j" ? { x: left, y: bottom } : key === "k" ? { x: (left + right) / 2, y: bottom }
      : key === "l" ? { x: right, y: bottom } : key === "i" ? { x: (left + right) / 2, y: top } : undefined;
    if (!target) return undefined;
    // Include a little breathing room for the resting paper's drop shadow.
    return safePlacement(target, footprint({ x: 0, y: 0 }, paper.w, paper.h), GUTTER).center;
  }
  function placeCarriedStack() {
    const active = carryRef.current;
    if (!active) return;
    const papers = readNotes();
    const moving = new Set(active.ids);
    const members = active.ids.flatMap(id => { const paper = papers.find(item => item.id === id); return paper ? [paper] : []; });
    if (!members.length) { updateCarry(); return; }
    // Small golden-angle offsets avoid identical rectangular piles without
    // letting a large selection disperse across the entire canvas.
    const spread = members.map((paper, index) => {
      const radius = index ? Math.min(30, 7 * Math.sqrt(index)) : 0;
      const angle = index * 2.399963229728653;
      return { paper, offset: { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius } };
    });
    const offsets = spread.map(({paper, offset}) => footprint(offset, paper.w, paper.h)).reduce(union);
    const { center: landingCenter, visible, margin, fitAxis } = safePlacement(active.point, offsets);
    const maxLayer = Object.values(positions).reduce((max, item) => Math.max(max, item.layer), layer);
    const placed = spread.map(({ paper, offset }, index) => ({ id: paper.id, point: {
      x: fitAxis(landingCenter.x+offset.x, visible.left+margin+paper.w/2, visible.right-margin-paper.w/2),
      y: fitAxis(landingCenter.y+offset.y, visible.top+margin+paper.h/2, visible.bottom-margin-paper.h/2),
    }, layer: maxLayer+index+1 }));
    // The explicit review destination remains a queue, not a freeform pile.
    if (placed.some(p => {
      const paper = members.find(item => item.id === p.id)!;
      return reviewDestination(active.point, footprint(p.point, paper.w, paper.h), paper, papers, moving);
    })) {
      enqueueReview(members.map(p => p.id), papers);
    } else {
      const hits = new Set(papers.filter(paper => !moving.has(paper.id) && paper.stack !== REVIEW_STACK && placed.some(p => {
        const shape = members.find(item => item.id === p.id)!;
        return intersects(paper.bounds, footprint(p.point, shape.w, shape.h));
      })).map(paper => paper.stack));
      const stack = hits.has(reviewStack) ? reviewStack : hits.values().next().value ?? nextStackID.current--;
      setPositions(previous => {
        const next = { ...previous };
        for (const paper of papers) if (!moving.has(paper.id) && hits.has(paper.stack)) next[paper.id] = { point: paper.point, stack, layer: paper.layer };
        for (const paper of placed) next[paper.id] = { point: paper.point, stack, layer: paper.layer };
        return next;
      });
    }
    updateCarry();
    clearSelection();
    closePanel("search");
  }
  function groupGeometry(active: GroupMotion) {
    const boardWidth = board.current?.clientWidth ?? width, boardHeight = board.current?.clientHeight ?? height;
    const shapes = active.members.map(member => ({ ...member, w: Number(member.node.dataset.restWidth), h: Number(member.node.dataset.restHeight) }));
    const original = shapes.map(member => footprint(member.offset, member.w, member.h)).reduce(union);
    // A resize can make the old arrangement wider than the viewport. Only
    // then compress inter-card spacing, never resize the artwork itself.
    const spacing = (axis: "x" | "y", available: number, span: number) => {
      if (span <= available) return 1;
      const half = Math.max(...shapes.map(member => (axis === "x" ? member.w : member.h) / 2));
      const offsets = shapes.map(member => member.offset[axis]);
      return clamp((available - 2 * half) / Math.max(1, Math.max(...offsets) - Math.min(...offsets)), 0, 1);
    };
    const sx = spacing("x", boardWidth, original.right - original.left), sy = spacing("y", boardHeight, original.bottom - original.top);
    const members = shapes.map(member => ({ ...member, offset: { x: member.offset.x * sx, y: member.offset.y * sy } }));
    const extent = members.map(member => footprint(member.offset, member.w, member.h)).reduce(union);
    const bounds = { left: -extent.left, right: boardWidth - extent.right, top: -extent.top, bottom: boardHeight - extent.bottom };
    return { members, bounds };
  }
  function paintGroup(active: GroupMotion, point: Point) {
    const { members, bounds } = groupGeometry(active);
    active.point = containMotion(point, bounds);
    members.forEach((member, index) => {
      const { node, offset } = member;
      const scale = member.w / Math.max(1, parseFloat(node.style.width));
      node.style.setProperty("--palace-group-transform", `translate3d(${active.point.x + offset.x}px, ${active.point.y + offset.y}px, 0) translate(-50%, -50%) scale(${scale})`);
      node.style.setProperty("--palace-group-layer", String(active.topLayer + index));
      node.setAttribute("data-group-motion", "");
    });
  }
  function clearGroupPaint(active: GroupMotion) {
    for (const { node } of active.members) {
      node.style.removeProperty("--palace-group-transform");
      node.style.removeProperty("--palace-group-layer");
      node.removeAttribute("data-group-motion");
    }
  }
  function settleGroup(active: GroupMotion, point: Point, immediate: boolean) {
    if (groupMotion.current !== active) return;
    groupMotion.current = undefined;
    if (active.pointerId !== undefined && board.current?.hasPointerCapture(active.pointerId)) board.current.releasePointerCapture(active.pointerId);
    if (!active.moved) { clearGroupPaint(active); return; }
    const { members, bounds } = groupGeometry(active);
    const center = containMotion(point, bounds);
    const ids = new Set(members.map(member => member.id));
    const placed = members.map(member => ({ ...member, point: { x: center.x + member.offset.x, y: center.y + member.offset.y } }));
    const papers = readNotes();
    // A thrown group keeps its relative arrangement. The explicit Option
    // gather/spread gesture still owns review-queue placement semantics.
    const hits = new Set(papers.filter(paper => !ids.has(paper.id) && !paper.moving && paper.stack !== REVIEW_STACK && placed.some(member => intersects(paper.bounds, footprint(member.point, member.w, member.h)))).map(paper => paper.stack));
    const stack = hits.has(reviewStack) ? reviewStack : hits.values().next().value ?? nextStackID.current--;
    const commit = () => setPositions(previous => {
      const next = { ...previous };
      const top = Object.values(previous).reduce((max, item) => Math.max(max, item.layer), layer);
      for (const paper of papers) if (!ids.has(paper.id) && hits.has(paper.stack)) next[paper.id] = { point: paper.point, layer: paper.layer, stack };
      placed.forEach((member, index) => { next[member.id] = { point: member.point, stack, layer: top + index + 1 }; });
      return next;
    });
    if (immediate) flushSync(commit); else commit();
    clearGroupPaint(active);
  }
  function stopGroup() {
    const active = groupMotion.current;
    if (!active) return;
    const point = motion.take("selection") ?? active.point;
    settleGroup(active, point, false);
  }
  const stopGroupForProjectionChange = useEffectEvent(() => stopGroup());
  // Filter/mode changes retire the projection and its captured pointer.
  useLayoutEffect(() => {
    const active = groupMotion.current;
    if (active && (!selectionMode || chatOpen || grid || active.members.some(member => !visibleIDs.has(member.id)))) stopGroupForProjectionChange();
  }, [selectionMode, chatOpen, grid, visibleIDs]);
  function beginGroup(event: PointerEvent<HTMLDivElement>, id: number, point: Point) {
    const prior = groupMotion.current;
    const caught = motion.take("selection");
    if (prior && caught) {
      prior.point = caught; prior.origin = caught; prior.start = point; prior.pointerId = event.pointerId; prior.hit = id;
      prior.samples = []; sampleMotion(prior.samples, point, event.timeStamp);
      event.currentTarget.setPointerCapture(event.pointerId);
      return true;
    }
    const rect = board.current?.getBoundingClientRect();
    if (!rect) return false;
    const wanted = new Set(selected);
    const members = Array.from(board.current?.querySelectorAll<HTMLButtonElement>(".quote-note[data-note-id]:not([data-hidden])") ?? []).flatMap(node => {
      const id = Number(node.dataset.noteId);
      if (!wanted.has(id)) return [];
      const frame = node.getBoundingClientRect();
      return [{ id, node, point: { x: (frame.left + frame.right) / 2 - rect.left, y: (frame.top + frame.bottom) / 2 - rect.top }, w: frame.width, h: frame.height, layer: noteLayer(id) }];
    }).sort((a, b) => a.layer - b.layer);
    if (members.length < 2) return false;
    const extent = members.map(member => footprint(member.point, member.w, member.h)).reduce(union);
    const center = { x: (extent.left + extent.right) / 2, y: (extent.top + extent.bottom) / 2 };
    const active: GroupMotion = {
      members: members.map(member => ({ id: member.id, node: member.node, offset: { x: member.point.x - center.x, y: member.point.y - center.y } })),
      point: center, origin: center, start: point, pointerId: event.pointerId, hit: id, samples: [], moved: false,
      topLayer: Object.values(positions).reduce((max, item) => Math.max(max, item.layer), layer) + 4,
    };
    sampleMotion(active.samples, point, event.timeStamp);
    groupMotion.current = active;
    event.currentTarget.setPointerCapture(event.pointerId);
    return true;
  }
  function moveGroup(event: PointerEvent<HTMLDivElement>, point: Point) {
    const active = groupMotion.current;
    if (!active || active.pointerId !== event.pointerId) return false;
    sampleMotion(active.samples, point, event.timeStamp);
    const dx = point.x - active.start.x, dy = point.y - active.start.y;
    if (!active.moved && Math.hypot(dx, dy) < 6) return true;
    if (!active.moved) retireDepartures(active.members.map(member => member.id));
    active.moved = true;
    paintGroup(active, { x: active.origin.x + dx, y: active.origin.y + dy });
    return true;
  }
  function finishGroup(event: PointerEvent<HTMLDivElement>, cancelled: boolean) {
    const active = groupMotion.current;
    if (!active || active.pointerId !== event.pointerId) return false;
    active.pointerId = undefined;
    if (!active.moved) {
      groupMotion.current = undefined;
      if (!cancelled) select([active.hit], false);
      return true;
    }
    const point = pointAt(event.clientX, event.clientY);
    if (!cancelled) {
      const last = active.samples.at(-1);
      if (last && (last.x !== point.x || last.y !== point.y)) sampleMotion(active.samples, point, event.timeStamp);
      paintGroup(active, { x: active.origin.x + point.x - active.start.x, y: active.origin.y + point.y - active.start.y });
    }
    const velocity = cancelled ? { x: 0, y: 0 } : releaseVelocity(active.samples, event.timeStamp);
    if (!motion.launch("selection", { point: active.point, velocity, bounds: () => groupGeometry(active).bounds,
      paint: next => paintGroup(active, next), settle: (next, natural) => settleGroup(active, next, natural) })) settleGroup(active, active.point, false);
    return true;
  }
  function beginSelection(event: PointerEvent<HTMLDivElement>) {
    if (chatOpen || grid || !selectionMode || savingTagRef.current || !event.isPrimary || event.button !== 0 || gesture.current || groupMotion.current?.pointerId !== undefined || (event.target as HTMLElement).closest(".quote-notes-home__empty")) return;
    const hit = (event.target as HTMLElement).closest<HTMLButtonElement>(".quote-note");
    if (hit?.hasAttribute("data-text-only")) return;
    const point = pointAt(event.clientX, event.clientY);
    const id = hit ? Number(hit.dataset.noteId) : undefined;
    // Pointer capture prevents native focus transfer; give Space back to the canvas.
    board.current?.focus({ preventScroll: true });
    // Holding Option owns the carry gesture until release. Pointer clicks
    // must not change selection or cancel a lifted batch while it is moving.
    if (carryRef.current || event.altKey) { event.preventDefault(); event.stopPropagation(); return; }
    if (!event.shiftKey && id !== undefined && selected.length > 1 && selected.includes(id)) {
      if (beginGroup(event, id, point)) { event.preventDefault(); event.stopPropagation(); return; }
    }
    motion.settleAll();
    const papers = readNotes().filter(paper => selectableIDs.has(paper.id));
    const next: Marquee = { start: point, end: point, pointerId: event.pointerId, additive: event.shiftKey, hit: id, base: [...selected], papers };
    event.preventDefault(); event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = next; setMarquee(next);
  }
  function moveSelection(event: PointerEvent<HTMLDivElement>) {
    const point = pointAt(event.clientX, event.clientY);
    if (moveGroup(event, point)) return;
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const next = { ...active, end: point };
    gesture.current = next; setMarquee(next);
  }
  function finishSelection(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    if (finishGroup(event, cancelled)) return;
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    gesture.current = undefined; setMarquee(undefined);
    if (cancelled) return;
    const end = pointAt(event.clientX, event.clientY);
    if (Math.hypot(end.x-active.start.x, end.y-active.start.y) < 5) {
      if (active.additive) {
        if (active.hit !== undefined) select([active.hit], true);
      } else {
        if (active.hit === undefined) clearSelection(); else select([active.hit], false);
      }
      return;
    }
    setSelected(marqueeSelection(active, end));
  }
  useEffect(() => {
    const openSearch = () => { if (helpDialog.current?.open) return; if (carryRef.current) updateCarry(); setPanel("search"); searchRef.current?.focus({ preventScroll: true }); };
    const escape = () => { if (helpDialog.current?.open) { closeHelp(); return; } if (panel) setPanel(undefined); else if (chatOpen && focus) cancelViewing(); else if (chatOpen) closeChat(); else if (grid) closeGrid(); else if (carryRef.current) { updateCarry(); } else if (focus) cancelViewing(); else if (selected.length) clearSelection(); };
    const keyboard = (event: KeyboardEvent) => {
      if (helpDialog.current?.open || event.defaultPrevented || event.repeat || event.isComposing || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const target = event.target;
      if (target instanceof Element && target.closest(".plato-slide-panel--palace-search, input, textarea, select, [contenteditable]:not([contenteditable=false])")) return;
      if (chatOpen && (!focus || (target instanceof Element && target.closest(".palace-chat-pane, .plato-slide-panel, .plato-bookmark")))) return;
      if (event.key.toLowerCase() === "c" && !event.altKey && (focus || (!chatOpen && selected.length))) {
        event.preventDefault(); openChat(); return;
      }
      if (chatOpen) {
        if (event.altKey || (target instanceof Element && target.closest("button:not(.quote-note)"))) return;
        if (event.code === "Space") { event.preventDefault(); event.stopPropagation(); returnToSource(false, reviewStack); }
        else {
          const targetPoint = keyboardPlacement(event.key.toLowerCase());
          if (targetPoint) { event.preventDefault(); event.stopPropagation(); dismiss(targetPoint, true); }
        }
        return;
      }
      if (event.key === "Alt" && event.altKey) {
        if (selectionMode && selected.length && !grid && !gesture.current) { event.preventDefault(); liftSelection(); }
        return;
      }
      if (event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "s" || key === "r") {
        event.preventDefault(); event.stopPropagation();
        if (key === "s") toggleSelection(); else resumeReview();
        return;
      }
      if (target instanceof Element && target.closest("button:not(.quote-note)")) return;
      if (event.code === "Space" && (focus || (selectionMode && selected.length && !grid && !carry))) {
        event.preventDefault(); event.stopPropagation();
        if (focus) returnToSource(); else openGrid();
      } else if (focus && !grid) {
        const targetPoint = keyboardPlacement(key);
        if (targetPoint) { event.preventDefault(); event.stopPropagation(); dismiss(targetPoint, true); }
      }
    };
    const release = (event: KeyboardEvent) => {
      if (event.key === "Alt" && !event.altKey && carryRef.current) { event.preventDefault(); placeCarriedStack(); }
    };
    const track = (event: globalThis.PointerEvent) => {
      pointer.current = { x: event.clientX, y: event.clientY };
      if (carryRef.current) {
        if (!event.altKey) { updateCarry(); return; }
        board.current?.style.setProperty("--carry-duration", "140ms");
        moveCarry(pointAt(event.clientX, event.clientY));
      }
    };
    const abandon = () => { pointer.current = undefined; if (carryRef.current) updateCarry(); stopGroup(); motion.settleAll(); };
    window.addEventListener("keyup", release);
    window.addEventListener("pointermove", track);
    window.addEventListener("pointerdown", track, true);
    window.addEventListener("blur", abandon);
    window.addEventListener("palace-open-search", openSearch);
    window.addEventListener("palace-escape", escape);
    window.addEventListener("keydown", keyboard);
    return () => { window.removeEventListener("keyup", release); window.removeEventListener("pointermove", track); window.removeEventListener("pointerdown", track, true); window.removeEventListener("blur", abandon); window.removeEventListener("palace-open-search", openSearch); window.removeEventListener("palace-escape", escape); window.removeEventListener("keydown", keyboard); };
  });
  const marqueeBounds = marquee ? rectangle(marquee.start, marquee.end) : undefined;
  const selectedIDs = useMemo(() => new Set(marquee && Math.hypot(marquee.end.x-marquee.start.x, marquee.end.y-marquee.start.y) >= 5
    ? marqueeSelection(marquee, marquee.end) : selected), [selected, marquee]);
  const carryRanks = useMemo(() => new Map(carry?.ids.map((id, index) => [id, index]) ?? []), [carry?.ids]);
  const topLayer = Object.values(positions).reduce((max, p) => Math.max(max, p.layer), layer) + 4;
  // One board context: ordinary and moving papers < pane < explicit review.
  // The pane stays mounted, so moving between review and chat never remounts it.
  const chatPaneLayer = topLayer + (chat?.ids.length ?? 0) + 4;
  return <section className="quote-notes-home" aria-label="Memories" data-chat={chatOpen || undefined} onKeyDown={event => {
    if (helpDialog.current?.open || event.defaultPrevented || event.nativeEvent.isComposing || event.key !== "Escape" || panel || (!chatOpen && !focus)) return;
    event.preventDefault(); event.stopPropagation(); if (focus) cancelViewing(); else closeChat();
  }}>
    <div className="quote-notes-home__viewport" ref={canvas} onScroll={event => { if (focus && !chatOpen) setScrollTop(event.currentTarget.scrollTop); }}>
      <div ref={board} className="quote-notes-home__board" tabIndex={-1} style={{ height: boardHeight, "--palace-pane-layer": chatPaneLayer } as CSSProperties}
        aria-busy={(!notes && !error && !submitted && !dayReview) || searchRunning || dayReview && day.loading}
        data-selection-mode={!chatOpen && selectionMode && !grid || undefined} data-grid={!chatOpen && Boolean(grid) || undefined}
        onPointerDownCapture={beginSelection} onPointerMove={moveSelection} onPointerUp={event => finishSelection(event)}
        onPointerCancel={event => finishSelection(event, true)} onLostPointerCapture={event => finishSelection(event, true)}
        onClick={event => { if ((chatOpen || !selectionMode) && event.target === event.currentTarget) dismiss(pointAt(event.clientX, event.clientY), reviewProjectionKey !== null); }}>
        {width > 0 && height > 0 && renderedNotes.map(note => {
          const initial = positions[note.id]?.point;
          const active = focus?.id === note.id && (!chatOpen || !chatRanks.has(note.id));
          const chatRank = chatOpen ? chatRanks.get(note.id) : undefined;
          const carryRank = carryRanks.get(note.id);
          return <Note key={`${reviewProjectionKey ?? "palace"}:${note.textOnly ? "text" : "paper"}:${note.id}`} note={note}
            dimensions={note.textOnly ? undefined : previewSizes.get(note.id) ?? note.previewSize} onDimensions={onDimensions} initial={initial} maxEdge={noteEdge} canvasWidth={width}
            canvasHeight={height} viewportHeight={height} focusLevel={active ? focus?.level : undefined}
            focusDirection={active ? focus?.direction : undefined} focusY={active ? (chatOpen ? 0 : scrollTop) + height / 2 : undefined}
            dismissed={!chatOpen && !active && Boolean(departures[note.id])} under={!chatOpen && Boolean(departures[note.id]?.under)}
            sourceReturn={chatOpen ? undefined : departures[note.id]?.sourceReturn} gridMode={!chatOpen && Boolean(grid)} visible={chatRank !== undefined || visibleIDs.has(note.id) && (chatOpen || !grid || gridIDs.has(note.id))} gridSlot={chatOpen ? undefined : gridLayout.slots.get(note.id)}
            chatArea={chatOpen && chatRank === undefined ? chatLayout.notes : undefined} chatSlot={chatRank === undefined ? undefined : palaceChatStackSlot(chatLayout.stack, chatRank)}
            selected={!chatOpen && selectedIDs.has(note.id)} selectionMode={!chatOpen && selectionMode && !grid} initialRank={initialOrder.get(note.id) ?? 0}
            zIndex={chatRank !== undefined ? topLayer + 1 + chatRank : carryRank !== undefined ? topLayer + 2 + carryRank : active ? chatOpen ? chatPaneLayer + 1 : topLayer : noteLayer(note.id)} carried={carryRank} carryPoint={carryRank === undefined ? undefined : carry?.point} dragLayer={topLayer+2+(chatOpen ? chat?.ids.length ?? 0 : 0)} motion={motion} onGrab={retireDepartures} onActivate={activate} onPlace={place} schedulePreview={schedulePreview} />;
        })}
        {chatOpen && <div className="palace-chat-drop-target" aria-hidden="true" style={{ left: chatLayout.stack.left, top: chatLayout.stack.top, width: chatLayout.stack.right - chatLayout.stack.left, height: chatLayout.stack.bottom - chatLayout.stack.top }} />}
        {marqueeBounds && <div className="quote-notes-home__marquee" style={{ left: marqueeBounds.left, top: marqueeBounds.top, width: marqueeBounds.right-marqueeBounds.left, height: marqueeBounds.bottom-marqueeBounds.top }} />}
        {chatOpen ? null : submitted ?
          !searchRows?.length && <p className="quote-notes-home__empty">No matching quotes.</p>
          : dayReview ? day.loading ? <p className="quote-notes-home__empty" role="status">Loading quotes…</p>
            : day.error ? <button type="button" className="quote-notes-home__empty" onClick={day.retry}>Couldn’t load that day. Try again.</button>
            : !day.rows?.quotes.length && <p className="quote-notes-home__empty">No quotes that day.</p>
          : error ? <button type="button" className="quote-notes-home__empty" onClick={() => void previewOwner.refresh()}>Couldn’t load quotes. Try again.</button>
          : filtered?.length === 0 ? <p className="quote-notes-home__empty">{searchRunning ? "Searching…" : filterActive ? "No matching quote previews." : "No quote previews yet."}</p> : null}
        {draft.chat && <PalaceChatPane chat={draft.chat} layout={chatLayout.drawer} zIndex={chatPaneLayer} onAdopted={draft.onAdopted} onRemoved={draft.onRemoved} />}
        {retrieved.chat && <PalaceChatPane chat={retrieved.chat} layout={chatLayout.drawer} zIndex={chatPaneLayer} onAdopted={retrieved.onAdopted} onRemoved={retrieved.onRemoved} />}
      </div>
    </div>
    {createPortal(<>
      <SlidePanel kind="palace-calendar" mode={panel === "calendar" ? "open" : "closed"} onToggle={() => togglePanel("calendar")} onClose={() => closePanel("calendar")} height="content">
        <PanelSurface><QuoteCalendar open={panel === "calendar"} notes={notes ?? []} selected={date} onSelect={selectCalendarDay}
          conversations={day.rows?.conversations ?? EMPTY_DAY_CONVERSATIONS} loading={day.loading} error={day.error} onRetry={day.retry}
          activeId={retrieved.chat?.open && "target" in retrieved.chat.anchor ? retrieved.chat.anchor.target.conversationId : undefined}
          onConversation={conversation => openPalaceConversation({
            conversationId: conversation.id, workId: conversation.workId, workTitle: conversation.workTitle,
          }, "calendar")} /></PanelSurface>
      </SlidePanel>
      <SlidePanel kind="palace-search" icon={tagEditing ? changes.length ? "check" : "bookmark" : searchRunning ? "close" : "search"}
        label={tagEditing ? changes.length ? "Confirm tag changes" : "Tags" : searchAction}
        mode={panel === "search" ? "open" : "closed"}
        className={tagEditing && changes.length ? "palace-tag-pending" : searchRunning ? "palace-quote-search-running" : undefined}
        onToggle={() => {
          if (tagEditing && changes.length) void saveTag();
          else if (searchRunning) search.cancelRun();
          else if (search.consentOpen) search.dismissConsent();
          else if (canSubmitSearch) submitSearch();
          else togglePanel("search");
        }}
        onClose={() => closePanel("search")} height="content" strip={tagEditing ? !tagRows.length && !canCreateTag : !showNames && !search.result && !search.consentOpen && !search.error}>
        <PanelSurface as="form" onSubmit={event => {
          event.preventDefault();
          if (tagEditing) { if (changes.length) void saveTag(); return; }
          submitSearch();
        }}>
          <PanelHeader layout="search">
            <CollectionSearch ref={searchRef} aria-label={tagEditing ? "Find or create a tag"
              : date ? "Search quotes from the selected day" : "Search quotes and conversations"}
              placeholder={tagEditing ? "Find or create a tag" : date ? "Search quotes from this day" : "Search quotes and conversations"}
              value={tagEditing ? tag : query} autoComplete="off" maxLength={tagEditing ? 81 : undefined} disabled={savingTag}
              onValueChange={value => {
                if (tagEditing) { setTag(value); return; }
                search.clear();
                setQuery(value);
                setExactMatch(undefined);
              }} />
          </PanelHeader>
          {search.consentOpen && <SearchConsent anchor={searchRef} disclosure={search.disclosure}
            onApprove={search.approveConsent} onDismiss={search.dismissConsent} />}
          {showResults && search.error && <p className="palace-quote-results-empty" role="alert">{search.error}</p>}
          {showNames && <div className="palace-tags" aria-label={searchKind === "tag" ? "Hashtags" : searchKind === "author" ? "Authors" : "Works"}>{matchingNames.map(name => <button type="button" key={name} aria-pressed={exactMatch === name.toLocaleLowerCase()} onClick={() => { search.clear(); setQuery(`${searchPrefix}${name}${searchKind === "work" ? '"' : ""}`); setExactMatch(name.toLocaleLowerCase()); }}>{searchPrefix}{name}{searchKind === "work" ? '"' : ""}</button>)}</div>}
          {showResults && submitted && <>
            {submitted.degraded === "gemini-quota" && <p className="palace-quote-results-empty" role="status">
              {submitted.matches.length ? "Gemini’s quota was reached. Showing keyword results." : "Gemini’s quota was reached. No keyword matches."}
            </p>}
            {submitted.matches.length ?
            <div className="palace-tags palace-quote-results" role="group" aria-label="Search results">
              {submitted.matches.map(match => (
                <button type="button" key={match.kind === "quote" ? `quote-${match.id}` : `message-${match.messageId}`}
                  onClick={() => match.kind === "quote" ? reviewSearchHit(match.id) : openPalaceConversation(match, "search")}>
                  <span>{match.excerpt}</span>
                  <small className="palace-search-result-footer">
                    <AppIcon name={match.kind === "quote" ? "quotation" : "conversation"} size={14}
                      title={match.kind === "quote" ? "Quote" : "Message"} />
                    <span>{match.title}{match.kind === "quote"
                      ? match.pageNumber !== null && <span>, p. {match.pageNumber}</span>
                      : match.workTitle !== match.title && <> <cite>{match.workTitle}</cite></>}</span>
                  </small>
                </button>
              ))}
            </div> : !submitted.degraded && <p className="palace-quote-results-empty" role="status">{date ? "No matching quotes." : "No matches."}</p>}
          </>}
          {tagEditing && (tagRows.length > 0 || canCreateTag) && <div className="palace-tags palace-tags--editor" aria-label="Tags">{tagRows.map(name => {
            const key = tagKey(name), count = tagCounts.get(key) ?? 0;
            const staged = changes.find(change => tagKey(change.name) === key);
            const checked = staged?.present ?? (selected.length > 0 && count === selected.length);
            const mixed = !staged && count > 0 && count < selected.length;
            return <button type="button" key={key} disabled={!selected.length || savingTag} role="checkbox" aria-checked={mixed ? "mixed" : checked} onClick={() => toggleTag(name)}>
              <span>#{name}</span>{checked ? <AppIcon name="check" size={18} /> : mixed ? <span className="palace-tags__mixed">−</span> : null}
            </button>;
          })}{canCreateTag && <button type="button" disabled={!selected.length || savingTag} onClick={() => toggleTag(newTag)}>New Tag “{newTag}”</button>}</div>}
        </PanelSurface>
      </SlidePanel>
      {grid ? <BookmarkAnchor kind="palace-zoom"><BookmarkHandle kind="palace-zoom" isOpen={false}
        icon={gridZoomDirection === 1 ? "expand" : "collapse"} label={gridZoomDirection === 1 ? "Zoom In" : "Zoom Out"} onToggle={() => { if (chatOpen) closeChat(false); zoomGrid(); }} /></BookmarkAnchor>
        : <BookmarkAnchor kind="palace-selection"><BookmarkHandle kind="palace-selection" isOpen={selectionMode} icon={selectionMode ? "selection" : "selection-outline"} onToggle={() => { if (chatOpen) closeChat(false); toggleSelection(); }} /></BookmarkAnchor>}
    </>, document.body)}
    {selectionMode && tagError && <PanelIssue key={tagError} message={tagError} onDismiss={() => setTagError("")} />}
    <button type="button" className="quote-notes-home__close" aria-label={chatOpen ? "Close conversation" : grid ? "Return to stacks" : "Return to Home"} onClick={() => {
      if (chatOpen) { closeChat(); return; }
      if (!grid) { onClose(); return; }
      board.current?.focus({ preventScroll: true });
      closeGrid();
    }}><AppIcon name={chatOpen || grid ? "chevron-backward" : "close"} size={20} /></button>
    <button hidden={chatOpen} type="button" className="quote-notes-home__help" aria-label="Memory Palace shortcuts" aria-haspopup="dialog" onClick={() => helpDialog.current?.showModal()}><AppIcon name="question-mark" size={20} /></button>
    <dialog ref={helpDialog} className="quote-notes-help-dialog" aria-labelledby="palace-help-title"
      onClose={() => board.current?.focus({ preventScroll: true })}
      onCancel={event => { event.preventDefault(); closeHelp(); }}
      onClick={event => { if (event.target === event.currentTarget) closeHelp(); }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "Escape") { event.preventDefault(); closeHelp(); }
        if (event.metaKey && event.key.toLowerCase() === "k") event.preventDefault();
      }}>
      <div className="quote-notes-help-dialog__content">
        <header><h2 id="palace-help-title">Shortcuts</h2><PanelNavButton direction="close" autoFocus aria-label="Close shortcuts" onClick={closeHelp} /></header>
        {PALACE_SHORTCUTS.map(group => <section key={group.title} aria-label={group.title}>
          <h3>{group.title === "Review" ? "Place quote" : group.title}</h3>
          {group.rows.length > 0 && <dl className={group.title === "Selection" ? "palace-shortcuts__selection" : undefined}>{group.rows.map(([keys, action]) => {
            const hasGesture = keys.some(key => key.startsWith("-") || key.startsWith(" "));
            return <div key={action}><dt data-gesture={hasGesture || undefined}>{keys.map(key => {
              if (key.startsWith("-") || key.startsWith(" ")) return <span key={key} className="palace-shortcuts__gesture">{key}</span>;
              const modifier = key === "⌘" || key === "⌥" || key === "⇧";
              return <kbd key={key} className={modifier ? "palace-shortcuts__modifier" : key.length === 1 ? "palace-shortcuts__character" : undefined}>{key}</kbd>;
            })}</dt><dd>{action}</dd></div>;
          })}</dl>}
          {group.title === "Review" && <div className="palace-shortcuts__placement" role="group" aria-label="Quote placement shortcuts">
            {PLACEMENT_KEYS.map(([key, destination]) => <div key={key} className={`palace-shortcuts__position palace-shortcuts__position--${key.toLowerCase()}`}>
              <kbd className={key.length === 1 ? "palace-shortcuts__character" : undefined} aria-label={`${key}: ${destination}`}>{key}</kbd><span>{destination}</span>
            </div>)}
          </div>}
        </section>)}
      </div>
    </dialog>
  </section>;
}
