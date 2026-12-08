/**
 * What a page decides about a file before it draws it (the Swift `MessageFiles`, `FileRow`, `ThumbnailRow` and
 * `Thumbnail`): which bytes are an image, which names and messages ask for one, and the words of a size.
 */
import { shown } from "../markdown/marks.ts";
import type { Body, FileInfo } from "../reading/message.ts";

/** The four types drawn as an image, each with its first bytes; `null` stands for any byte (a WebP's length). */
const SIGNATURES: [string, (number | null)[]][] = [
  ["image/png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  ["image/jpeg", [0xff, 0xd8, 0xff]],
  ["image/gif", [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]],
  ["image/gif", [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]],
  ["image/webp", [0x52, 0x49, 0x46, 0x46, null, null, null, null, 0x57, 0x45, 0x42, 0x50]],
];

/** The image type `bytes` say they are, whatever the file was named or its sender said; none for any other bytes. */
export const imageType = (bytes: Uint8Array): string | undefined =>
  SIGNATURES.find(([, start]) => start.every((b, i) => b === null || bytes[i] === b))?.[0];

/** The last part of a path, as `lastPathComponent` reads it; empty for a path of slashes alone. */
function lastPart(path: string): string {
  // By hand: a pattern anchored at the end is quadratic on a long run of slashes, and the path is a bot's.
  let end = path.length;
  while (end > 0 && path[end - 1] === "/") end--;
  return end === 0 ? "" : path.slice(path.lastIndexOf("/", end - 1) + 1, end);
}

const EXTENSIONS: ReadonlySet<string> = new Set(["png", "jpg", "jpeg", "gif", "webp"]);

/** Whether `name` ends in an image extension, as the system reads extensions: `.png` and `..png` have none. */
export function isImageName(name: string): boolean {
  const last = lastPart(name);
  const dot = last.lastIndexOf(".");
  const stem = last.slice(0, Math.max(dot, 0));
  return stem !== "" && stem !== "." && EXTENSIONS.has(last.slice(dot + 1).toLowerCase());
}

/** Whether a message draws its files under its text: a person's prompt, or a person's text. A bot's file is its own body. */
export const showsFiles = (body: Body, files: readonly FileInfo[], isBot: boolean): boolean =>
  !isBot &&
  files.length > 0 &&
  (body.is === "prompt" || (body.is === "text" && body.say === undefined));

/**
 * A call's images with their names: the one image read from a path that ends in an image extension takes the path's last
 * part (#169), unless that part holds a code point the call's path is drawn with as a number.
 */
export function titledImages(files: readonly FileInfo[], path?: string): readonly FileInfo[] {
  const [first] = files;
  if (files.length !== 1 || !first || path === undefined) return files;
  const name = lastPart(path);
  return isImageName(name) && shown(name) === name ? [{ ...first, name }] : files;
}

/** Each unit past the byte, with the decimals it is written with. */
const UNITS: [string, number][] = [
  ["KB", 0],
  ["MB", 1],
  ["GB", 2],
  ["TB", 2],
  ["PB", 2],
];

/** A file's size as the system's file style writes it (units of 1000), with the region's decimal mark. */
export function byteSize(bytes: number, locale?: string): string {
  if (bytes === 0) return "Zero KB";
  if (bytes === 1) return "1 byte";
  if (bytes < 1000) return `${bytes} bytes`;
  let at = 0;
  let unit = 1000;
  for (;;) {
    const [name, decimals] = UNITS[at] as [string, number];
    const scale = 10 ** decimals;
    // Rounded before it is compared, so that 999,500 bytes are `1 MB` and never `1000 KB`.
    const rounded = Math.round(bytes / (unit / scale));
    if (rounded < 1000 * scale || at === UNITS.length - 1) {
      const digits = new Intl.NumberFormat(locale, { maximumFractionDigits: decimals });
      return `${digits.format(rounded / scale)} ${name}`;
    }
    at++;
    unit *= 1000;
  }
}
