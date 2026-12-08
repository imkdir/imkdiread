const fs = require('node:fs');
const path = require('node:path');

const directory = path.join(__dirname, '../assets/wordnet-3.0');
const tables = ['noun.exc', 'verb.exc', 'adj.exc', 'adv.exc'];

// WordNet represents collocation spaces with underscores. Preserve hyphens
// and apostrophes: the local dictionary index remains the final authority.
const normalize = (word) => word.replace(/_/g, ' ');

function loadWordNetExceptions() {
  const result = new Map();
  // The original curated fallback remains available until the one-time vendor
  // step has run. Never treat a partially installed corpus as a full corpus.
  if (!fs.existsSync(directory)) return result;
  fs.accessSync(path.join(directory, 'LICENSE'), fs.constants.R_OK);
  for (const table of tables) {
    const rows = fs.readFileSync(path.join(directory, table), 'utf8').trim().split(/\r?\n/);
    for (const row of rows) {
      const [form, ...bases] = row.trim().split(/\s+/);
      if (!form || !bases.length) throw new Error(`Malformed WordNet exception in ${table}`);
      const key = normalize(form);
      const candidates = result.get(key) || new Set();
      for (const base of bases) {
        const lemma = normalize(base);
        if (lemma !== key) candidates.add(lemma);
      }
      if (candidates.size) result.set(key, candidates);
    }
  }
  return result;
}

module.exports = { loadWordNetExceptions };
