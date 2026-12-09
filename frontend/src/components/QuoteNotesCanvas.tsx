import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { requestBody } from "../utils/APIClient";
import { AppIcon } from "./AppIcon";
import "./QuoteNotesCanvas.css";

type QuoteNote = { id: number; text: string; title: string; needsRecovery: boolean };
type ScheduleRecovery = (load: () => Promise<void>) => void;
type Point = { x: number; y: number };
const FALLBACK_HEIGHT = 238;
const GUTTER = 28;
const clamp = (value: number, low: number, high: number) => Math.min(Math.max(low, value), Math.max(low, high));

function random(seed: number) {
  let value = seed >>> 0;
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

// Tear depth is measured in display pixels, not in a percentage of a note's
// aspect ratio. A wide excerpt and a tall one get equally fine edges.
function paperContour(id: number, width: number, height: number) {
  const next = random(id * 4099 + 97);
  const points: string[] = [];
  const maxDepth = Math.min(1.45, width / 12, height / 12);
  for (let side = 0; side < 4; side++) {
    const length = side % 2 === 0 ? width : height;
    const steps = Math.max(2, Math.ceil(length / 5));
    for (let i = 0; i <= steps; i++) {
      const along = i * length / steps;
      const depth = i === 0 || i === steps ? 0 : maxDepth * (.15 + next() * .85);
      const [x, y] = side === 0 ? [along, depth] : side === 1 ? [width - depth, along]
        : side === 2 ? [width - along, height - depth] : [depth, height - along];
      points.push(`${x.toFixed(2)}px ${y.toFixed(2)}px`);
    }
  }
  return `polygon(${points.join(",")})`;
}

function Note({ note, initial, maxEdge, canvasWidth, canvasHeight, index, raise, scheduleRecovery }: {
  note: QuoteNote; initial: Point; maxEdge: number; canvasWidth: number; canvasHeight: number;
  index: number; raise: () => number; scheduleRecovery: ScheduleRecovery;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
  const [z, setZ] = useState<number>();
  const [dragging, setDragging] = useState(false);
  const [artwork, setArtwork] = useState<Artwork>();
  const drag = useRef<{ id: number; x: number; y: number; origin: Point } | undefined>(undefined);
  const rotation = useMemo(() => (random(note.id * 73 + 19)() - .5) * 15, [note.id]);
  // Respect the original aspect ratio, with only a bounded display scale.
  const scale = artwork ? Math.min(1, maxEdge / Math.max(artwork.width, artwork.height)) : 1;
  const width = artwork ? artwork.width * scale : maxEdge;
  const height = artwork ? artwork.height * scale : Math.min(FALLBACK_HEIGHT, maxEdge);
  const contour = useMemo(() => paperContour(note.id, width, height), [note.id, width, height]);
  const position = {
    x: clamp(initial.x + offset.x, GUTTER / 2, canvasWidth - width - GUTTER / 2),
    y: clamp(initial.y + offset.y, GUTTER / 2, canvasHeight - height - GUTTER / 2),
  };

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    setArtwork(undefined);
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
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

  function moveTo(point: Point) {
    setOffset({
      x: clamp(point.x, GUTTER / 2, canvasWidth - width - GUTTER / 2) - initial.x,
      y: clamp(point.y, GUTTER / 2, canvasHeight - height - GUTTER / 2) - initial.y,
    });
  }
  function start(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, origin: position };
    setZ(raise());
    setDragging(true);
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    moveTo({ x: active.origin.x + event.clientX - active.x, y: active.origin.y + event.clientY - active.y });
  }
  function finish(event: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = undefined;
    setDragging(false);
  }
  return <button type="button" ref={ref} className="quote-note" data-dragging={dragging || undefined}
    style={{ left: position.x, top: position.y, width, height, zIndex: z ?? index + 1, rotate: `${rotation}deg` }}
    aria-label={`${note.title}: ${note.text}`} onPointerDown={start} onPointerMove={move}
    onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
    onFocus={() => setZ(raise())} onClick={() => setZ(raise())}
    onKeyDown={event => {
      const distance = event.shiftKey ? 36 : 12;
      const delta = event.key === "ArrowLeft" ? [-distance, 0] : event.key === "ArrowRight" ? [distance, 0]
        : event.key === "ArrowUp" ? [0, -distance] : event.key === "ArrowDown" ? [0, distance] : undefined;
      if (!delta) return;
      event.preventDefault(); event.stopPropagation();
      moveTo({ x: position.x + delta[0], y: position.y + delta[1] });
      setZ(raise());
    }}>
    {artwork ? <img className="quote-note__image" src={artwork.url} alt="" draggable={false}
      style={{ clipPath: contour }} onError={() => setArtwork(undefined)} /> :
      <span className="quote-note__fallback" style={{ clipPath: contour }}><span>{note.text}</span><small>{note.title}</small></span>}
  </button>;
}

export function QuoteNotesCanvas({ onClose }: { onClose: () => void }) {
  const [notes, setNotes] = useState<QuoteNote[]>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const canvas = useRef<HTMLDivElement>(null);
  const front = useRef(0);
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
      front.current = Math.max(front.current, data.notes.length);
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
  const columns = Math.max(1, Math.floor((width - GUTTER * 2) / (noteEdge * .79)));
  const strideX = columns > 1 ? (width - GUTTER * 2 - noteEdge) / (columns - 1) : 0;
  const rows = Math.ceil((notes?.length ?? 0) / columns);
  const boardHeight = Math.max(height, 88 + rows * 184 + noteEdge - 140);
  return <section className="quote-notes-home" aria-label="Quotes">
    <div className="quote-notes-home__viewport" ref={canvas}>
      <div className="quote-notes-home__board" style={{ minHeight: boardHeight }} aria-busy={!notes && !error}>
        {width > 0 && notes?.map((note, index) => {
          const next = random(note.id * 313 + 11);
          const column = index % columns;
          const row = Math.floor(index / columns);
          const initial = { x: (columns === 1 ? (width - noteEdge) / 2 : GUTTER + column * strideX) + (next() - .5) * 34,
            y: 70 + row * Math.max(184, (boardHeight - 70 - noteEdge - GUTTER) / Math.max(1, rows)) +
              next() * Math.max(42, rows === 1 ? (boardHeight - noteEdge - 100) * .65 : 42) };
          return <Note key={note.id} note={note} initial={initial} maxEdge={noteEdge} canvasWidth={width}
            canvasHeight={boardHeight} index={index} raise={() => ++front.current} scheduleRecovery={scheduleRecovery} />;
        })}
        {error ? <button type="button" className="quote-notes-home__empty" onClick={() => setAttempt(value => value + 1)}>Couldn’t load quotes. Try again.</button>
          : notes?.length === 0 ? <p className="quote-notes-home__empty">No quote previews yet.</p> : null}
      </div>
    </div>
    <button type="button" className="quote-notes-home__close" aria-label="Return to Home" onClick={onClose}><AppIcon name="close" size={20} /></button>
  </section>;
}
