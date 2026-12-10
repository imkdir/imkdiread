// Travel is measured in whole-spread widths, time in seconds. The upright
// leaf (progress .5) is an unstable equilibrium; either flat leaf is stable.
export const PAGE_CURL_STEP = 1 / 120;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export interface PageCurlMotion {
  progress: number;
  velocity: number;
  vertical: number;
  verticalVelocity: number;
  landing?: boolean;
}

export function createPageCurlMotion(distance: number, width: number, velocity: number,
  vertical: number, height: number, verticalVelocity: number): PageCurlMotion {
  return {
    progress: clamp(distance / (2 * width), 0, 1),
    // Pointer velocities are CSS pixels/ms. Bound extreme samples, not their sign.
    velocity: clamp(velocity * 1000 / (2 * width), -1.8, 1.8),
    vertical: vertical / height,
    verticalVelocity: clamp(verticalVelocity * 1000 / height, -2, 2),
  };
}

export function advancePageCurlMotion(motion: PageCurlMotion) {
  if (motion.landing !== undefined) return;
  const side = 2 * motion.progress - 1;
  // Gravity changes sign at the spine. Increasing damping near the flat
  // positions dissipates energy into the page stack instead of overshooting.
  let gravity = 3.6 * Math.sin(Math.PI * side);
  if (Math.abs(side) < .004 && Math.abs(motion.velocity) < .025) {
    // A perfectly balanced leaf has no preferred side; bias it very slightly.
    gravity = (side < 0 ? -1 : 1) * .12;
  }
  const damping = 2.5 + 7 * side * side;
  motion.velocity += (gravity - damping * motion.velocity) * PAGE_CURL_STEP;
  motion.progress += motion.velocity * PAGE_CURL_STEP;

  // Independently relax the corner's vertical displacement without dropping
  // its release velocity or changing the horizontal landing decision.
  motion.verticalVelocity += (-36 * motion.vertical - 12 * motion.verticalVelocity) * PAGE_CURL_STEP;
  motion.vertical += motion.verticalVelocity * PAGE_CURL_STEP;

  const atRest = Math.abs(motion.velocity) < .025;
  if (motion.progress <= 0 || (motion.progress < .0015 && atRest)) {
    motion.progress = 0; motion.velocity = 0; motion.landing = false;
  } else if (motion.progress >= 1 || (motion.progress > .9985 && atRest)) {
    motion.progress = 1; motion.velocity = 0; motion.landing = true;
  }
}

// Reduced motion and missing textures use the same landing decision without
// displaying the intermediate frames. Advance a copy, not the live gesture.
export function pageCurlLanding(initial: PageCurlMotion): boolean {
  const motion = { ...initial };
  for (let i = 0; i < 1200 && motion.landing === undefined; i++) advancePageCurlMotion(motion);
  return motion.landing ?? motion.progress >= .5;
}
