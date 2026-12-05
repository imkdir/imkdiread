// Capture the live DOM layout, including the actual SVG icons, drop-cap floats,
// computed typography, artwork, gradients and displayed activity state. No
// metadata is fetched or sent independently of the image.
const asDataURL = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

async function inlineResource(url: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (url.startsWith("data:")) return url;
  const response = await fetch(url, { credentials: "same-origin", signal });
  if (!response.ok) throw new Error("A preview resource couldn’t be loaded.");
  return asDataURL(await response.blob());
}

function copyStyle(style: CSSStyleDeclaration, target: CSSStyleDeclaration) {
  for (let i = 0; i < style.length; i++) {
    const key = style.item(i);
    target.setProperty(key, style.getPropertyValue(key));
  }
  target.setProperty("animation", "none");
  target.setProperty("transition", "none");
}

export async function capturePanelContent(body: HTMLElement, signal?: AbortSignal): Promise<Blob> {
  signal?.throwIfAborted();
  const surface = body.parentElement;
  if (!surface || !body.isConnected) throw new Error("Work Info is no longer open.");
  await document.fonts?.ready;
  signal?.throwIfAborted();
  if (!body.isConnected) throw new Error("Work Info is no longer open.");
  const width = surface.getBoundingClientRect().width;
  if (width < 1) throw new Error("Work Info is not visible.");
  const surfaceStyle = getComputedStyle(surface);
  const backdrop = surfaceStyle.getPropertyValue("backdrop-filter") || surfaceStyle.getPropertyValue("-webkit-backdrop-filter");
  if (backdrop && backdrop !== "none") throw new Error("For an exact Work preview, turn on Reduce Transparency before sharing.");
  const jobs: Promise<unknown>[] = [];
  const pseudoRules: string[] = [];
  let serial = 0;
  const families = new Set<string>();
  const snapshot = (source: Element): Element | null => {
    if (source.hasAttribute("data-panel-capture-exclude") || source.matches("script,style,iframe")) return null;
    const style = getComputedStyle(source);
    // SVG definitions may have display:none but are required by masks and gradients.
    if (!(source instanceof SVGElement) && style.display === "none") return null;
    if (source instanceof HTMLImageElement && style.opacity === "0" && style.position === "absolute") return null;
    const target = source.cloneNode(false) as HTMLElement | SVGElement;
    for (const attr of Array.from(target.attributes)) {
      if (/^on/i.test(attr.name) || attr.name === "srcset") target.removeAttribute(attr.name);
    }
    copyStyle(style, target.style);
    for (const family of style.fontFamily.split(",")) families.add(family.trim().replace(/["']/g, "").toLowerCase());
    const marker = `capture-${++serial}`;
    target.setAttribute("data-capture-node", marker);
    for (const pseudo of ["::before", "::after"]) {
      const computed = getComputedStyle(source, pseudo);
      if (computed.content === "none" || computed.content === "normal" || computed.display === "none") continue;
      const rule = document.createElement("span").style;
      copyStyle(computed, rule);
      pseudoRules.push(`[data-capture-node="${marker}"]${pseudo}{${rule.cssText}}`);
    }
    if (source instanceof HTMLImageElement && target instanceof HTMLImageElement) {
      const url = source.currentSrc || source.src;
      if (!url) throw new Error("A Work image is not ready.");
      target.removeAttribute("src");
      jobs.push(inlineResource(url, signal).then(value => { target.src = value; }));
    }
    if (source instanceof HTMLInputElement && target instanceof HTMLInputElement) {
      target.setAttribute("value", source.value);
      target.toggleAttribute("checked", source.checked);
    }
    for (const child of Array.from(source.childNodes)) {
      if (child instanceof Element) { const copy = snapshot(child); if (copy) target.append(copy); }
      else if (child.nodeType === Node.TEXT_NODE) target.append(child.cloneNode());
    }
    return target;
  };
  const frame = document.createElement("div");
  frame.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
  copyStyle(surfaceStyle, frame.style);
  Object.assign(frame.style, { position: "relative", inset: "auto", margin: "0", width: `${width}px`, height: "auto", blockSize: "auto", minHeight: "0", minBlockSize: "0", maxHeight: "none", maxBlockSize: "none", inlineSize: `${width}px`, overflow: "hidden", transform: "none", boxShadow: "none" });
  const content = snapshot(body) as HTMLElement | null;
  if (!content) throw new Error("Work Info is not ready.");
  Object.assign(content.style, { position: "relative", inset: "auto", height: "auto", blockSize: "auto", minHeight: "0", minBlockSize: "0", maxHeight: "none", maxBlockSize: "none", width: "100%", inlineSize: "100%", flex: "none", overflow: "visible", transform: "none" });
  frame.append(content);
  // Inline loaded font files so the SVG image uses the same font selection as
  // the live DOM instead of silently falling back to a different typeface.
  const fontRules: string[] = [];
  const visited = new Set<string>();
  async function addFontFace(css: string, family: string, base: string) {
    if (!families.has(family.replace(/["']/g, "").trim().toLowerCase())) return;
    for (const match of Array.from(css.matchAll(/url\(["']?([^)'"\s]+)["']?\)/g))) {
      const url = new URL(match[1], base).href;
      css = css.replace(match[0], `url("${await inlineResource(url, signal)}")`);
    }
    fontRules.push(css);
  }
  async function collect(sheet: CSSStyleSheet) {
    if (sheet.href && visited.has(sheet.href)) return;
    if (sheet.href) visited.add(sheet.href);
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch {
      if (!sheet.href) return;
      const response = await fetch(sheet.href, { signal });
      if (!response.ok) throw new Error("Couldn’t capture the Work’s fonts.");
      // Cross-origin font-provider stylesheets are not readable through CSSOM.
      // Only import their font-face declarations, not arbitrary CSS.
      const css = await response.text();
      for (const match of css.matchAll(/@font-face\s*\{[^}]*\}/gi)) {
        const family = /font-family\s*:\s*([^;}]*)/i.exec(match[0])?.[1];
        if (family) await addFontFace(match[0], family, response.url || sheet.href);
      }
      return;
    }
    for (const rule of Array.from(rules)) {
      if (rule.type === CSSRule.IMPORT_RULE) {
        const imported = (rule as CSSImportRule).styleSheet;
        if (imported) await collect(imported);
      } else if (rule.type === CSSRule.FONT_FACE_RULE) {
        const face = rule as CSSFontFaceRule;
        await addFontFace(face.cssText, face.style.getPropertyValue("font-family"), sheet.href || document.baseURI);
      }
    }
  }
  await Promise.all([...jobs, ...Array.from(document.styleSheets).map(collect)]);
  signal?.throwIfAborted();
  const style = document.createElement("style");
  style.textContent = [...fontRules, ...pseudoRules].join("\n");
  frame.prepend(style);
  const stage = document.createElement("div");
  Object.assign(stage.style, { position: "fixed", left: "-100000px", top: "0", width: `${width}px`, pointerEvents: "none" });
  stage.setAttribute("aria-hidden", "true");
  stage.inert = true;
  const shadow = stage.attachShadow({ mode: "closed" });
  shadow.append(frame);
  document.body.append(stage);
  let height: number;
  try { height = Math.ceil(frame.getBoundingClientRect().height); }
  finally { stage.remove(); }
  const scale = Math.min(2, 1024 / width, 8192 / height);
  if (!(height > 0 && scale >= 1)) throw new Error("This Work Info is too large to capture at its displayed resolution.");
  const pixelWidth = Math.floor(width * scale), pixelHeight = Math.floor(height * scale);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${pixelWidth}" height="${pixelHeight}" viewBox="0 0 ${width} ${height}"><foreignObject width="${width}" height="${height}">${new XMLSerializer().serializeToString(frame)}</foreignObject></svg>`;
  const image = new Image();
  image.src = await asDataURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
  await image.decode();
  signal?.throwIfAborted();
  const canvas = document.createElement("canvas");
  canvas.width = pixelWidth; canvas.height = pixelHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Couldn’t capture Work Info.");
  context.drawImage(image, 0, 0);
  // Some WebKit versions reject foreignObject rasterization. Never publish a
  // blank or substituted image as though it were the actual panel.
  if (context.getImageData(Math.floor(pixelWidth / 2), Math.floor(pixelHeight / 2), 1, 1).data[3] === 0) throw new Error("This browser couldn’t capture Work Info. Try another browser.");
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Couldn’t encode the Work preview.")), "image/png"));
}
