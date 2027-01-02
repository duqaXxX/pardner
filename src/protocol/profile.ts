/**
 * What a bot says of itself (security design 5.13, package design 6.8), the person's and a device's names, the
 * person's profile and sidebar: each content read and written through the table of the fields (`table.ts`), and
 * which of several a device shows. Written once for the bot and the app.
 */

import { bytesEqual, isRecord, jsonObject, toHex } from "./bytes.ts";
import { idKey } from "./device-log.ts";
import { readItem, rowOf, writeItem } from "./items.ts";
import { Latest, type LatestOptions } from "./latest.ts";
import type { MessageHeader } from "./messages.ts";
import { type NotifyEvent, notifyToggles } from "./notify-toggles.ts";
import type { Bytes } from "./platform.ts";
import { MAX_MODELS, readIcon } from "./profile-rules.ts";
import { type PushRegistration, pushRegistrationJson, readPushRegistration } from "./push.ts";
import { fail, ok, type Result } from "./result.ts";
import { BAD } from "./shape.ts";
import { type Content, type RowName, TABLE } from "./table.ts";

/** What a bot says of itself (the table's `profile` row), its picture as bytes. */
export type Profile = Omit<Content<"profile">, "icon"> & { icon?: Bytes | undefined };
/** One model of the agent's list (session settings design 3.5): what the agent's `setModel` takes, its name, and the effort levels it takes. */
export type ProfileModel = NonNullable<Profile["models"]>[number];
/** The picture, the name and the description the owner gave a bot, as its profile carries them (bot card design). */
export type ProfileCard = Exclude<NonNullable<Profile["card"]>, true>;
/** A person's profile (person profile design 2.2): the name, the picture as bytes (`null` for none), and the keys a later version wrote. */
export type PersonProfile = Omit<Content<"person">, "icon"> & { icon: Bytes | null };
/** The person's sidebar (sidebar sections design 2): its sections and preferences, and the keys a later version wrote. */
export type Arrangement = Content<"sidebar">;

const MODELS = TABLE.profile.content.fields.models;
const CARD = TABLE.profile.content.fields.card;

/** The entries of `models` that read, the first 64: what a bot writes, so that one bad entry never makes the whole profile unreadable. */
export function readableModels(models: readonly ProfileModel[]): ProfileModel[] {
  return models.filter((m) => MODELS.is([m])).slice(0, MAX_MODELS);
}

/** The card `v` reads as, or `undefined`: an unknown key is skipped, a known one that does not read refuses it. */
export function readCard(v: unknown): ProfileCard | undefined {
  if (!isRecord(v)) return undefined;
  const got = CARD.read(v, { word: false });
  return got === BAD ? undefined : (got as ProfileCard);
}

/** The profile of a message's content, or `bad-input`. */
export function readProfile(content: string): Result<Profile> {
  const got = readItem("profile", content, "app");
  if (got.is !== "read") return fail("bad-input");
  const { icon, ...profile } = got.value;
  return ok({ ...profile, ...(icon !== undefined && { icon: readIcon(icon) as Bytes }) });
}

/** The content of a profile; a profile `readProfile` would refuse throws. */
export const encodeProfile = (p: Profile): string =>
  writeItem("profile", { ...p, icon: p.icon?.toBase64() });

/**
 * Which profile a device shows for each bot (design 3.3, the model's `profileOf`): the newest `profile`
 * that reads, by `Latest`'s rule; a profile with files is none. A device names a bot with none
 * by its id.
 */
export class Profiles extends Latest<Profile> {
  constructor(o: LatestOptions = {}) {
    super(
      "profile",
      (content) => {
        const read = readProfile(content);
        return read.ok ? read.value : undefined;
      },
      o,
    );
  }
}

/** Whether `row` is a name's: a channel's, a person's or a device's. */
export const isNameRow = (row: RowName | undefined): boolean =>
  row === "channel-name" || row === "person" || row === "device";
/** The rows of the two settings of the person an app edits, their sidebar and their profile: the gate and the order of the entries are one mechanism for both. */
export type SettingRow = "sidebar" | "person";
/** Whether `row` is one of `SettingRow`: such a message takes a body from the copy at its first place alone. */
export const isSettingRow = (row: RowName | undefined): row is SettingRow =>
  row === "sidebar" || row === "person";

// The rows whose content is a name: a person's holds a profile (`readPersonProfile`).
const namedRow = (row: RowName | undefined) =>
  row === "channel-name" || row === "device" ? row : undefined;

/**
 * The name a `channel-name` or a `device` message carries (names design 2.1), or `bad-input`; a person's carries a
 * profile (`readPersonProfile`) and is no name here. One that does not read is no name, and the device shows the
 * previous one.
 */
export function readName(row: RowName | undefined, content: string): Result<string> {
  const named = namedRow(row);
  const got = named && readItem(named, content, "app");
  return got?.is === "read" ? ok(got.value.name) : fail("bad-input");
}

