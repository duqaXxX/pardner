/**
 * A bot's profile (kind 13, security design 5.13, package design 6.8): the codec of its content and
 * the rule of which profile a device shows. Written once for the bot and the app.
 */

import { bytesEqual, isCount, isRecord, jsonObject, toHex, utf8Length } from "./bytes.ts";
import { idKey } from "./device-log.ts";
import {
  isWalkKind,
  KIND_ARRANGEMENT,
  KIND_CHANNEL_NAME,
  KIND_DEVICE_NAME,
  KIND_PERSON_NAME,
  KIND_PROFILE,
} from "./kinds.ts";
import { Latest, type LatestOptions } from "./latest.ts";
import type { MessageHeader } from "./messages.ts";
import { folderText, hidden, text } from "./name-rule.ts";
import { type NotifyEvent, notifyToggles } from "./notify-toggles.ts";
import type { Bytes, Platform } from "./platform.ts";
import { type PushRegistration, pushRegistrationJson, readPushRegistration } from "./push.ts";
import { fail, ok, type Result } from "./result.ts";

/** One model of the agent's list (session settings design 3.5): what the agent's `setModel` takes, its name, and the effort levels it takes. */
export interface ProfileModel {
  value: string;
  name: string;
  /** The levels the model takes, 1 to 16; absent for a model that takes none. */
  effort?: string[] | undefined;
  /** The entry that stands for whichever model the agent picks when none is set. */
  default?: true | undefined;
}

/** The picture, the name and the description the owner gave a bot, as its profile carries them (bot card design). */
export interface ProfileCard {
  /** 1 to 32 code points, as the profile's own name. */
  name?: string | undefined;
  /** 1 to 120 code points. */
  description?: string | undefined;
  /** The profile's `icon` is the owner's picture. */
  picture?: true | undefined;
}

/** What a bot says of itself: its name, the agent's account where its members may read it, its icon, its model list, its folders. */
export interface Profile {
  name: string;
  account?:
    | {
        name: string;
        plan: string | null;
        login?: "signed-out" | undefined;
        /** When the agent's login ends, in milliseconds since the epoch: a safe integer of 0 or more. */
        loginEndsAt?: number | undefined;
      }
    | undefined;
  /** A PNG or a JPEG, square, 16 to 256 pixels a side, 65,536 bytes at most. */
  icon?: Bytes | undefined;
  /** `true`: the bot takes a card and holds none. A bot older than this field has none, and takes none. */
  card?: true | ProfileCard | undefined;
  /** The agent's models, at most 64, absent while the bot has not connected a session (`[]` reads, and the bot writes none). */
  models?: ProfileModel[] | undefined;
  /** The folders a channel may be bound to (session settings design 3.8): relative to the bot's allowed root, at most 500, absent while the bot has not scanned. */
  folders?: string[] | undefined;
  /**
   * The allowed root the folders are relative to (bot setup design 3.6), 1 to 1,024 code points read as a `folderText`:
   * the app shows `root/folder`. Only with `folders`; a bot older than this field has none.
   */
  root?: string | undefined;
  /**
   * The panels the bot serves (`"files"`), at most 8 names of 1 to 32 characters: an app asks a bot
   * for a panel only when its name is here. A name this version does not know reads and is carried.
   */
  panels?: string[] | undefined;
  /** The bot reads a thread's start from the prompt that opens it (`start` of the prompt's body): the app lets its owner choose a new thread's settings only then. Written only when true; a bot older than this field has none. */
  start?: true | undefined;
  /** The version of pardner the bot runs: `0.17.0` or `1.0.0-rc.1`, at most 64 characters. A bot older than this field has none. */
  version?: string | undefined;
  /** The short commit a package was packed from (`npm pack` in a checkout), 7 to 40 lowercase hex digits. A released package has none. */
  build?: string | undefined;
}

const MAX_MODELS = 64;
export const MAX_FOLDERS = 500;
const MAX_LEVELS = 16;
export const MAX_PANELS = 8;

export const MAX_ICON = 65_536;
const MAX_ICON_TEXT = 4 * Math.ceil(MAX_ICON / 3); // its base64, refused before it is decoded

/**
 * Whether a code point may not stand in a default name: what `hidden` names, and `@`. A default
 * name drops only these; one holding an invisible code point stops setup, which asks for a name.
 */
export const refusedInName = (c: number): boolean => hidden(c) || c === 0x40;
const nameTaken = (name: unknown): name is string =>
  text(name, 1, 32) && !name.includes("@") && !name.startsWith(" ") && !name.endsWith(" ");
