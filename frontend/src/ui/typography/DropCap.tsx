import { useLayoutEffect, useRef, useState } from "react";
import "./DropCap.css";

type Geometry = { width: number; height: number; line: number; fontSize: number; x: number; baseline: number; edges: number[] };
const FAMILY = '"Libre Baskerville", serif';

// A drop cap should occupy a simple outer envelope, not the negative spaces
// inside its letterform. Only initials with useful sloping sides may taper.
function enclosingEdges(initial: string, edges: number[], width: number): number[] {
  if (!/^[ALMPVWY]$/u.test(initial)) return [width, width, width];
  let best = [width, width, width];
  for (const slope of [0, edges[1] - edges[0], edges[2] - edges[1], (edges[2] - edges[0]) / 2]) {
    const start = Math.max(...edges.map((edge, i) => edge - i * slope));
    const candidate = edges.map((_, i) => start + i * slope);
    // Align the widest edge with the shared cell; never tighten a contour
    // past the measured ink just to make another initial line up.
    const shift = Math.max(0, width - Math.max(...candidate));
    candidate.forEach((edge, i) => { candidate[i] = edge + shift; });
    if (candidate.some(edge => edge < 0 || edge > width + 1e-6)) continue;
    if (candidate.reduce((sum, edge) => sum + edge, 0) < best.reduce((sum, edge) => sum + edge, 0)) best = candidate;
  }
  return best;
}

function measure(initial: string, style: CSSStyleDeclaration): Geometry | undefined {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  const size = parseFloat(style.fontSize), line = parseFloat(style.lineHeight);
  if (!(size > 0 && line > 0)) return;
  ctx.font = `${style.fontWeight} ${size}px ${style.fontFamily}`;
  const body = ctx.measureText("HgjÁyp");
  const capHeight = ctx.measureText("H").actualBoundingBoxAscent;
  const ascent = body.fontBoundingBoxAscent ?? body.actualBoundingBoxAscent;
  const descent = body.fontBoundingBoxDescent ?? body.actualBoundingBoxDescent;
  const firstBaseline = (line - ascent - descent) / 2 + ascent;
  ctx.font = `700 100px ${FAMILY}`;
  const sample = ctx.measureText(initial);
  const target = capHeight + 2 * line;
  const fontSize = 100 * target / Math.max(1, sample.actualBoundingBoxAscent + sample.actualBoundingBoxDescent);
  // Use the same three-line reference cell for every ordinary Latin initial.
  // W and M represent wide capitals; exceptional glyphs may expand the cell.
  const referenceWidth = Math.max(...["W", "M"].map(letter => {
    const metrics = ctx.measureText(letter);
    return target * (metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight) /
      Math.max(1, metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent);
  }));
  const font = `700 ${fontSize}px ${FAMILY}`;
  ctx.font = font;
  const glyph = ctx.measureText(initial);
  const baseline = firstBaseline + 2 * line - glyph.actualBoundingBoxDescent;
  const height = 3 * line;
  const gap = Math.max(1, size * .18) + 2 * 96 / 72;
  const inkWidth = glyph.actualBoundingBoxLeft + glyph.actualBoundingBoxRight;
  const width = Math.ceil(Math.max(referenceWidth, inkWidth) + gap);
  // Center visible ink, rather than the advance box (which has side bearings).
  const x = glyph.actualBoundingBoxLeft + Math.max(0, (width - gap - inkWidth) / 2);
  if (width <= 0 || width > 3 * line * 2) return;
  canvas.width = Math.ceil(width * 2);
  canvas.height = Math.ceil(height * 2);
  ctx.scale(2, 2);
  ctx.font = font;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(initial, x, baseline);
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const edges = Array.from({ length: 3 }, (_, i) => {
    const start = Math.max(0, Math.floor((firstBaseline + i * line - body.actualBoundingBoxAscent) * 2));
    const end = Math.min(canvas.height, Math.ceil((firstBaseline + i * line + body.actualBoundingBoxDescent) * 2));
    let right = 0;
    for (let y = start; y < end; y++) {
      for (let col = canvas.width - 1; col >= right; col--) {
        if (data[(y * canvas.width + col) * 4 + 3] > 8) { right = col + 1; break; }
      }
    }
    return Math.min(width, right / 2 + gap);
  });
  return { width, height, line, fontSize, x, baseline, edges: enclosingEdges(initial, edges, width) };
}

/** Three rectangular float bands preserve native wrapping and selection without
 * depending on WebKit's interpretation of a fractional shape-outside polygon. */
export function DropCap({ text }: { text: string }) {
  const host = useRef<HTMLSpanElement>(null);
  const body = useRef<HTMLSpanElement>(null);
  const [geometry, setGeometry] = useState<Geometry>();
  const match = /^([\p{Pi}\p{Ps}"'“‘]*[^\s]\p{M}*)/u.exec(text.trim());
  const initial = match?.[0] ?? "";
  const remainder = text.trim().slice(initial.length);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element || !initial) return;
    let active = true;
    function update() {
      if (!active || !element) return;
      const style = getComputedStyle(element);
      const measured = measure(initial, style);
      const next = measured && element.clientWidth - measured.width >= 2 * parseFloat(style.fontSize) ? measured : undefined;
      setGeometry(old => JSON.stringify(old) === JSON.stringify(next) ? old : next);
    }
    update();
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      update();
    });
    observer.observe(element);
    void document.fonts?.load(`700 100px ${FAMILY}`, initial).then(update, () => {});
    document.fonts?.addEventListener("loadingdone", update);
    return () => { active = false; observer.disconnect(); document.fonts?.removeEventListener("loadingdone", update); };
  }, [initial]);
  // Short passages keep the full-size initial but align the final text line
  // with its base. Generated line breaks affect layout, not stored quote text.
  useLayoutEffect(() => {
    const element = host.current, content = body.current;
    if (!element || !content || !geometry) return;
    const { line } = geometry;
    const align = () => {
      element.dataset.dropcapLeading = "0";
      const range = document.createRange();
      range.selectNodeContents(content!);
      const lastLine = () => {
        const top = element!.getBoundingClientRect().top;
        const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0);
        return rects.length ? Math.max(...rects.map(rect => Math.floor((rect.top + rect.height / 2 - top) / line))) : 3;
      };
      if (lastLine() >= 2) return;
      for (const leading of [2, 1]) {
        element.dataset.dropcapLeading = String(leading);
        if (lastLine() === 2) return;
      }
      element.dataset.dropcapLeading = "0";
    };
    align();
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      align();
    });
    observer.observe(element);
    document.fonts?.addEventListener("loadingdone", align);
    return () => { observer.disconnect(); document.fonts?.removeEventListener("loadingdone", align); delete element.dataset.dropcapLeading; };
  }, [geometry, remainder]);
  return <span ref={host} className="reader-drop-cap-text">{geometry && remainder && !/^\s/u.test(initial) ? <>
    <span className="reader-drop-cap" style={{ width: geometry.width, height: geometry.height }}>
      <svg width={geometry.width} height={geometry.height} viewBox={`0 0 ${geometry.width} ${geometry.height}`} role="presentation">
        <text x={geometry.x} y={geometry.baseline} fontFamily={FAMILY} fontSize={geometry.fontSize} fontWeight={700} fill="currentColor">{initial}</text>
      </svg>
    </span>
    {geometry.edges.map((edge, index) => <span key={index} className="reader-drop-cap-band" aria-hidden="true" style={{ width: edge, height: index === 2 ? geometry.line * .7 : geometry.line }} />)}
    <span ref={body} className="reader-drop-cap-body">{remainder}</span></> : text}</span>;
}
