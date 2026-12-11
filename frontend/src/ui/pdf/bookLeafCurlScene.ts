/** The PDF curl consumes transient paper faces, not the bookmark inventory or
 * its persistence owner. Each stage has at most one live presentation provider. */
export type BookLeafSide = "left" | "right";
export type BookLeafFace = { canvas: HTMLCanvasElement; widthFraction: number };
export type BookLeafFaces = Partial<Record<BookLeafSide, BookLeafFace>>;
export type BookLeafCurlScene = { source: BookLeafFaces; target: BookLeafFaces };
export interface BookLeafCurlSceneProvider {
  prepare(source: number, target: number, width: number, height: number, signal: AbortSignal): Promise<BookLeafCurlScene>;
  ready(page: number): boolean;
}
const providers = new WeakMap<HTMLElement, BookLeafCurlSceneProvider>();
export function registerBookLeafCurlScene(stage: HTMLElement, provider: BookLeafCurlSceneProvider) {
  providers.set(stage, provider);
  return () => { if (providers.get(stage) === provider) providers.delete(stage); };
}
export function bookLeafCurlScene(stage: HTMLElement) { return providers.get(stage); }

/** The leaf is attached to the inner edge of its physical page. Paint it
 * before the cylindrical projection so paper, ink and PDF turn together. */
export function compositeBookLeafFace(page: HTMLCanvasElement, rect: DOMRect, anchor: DOMRect | undefined, side: BookLeafSide, face?: BookLeafFace) {
  if (!face || !anchor) return;
  const sx = page.width / rect.width, sy = page.height / rect.height;
  const width = anchor.width * face.widthFraction;
  const left = anchor.left - (side === "left" ? width : 0);
  page.getContext("2d")?.drawImage(face.canvas, (left - rect.left) * sx, (anchor.top - rect.top) * sy,
    width * sx, anchor.height * sy);
}
export function releaseBookLeafScene(scene: BookLeafCurlScene) {
  for (const face of [...Object.values(scene.source), ...Object.values(scene.target)]) face.canvas.width = face.canvas.height = 0;
}
