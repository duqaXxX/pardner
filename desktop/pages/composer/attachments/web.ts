/**
 * The web platform under `read.ts`'s ports: `File.arrayBuffer()`, `createImageBitmap` and `OffscreenCanvas`. A thin layer, tested in
 * a real window (`test/desktop/window/attachments.window.ts`); the rules are `read.ts`'s.
 */
import type { Ports } from "./read.ts";

/** The bytes of a `Blob`, read once. */
export async function readBytes(file: Blob): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}

/** An image the engine decodes, at the size it has once its orientation is applied; none for bytes that are no image it knows. */
async function bitmapOf(bytes: Uint8Array, type: string): Promise<ImageBitmap | undefined> {
  try {
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type }));
    if (bitmap.width > 0 && bitmap.height > 0) return bitmap;
    bitmap.close();
  } catch {
    // An engine that cannot decode these bytes says so by rejecting: that is the answer.
  }
  return undefined;
}

export async function decode(
  bytes: Uint8Array,
  type: string,
): Promise<{ width: number; height: number } | undefined> {
  const bitmap = await bitmapOf(bytes, type);
  if (!bitmap) return undefined;
  const { width, height } = bitmap;
  bitmap.close();
  return { width, height };
}

export async function encode(
  bytes: Uint8Array,
  type: string,
  maxSide: number,
  quality: number,
): Promise<Uint8Array | undefined> {
  const bitmap = await bitmapOf(bytes, type);
  if (!bitmap) return undefined;
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) return undefined;
    // A JPEG has no alpha: a transparent picture would turn black. The matte is the file's, not a theme's colour.
    context.fillStyle = "white";
    context.fillRect(0, 0, width, height);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    return new Uint8Array(await blob.arrayBuffer());
  } catch {
    return undefined;
  } finally {
    bitmap.close();
  }
}

/** The three ports of the web platform; the page adds what its draft knows (`ready`, `held`, `number`, `attach`). */
export const webPorts: Pick<Ports<File>, "readBytes" | "decode" | "encode"> = {
  readBytes,
  decode,
  encode,
};
