// Browser-only photo helpers. Re-encoding through a canvas also drops EXIF (no GPS leaves the phone).

export async function loadBitmap(file: Blob): Promise<ImageBitmap> {
  return createImageBitmap(file, { imageOrientation: "from-image" });
}

async function encode(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode"))), "image/jpeg", quality),
  );
}

/** Shrinks a photo so its longer side is at most `maxSide` and returns a JPEG. */
export async function resizeImage(file: Blob, maxSide = 1280, quality = 0.82): Promise<Blob> {
  const bitmap = await loadBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return encode(canvas, quality);
}

/** A square crop of `bitmap` (side `side` in image pixels, centred on cx/cy) as a `out`×`out` JPEG. */
export async function cropSquare(bitmap: ImageBitmap, cx: number, cy: number, side: number, out = 512, quality = 0.88): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = out;
  canvas.height = out;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out, out);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, cx - side / 2, cy - side / 2, side, side, 0, 0, out, out);
  return encode(canvas, quality);
}

export function jpegFile(blob: Blob, name = "photo.jpg"): File {
  return new File([blob], name, { type: "image/jpeg" });
}
