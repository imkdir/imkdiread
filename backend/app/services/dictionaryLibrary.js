const fs = require("node:fs/promises");
const { existsSync } = require("node:fs");
const path = require("node:path");
const { findEntries } = require("./dictionaryHeadwords");
const { localPronunciations, pronunciationKey } = require("./dictionaryPronunciations");

const sources = [
  { id: "COLLINS-CCADF", name: "Collins COBUILD" },
  { id: "OALD10", name: "Oxford Advanced Learner’s" },
  { id: "Oxford-Collocations", name: "Oxford Collocations" },
  { id: "Oxford-Thesaurus", name: "Oxford Learner’s Thesaurus" },
  { id: "SANSEIDO-ACE3", name: "エースクラウン英和辞典" },
  { id: "SANSEIDO-ACE3-JE", name: "エースクラウン補足和英辞典" },
  { id: "Shogakukan-DJS", name: "大辞泉" },
  { id: "Shogakukan-NDS", name: "精選版 日本国語大辞典" },
];
const entryFilename = /^\d{6}\.xhtml$/;
const appendixFilename = /^(?:appendix|appendix-lists|usage)\/[^\\?#%:]+\.(?:x?html|pdf)$/i;
const stylesheets = {
  "COLLINS-CCADF": ["CCADF.css", "COLLINS-CCADF-theme.css", "appendix/usage.css"],
  OALD10: ["OALD10.css", "OALD10-theme.css", "appendix/appendix.css"],
  "Oxford-Collocations": ["OCD.css", "appendix/OCD-appendix.css"],
  "Oxford-Thesaurus": ["OLT.css", "appendix/OLT-appendix.css"],
  "SANSEIDO-ACE3": ["ACE3.css"],
  "SANSEIDO-ACE3-JE": ["ACE3-JE.css"],
  "Shogakukan-DJS": ["DJS.css", "DJS-Appendix.css"],
  "Shogakukan-NDS": ["NDS.css", "NDS-Appendix.css"],
};

function validFile(file) {
  return typeof file === "string" && (entryFilename.test(file) || appendixFilename.test(file)) &&
    file.split("/").every(part => part && !part.startsWith("."));
}

// Keep development data in the checkout's ignored data folder and deployed
// data beside the SQLite directory, outside the release checkout.
function resolveDictionaryRoot(dbPath, defaultDbPath) {
  if (process.env.PLATO_DICTIONARY_ROOT) return process.env.PLATO_DICTIONARY_ROOT;
  const project = path.resolve(__dirname, "../../..");
  const besideDatabase = path.join(path.dirname(path.resolve(dbPath)), "data", "dictionaries");
  const candidates = path.resolve(dbPath) === defaultDbPath
    ? [path.join(project, "data", "dictionaries"), besideDatabase]
    : [besideDatabase, path.join(path.dirname(path.resolve(dbPath)), "dictionaries")];
  candidates.push(path.join(project, "dictionaries"));
  return candidates.find((directory) => existsSync(directory)) || candidates[0];
}

const appendixTailBytes = 128 * 1024;
const normalize = (value) =>
  value.normalize("NFKC").toLowerCase().replace(/[·|ˈˌ]/g, "").trim();

function createDictionaryLibrary(root) {
  const indexes = new Map();
  const appendicesBySource = new Map();
  const styleBySource = new Map();
  const directory = id => path.resolve(root, id);

  const indexPath = (id) => path.resolve(root, id, "browser", "index.xhtml");

  const installedSources = () => sources.filter(({ id }) => existsSync(indexPath(id)));

  function cleanAppendices(nodes) {
    if (!Array.isArray(nodes)) return [];
    return nodes.flatMap((node) => {
      if (typeof node?.name !== "string") return [];
      const children = cleanAppendices(node.children);
      if (children.length) return [{ name: node.name, children }];
      const file = node.file;
      if (!validFile(file) || !appendixFilename.test(file)) return [];
      return [{ name: node.name, file }];
    });
  }

  async function getAppendices(id) {
    const handle = await fs.open(indexPath(id), "r");
    try {
      // The exporter puts the appendix manifest after the large headword index.
      const { size, mtimeMs } = await handle.stat();
      const cached = appendicesBySource.get(id);
      if (cached?.mtimeMs === mtimeMs && cached.size === size) return cached.appendices;
      const tail = Buffer.alloc(Math.min(size, appendixTailBytes));
      const { bytesRead } = await handle.read(tail, 0, tail.length, size - tail.length);
      const raw = tail.toString("utf8", 0, bytesRead).match(/^[\t ]*var appendices = (\[[^\r\n]*\]);\r?$/m)?.[1];
      const appendices = raw ? cleanAppendices(JSON.parse(raw)) : [];
      appendicesBySource.set(id, { size, mtimeMs, appendices });
      return appendices;
    } finally {
      await handle.close();
    }
  }

  async function getIndex(id) {
    const filename = indexPath(id);
    const { mtimeMs, size } = await fs.stat(filename);
    const cached = indexes.get(id);
    if (cached?.mtimeMs === mtimeMs && cached.size === size) return cached.entries;
    const entries = fs.readFile(filename, "utf8").then((document) => {
      const raw = document.match(/^[\t ]*var entries = (\[.*\]);\r?$/m)?.[1];
      if (!raw) throw new Error(`Missing headword index in ${id}`);
      return JSON.parse(raw)
        .filter(({ file, word }) => entryFilename.test(file) && typeof word === "string")
        .map(({ file, word }) => ({ file, word, key: normalize(word) }));
    });
    indexes.set(id, { mtimeMs, size, entries });
    try {
      return await entries;
    } catch (error) {
      if (indexes.get(id)?.entries === entries) indexes.delete(id);
      throw error;
    }
  }

  async function readStyles(id, appendix) {
    const key = `${id}/${appendix}`;
    if (!styleBySource.has(key)) {
      const files = stylesheets[id].filter(file => appendix || !/appendix|usage/i.test(file));
      const styles = Promise.all(files.map(file =>
        fs.readFile(path.resolve(root, id, "browser", file), "utf8").catch(error => {
          if (error.code === "ENOENT") return "";
          throw error;
        }))).then(parts => parts.join("\n"));
      styleBySource.set(key, styles);
      styles.catch(() => { styleBySource.delete(key); });
    }
    return styleBySource.get(key);
  }

  async function catalogue() {
    return Promise.all(installedSources().map(async source => {
      const appendices = await getAppendices(source.id).catch(error => {
        console.error("Failed to read dictionary appendices:", error);
        return [];
      });
      return { ...source, hasIcon: existsSync(path.join(directory(source.id), "browser", "icon.png")), appendices };
    }));
  }

  async function lookup(id, query, limit, includeSubstring) {
    return findEntries(await getIndex(id), query, limit, includeSubstring);
  }

  async function pronunciations(word, cancelled) {
    const key = pronunciationKey(word);
    if (!key) return [];
    // Include audio volumes disabled in search. Exact matching avoids serving
    // a recording for a prefix or inflection of the displayed headword.
    for (const id of ["OALD10", "COLLINS-CCADF", "SANSEIDO-ACE3"]) {
      if (cancelled()) break;
      if (!existsSync(indexPath(id))) continue;
      try {
        const clips = await localPronunciations({ root, id, key, getIndex });
        if (clips.length) {
          const { name } = sources.find(source => source.id === id);
          return clips.map(clip => ({ ...clip, id, source: name }));
        }
      } catch (error) {
        console.error("Failed to read dictionary pronunciation:", error);
      }
    }
    return [];
  }

  async function readDocument(id, file) {
    const [document, styles] = await Promise.all([
      fs.readFile(path.join(directory(id), "browser", file), "utf8"),
      readStyles(id, !entryFilename.test(file)),
    ]);
    const body = document.match(/<body(?=[\s>])([^>]*)>([\s\S]*)<\/body\s*>/i);
    if (!body) return null;
    return {
      body: body[2], className: body[1].match(/\bclass=["']([^"']*)["']/i)?.[1],
      language: document.match(/<html\b[^>]*?\blang=["']([a-zA-Z0-9-]+)["']/i)?.[1],
      styles,
    };
  }

  return { directory, installedSources, catalogue, lookup, pronunciations, readDocument };
}

module.exports = { createDictionaryLibrary, resolveDictionaryRoot, sources, normalize, validFile };
