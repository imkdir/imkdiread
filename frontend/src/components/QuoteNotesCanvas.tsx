import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { requestBody } from "../utils/APIClient";
import { AppIcon } from "./AppIcon";
import "./QuoteNotesCanvas.css";

type QuoteNote = { id: number; text: string; title: string; needsRecovery: boolean };
type ScheduleRecovery = (load: () => Promise<void>) => void;
type Point = { x: number; y: number };
const FALLBACK_HEIGHT = 238;
const GUTTER = 28;
const FOCUS_STEPS = [0, .55, 1] as const;
type Focus = { id: number; level: number };

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(low, value), Math.max(low, high));

function random(seed: number) {
  // Mix adjacent quote IDs before advancing the generator so newly created
  // notes don't start in correlated stripes.
  let value = Math.imul(seed ^ (seed >>> 16), 0x45d9f3b);
  value = Math.imul(value ^ (value >>> 16), 0x45d9f3b) >>> 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

type Artwork = { url: string; width: number; height: number };

// PNG dimensions are available before decoding the image, so the artwork and
// its drag bounds can enter the layout together, without a square intermediary.
async function pngSize(blob: Blob) {
  const header = new DataView(await blob.slice(0, 24).arrayBuffer());
  if (header.byteLength !== 24 || header.getUint32(0) !== 0x89504e47 ||
      header.getUint32(4) !== 0x0d0a1a0a || header.getUint32(12) !== 0x49484452) return undefined;
  const width = header.getUint32(16), height = header.getUint32(20);
  return width > 0 && height > 0 ? { width, height } : undefined;
}

// Best-candidate scattering in continuous space. A spatial bucket is only a
// neighbour lookup: no note is assigned a row, column, or slot.
function scatter(notes: QuoteNote[], width: number, height: number) {
  const points = new Map<number, Point>();
  const buckets = new Map<string, Point[]>();
  const cell = 180;
  const marginX = Math.min(145, width * .24);
  const marginY = Math.min(145, height * .24);
  const key = (x: number, y: number) => `${x}:${y}`;
  for (const note of notes) {
    const next = random(note.id * 313 + 11);
    let best: Point = { x: width / 2, y: height / 2 }, bestDistance = -1;
    for (let attempt = 0; attempt < 18; attempt++) {
      const point = { x: marginX + next() * Math.max(0, width - marginX * 2),
        y: marginY + next() * Math.max(0, height - marginY * 2) };
      const bx = Math.floor(point.x / cell), by = Math.floor(point.y / cell);
      let distance = cell * cell;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const other of buckets.get(key(bx + dx, by + dy)) ?? []) {
          distance = Math.min(distance, (point.x - other.x) ** 2 + (point.y - other.y) ** 2);
        }
      }
      if (distance > bestDistance) { best = point; bestDistance = distance; }
      if (distance === cell * cell) break;
    }
    points.set(note.id, best);
    const bucketKey = key(Math.floor(best.x / cell), Math.floor(best.y / cell));
    const bucket = buckets.get(bucketKey) ?? [];
    bucket.push(best); buckets.set(bucketKey, bucket);
  }
  return points;
}

