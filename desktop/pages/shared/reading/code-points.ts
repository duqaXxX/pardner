/** The code points the protocol's text rules refuse (`hidden` and `hiddenInName` of `src/protocol/name-rule.ts`), written here once for the page. */

/**
 * Whether a code point is a control, a line or paragraph separator or a lone surrogate (which a Swift string cannot hold and a page's
 * can, so that the protocol's rule lists it).
 */
export const hidden = (c: number): boolean =>
  c <= 0x1f ||
  (c >= 0x7f && c <= 0x9f) ||
  c === 0x2028 ||
  c === 0x2029 ||
  (c >= 0xd800 && c <= 0xdfff);

/** Code points that render as nothing (Unicode 18.0.0, as the protocol lists them). */
const INVISIBLE: readonly (readonly [number, number])[] = [
  [0x00ad, 0x00ad],
  [0x034f, 0x034f],
  [0x061c, 0x061c],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x206f],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff0, 0xfffb],
  [0x1bca0, 0x1bca3],
  [0x1d173, 0x1d17a],
  [0xe0000, 0xe0fff],
];

/** `hidden`, or a code point that renders as nothing. */
export const hiddenInName = (c: number): boolean =>
  hidden(c) || INVISIBLE.some(([from, to]) => c >= from && c <= to);

/** Whether `text` holds from `least` to `most` code points and none that `refused` names. */
export function fits(
  text: string,
  least: number,
  most: number,
  refused: (c: number) => boolean,
): boolean {
  let count = 0;
  for (const char of text) {
    if (++count > most || refused(char.codePointAt(0) as number)) return false;
  }
  return count >= least;
}
