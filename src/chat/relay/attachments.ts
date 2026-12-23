/**
 * The files of a prompt, once the bot holds them (attachments design 3.4), with the earlier Slack product's rules: an image goes into
 * the prompt as an image part, any other file is saved to a private folder and its path joins the prompt. One file
 * refused stops the whole message: a prompt without its attachment would mislead the agent.
 */
import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { lstat, mkdir, readdir, unlink, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import type { ImageLimits, ImagePart, PromptContent, TextPart } from "../../agent/seam.ts";
import type { Clock } from "../../clock.ts";
import { fill } from "../../core/port.ts";
import { getLogger } from "../../log.ts";
import { readImageList } from "../../protocol/image-list.ts";
import type { MessageFile } from "../../protocol/messages.ts";
import type { Bytes } from "../../protocol/platform.ts";
import { errorName } from "../../values.ts";
import { toHex } from "./hex.ts";

export const logger = getLogger("pardner.chat.relay.attachments");

// What an image must be is the agent's (`Capabilities.images`): the chat passes its limits in and holds none.
// The image types `imageSize` can measure: the name the owner reads, and the first bytes the type begins with.
const FORMATS: Record<string, { name: string; signature: string }> = {
  "image/png": { name: "PNG", signature: "\x89PNG" },
  "image/jpeg": { name: "JPEG", signature: "\xff\xd8" },
  "image/gif": { name: "GIF", signature: "GIF8" },
  "image/webp": { name: "WebP", signature: "RIFF" },
};
const OCTET_STREAM = "application/octet-stream";
export const FILE_LIMIT = 100 * 1024 * 1024;
// The files that are not images the agent receives: any text/* type, plus these (the earlier Slack product, 2026-09-25).
const FILE_TYPES = new Set([
  "application/pdf",
  "application/json",
  "application/xml",
  "application/yaml",
  "application/x-yaml",
  "application/javascript",
  "application/x-sh",
  "application/sql",
  "application/toml",
  "application/x-ipynb+json",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/zip", // passed unopened: the session unpacks it as a terminal session does
]);
// Saved files outlive a restart, since the resumed conversation names them.
export const KEEP_SECONDS = 3 * 24 * 3600;
export const SWEEP_EVERY_SECONDS = 6 * 3600; // the cadence of the core's cleanup (`CLEAN_EVERY_SECONDS`)
const NAME_LIMIT = 255; // bytes in a file name on APFS

// What the owner reads in the thread: the earlier product's `UPLOAD_*` texts, the bot where it named itself.
const NOT_SENT = "Nothing was sent to the bot: {name} {reason}. Send the message again without it.";
const IMAGE_TYPE = "is an image of type `{mimetype}`, and the bot reads {readable}";
const IMAGE_SIZE = "is {size}, over the {limit} the bot accepts for an image";
const IMAGE_SIDE_TEXT =
  "is {width}x{height} px, over the {side}x{side} px the bot accepts for an image";
const FILE_TYPE =
  "is a `{mimetype}` file, and the bot passes on only text, source code, PDF, JSON, XML, YAML, " +
  "notebook, Excel (.xls, .xlsx), Word (.docx), PowerPoint (.pptx) and zip files";
const FILE_SIZE = "is {size}, over the {limit} limit for a file";
const TOO_MANY =
  "Nothing was sent to the bot: the message has {count} images, over the {limit} one message takes.";
const TOO_HEAVY =
  "Nothing was sent to the bot: its images total {size}, over the {limit} one message takes.";

/** A file could not be saved; the message says why, for the owner. */
export class SaveFailed extends Error {
  override name = "SaveFailed";
}

const megabytes = (size: number) => `${(size / (1024 * 1024)).toFixed(1)}MB`;

/** `size` and its `limit` as the owner reads them: a size over its limit never reads the same, so equal megabytes give bytes. */
function overLimit(size: number, limit: number): { size: string; limit: string } {
  if (megabytes(size) !== megabytes(limit))
    return { size: megabytes(size), limit: megabytes(limit) };
  return {
    size: `${size.toLocaleString("en-US")} bytes`,
    limit: `${limit.toLocaleString("en-US")} bytes`,
  };
}

/**
 * A declared type or name made safe where it is written: for a refusal's text the backtick that quotes it, and for
 * the saved name nothing that ends a line (a line break or another control character), so the list of paths in the
 * prompt stays one path to a line.
 */
const CONTROLS = /[\p{Cc}\u2028\u2029]/gu;
const forRefusal = (text: string) => text.replace(CONTROLS, "").replaceAll("`", "");
const forSavedName = (text: string) => text.replace(CONTROLS, "_");

const isImage = (type: string) => type.startsWith("image/");

/** The type refusal's reason: the declared types the chat can measure, named as "A, B and C", or none. */
function wrongType(type: string, images: ImageLimits | undefined): string {
  const names = (images?.types ?? []).flatMap((t) => FORMATS[t]?.name ?? []);
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  return fill(IMAGE_TYPE, {
    mimetype: forRefusal(type),
    readable: list ? `only ${list} images` : "no images",
  });
}

const be16 = (b: Bytes, at: number) => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const le16 = (b: Bytes, at: number) => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const le24 = (b: Bytes, at: number) => le16(b, at) | ((b[at + 2] ?? 0) << 16);
const ascii = (b: Bytes, at: number, text: string) =>
  b.length >= at + text.length && [...text].every((c, i) => b[at + i] === c.charCodeAt(0));

/**
 * The size an image's own header gives (PNG IHDR, GIF, WebP VP8, VP8L and VP8X, JPEG's first frame header), or null
 * when the bytes are none of these or end before it. The JPEG walk stops on a segment shorter than its length field
 * or past the end, so that bytes cut or looping cannot hold it.
 */
export function imageSize(b: Bytes): { width: number; height: number } | null {
  if (ascii(b, 1, "PNG") && ascii(b, 12, "IHDR") && b.length >= 24) {
    return { width: be16(b, 16) * 65536 + be16(b, 18), height: be16(b, 20) * 65536 + be16(b, 22) };
  }
  if (ascii(b, 0, "GIF8") && b.length >= 10) return { width: le16(b, 6), height: le16(b, 8) };
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) {
    if (ascii(b, 12, "VP8 ") && b.length >= 30 && b[23] === 0x9d && b[24] === 1 && b[25] === 0x2a) {
      return { width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff };
    }
    if (ascii(b, 12, "VP8L") && b.length >= 25 && b[20] === 0x2f) {
      const bits = le16(b, 21) + le16(b, 23) * 65536;
      return { width: (bits & 0x3fff) + 1, height: (Math.floor(bits / 16384) & 0x3fff) + 1 };
    }
    if (ascii(b, 12, "VP8X") && b.length >= 30) {
      return { width: le24(b, 24) + 1, height: le24(b, 27) + 1 };
    }
    return null;
  }
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let at = 2;
  while (at + 1 < b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1] as number;
    if (marker === 0xff) {
      at += 1; // a fill byte
    } else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2; // a standalone marker has no length
    } else if (marker === 0xd9 || marker === 0xda) {
      return null; // the end, or the scan: no frame came first
    } else {
      const length = be16(b, at + 2);
      if (length < 2 || at + 2 + length > b.length) return null;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return length >= 7 ? { width: be16(b, at + 7), height: be16(b, at + 5) } : null;
      }
      at += 2 + length;
    }
  }
  return null;
}