const Note = memo(function Note({ note, initial, maxEdge, canvasWidth, canvasHeight, viewportHeight,
  focusLevel, focusY, dismissed, zIndex, dragLayer, onActivate, onPlace, scheduleRecovery }: {
  note: QuoteNote; initial: Point; maxEdge: number; canvasWidth: number; canvasHeight: number;
  viewportHeight: number; focusLevel?: number; focusY?: number; dismissed: boolean; zIndex: number; dragLayer: number;
  onActivate: (id: number) => void; onPlace: (id: number, point: Point) => void;
  scheduleRecovery: ScheduleRecovery;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [dragPosition, setDragPosition] = useState<Point>();
  const [artwork, setArtwork] = useState<Artwork>();
  const [visible, setVisible] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number; origin: Point; moved?: Point } | undefined>(undefined);
  const suppressClick = useRef(false);
  const pose = useMemo(() => {
    const next = random(note.id * 73 + 19);
    return { depth: .64 + next() * .43, rotation: (next() - .5) * 34,
      tiltX: (next() - .5) * 15, tiltY: (next() - .5) * 18,
      driftX: (next() - .5) * 20, driftY: (next() - .5) * 24,
      period: 13 + next() * 13, phase: -next() * 20 };
  }, [note.id]);
  const focused = focusLevel !== undefined;
  const dragging = dragPosition !== undefined;
  // Keep the actual image aspect ratio; only its spatial projection changes.
  const scale = artwork ? Math.min(1, maxEdge / Math.max(artwork.width, artwork.height)) : 1;
  const width = artwork ? artwork.width * scale : maxEdge;
  const height = artwork ? artwork.height * scale : Math.min(FALLBACK_HEIGHT, maxEdge);
  const ambientScale = Math.min(pose.depth, Math.max(1, canvasWidth - GUTTER) / width,
    Math.max(1, canvasHeight - GUTTER) / height,
    canvasWidth * .52 / width, viewportHeight * .48 / height);
  const bound = (point: Point): Point => {
    const marginX = Math.min(canvasWidth / 2, width * ambientScale / 2 + GUTTER / 2);
    const marginY = Math.min(canvasHeight / 2, height * ambientScale / 2 + GUTTER / 2);
    return { x: clamp(point.x, marginX, canvasWidth - marginX),
      y: clamp(point.y, marginY, canvasHeight - marginY) };
  };
  const position = bound(dragPosition ?? initial);
  const fit = Math.max(.01, Math.min(canvasWidth * .86 / width, viewportHeight * .83 / height));
  const firstFocusScale = Math.min(fit, Math.max(ambientScale * 1.12, fit * .62));
  const focusScale = firstFocusScale + (fit - firstFocusScale) * FOCUS_STEPS[focusLevel ?? 0];
  const center = focused ? { x: canvasWidth / 2, y: focusY ?? viewportHeight / 2 } : position;
  const projection = focused ? focusScale : ambientScale * (dragging ? 1.055 : 1);
  const rotation = focused || dragging ? 0 : pose.rotation;
  const tiltX = focused || dragging ? 0 : pose.tiltX;
  const tiltY = focused || dragging ? 0 : pose.tiltY;

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    setArtwork(undefined);
    let requested = false;
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.isIntersecting);
      if (!entry.isIntersecting || requested) return;
      requested = true;
      const load = async () => {
        if (controller.signal.aborted) return;
        await requestBody(`/api/quote-previews/${note.id}/image.png`, {
          signal: controller.signal, timeoutMs: note.needsRecovery ? 35000 : 10000,
        }, async response => {
          if (!response.ok || !response.headers.get("content-type")?.startsWith("image/png")) return undefined;
          return response.blob();
        }).then(async blob => {
          if (!blob || controller.signal.aborted) return;
          const size = await pngSize(blob);
          if (!size || controller.signal.aborted) return;
          objectUrl = URL.createObjectURL(blob);
          setArtwork({ url: objectUrl, ...size });
        }).catch(() => { /* the source quote remains visible if the artwork cannot be loaded */ });
      };
      if (note.needsRecovery) scheduleRecovery(load); else void load();
    }, { rootMargin: "160px" });
    observer.observe(node);
    return () => { observer.disconnect(); controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [note.id, note.needsRecovery, scheduleRecovery]);

  function start(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    suppressClick.current = false;
    if (focused) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, origin: position };
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    const dx = event.clientX - active.x, dy = event.clientY - active.y;
    if (!active.moved && Math.hypot(dx, dy) < 6) return;
    active.moved = bound({ x: active.origin.x + dx, y: active.origin.y + dy });
    suppressClick.current = true;
    setDragPosition(active.moved);
  }
  function finish(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    drag.current = undefined;
    if (active.moved) onPlace(note.id, active.moved);
    setDragPosition(undefined);
  }
  const style = {
    width, height, zIndex: dragging ? dragLayer : zIndex,
    transform: `translate3d(${center.x}px, ${center.y}px, 0) translate(-50%, -50%) perspective(1000px) rotateX(${tiltX}deg) rotateY(${tiltY}deg) rotateZ(${rotation}deg) scale(${projection})`,
    "--note-drift-x": `${pose.driftX}px`, "--note-drift-y": `${pose.driftY}px`,
    "--note-drift-period": `${pose.period}s`, "--note-drift-phase": `${pose.phase}s`,
  } as CSSProperties;
  return <button type="button" ref={ref} className="quote-note" data-dragging={dragging || undefined}
    data-focused={focused || undefined} data-dismissed={dismissed || undefined}
    data-floating={visible && !focused && !dragging || undefined} style={style}
    aria-label={`${note.title}: ${note.text}`} aria-pressed={focused}
    onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
    onClick={event => {
      if (event.detail !== 0 && suppressClick.current) { suppressClick.current = false; return; }
      onActivate(note.id);
    }}
    onKeyDown={event => {
      if (focused) return;
      const distance = event.shiftKey ? 36 : 12;
      const delta = event.key === "ArrowLeft" ? [-distance, 0] : event.key === "ArrowRight" ? [distance, 0]
        : event.key === "ArrowUp" ? [0, -distance] : event.key === "ArrowDown" ? [0, distance] : undefined;
      if (!delta) return;
      event.preventDefault(); event.stopPropagation();
      onPlace(note.id, bound({ x: position.x + delta[0], y: position.y + delta[1] }));
    }}>
    {artwork ? <img className="quote-note__image" src={artwork.url} alt="" draggable={false}
      onError={() => setArtwork(undefined)} /> :
      <span className="quote-note__fallback"><span>{note.text}</span><small>{note.title}</small></span>}
  </button>;
});

