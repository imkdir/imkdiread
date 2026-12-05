import { useLayoutEffect, useRef, useState } from "react";
import "./DropCap.css";

type Geometry = { width: number; height: number; fontSize: number; x: number; baseline: number; shape: string };
const FAMILY = '"Libre Baskerville", serif';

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
  const fontSize = 100 * (capHeight + 2 * line) / Math.max(1, sample.actualBoundingBoxAscent + sample.actualBoundingBoxDescent);
  const font = `700 ${fontSize}px ${FAMILY}`;
  ctx.font = font;
  const glyph = ctx.measureText(initial);
  const x = glyph.actualBoundingBoxLeft;
  const baseline = firstBaseline + 2 * line - glyph.actualBoundingBoxDescent;
  // CSS line boxes are rounded to layout units. End the float slightly
  // inside the third line so rounding cannot exclude the fourth line.
  // The SVG glyph itself retains its measured baseline and size.
  const height = Math.floor(3 * line) - 1;
  const gap = Math.max(1, size * .18) + 2 * 96 / 72; // extra 2pt contour clearance
  if (height <= 0) return;
  const width = Math.ceil(glyph.actualBoundingBoxLeft + glyph.actualBoundingBoxRight + gap);
  if (width <= 0 || width > 3 * line * 2) return;
  // Measure the same glyph that the SVG displays, at twice CSS-pixel resolution.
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
  const points = ["0px 0px", ...edges.flatMap((edge, i) => [`${edge}px ${i * line}px`, `${edge}px ${Math.min(height, (i + 1) * line)}px`]), `0px ${height}px`];
  return { width, height, fontSize, x, baseline, shape: `polygon(${points.join(", ")})` };
}

/** A real float keeps native wrapping/selection of the body, including paragraph breaks. */
export function DropCap({ text }: { text: string }) {
  const host = useRef<HTMLSpanElement>(null);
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
      const next = measure(initial, getComputedStyle(element));
      setGeometry(old => JSON.stringify(old) === JSON.stringify(next) ? old : next);
    }
    update();
    const observer = new ResizeObserver(update);
    if (element.parentElement) observer.observe(element.parentElement);
    void document.fonts?.load(`700 100px ${FAMILY}`, initial).then(update, () => {});
    document.fonts?.addEventListener("loadingdone", update);
    return () => { active = false; observer.disconnect(); document.fonts?.removeEventListener("loadingdone", update); };
  }, [initial]);
  return <span ref={host} className="reader-drop-cap-text">{geometry && remainder && !/^\s/u.test(initial) ? <>
    <span className="reader-drop-cap" style={{ width: geometry.width, height: geometry.height, shapeOutside: geometry.shape }}>
      <svg width={geometry.width} height={geometry.height} viewBox={`0 0 ${geometry.width} ${geometry.height}`} role="presentation">
        <text x={geometry.x} y={geometry.baseline} fontFamily={FAMILY} fontSize={geometry.fontSize} fontWeight={700} fill="currentColor">{initial}</text>
      </svg>
    </span>{remainder}</> : text}</span>;
}
