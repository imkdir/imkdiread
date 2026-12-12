const { hostedQuoteAssociation } = require("../../../shared/knowledgeIdentity.mjs");
const { publisherName } = require("../services/publisherDirectory");
const names = value => Array.isArray(value) ? [...new Set(value.filter(name => typeof name === "string").map(name => name.trim().slice(0, 120)).filter(Boolean))].slice(0, 64) : [];
const text = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
function fileBibliography(input) {
  const publisher = publisherName(input?.publisher);
  return { title: text(input?.title, 240), authors: names(input?.authors), translators: names(input?.translators), editors: names(input?.editors), introduction: text(input?.introduction, 24000), ...(publisher ? { publisher } : {}) };
}
function readBibliography(value) { return fileBibliography(JSON.parse(value || "{}")); }
function workContributors(row) { return { translators: JSON.parse(row.translators || "[]"), editors: JSON.parse(row.editors || "[]") }; }
// A quote without explicit, unambiguous public PDF provenance remains Work-level.
// Do not pick a different edition from availability or a current reader selection.
function publicationForQuote(row, hostedPdfs) {
  const workTitle = row.title?.trim() || "Untitled";
  const file = row.source_pdf && Number.isSafeInteger(row.page_number)
    ? hostedQuoteAssociation(hostedPdfs.associationsForWork(row.work_id), row.source_pdf, row.page_number) : undefined;
  const title = file?.title?.trim() || workTitle;
  const volumeLabel = [file?.volume_index > 0 ? `Vol. ${file.volume_index}` : "", file?.part_index > 0 ? `Pt. ${file.part_index}` : ""].filter(Boolean).join(" ");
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