/**
 * Why `bytes` of `type` cannot reach the agent, as the end of `NOT_SENT`; null when they can. `images` is what the
 * agent reads as images, absent for one that reads none: every image is then refused with the type's reason.
 */
export function refusal(
  type: string,
  bytes: Bytes,
  images: ImageLimits | undefined,
): string | null {
  const size = bytes.length;
  if (isImage(type)) {
    const format = FORMATS[type];
    if (!images?.types.includes(type) || !format) return wrongType(type, images);
    if (size > images.bytes) return fill(IMAGE_SIZE, overLimit(size, images.bytes));
    const side = imageSize(bytes);
    // Another device of the owner may not scale an image, so the side is checked here too. A header that cannot be
    // read, or that is not the declared type's, is refused with the type's reason.
    if (!side || !ascii(bytes, 0, format.signature)) return wrongType(type, images);
    if (side.width > images.side || side.height > images.side) {
      return fill(IMAGE_SIDE_TEXT, {
        width: String(side.width),
        height: String(side.height),
        side: String(images.side),
      });
    }
  } else if (!(type.startsWith("text/") || FILE_TYPES.has(type) || type === OCTET_STREAM)) {
    return fill(FILE_TYPE, { mimetype: forRefusal(type) || "unknown" });
  } else if (type === OCTET_STREAM && !(isUtf8(bytes) && !bytes.includes(0))) {
    // A large text file may come labelled octet-stream (the earlier Slack product, 2026-11-07, #183): the bytes decide.
    return fill(FILE_TYPE, { mimetype: forRefusal(type) });
  } else if (size > FILE_LIMIT) {
    return fill(FILE_SIZE, overLimit(size, FILE_LIMIT));
  }
  return null;
}

