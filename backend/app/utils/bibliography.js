const names = value => Array.isArray(value) ? [...new Set(value.filter(name => typeof name === "string").map(name => name.trim().slice(0, 120)).filter(Boolean))].slice(0, 64) : [];
const text = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
function fileBibliography(input) {
  return { title: text(input?.title, 240), authors: names(input?.authors), translators: names(input?.translators), editors: names(input?.editors), introduction: text(input?.introduction, 24000) };
}
function readBibliography(value) { return fileBibliography(JSON.parse(value || "{}")); }
function workContributors(row) { return { translators: JSON.parse(row.translators || "[]"), editors: JSON.parse(row.editors || "[]") }; }
module.exports = { names, fileBibliography, readBibliography, workContributors };
