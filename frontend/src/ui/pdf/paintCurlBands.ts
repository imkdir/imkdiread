import { curlBands } from "./pageCurlGeometry";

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
