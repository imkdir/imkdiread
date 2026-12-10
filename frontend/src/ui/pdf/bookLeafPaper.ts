/** One small, repeatable weave for the live leaf and its folded textures.
 * The material is generated once; no network image or per-frame noise. */
const tileSize = 64;
const rasterSize = tileSize * 2;
let weave: { tile: HTMLCanvasElement; url: string } | undefined;

function linenWeave() {
  if (weave) return weave;
  const tile = document.createElement("canvas");
  tile.width = tile.height = rasterSize;
  const context = tile.getContext("2d");
  if (!context) return undefined;
  const pixels = context.createImageData(rasterSize, rasterSize);
  let seed = 6317;
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296 - .5;
  };
  const warp = Array.from({ length: rasterSize }, noise);
  const weft = Array.from({ length: rasterSize }, noise);
  for (let y = 0; y < rasterSize; y++) {
    for (let x = 0; x < rasterSize; x++) {
      // Alternating warp/weft intersections, with slight thread irregularity.
      const over = (Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0;
      const thread = over ? Math.cos(x * Math.PI / 2) : Math.cos(y * Math.PI / 2);
      const tone = thread * 2.8 + (warp[x] + weft[y]) * 3 + noise() * 3;
      const i = (y * rasterSize + x) * 4;
      const light = tone >= 0;
      pixels.data[i] = light ? 255 : 88;
      pixels.data[i + 1] = light ? 255 : 77;
      pixels.data[i + 2] = light ? 255 : 60;
      pixels.data[i + 3] = Math.round(Math.min(12, Math.abs(tone) * (light ? 1.7 : 1.3)));
    }
  }
  context.putImageData(pixels, 0, 0);
  weave = { tile, url: tile.toDataURL() };
  return weave;
}

export function bookLeafPaperBackground() {
  const material = linenWeave();
  return material ? `url("${material.url}")` : undefined;
}

/** Dimensions are in the caller's current coordinate system. */
export function paintBookLeafPaper(ctx: CanvasRenderingContext2D, width: number, height: number, color: string, scale = 1) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, width, height);
  const material = linenWeave();
  const pattern = material && ctx.createPattern(material.tile, "repeat");
  if (pattern) {
    pattern.setTransform(new DOMMatrix().scale(scale * tileSize / rasterSize));
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.restore();
}
