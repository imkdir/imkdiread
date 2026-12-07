export interface QuoteCitationGroup {
  turn: number;
  texts: string[];
}

export interface QuoteCitationTarget {
  texts: string[];
  index: number;
  start: number;
  end: number;
}

// Cache only folded text, scoped to the lifetime of the original card array.
// Derive offsets only for matching cards; large passages need no character map.
const foldedCards = new WeakMap<string[], string[]>();
function folded(texts: string[]) {
  let value = foldedCards.get(texts);
  if (!value) {
    value = texts.map(text => text.replace(/\s+/gu, " "));
    foldedCards.set(texts, value);
  }
  return value;
}

function originalRange(text: string, start: number, end: number) {
  let removed = 0;
  let originalStart = start;
  let originalEnd = end;
  for (const match of text.matchAll(/\s+/gu)) {
    const at = match.index! - removed;
    if (at >= end) break;
    const delta = match[0].length - 1;
    if (at < start) originalStart += delta;
    originalEnd += delta;
    removed += delta;
  }
  return { start: originalStart, end: originalEnd };
}

export function resolveQuoteCitation(excerpt: string, groups: readonly QuoteCitationGroup[], reference?: { turn: number; card: number }): QuoteCitationTarget | null {
  const needle = excerpt.trim().replace(/\s+/gu, " ");
  if (!needle) return null;
  let result: QuoteCitationTarget | null = null;
  for (const group of groups) {
    if (reference && group.turn !== reference.turn) continue;
    for (let index = 0; index < group.texts.length; index++) {
      if (reference && index !== reference.card - 1) continue;
      const source = folded(group.texts)[index];
      const at = source.indexOf(needle);
      if (at < 0) continue;
      if (source.indexOf(needle, at + 1) !== -1 || result) return null;
      result = { texts: group.texts, index, ...originalRange(group.texts[index], at, at + needle.length) };
    }
  }
  return result;
}

export function quotationExcerpt(label: string) {
  const trimmed = label.trim();
  const pairs: Record<string, string> = { '"': '"', '“': '”', '＂': '＂' };
  return pairs[trimmed[0]] === trimmed.at(-1) && trimmed.length > 1 ? trimmed.slice(1, -1).trim() : trimmed;
}
