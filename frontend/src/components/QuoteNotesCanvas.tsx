import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { SlidePanel, BookmarkAnchor, BookmarkHandle, PanelSurface, PanelHeader, PanelNavButton } from "../ui/panel";
import { requestBody } from "../utils/APIClient";
import { AppIcon } from "./AppIcon";
import "./QuoteNotesCanvas.css";

type QuoteNote = { id: number; text: string; title: string; needsRecovery: boolean; createdAt: string | null; tags: string[] };
type PalacePanel = "calendar" | "search";
type SchedulePreview = (load: () => Promise<void>, recovery: boolean, priority: () => number) => void;
type Point = { x: number; y: number };
type Placement = { point: Point; stack: number; layer: number };
type Bounds = { left: number; top: number; right: number; bottom: number };
type Marquee = { start: Point; end: Point; pointerId: number; additive: boolean; hit?: number };
const intersects = (a: Bounds, b: Bounds) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const contains = (a: Bounds, b: Bounds) => a.left <= b.left && a.right >= b.right && a.top <= b.top && a.bottom >= b.bottom;
const footprint = (p: Point, w: number, h: number): Bounds => ({ left: p.x-w/2, right: p.x+w/2, top: p.y-h/2, bottom: p.y+h/2 });
const union = (a: Bounds, b: Bounds): Bounds => ({ left: Math.min(a.left,b.left), top: Math.min(a.top,b.top), right: Math.max(a.right,b.right), bottom: Math.max(a.bottom,b.bottom) });
const rectangle = (a: Point,b: Point): Bounds => ({ left: Math.min(a.x,b.x), top: Math.min(a.y,b.y), right: Math.max(a.x,b.x), bottom: Math.max(a.y,b.y) });
const FALLBACK_HEIGHT = 238;
const GUTTER = 28;
const FOCUS_STEPS = [0, .55, 1] as const;
type Focus = { id: number; level: number; direction: 1 | -1 };

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(low, value), Math.max(low, high));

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

// Bend only the departing sheet. Slices sample its actual image and converge
// back to its flat geometry; the papers at the destination never move.
function InwardCurl({ artwork, width, height }: { artwork: Artwork; width: number; height: number }) {
  const count = 12, size = width / count;
  let x = 0, z = 0;
  return <span className="quote-note__inward-curl" aria-hidden="true">{Array.from({ length: count }, (_, i) => {
    const angle = 1.25 * Math.pow((i + .5) / count, 1.5);
    const style = { width: size + .35, height, backgroundImage: `url(${JSON.stringify(artwork.url)})`,
      backgroundSize: `${width}px ${height}px`, backgroundPosition: `${-i * size}px 0`,
      "--slice-flat": `translate3d(${i * size}px,0,0)`,
      "--slice-bent": `translate3d(${x}px,0,${z}px) rotateY(${angle}rad)` } as CSSProperties;
    x += size * Math.cos(angle); z -= size * Math.sin(angle);
    return <span key={i} style={style} />;
  })}</span>;
}

