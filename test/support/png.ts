import { crc32, deflateSync } from "node:zlib";

/** A PNG of 8 bits a channel from its filtered rows: colour type 0 is grey, 6 is RGBA. */
function encoded(width: number, height: number, colourType: 0 | 6, rows: Buffer): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, colourType, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A grey PNG of this size. */
export function png(width: number, height: number): Uint8Array {
  const rows = Buffer.alloc((width + 1) * height, 128);
  for (let y = 0; y < height; y++) rows[y * (width + 1)] = 0;
  return new Uint8Array(encoded(width, height, 0, rows));
}

export type Colour = [number, number, number, number];
export const CLEAR: Colour = [0, 0, 0, 0];

/** An RGBA PNG of `width` by `height` pixels, each as `pixel` says. */
export function rgba(
  width: number,
  height: number,
  pixel: (x: number, y: number) => Colour,
): Uint8Array {
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) rows.set(pixel(x, y), y * (width * 4 + 1) + 1 + x * 4);
  return new Uint8Array(encoded(width, height, 6, rows));
}

/** Grain that no encoder shrinks, the same at each run, its rows over `clearTo` transparent. */
export function noise(side: number, clearTo = 0): Uint8Array {
  let state = 7;
  const next = () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return (state >> 16) & 255;
  };
  return rgba(side, side, (_, y) => (y < clearTo ? CLEAR : [next(), next(), next(), 255]));
}