export function QuoteNotesCanvas({ onClose }: { onClose: () => void }) {
  const [notes, setNotes] = useState<QuoteNote[]>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const canvas = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState<Focus>();
  const [positions, setPositions] = useState<Record<number, Point>>({});
  const [dismissed, setDismissed] = useState<number>();
  const [scrollTop, setScrollTop] = useState(0);
  const [raised, setRaised] = useState<number>();
  const recoveryQueue = useRef<Promise<void>>(Promise.resolve());
  const scheduleRecovery = useMemo<ScheduleRecovery>(() => load => {
    // The legacy renderer is bounded. Recover one old preview at a time;
    // durable images bypass this queue entirely.
    recoveryQueue.current = recoveryQueue.current.then(load, load);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    void requestBody("/api/quote-previews", { signal: controller.signal }, async response => {
      if (!response.ok) throw new Error("Unable to load quotes");
      return await response.json() as { notes: QuoteNote[] };
    }).then(data => {
      if (controller.signal.aborted) return;
      setNotes(data.notes);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [attempt]);
  useEffect(() => {
    const node = canvas.current;
    if (!node) return;
    const observer = new ResizeObserver(() => { setWidth(node.clientWidth); setHeight(node.clientHeight); });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const noteEdge = Math.min(260, Math.max(1, width - GUTTER * 2));
  // Grow the field by area, never by rows. A small collection fills one
  // screen; a large one remains explorable instead of burying every note.
  const boardHeight = width > 0 ? Math.max(height, (notes?.length ?? 0) * 33000 / width) : height;
  const scatterPoints = useMemo(() => width > 0 && height > 0 && notes
    ? scatter(notes, width, boardHeight) : new Map<number, Point>(), [notes, width, height, boardHeight]);
  const place = useCallback((id: number, point: Point) => {
    setPositions(previous => ({ ...previous, [id]: point }));
    setRaised(id);
  }, []);
  const release = useCallback((id: number) => {
    const node = canvas.current;
    if (!node) return;
    // Eject toward a fresh random direction from the visible centre. Keep
    // the landing point inside the current field, not outside the collection.
    const angle = Math.random() * Math.PI * 2;
    const radius = .78 + Math.random() * .16;
    const point = { x: node.clientWidth / 2 + Math.cos(angle) * node.clientWidth / 2 * radius,
      y: node.scrollTop + node.clientHeight / 2 + Math.sin(angle) * node.clientHeight / 2 * radius };
    setPositions(previous => ({ ...previous, [id]: point }));
    setDismissed(id);
    setRaised(undefined);
  }, []);
  const activate = useCallback((id: number) => {
    if (focus?.id === id) {
      setFocus({ id, level: Math.min(focus.level + 1, FOCUS_STEPS.length - 1) });
      return;
    }
    if (focus) release(focus.id);
    setFocus({ id, level: 0 });
    setScrollTop(canvas.current?.scrollTop ?? 0);
  }, [focus, release]);
  const dismiss = useCallback(() => {
    if (!focus) return;
    release(focus.id);
    setFocus(undefined);
  }, [focus, release]);
  // Return a released note to its ambient depth once its flight settles.
  useEffect(() => {
    if (dismissed === undefined) return;
    const timer = window.setTimeout(() => setDismissed(undefined), 850);
    return () => window.clearTimeout(timer);
  }, [dismissed]);
  const depthOrder = useMemo(() => new Map((notes ?? []).map(note => ({ id: note.id,
    depth: random(note.id * 73 + 19)() })).sort((a, b) => a.depth - b.depth)
    .map((note, index) => [note.id, index + 1])), [notes]);
  const layer = notes?.length ?? 0;
  return <section className="quote-notes-home" aria-label="Quotes" onKeyDown={event => {
    if (event.key !== "Escape" || !focus) return;
    event.preventDefault(); event.stopPropagation(); dismiss();
  }}>
    <div className="quote-notes-home__viewport" ref={canvas} onScroll={event => { if (focus) setScrollTop(event.currentTarget.scrollTop); }}>
      <div className="quote-notes-home__board" style={{ height: boardHeight }} aria-busy={!notes && !error}
        onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
        {width > 0 && height > 0 && notes?.map(note => {
          const initial = positions[note.id] ?? scatterPoints.get(note.id);
          if (!initial) return null;
          const active = focus?.id === note.id;
          const zIndex = active ? layer + 4 : dismissed === note.id ? layer + 2 : raised === note.id ? layer + 1 : (depthOrder.get(note.id) ?? 1);
          return <Note key={note.id} note={note} initial={initial} maxEdge={noteEdge} canvasWidth={width}
            canvasHeight={boardHeight} viewportHeight={height} focusLevel={active ? focus?.level : undefined}
            focusY={active ? scrollTop + height / 2 : undefined} dismissed={!active && dismissed === note.id}
            zIndex={zIndex} dragLayer={layer + 3} onActivate={activate} onPlace={place} scheduleRecovery={scheduleRecovery} />;
        })}
        {error ? <button type="button" className="quote-notes-home__empty" onClick={() => setAttempt(value => value + 1)}>Couldn’t load quotes. Try again.</button>
          : notes?.length === 0 ? <p className="quote-notes-home__empty">No quote previews yet.</p> : null}
      </div>
    </div>
    <button type="button" className="quote-notes-home__close" aria-label="Return to Home" onClick={onClose}><AppIcon name="close" size={20} /></button>
  </section>;
}
