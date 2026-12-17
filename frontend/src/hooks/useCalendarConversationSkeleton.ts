import { useEffect, useLayoutEffect, useReducer } from "react";

export const CALENDAR_SKELETON_CYCLE_MS = 480;

type Clock = { day: string; visible: boolean; loading: boolean; queued: boolean; lap: number };
type Event = { type: "request"; day: string; loading: boolean } | { type: "lap"; lap: number };
const INITIAL: Clock = { day: "", visible: false, loading: false, queued: false, lap: 0 };

function advanceClock(clock: Clock, event: Event): Clock {
  if (event.type === "request") {
    if (!event.day) return { ...INITIAL, lap: clock.lap + 1 };
    return {
      day: event.day,
      visible: clock.visible || event.loading,
      loading: event.loading,
      // During a lap, coalesce switches to the newest request. Preserve the
      // current lap and reserve one complete pass for the new date.
      queued: clock.queued || clock.visible && event.loading && clock.day !== event.day,
      lap: clock.lap,
    };
  }
  if (!clock.visible || event.lap !== clock.lap) return clock;
  return { ...clock, visible: clock.loading || clock.queued, queued: false, lap: clock.lap + 1 };
}

export function useCalendarConversationSkeleton(day: string, loading: boolean) {
  const [clock, dispatch] = useReducer(advanceClock, INITIAL);
  useLayoutEffect(() => { dispatch({ type: "request", day, loading }); }, [day, loading]);
  const { visible, lap } = clock;
  useEffect(() => {
    if (!visible) return;
    // Hidden tabs and reduced motion may not emit animationiteration. Give
    // normal motion priority and use one token to deduplicate both signals.
    const fallback = window.setTimeout(() => dispatch({ type: "lap", lap }), CALENDAR_SKELETON_CYCLE_MS + 80);
    return () => window.clearTimeout(fallback);
  }, [visible, lap]);
  return { visible, onLap: () => dispatch({ type: "lap", lap }) };
}