/** The push registration a device's name content holds (push design 5): `undefined` for none and for one that does not read, the name standing either way. */
export function readPush(content: string): PushRegistration | undefined {
  const got = readItem("device", content, "app");
  return got.is === "read" && got.value.push ? readPushRegistration(got.value.push) : undefined;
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
 * The content of a `channel-name` or a `device` message; a name `readName` would refuse throws. A device's
 * holds its push registration beside the name, so that a rename keeps it (push design 5).
 */
export function encodeName(row: RowName, name: string, push?: PushRegistration): string {
  const named = namedRow(row);
  if (!named) throw new RangeError("a name readName refuses");
  if (push && named !== "device") throw new RangeError("only a device registers for push");
  return writeItem(named, { name, ...(push && { push: pushRegistrationJson(push) }) });
}

/** The profile of a person's content, or `bad-input`. */
export function readPersonProfile(content: string): Result<PersonProfile> {
  const got = readItem("person", content, "app");
  if (got.is !== "read") return fail("bad-input");
  const { icon } = got.value;
  return ok({ ...got.value, icon: icon === null ? null : (readIcon(icon) as Bytes) });
}

/** The content of a person's profile; one `readPersonProfile` would refuse throws. */
export const encodePersonProfile = (p: PersonProfile): string =>
  writeItem("person", { ...p, icon: p.icon ? p.icon.toBase64() : p.icon });

/** The person's sidebar of a content, or `bad-input`. */
export function readSidebar(content: string): Result<Arrangement> {
  const got = readItem("sidebar", content, "app");
  return got.is === "read" ? ok(got.value) : fail("bad-input");
}

/** A name message's header as `Names` takes it: where it is, what it names, and who sent it. */
type NameHeader = Pick<
  MessageHeader,
  "type" | "topic" | "closes" | "to" | "channel" | "sender" | "name"
>;
// The rows `Names` takes: a channel's, a person's and a device's name, and the sidebar.
const nameCopy = (h: NameHeader) => {
  const row = rowOf(h);
  if (!isNameRow(row) && row !== "sidebar") return undefined;
  const key = `${row} ${idKey(h.channel)} ${idKey(h.sender)} ${idKey(h.name)}`;
  return { row: row as RowName, key };
};
interface Copy {
  row: RowName;
  channel: Bytes;
  sender: Bytes;
  name: Bytes;
  /** The place of the first copy seen, from its header, whether or not the body opened. */
  first: number;
  /** The place of the first copy opened (a person's profile and the sidebar: the first copy only, opened or not under a held key), and its name when it reads and carries no file. */
  opened?: number;
  shown?: string | undefined;
  /** The push registration of a device's copy that reads. */
  push?: PushRegistration | undefined;
  /** The arrangement of a sidebar's copy that opened, reads and carries no file. */
  arrangement?: Arrangement | undefined;
  /** The profile of a person's copy that opened, reads and carries no file. */
  profile?: PersonProfile | undefined;
}

/**
 * What stands of the person's sidebar or profile: the last one that reads (messages design 4), and whether one still
 * waits for its key, so that it may not be the newest.
 */
export interface Standing<T> {
  value?: T | undefined;
  waiting: boolean;
}

/**
 * Which name a device shows (names design 3, the model's `channelNameOf`, `personNameOf` and
 * `deviceNameOf`). The caller hands in the header of every channel's, person's or device's name and sidebar it accepted
 * (SD 5.6), opened or not, and the content of those it opened, in any order, each with its place in
 * the relay's sequence. Copies of one name count once, at the place of the first copy, which the
 * header gives; the latest place wins whatever arrived last; a body that does not read or carries
 * files is no name. A person's profile and a device's name count in the space the caller names alone. A profile and a sidebar take a body from the first copy alone and are read by `profile` and `arrangement`, not by the channel and device getters. A caller builds a new
 * one when the reading starts again from the start, as it does its `Profiles`.
 */
export class Names {
  // By row, channel, sender and message name: the same name sent into two channels, or as two rows, is two messages.
  #copies = new Map<string, Copy>();

  /** The header of an accepted message: the place of its sender's first copy of this name. */
  see(position: number, h: NameHeader): void {
    const taken = nameCopy(h);
    if (!taken) return;
    const { row, key } = taken;
    const had = this.#copies.get(key);
    if (!had || position < had.first) {
      // A body taken from a later copy no longer counts, for a profile and a sidebar, where only the first copy's does.
      this.#copies.set(key, {
        ...(isSettingRow(row) ? undefined : had),
        row,
        channel: h.channel,
        sender: h.sender,
        name: h.name,
        first: position,
      });
    }
  }

  /** Where the messages seen count: each name at the place of its first copy. */
  places(): Set<number> {
    return new Set([...this.#copies.values()].map((c) => c.first));
  }

  /** A message once opened. The same place is the same message, taken again: it replaces what was taken. `content` is undefined for a profile's or a sidebar's body that did not open under a key the device holds: it takes no part (design 3.1). */
  take(
    position: number,
    h: NameHeader & Pick<MessageHeader, "blobs">,
    content: string | undefined,
  ): void {
    this.see(position, h);
    const copy = this.#copies.get(nameCopy(h)?.key ?? "");
    if (!copy) return;
    const { row } = copy;
    if (
      isSettingRow(row)
        ? position !== copy.first
        : copy.opened !== undefined && copy.opened < position
    )
      return;
    copy.opened = position;
    if (row === "sidebar") {
      const read = h.blobs.length === 0 && content !== undefined ? readSidebar(content) : undefined;
      copy.arrangement = read?.ok ? read.value : undefined;
      return;
    }
    if (row === "person") {
      const read =
        h.blobs.length === 0 && content !== undefined ? readPersonProfile(content) : undefined;
      copy.profile = read?.ok ? read.value : undefined;
      return;
    }
    const read = h.blobs.length === 0 && content !== undefined ? readName(row, content) : undefined;
    copy.shown = read?.ok ? read.value : undefined;
    copy.push = read?.ok && row === "device" ? readPush(content as string) : undefined;
  }

  /**
   * A name message opened under a key the device holds. A body that does not open takes no part, and only that of the
   * person's sidebar or profile is taken so, to be waited for no longer (design 3.1); a name's is not taken.
   */
  takeOpened(
    position: number,
    h: NameHeader & Pick<MessageHeader, "blobs">,
    body: Result<{ content: string }>,
  ): void {
    if (body.ok) this.take(position, h, body.value.content);
    else if (isSettingRow(rowOf(h))) this.take(position, h, undefined);
  }

  /** The person's sidebar as `space` holds it (the model's `arrangementWalk`): see `#standing`. */
  arrangement(space: Bytes): Standing<Arrangement> {
    return this.#standing("sidebar", space, (c) => c.arrangement);
  }

  /**
   * Whether a bot rings its owner's phones for `what` (push design 6): the sidebar of `space` does not turn it off, and
   * none waits for its key. Whether the reading has reached rest is the caller's to know.
   */
  rings(space: Bytes, what: NotifyEvent): boolean {
    const { value, waiting } = this.arrangement(space);
    if (waiting) return false;
    const notify = notifyToggles(value?.notify);
    return notify.on !== false && notify[what] !== false;
  }

  /** The person's profile as `space` holds it (the model's `personWalk`): that of `arrangement`, over the person's name messages. */
  profile(space: Bytes): Standing<PersonProfile> {
    return this.#standing("person", space, (c) => c.profile);
  }

  // The messages of `row` in `space`, each at the place of its first copy: the last whose body reads stands, and one
  // whose first copy has not opened is waited for.
  #standing<T>(row: SettingRow, space: Bytes, bodyOf: (c: Copy) => T | undefined): Standing<T> {
    const here = (c: Copy) => c.row === row && bytesEqual(c.channel, space);
    const last = this.#latest((c) => here(c) && bodyOf(c) !== undefined);
    return {
      value: last && bodyOf(last),
      waiting: [...this.#copies.values()].some((c) => here(c) && c.opened === undefined),
    };
  }

  // The copy at the latest place among those `of` takes.
  #latest(of: (c: Copy) => boolean): Copy | undefined {
    let latest: Copy | undefined;
    for (const c of this.#copies.values()) if (c.first > (latest?.first ?? -1) && of(c)) latest = c;
    return latest;
  }

  // The copy at the latest place among those that read as a name and that `of` takes.
  #named(of: (c: Copy) => boolean): Copy | undefined {
    return this.#latest((c) => c.shown !== undefined && of(c));
  }

  /** The name of a conversation channel. */
  channel(channel: Bytes): string | undefined {
    return this.#named((c) => c.row === "channel-name" && bytesEqual(c.channel, channel))?.shown;
  }

  /** The person's profile, the one that stands in `space`, or `undefined`. */
  person(space: Bytes): PersonProfile | undefined {
    return this.profile(space).value;
  }

  // The latest name message of `device`, from `space` alone and sent by that device itself.
  #deviceCopy(space: Bytes, device: Bytes): Copy | undefined {
    return this.#named(
      (c) => c.row === "device" && bytesEqual(c.channel, space) && bytesEqual(c.sender, device),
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

  /** Whether the sequence holds a person's name in `space` whose message name is not `name`: the person named themselves since (names design 4.2). */
  personNamedOtherwise(space: Bytes, name: Bytes): boolean {
    for (const c of this.#copies.values())
      if (c.row === "person" && bytesEqual(c.channel, space) && !bytesEqual(c.name, name))
        return true;
    return false;
  }

  /** Whether the sequence holds any person's name in `space`: the person is named (names design 4.2). */
  hasPerson(space: Bytes): boolean {
    for (const c of this.#copies.values())
      if (c.row === "person" && bytesEqual(c.channel, space)) return true;
    return false;
  }

  /** Whether the sequence holds a device's name in `space` sent by `device`, opened or not (names design 4.3). */
  hasDevice(space: Bytes, device: Bytes): boolean {
    for (const c of this.#copies.values())
      if (c.row === "device" && bytesEqual(c.channel, space) && bytesEqual(c.sender, device))
        return true;
    return false;
  }
}