/** Why the images of one message, together, cannot reach the agent; null when they can. */
export function imagesRefusal(
  files: readonly { type: string; bytes: Bytes }[],
  limits: ImageLimits | undefined,
): string | null {
  if (!limits) return null; // each image was refused for its type
  const images = files.filter((f) => isImage(f.type) && limits.types.includes(f.type));
  if (images.length > limits.count) {
    return fill(TOO_MANY, { count: String(images.length), limit: String(limits.count) });
  }
  const total = images.reduce((sum, f) => sum + f.bytes.length, 0);
  if (total <= limits.total) return null;
  return fill(TOO_HEAVY, overLimit(total, limits.total));
}

/** `name` cut to `max` UTF-8 bytes, keeping its extension and never cutting through a character. */
function fit(name: string, max: number): string {
  if (Buffer.byteLength(name) <= max) return name;
  let ext = extname(name);
  if (Buffer.byteLength(ext) >= max) ext = "";
  let room = max - Buffer.byteLength(ext);
  let stem = "";
  for (const char of name.slice(0, name.length - ext.length)) {
    room -= Buffer.byteLength(char);
    if (room < 0) break;
    stem += char;
  }
  return stem + ext;
}

/**
 * The file's name in the uploads folder: its blob id first, so names never collide, and only the last part of the
 * name, so it cannot point elsewhere, cut to the 255 bytes a name may take.
 */
export function savedName(blob: Bytes, name: string): string {
  const id = toHex(blob);
  const last =
    forSavedName(name)
      .split("/")
      .filter((part) => part !== "" && part !== ".")
      .at(-1) ?? "";
  return last !== "" && last !== ".." ? `${id}-${fit(last, NAME_LIMIT - id.length - 1)}` : id;
}

/** The folder is a real directory of this user that no one else can open. */
function isPrivate(folder: string): boolean {
  try {
    const info = lstatSync(folder);
    return info.isDirectory() && info.uid === process.getuid?.() && (info.mode & 0o077) === 0;
  } catch {
    return false;
  }
}

const warnedFolders = new Set<string>();

/** Removes the saved files older than `KEEP_SECONDS` by mtime, from a folder only the owner can read; an error per file stays. */
export async function prepareUploads(folder: string, now: () => number = Date.now): Promise<void> {
  await mkdir(folder, { mode: 0o700, recursive: true });
  if (!isPrivate(folder)) {
    // Never touched: `save` refuses to write there, and old files are not removed. Said once, not at every sweep.
    if (!warnedFolders.has(folder))
      logger.warning(`the uploads folder ${folder} is not private: it is left untouched`);
    warnedFolders.add(folder);
    return;
  }
  const cutoff = now() - KEEP_SECONDS * 1000;
  for (const name of await readdir(folder)) {
    try {
      const path = join(folder, name);
      if ((await lstat(path)).mtimeMs < cutoff) await unlink(path);
    } catch {} // a file that vanished or cannot be removed stays for the next sweep
  }
}

