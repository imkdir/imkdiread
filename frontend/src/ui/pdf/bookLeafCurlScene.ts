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
export function compositeBookLeafFace(page: HTMLCanvasElement, side: BookLeafSide, face?: BookLeafFace) {
  if (!face) return;
  const width = page.width * face.widthFraction;
  page.getContext("2d")?.drawImage(face.canvas, side === "right" ? 0 : page.width - width, 0, width, page.height);
}
export function releaseBookLeafScene(scene: BookLeafCurlScene) {
  for (const face of [...Object.values(scene.source), ...Object.values(scene.target)]) face.canvas.width = face.canvas.height = 0;
}
