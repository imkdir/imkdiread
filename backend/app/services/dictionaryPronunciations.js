const fs = require("node:fs/promises");
const path = require("node:path");

// Limit reuse to headword pronunciation blocks. Other audio in these documents
// may be an example sentence, an inflection, or a different word.
const audioHeaders = {
  OALD10: /<top-g\b[^>]*>[\s\S]*?<\/top-g>/gi,
  "COLLINS-CCADF": /<hwunit\b[^>]*>[\s\S]*?<\/hwunit>/gi,
  "SANSEIDO-ACE3": /<見出部(?=[\s>])[^>]*>[\s\S]*?<\/見出部>/g,
};

function pronunciationKey(word) {
  const key = word.normalize("NFKC").toLowerCase().replace(/[·|ˈˌ]/g, "").trim();
  return /^[a-z]+(?:[ '’-][a-z]+)*$/.test(key) ? key : "";
}

function phoneticLabel(group) {
  const phonetic = group.match(/<(pron|phon|発音記号)(?=[\s>])[^>]*>([\s\S]*?)<\/\1>/i)?.[2];
  return phonetic?.replace(/<[^>]+>/g, "").trim();
}

async function localPronunciations({ root, id, key, getIndex }) {
  const headerPattern = audioHeaders[id];
  if (!headerPattern) return [];
  const directory = path.join(root, id);
  const entries = (await getIndex(id)).filter(entry => entry.key === key).slice(0, 8);
  const recordings = new Map();
  for (const { file } of entries) {
    const body = (await fs.readFile(path.join(directory, "browser", file), "utf8").catch(error => {
      if (error.code === "ENOENT") return "";
      throw error;
    })).split(/<body(?=[\s>])/i)[1] || "";
    for (const [header] of body.matchAll(headerPattern)) {
      const variants = header.match(/<(pronunit|phons_br|phons_n_am|発音部)(?=[\s>])[^>]*>[\s\S]*?<\/\1>/gi) ?? [header];
      for (const variant of variants) {
        for (const [audio] of variant.matchAll(/<audio\b[^>]*(?:\/>|>[\s\S]*?<\/audio>)/gi)) {
          const clip = audio.match(/\bhref=["']\.\.\/aac\/(\d{6}\.aac)["']/i)?.[1];
          if (!clip || recordings.has(clip)) continue;
          const region = /class=["'][^"']*\bam\b/.test(audio) ? "US" :
            /class=["'][^"']*\bbr\b/.test(audio) ? "UK" : undefined;
          const available = await fs.stat(path.join(directory, "aac", clip)).catch(error => {
            if (error.code !== "ENOENT") throw error;
          });
          if (!available?.isFile()) continue;
          recordings.set(clip, { file: clip, region, phonetic: phoneticLabel(variant) });
          if (recordings.size === 8) return [...recordings.values()];
        }
      }
    }
  }
  return [...recordings.values()];
}

module.exports = { localPronunciations, pronunciationKey };
