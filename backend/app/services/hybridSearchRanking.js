const { MATCH_LIMIT } = require("./retrievalEmbedding");

// An exact name should not match inside a longer word. Do allow embedded
// phrases in writing systems whose words are not usually space-separated.
function literal(words) {
  const boundary = /[\p{L}\p{M}\p{N}]/u;
  const unspaced = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;
  const needsBoundary = char => boundary.test(char) && !unspaced.test(char);
  const start = needsBoundary([...words[0]][0]) ? "(?<![\\p{L}\\p{M}\\p{N}])" : "";
  const end = needsBoundary([...words.at(-1)].at(-1)) ? "(?![\\p{L}\\p{M}\\p{N}])" : "";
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

function lexicalEvidence(query) {
  const normalized = query.normalize("NFKC").trim();
  const phrase = normalized.replace(/^(?:"([\s\S]+)"|“([\s\S]+)”)$/, "$1$2").trim() || normalized;
  if (!phrase) return () => null;
  const words = phrase.split(/\s+/);
  const exact = literal(words);
  const terms = [...new Set(words)].map(term => literal([term]));
  return (text, title = "") => {
    const body = text.normalize("NFKC");
    const heading = title.normalize("NFKC");
    const offset = body.search(exact);
    if (offset >= 0 || exact.test(heading)) return { exact: true, offset: sourceOffset(text, body, offset) };
    if (terms.length < 2 || !terms.every(term => term.test(body) || term.test(heading))) return null;
    return { exact: false, offset: sourceOffset(text, body, body.search(terms[0])) };
  };
}

const byMeaning = (a, b) => b.score - a.score || b.tie - a.tie;
const byWords = (a, b) => Number(b.exact) - Number(a.exact) || byMeaning(a, b);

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
  function add({ key, tie, score, text, title, project }) {
    if (!Number.isFinite(score)) return;
    const lexical = evidence(text, title);
    const hit = { key, tie, score, exact: !!lexical?.exact, match: project(lexical?.offset ?? 0) };
    retain(meaning, hit, byMeaning);
    if (lexical) retain(words, hit, byWords);
  }

  // Alternate unique results rather than inventing a cosine bonus. An exact
  // phrase leads; scattered terms alone yield the first slot to meaning.
  // A shared thread opens at its exact message even if another reply scored higher.
  function matches() {
    const selected = new Map();
    const order = (words[0]?.exact ? [words, meaning] : [meaning, words]).map(list => list.slice());
    const anchors = new Map(words.filter(hit => hit.exact).map(hit => [hit.key, hit.match]));
    while (selected.size < MATCH_LIMIT && order.some(list => list.length)) {
      for (const list of order) {
        while (list.length && selected.has(list[0].key)) list.shift();
        if (!list.length || selected.size === MATCH_LIMIT) continue;
        const hit = list.shift();
        selected.set(hit.key, anchors.get(hit.key) ?? hit.match);
      }
    }
    return [...selected.values()];
  }
  return { add, matches };
}

module.exports = { createHybridRanking };