/** The same sweep every `SWEEP_EVERY_SECONDS` until `signal` aborts; a failed sweep is logged by name and the next one still runs. */
export async function sweepEvery(options: {
  readonly folder: string;
  readonly clock: Clock;
  readonly signal: AbortSignal;
  readonly now?: () => number;
  /** Called after each pass; a test waits on it. */
  readonly swept?: () => void;
}): Promise<void> {
  for (;;) {
    try {
      await options.clock.sleep(SWEEP_EVERY_SECONDS, options.signal);
    } catch {
      return; // the stop: the only thing that ends a sleep
    }
    try {
      await prepareUploads(options.folder, options.now);
    } catch (error) {
      logger.warning(`could not remove old saved files: ${errorName(error)}`);
    }
    options.swept?.();
  }
}

/** Writes `data` as the file's saved copy and returns its path; the folder must be private. */
export async function save(
  folder: string,
  blob: Bytes,
  name: string,
  data: Bytes,
): Promise<string> {
  try {
    // macOS may clean the temporary folder while the daemon runs.
    await mkdir(folder, { mode: 0o700, recursive: true });
  } catch (error) {
    throw new SaveFailed(`could not be saved (${errorName(error)})`, { cause: error });
  }
  if (!isPrivate(folder)) {
    throw new SaveFailed(`could not be saved (the uploads folder ${folder} is not private)`);
  }
  const path = join(folder, savedName(blob, name));
  try {
    await writeFile(path, data);
  } catch (error) {
    throw new SaveFailed(`could not be saved (${errorName(error)})`, { cause: error });
  }
  return path;
}

/**
 * One entry of a prompt's `images`: the digest of an image's bytes and, in the first form, where the app put it in the text
 * (expanded composer design 4.2): the UTF-16 offset just after its marker. The second form (#585) has no `at`: the order of the list is
 * the order of the images.
 */
export interface ImagePosition {
  readonly at?: number;
  readonly sha256: string;
}

/**
 * The `images` key of a prompt's content as `readImageList` reads it; undefined when the key or any entry is malformed. The first form is read
 * against `text`; the second (no `at`) does not read it, and `name` is the app reader's.
 */
export function imagePositions(value: unknown, text: string): ImagePosition[] | undefined {
  return readImageList(value, text)?.map(({ at, sha256 }) =>
    at === undefined ? { sha256 } : { at, sha256 },
  );
}

/**
 * The owner's text with the saved files' paths; with images, content parts with each placed image after its slice. An image with a `rank`
 * (its entry's place in a list of the second form) follows the whole text, in rank order, after the words `[Image N]` the bot writes (N from 1,
 * over the images it sends); an image with neither goes after the others, in file order, with no words.
 */
