import type { DictionaryDocumentData } from "../../services/dictionarySources";
import { resolveApiUrl } from "../../utils/APIClient";

export const entryFile = /^\d{6}\.xhtml$/;
const documentFile = /^(?:\d{6}\.xhtml|(?:appendix|appendix-lists|usage)\/.+\.(?:x?html|pdf))$/i;
const blocked = new Set("script style title link base meta iframe frame frameset object embed applet portal fencedframe svg math form input button select textarea option template slot noscript canvas video source track".split(" "));
const attributes = ["id", "class", "lang", "dir", "title", "alt", "abbr", "width", "height", "colspan", "rowspan", "scope", "start"];

export function dictionaryBody(markup: string, file: string): ParentNode {
  if (/\.xhtml$/i.test(file)) {
    const document = new DOMParser().parseFromString(`<body xmlns="http://www.w3.org/1999/xhtml">${markup}</body>`, "application/xhtml+xml");
    if (!document.querySelector("parsererror")) return document.documentElement;
  }
  // HTML appendices and older exports with HTML entities are inert inside a template.
  const template = document.createElement("template");
  template.innerHTML = markup;
  return template.content;
}

export function readDictionaryHeadword(markup: ParentNode) {
  const elements = Array.from(markup.querySelectorAll("*"));
  const heading = elements.find(node => /^(hw|headword|xw|見出)$/i.test(node.localName));
  if (!heading) return "";
  const label = heading.cloneNode(true) as Element;
  label.querySelectorAll("hwy, 分綴").forEach(node => node.remove());
  return (label.textContent ?? "").replace(/\s+/g, " ").trim();
}

type Destination = { file: string; fragment?: string };
type Action = { audio: string } | Destination;

function localFile(url: URL, base: URL) {
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname) || url.search) return "";
  try {
    const file = decodeURIComponent(url.pathname.slice(base.pathname.length));
    return file.split("/").every(part => part && !part.startsWith(".") && !part.includes("\\")) ? file : "";
  } catch {
    return "";
  }
}

export function buildDictionaryMarkup(data: DictionaryDocumentData, file: string, volumeId: string) {
  const markup = dictionaryBody(data.body, file);
  const base = new URL(resolveApiUrl(data.browserUrl), window.location.href);
  const current = new URL(file.split("/").map(encodeURIComponent).join("/"), base);
  const audioBase = new URL("../aac/", base);
  const actions = new WeakMap<Element, Action>();
  const targets = new Map<string, HTMLElement>();
  const ids = new Set(Array.from(markup.querySelectorAll("[id]"), node => node.id));
  const body = document.createElement("body");
  body.className = data.className ?? "";
  body.lang = data.language ?? "";
  body.toggleAttribute("data-vertical", /^Shogakukan-/.test(volumeId));
  let hasHeadwordAudio = false;

  function readUrl(value: string | null) {
    if (!value) return;
    try { return new URL(value, current); } catch { return; }
  }

  function navigate(element: Element, href: string): Destination | undefined {
    const localTarget = href.replace(/^#/, "");
    if (ids.has(localTarget)) return { file, fragment: localTarget };
    const url = readUrl(href);
    if (!url) return;
    const nextFile = localFile(url, base);
    const numeric = /^\d{1,6}$/.test(href) && element.querySelector("xh, xw");
    const destination = numeric ? String(Number(href) - 1).padStart(6, "0") + ".xhtml" : nextFile;
    if (!documentFile.test(destination)) return;
    try {
      return { file: destination, fragment: url.hash ? decodeURIComponent(url.hash.slice(1)) : undefined };
    } catch { return; }
  }

  function copyChildren(source: ParentNode, parent: HTMLElement) {
    for (const node of source.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) parent.append(node.textContent ?? "");
      if (node.nodeType === Node.ELEMENT_NODE) {
        const child = copyElement(node as Element);
        if (child) parent.append(child);
      }
    }
  }

  function copyElement(source: Element): HTMLElement | undefined {
    const tag = source.localName.toLowerCase();
    if (blocked.has(tag) || !/^[\p{L}][\p{L}\p{N}_.-]*$/u.test(tag)) return;

    if (tag === "audio") {
      const url = readUrl(source.getAttribute("href") ?? source.querySelector("[href]")?.getAttribute("href") ?? null);
      const remote = url && volumeId === "OALD10" && url.origin === "https://oald10.dictionarystore.com" &&
        /^\/[A-F0-9]{16}\/[\w%.~-]+\.aac$/i.test(url.pathname);
      if (!url || (!/^\d{6}\.aac$/.test(localFile(url, audioBase)) && !remote)) return;
      const region = source.querySelector(".am") ? "US" : source.querySelector(".br") ? "UK" : "";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "dictionary-audio";
      button.dataset.region = region;
      button.setAttribute("aria-label", region ? `Play ${region} pronunciation` : "Play pronunciation");
      button.textContent = region ? `▶ ${region}` : "▶";
      actions.set(button, { audio: url.href });
      hasHeadwordAudio ||= Array.from(ancestors(source)).some(node => /^(hwunit|top-g|headg|childheadg|見出部)$/i.test(node.localName));
      return button;
    }

    // Recreate inert dictionary tags as HTML elements without transferring
    // publisher event handlers, inline CSS, external links or custom elements.
    const element = document.createElement(customElements.get(tag) ? "span" : tag);
    for (const attribute of attributes) {
      const value = source.getAttribute(attribute);
      if (value !== null) element.setAttribute(attribute, value);
    }
    if (element.id) targets.set(element.id, element);

    if (tag === "img" || tag === "media") {
      const url = readUrl(source.getAttribute("src") ?? source.getAttribute("href"));
      if (!url || !/\.(?:svg|png|jpe?g|gif|webp|avif)$/i.test(localFile(url, base))) return;
      const image = tag === "img" ? element as HTMLImageElement : document.createElement("img");
      image.src = url.href;
      image.alt = source.getAttribute("alt") ?? "";
      image.loading = "lazy";
      image.decoding = "async";
      image.referrerPolicy = "no-referrer";
      if (tag === "media") element.append(image);
      return element;
    }
    if (tag === "a") {
      const destination = navigate(source, source.getAttribute("href") ?? "");
      if (destination) {
        element.setAttribute("href", destination.file === file ? "#" + (destination.fragment ?? "") :
          new URL(destination.file.split("/").map(encodeURIComponent).join("/"), base).href);
        actions.set(element, destination);
      }
    }
    if (tag === "details") {
      const disclosure = element as HTMLDetailsElement;
      disclosure.open = source.hasAttribute("open") || source.classList.contains("hm_expanded");
      const heading = source.querySelector("details_header summary");
      const detail = source.querySelector("details_body");
      if (heading && detail) {
        const summary = document.createElement("summary");
        copyChildren(heading, summary);
        disclosure.append(summary);
        copyChildren(detail, disclosure);
        return disclosure;
      }
    }
    if (tag === "exmpl-start") {
      element.setAttribute("aria-hidden", "true");
      return element;
    }
    copyChildren(source, element);
    return element;
  }

  copyChildren(markup, body);
  return { body, actions, targets, word: readDictionaryHeadword(markup), hasHeadwordAudio };
}

function* ancestors(element: Element) {
  for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) yield ancestor;
}
