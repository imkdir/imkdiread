// English lookup fallback, not stemming: every candidate must match a real
// headword in the source's index. Never rewrite the user's search text.
// WordNet exceptions are loaded once; the curated forms supplement them.
const { loadWordNetExceptions } = require('./wordNetExceptions');
const exceptions = loadWordNetExceptions();
const irregularForms = {
  be: 'am is are was were been being', have: 'has had having', do: 'does did done doing',
  go: 'goes went gone', say: 'said', make: 'made', take: 'took taken', come: 'came',
  see: 'saw seen', get: 'got gotten', give: 'gave given', find: 'found', think: 'thought',
  know: 'knew known', tell: 'told', become: 'became', begin: 'began begun',
  leave: 'left', feel: 'felt', bring: 'brought', keep: 'kept', hold: 'held',
  write: 'wrote written', stand: 'stood', hear: 'heard', let: 'let', meet: 'met',
  run: 'ran running', pay: 'paid', sit: 'sat sitting', speak: 'spoke spoken',
  lie: 'lay lain lying', lay: 'laid laying', lead: 'led', read: 'read',
  grow: 'grew grown', lose: 'lost', fall: 'fell fallen', send: 'sent',
  build: 'built', understand: 'understood', draw: 'drew drawn', break: 'broke broken',
  spend: 'spent', cut: 'cut cutting', rise: 'rose risen', drive: 'drove driven',
  buy: 'bought', wear: 'wore worn', choose: 'chose chosen', eat: 'ate eaten',
  drink: 'drank drunk', catch: 'caught', teach: 'taught', fight: 'fought',
  seek: 'sought', sleep: 'slept', win: 'won', sell: 'sold', throw: 'threw thrown',
  fly: 'flew flown', dive: 'dove', swim: 'swam swum swimming', sing: 'sang sung',
  ring: 'rang rung', spring: 'sprang sprung', shrink: 'shrank shrunk shrunken',
  sink: 'sank sunk', steal: 'stole stolen', freeze: 'froze frozen',
  shake: 'shook shaken', wake: 'woke woken', arise: 'arose arisen',
  bear: 'bore borne born', beat: 'beaten', bite: 'bit bitten',
  blow: 'blew blown', bind: 'bound', bend: 'bent', bleed: 'bled',
  burn: 'burnt', burst: 'burst', cling: 'clung', creep: 'crept',
  deal: 'dealt', dig: 'dug digging', feed: 'fed', flee: 'fled fleeing',
  forbid: 'forbade forbidden', forget: 'forgot forgotten', forgive: 'forgave forgiven',
  forsake: 'forsook forsaken', grind: 'ground', hang: 'hung', hide: 'hid hidden',
  kneel: 'knelt', lean: 'leant', leap: 'leapt', learn: 'learnt', lend: 'lent',
  light: 'lit', mean: 'meant', mistake: 'mistook mistaken', mow: 'mown',
  overcome: 'overcame', ride: 'rode ridden', sew: 'sewn', shed: 'shed shedding',
  shoot: 'shot', show: 'shown', shut: 'shut shutting', slide: 'slid',
  smell: 'smelt', sow: 'sown', speed: 'sped', spell: 'spelt', spill: 'spilt',
  spin: 'spun spinning', spit: 'spat', split: 'split splitting',
  spoil: 'spoilt', spread: 'spread', stick: 'stuck', sting: 'stung',
  stink: 'stank stunk', stride: 'strode stridden', strike: 'struck stricken',
  strive: 'strove striven', swear: 'swore sworn', sweep: 'swept',
  swing: 'swung', tear: 'tore torn', tread: 'trod trodden',
  undertake: 'undertook undertaken', weave: 'wove woven', weep: 'wept',
  wind: 'wound', withdraw: 'withdrew withdrawn', wring: 'wrung',
  outgrow: 'outgrew outgrown', overtake: 'overtook overtaken',
  undergo: 'underwent undergone', rewrite: 'rewrote rewritten',
  child: 'children', person: 'people', man: 'men', woman: 'women',
  tooth: 'teeth', foot: 'feet', mouse: 'mice', goose: 'geese', ox: 'oxen',
  louse: 'lice', die: 'dice dying', doe: 'does', penny: 'pence', brother: 'brethren',
  analysis: 'analyses', basis: 'bases', crisis: 'crises', thesis: 'theses',
  diagnosis: 'diagnoses', synopsis: 'synopses', axis: 'axes', axe: 'axes', ax: 'axes', base: 'bases',
  phenomenon: 'phenomena', criterion: 'criteria', datum: 'data',
  medium: 'media', bacterium: 'bacteria', curriculum: 'curricula',
  memorandum: 'memoranda', stratum: 'strata', addendum: 'addenda',
  genus: 'genera', corpus: 'corpora', index: 'indices', matrix: 'matrices',
  appendix: 'appendices', vertex: 'vertices', apex: 'apices',
  cactus: 'cacti', fungus: 'fungi', nucleus: 'nuclei', radius: 'radii',
  stimulus: 'stimuli', alumnus: 'alumni', alumna: 'alumnae',
  larva: 'larvae', vertebra: 'vertebrae', formula: 'formulae',
  'mother-in-law': 'mothers-in-law', 'father-in-law': 'fathers-in-law',
  'passer-by': 'passers-by', 'attorney-general': 'attorneys-general',
  good: 'better best', well: 'better best', bad: 'worse worst',
  far: 'farther farthest further furthest', little: 'less least',
  much: 'more most', many: 'more most',
};
for (const [base, forms] of Object.entries(irregularForms)) {
  for (const form of forms.split(' ')) {
    if (form !== base) {
      const candidates = exceptions.get(form) || new Set();
      candidates.add(base);
      exceptions.set(form, candidates);
    }
  }
}