export function promptFor(
  text: string,
  images: readonly { mediaType: string; data: Bytes; at?: number; rank?: number }[],
  paths: readonly string[],
): PromptContent {
  const listed =
    paths.length > 0 ? `Attached files:\n${paths.map((path) => `- ${path}`).join("\n")}` : "";
  const image = ({ mediaType, data }: { mediaType: string; data: Bytes }): ImagePart => ({
    type: "image",
    mediaType,
    data: Buffer.from(data).toString("base64"),
  });
  // A text with words in it: a blank slice is left out of a prompt with images placed by `at` or by rank.
  const words = (t: string): TextPart[] => (t.trim() !== "" ? [{ type: "text", text: t }] : []);
  const ranked = images.flatMap((i) => (i.rank === undefined ? [] : [{ ...i, rank: i.rank }]));
  if (ranked.length > 0) {
    const parts: (TextPart | ImagePart)[] = words(text);
    for (const [n, i] of ranked.sort((a, b) => a.rank - b.rank).entries())
      parts.push({ type: "text", text: `[Image ${n + 1}]` }, image(i));
    for (const i of images) if (i.rank === undefined) parts.push(image(i));
    if (listed) parts.push({ type: "text", text: listed });
    return parts;
  }
  const placed = images.flatMap((i) => (i.at === undefined ? [] : [{ ...i, at: i.at }]));
  if (placed.length === 0) {
    // With no position the prompt is today's, byte for byte, for an app that predates them: the text is kept as written even when blank, and the list
    // ends it. A prompt with positions drops a blank text and puts the list after the images.
    if (listed) text = text ? `${text}\n\n${listed}` : listed;
    if (images.length === 0) return text;
    const parts: (TextPart | ImagePart)[] = text ? [{ type: "text", text }] : [];
    for (const i of images) parts.push(image(i));
    return parts;
  }
  const parts: (TextPart | ImagePart)[] = [];
  let from = 0;
  for (const i of placed.sort((a, b) => a.at - b.at)) {
    parts.push(...words(text.slice(from, i.at)), image(i));
    from = i.at;
  }
  const rest = text.slice(from);
  const tail = rest.trim() !== "";
  if (tail) parts.push({ type: "text", text: listed ? `${rest}\n\n${listed}` : rest });
  for (const i of images) if (i.at === undefined) parts.push(image(i));
  if (!tail && listed) parts.push({ type: "text", text: listed });
  return parts;
}

/**
 * The prompt for `text` and the opened `bytes` of its `files`, or the refusal to tell the owner. Nothing is saved
 * until every file passed: a refused message leaves no copy behind. `limits` are the agent's images. `positions`
 * (from `imagePositions`) say where in `text` the images sit, or in what order: each is matched by the SHA-256 of the opened bytes to
 * an image the agent accepts, equal images in turn, and an entry that matches none is dropped alone.
 */
export async function attach(
  text: string,
  files: readonly MessageFile[],
  bytes: readonly Bytes[],
  folder: string,
  limits: ImageLimits | undefined,
  positions: readonly ImagePosition[] = [],
): Promise<PromptContent | { refusal: string }> {
  const items = files.map((file, i) => ({ file, type: file.type, bytes: bytes[i] as Bytes }));
  const refuse = (name: string, reason: string) => ({
    refusal: fill(NOT_SENT, {
      name: forRefusal(name) ? `\`${forRefusal(name)}\`` : "a file",
      reason,
    }),
  });
  for (const { file, bytes: data } of items) {
    const reason = refusal(file.type, data, limits);
    if (reason !== null) return refuse(file.name, reason);
  }
  const together = imagesRefusal(items, limits);
  if (together !== null) return { refusal: together };
  const images: { mediaType: string; data: Bytes; at?: number; rank?: number }[] = [];
  const paths: string[] = [];
  for (const { file, bytes: data } of items) {
    if (isImage(file.type) && limits?.types.includes(file.type)) {
      images.push({ mediaType: file.type, data });
      continue;
    }
    try {
      paths.push(await save(folder, file.blob, file.name, data));
    } catch (error) {
      // A prompt that is not sent keeps no copy of its other files.
      await Promise.all(paths.map((path) => unlink(path).catch(() => {})));
      if (!(error instanceof SaveFailed)) throw error;
      return refuse(file.name, error.message);
    }
  }
  placeImages(images, positions);
  return promptFor(text, images, paths);
}

/**
 * Gives each image the offset (first form) or the place in the list (second form) of the first entry, in list order, whose digest is its
 * own and that no image took yet.
 */
function placeImages(
  images: { data: Bytes; at?: number; rank?: number }[],
  positions: readonly ImagePosition[],
): void {
  if (positions.length === 0) return;
  const digests = images.map((i) => createHash("sha256").update(i.data).digest("hex"));
  positions.forEach(({ at, sha256 }, rank) => {
    const taker = digests.findIndex(
      (d, i) => d === sha256 && images[i]?.at === undefined && images[i]?.rank === undefined,
    );
    const image = images[taker];
    if (image) {
      if (at === undefined) image.rank = rank;
      else image.at = at;
    }
  });
}
