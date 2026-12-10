// Transient projection only: neither the chat stack nor its drop target changes
// a note's resting placement in the Memory Palace.
export type PalaceChatBounds = { left: number; top: number; right: number; bottom: number };
export function palaceChatLayout(width: number, height: number) {
  const compact = width < 700;
  const margin = 14;
  const right = Math.max(margin + 1, width - margin);
  const bottom = Math.max(margin + 1, height - margin);
  const stackWidth = Math.min(230, width * .43);
  const stackHeight = Math.min(170, height * .28);
  const stack = { left: Math.max(margin, right - stackWidth), top: margin, right, bottom: margin + stackHeight };
  const pane = { left: compact ? margin : Math.max(width * .40, width - 620), top: Math.min(bottom - 1, stack.bottom + 12), right, bottom };
  const notes = { left: margin, top: Math.min(72, stack.bottom - 1), right: Math.max(margin + 1, (compact ? stack.left : pane.left) - 10), bottom: compact ? stack.bottom : bottom };
  return { stack, pane, notes };
}
export function palaceChatStackSlot(bounds: PalaceChatBounds, index: number) {
  const offset = Math.min(18, index * 3);
  const width = Math.max(1, bounds.right - bounds.left - 24);
  const height = Math.max(1, bounds.bottom - bounds.top - 24);
  return { point: { x: bounds.left + width / 2 + offset, y: bounds.top + height / 2 + offset }, width, height };
}