const short = (v: unknown): v is string => text(v, 0, 256);

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function toBase64(bytes: Bytes): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = ((bytes[i] as number) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const left = bytes.length - i;
    out += ALPHABET[n >> 18] as string;
    out += ALPHABET[(n >> 12) & 63] as string;
    out += left > 1 ? (ALPHABET[(n >> 6) & 63] as string) : "=";
    out += left > 2 ? (ALPHABET[n & 63] as string) : "=";
  }
  return out;
}

/** The bytes of padded standard base64, or `undefined` for any other text: one value, one string. */
function fromBase64(text: string): Bytes | undefined {
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return undefined;
  const pad = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  const out = new Uint8Array((text.length / 4) * 3 - pad);
  let bits = 0;
  let n = 0;
  let o = 0;
  for (const ch of text.slice(0, text.length - pad)) {
    n = (n << 6) | ALPHABET.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (n >> bits) & 255;
      n &= (1 << bits) - 1;
    }
  }
  return toBase64(out) === text ? out : undefined; // bits past the bytes make another string
}

// The JPEG frames of one image, its size in their header: SOF0 to SOF3 and SOF9 to SOF11.
const FRAMES = [0xc0, 0xc1, 0xc2, 0xc3, 0xc9, 0xca, 0xcb];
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

/** The entry a model of the list reads as, or `undefined`: a field it does not know is ignored. */
function readModel(v: unknown): ProfileModel | undefined {
  if (!isRecord(v) || !text(v.value, 1, 128) || !text(v.name, 1, 128)) return undefined;
  const model: ProfileModel = { value: v.value, name: v.name };
  // A field set to `undefined` is no field (JSON has none): a bot's own list may hold one.
  if (v.effort !== undefined) {
    const levels = v.effort;
    if (
      !Array.isArray(levels) ||
      levels.length < 1 ||
      levels.length > MAX_LEVELS ||
      !levels.every((l) => text(l, 1, 32))
    )
      return undefined;
    model.effort = levels as string[];
  }
  if (v.default !== undefined) {
    if (typeof v.default !== "boolean") return undefined;
    if (v.default) model.default = true;
  }
  return model;
}

/** Whether `icon` is one a profile takes: 65,536 bytes at most, a square PNG or JPEG of 16 to 256 pixels a side. */
export function readableIcon(icon: Bytes): boolean {
  if (icon.length > MAX_ICON) return false;
  const side = iconSide(icon);
  return side !== undefined && side >= 16 && side <= 256;
}

// The picture of an icon field (PD 6.8), or `undefined` when it is no icon; `null` is no icon here, a person's profile takes it before calling.
function readIcon(text: unknown): Bytes | undefined {
  const icon =
    typeof text === "string" && text.length <= MAX_ICON_TEXT ? fromBase64(text) : undefined;
  return icon && readableIcon(icon) ? icon : undefined;
}

