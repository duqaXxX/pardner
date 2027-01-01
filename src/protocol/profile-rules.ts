/**
 * The rules of the names, the profiles and the sidebar's sections that the table of the fields (`table.ts`) is built
 * from, and that whatever writes such a value asks before it does. It reads no message: the table does.
 */

import { utf8Length } from "./bytes.ts";
import { folderText, hidden, text } from "./name-rule.ts";
import type { Bytes, Platform } from "./platform.ts";

export const MAX_MODELS = 64;
export const MAX_FOLDERS = 500;
export const MAX_LEVELS = 16;
export const MAX_PANELS = 8;

export const MAX_ICON = 65_536;
const MAX_ICON_TEXT: number = 4 * Math.ceil(MAX_ICON / 3); // its base64, refused before it is decoded

/**
 * Whether a code point may not stand in a default name: what `hidden` names, and `@`. A default
 * name drops only these; one holding an invisible code point stops setup, which asks for a name.
 */
export const refusedInName = (c: number): boolean => hidden(c) || c === 0x40;

/** Whether a profile or a card takes `name` for a bot: 1 to 32 code points none of them hidden or `@`, no space at either end. */
export const nameTaken = (name: unknown): name is string =>
  text(name, 1, 32) && !name.includes("@") && !name.startsWith(" ") && !name.endsWith(" ");

/** The bytes of padded standard base64, or `undefined` for any other text: one value, one string. */
function fromBase64(text: string): Bytes | undefined {
  try {
    const out = Uint8Array.fromBase64(text);
    // The platform also takes white space, no padding and bits past the bytes: each is another string.
    return out.toBase64() === text ? out : undefined;
  } catch {
    return undefined;
  }
}

// The JPEG frames of one image, its size in their header: SOF0 to SOF3 and SOF9 to SOF11.
const FRAMES: readonly number[] = [0xc0, 0xc1, 0xc2, 0xc3, 0xc9, 0xca, 0xcb];
// What may come before the frame: APP0 to APP15, a comment, the tables (DQT, DHT, DAC) and DRI.
// Any other marker refuses, so that none whose header declares the image's size (DHP, the frames
// of a hierarchical or a JPEG-LS image) is walked past: what is not known is refused.
const before = (marker: number) =>
  (marker >= 0xe0 && marker <= 0xef) || [0xfe, 0xdb, 0xc4, 0xcc, 0xdd].includes(marker);

