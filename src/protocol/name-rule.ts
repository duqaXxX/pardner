/**
 * The one rule of which code points a name may not hold, for a person, a device and a bot alike,
 * and of which texts read as a name or as a folder: written once, so that the profile, the bot's state,
 * the entry box and the app agree.
 */

import type { Platform } from "./platform.ts";

// Only what needs no Unicode table, so that Node and a future iPhone shell's JavaScriptCore give one verdict
// (bot profile design 3.1):
// a C0 or C1 control, a line or paragraph separator, or a lone surrogate, which a UTF-8 encoder turns into
// U+FFFD so that two strings that differ would look alike. Iterating by code point leaves a lone
// surrogate as one unit in U+D800 to U+DFFF.
/** Whether a code point is a control, a line or paragraph separator or a lone surrogate. */
export const hidden = (c: number): boolean =>
  c <= 0x1f ||
  (c >= 0x7f && c <= 0x9f) ||
  c === 0x2028 ||
  c === 0x2029 ||
  (c >= 0xd800 && c <= 0xdfff);
// No name can pass for another: the refusals of `hidden` (a control, a line or paragraph
// separator, a lone surrogate), Unicode's default-ignorable code points, which render as nothing
// (DerivedCoreProperties.txt, Unicode 18.0.0, read 2026-11-20), and the interlinear annotations. The
// ranges are written here rather than read from an engine's Unicode tables, so that every engine
// gives one verdict, as `hidden` does.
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
/** Whether a code point may not stand in a person's, a device's or a bot's name. */
export const hiddenInName = (c: number): boolean =>
  hidden(c) || INVISIBLE.some(([from, to]) => c >= from && c <= to);

/** Whether `v` is text of `min` to `max` code points with no hidden one (`hiddenInName`): the codecs' one text rule. */
export const text = (v: unknown, min: number, max: number): v is string => {
  // A code point is one or two UTF-16 units: a longer string is refused before it is split.
  if (typeof v !== "string" || v.length > 2 * max) return false;
  const points = [...v];
  return (
    points.length >= min &&
    points.length <= max &&
    points.every((p) => !hiddenInName(p.codePointAt(0) as number))
  );
};

export const MAX_NAME_BYTES = 64;

/**
 * Whether `name` may travel as a device's: 1 to 64 bytes of UTF-8 (a lone surrogate is not), with no hidden
 * character and no space at either end, as a bot's profile name.
 */
export function checkPairingName(platform: Platform, name: string): boolean {
  const bytes = platform.utf8Encode(name);
  if (bytes.length < 1 || bytes.length > MAX_NAME_BYTES) return false;
  if (name.startsWith(" ") || name.endsWith(" ")) return false;
  for (const p of name) if (hiddenInName(p.codePointAt(0) as number)) return false;
  const back = platform.utf8Decode(bytes);
  return back.ok && back.value === name;
}

/** `name` as a device may carry it (entry design 7): without the characters a name may not hold, cut to 64 bytes; "" when nothing is left. */
export function fitPairingName(platform: Platform, name: string): string {
  let kept = "";
  for (const point of name) {
    if (hiddenInName(point.codePointAt(0) as number)) continue;
    if (platform.utf8Encode(kept + point).length > MAX_NAME_BYTES) break;
    kept += point;
  }
  return kept.trim();
}

const MAX_FOLDER = 1_024;

/**
 * Whether `v` is the text of a folder: 1 to 1,024 code points with no control character, line or
 * paragraph separator or lone surrogate (`hidden`). The rule of the folder list and of a channel's
 * folder in the bot's state; neither refuses an emoji's variation selector or joiner.
 */
export function folderText(v: unknown): v is string {
  if (typeof v !== "string" || v.length > 2 * MAX_FOLDER) return false;
  let length = 0;
  for (const point of v) {
    length += 1;
    if (hidden(point.codePointAt(0) as number)) return false;
  }
  return length >= 1 && length <= MAX_FOLDER;
}