/** The entries of `models` that read, the first 64: what a bot writes, so that one bad entry never makes the whole profile unreadable. */
export function readableModels(models: readonly ProfileModel[]): ProfileModel[] {
  return models.filter((m) => readModel(m) !== undefined).slice(0, MAX_MODELS);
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

/** The card `v` reads as, or `undefined`: an unknown key is skipped, a known one that does not read refuses it. */
export function readCard(v: unknown): ProfileCard | undefined {
  if (!isRecord(v)) return undefined;
  const card: ProfileCard = {};
  // A field set to `undefined` is no field, as in a model's entry.
  if (v.name !== undefined) {
    if (!nameTaken(v.name)) return undefined;
    card.name = v.name;
  }
  if (v.description !== undefined) {
    if (!text(v.description, 1, 120)) return undefined;
    card.description = v.description;
  }
  if (v.picture !== undefined) {
    if (v.picture !== true) return undefined;
    card.picture = true;
  }
  return card;
}

/**
 * The profile of a message's content (design 3.1), or `bad-input`. A field it does not know is
 * ignored, so that a profile written by a later version still names its bot; a known field that
 * does not read refuses the whole profile (crypto.md 9), so a later version that changes a known
 * field's rule writes it under a new field. The one exception is `name`, tightened in place on
 * 2026-11-22 to the rule of a device's name (`hiddenInName`): an older profile whose name holds an
 * invisible code point no longer reads, and a device shows the last profile that does, else the id.
 * `root` is a second one: widened in place on 2026-12-05 from the name rule to `folderText` (issue
 * #311), before any release carried the profile codec, so an app built before it refuses a profile
 * whose root holds such a code point.
 */
export function readProfile(content: string): Result<Profile> {
  const json = jsonObject(content);
  if (json === undefined || !nameTaken(json.name)) return fail("bad-input");
  const profile: Profile = { name: json.name };
  if ("account" in json) {
    const a = json.account;
    if (!isRecord(a) || !short(a.name) || !(a.plan === null || short(a.plan)))
      return fail("bad-input");
    // `login` is exactly "signed-out": any other value refuses the profile, as for a known field that does not read.
    if (a.login !== undefined && a.login !== "signed-out") return fail("bad-input");
    // `loginEndsAt` is a safe integer of 0 or more: `null` (what JSON writes for a date that is NaN) and any other value refuse the profile.
    if ("loginEndsAt" in a && !isCount(a.loginEndsAt)) return fail("bad-input");
    profile.account = {
      name: a.name,
      plan: a.plan,
      ...(a.login === "signed-out" && { login: a.login }),
      ...("loginEndsAt" in a && { loginEndsAt: a.loginEndsAt as number }),
    };
  }
  if ("icon" in json) {
    const icon = readIcon(json.icon);
    if (!icon) return fail("bad-input");
    profile.icon = icon;
  }
  if ("card" in json) {
    const card = json.card === true ? true : readCard(json.card);
    if (!card) return fail("bad-input");
    profile.card = card;
  }
  if ("models" in json) {
    const list = json.models;
    if (!Array.isArray(list) || list.length > MAX_MODELS) return fail("bad-input");
    const models = list.map(readModel);
    if (!models.every((m) => m !== undefined)) return fail("bad-input");
    profile.models = models;
  }
  if ("folders" in json) {
    const list = json.folders;
    if (!Array.isArray(list) || list.length > MAX_FOLDERS || !list.every(readableFolder))
      return fail("bad-input");
    profile.folders = list;
  }
  if ("root" in json) {
    // The root stands for the folders' own: one with none is no pair, and refused.
    if (!profile.folders || !readableRoot(json.root)) return fail("bad-input");
    profile.root = json.root;
  }
  if ("panels" in json) {
    const list = json.panels;
    if (!Array.isArray(list) || list.length > MAX_PANELS || !list.every((v) => text(v, 1, 32)))
      return fail("bad-input");
    profile.panels = list;
  }
  if ("start" in json) {
    // An optional `true`: `false`, `1`, a text and `null` refuse the whole profile (crypto.md 9).
    if (json.start !== true) return fail("bad-input");
    profile.start = true;
  }
  if ("version" in json) {
    if (!readableVersion(json.version)) return fail("bad-input");
    profile.version = json.version;
  }
  if ("build" in json) {
    if (!readableBuild(json.build)) return fail("bad-input");
    profile.build = json.build;
  }
  return ok(profile);
}

/** The content of a profile; a profile `readProfile` would refuse throws. */
export function encodeProfile(p: Profile): string {
  const content = JSON.stringify({
    name: p.name,
    ...(p.account && {
      account: {
        name: p.account.name,
        plan: p.account.plan,
        ...(p.account.login && { login: p.account.login }),
        ...(p.account.loginEndsAt !== undefined && { loginEndsAt: p.account.loginEndsAt }),
      },
    }),
    ...(p.icon && { icon: toBase64(p.icon) }),
    ...(p.card !== undefined && {
      card:
        typeof p.card === "object"
          ? { name: p.card.name, description: p.card.description, picture: p.card.picture }
          : p.card,
    }),
    ...(p.models && {
      models: p.models.map((m) => ({
        value: m.value,
        name: m.name,
        ...(m.effort && { effort: m.effort }),
        ...(m.default && { default: true }),
      })),
    }),
    ...(p.folders && { folders: p.folders }),
    ...(p.root !== undefined && { root: p.root }),
    ...(p.panels && { panels: p.panels }),
    ...(p.start !== undefined && { start: p.start }),
    ...(p.version !== undefined && { version: p.version }),
    ...(p.build !== undefined && { build: p.build }),
  });
  if (!readProfile(content).ok) throw new RangeError("a profile readProfile refuses");
  return content;
}

/**
 * Which profile a device shows for each bot (design 3.3, the model's `profileOf`): the newest kind 13
 * that reads, by `Latest`'s rule; a kind 13 with files is no profile. A device names a bot with none
 * by its id.
 */
export class Profiles extends Latest<Profile> {
  constructor(o: LatestOptions = {}) {
    super(
      KIND_PROFILE,
      (content) => {
        const read = readProfile(content);
        return read.ok ? read.value : undefined;
      },
      o,
    );
  }
}

// A channel's name is ASCII, as Slack's rule is (names design, header of 2026-11-22).
export const MAX_CHANNEL_NAME = 80;
const CHANNEL_NAME = new RegExp(`^[a-z0-9_-]{1,${MAX_CHANNEL_NAME}}$`);

/**
 * Whether `name` may name something that a message of `kind` names: a channel in ASCII `a-z 0-9 - _`,
 * 1 to 80 characters; a person or a device in free text of 1 to 64 code points under `hiddenInName`,
 * no space at either end, and a person without `@` (a person may be mentioned once a second exists).
 */
function nameFits(kind: number, name: unknown): name is string {
  if (kind === KIND_CHANNEL_NAME) return typeof name === "string" && CHANNEL_NAME.test(name);
  if (kind !== KIND_PERSON_NAME && kind !== KIND_DEVICE_NAME) return false;
  return (
    text(name, 1, 64) &&
    !name.startsWith(" ") &&
    !name.endsWith(" ") &&
    (kind === KIND_DEVICE_NAME || !name.includes("@"))
  );
}

/**
 * The name a message of `kind` (14 or 16) carries (names design 2.1), or `bad-input`; kind 15 carries a
 * profile (`readPersonProfile`) and is no name here. A field it does not know is ignored; one that does
 * not read is no name, and the device shows the previous one.
 */
export function readName(kind: number, content: string): Result<string> {
  if (kind === KIND_PERSON_NAME) return fail("bad-input");
  const json = jsonObject(content);
  return json !== undefined && nameFits(kind, json.name) ? ok(json.name) : fail("bad-input");
}

/** Whether `name` may be a person's: the rule kind 15 is read under (the app checks the name typed at setup with it; the platform is unused). */
export function checkPersonName(_platform: Platform, name: string): boolean {
  return nameFits(KIND_PERSON_NAME, name);
}

/** The push registration a kind 16's content holds (push design 5): `undefined` for none and for one that does not read, the name standing either way. */
export function readPush(content: string): PushRegistration | undefined {
  return readPushRegistration(jsonObject(content)?.push);
}

/** A name message's content as a file holds it (keys design 7): its push registration without the note key, which no file holds in the clear. */
export const withoutNoteKey = (content: string): string =>
  // The one field of a name message called `key`.
  JSON.stringify(jsonObject(content), (field, value) => (field === "key" ? undefined : value));

/** `content` with the note key in its push registration, `undefined` when it has one and `noteKey` gives no key; itself when it has none. */
export function withNoteKey(
  content: string,
  noteKey: (() => Bytes | undefined) | undefined,
): string | undefined {
  const json = jsonObject(content);
  if (!isRecord(json?.push)) return content;
  const key = noteKey?.();
  return key && JSON.stringify({ ...json, push: { ...json.push, key: toHex(key) } });
}

/**
 * The content of a name message of `kind` (14 or 16); a name `readName` would refuse throws. A kind 16
 * holds the device's push registration beside the name, so that a rename keeps it (push design 5).
 */
export function encodeName(kind: number, name: string, push?: PushRegistration): string {
  if (kind === KIND_PERSON_NAME || !nameFits(kind, name))
    throw new RangeError("a name readName refuses");
  if (push && kind !== KIND_DEVICE_NAME) throw new RangeError("only a device registers for push");
  return JSON.stringify({ name, ...(push && { push: pushRegistrationJson(push) }) });
}

const MAX_ARRANGEMENT = 131_072; // bytes of content; above the sum of the limits below, so what is within them encodes
export const MAX_SECTIONS = 64;
export const MAX_CHANNELS = 1_024;
const MAX_CARRIED = 8_192; // bytes of the carried fields as a writer emits them, in the whole content; a section's `parent` counts, as it does for a reader that does not know it
const MAX_DEPTH = 32;
const HEX_ID = /^[0-9a-f]{32}$/; // a section id, a base's message name
const HEX_CHANNEL = /^[0-9a-f]{64}$/; // a channel id, a base's sender

/** One section of the sidebar: its id, its name, its channels in order, the section it sits in (`null` for top level, nested sections design 2), and the fields of a later version, carried. */
export interface ArrangementSection {
  id: string;
  name: string;
  channels: string[];
  parent: string | null;
  carried: Record<string, unknown>;
}

/** The arrangement of the sidebar's sections (kind 17, sidebar sections design 2); ids in lowercase hex. */
export interface Arrangement {
  base: { sender: string; name: string } | null;
  sections: ArrangementSection[];
  carried: Record<string, unknown>;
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

// The fields of `from` a reader does not know, in an object with no prototype and set with `defineProperty`, so that one named `__proto__` is a field.
function carry(from: Record<string, unknown>, known: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = Object.create(null);
  for (const key of Object.keys(from))
    if (!known.includes(key))
      Object.defineProperty(out, key, {
        value: from[key],
        enumerable: true,
        writable: true,
        configurable: true,
      });
  return out;
}

// The bytes a carried object takes when written, braces included; one with no field counts nothing.
const carriedBytes = (c: Record<string, unknown>): number =>
  Object.keys(c).length === 0 ? 0 : utf8Length(JSON.stringify(c));

// What `parent` adds to a section's carried bytes when written: `{"parent":"<32 hex>"}` is 45 bytes alone, and 44 more beside other fields.
const PARENT_ALONE = 45;
const PARENT_BESIDE = 44;

/** Whether the carried fields of `a`, a section's `parent` counted as `readArrangement` counts it, are within the bound: an act whose result is not answers `too-many`. */
export function carriedFits(a: Arrangement): boolean {
  let size = carriedBytes(a.carried);
  for (const s of a.sections)
    size +=
      carriedBytes(s.carried) +
      (s.parent ? (Object.keys(s.carried).length ? PARENT_BESIDE : PARENT_ALONE) : 0);
  return size <= MAX_CARRIED;
}

const hexOf = (v: unknown, pattern: RegExp): v is string =>
  typeof v === "string" && pattern.test(v);

/** Whether `v` is a channel id: 64 lowercase hex digits. */
export const isChannelId = (v: unknown): v is string => hexOf(v, HEX_CHANNEL);

/** The Panels channel an arrangement names (files panel design 4, D5): its carried `panels` when that is a channel id, else `null`. */
export const panelsOf = (a: Arrangement): string | null =>
  isChannelId(a.carried.panels) ? a.carried.panels : null;

/** Whether the person asks to be asked before a prompt is written beside another thread at work (#682): the carried `askBeside`, true unless it is `false`. */
export const askBesideOf = (a: Arrangement): boolean => a.carried.askBeside !== false;

// Whether `b` is a base: null, or the sender and message name of the message it was built over.
const baseFits = (b: unknown): b is { sender: string; name: string } | null =>
  b === null || (isRecord(b) && hexOf(b.sender, HEX_CHANNEL) && hexOf(b.name, HEX_ID));

/**
 * The arrangement of a message's content (sidebar sections design 2), or `bad-input`: whole, or not
 * at all (crypto.md 9). A field it does not know is carried, so that a later version's field
 * survives an older app's edit; `parent` is known, so one that reads as absent or top level is not carried
 * and the next write omits it (nested sections design 2). The files of the body are the caller's to refuse, as `Names` does.
 * Any exception inside is a refusal, so that no content can stop the caller.
 */
export function readArrangement(content: string): Result<Arrangement> {
  try {
    if (typeof content !== "string" || utf8Length(content) > MAX_ARRANGEMENT)
      return fail("bad-input");
    const json: unknown = JSON.parse(content);
    if (nestsPast(json) || !isRecord(json) || !Array.isArray(json.sections))
      return fail("bad-input");
    const b = json.base;
    if (!baseFits(b)) return fail("bad-input");
    if (json.sections.length > MAX_SECTIONS) return fail("bad-input");
    const ids = new Set<string>();
    const channels = new Set<string>();
    const parents = new Map<string, string | null>();
    const sections: ArrangementSection[] = [];
    let size = 0;
    for (const raw of json.sections as unknown[]) {
      if (!isRecord(raw) || !hexOf(raw.id, HEX_ID) || !Array.isArray(raw.channels))
        return fail("bad-input");
      const name = raw.name;
      if (!nameFits(KIND_DEVICE_NAME, name) || ids.has(raw.id)) return fail("bad-input");
      ids.add(raw.id);
      for (const c of raw.channels as unknown[]) {
        if (!hexOf(c, HEX_CHANNEL) || channels.has(c)) return fail("bad-input");
        channels.add(c);
      }
      if (channels.size > MAX_CHANNELS) return fail("bad-input");
      // The bound is the one a reader that does not know `parent` applies, so it counts the field however it is written (nested sections design 2).
      size += carriedBytes(carry(raw, ["id", "name", "channels"]));
      sections.push({
        id: raw.id,
        name,
        channels: raw.channels as string[],
        parent: null,
        carried: carry(raw, ["id", "name", "channels", "parent"]),
      });
      parents.set(raw.id, hexOf(raw.parent, HEX_ID) && raw.parent !== raw.id ? raw.parent : null);
    }
    const carried = carry(json, ["base", "sections"]);
    if (size + carriedBytes(carried) > MAX_CARRIED) return fail("bad-input");
    // Step 1 above: a `parent` of the wrong form, or the section's own, is absent; one that names no section is absent now. Step 2 judges every chain on these
    // parents alone, never on ones it has already reset, so the array's order decides nothing.
    for (const [id, parent] of parents)
      if (parent !== null && !ids.has(parent)) parents.set(id, null);
    for (const s of sections) {
      let at: string | null = s.id;
      for (let step = 0; step < MAX_SECTIONS && at !== null; step++) at = parents.get(at) ?? null;
      s.parent = at === null ? (parents.get(s.id) ?? null) : null;
    }
    return ok({
      base: b === null ? null : { sender: b.sender, name: b.name },
      sections,
      carried,
    });
  } catch {
    return fail("bad-input");
  }
}

/** The content of an arrangement, its carried fields written beside the known ones in the same objects; one `readArrangement` would refuse throws. */
export function encodeArrangement(a: Arrangement): string {
  const clashes = (carried: Record<string, unknown>, known: string[]) =>
    Object.keys(carried).some((k) => known.includes(k));
  if (
    clashes(a.carried, ["base", "sections"]) ||
    a.sections.some((s) => clashes(s.carried, ["id", "name", "channels", "parent"]))
  )
    throw new RangeError("a carried field named as a known one");
  const content = JSON.stringify({
    base: a.base && { sender: a.base.sender, name: a.base.name },
    sections: a.sections.map((s) => ({
      id: s.id,
      name: s.name,
      channels: s.channels,
      ...(s.parent ? { parent: s.parent } : {}), // a top-level section writes none, so a tree with no nesting is today's bytes
      ...s.carried,
    })),
    ...a.carried,
  });
  if (!readArrangement(content).ok) throw new RangeError("an arrangement readArrangement refuses");
  return content;
}

/** Whether a value built over `base` takes the place of `standing`: built over it, or over none while none stands. */
export const buildsOver = (
  base: { sender: string; name: string } | null,
  standing: { sender: Bytes; name: Bytes } | undefined,
): boolean =>
  base
    ? !!standing && base.sender === toHex(standing.sender) && base.name === toHex(standing.name)
    : !standing;

const MAX_PERSON = 98_304; // bytes of content; above the sum of the limits, so a readable base with any valid patch over it encodes

/** A person's profile (kind 15, person profile design 2.2): the name and the picture whole, the base it was built over, and the fields of a later version, carried. */
export interface PersonProfile {
  base: { sender: string; name: string } | null;
  name: string;
  icon: Bytes | null;
  rest: Record<string, unknown>;
}

/**
 * The profile of a message's content (person profile design 2.2), or `bad-input`: `base`, `name`
 * and `icon` all required, whole or not at all (crypto.md 9). A field it does not know is carried
 * in `rest`; one inside `base` is read past. Any exception inside is a refusal.
 */
export function readPersonProfile(content: string): Result<PersonProfile> {
  try {
    if (typeof content !== "string" || utf8Length(content) > MAX_PERSON) return fail("bad-input");
    const json: unknown = JSON.parse(content);
    if (
      nestsPast(json) ||
      !isRecord(json) ||
      !baseFits(json.base) ||
      !nameFits(KIND_PERSON_NAME, json.name)
    )
      return fail("bad-input");
    const icon = json.icon === null ? null : readIcon(json.icon);
    if (icon === undefined) return fail("bad-input");
    const rest = carry(json, ["base", "name", "icon"]);
    if (carriedBytes(rest) > MAX_CARRIED) return fail("bad-input");
    const b = json.base;
    return ok({ base: b && { sender: b.sender, name: b.name }, name: json.name, icon, rest });
  } catch {
    return fail("bad-input");
  }
}

/** The content of a person's profile, `rest` written beside the known fields (`JSON.stringify` writes integer-like keys first, whatever their order); one `readPersonProfile` would refuse throws. */
export function encodePersonProfile(p: PersonProfile): string {
  if (Object.keys(p.rest).some((k) => k === "base" || k === "name" || k === "icon"))
    throw new RangeError("a rest field named as a known one");
  const content = JSON.stringify({
    base: p.base && { sender: p.base.sender, name: p.base.name },
    name: p.name,
    icon: p.icon && toBase64(p.icon),
    ...p.rest,
  });
  if (!readPersonProfile(content).ok) throw new RangeError("a profile readPersonProfile refuses");
  return content;
}

/** A name message's header as `Names` takes it: where it is, what it names, and who sent it. */
type NameHeader = Pick<MessageHeader, "kind" | "channel" | "sender" | "name">;
const copyKey = (h: NameHeader): string =>
  `${h.kind} ${idKey(h.channel)} ${idKey(h.sender)} ${idKey(h.name)}`;
interface Copy {
  kind: number;
  channel: Bytes;
  sender: Bytes;
  name: Bytes;
  /** The place of the first copy seen, from its header, whether or not the body opened. */
  first: number;
  /** The place of the first copy opened (kinds 15 and 17: the first copy only, opened or not under a held key), and its name when it reads and carries no file. */
  opened?: number;
  shown?: string | undefined;
  /** The push registration of a kind 16 copy that reads. */
  push?: PushRegistration | undefined;
  /** The arrangement of a kind 17 copy that opened, reads and carries no file. */
  arrangement?: Arrangement | undefined;
  /** The profile of a kind 15 copy that opened, reads and carries no file. */
  profile?: PersonProfile | undefined;
}

/** One message of a walk (sidebar sections design 3.2, person profile design 3.2): `passed` while its body has not opened, `none` when it takes no part, `stands` when it became the standing one. */
export interface WalkStep {
  sender: Bytes;
  name: Bytes;
  status: "passed" | "none" | "stands";
}

/** The walk over the kind 15 or 17 messages of a space: each message's outcome in place order, and the value that stands. */
export interface Walk<T> {
  steps: WalkStep[];
  standing?: { sender: Bytes; name: Bytes; value: T };
}
export type ArrangementWalk = Walk<Arrangement>;
export type PersonWalk = Walk<PersonProfile>;

/** Whether a message of a walk waits for its key: what stands may then not be the newest. */
export const waitsForKey = (steps: readonly WalkStep[]): boolean =>
  steps.some((s) => s.status === "passed");

/**
 * Which name a device shows (names design 3, the model's `channelNameOf`, `personNameOf` and
 * `deviceNameOf`). The caller hands in the header of every message of kinds 14 to 17 it accepted
 * (SD 5.6), opened or not, and the content of those it opened, in any order, each with its place in
 * the relay's sequence. Copies of one name count once, at the place of the first copy, which the
 * header gives; the latest place wins whatever arrived last; a body that does not read or carries
 * files is no name. Kinds 15 and 16 count in the space the caller names alone. Kinds 15 and 17 take a body from the first copy alone and are read by `profile` and `arrangement`, not by the name getters. A caller builds a new
 * one when the reading starts again from the start, as it does its `Profiles`.
 */
export class Names {
  // By kind, channel, sender and message name: the same name sent into two channels, or as two kinds, is two messages.
  #copies = new Map<string, Copy>();

  /** The header of an accepted message: the place of its sender's first copy of this name. */
  see(position: number, h: NameHeader): void {
    if (h.kind < KIND_CHANNEL_NAME || h.kind > KIND_ARRANGEMENT) return;
    const key = copyKey(h);
    const had = this.#copies.get(key);
    if (!had || position < had.first) {
      // A body taken from a later copy no longer counts, for kinds 15 and 17, where only the first copy's does.
      this.#copies.set(key, {
        ...(isWalkKind(h.kind) ? undefined : had),
        kind: h.kind,
        channel: h.channel,
        sender: h.sender,
        name: h.name,
        first: position,
      });
    }
  }

  /** A message once opened. The same place is the same message, taken again: it replaces what was taken. `content` is undefined for a kind 15 or 17 body that did not open under a key the device holds: it takes no part (design 3.1). */
  take(
    position: number,
    h: NameHeader & Pick<MessageHeader, "blobs">,
    content: string | undefined,
  ): void {
    this.see(position, h);
    const copy = this.#copies.get(copyKey(h));
    if (!copy) return;
    if (
      isWalkKind(h.kind)
        ? position !== copy.first
        : copy.opened !== undefined && copy.opened < position
    )
      return;
    copy.opened = position;
    if (h.kind === KIND_ARRANGEMENT) {
      const read =
        h.blobs.length === 0 && content !== undefined ? readArrangement(content) : undefined;
      copy.arrangement = read?.ok ? read.value : undefined;
      return;
    }
    if (h.kind === KIND_PERSON_NAME) {
      const read =
        h.blobs.length === 0 && content !== undefined ? readPersonProfile(content) : undefined;
      copy.profile = read?.ok ? read.value : undefined;
      return;
    }
    const read =
      h.blobs.length === 0 && content !== undefined ? readName(h.kind, content) : undefined;
    copy.shown = read?.ok ? read.value : undefined;
    copy.push = read?.ok && h.kind === KIND_DEVICE_NAME ? readPush(content as string) : undefined;
  }

  /**
   * A name message opened under a key the device holds. A body that does not open takes no part, and only a walk's (kinds 15
   * and 17) is taken so, to be waited for no longer (design 3.1); a name's is not taken.
   */
  takeOpened(
    position: number,
    h: NameHeader & Pick<MessageHeader, "blobs">,
    body: Result<{ content: string }>,
  ): void {
    if (body.ok) this.take(position, h, body.value.content);
    else if (isWalkKind(h.kind)) this.take(position, h, undefined);
  }

  /**
   * Which arrangement stands in `space` (sidebar sections design 3.2, the model's `arrangementWalk`): see `#walk`.
   */
  arrangement(space: Bytes): ArrangementWalk {
    return this.#walk(KIND_ARRANGEMENT, space, (c) => c.arrangement);
  }

  /**
   * Whether a bot rings its owner's phones for `what` (push design 6): the arrangement of `space` does not turn it off, and none
   * waits for its key. Whether the reading has reached rest is the caller's to know.
   */
  rings(space: Bytes, what: NotifyEvent): boolean {
    const { steps, standing } = this.arrangement(space);
    if (waitsForKey(steps)) return false;
    const notify = notifyToggles(standing?.value.carried.notify);
    return notify.on !== false && notify[what] !== false;
  }

  /** Which profile stands in `space` (person profile design 3.2, the model's `personWalk`): the walk of `arrangement`, over kind 15. */
  profile(space: Bytes): PersonWalk {
    return this.#walk(KIND_PERSON_NAME, space, (c) => c.profile);
  }

  /**
   * The walk (the model's `walkOf`): the messages of `kind` in `space` in the place of their first copies, each in its turn. A
   * message whose first copy has not opened is passed over; one that does not read takes no part; one built over the standing
   * value, or over none while none stands, becomes it; any other takes no part. Run again whenever a body opens.
   */
  #walk<T extends { base: { sender: string; name: string } | null }>(
    kind: number,
    space: Bytes,
    bodyOf: (c: Copy) => T | undefined,
  ): Walk<T> {
    const steps: WalkStep[] = [];
    let standing: Walk<T>["standing"];
    const copies = [...this.#copies.values()]
      .filter((c) => c.kind === kind && bytesEqual(c.channel, space))
      .sort((a, b) => a.first - b.first);
    for (const c of copies) {
      const step: WalkStep = { sender: c.sender, name: c.name, status: "none" };
      steps.push(step);
      const value = bodyOf(c);
      if (c.opened === undefined) step.status = "passed";
      else if (value && buildsOver(value.base, standing)) {
        step.status = "stands";
        standing = { sender: c.sender, name: c.name, value };
      }
    }
    return standing ? { steps, standing } : { steps };
  }

  // The copy at the latest place among those that read as a name.
  #latest(of: (c: Copy) => boolean): Copy | undefined {
    let latest: Copy | undefined;
    for (const c of this.#copies.values())
      if (c.shown !== undefined && c.first > (latest?.first ?? -1) && of(c)) latest = c;
    return latest;
  }

  /** The name of a conversation channel. */
  channel(channel: Bytes): string | undefined {
    return this.#latest((c) => c.kind === KIND_CHANNEL_NAME && bytesEqual(c.channel, channel))
      ?.shown;
  }

  /** The person's profile, the one that stands in `space`, or `undefined`. */
  person(space: Bytes): PersonProfile | undefined {
    return this.profile(space).standing?.value;
  }

  // The latest name message of `device`, from `space` alone and sent by that device itself.
  #deviceCopy(space: Bytes, device: Bytes): Copy | undefined {
    return this.#latest(
      (c) =>
        c.kind === KIND_DEVICE_NAME && bytesEqual(c.channel, space) && bytesEqual(c.sender, device),
    );
  }

  /** The name of `device`, from `space` alone and sent by that device itself. */
  device(space: Bytes, device: Bytes): string | undefined {
    return this.#deviceCopy(space, device)?.shown;
  }

  /** The push registration of `device`: what its latest name message in `space` holds, or none (push design 5). */
  push(space: Bytes, device: Bytes): PushRegistration | undefined {
    return this.#deviceCopy(space, device)?.push;
  }

  /** The place of the message `push` reads: of two registrations of one token, the later place was written last (iPhone push design 11.3). */
  pushedAt(space: Bytes, device: Bytes): number | undefined {
    return this.#deviceCopy(space, device)?.first;
  }

  /** Whether the sequence holds a kind 15 in `space` whose message name is not `name`: the person named themselves since (names design 4.2). */
  personNamedOtherwise(space: Bytes, name: Bytes): boolean {
    for (const c of this.#copies.values())
      if (c.kind === KIND_PERSON_NAME && bytesEqual(c.channel, space) && !bytesEqual(c.name, name))
        return true;
    return false;
  }

  /** Whether the sequence holds any kind 15 in `space`: the person is named (names design 4.2). */
  hasPerson(space: Bytes): boolean {
    for (const c of this.#copies.values())
      if (c.kind === KIND_PERSON_NAME && bytesEqual(c.channel, space)) return true;
    return false;
  }

  /** Whether the sequence holds a kind 16 in `space` sent by `device`, opened or not (names design 4.3). */
  hasDevice(space: Bytes, device: Bytes): boolean {
    for (const c of this.#copies.values())
      if (
        c.kind === KIND_DEVICE_NAME &&
        bytesEqual(c.channel, space) &&
        bytesEqual(c.sender, device)
      )
        return true;
    return false;
  }
}
