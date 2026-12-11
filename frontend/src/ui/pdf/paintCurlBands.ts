import { curlBands } from "./pageCurlGeometry";

// Drawing coordinates are CSS pixels. Use the backing store's rounded
// dimensions on each axis so CSS resizing does not shift the fold.
export function curlCanvasContext(canvas: HTMLCanvasElement, rect: DOMRect) {
  const dpr = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(2200000 / (rect.width * rect.height)));
  const width = Math.max(1, Math.round(rect.width * dpr)), height = Math.max(1, Math.round(rect.height * dpr));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext("2d");
  ctx?.setTransform(width / rect.width, 0, 0, height / rect.height, 0, 0);
  ctx?.clearRect(0, 0, rect.width, rect.height);
  return ctx;
}

/** Shared material projection for PDF pages and inserted paper leaves. */
export function paintCurlBands(ctx: CanvasRenderingContext2D, w: number, h: number, front: CanvasImageSource, back: CanvasImageSource, { n, bands }: ReturnType<typeof curlBands>) {
  for (const band of bands) {
    const { slope, offset, polygon } = band;
    ctx.save();
    const k = slope - 1;
    ctx.transform(1 + k * n.x * n.x, k * n.x * n.y, k * n.x * n.y, 1 + k * n.y * n.y, offset * n.x, offset * n.y);
    ctx.beginPath(); polygon.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath();
    ctx.clip();
    // A real backside has reverse material coordinates. At a completed
    // turn the geometric reflection makes the printed text read normally.
    if (band.back) { ctx.translate(w, 0); ctx.scale(-1, 1); }
    ctx.drawImage(band.back ? back : front, 0, 0, w, h);
    if (band.shade) { ctx.fillStyle = `rgba(0,0,0,${band.shade})`; ctx.fillRect(0, 0, w, h); }
    ctx.restore();
  }
}
