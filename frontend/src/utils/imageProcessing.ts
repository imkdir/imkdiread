function renderImage(bitmap: ImageBitmap, maxSide: number, square = false) {
  const width = square ? Math.min(bitmap.width, bitmap.height) : bitmap.width;
  const height = square ? width : bitmap.height;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Couldn’t process this image.");
  context.drawImage(bitmap, (bitmap.width - width) / 2, (bitmap.height - height) / 2,
    width, height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function encode(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Couldn’t encode this image.")), type, quality);
  });
}

async function smallerJpeg(file: File, bitmap: ImageBitmap, maxSide: number) {
  if (file.type !== "image/jpeg" || file.size < 96 * 1024) return file;
  const resized = await encode(renderImage(bitmap, maxSide), "image/jpeg", 0.87);
  return resized.size < file.size ? new File([resized], file.name, { type: resized.type }) : file;
}

async function stillWallpaperFormat(file: File) {
  if (file.type === "image/jpeg") return "image/jpeg";
  if (file.type === "image/webp") {
    const bytes = new Uint8Array(await file.slice(0, 21).arrayBuffer());
    const extended = String.fromCharCode(...bytes.subarray(12, 16)) === "VP8X";
    if (bytes.length === 21 && (!extended || !(bytes[20] & 2))) return "image/webp";
  }
  if (file.type === "image/png") {
    // APNG declares animation before the first image data chunk. Leave files
    // with a larger header untouched rather than risk flattening an animation.
    const bytes = await file.slice(0, 64 * 1024).arrayBuffer();
    const view = new DataView(bytes);
    for (let offset = 8; offset + 8 <= bytes.byteLength;) {
      const chunk = view.getUint32(offset + 4);
      if (chunk === 0x6163544c) break; // acTL
      if (chunk === 0x49444154) return "image/webp"; // IDAT
      offset += 12 + view.getUint32(offset);
    }
  }
}

export async function prepareJpegUpload(file: File, maxSide = 1440) {
  if (file.type !== "image/jpeg" || file.size < 96 * 1024) return file;
  try {
    const bitmap = await createImageBitmap(file);
    try { return await smallerJpeg(file, bitmap, maxSide); }
    finally { bitmap.close(); }
  } catch { return file; }
}

export async function prepareProfileImage(file: File, maxSide: number) {
  const bitmap = await createImageBitmap(file);
  try { return await encode(renderImage(bitmap, maxSide), "image/jpeg", 0.88); }
  finally { bitmap.close(); }
}

export async function prepareWallpaper(file: File) {
  try {
    const bitmap = await createImageBitmap(file);
    try {
      let image: Blob = file;
      if (file.size >= 96 * 1024) {
        const type = await stillWallpaperFormat(file);
        if (type) {
          const resized = await encode(renderImage(bitmap, 2560), type, 0.87).catch(() => undefined);
          if (resized?.type === type && resized.size < file.size) image = resized;
        }
      }
      const thumbnail = await encode(renderImage(bitmap, 384, true), "image/webp", 0.8).catch(() => undefined);
      return { image, thumbnail: thumbnail && thumbnail.size < image.size && thumbnail.size <= 256 * 1024 ? thumbnail : undefined };
    } finally { bitmap.close(); }
  } catch { return { image: file, thumbnail: undefined }; }
}

// Decode one folder photo at a time so opening a grid cannot decode a batch
// of camera originals simultaneously.
let thumbnailQueue = Promise.resolve();

export function photoThumbnail(image: Blob, signal: AbortSignal) {
  const next = thumbnailQueue.then(async () => {
    signal.throwIfAborted();
    if (image.size < 64 * 1024) return image;
    const bitmap = await createImageBitmap(image);
    try {
      signal.throwIfAborted();
      return await encode(renderImage(bitmap, 384, true), "image/webp", 0.8);
    } finally { bitmap.close(); }
  });
  thumbnailQueue = next.then(() => {}, () => {});
  return next.catch(() => {
    signal.throwIfAborted();
    return image;
  });
}
