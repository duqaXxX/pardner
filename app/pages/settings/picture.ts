/**
 * What the app does with the file the owner chose as a picture (P9 design 4.5):
 * any image the page or `sips` decodes, cut to the centre square at 256 pixels at most. The avatar of
 * a bot that takes no card is kept as that PNG; a person's picture and a card's travel, so each is encoded again until it fits. The decoder and
 * the encoder are given (`picture-web.ts`): this file only says which steps are taken.
 */
import { MAX_PICTURE, MAX_PICTURE_SOURCE, type Results } from "../../host-interface.ts";

/** The side kept, at most, and the shortest side an image may have. */
const SIDE = 256;
const LEAST = 16;
// The steps of a person's picture that does not fit: the sides of a transparent one, then the JPEG
// qualities, in whole percents so that the last step is reached.
const SIDES = [192, 128, 96, 64];
const QUALITIES = [85, 75, 65, 55, 45, 35, 25, 15].map((percent) => percent / 100);

/** Why a file is no picture, each with the line the owner reads. */
export const REFUSAL_LINES = {
  "too-large": "The image is larger than 32 MB.",
  unreadable: "Pardner cannot read this file as an image.",
  "too-small": "The image is smaller than 16 pixels a side.",
  unfit: "Pardner could not make this picture small enough. Try another one.",
} as const;
export type Refusal = keyof typeof REFUSAL_LINES;

/** A file the owner chose or dropped: its size is judged before its bytes are read. */
export interface PictureSource {
  size: number;
  read(): Promise<Uint8Array>;
}

/** The centre square of a decoded picture, `side` pixels across, drawn on a canvas of its own: it keeps none of the file's metadata. */
export interface Square {
  readonly side: number;
  /** Whether any pixel is less than opaque. */
  transparent(): boolean;
  /** At `side` pixels, never more than the square's own. */
  png(side: number): Promise<Uint8Array>;
  /** At the square's own side, on white. */
  jpeg(quality: number): Promise<Uint8Array>;
}

export interface PictureTools {
  /** The picture, orientation applied; undefined for bytes the page cannot decode. */
  decode(
    bytes: Uint8Array,
  ): Promise<{ width: number; height: number; square(side: number): Square } | undefined>;
  /** `picture:convert`: what `sips` makes of a file the page cannot decode. A window that may not ask it has none. */
  convert?(bytes: Uint8Array): Promise<Results["picture:convert"]>;
}

export type Made = { bytes: Uint8Array } | { refused: Refusal };

/** The square of the chosen file, or why there is none. */
async function squareOf(source: PictureSource, tools: PictureTools): Promise<Square | Refusal> {
  if (source.size > MAX_PICTURE_SOURCE) return "too-large";
  const bytes = await source.read().catch(() => undefined);
  if (bytes === undefined || bytes.length === 0) return "unreadable";
  // A file that grew since its size was read is refused, not cut.
  if (bytes.length > MAX_PICTURE_SOURCE) return "too-large";
  let picture = await tools.decode(bytes);
  if (picture === undefined) {
    const converted = await tools.convert?.(bytes).catch(() => undefined);
    if (converted?.is === "refused") return converted.why;
    picture = converted && (await tools.decode(converted.bytes));
  }
  if (picture === undefined) return "unreadable";
  const short = Math.min(picture.width, picture.height);
  return short < LEAST ? "too-small" : picture.square(Math.min(short, SIDE));
}

/** The PNG a bot's avatar is kept as. */
export async function botAvatar(source: PictureSource, tools: PictureTools): Promise<Made> {
  const square = await squareOf(source, tools);
  return typeof square === "string"
    ? { refused: square }
    : { bytes: await square.png(square.side) };
}

/**
 * A person's picture, in `limit` bytes at most (`MAX_ICON` of the protocol). Opaque: a PNG if it fits,
 * else a JPEG at falling qualities. With transparency anywhere: a PNG at its side and then smaller ones,
 * and only then a JPEG, which has no alpha.
 */
export async function personPicture(
  source: PictureSource,
  tools: PictureTools,
  limit = MAX_PICTURE,
): Promise<Made> {
  const square = await squareOf(source, tools);
  if (typeof square === "string") return { refused: square };
  const sides = square.transparent() ? SIDES.filter((side) => side <= square.side) : [];
  for (const side of new Set([square.side, ...sides])) {
    const bytes = await square.png(side);
    if (bytes.length <= limit) return { bytes };
  }
  for (const quality of QUALITIES) {
    const bytes = await square.jpeg(quality);
    if (bytes.length <= limit) return { bytes };
  }
  return { refused: "unfit" };
}
