/**
 * The page's decoder and encoder for `picture.ts`: Chromium's own `createImageBitmap`, with the file's
 * orientation applied, and a 2D canvas, whose output carries none of the file's metadata. What it cannot
 * decode (HEIC, TIFF) goes to `picture:convert`, in a window that may ask it.
 */
import type { HostApi } from "../../host-interface.ts";
import type { PictureTools, Square } from "./picture.ts";

/** A square canvas of `side` pixels and what draws on it. */
function canvasOf(side: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = side;
  const context = canvas.getContext("2d") as CanvasRenderingContext2D;
  context.imageSmoothingQuality = "high";
  return { canvas, context };
}

/** A canvas of `side` pixels with `source` drawn over the whole of it, on `ground` if any. */
function drawn(side: number, source: CanvasImageSource, ground?: string): HTMLCanvasElement {
  const { canvas, context } = canvasOf(side);
  if (ground !== undefined) {
    context.fillStyle = ground;
    context.fillRect(0, 0, side, side);
  }
  context.drawImage(source, 0, 0, side, side);
  return canvas;
}

const encoded = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Uint8Array>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob === null) return reject(new Error("the canvas wrote no picture"));
        void blob.arrayBuffer().then((bytes) => resolve(new Uint8Array(bytes)), reject);
      },
      type,
      quality,
    );
  });

/** The centre square of `bitmap` at `side` pixels, which closes the bitmap. */
function squareOf(bitmap: ImageBitmap, side: number): Square {
  const short = Math.min(bitmap.width, bitmap.height);
  const left = Math.floor((bitmap.width - short) / 2);
  const top = Math.floor((bitmap.height - short) / 2);
  const { canvas, context } = canvasOf(side);
  context.drawImage(bitmap, left, top, short, short, 0, 0, side, side);
  bitmap.close();
  return {
    side,
    transparent() {
      const { data } = context.getImageData(0, 0, side, side);
      for (let i = 3; i < data.length; i += 4) if ((data[i] as number) < 255) return true;
      return false;
    },
    png: (size) => encoded(size === side ? canvas : drawn(size, canvas), "image/png"),
    // JPEG has no alpha: what was clear is white, not black.
    jpeg: (quality) => encoded(drawn(side, canvas, "white"), "image/jpeg", quality),
  };
}

/** The page's own decoder and encoder alone: what it cannot read stays unread. */
export const webDecoder: PictureTools = {
  async decode(bytes) {
    const bitmap = await createImageBitmap(new Blob([bytes.slice()]), {
      imageOrientation: "from-image",
    }).catch(() => undefined);
    return (
      bitmap && {
        width: bitmap.width,
        height: bitmap.height,
        square: (side) => squareOf(bitmap, side),
      }
    );
  },
};

/** The picture tools of a page that may ask `sips` for what it cannot read. */
export const webPictures = (host: Pick<HostApi, "convertPicture">): PictureTools => ({
  ...webDecoder,
  convert: (bytes) => host.convertPicture({ bytes }),
});
