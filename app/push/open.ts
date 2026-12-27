/**
 * A push envelope on the iPhone (push design 7): opened with the phone's push key and its entry, and
 * composed into the notification. The extension runs it in JavaScriptCore and the link in its own
 * context, each over a key store of its own.
 */
import { refKey } from "../../src/notification/ids.ts";
import { type Composed, headed, phoneGroup } from "../../src/notification/notes.ts";
import type { KeyStore } from "../../src/platform-js/key-store.ts";
import { createPlatform } from "../../src/platform-js/platform.ts";
import type { Primitives } from "../../src/platform-js/primitives.ts";
import { bytesEqual, toHex } from "../../src/protocol/bytes.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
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

/** An envelope that opened: the phone it is sealed for, the bot of the entry that signed it, and its note. */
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

/**
 * The extension's key store: the push key alone, the blob it read. Nothing is made, signed or removed, so that an
 * envelope opens with nothing written.
 */
export function blobKey(enclave: PushHost["enclave"], blob: Bytes): KeyStore {
  const refused = () => fail("bad-input");
  return {
    has: (name, use) => name === PUSH_KEY && use !== "sign",
    publicKey: () => ok(given(enclave.publicKey(blob, "receive"))),
    agree: (_name, peer) => agreement(enclave.agree(blob, peer)),
    make: refused,
    sign: refused,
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

/**
 * The envelope opened with the key `name` of `keys` and the entry of the phone it names
 * (`pushAddress`, not trusted before this): the bot is one of the entry, its signature verifies and
 * the seal opens. `undefined` for any other; a key the enclave cannot use throws.
 */
export function unsealed(
  crypto: Primitives,
  keys: KeyStore,
  name: string,
  envelope: Bytes,
  entry: PushEntry,
): Unsealed | undefined {
  const address = pushAddress(envelope);
  if (!address.ok) return undefined;
  const { phone } = address.value;
  const bot = botOf(entry, address.value.bot);
  if (!bot) return undefined;
  const note = openPush(createPlatform(crypto, keys), name, phone, bot, envelope);
  return note.ok ? { phone, bot: bot.id, note: note.value } : undefined;
}

/** The notification of an envelope, or `undefined` for one that does not open. */
export function opened(
  crypto: Primitives,
  keys: KeyStore,
  name: string,
  envelope: Bytes,
  entry: PushEntry,
): Composition | undefined {
  const got = unsealed(crypto, keys, name, envelope, entry);
  const by = got && botOf(entry, got.bot);
  if (!got || !by) return undefined;
  const { note } = got;
  const channel =
    channelOf(entry, note.channel)?.name ?? shownChannel(toHex(note.channel), undefined);
  const { title, subtitle, body } = heading(note, by.name, channel);
  return { title, subtitle, body, thread: phoneGroup(toHex(got.phone), placeOf(note)) };
}
