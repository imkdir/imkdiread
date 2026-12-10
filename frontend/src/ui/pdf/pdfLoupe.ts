// A cursor-following optical overlay, sampling the actual rendered PDF canvases.
// The PDF viewer retains ownership of the document, page rasters and text layers.
const LENS_SIZE = 144;
const MAGNIFICATION = 2.4;

export function installPdfLoupe(stage: HTMLElement, container: HTMLElement) {
  const lens = document.createElement("canvas");
  lens.className = "pdfjs-loupe";
  lens.setAttribute("aria-hidden", "true");
  lens.hidden = true;
  stage.append(lens);
  let pointer: { x: number; y: number } | undefined;
  let frame = 0;
  function hide() {
    lens.hidden = true;
    delete stage.dataset.loupeVisible;
  }
  function draw() {
    frame = 0;
    if (!pointer || stage.querySelector(".pdfjs-curl-overlay:not([hidden])")) { hide(); return; }
    const { x, y } = pointer;
    const bounds = stage.getBoundingClientRect(), viewport = container.getBoundingClientRect();
    if (x < viewport.left || x >= viewport.right || y < viewport.top || y >= viewport.bottom) { hide(); return; }
    const canvases = Array.from(container.querySelectorAll<HTMLCanvasElement>(".pdfViewer .page .canvasWrapper canvas"))
      .filter(canvas => canvas.width > 0 && canvas.height > 0 && !canvas.hidden)
      .map(canvas => ({ canvas, rect: canvas.getBoundingClientRect() }))
      .filter(({ rect }) => rect.width > 0 && rect.height > 0);
    if (!canvases.some(({ rect }) => x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom)) { hide(); return; }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const resolution = Math.round(LENS_SIZE * dpr);
    if (lens.width !== resolution || lens.height !== resolution) lens.width = lens.height = resolution;
    const ctx = lens.getContext("2d");
    if (!ctx) { hide(); return; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = getComputedStyle(stage).backgroundColor;
    ctx.fillRect(0, 0, LENS_SIZE, LENS_SIZE);
    ctx.imageSmoothingQuality = "high";
    const half = LENS_SIZE / (2 * MAGNIFICATION);
    // Intersect with the sampled field, rather than drawing huge zoomed pages
    // into the small lens. Adjacent pages remain visible across the gutter.
    for (const { canvas, rect } of canvases) {
      const left = Math.max(rect.left, x - half), right = Math.min(rect.right, x + half);
      const top = Math.max(rect.top, y - half), bottom = Math.min(rect.bottom, y + half);
      if (right <= left || bottom <= top) continue;
      const sx = canvas.width / rect.width, sy = canvas.height / rect.height;
      ctx.drawImage(canvas, (left - rect.left) * sx, (top - rect.top) * sy, (right - left) * sx, (bottom - top) * sy,
        (left - x + half) * MAGNIFICATION, (top - y + half) * MAGNIFICATION,
        (right - left) * MAGNIFICATION, (bottom - top) * MAGNIFICATION);
    }
    lens.style.left = `${x - bounds.left}px`;
    lens.style.top = `${y - bounds.top}px`;
    lens.hidden = false;
    stage.dataset.loupeVisible = "true";
  }
  function schedule() { if (!frame) frame = requestAnimationFrame(draw); }
  function move(event: PointerEvent) {
    if (event.pointerType === "touch" || event.buttons !== 0) { leave(); return; }
    pointer = { x: event.clientX, y: event.clientY };
    schedule();
  }
  function leave() { pointer = undefined; cancelAnimationFrame(frame); frame = 0; hide(); }
  stage.addEventListener("pointermove", move);
  stage.addEventListener("pointerleave", leave);
  stage.addEventListener("pointerdown", leave);
  container.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("blur", leave);
  const observer = new ResizeObserver(schedule);
  observer.observe(stage);
  observer.observe(container);
  return () => {
    leave(); observer.disconnect(); lens.remove(); lens.width = lens.height = 0;
    stage.removeEventListener("pointermove", move);
    stage.removeEventListener("pointerleave", leave);
    stage.removeEventListener("pointerdown", leave);
    container.removeEventListener("scroll", schedule);
    window.removeEventListener("blur", leave);
  };
}
