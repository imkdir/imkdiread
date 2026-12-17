// Transient projection only: neither the chat stack nor its drop target changes
// a note's resting placement in the Memory Palace.
export type PalaceChatBounds = { left: number; top: number; right: number; bottom: number };
export function palaceChatLayout(width: number, height: number) {
  const margin = 14;
  // Keep the attachment stack clear of the permanent bookmark rail.
  const rail = 64;
  const right = Math.max(margin + 1, width - rail);
  const bottom = Math.max(margin + 1, height - margin);
  const stackWidth = Math.min(230, Math.max(1, width - rail - margin) * .34);
  const stackHeight = Math.min(170, height * .25);
  const stack = { left: Math.max(margin, right - stackWidth), top: margin, right, bottom: margin + stackHeight };
  const sideInset = width >= 440 ? rail : 16;
  const availableWidth = Math.max(1, width - sideInset - rail);
  const drawerWidth = Math.min(availableWidth, Math.max(440, Math.min(960, availableWidth * .84)));
  // The initial wide pane must leave the stack accessible. On a compact
  // viewport reserve the area above it rather than shrinking to a thin rail.
  const sideBySide = (width + sideInset - rail + drawerWidth) / 2 + 12 <= stack.left;
  const verticalInset = 16;
  const insets = { left: sideInset, right: rail, top: verticalInset, bottom: verticalInset };
  const openingFloor = sideBySide ? verticalInset : Math.max(verticalInset, stack.bottom + 12);
  const availableHeight = Math.max(1, height - openingFloor - insets.bottom);
  const defaultSize = { width: drawerWidth, height: Math.min(availableHeight, Math.max(360, Math.min(760, availableHeight * .82))) };
  // The attachment stack influences the opening position only. Movement
  // and resizing use identical clearance at the top and bottom.
  const defaultTop = openingFloor + Math.max(0, availableHeight - defaultSize.height) / 2;
  // Ordinary notes keep their whole-viewport physical coordinate space.
  const notes = { left: margin, top: margin, right: Math.max(margin + 1, width - margin), bottom };
  return { stack, notes, drawer: { insets, defaultSize, defaultTop } };
}

export function palaceChatStackSlot(bounds: PalaceChatBounds, index: number) {
  const offset = Math.min(18, index * 3);
  const width = Math.max(1, bounds.right - bounds.left - 24);
  const height = Math.max(1, bounds.bottom - bounds.top - 24);
  return { point: { x: bounds.left + width / 2 + offset, y: bounds.top + height / 2 + offset }, width, height };
}
