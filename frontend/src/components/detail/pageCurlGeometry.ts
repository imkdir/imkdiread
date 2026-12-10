import { pageLayoutTargets, pdfSpreadMode, spreadForLayout } from "../../ui/pdf/readerPageLayout";

export function pageCurlLeaves(page: number, total: number, pageOne: number | null | undefined, direction: 1 | -1) {
  const targets = pageLayoutTargets("double", page, total, pageOne);
  const target = direction === 1 ? targets.next : targets.previous;
  if (target === undefined) return undefined;
  const even = spreadForLayout("double", pageOne) === pdfSpreadMode.even;
  const start = even ? Math.max(1, page - page % 2) : page - (page - 1) % 2;
  const end = Math.min(total, even && start === 1 ? 1 : start + 1);
  const front = direction === 1 ? end : start;
  const back = front + direction;
  const under = back + direction;
  return { target, front, back, under: under >= 1 && under <= total ? under : undefined };
}

interface Point { x: number; y: number }
interface Band { low: number; high: number; slope: number; offset: number; back: boolean; shade: number; polygon: Point[] }
const dot = (p: Point, n: Point) => p.x * n.x + p.y * n.y;
function clip(points: Point[], n: Point, bound: number, above: boolean): Point[] {
  const result: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const da = dot(a, n) - bound, db = dot(b, n) - bound;
    const insideA = above ? da >= 0 : da <= 0, insideB = above ? db >= 0 : db <= 0;
    if (insideA) result.push(a);
    if (insideA !== insideB) {
      const t = da / (da - db);
      result.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return result;
}

/** Developable cylindrical fold: the stationary part is flat, the curved
 * section turns through pi radians, and the back face lies behind the fold.
 * Each narrow band has an affine texture projection; no mirrored back text. */
export function curlBands(width: number, height: number, direction: 1 | -1, anchorY: number, distance: number, vertical: number) {
  const d = Math.max(0, Math.min(2 * width, distance));
  const tilt = Math.max(-.55, Math.min(.55, -vertical / Math.max(d, width * .18))) * Math.min(1, d / (width * .12)) * Math.min(1, (2 * width - d) / (width * .35));
  const len = Math.hypot(1, tilt);
  const n = { x: direction / len, y: tilt / len };
  const corners = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
  const limits = corners.map(p => dot(p, n));
  const min = Math.min(...limits), max = Math.max(...limits);
  const radius = Math.min(width * .11, d / Math.PI * .8, Math.max(0, (2 * width - d) / Math.PI * .8));
  const arc = Math.PI * radius;
  const anchor = dot({ x: direction === 1 ? width : 0, y: anchorY }, n);
  const fold = anchor - (d / len + arc) / 2;
  const bands: Band[] = [];
  const append = (low: number, high: number, slope: number, offset: number, back: boolean, shade: number) => {
    if (high - low < .001 || Math.abs(slope) < .00001) return;
    // Overlap adjacent raster bands by a fraction of a device pixel so
    // independently antialiased clip edges cannot expose the paper beneath.
    const overlap = Math.min((high - low) * .4, .55 / Math.abs(slope));
    const polygon = clip(clip(corners, n, low - overlap, true), n, high + overlap, false);
    if (polygon.length >= 3) bands.push({ low, high, slope, offset, back, shade, polygon });
  };
  append(min, Math.min(max, fold), 1, 0, false, 0);
  // Equal angle steps, split exactly at the front/back silhouette.
  if (radius > .001) for (let i = 0; i < 24; i++) {
    const a = i * Math.PI / 24, b = (i + 1) * Math.PI / 24;
    const low = fold + a * radius, high = fold + b * radius;
    const x1 = fold + radius * Math.sin(a), x2 = fold + radius * Math.sin(b);
    const slope = (x2 - x1) / (high - low);
    append(low, high, slope, x1 - slope * low, i >= 12, .20 * (1 - Math.abs(Math.cos((a + b) / 2))) + (i >= 12 ? .055 : 0));
  }
  append(Math.max(min, fold + arc), max, -1, 2 * fold + arc, true, .055 * Math.min(1, (2 * width - d) / (width * .12)));
  return { n, bands };
}

export function shouldTurnPage(distance: number, width: number, velocity: number) {
  return distance >= width * .42 || (distance >= width * .12 && velocity >= .45);
}