function lemmaCandidates(query) {
  const known = exceptions.get(query);
  // An explicit exception takes precedence over speculative suffix stripping.
  // Check it before the productive-rule gate to include WordNet collocations.
  if (known) return [...known];
  if (!/^[a-z]+(?:-[a-z]+)*$/.test(query)) return [];
  if (query.includes('-')) return [];
  const result = new Set();
  const add = (base) => {
    if (base !== query && base.length >= 2) result.add(base);
  };
  const replace = (suffix, ending) => {
    if (query.endsWith(suffix)) add(query.slice(0, -suffix.length) + ending);
  };
  // Noun plurals and third-person singular verbs (try the least destructive
  // change first, e.g. carbines -> carbine, not carbin).
  if (query.endsWith('s') && !query.endsWith('ss')) {
    replace('s', '');
    replace('ies', 'y');
    replace('ves', 'f');
    replace('ves', 'fe');
    if (/(?:[sxz]|ch|sh|o)es$/.test(query)) replace('es', '');
  }
  replace('men', 'man');
  replace('ied', 'y');
  replace('ier', 'y');
  replace('iest', 'y');
  for (const suffix of ['ing', 'ed', 'est', 'er']) {
    if (!query.endsWith(suffix) || query.length <= suffix.length + 1) continue;
    const stem = query.slice(0, -suffix.length);
    // Doubled final consonant: stopped -> stop, running -> run, bigger -> big.
    if (/[aeiou]([b-df-hj-np-tv-z])\1$/.test(stem)) add(stem.slice(0, -1));
    add(stem);
    add(stem + 'e');
  }
  return [...result];
}

function findEntries(entries, query, limit, includeSubstring = false) {
  const candidates = lemmaCandidates(query);
  const lemmas = new Map(candidates.map((key) => [key, []]));
  const exact = [];
  const prefix = [];
  const substring = [];
  for (const { key, file, word } of entries) {
    if (key === query) {
      exact.push({ file, word });
      if (exact.length === limit) break;
      continue;
    }
    const bucket = lemmas.get(key);
    if (bucket && bucket.length < limit) bucket.push({ file, word });
    if (key.startsWith(query)) {
      if (prefix.length < limit) prefix.push({ file, word });
    } else if (includeSubstring && substring.length < limit && key.includes(query)) {
      substring.push({ file, word });
    }
  }
  // Per-source exact headwords are authoritative. If no exact match exists,
  // promote attested base forms ahead of broader text search results.
  const ordered = exact.concat(exact.length ? [] : [...lemmas.values()].flat(), prefix, substring);
  const seen = new Set();
  return ordered.filter(({ file }) => {
    if (seen.has(file)) return false;
    seen.add(file);
    return true;
  }).slice(0, limit);
}

module.exports = { findEntries, lemmaCandidates };
