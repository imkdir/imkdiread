const { MATCH_LIMIT } = require("./retrievalEmbedding");

// An exact name should not match inside a longer word. Do allow embedded
// phrases in writing systems whose words are not usually space-separated.
function literal(words, bounded = true) {
  const boundary = /[\p{L}\p{M}\p{N}]/u;
  const unspaced = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;
  const needsBoundary = char => boundary.test(char) && !unspaced.test(char);
  const start = bounded && needsBoundary([...words[0]][0]) ? "(?<![\\p{L}\\p{M}\\p{N}])" : "";
  const end = bounded && needsBoundary([...words.at(-1)].at(-1)) ? "(?![\\p{L}\\p{M}\\p{N}])" : "";
  const escaped = words.map(word => word.replace(/[.*+?^$|(){}[\]\\]/g, "\\$&"));
  return new RegExp(start + escaped.join("\\s+") + end, "iu");
}

// Compatibility forms (e.g. ﬁ) can change the excerpt's UTF-16 offset.
// Only walk graphemes when the matched source actually changed.
const graphemes = new Intl.Segmenter("und", { granularity: "grapheme" });
function sourceOffset(text, normalized, offset) {
  if (offset <= 0) return 0;
  if (text === normalized) return offset;
  let length = 0;
  for (const { segment, index } of graphemes.segment(text)) {
    length += segment.normalize("NFKC").length;
    if (length > offset) return index;
  }
  return 0;
}

const previewWords = new Intl.Segmenter("und", { granularity: "word" });
const PREVIEW_CONTEXT = 32;
const PREVIEW_LENGTH = 220;

function searchExcerpt(text, offset) {
  if (offset <= PREVIEW_CONTEXT && text.length <= PREVIEW_LENGTH) return text;
  const segments = previewWords.segment(text);
  const anchor = segments.containing(Math.min(offset, text.length - 1));
  const target = Math.max(0, anchor.index - PREVIEW_CONTEXT);
  const leading = segments.containing(target);
  // Move to a complete segment without dropping the matched word.
  const start = leading.index === target ? target :
    Math.min(leading.index + leading.segment.length, anchor.index);
  const trailing = segments.containing(start + PREVIEW_LENGTH);
  const end = trailing ? Math.max(trailing.index, anchor.index + anchor.segment.length) : text.length;
  return (start ? "… " : "") + text.slice(start, end).trim() + (end < text.length ? "…" : "");
}

function lexicalEvidence(query) {
  const normalized = query.normalize("NFKC").trim();
  const phrase = normalized.replace(/^(?:"([\s\S]+)"|“([\s\S]+)”)$/, "$1$2").trim() || normalized;
  if (!phrase) return () => null;
  const words = phrase.split(/\s+/);
  const exact = literal(words);
  const unique = [...new Set(words)];
  const terms = unique.map(term => literal([term]));
  const fragments = unique.map(term => literal([term], false));
  return (text, title = "") => {
    const body = text.normalize("NFKC");
    const heading = title.normalize("NFKC");
    const offset = body.search(exact);
    if (offset >= 0 || exact.test(heading)) return { strength: 3, offset: sourceOffset(text, body, offset) };
    if (terms.length > 1 && terms.every(term => term.test(body) || term.test(heading))) {
      return { strength: 2, offset: sourceOffset(text, body, body.search(terms[0])) };
    }
    // Keep keyless substring matches (such as a partial name), after full
    // terms. Search the normalized body for the snippet's actual offset.
    const anywhere = fragments[0];
    if (!fragments.every(term => term.test(body) || term.test(heading))) return null;
    return { strength: 1, offset: sourceOffset(text, body, body.search(anywhere)) };
  };
}

// Timestamp and canonical identity give stable cross-corpus ties. A local
// keyword hit is not penalized for lacking a Gemini similarity score.
const byRecent = (a, b) => b.recent - a.recent || b.id - a.id ||
  (a.key < b.key ? -1 : Number(a.key !== b.key));
const byMeaning = (a, b) => b.score - a.score || byRecent(a, b);
const byWords = (a, b) => b.strength - a.strength || byRecent(a, b);

function retain(list, hit, compare) {
  if (list.length === MATCH_LIMIT && compare(hit, list.at(-1)) >= 0) return;
  const index = list.findIndex(item => item.key === hit.key);
  if (index !== -1) {
    if (compare(hit, list[index]) >= 0) return;
    list.splice(index, 1);
  }
  list.push(hit);
  list.sort(compare);
  if (list.length > MATCH_LIMIT) list.pop();
}

function createHybridRanking(query) {
  const evidence = lexicalEvidence(query);
  const meaning = [];
  const words = [];

  // Both shortlists see every admitted source, even when a literal occurs
  // past the embedding prefix or outside the top 24 cosine scores.
  function add({ key, id, recent, score, text, title, project }) {
    const semantic = Number.isFinite(score);
    const lexical = evidence(text, title);
    if (!semantic && !lexical) return;
    const hit = { key, id, recent: recent ?? 0, score, strength: lexical?.strength ?? 0,
      project, text, offset: lexical?.offset ?? 0 };
    if (semantic) retain(meaning, hit, byMeaning);
    if (lexical) retain(words, hit, byWords);
  }

  // Alternate unique results rather than inventing a cosine bonus. An exact
  // phrase leads; scattered terms alone yield the first slot to meaning.
  // A shared thread opens at its exact message even if another reply scored higher.
  function matches() {
    const selected = new Map();
    const order = (words[0]?.strength === 3 ? [words, meaning] : [meaning, words]).map(list => list.slice());
    const anchors = new Map(words.filter(hit => hit.strength === 3).map(hit => [hit.key, hit]));
    while (selected.size < MATCH_LIMIT && order.some(list => list.length)) {
      for (const list of order) {
        while (list.length && selected.has(list[0].key)) list.shift();
        if (!list.length || selected.size === MATCH_LIMIT) continue;
        const hit = list.shift();
        selected.set(hit.key, anchors.get(hit.key) ?? hit);
      }
    }
    return [...selected.values()].map(({ project, text, offset }) => ({
      ...project(), excerpt: searchExcerpt(text, offset),
    }));
  }
  return { add, matches };
}

module.exports = { createHybridRanking };
