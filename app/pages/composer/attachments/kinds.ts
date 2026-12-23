/**
 * The types and names of a composer's files, with no DOM: a type is told by the name's extension as `UTType(filenameExtension:)`
 * does, the kind of a picture by its first bytes (Chromium's own sniff is not reachable from a page), and a picture's name takes the
 * extension of the type it ends as.
 */
import { UNTYPED } from "../../../composer-rules.ts";

/** The extensions the page knows, the first of a type being the one a name is given. */
const TYPES: readonly (readonly [string, string])[] = [
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["tiff", "image/tiff"],
  ["tif", "image/tiff"],
  ["heic", "image/heic"],
  ["heif", "image/heif"],
  ["avif", "image/avif"],
  ["bmp", "image/bmp"],
  ["svg", "image/svg+xml"],
  ["ico", "image/vnd.microsoft.icon"],
  ["pdf", "application/pdf"],
  ["txt", "text/plain"],
  ["md", "text/markdown"],
  ["csv", "text/csv"],
  ["html", "text/html"],
  ["htm", "text/html"],
  ["json", "application/json"],
  ["xml", "application/xml"],
  ["zip", "application/zip"],
  ["gz", "application/gzip"],
  ["mp3", "audio/mpeg"],
  ["wav", "audio/wav"],
  ["mp4", "video/mp4"],
  ["mov", "video/quicktime"],
];

/** The pictures a bot reads: any other is written again as a JPEG, or goes as the file it is. */
export const KEPT_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

/** A name's extension, lower case and with no dot; none for a name that starts or ends with its only dot, as the system's path rules read it. */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : "";
}

/** The type a name's extension stands for, when the page knows it. */
export const typeOfName = (name: string): string | undefined =>
  TYPES.find(([extension]) => extension === extensionOf(name))?.[1];

/** The type a file goes as: its extension's, else the one for a file of no known kind. */
export const typeOfFile = (name: string): string => typeOfName(name) ?? UNTYPED;

/** The extension a type is named with, when the page knows it. */
export const extensionOfType = (type: string): string | undefined =>
  TYPES.find(([, kind]) => kind === type)?.[0];

/**
 * Whether a type is read as a picture when a file is picked, pasted or dropped (any `image/*`): the page decodes it and the file is held as
 * one of the four types of `isPicture`, or as a file when the page cannot read it. A file already held is judged by `isPicture`.
 */
export const isPictureType = (type: string) => type.startsWith("image/");

const startsWith = (bytes: Uint8Array, at: number, signature: readonly number[]) =>
  signature.every((byte, i) => bytes[at + i] === byte);
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

/** The kept type that `bytes` begin as (PNG, JPEG, GIF, WebP), or none: the type a bot is told is the bytes', never a name's. */
export function sniff(bytes: Uint8Array): string | undefined {
  if (startsWith(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, 0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, 0, ascii("GIF87a")) || startsWith(bytes, 0, ascii("GIF89a")))
    return "image/gif";
  if (startsWith(bytes, 0, ascii("RIFF")) && startsWith(bytes, 8, ascii("WEBP")))
    return "image/webp";
  return undefined;
}

/** The extension a file of `type` is named with: the page's own, else the type's subtype when it is a short plain token (`image/jxl`), else none. */
function extensionFor(type: string): string | undefined {
  const known = extensionOfType(type);
  if (known) return known;
  const subtype = type.slice(type.indexOf("/") + 1);
  return /^[a-z0-9]{1,5}$/.test(subtype) ? subtype : undefined;
}

/** `name` for a file of `type`: kept when its extension is already one of that type's, else its extension replaced (`Screenshot.tiff` as a PNG is `Screenshot.png`). */
export function renamed(name: string, type: string): string {
  if (typeOfName(name) === type) return name;
  // The cut is the name's own: its lower-cased copy may be longer (`İ` becomes two code units).
  const base = extensionOf(name) === "" ? name : name.slice(0, name.lastIndexOf("."));
  const extension = extensionFor(type);
  return extension ? `${base}.${extension}` : base;
}
