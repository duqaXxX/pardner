/**
 * A push envelope on the iPhone (push design 7, keys design 7): opened with the phone's note key and its
 * entry, and composed into the notification. The note keys are in a file of their own, sealed to a key of
 * the Secure Enclave. The extension runs it in JavaScriptCore and the link in its own context, each over a
 * key store of its own.
 */
import { refKey } from "../../src/notification/ids.ts";
import { type Composed, headed, phoneGroup } from "../../src/notification/notes.ts";
import { type KeyStore, KeyStoreFault } from "../../src/platform-js/key-store.ts";
import { createPlatform } from "../../src/platform-js/platform.ts";
import type { Primitives } from "../../src/platform-js/primitives.ts";
import { bytesEqual, concat, decode, noBytes, toHex, Writer } from "../../src/protocol/bytes.ts";
import type { Bytes, Platform } from "../../src/protocol/platform.ts";
import { openPush, type PushNote, pushAddress } from "../../src/protocol/push.ts";
import { fail, ok } from "../../src/protocol/result.ts";
import type { Enclave } from "../link/host.ts";
import { agreement, given } from "../link/key-store.ts";
import { PUSH_KEY } from "../link/path.ts";
import { shownChannel } from "../shown-names.ts";
import type { PushEntry } from "./entry.ts";

/** What the extension gives its script: the protocol's primitives and two uses of a key's blob. */
export interface PushHost {
  readonly crypto: Primitives;
  readonly enclave: Pick<Enclave, "publicKey" | "agree">;
}

/** An envelope that opened: the phone it is encrypted for, the bot of the entry it names, and its note. */
export interface Unsealed {
  readonly phone: Bytes;
  readonly bot: Bytes;
  readonly note: PushNote;
}

/** A notification composed from a note. */
export interface Composition {
  readonly title: string;
  readonly subtitle: string;
  readonly body: string;
  /** `<device id>/<channel>/<thread>`, each in hex: what iOS groups under. */
  readonly thread: string;
}

/** The phone's note keys (keys design 7): the one in use, the generation of the person's log it belongs to, and the one before it. */
export interface NoteKeys {
  readonly generation: Bytes;
  readonly current: Bytes;
  /** Kept until the next change, for a tap on a notification already shown alone. */
  readonly previous?: Bytes | undefined;
}

/**
 * The extension's key store: the enclave key that opens the note keys alone, the blob it read. Nothing is made, signed or
 * removed, so that an envelope opens with nothing written.
 */
export function blobKey(enclave: PushHost["enclave"], blob: Bytes): KeyStore {
  const refused = () => fail("bad-input");
  return {
    has: (name, use) => name === PUSH_KEY && (use === undefined || use === "p256-receive"),
    publicKey: () => ok(given(enclave.publicKey(blob))),
    agree: (_name, peer) => agreement(enclave.agree(blob, peer)),
    make: refused,
    sign: refused,
    decapsulate: refused,
    delete: refused,
  };
}

const botOf = (entry: PushEntry, id: Bytes) => entry.bots.find((bot) => bytesEqual(bot.id, id));
const channelOf = (entry: PushEntry, id: Bytes) =>
  entry.channels.find((channel) => bytesEqual(channel.id, id));

/** Where a note's notification is, by the keys the pages know its channel and its thread by. */
export const placeOf = ({ channel, thread }: PushNote) => ({
  channel: toHex(channel),
  thread: refKey({ device: toHex(thread.device), name: toHex(thread.name) }),
});

/** The note headed by these names; its chip is the composer's own word, written by the bot. */
const heading = (note: PushNote, bot: string, channel: string) =>
  headed({ ...note, chip: note.chip as Composed["chip"] }, { bot, channel });

const noteKeysInfo = (phone: Bytes) => new Writer().label("note-keys").b32(phone).bytes();

/** The file of the note keys: HPKE's `enc`, then the keys sealed to `to`, the public half of the phone's enclave key. */
export function sealedNoteKeys(platform: Platform, to: Bytes, phone: Bytes, keys: NoteKeys): Bytes {
  const written = new Writer()
    .b32(keys.generation)
    .b32(keys.current)
    .opt(keys.previous, (w, key) => void w.b32(key))
    .bytes();
  const sealed = platform.hpkeSeal(to, noteKeysInfo(phone), noBytes(), written);
  if (!sealed.ok) throw new KeyStoreFault("the note keys cannot be sealed");
  return concat([sealed.value.enc, sealed.value.sealed]);
}

/**
 * The note keys of the phone's `file`, opened with the enclave key of `store`: `undefined` for a file that does not open
 * or read. A key the enclave cannot use throws.
 */
export function openedNoteKeys(
  crypto: Primitives,
  store: KeyStore,
  phone: Bytes,
  file: Bytes,
): NoteKeys | undefined {
  const [enc, sealed] = [file.subarray(0, 65), file.subarray(65)];
  const info = noteKeysInfo(phone);
  const written = createPlatform(crypto, store).hpkeOpen(PUSH_KEY, enc, info, noBytes(), sealed);
  if (!written.ok) return undefined;
  const read = decode(written.value, (r): NoteKeys => {
    const [generation, current] = [r.b32(), r.b32()];
    const previous = r.opt((x) => x.b32());
    return { generation, current, ...(previous && { previous }) };
  });
  return read.ok ? read.value : undefined;
}

/**
 * The envelope opened with the first of the note `keys` that opens it, and the entry of the phone it names
 * (`pushAddress`, not trusted before this): the bot is one of the entry. `undefined` for any other.
 */
export function unsealed(
  crypto: Primitives,
  keys: readonly Bytes[],
  envelope: Bytes,
  entry: PushEntry,
): Unsealed | undefined {
  const address = pushAddress(envelope);
  if (!address.ok) return undefined;
  const { phone } = address.value;
  const bot = botOf(entry, address.value.bot);
  if (!bot) return undefined;
  const platform = createPlatform(crypto);
  for (const key of keys) {
    const note = openPush(platform, key, phone, bot.id, envelope);
    if (note.ok) return { phone, bot: bot.id, note: note.value };
  }
  return undefined;
}

/** The notification of an envelope, or `undefined` for one that does not open. */
export function opened(
  crypto: Primitives,
  key: Bytes,
  envelope: Bytes,
  entry: PushEntry,
): Composition | undefined {
  const got = unsealed(crypto, [key], envelope, entry);
  const by = got && botOf(entry, got.bot);
  if (!got || !by) return undefined;
  const { note } = got;
  const channel =
    channelOf(entry, note.channel)?.name ?? shownChannel(toHex(note.channel), undefined);
  const { title, subtitle, body } = heading(note, by.name, channel);
  return { title, subtitle, body, thread: phoneGroup(toHex(got.phone), placeOf(note)) };
}