const Note = memo(function Note({ note, initial, maxEdge, canvasWidth, canvasHeight, viewportHeight,
  focusLevel, focusDirection, focusY, dismissed, under, selected, selectionMode, initialRank, zIndex, dragLayer, onActivate, onPlace, schedulePreview }: {
  note: QuoteNote; initial?: Point; maxEdge: number; canvasWidth: number; canvasHeight: number;
  viewportHeight: number; focusLevel?: number; focusDirection?: 1 | -1; focusY?: number; dismissed: boolean; under: boolean; selected: boolean; selectionMode: boolean; initialRank: number; zIndex: number; dragLayer: number;
  onActivate: (id: number) => void; onPlace: (id: number, point: Point) => void;
  schedulePreview: SchedulePreview;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [dragPosition, setDragPosition] = useState<Point>();
  const [artwork, setArtwork] = useState<Artwork>();
  const drag = useRef<{ id: number; x: number; y: number; origin: Point; moved?: Point } | undefined>(undefined);
  const suppressClick = useRef(false);
  const focused = focusLevel !== undefined;
  const dragging = dragPosition !== undefined;
  // Keep the actual image aspect ratio; only its spatial projection changes.
  const scale = artwork ? Math.min(1, maxEdge / Math.max(artwork.width, artwork.height)) : 1;
  const width = artwork ? artwork.width * scale : maxEdge;
  const height = artwork ? artwork.height * scale : Math.min(FALLBACK_HEIGHT, maxEdge);
  const ambientScale = Math.min(.86, Math.max(1, canvasWidth - GUTTER) / width,
    Math.max(1, canvasHeight - GUTTER) / height,
    canvasWidth * .52 / width, viewportHeight * .48 / height);
  const bound = (point: Point): Point => {
    const marginX = Math.min(canvasWidth / 2, width * ambientScale / 2 + GUTTER / 2);
    const marginY = Math.min(canvasHeight / 2, height * ambientScale / 2 + GUTTER / 2);
    return { x: clamp(point.x, marginX, canvasWidth - marginX),
      y: clamp(point.y, marginY, canvasHeight - marginY) };
  };
  const offset = Math.min(12, initialRank * 1.5);
  const position = bound(dragPosition ?? initial ?? { x: GUTTER + width * ambientScale / 2 + offset, y: 84 + height * ambientScale / 2 + offset });
  const fit = Math.max(.01, Math.min(canvasWidth * .86 / width, viewportHeight * .83 / height));
  const firstFocusScale = Math.min(fit, Math.max(ambientScale * 1.12, fit * .62));
  const focusScale = firstFocusScale + (fit - firstFocusScale) * FOCUS_STEPS[focusLevel ?? 0];
  const center = focused ? { x: canvasWidth / 2, y: focusY ?? viewportHeight / 2 } : position;
  const projection = focused ? focusScale : ambientScale * (dragging ? 1.055 : 1);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    setArtwork(undefined);
    let requested = false;
    const observer = new IntersectionObserver(([entry]) => {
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
      schedulePreview(load, note.needsRecovery, () => controller.signal.aborted ? -1 : node.hasAttribute("data-focused") ? 2 : 1);
    }, { rootMargin: "160px" });
    observer.observe(node);
    return () => { observer.disconnect(); controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [note.id, note.needsRecovery, schedulePreview]);

  function start(event: PointerEvent<HTMLButtonElement>) {
    if (selectionMode || !event.isPrimary || event.button !== 0 || drag.current) return;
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
    transform: `translate3d(${center.x}px, ${center.y}px, 0) translate(-50%, -50%) scale(${projection})`,
  } as CSSProperties;
  return <button type="button" ref={ref} className="quote-note" data-dragging={dragging || undefined}
    data-focused={focused || undefined} data-zoom-out={focused && focusLevel !== 0 && (focusDirection === -1 || focusLevel === FOCUS_STEPS.length - 1) || undefined} data-dismissed={dismissed || undefined}
    data-under={under && !focused && !dragging || undefined} data-selected={selected || undefined}
    data-note-id={note.id} data-rest-x={position.x} data-rest-y={position.y} data-rest-width={width * ambientScale} data-rest-height={height * ambientScale} style={style}
    aria-label={`${note.title}: ${note.text}`} aria-pressed={selectionMode ? selected : focused}
    onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
    onClick={event => {
      if (event.detail !== 0 && suppressClick.current) { suppressClick.current = false; return; }
      if (!selectionMode || event.detail === 0) onActivate(note.id);
    }}
    onKeyDown={event => {
      if (focused || selectionMode) return;
      const distance = event.shiftKey ? 36 : 12;
      const delta = event.key === "ArrowLeft" ? [-distance, 0] : event.key === "ArrowRight" ? [distance, 0]
        : event.key === "ArrowUp" ? [0, -distance] : event.key === "ArrowDown" ? [0, distance] : undefined;
      if (!delta) return;
      event.preventDefault(); event.stopPropagation();
      onPlace(note.id, bound({ x: position.x + delta[0], y: position.y + delta[1] }));
    }}>
    {under && !focused && !dragging && artwork && <InwardCurl artwork={artwork} width={width} height={height} />}
    {artwork ? <img className="quote-note__image" src={artwork.url} alt="" draggable={false}
      onError={() => setArtwork(undefined)} /> :
      <span className="quote-note__fallback"><span>{note.text}</span><small>{note.title}</small></span>}
  </button>;
});

function dateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function quoteDate(value: string | null) {
  if (!value) return "";
  // SQLite CURRENT_TIMESTAMP is UTC. Keep the calendar in the reader's local day.
  const date = new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? value.replace(" ", "T") + "Z" : value);
  return Number.isNaN(date.getTime()) ? "" : dateKey(date);
}
function QuoteCalendar({ notes, selected, onSelect }: { notes: QuoteNote[]; selected: string; onSelect: (day: string) => void }) {
  const [month, setMonth] = useState(() => { const d = selected ? new Date(selected + "T12:00:00") : new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const note of notes) { const day = quoteDate(note.createdAt); if (day) map.set(day, (map.get(day) ?? 0) + 1); }
    return map;
  }, [notes]);
  const year = month.getFullYear(), m = month.getMonth();
  const start = new Date(year, m, 1).getDay();
  const total = new Date(year, m + 1, 0).getDate();
  const formatter = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
  return <div className="palace-calendar">
    <div className="palace-calendar__header">
      <button type="button" aria-label="Previous month" onClick={() => setMonth(new Date(year, m - 1, 1))}><AppIcon name="chevron-backward" size={18} /></button>
      <strong>{formatter.format(month)}</strong>
      <button type="button" aria-label="Next month" onClick={() => setMonth(new Date(year, m + 1, 1))}><AppIcon name="chevron-forward" size={18} /></button>
    </div>
    <div className="palace-calendar__grid">
      {Array.from({ length: 7 }, (_, i) => <span className="palace-calendar__weekday" key={`day-${i}`}>{new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(new Date(2024, 0, 7 + i))}</span>)}
      {Array.from({ length: start }, (_, i) => <span key={`blank-${i}`} />)}
      {Array.from({ length: total }, (_, i) => {
        const day = dateKey(new Date(year, m, i + 1)), count = counts.get(day) ?? 0;
        return <button type="button" key={day} disabled={!count} aria-label={`${day}, ${count} quotes`} aria-pressed={selected === day} data-has-quotes={count > 0 || undefined} onClick={() => onSelect(selected === day ? "" : day)}>{i + 1}</button>;
      })}
    </div>
    <button type="button" className="palace-calendar__all" onClick={() => onSelect("")} aria-pressed={!selected}>All dates</button>
  </div>;
}