/** The side of a square PNG or JPEG, read from its own header; `undefined` for anything else. */
function iconSide(b: Bytes): number | undefined {
  const u16 = (i: number) => ((b[i] as number) << 8) | (b[i + 1] as number);
  const u32 = (i: number) => u16(i) * 65_536 + u16(i + 2);
  const square = (w: number, h: number) => (w === h ? w : undefined);
  const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (PNG.every((x, i) => b[i] === x)) {
    // IHDR is the first chunk: its length (13) at bytes 8 to 11, its type at 12 to 15, then the
    // width and the height.
    const ihdr = [0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52].every((x, i) => b[8 + i] === x);
    return b.length >= 24 && ihdr ? square(u32(16), u32(20)) : undefined;
  }
  if (b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return undefined;
  // From SOI, segment by segment by their lengths, never a scan of the bytes: an EXIF thumbnail
  // inside APP1 carries a frame header of its own.
  for (let i = 2; i + 1 < b.length; ) {
    if (b[i] !== 0xff) return undefined;
    const marker = b[i + 1] as number;
    if (marker === 0xff) {
      i += 1; // a fill byte
      continue;
    }
    if (FRAMES.includes(marker)) {
      // Length, precision, height, width, the count of components, then three bytes for each: a
      // header whose length says otherwise, or that runs past the end, is no size to trust.
      if (i + 10 > b.length) return undefined;
      const length = u16(i + 2);
      const components = b[i + 9] as number;
      const whole = components >= 1 && length === 8 + 3 * components && i + 2 + length <= b.length;
      return whole ? square(u16(i + 7), u16(i + 5)) : undefined;
    }
    if (!before(marker) || i + 4 > b.length || u16(i + 2) < 2) return undefined;
    i += 2 + u16(i + 2);
  }
  return undefined;
}

/** Whether `icon` is one a profile takes: 65,536 bytes at most, a square PNG or JPEG of 16 to 256 pixels a side. */
export function readableIcon(icon: Bytes): boolean {
  if (icon.length > MAX_ICON) return false;
  const side = iconSide(icon);
  return side !== undefined && side >= 16 && side <= 256;
}

// The picture of an icon field (PD 6.8), or `undefined` when it is no icon; `null` is no icon here, a person's profile takes it before calling.
export function readIcon(text: unknown): Bytes | undefined {
  const icon =
    typeof text === "string" && text.length <= MAX_ICON_TEXT ? fromBase64(text) : undefined;
  return icon && readableIcon(icon) ? icon : undefined;
}

/**
 * Whether `v` is a folder of the list: a relative path whose text is a `folderText`, whose parts
 * are names (no empty part, no `.`, no `..`).
 */
export function readableFolder(v: unknown): v is string {
  return (
    folderText(v) &&
    !v.startsWith("/") &&
    v.split("/").every((part) => part !== "" && part !== "." && part !== "..")
  );
}

/** Whether `v` is a root of the folder list: a `folderText`, the rule of the folders under it, so that a root and a folder holding the same emoji both read. */
export function readableRoot(v: unknown): v is string {
  return folderText(v);
}

// Semantic Versioning's three numbers and an optional pre-release (a numeric part has no leading
// zero), no build metadata: the package imports nothing outside itself, so the grammar of
// `src/semver.ts` is copied here, and a test holds the two to the same answers.
const VERSION =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?$/;
const MAX_VERSION = 64;
const BUILD = /^[0-9a-f]{7,40}$/;

/** Whether `v` is the version of a profile: three numbers and an optional pre-release, at most 64 characters. What a writer checks before it sends one. */
export function readableVersion(v: unknown): v is string {
  return typeof v === "string" && v.length <= MAX_VERSION && VERSION.test(v);
}

/** Whether `v` is the build of a profile: 7 to 40 lowercase hex digits, a commit's short name. What a writer checks before it sends one. */
export function readableBuild(v: unknown): v is string {
  return typeof v === "string" && BUILD.test(v);
}

/** The entries of `folders` that read, the first 500: what a bot writes, so that one bad path never makes the whole profile unreadable. */
export function readableFolders(folders: readonly string[]): string[] {
  return folders.filter(readableFolder).slice(0, MAX_FOLDERS);
}

// A channel's name is ASCII, as Slack's rule is (names design, header of 2026-11-22).
export const MAX_CHANNEL_NAME = 80;
const CHANNEL_NAME = new RegExp(`^[a-z0-9_-]{1,${MAX_CHANNEL_NAME}}$`);

/**
 * Whether `name` may name something that a message of `kind` names: a channel in ASCII `a-z 0-9 - _`,
 * 1 to 80 characters; a person or a device in free text of 1 to 64 code points under `hiddenInName`,
 * no space at either end, and a person without `@` (a person may be mentioned once a second exists).
 */
export function nameFits(row: "channel-name" | "person" | "device", name: unknown): name is string {
  if (row === "channel-name") return typeof name === "string" && CHANNEL_NAME.test(name);
  return (
    text(name, 1, 64) &&
    !name.startsWith(" ") &&
    !name.endsWith(" ") &&
    (row === "device" || !name.includes("@"))
  );
}

/** Whether `name` may be a person's: the rule a profile's name is read under (the app checks the name typed at setup with it; the platform is unused). */
export function checkPersonName(_platform: Platform, name: string): boolean {
  return nameFits("person", name);
}

export const MAX_SECTIONS = 64;
export const MAX_CHANNELS = 1_024;
const MAX_ARRANGEMENT = 131_072; // bytes of content; above the sum of the limits, so what is within them encodes
const MAX_PERSON = 98_304; // bytes of content; above the sum of the limits, so any valid change of a readable profile encodes
const MAX_CARRIED = 8_192; // bytes of the carried fields as a writer emits them, in the whole content
const MAX_DEPTH = 32;
const HEX_CHANNEL = /^[0-9a-f]{64}$/;

/** Whether `v` is a channel id: 64 lowercase hex digits. */
export const isChannelId = (v: unknown): v is string =>
  typeof v === "string" && HEX_CHANNEL.test(v);

/**
 * The parent each section stands under, from the one each names by id: `null` for a top level section, for one that
 * names itself or no section, and for a chain that runs in a circle. A section's own name and a name of none are
 * made absent first, then every chain is judged on those parents alone, never on ones it has already reset, so the
 * order of the sections decides nothing.
 */
export function standingParents(
  named: ReadonlyMap<string, string | null>,
): Map<string, string | null> {
  const parents = new Map(named);
  for (const [id, parent] of parents)
    if (parent !== null && (parent === id || !parents.has(parent))) parents.set(id, null);
  const standing = new Map<string, string | null>();
  for (const id of parents.keys()) {
    let at: string | null = id;
    for (let step = 0; step < MAX_SECTIONS && at !== null; step++) at = parents.get(at) ?? null;
    standing.set(id, at === null ? (parents.get(id) ?? null) : null);
  }
  return standing;
}

// Whether a container of the parsed value sits deeper than `MAX_DEPTH` (the top one is level 1): an explicit stack, so no depth of input can exhaust the engine's.
function nestsPast(root: unknown): boolean {
  const stack: [unknown, number][] = [[root, 1]];
  for (let top = stack.pop(); top; top = stack.pop()) {
    const [v, depth] = top;
    if (typeof v !== "object" || v === null) continue;
    if (depth > MAX_DEPTH) return true;
    for (const child of Array.isArray(v) ? v : Object.values(v)) stack.push([child, depth + 1]);
  }
  return false;
}

// The bytes the keys of `from` but `known` take when written, braces included; none count nothing.
function carriedBytes(from: object, known: readonly string[]): number {
  const rest = Object.entries(from).filter(([key]) => !known.includes(key));
  return rest.length === 0 ? 0 : utf8Length(JSON.stringify(Object.fromEntries(rest)));
}

/**
 * Whether what a sidebar carries is within the bound: an act whose result is not answers `too-many`. It counts all
 * but the sections, and of each section all but its id, name and channels, so `parent`, `panels` and the preferences
 * too, as a reader that does not know them counts them (nested sections design 2).
 */
export function carriedFits(sidebar: { readonly sections: readonly object[] }): boolean {
  let size = carriedBytes(sidebar, ["sections"]);
  for (const section of sidebar.sections) size += carriedBytes(section, ["id", "name", "channels"]);
  return size <= MAX_CARRIED;
}

/**
 * What a sidebar holds beyond its shapes: its bytes and depth, no section id and no channel twice, at most
 * `MAX_CHANNELS` channels in all, and what it carries. `value` is the content as read, `json` as parsed.
 */
export function sidebarHolds(
  value: { readonly sections: readonly { id: string; channels: readonly string[] }[] },
  json: { readonly sections: readonly object[] },
  content: string,
): boolean {
  if (utf8Length(content) > MAX_ARRANGEMENT || nestsPast(json)) return false;
  const ids = new Set<string>();
  const channels = new Set<string>();
  let count = 0;
  for (const section of value.sections) {
    ids.add(section.id);
    for (const channel of section.channels) channels.add(channel);
    count += section.channels.length;
  }
  return (
    ids.size === value.sections.length &&
    channels.size === count &&
    count <= MAX_CHANNELS &&
    carriedFits(json)
  );
}

/** What a person's profile holds beyond its shapes: its bytes and depth, and what it carries. */
export const personHolds = (json: object, content: string): boolean =>
  utf8Length(content) <= MAX_PERSON &&
  !nestsPast(json) &&
  carriedBytes(json, ["name", "icon"]) <= MAX_CARRIED;
