import { afterEach, describe, expect, it, vi } from "vitest";
import { compressImage, ImageTooLargeError, MAX_EDGE, MAX_INPUT_BYTES, MAX_OUTPUT_BYTES } from "./compressImage";

/** Canvas mock: output size grows with area and quality, so the quality loop has something to do. */
function mockCanvas(srcW: number, srcH: number) {
  const drawn: { w: number; h: number }[] = [];
  const qualities: number[] = [];
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({ width: srcW, height: srcH, close: () => undefined })),
  );
  const realCreate = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
    if (tag !== "canvas") return realCreate(tag);
    const c = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: () => drawn.push({ w: c.width, h: c.height }) }),
      toBlob: (cb: (b: Blob | null) => void, type: string, q: number) => {
        qualities.push(q);
        cb(new Blob([new Uint8Array(Math.round(c.width * c.height * q * 0.4))], { type }));
      },
    };
    return c as unknown as HTMLCanvasElement;
  }) as typeof document.createElement);
  return { drawn, qualities };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("compressImage", () => {
  it("output ≤ 300 KB and max edge 1280", async () => {
    const m = mockCanvas(4000, 3000);
    const out = await compressImage(new File([new Uint8Array(2_000_000)], "memo.jpg", { type: "image/jpeg" }));
    expect(out.blob.size).toBeLessThanOrEqual(MAX_OUTPUT_BYTES);
    expect(Math.max(out.width, out.height)).toBeLessThanOrEqual(MAX_EDGE);
    expect(out.blob.type).toBe("image/jpeg");
    expect(Math.max(...m.drawn.map((d) => Math.max(d.w, d.h)))).toBeLessThanOrEqual(1280);
    expect(m.qualities[0]).toBe(0.8);
    expect(Math.min(...m.qualities)).toBeGreaterThanOrEqual(0.5);
  });

  it("rejects over 5 MB", async () => {
    mockCanvas(100, 100);
    const big = new File([new Uint8Array(MAX_INPUT_BYTES + 1)], "big.jpg", { type: "image/jpeg" });
    await expect(compressImage(big)).rejects.toBeInstanceOf(ImageTooLargeError);
    expect(createImageBitmap).not.toHaveBeenCalled();
  });
});
