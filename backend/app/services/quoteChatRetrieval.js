const { recordChatDiagnostic } = require("./quoteChatDiagnostics");

// Retrieval is optional context, not a quotation source. Bound both search
// work and admitted verbatim replies; never call another provider for ranking.
const MAX_REPLY_BYTES = 24 * 1024;
const MAX_RETRIEVAL_BYTES = 32 * 1024;
const MAX_REPLIES = 3;
const MAX_SEARCH_REPLIES = 200;
const STOP = new Set("the a an and or of to in on at is are was were be been being for with from by as it its this that these those you your we our i me my he she they them their his her what which who when where why how do does did can could would should will shall have has had about into than then there here not also earlier previous before said say discussion discuss discussed conversation reply answer explain tell more remember recall please again turn turns".split(" "));
const normalize = text => String(text ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const tokens = text => new Set(normalize(text).split(/\s+/).filter(word => word.length > 2 && !STOP.has(word)));

function retrieveQuoteHistory(contents, checkpoint, question) {
  if (!checkpoint || !question?.trim()) return null;
  const query = String(question).slice(0, 8192);
  const terms = tokens(query);
  const explicit = new Set([...query.matchAll(/\bturn\s+(\d+)\b/gi)].map(match => Number(match[1])));
  const phrases = [...query.matchAll(/["“]([^"”\n]{8,160})["”]/g)].map(match => normalize(match[1])).filter(Boolean);
  const firstReply = /\bfirst (?:reply|answer|response)\b/i.test(query);
  if (!firstReply && !explicit.size && !phrases.length && terms.size < 2) return null;
  const pool = [];
  const recent = [];
  let eligibleCount = 0;
  let reader = null;
  for (let index = 0; index < checkpoint.covered_entries; index++) {
    const entry = contents[index];
    if (entry.role === "user") {
      reader = JSON.parse(entry.parts[0].text);
      continue;
    }
    if (entry.role !== "model" || !reader) continue;
    const reply = entry.parts[0].text;
    if (typeof reply !== "string" || Buffer.byteLength(reply) > MAX_REPLY_BYTES) continue;
    const item = { index, turn: reader.turn, turnKey: reader.turnKey, question: reader.instruction, reply };
    if (explicit.has(item.turn) || (firstReply && item.turn === 1)) pool.push(item);
    recent[eligibleCount++ % MAX_SEARCH_REPLIES] = item;
  }
  // Explicit turn references may reach beyond the bounded lexical scan.
  const explicitIndices = new Set(pool.map(item => item.index));
  const lexical = recent;
  const counts = new Map();
  for (const item of lexical) {
    item.words = tokens(`${String(item.question || "").slice(0,8192)} ${item.reply}`);
    for (const term of terms) if (item.words.has(term)) counts.set(term, (counts.get(term) || 0) + 1);
  }
  const ranked = lexical.flatMap(item => {
    if (explicitIndices.has(item.index)) return [];
    const shared = [...terms].filter(term => item.words.has(term));
    const exact = phrases.some(phrase => normalize(item.reply).includes(phrase));
    if (!exact && (shared.length < 2 || shared.length / Math.max(1, terms.size) < 0.25)) return [];
    const score = shared.reduce((sum, term) => sum + Math.log(1 + lexical.length / (counts.get(term) || 1)), 0);
    return [{ item, score: score + (exact ? 100 : 0) }];
  }).sort((a,b) => b.score - a.score || b.item.index - a.item.index);
  const selected = [];
  for (const item of [...pool, ...ranked.map(value => value.item)]) {
    if (selected.length >= MAX_REPLIES) break;
    const reply = { turn: item.turn, turnKey: item.turnKey, reply: item.reply };
    if (Buffer.byteLength(JSON.stringify({ retrievedDiscussion: [...selected, reply] })) > MAX_RETRIEVAL_BYTES) continue;
    selected.push(reply);
  }
  if (!selected.length) return null;
  selected.sort((a,b) => a.turn - b.turn);
  const text = JSON.stringify({ retrievedDiscussion: selected });
  recordChatDiagnostic("retrieval", { coveredEntries: checkpoint.covered_entries, candidates: lexical.length,
    retrievedReplies: selected.length, retrievedBytes: Buffer.byteLength(text) });
  return { role: "model", parts: [{ text }] };
}
module.exports = { retrieveQuoteHistory };
