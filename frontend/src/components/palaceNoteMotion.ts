export type MotionPoint = { x: number; y: number };
export type MotionBounds = { left: number; top: number; right: number; bottom: number };
type Sample = MotionPoint & { time: number };

const DRAG = 2.8; // exponential velocity loss per second
const RESTITUTION = .72;
const MAX_SPEED = 2600;
const REST_SPEED = 16;
const SAMPLE_WINDOW = 100;

export function sampleMotion(samples: Sample[], point: MotionPoint, time: number) {
  samples.push({ ...point, time });
  while (samples.length > 2 && samples[1].time < time - SAMPLE_WINDOW) samples.shift();
}

export function releaseVelocity(samples: readonly Sample[], time: number): MotionPoint {
  const last = samples.at(-1);
  if (!last || time - last.time > 90) return { x: 0, y: 0 };
  const first = samples.find(sample => sample.time >= last.time - SAMPLE_WINDOW) ?? last;
  const seconds = (last.time - first.time) / 1000;
  if (seconds < .008) return { x: 0, y: 0 };
  const x = (last.x - first.x) / seconds, y = (last.y - first.y) / seconds;
  const speed = Math.hypot(x, y);
  const cap = speed > MAX_SPEED ? MAX_SPEED / speed : 1;
  // A brief hold before release should not inherit the preceding swipe.
  const freshness = Math.exp(-Math.max(0, time - last.time - 20) / 35);
  return { x: x * cap * freshness, y: y * cap * freshness };
}

export function motionBounds(width: number, height: number, halfWidth: number, halfHeight: number): MotionBounds {
  const x = Math.min(width / 2, halfWidth), y = Math.min(height / 2, halfHeight);
  return { left: x, right: width - x, top: y, bottom: height - y };
}
export function containMotion(point: MotionPoint, bounds: MotionBounds): MotionPoint {
  const clampAxis = (value: number, low: number, high: number) => high < low ? (low + high) / 2 : Math.min(high, Math.max(low, value));
  return { x: clampAxis(point.x, bounds.left, bounds.right), y: clampAxis(point.y, bounds.top, bounds.bottom) };
}

// Reflect the overshoot, not just the velocity. A bounded integration step
// prevents a fast throw crossing both walls in one display frame.
function axis(value: number, velocity: number, low: number, high: number, seconds: number): [number, number] {
  if (high <= low) return [(low + high) / 2, 0];
  value = Math.min(high, Math.max(low, value));
  const decay = Math.exp(-DRAG * seconds);
  let next = value + velocity * (1 - decay) / DRAG;
  velocity *= decay;
  for (let i = 0; i < 8 && (next < low || next > high); i++) {
    if (next < low) { next = low + (low - next) * RESTITUTION; velocity = Math.abs(velocity) * RESTITUTION; }
    else { next = high - (next - high) * RESTITUTION; velocity = -Math.abs(velocity) * RESTITUTION; }
  }
  return [Math.min(high, Math.max(low, next)), velocity];
}

type Flight = {
  point: MotionPoint; velocity: MotionPoint; bounds: () => MotionBounds;
  paint: (point: MotionPoint) => void; settle: (point: MotionPoint, natural: boolean) => void;
};

// One display clock per Palace. It touches only the moving DOM surfaces;
// React receives the final position once, not every integration step.
export function createPalaceNoteMotion() {
  const flights = new Map<number | "selection", Flight>();
  let frame = 0, previous = 0;
  function haltClock() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0; previous = 0;
  }
  function take(id: number | "selection") {
    const flight = flights.get(id);
    flights.delete(id);
    if (!flights.size) haltClock();
    return flight?.point;
  }
  function tick(time: number) {
    frame = 0;
    const remaining = Math.min(.05, Math.max(0, (time - previous) / 1000));
    previous = time;
    for (const [id, flight] of [...flights]) {
      if (flights.get(id) !== flight) continue;
      const bounds = flight.bounds();
      let dt = remaining;
      while (dt > 0) {
        const step = Math.min(dt, 1 / 120); dt -= step;
        const [x, vx] = axis(flight.point.x, flight.velocity.x, bounds.left, bounds.right, step);
        const [y, vy] = axis(flight.point.y, flight.velocity.y, bounds.top, bounds.bottom, step);
        flight.point = { x, y }; flight.velocity = { x: vx, y: vy };
      }
      flight.paint(flight.point);
      if (Math.hypot(flight.velocity.x, flight.velocity.y) < REST_SPEED) {
        flights.delete(id); flight.settle(flight.point, true);
      }
    }
    if (flights.size && !frame) frame = requestAnimationFrame(tick);
    else if (!flights.size) haltClock();
  }
  return {
    take,
    launch(id: number | "selection", flight: Flight) {
      take(id);
      if (Math.hypot(flight.velocity.x, flight.velocity.y) < REST_SPEED || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
      flight.point = containMotion(flight.point, flight.bounds());
      flights.set(id, flight); flight.paint(flight.point);
      if (!frame) { previous = performance.now(); frame = requestAnimationFrame(tick); }
      return true;
    },
    settleAll() {
      const active = [...flights.values()]; flights.clear(); haltClock();
      for (const flight of active) flight.settle(flight.point, true);
    },
    dispose() { flights.clear(); haltClock(); },
  };
}
export type PalaceNoteMotion = ReturnType<typeof createPalaceNoteMotion>;
