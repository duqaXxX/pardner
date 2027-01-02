/**
 * The iPhone's notifications on the link's side (iPhone push design 5, 6, 9 and 11, keys design 7): the note key a push is
 * encrypted under, the names its extension draws (`entry.json`), `push.json`, which names the device's folder in the app
 * group, the registration the bots read, judged at each rest once the link's start set is answered, and the envelopes of the notifications
 * the app shows, opened for where each one leads. A link with no push folder and codec, the Mac's, does none of it.
 */
import { refKey } from "../../src/notification/ids.ts";
import { doneNoteId, requestNoteId } from "../../src/notification/note-id.ts";
import { KeyStoreFault } from "../../src/platform-js/key-store.ts";
import { createPlatform } from "../../src/platform-js/platform.ts";
import { bytesEqual, fromHex, toHex } from "../../src/protocol/bytes.ts";
import type { PushRegistration, PushState } from "../../src/protocol/index.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { NOTE_KEY } from "../../src/protocol/push.ts";
import { serial } from "../../src/serial.ts";
import type { Results } from "../host-interface.ts";
import { type PushEntry, readEntry } from "../push/entry.ts";
import {
  type NoteKeys,
  openedNoteKeys,
  placeOf,
  sealedNoteKeys,
  type Unsealed,
  unsealed,
} from "../push/open.ts";
import { sameValue } from "../same-value.ts";
import { drawnBot, shownChannel } from "../shown-names.ts";
import type { Codec } from "./host.ts";
import { SecureEnclaveKeyStore } from "./key-store.ts";
import type { PairingCore } from "./pairing.ts";
import { ENTRY_FILE, join, NOTE_KEYS_FILE, namedDevice, PUSH_FILE, PUSH_KEY } from "./path.ts";
import { readStoreFile, removeStoreFile, storeFailure, writeStoreFile } from "./store-disk.ts";
import type { Handlers } from "./table.ts";

/** A registration as the app says it: the note key is the link's. */
type Said = Omit<PushRegistration, "key">;

export type PushChannel = "push:register" | "push:leave" | "push:read";

const byId = <T extends { id: Bytes }>(list: readonly T[]): T[] =>
  [...list].sort((a, b) => (toHex(a.id) < toHex(b.id) ? -1 : 1));

/**
 * Where an opened envelope's notification is, and its name (`requestNoteId`, `doneNoteId`); `unique` keeps two of a
 * `Work done` of one read apart, whose message the note does not name.
 */
function placed(
  { note, bot }: Unsealed,
  unique: string,
): NonNullable<Results["push:read"][number]> {
  const { request } = note;
  const place = placeOf(note);
  const id = request
    ? requestNoteId(place, refKey({ device: toHex(bot), name: toHex(request) }))
    : doneNoteId(place, unique);
  return { ...place, id };
}

