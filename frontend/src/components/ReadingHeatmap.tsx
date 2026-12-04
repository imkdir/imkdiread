import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { utcDay } from "../services/personalLibrary";
import type { ReadingDay } from "../services/profile";
import { PanelSection } from "../ui/panel";
import "./ReadingHeatmap.css";

const readingWeeks = 16;
const daysPerWeek = 7;
const shortMonths = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
type HeatmapAnimation = { kind: "wave" | "ripple" | "sweep" | "hover"; center?: number; phase: "a" | "b" };
const ambientPatterns = ["wave", "ripple", "sweep"] as const;
const heatmapArrowStep: Record<string, number> = {
  ArrowUp: -1, ArrowDown: 1, ArrowLeft: -daysPerWeek, ArrowRight: daysPerWeek,
};

export function ReadingHeatmap({ server, personal = {}, onSelectDay, active }: {
  active: boolean;
  server: ReadingDay[];
  personal?: Record<string, number>;
  onSelectDay: (day: string) => void;
}) {
  const [hoveredDay, setHoveredDay] = useState<number>();
  const [focusedDay, setFocusedDay] = useState<number>();
  const grid = useRef<HTMLDivElement>(null);
  const [pointerInside, setPointerInside] = useState(false);
  const interacting = pointerInside || focusedDay !== undefined;
  const [animation, setAnimation] = useState<HeatmapAnimation>();
  const animationRef = useRef<HeatmapAnimation | undefined>(undefined);
  const nextPattern = useRef(0);
  const phase = useRef<"a" | "b">("b");
  const lastHover = useRef<number | undefined>(undefined);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!active) {
      setPointerInside(false);
      setHoveredDay(undefined);
      setFocusedDay(undefined);
    }
  }, [active]);
  useEffect(() => {
    if (!active || !grid.current) { setVisible(false); return; }
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let inView = false;
    function reconcile() { setVisible(inView && !document.hidden && !motion.matches); }
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting && entry.intersectionRatio >= 0.5;
      reconcile();
    }, { threshold: 0.5 });
    observer.observe(grid.current);
    document.addEventListener("visibilitychange", reconcile);
    motion.addEventListener("change", reconcile);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", reconcile);
      motion.removeEventListener("change", reconcile);
    };
  }, [active]);

  const startAnimation = useCallback((kind: HeatmapAnimation["kind"], center?: number) => {
    if (animationRef.current) return;
    phase.current = phase.current === "a" ? "b" : "a";
    const run = { kind, center, phase: phase.current };
    animationRef.current = run;
    setAnimation(run);
  }, []);

  // Admission is independent of completion. Pointer movement changes only the
  // next requested center, never the CSS identity or delay of an active wave.
  useEffect(() => {
    if (!active) {
      animationRef.current = undefined;
      setAnimation(undefined);
      lastHover.current = undefined;
      return;
    }
    if (hoveredDay === undefined) lastHover.current = undefined;
    if (animationRef.current || !visible) return;
    if (hoveredDay !== undefined && hoveredDay !== lastHover.current) {
      lastHover.current = hoveredDay;
      startAnimation("hover", hoveredDay);
    }
  }, [active, visible, hoveredDay, animation, startAnimation]);

  useEffect(() => {
    if (!active || !visible || interacting) return;
    const timer = window.setInterval(() => {
      if (!animationRef.current) startAnimation(ambientPatterns[nextPattern.current++ % ambientPatterns.length]);
    }, 20000);
    return () => window.clearInterval(timer);
  }, [active, visible, interacting, startAnimation]);

  useEffect(() => {
    if (!animation || !active) return;
    // Include the farthest cell's delay; all cells reach their neutral end
    // frame before clearing the run. A later hover coalesces to the latest cell.
    const duration = animation.kind === "hover" ? 480 + Math.ceil(Math.hypot(15, 6) * 55) : 2100;
    const timer = window.setTimeout(() => {
      if (animationRef.current !== animation) return;
      animationRef.current = undefined;
      setAnimation(undefined);
    }, duration + 35);
    return () => window.clearTimeout(timer);
  }, [animation, active]);
  const totals = new Map(server.map(({ day, count }) => [day, count]));
  for (const [day, count] of Object.entries(personal)) {
    totals.set(day, (totals.get(day) ?? 0) + count);
  }

  const today = new Date();
  const weekday = (today.getUTCDay() + 6) % daysPerWeek;
  const first = new Date(today);
  first.setUTCDate(first.getUTCDate() - weekday - (readingWeeks - 1) * daysPerWeek);
  const lastDay = (readingWeeks - 1) * daysPerWeek + weekday;
  const monthMarkers: { column: number; label: string }[] = [];
  const days = Array.from({ length: readingWeeks * daysPerWeek }, (_, index) => {
    const date = new Date(first);
    date.setUTCDate(date.getUTCDate() + index);
    if (index <= lastDay && date.getUTCDate() === 1) {
      monthMarkers.push({
        column: Math.floor(index / daysPerWeek),
        label: shortMonths[date.getUTCMonth()],
      });
    }
    const key = utcDay(date);
    return { key, count: totals.get(key) ?? 0 };
  });
  const displayDay = hoveredDay ?? focusedDay;
  const characters = new Map<number, string>();

  if (displayDay !== undefined) {
    const { key, count } = days[displayDay];
    const row = displayDay % daysPerWeek;
    const dateRow = row > 0 ? row - 1 : row + 1;
    const availableColumns = readingWeeks - (dateRow > weekday ? 1 : 0);
    const column = Math.floor(displayDay / daysPerWeek);
    // Place the entire date on a neighboring row, never on the count row.
    const start = Math.max(0, Math.min(availableColumns - key.length, column - 4));
    Array.from(key).forEach((character, offset) => {
      characters.set((start + offset) * daysPerWeek + dateRow, character);
    });
    characters.set(displayDay, String(count));
  }

  return (
    <PanelSection className="personal-heatmap" aria-label="Reading activity">
      <div className="personal-heatmap__months" aria-hidden="true">
        {monthMarkers.map(({ column, label }) => (
          <span key={`${column}-${label}`} className="personal-heatmap__month" style={{ gridColumn: column + 1 }}>
            {label}
          </span>
        ))}
      </div>
      <div
        ref={grid}
        className="personal-heatmap__grid"
        data-animation={active && animation?.kind !== "hover" ? animation?.kind : undefined}
        data-hover-ripple={active && animation?.kind === "hover" ? animation.phase : undefined}
        role="group"
        aria-label="Reading days"
        onPointerEnter={(event) => { if (event.pointerType !== "touch") setPointerInside(true); }}
        onPointerLeave={() => { setPointerInside(false); setHoveredDay(undefined); }}
        onPointerCancel={() => { setPointerInside(false); setHoveredDay(undefined); }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocusedDay(undefined);
        }}
      >
        {days.map(({ key, count }, index) => index > lastDay ? (
          <span key={key} aria-hidden="true" onPointerEnter={() => setHoveredDay(undefined)} />
        ) : (
          <button
            type="button"
            key={key}
            className="personal-heatmap__day"
            data-level={Math.min(4, count)}
            data-day={index}
            style={animation ? { "--heatmap-delay": `${Math.round(animation.kind === "hover" && animation.center !== undefined
              ? Math.hypot(Math.floor(index / daysPerWeek) - Math.floor(animation.center / daysPerWeek),
                index % daysPerWeek - animation.center % daysPerWeek) * 55
              : animation.kind === "ripple"
                ? Math.hypot(Math.floor(index / daysPerWeek) - 7.5, index % daysPerWeek - 3) * 95
                : animation.kind === "sweep" ? (Math.floor(index / daysPerWeek) + index % daysPerWeek) * 48
                : Math.floor(index / daysPerWeek) * 70 + (index % daysPerWeek) * 25)}ms` } as CSSProperties : undefined}
            data-ripple-center={animation?.kind === "hover" && animation.center === index || undefined}
            data-current={index === displayDay || undefined}
            aria-label={key + " · " + count + (count === 1 ? " reading session" : " reading sessions")}
            tabIndex={index === (focusedDay ?? lastDay) ? 0 : -1}
            onPointerEnter={(event) => {
              if (event.pointerType === "touch") return;
              setHoveredDay(index);
            }}
            onFocus={() => setFocusedDay(index)}
            onClick={() => onSelectDay(key)}
            onKeyDown={(event) => {
              const step = heatmapArrowStep[event.key];
              if (!step) return;
              event.preventDefault();
              if ((step === -1 && index % daysPerWeek === 0) ||
                  (step === 1 && index % daysPerWeek === daysPerWeek - 1)) return;
              setHoveredDay(undefined);
              event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(
                `[data-day="${index + step}"]`,
              )?.focus();
            }}
          >
            <span aria-hidden="true">{characters.get(index)}</span>
          </button>
        ))}
      </div>
    </PanelSection>
  );
}
