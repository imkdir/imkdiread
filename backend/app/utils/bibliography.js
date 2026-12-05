const names = value => Array.isArray(value) ? [...new Set(value.filter(name => typeof name === "string").map(name => name.trim().slice(0, 120)).filter(Boolean))].slice(0, 64) : [];
const text = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
function fileBibliography(input) {
  return { title: text(input?.title, 240), authors: names(input?.authors), translators: names(input?.translators), editors: names(input?.editors), introduction: text(input?.introduction, 24000) };
}
function readBibliography(value) { return fileBibliography(JSON.parse(value || "{}")); }
function workContributors(row) { return { translators: JSON.parse(row.translators || "[]"), editors: JSON.parse(row.editors || "[]") }; }
// A quote without explicit, unambiguous public PDF provenance remains Work-level.
// Do not pick a different edition from availability or a current reader selection.
function publicationForQuote(row, hostedPdfs) {
  const workTitle = row.title?.trim() || "Untitled";
  const matches = row.source_pdf && Number.isSafeInteger(row.page_number)
    ? hostedPdfs.associationsForWork(row.work_id).filter(file => file.filename === row.source_pdf &&
      file.page_start <= row.page_number && (file.page_end === null || file.page_end >= row.page_number)) : [];
  const file = matches.length === 1 ? matches[0] : null;
  const title = file?.title?.trim() || workTitle;
  const volume = file?.volume_index != null ? hostedPdfs.volumes(row.work_id).find(item => item.position === file.volume_index) : null;
  const volumeLabel = volume?.title?.trim() || (file?.volume_index != null ? `Volume ${file.volume_index}` : "");
  const seen = new Set([title.toLocaleLowerCase()]);
  const subtitle = [workTitle, volumeLabel, file?.edition?.trim()].filter(value => {
    if (!value || seen.has(value.toLocaleLowerCase())) return false;
    seen.add(value.toLocaleLowerCase());
    return true;
  }).join(" · ");
  const authors = file?.authors?.length ? file.authors.join(", ") : row.authors || "";
  const translators = file?.translators?.length ? file.translators : names(JSON.parse(row.translators || "[]"));
  const editors = file?.editors?.length ? file.editors : names(JSON.parse(row.editors || "[]"));
  const attribution = [authors, translators.length ? `Translated by ${translators.join(", ")}` : "", editors.length ? `Edited by ${editors.join(", ")}` : ""].filter(Boolean).join(" · ");
  return { title, subtitle, attribution, publicationVersion: file?.association_version ?? null };
}
module.exports = { names, fileBibliography, readBibliography, workContributors, publicationForQuote };
