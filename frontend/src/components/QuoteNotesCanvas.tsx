import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { SlidePanel, PanelSurface, PanelHeader, PanelNavButton } from "../ui/panel";
import { requestBody } from "../utils/APIClient";
import { AppIcon } from "./AppIcon";
import { useNotePassageCurls } from "./useNotePassageCurls";
import "./QuoteNotesCanvas.css";

type QuoteNote = { id: number; text: string; title: string; needsRecovery: boolean; createdAt: string | null; tags: string[] };
type PalacePanel = "calendar" | "search" | "collect";
type ScheduleRecovery = (load: () => Promise<void>) => void;
type Point = { x: number; y: number };
const FALLBACK_HEIGHT = 238;
const GUTTER = 28;
const FOCUS_STEPS = [0, .55, 1] as const;
type Focus = { id: number; level: number; direction: 1 | -1 };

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
  focusLevel, focusDirection, focusY, dismissed, zIndex, dragLayer, onActivate, onPlace, scheduleRecovery }: {
  note: QuoteNote; initial: Point; maxEdge: number; canvasWidth: number; canvasHeight: number;
  viewportHeight: number; focusLevel?: number; focusDirection?: 1 | -1; focusY?: number; dismissed: boolean; zIndex: number; dragLayer: number;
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
    data-focused={focused || undefined} data-zoom-out={focused && focusLevel !== 0 && (focusDirection === -1 || focusLevel === FOCUS_STEPS.length - 1) || undefined} data-dismissed={dismissed || undefined}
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
    <span className="quote-note__curl" aria-hidden="true" />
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
  useNotePassageCurls(board);
  const [focus, setFocus] = useState<Focus>();
  const [scrollTop, setScrollTop] = useState(0);
  const [panel, setPanel] = useState<PalacePanel>();
  const [query, setQuery] = useState("");
  const [exactTag, setExactTag] = useState<string>();
  const [date, setDate] = useState("");
  const [collected, setCollected] = useState<number[]>([]);
  const [collectPop, setCollectPop] = useState(0);
  const [tag, setTag] = useState("");
  const [tagError, setTagError] = useState("");
  const [savingTag, setSavingTag] = useState(false);
  const savingTagRef = useRef(false);
  const tagRequest = useRef<AbortController | undefined>(undefined);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => () => tagRequest.current?.abort(), []);
  const closePanel = (kind: PalacePanel) => setPanel(current => current === kind ? undefined : current);
  const togglePanel = (kind: PalacePanel) => setPanel(current => current === kind ? undefined : kind);
  const collecting = panel === "collect";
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
    if (collecting) return collected.includes(note.id);
    if (date && quoteDate(note.createdAt) !== date) return false;
    if (!normalizedQuery && !exactTag) return true;
    if (tagQuery) return (note.tags ?? []).some(name => exactTag ? name.toLocaleLowerCase() === exactTag : name.toLocaleLowerCase().includes(normalizedQuery));
    const text = `${note.text} ${note.title}`.toLocaleLowerCase();
    return normalizedQuery.split(/\s+/).every(word => text.includes(word));
  }), [notes, collecting, collected, date, normalizedQuery, exactTag, tagQuery]);
  const filterActive = collecting || Boolean(date || normalizedQuery || exactTag);
  const filterKey = filterActive ? JSON.stringify(collecting ? ["collect"] : [date, normalizedQuery, exactTag, tagQuery]) : "all";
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
    if (!name || savingTagRef.current || !collected.length) return;
    const ids = [...collected];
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
  function toggleCollect() {
    if (collecting) { closePanel("collect"); return; }
    if (focus) {
      if (!collected.includes(focus.id) && collected.length >= 1000) {
        setTagError("The collection can contain up to 1,000 quotes.");
        return;
      }
      if (!collected.includes(focus.id)) {
        setCollected(current => current.includes(focus.id) || current.length >= 1000 ? current : [...current, focus.id]);
      }
      setCollectPop(value => value + 1);
      return;
    }
    setPanel("collect");
  }
  const [positions, setPositions] = useState<Record<string, Point>>({});
  const [dismissed, setDismissed] = useState<number>();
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
  const boardHeight = width > 0 ? Math.max(height, (filtered?.length ?? 0) * 33000 / width) : height;
  const scatterPoints = useMemo(() => width > 0 && height > 0 && filtered
    ? scatter(filtered, width, boardHeight) : new Map<number, Point>(), [filtered, width, height, boardHeight]);
  const place = useCallback((id: number, point: Point) => {
    setPositions(previous => ({ ...previous, [`${filterKey}:${id}`]: point }));
    setRaised(id);
  }, [filterKey]);
  const release = useCallback((id: number) => {
    const node = canvas.current;
    if (!node) return;
    // Eject toward a fresh random direction from the visible centre. Keep
    // the landing point inside the current field, not outside the collection.
    const angle = Math.random() * Math.PI * 2;
    const radius = .78 + Math.random() * .16;
    const point = { x: node.clientWidth / 2 + Math.cos(angle) * node.clientWidth / 2 * radius,
      y: node.scrollTop + node.clientHeight / 2 + Math.sin(angle) * node.clientHeight / 2 * radius };
    setPositions(previous => ({ ...previous, [`${filterKey}:${id}`]: point }));
    setDismissed(id);
    setRaised(undefined);
  }, [filterKey]);
  const activate = useCallback((id: number) => {
    if (focus?.id === id) {
      const direction = focus.level === FOCUS_STEPS.length - 1 ? -1 : focus.level === 0 ? 1 : focus.direction;
      setFocus({ id, level: focus.level + direction, direction });
      return;
    }
    if (focus) release(focus.id);
    setFocus({ id, level: 0, direction: 1 });
    setScrollTop(canvas.current?.scrollTop ?? 0);
  }, [focus, release]);
  const dismiss = useCallback(() => {
    if (!focus) return;
    release(focus.id);
    setFocus(undefined);
  }, [focus, release]);
  useEffect(() => {
    const openSearch = () => { setPanel("search"); searchRef.current?.focus({ preventScroll: true }); };
    const escape = () => { if (focus) dismiss(); else if (panel) setPanel(undefined); };
    window.addEventListener("palace-open-search", openSearch);
    window.addEventListener("palace-escape", escape);
    return () => { window.removeEventListener("palace-open-search", openSearch); window.removeEventListener("palace-escape", escape); };
  }, [focus, dismiss, panel]);
  // End the departure timing once its flight settles.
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
      <div ref={board} className="quote-notes-home__board" style={{ height: boardHeight }} aria-busy={!notes && !error}
        onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
        {width > 0 && height > 0 && filtered?.map(note => {
          const initial = positions[`${filterKey}:${note.id}`] ?? scatterPoints.get(note.id);
          if (!initial) return null;
          const active = focus?.id === note.id;
          const zIndex = active ? layer + 4 : raised === note.id ? layer + 1 : (depthOrder.get(note.id) ?? 1);
          return <Note key={note.id} note={note} initial={initial} maxEdge={noteEdge} canvasWidth={width}
            canvasHeight={boardHeight} viewportHeight={height} focusLevel={active ? focus?.level : undefined}
            focusDirection={active ? focus?.direction : undefined} focusY={active ? scrollTop + height / 2 : undefined} dismissed={!active && dismissed === note.id}
            zIndex={zIndex} dragLayer={layer + 3} onActivate={activate} onPlace={place} scheduleRecovery={scheduleRecovery} />;
        })}
        {error ? <button type="button" className="quote-notes-home__empty" onClick={() => setAttempt(value => value + 1)}>Couldn’t load quotes. Try again.</button>
          : filtered?.length === 0 ? <p className="quote-notes-home__empty">{collecting ? "No collected quotes yet." : filterActive ? "No matching quotes." : "No quote previews yet."}</p> : null}
      </div>
    </div>
    {createPortal(<>
      <SlidePanel kind="palace-calendar" mode={panel === "calendar" ? "open" : "closed"} onToggle={() => togglePanel("calendar")} onClose={() => closePanel("calendar")} height="content">
        <PanelSurface><QuoteCalendar notes={notes ?? []} selected={date} onSelect={setDate} /></PanelSurface>
      </SlidePanel>
      <SlidePanel kind="palace-search" mode={panel === "search" ? "open" : "closed"} onToggle={() => togglePanel("search")} onClose={() => closePanel("search")} height="content">
        <PanelSurface>
          <PanelHeader layout="search"><input ref={searchRef} className="reader-panel-search" type="search" aria-label="Search quotes" placeholder="Search quotes or #hashtag" value={query} onChange={event => { setQuery(event.target.value); setExactTag(undefined); }} /></PanelHeader>
          {tagQuery && <div className="palace-tags" aria-label="Hashtags">{hashtags.filter(name => !normalizedQuery || name.toLocaleLowerCase().includes(normalizedQuery)).map(name => <button type="button" key={name} aria-pressed={exactTag === name.toLocaleLowerCase()} onClick={() => { setQuery(`#${name}`); setExactTag(name.toLocaleLowerCase()); }}>#{name}</button>)}</div>}
        </PanelSurface>
      </SlidePanel>
      <SlidePanel kind="palace-collect" mode={collecting ? "open" : "closed"} onToggle={toggleCollect} onClose={() => closePanel("collect")} popToken={collectPop} label={`Collect${collected.length ? ` (${collected.length})` : ""}`} height="content">
        <PanelSurface as="form" onSubmit={event => { event.preventDefault(); void saveTag(); }}>
          <PanelHeader layout="search" trailing={<PanelNavButton direction="save" type="submit" title="Assign hashtag" loading={savingTag} disabled={!collected.length || !tag.trim().replace(/^#/, "").trim()} />}>
            <input className="reader-panel-search" aria-label="Hashtag for collected quotes" placeholder="Assign #hashtag" maxLength={81} value={tag} disabled={savingTag || !collected.length} onChange={event => setTag(event.target.value)} />
          </PanelHeader>
          {tagError && <p className="palace-tag-error" role="alert">{tagError}</p>}
        </PanelSurface>
      </SlidePanel>
    </>, document.body)}
    <button type="button" className="quote-notes-home__close" aria-label="Return to Home" onClick={onClose}><AppIcon name="close" size={20} /></button>
  </section>;
}