/** The push part of a link: its requests' handlers, and on `core` the judging of the registration and the erase. */
export function createPush(core: PairingCore): { handlers: Handlers<PushChannel> } {
  const { env } = core;
  const { disk } = env.host;
  const inTurn = serial();
  /** What the app said last: until it says, no registration is judged. */
  let wanted: { readonly registration: Said | undefined } | undefined;
  /** The person is being removed (`push:leave`): nothing is registered or written meanwhile. */
  let leaving = false;
  /** The note keys read or written last, of the folder: a rest asks the enclave nothing while its key and their file are there. */
  let known: { readonly folder: string; readonly keys: NoteKeys } | undefined;

  const marker = () => join(env.data, PUSH_FILE);

  /** The device whose folder `push.json` names, none for a file that does not read. */
  const marked = (): string | undefined =>
    namedDevice(env.data, (path) => readStoreFile(disk, path));

  function removeFolder(folder: string): void {
    const removed = disk.removeTree(folder);
    if (removed.is === "failed")
      throw storeFailure("a folder of the store cannot be removed", removed.code);
  }

  /** The names written last, none for a file that does not read. */
  function writtenEntry(codec: Codec, path: string): PushEntry | undefined {
    const data = readStoreFile(disk, path);
    const text = data && env.host.crypto.utf8Decode(data);
    return typeof text === "string" ? readEntry(codec.decode, text) : undefined;
  }

  /** The names as the screens draw them, from what the link read and what this device holds beside it. */
  function entryOf(state: PushState): PushEntry {
    const pairing = core.state();
    const cards = core.stores().pairing.cards();
    return {
      version: 1,
      bots: byId(state.bots).map(({ id, device, profile }) => {
        const bot = toHex(id);
        const name = drawnBot(bot, {
          pending: cards[bot]?.name,
          card: profile?.card,
          note: pairing?.bots[bot]?.name,
          profile: profile?.name,
          device,
          label: pairing?.labels[bot],
        });
        return { id, name };
      }),
      channels: byId(state.channels).map(({ id, name }) => ({
        id,
        name: shownChannel(toHex(id), name),
      })),
    };
  }

  /** The folder's note keys, opened with its enclave key; none where there is no file or it does not open. */
  function writtenKeys(keys: SecureEnclaveKeyStore, folder: string, device: Bytes) {
    const file = readStoreFile(disk, join(folder, NOTE_KEYS_FILE));
    return file && openedNoteKeys(env.host.crypto, keys, device, file);
  }

  /** The note keys of a device's folder, its enclave key opened for them and closed after. */
  function heldKeys(folder: string, device: string) {
    const keys = new SecureEnclaveKeyStore(env.host, folder);
    try {
      return writtenKeys(keys, folder, fromHex(device));
    } finally {
      keys.close();
    }
  }

  /** The note key of the marked device, for its registration's message as it is built: none where no file of them opens. */
  function currentKey(): Bytes | undefined {
    try {
      const device = marked();
      const folder = env.pushFolder && device ? join(env.pushFolder, device) : undefined;
      if (!device || !folder || !disk.exists(join(folder, NOTE_KEYS_FILE))) return undefined;
      return heldKeys(folder, device)?.current; // from the file, not `known`: a folder the key store refuses gives none
    } catch {
      return undefined; // the message waits, and the rest that writes the files says why
    }
  }

  /** Both note keys gone, at a refusal of notifications (keys design 7). */
  function dropKeys(root: string): void {
    known = undefined;
    try {
      // `push.json` names the folder; the pairing does when that file does not read: the keys go at the refusal.
      const paired = core.state()?.device;
      const device = marked() ?? (paired && toHex(paired));
      if (device) removeStoreFile(disk, join(join(root, device), NOTE_KEYS_FILE));
    } catch {
      env.host.log("store-write-failed");
    }
  }

  /**
   * The note key of the log's generation (keys design 7), made when the folder holds none of it, and then written beside the
   * one before it, sealed to an enclave key. The one place that says where both are kept: files of the key store over the
   * device's folder, which the extension reads.
   */
  function noteKey(
    keys: SecureEnclaveKeyStore,
    folder: string,
    device: Bytes,
    generation: Bytes,
  ): Bytes {
    const path = join(folder, NOTE_KEYS_FILE);
    const sealing = keys.has(PUSH_KEY, "p256-receive");
    const cached =
      sealing && known?.folder === folder && disk.exists(path) ? known.keys : undefined;
    let held = cached ?? (sealing ? writtenKeys(keys, folder, device) : undefined);
    if (!held || !bytesEqual(held.generation, generation)) {
      const to = sealing ? keys.publicKey(PUSH_KEY) : keys.make(PUSH_KEY, "p256-receive");
      if (!to.ok) throw new KeyStoreFault("the key that seals the note keys cannot be made");
      const current = env.host.crypto.random(NOTE_KEY);
      held = { generation, current, ...(held && { previous: held.current }) };
      const platform = createPlatform(env.host.crypto);
      writeStoreFile(env.host, path, sealedNoteKeys(platform, to.value, device, held));
    }
    known = { folder, keys: held };
    return held.current;
  }

  /**
   * The device's folder brought up to date, taken once: `push.json` first, then the names when they differ from the ones
   * there, then, when `keyed`, the note key, which it gives. Left unsaid, the key is that of the generation only where a file
   * of keys is there: a removal ends the old one before the app has said anything.
   */
  function writeFiles(
    root: string,
    codec: Codec,
    device: string,
    state: PushState,
    keyed: boolean | undefined,
  ): Bytes | undefined {
    const before = marked();
    if (before !== device) {
      if (before) removeFolder(join(root, before)); // a device id the pairing no longer has
      writeStoreFile(env.host, marker(), JSON.stringify({ version: 1, device }));
    }
    const folder = join(root, device);
    const keys = new SecureEnclaveKeyStore(env.host, folder);
    try {
      const path = join(folder, ENTRY_FILE);
      const next = entryOf(state);
      if (!sameValue(writtenEntry(codec, path), next))
        writeStoreFile(env.host, path, codec.encode(next));
      return (keyed ?? disk.exists(join(folder, NOTE_KEYS_FILE)))
        ? noteKey(keys, folder, fromHex(device), state.generation)
        : undefined;
    } finally {
      keys.close();
    }
  }

  /**
   * At rest, the files brought up to date and the registration compared with the one that goes or is read back: a pending
   * one first. It is written again only when it differs, and never before its key and the names are on disk.
   */
  async function judge(): Promise<void> {
    const { pushFolder: root, codec } = env;
    if (!root || !codec || leaving) return;
    // At once, the link at rest or not: nothing is shown under a key from here on.
    if (wanted && !wanted.registration) dropKeys(root);
    const connection = core.connection();
    if (!connection) return;
    const state = await connection.pushState();
    const device = core.state()?.device;
    if (!state || !device || core.connection() !== connection || leaving) return;
    let key: Bytes | undefined;
    try {
      const keyed = wanted && wanted.registration !== undefined;
      key = writeFiles(root, codec, toHex(device), state, keyed);
    } catch {
      env.host.log("store-write-failed");
    }
    // A name the relay refused stays refused for this connection.
    if (!wanted || state.refused || (wanted.registration && !key)) return;
    const registration = wanted.registration && key && { ...wanted.registration, key };
    const now = state.pending ? state.pending.registration : state.registration;
    if (!sameValue(now, registration)) await connection.setPush(registration);
  }

  const judged = () => inTurn(judge).catch(() => env.host.log("listener-failed"));

  /**
   * Each envelope opened with what the extension opens it with, the note keys and the names of the device's folder, and with
   * the key before the last change too, so that a tap on a notification already shown still opens its thread. Nothing is
   * written, and no folder is made where none is.
   */
  function read(envelopes: readonly Bytes[]): Results["push:read"] {
    const { pushFolder: root, codec } = env;
    const device = marked();
    const folder = root && device ? join(root, device) : undefined;
    const entry = folder && codec ? writtenEntry(codec, join(folder, ENTRY_FILE)) : undefined;
    if (!device || !folder || !entry) return envelopes.map(() => null);
    const held = heldKeys(folder, device);
    const tried = held ? [held.current, ...(held.previous ? [held.previous] : [])] : [];
    return envelopes.map((envelope, at) => {
      const got = unsealed(env.host.crypto, tried, envelope, entry);
      // `unsealed` took the phone the envelope names: this device's alone is told.
      return got && toHex(got.phone) === device ? placed(got, String(at)) : null;
    });
  }

  core.use({
    noteKey: currentKey,
    handle(event) {
      // A start's first rest comes before its start set is answered, and a quiet link tells no rest after it.
      const settled =
        event.do === "settled" ||
        (event.do === "delivered" && event.views.some((view) => view.do === "rest"));
      // Not waited for: the events that follow are not held behind the outbox.
      if (settled) void judged();
    },
    erasing() {
      const device = marked();
      if (device && env.pushFolder) removeFolder(join(env.pushFolder, device));
      removeStoreFile(disk, marker()); // after the folder, which it names
    },
  });

  return {
    handlers: {
      "push:read": ({ envelopes }) => read(envelopes),
      "push:register": async ({ registration }) => {
        if (leaving) return;
        wanted = { registration };
        await judged();
      },
      "push:leave": async (argument) => {
        leaving = argument.leaving;
        if (!leaving) {
          // Set again here: a quiet link tells no rest.
          await judged();
          return "left";
        }
        // In the judge's turn: a registration it is setting is taken back after it. The connection then waits for the
        // message's turn, and answers `left` only when it cannot reach the relay on this connection.
        return inTurn(async () => ((await core.connection()?.withdrawPush()) ? "taken" : "left"));
      },
    },
  };
}
