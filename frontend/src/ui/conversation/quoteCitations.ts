export interface QuoteCitationGroup {
  turn: number;
  key?: string;
  texts: string[];
}

export type QuoteCitationReference = { turn: number; card: number } | { key: string; card?: number };

export { quoteTurnKey } from "../../../../shared/knowledgeIdentity.mjs";

export interface QuoteCitationTarget {
  texts: string[];
  index: number;
  start: number;
  end: number;
}

// Cache only folded text, scoped to the lifetime of the original card array.
// Derive offsets only for matching cards; large passages need no character map.
const foldedCards = new WeakMap<string[], string[]>();
const foldExcerpt = (text: string) => text.replace(/\s+/gu, " ").replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
function folded(texts: string[]) {
  let value = foldedCards.get(texts);
  if (!value) {
    value = texts.map(foldExcerpt);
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

type FoldedRange = { start: number; end: number };
const ambiguous = Symbol("ambiguous citation");

function matchExcerpt(source: string, needle: string, fragments: string[]): FoldedRange | typeof ambiguous | null {
  // Prefer literal ellipses when they actually occur in the original passage.
  const literal = source.indexOf(needle);
  if (literal !== -1) {
    return source.indexOf(needle, literal + 1) !== -1
      ? ambiguous : { start: literal, end: literal + needle.length };
  }
  if (fragments.length < 2 || fragments.some(part => !part)) return null;
  const first = fragments[0];
  const last = fragments[fragments.length - 1];
  // Find the earliest non-overlapping ordered chain for a given beginning.
  // If this chain cannot complete, no later beginning can complete either.
  const endFrom = (start: number) => {
    let end = start + first.length;
    for (const part of fragments.slice(1)) {
      const at = source.indexOf(part, end);
      if (at < 0) return -1;
      end = at + part.length;
    }
    return end;
  };
  const start = source.indexOf(first);
  if (start < 0) return null;
  const end = endFrom(start);
  if (end < 0) return null;
  // A later ending or a second valid beginning identifies a different span.
  // Never choose arbitrarily between them, even for an explicit card reference.
  if (source.lastIndexOf(last) + last.length > end) return ambiguous;
  const next = source.indexOf(first, start + 1);
  if (next >= 0 && endFrom(next) >= 0) return ambiguous;
  return { start, end };
}

export function resolveQuoteCitation(excerpt: string, groups: readonly QuoteCitationGroup[], reference?: QuoteCitationReference): QuoteCitationTarget | null {
  const needle = foldExcerpt(excerpt).trim();
  if (!needle) return null;
  // A stable key must identify one group, even if duplicate input happens to
  // contain the excerpt in only one of the conflicting groups.
  if (reference && "key" in reference && groups.filter(group => group.key === reference.key).length !== 1) return null;
  const fragments = needle.split(/(?:\.{3,}|…+)/u).map(part => part.trim());
  const find = (card: number | undefined) => {
    let result: QuoteCitationTarget | null = null;
    for (const group of groups) {
      if (reference && ("key" in reference ? group.key !== reference.key : group.turn !== reference.turn)) continue;
      for (let index = 0; index < group.texts.length; index++) {
        if (card !== undefined && index !== card - 1) continue;
        const source = folded(group.texts)[index];
        const range = matchExcerpt(source, needle, fragments);
        if (!range) continue;
        if (range === ambiguous || result) return null;
        result = { texts: group.texts, index, ...originalRange(group.texts[index], range.start, range.end) };
      }
    }
    return result;
  };
  return find(reference?.card) ?? (reference?.card !== undefined ? find(undefined) : null);

}

export function quotationExcerpt(label: string) {
  const trimmed = label.trim();
  const pairs: Record<string, string> = { '"': '"', '“': '”', '＂': '＂' };
  return pairs[trimmed[0]] === trimmed.at(-1) && trimmed.length > 1 ? trimmed.slice(1, -1).trim() : trimmed;
}
