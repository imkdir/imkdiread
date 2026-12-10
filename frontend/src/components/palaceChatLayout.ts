import { containMotion, type MotionBounds, type MotionPoint } from "./palaceNoteMotion";

// Transient projection only: neither the chat stack nor its drop target changes
// a note's resting placement in the Memory Palace.
export type PalaceChatBounds = { left: number; top: number; right: number; bottom: number };
export function palaceChatLayout(width: number, height: number) {
  const margin = 14;
  const right = Math.max(margin + 1, width - margin);
  const bottom = Math.max(margin + 1, height - margin);
  const stackWidth = Math.min(230, width * .34);
  const stackHeight = Math.min(170, height * .25);
  const stack = { left: Math.max(margin, right - stackWidth), top: margin, right, bottom: margin + stackHeight };
  // Center on both axes when possible. Reserve side rails on desktops;
  // smaller layouts use the clear space below the stack and back button.
  const railWidth = width - 2 * (stackWidth + margin + 12);
  const sideBySide = railWidth >= 440;
  const paneWidth = Math.max(1, Math.min(660, sideBySide ? railWidth : width - 2 * margin));
  const left = (width - paneWidth) / 2;
  const top = sideBySide ? Math.min(72, height * .12) : Math.min(bottom - 1, stack.bottom + 12);
  const centerVertically = sideBySide || (width >= 700 && height - 2 * top >= 300);
  const paneBottom = centerVertically ? Math.max(top + 1, height - top) : bottom;
  const pane = { left, top, right: left + paneWidth, bottom: paneBottom };
  const notes = { left: margin, top: Math.min(72, stack.bottom - 1),
    right: Math.max(margin + 1, (sideBySide ? pane.left : stack.left) - 10), bottom: sideBySide ? bottom : stack.bottom };
  return { stack, pane, notes };
}
export function palaceChatStackSlot(bounds: PalaceChatBounds, index: number) {
  const offset = Math.min(18, index * 3);
  const width = Math.max(1, bounds.right - bounds.left - 24);
  const height = Math.max(1, bounds.bottom - bounds.top - 24);
  return { point: { x: bounds.left + width / 2 + offset, y: bounds.top + height / 2 + offset }, width, height };
}

// A foreground conversation can obscure the resting artwork. Keep a card
// reachable, without treating the pane as an additional physical wall.
export function palaceChatRestPoint(point: MotionPoint, bounds: MotionBounds, pane?: PalaceChatBounds): MotionPoint {
  const landing = containMotion(point, bounds);
  if (!pane) return landing;
  const halfW = bounds.left, halfH = bounds.top;
  const covered = (p: MotionPoint) => pane.left <= p.x - halfW && pane.right >= p.x + halfW && pane.top <= p.y - halfH && pane.bottom >= p.y + halfH;
  if (!covered(landing)) return landing;
  const candidates = [
    { x: pane.left - halfW, y: landing.y }, { x: pane.right + halfW, y: landing.y },
    { x: landing.x, y: pane.top - halfH }, { x: landing.x, y: pane.bottom + halfH },
  ].map(candidate => containMotion(candidate, bounds)).filter(candidate => !covered(candidate));
  candidates.sort((a, b) => Math.hypot(a.x - landing.x, a.y - landing.y) - Math.hypot(b.x - landing.x, b.y - landing.y));
  return candidates[0] ?? landing;
}