export function QuoteNotesCanvas({ onClose }: { onClose: () => void }) {
  const [notes, setNotes] = useState<QuoteNote[]>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const canvas = useRef<HTMLDivElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState<Focus>();
  const [scrollTop, setScrollTop] = useState(0);
  const [panel, setPanel] = useState<PalacePanel>();
  const [query, setQuery] = useState("");
  const [exactTag, setExactTag] = useState<string>();
  const [date, setDate] = useState("");
  const [selectionMode, setSelectionMode] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [marquee, setMarquee] = useState<Marquee>();
  const gesture = useRef<Marquee | undefined>(undefined);
  const [tag, setTag] = useState("");
  const [tagError, setTagError] = useState("");
  const [savingTag, setSavingTag] = useState(false);
  const savingTagRef = useRef(false);
  const tagRequest = useRef<AbortController | undefined>(undefined);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => () => tagRequest.current?.abort(), []);
  const closePanel = (kind: PalacePanel) => setPanel(current => current === kind ? undefined : current);
  const togglePanel = (kind: PalacePanel) => setPanel(current => current === kind ? undefined : kind);
  const tagQuery = query.trim().startsWith("#");
  const normalizedQuery = query.trim().replace(/^#/, "").toLocaleLowerCase();
  const hashtags = useMemo(() => {
    const unique = new Map<string, string>();
    for (const note of notes ?? []) for (const name of note.tags ?? []) {
      const key = name.toLocaleLowerCase(); if (!unique.has(key)) unique.set(key, name);
    }
    return [...unique.values()].sort((a, b) => a.localeCompare(b));
  }, [notes]);
  const filtered = useMemo(() => notes?.filter(note => {
    if (date && quoteDate(note.createdAt) !== date) return false;
    if (!normalizedQuery && !exactTag) return true;
    if (tagQuery) return (note.tags ?? []).some(name => exactTag ? name.toLocaleLowerCase() === exactTag : name.toLocaleLowerCase().includes(normalizedQuery));
    const text = `${note.text} ${note.title}`.toLocaleLowerCase();
    return normalizedQuery.split(/\s+/).every(word => text.includes(word));
  }), [notes, date, normalizedQuery, exactTag, tagQuery]);
  const filterActive = Boolean(date || normalizedQuery || exactTag);
  const filterKey = filterActive ? JSON.stringify([date, normalizedQuery, exactTag, tagQuery]) : "all";
  useEffect(() => {
    if (canvas.current) canvas.current.scrollTop = 0;
    setScrollTop(0);
  }, [filterKey]);
  useEffect(() => {
    if (focus && filtered && !filtered.some(note => note.id === focus.id)) setFocus(undefined);
  }, [filtered, focus]);
  useEffect(() => {
    if (panel === "search") searchRef.current?.focus({ preventScroll: true });
  }, [panel]);
  async function saveTag() {
    const name = tag.trim().replace(/^#/, "").trim();
    if (!name || savingTagRef.current || !selected.length) return;
    if (selected.length > 1000) { setTagError("Select at most 1,000 quotes per hashtag assignment."); return; }
    const ids = [...selected];
    const controller = new AbortController();
    tagRequest.current = controller;
    savingTagRef.current = true; setSavingTag(true); setTagError("");
    try {
      const result = await requestBody("/api/quote-previews/tags", { method: "POST", signal: controller.signal,
        body: JSON.stringify({ ids, tag: name }) }, async response => {
        const data = await response.json() as { notes?: { id: number; tags: string[] }[]; error?: string };
        if (!response.ok || !data.notes) throw new Error(data.error ?? "Couldn’t save hashtag.");
        return data.notes;
      });
      if (controller.signal.aborted) return;
      const updated = new Map(result.map(row => [row.id, row.tags]));
      setNotes(current => current?.map(note => updated.has(note.id) ? { ...note, tags: updated.get(note.id)! } : note));
      setTag("");
    } catch (error) {
      if (!controller.signal.aborted) setTagError(error instanceof Error ? error.message : "Couldn’t save hashtag.");
    } finally {
      if (tagRequest.current === controller) { savingTagRef.current = false; setSavingTag(false); tagRequest.current = undefined; }
    }
  }
  const [positions, setPositions] = useState<Record<number, Placement>>({});
  const [departures, setDepartures] = useState<Record<number, { under: boolean; token: number }>>({});
  const departureTimers = useRef(new Map<number, number>());
  const nextDeparture = useRef(0);
  useEffect(() => () => { for (const timer of departureTimers.current.values()) window.clearTimeout(timer); }, []);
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
  const boardHeight = height;
  const initialOrder = useMemo(() => new Map((notes ?? []).map((note, i) => [note.id, i])), [notes]);
  const layer = notes?.length ?? 0;
  const noteLayer = (id: number) => positions[id]?.layer ?? layer - (initialOrder.get(id) ?? 0);
  const pointAt = (clientX: number, clientY: number): Point => {
    const rect = board.current?.getBoundingClientRect();
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
  };
  const readNotes = () => Array.from(board.current?.querySelectorAll<HTMLButtonElement>(".quote-note[data-note-id]") ?? []).map(node => {
    const id = Number(node.dataset.noteId);
    const w = Number(node.dataset.restWidth), h = Number(node.dataset.restHeight);
    const point = { x: Number(node.dataset.restX), y: Number(node.dataset.restY) };
    return { id, w, h, point, bounds: footprint(point, w, h), stack: positions[id]?.stack ?? 0, layer: noteLayer(id) };
  });
  function settle(id: number, target: Point, animate: boolean, leaving?: number) {
    const papers = readNotes(), moving = papers.find(paper => paper.id === id);
    if (!moving) return;
    const point = { x: clamp(target.x, moving.w / 2 + GUTTER/2, width-moving.w/2-GUTTER/2),
      y: clamp(target.y, moving.h / 2 + GUTTER/2, height-moving.h/2-GUTTER/2) };
    const landing = footprint(point, moving.w, moving.h);
    const groups = new Map<number, { bounds: Bounds; members: typeof papers }>();
    for (const paper of papers) {
      if (paper.id === id || paper.id === leaving) continue;
      const group = groups.get(paper.stack);
      if (group) { group.bounds = union(group.bounds, paper.bounds); group.members.push(paper); }
      else groups.set(paper.stack, { bounds: paper.bounds, members: [paper] });
    }
    const hitGroups = [...groups].filter(([, group]) => group.members.some(paper => intersects(landing, paper.bounds)));
    const covered = hitGroups.filter(([, group]) => contains(landing, group.bounds));
    const under = covered.length > 0;
    const stack = hitGroups.some(([groupID]) => groupID === 0) ? 0 : hitGroups[0]?.[0] ?? id;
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
    if (animate) {
      const token = ++nextDeparture.current;
      window.clearTimeout(departureTimers.current.get(id));
      setDepartures(previous => ({ ...previous, [id]: { under, token } }));
      departureTimers.current.set(id, window.setTimeout(() => {
        setDepartures(previous => { if (previous[id]?.token !== token) return previous; const next = { ...previous }; delete next[id]; return next; });
        departureTimers.current.delete(id);
      }, under ? 1240 : 850));
    }
  }
  function place(id: number, point: Point) { settle(id, point, false); }
  function activate(id: number) {
    if (selectionMode) { select([id], false); return; }
    if (focus?.id === id) {
      const direction = focus.level === FOCUS_STEPS.length - 1 ? -1 : focus.level === 0 ? 1 : focus.direction;
      setFocus({ id, level: focus.level + direction, direction }); return;
    }
    if (focus) {
      const target = readNotes().find(paper => paper.id === id)?.point;
      settle(focus.id, target ?? { x: width / 2, y: height / 2 }, true, id);
    }
    // Reopening a sheet interrupts any outstanding departure animation.
    window.clearTimeout(departureTimers.current.get(id)); departureTimers.current.delete(id);
    setDepartures(previous => { const next = { ...previous }; delete next[id]; return next; });
    setFocus({ id, level: 0, direction: 1 });
    setScrollTop(canvas.current?.scrollTop ?? 0);
  }
  function dismiss(point?: Point) {
    if (!focus) return;
    settle(focus.id, point ?? { x: width * .76, y: height * .76 }, true);
    setFocus(undefined);
  }
  function select(ids: number[], additive: boolean) {
    setTagError("");
    setSelected(previous => {
      if (!additive) return ids;
      const next = new Set(previous);
      for (const id of ids) { if (next.has(id)) next.delete(id); else next.add(id); }
      return [...next];
    });
  }
  const clearSelection = () => { setSelected([]); setTag(""); setTagError(""); };
  function toggleSelection() {
    if (selectionMode) { setSelectionMode(false); clearSelection(); setMarquee(undefined); gesture.current = undefined; return; }
    if (focus) dismiss();
    setSelectionMode(true);
  }
  useEffect(() => { if (selected.length) setPanel("search"); }, [selected]);
  useEffect(() => {
    const allowed = new Set(filtered?.map(note => note.id) ?? []);
    setSelected(previous => { const next = previous.filter(id => allowed.has(id)); return next.length === previous.length ? previous : next; });
  }, [filtered]);
  function beginSelection(event: PointerEvent<HTMLDivElement>) {
    if (!selectionMode || savingTag || !event.isPrimary || event.button !== 0 || gesture.current || (event.target as HTMLElement).closest(".quote-notes-home__empty")) return;
    const hit = (event.target as HTMLElement).closest<HTMLButtonElement>(".quote-note");
    const point = pointAt(event.clientX, event.clientY);
    const next = { start: point, end: point, pointerId: event.pointerId, additive: event.altKey, hit: hit ? Number(hit.dataset.noteId) : undefined };
    event.preventDefault(); event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = next; setMarquee(next);
  }
  function moveSelection(event: PointerEvent<HTMLDivElement>) {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const next = { ...active, end: pointAt(event.clientX, event.clientY) };
    gesture.current = next; setMarquee(next);
  }
  function finishSelection(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    gesture.current = undefined; setMarquee(undefined);
    if (cancelled) return;
    const end = pointAt(event.clientX, event.clientY);
    if (Math.hypot(end.x-active.start.x, end.y-active.start.y) < 5) {
      if (active.hit === undefined) clearSelection(); else select([active.hit], active.additive);
      return;
    }
    const bounds = rectangle(active.start, end);
    // Use settled sheet geometry, including covered sheets within a pile.
    select(readNotes().filter(paper => contains(bounds, paper.bounds)).map(paper => paper.id), active.additive);
  }
  useEffect(() => {
    const openSearch = () => { setPanel("search"); searchRef.current?.focus({ preventScroll: true }); };
    const escape = () => { if (focus) dismiss(); else if (selected.length) clearSelection(); else if (panel) setPanel(undefined); };
    window.addEventListener("palace-open-search", openSearch);
    window.addEventListener("palace-escape", escape);
    return () => { window.removeEventListener("palace-open-search", openSearch); window.removeEventListener("palace-escape", escape); };
  });
  const marqueeBounds = marquee ? rectangle(marquee.start, marquee.end) : undefined;
  const selectedIDs = useMemo(() => new Set(selected), [selected]);
  const topLayer = Object.values(positions).reduce((max, p) => Math.max(max, p.layer), layer) + 4;
  return <section className="quote-notes-home" aria-label="Quotes" onKeyDown={event => {
    if (event.key !== "Escape" || !focus) return;
    event.preventDefault(); event.stopPropagation(); dismiss();
  }}>
    <div className="quote-notes-home__viewport" ref={canvas} onScroll={event => { if (focus) setScrollTop(event.currentTarget.scrollTop); }}>
      <div ref={board} className="quote-notes-home__board" style={{ height: boardHeight }} aria-busy={!notes && !error}
        data-selection-mode={selectionMode || undefined}
        onPointerDownCapture={beginSelection} onPointerMove={moveSelection} onPointerUp={event => finishSelection(event)}
        onPointerCancel={event => finishSelection(event, true)} onLostPointerCapture={event => finishSelection(event, true)}
        onClick={event => { if (!selectionMode && event.target === event.currentTarget) dismiss(pointAt(event.clientX, event.clientY)); }}>
        {width > 0 && height > 0 && filtered?.map(note => {
          const initial = positions[note.id]?.point;
          const active = focus?.id === note.id;
          return <Note key={note.id} note={note} initial={initial} maxEdge={noteEdge} canvasWidth={width}
            canvasHeight={boardHeight} viewportHeight={height} focusLevel={active ? focus?.level : undefined}
            focusDirection={active ? focus?.direction : undefined} focusY={active ? scrollTop + height / 2 : undefined}
            dismissed={!active && Boolean(departures[note.id])} under={Boolean(departures[note.id]?.under)}
            selected={selectedIDs.has(note.id)} selectionMode={selectionMode} initialRank={initialOrder.get(note.id) ?? 0}
            zIndex={active ? topLayer : noteLayer(note.id)} dragLayer={topLayer+1} onActivate={activate} onPlace={place} schedulePreview={schedulePreview} />;
        })}
        {marqueeBounds && <div className="quote-notes-home__marquee" style={{ left: marqueeBounds.left, top: marqueeBounds.top, width: marqueeBounds.right-marqueeBounds.left, height: marqueeBounds.bottom-marqueeBounds.top }} />}
        {error ? <button type="button" className="quote-notes-home__empty" onClick={() => setAttempt(value => value + 1)}>Couldn’t load quotes. Try again.</button>
          : filtered?.length === 0 ? <p className="quote-notes-home__empty">{filterActive ? "No matching quotes." : "No quote previews yet."}</p> : null}
      </div>
    </div>
    {createPortal(<>
      <SlidePanel kind="palace-calendar" mode={panel === "calendar" ? "open" : "closed"} onToggle={() => togglePanel("calendar")} onClose={() => closePanel("calendar")} height="content">
        <PanelSurface><QuoteCalendar notes={notes ?? []} selected={date} onSelect={setDate} /></PanelSurface>
      </SlidePanel>
      <SlidePanel kind="palace-search" mode={panel === "search" ? "open" : "closed"} onToggle={() => togglePanel("search")} onClose={() => closePanel("search")} height="content">
        <PanelSurface as="form" onSubmit={event => { event.preventDefault(); if (selected.length) void saveTag(); }}>
          <PanelHeader layout="search" trailing={selected.length ? <PanelNavButton direction="save" type="submit" title="Assign hashtag to selected quotes" loading={savingTag} disabled={savingTag || !tag.trim().replace(/^#/, "").trim()} /> : undefined}>
            <input ref={searchRef} className="reader-panel-search" type="search" aria-label={selected.length ? "Hashtag for selected quotes" : "Search quotes"}
              placeholder={selected.length ? "Assign #hashtag" : "Search quotes or #hashtag"} value={selected.length ? tag : query}
              maxLength={selected.length ? 81 : undefined} disabled={Boolean(selected.length && savingTag)}
              onChange={event => { if (selected.length) setTag(event.target.value); else { setQuery(event.target.value); setExactTag(undefined); } }} />
          </PanelHeader>
          {!selected.length && tagQuery && <div className="palace-tags" aria-label="Hashtags">{hashtags.filter(name => !normalizedQuery || name.toLocaleLowerCase().includes(normalizedQuery)).map(name => <button type="button" key={name} aria-pressed={exactTag === name.toLocaleLowerCase()} onClick={() => { setQuery(`#${name}`); setExactTag(name.toLocaleLowerCase()); }}>#{name}</button>)}</div>}
          {selected.length > 0 && tagError && <p className="palace-tag-error" role="alert">{tagError}</p>}
        </PanelSurface>
      </SlidePanel>
      <BookmarkAnchor kind="palace-selection"><BookmarkHandle kind="palace-selection" isOpen={selectionMode} onToggle={toggleSelection} /></BookmarkAnchor>
    </>, document.body)}
    <button type="button" className="quote-notes-home__close" aria-label="Return to Home" onClick={onClose}><AppIcon name="close" size={20} /></button>
  </section>;
}
