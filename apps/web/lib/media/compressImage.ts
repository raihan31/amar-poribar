/**
 * Shrinks a receipt photo before it leaves the device (FR-TXN-07): longest edge 1280 px, JPEG quality
 * 0.8 down to 0.5 until the file is at most 300 KB. Input over 5 MB is refused up front.
 */
export const MAX_INPUT_BYTES = 5 * 1024 * 1024;
export const MAX_OUTPUT_BYTES = 300 * 1024;
export const MAX_EDGE = 1280;
const QUALITIES = [0.8, 0.7, 0.6, 0.5];
/** After the quality loop, shrink the picture by this factor until it fits (bounded). */
const SHRINK = 0.8;
const MAX_SHRINKS = 6;

export class ImageTooLargeError extends Error {
  constructor() {
    super("image_too_large");
    this.name = "ImageTooLargeError";
  }
}

export interface CompressedImage {
  blob: Blob;
  width: number;
  height: number;
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode_failed"))), "image/jpeg", quality),
  );
}

export async function compressImage(file: Blob): Promise<CompressedImage> {
  if (file.size > MAX_INPUT_BYTES) throw new ImageTooLargeError();
  const bitmap = await createImageBitmap(file);
  try {
    let scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    let last: CompressedImage | null = null;
    for (let round = 0; round <= MAX_SHRINKS; round++) {
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d")?.drawImage(bitmap, 0, 0, width, height);
      for (const q of QUALITIES) {
        const blob = await toBlob(canvas, q);
        last = { blob, width, height };
        if (blob.size <= MAX_OUTPUT_BYTES) return last;
      }
      scale *= SHRINK;
    }
    return last as CompressedImage;
  } finally {
    bitmap.close?.();
  }
}
