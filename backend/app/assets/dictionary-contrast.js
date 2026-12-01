window.addEventListener("load", () => {
  const canvas = document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context || !document.body) return;

  // Resolve CSS colors in the browser so named, hex, functional and inherited
  // colors all go through the same check. Each distinct ink is read back once.
  const colors = new Map();
  function parseColor(value) {
    if (!colors.has(value)) {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      colors.set(value, context.getImageData(0, 0, 1, 1).data);
    }
    return colors.get(value);
  }

  function composite(front, back) {
    const alpha = front[3] / 255;
    return [
      front[0] * alpha + back[0] * (1 - alpha),
      front[1] * alpha + back[1] * (1 - alpha),
      front[2] * alpha + back[2] * (1 - alpha),
      255,
    ];
  }

  function luminance(rgb) {
    const weights = [0.2126, 0.7152, 0.0722];
    return weights.reduce((sum, weight, index) => {
      const channel = rgb[index] / 255;
      return sum + weight * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
    }, 0);
  }

  function contrast(rgb, background, backgroundLight) {
    const inkLight = luminance(composite(rgb, background));
    return (Math.max(inkLight, backgroundLight) + 0.05) / (Math.min(inkLight, backgroundLight) + 0.05);
  }

  const root = document.documentElement;
  const palette = getComputedStyle(root);
  const inks = {
    text: palette.getPropertyValue("--text").trim() || "white",
    accent: palette.getPropertyValue("--accent").trim() || "white",
    black: "black",
    white: "white",
  };
  const pageSurface = composite(parseColor(palette.backgroundColor), parseColor("#1c1c1e"));
  const repairs = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const checked = new Set();
  const surfaces = new Map([[root, pageSurface]]);

  function surface(element) {
    if (!surfaces.has(element)) {
      surfaces.set(element, composite(parseColor(getComputedStyle(element).backgroundColor), surface(element.parentElement)));
    }
    return surfaces.get(element);
  }

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const element = node.parentElement;
    if (!element || !node.data.trim() || checked.has(element)) continue;
    // Vendor XHTML also uses unnamespaced XML tags for entries.
    if (element.namespaceURI && element.namespaceURI !== root.namespaceURI) continue;
    checked.add(element);
    const style = getComputedStyle(element);
    if (style.visibility !== "visible" || style.display === "none") continue;
    const ink = parseColor(style.webkitTextFillColor || style.color);
    if (ink[3] === 0) continue;

    const background = surface(element);
    const backgroundLight = luminance(background);
    if (contrast(ink, background, backgroundLight) >= 4.5) continue;

    // Keep colored labels in the dictionary palette and preserve dark ink on
    // light callouts. Black or white always provides a last-resort solid ink.
    const spread = Math.max(ink[0], ink[1], ink[2]) - Math.min(ink[0], ink[1], ink[2]);
    const neutral = backgroundLight > 0.179 ? "black" : "white";
    const options = spread >= 32 ? ["accent", "text", neutral] : ["text", neutral];
    const replacement = options.find((name) => contrast(parseColor(inks[name]), background, backgroundLight) >= 4.5);
    if (replacement) repairs.push([element, replacement]);
  }

  for (const [element, replacement] of repairs) {
    element.setAttribute("data-dictionary-contrast", replacement);
  }
}, { once: true });
