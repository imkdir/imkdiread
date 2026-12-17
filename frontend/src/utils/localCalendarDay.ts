// Calculate the two local midnights independently: on days when a DST
// transition skips midnight, the next date still starts at its own midnight.
export function localCalendarDay(day: string) {
  const start = new Date(day + "T00:00:00");
  const end = new Date(day + "T12:00:00");
  end.setDate(end.getDate() + 1);
  end.setHours(0, 0, 0, 0);
  return { start: start.toISOString(), end: end.toISOString() };
}
