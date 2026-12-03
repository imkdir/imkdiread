import { useState } from "react";
import { utcDay } from "../services/personalLibrary";
import type { ReadingDay } from "../services/profile";
import { PanelSection } from "../ui/panel";
import "./ReadingHeatmap.css";

const readingWeeks = 16;
const daysPerWeek = 7;
const shortMonths = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const heatmapArrowStep: Record<string, number> = {
  ArrowUp: -1, ArrowDown: 1, ArrowLeft: -daysPerWeek, ArrowRight: daysPerWeek,
};

export function ReadingHeatmap({ server, personal = {}, onSelectDay }: {
  server: ReadingDay[];
  personal?: Record<string, number>;
  onSelectDay: (day: string) => void;
}) {
  const [hoveredDay, setHoveredDay] = useState<number>();
  const [focusedDay, setFocusedDay] = useState<number>();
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
    const lines = [key, `· ${count} reading`, count === 1 ? "session" : "sessions"];
    const width = Math.max(...lines.map((line) => line.length));
    const row = Math.min(daysPerWeek - lines.length, Math.max(0, displayDay % daysPerWeek - 1));
    const availableColumns = readingWeeks - (row + lines.length - 1 > weekday ? 1 : 0);
    const column = Math.max(0, Math.min(availableColumns - width, Math.floor(displayDay / daysPerWeek) - Math.floor(width / 2)));
    lines.forEach((line, offset) => {
      Array.from(line).forEach((character, index) => {
        characters.set((column + index) * daysPerWeek + row + offset, character);
      });
    });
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
        className="personal-heatmap__grid"
        role="group"
        aria-label="Reading days"
        onPointerLeave={() => setHoveredDay(undefined)}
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
            data-current={index === displayDay || undefined}
            aria-label={key + " · " + count + (count === 1 ? " reading session" : " reading sessions")}
            tabIndex={index === (focusedDay ?? lastDay) ? 0 : -1}
            onPointerEnter={() => setHoveredDay(index)}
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
