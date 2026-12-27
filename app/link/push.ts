/**
 * The iPhone's notifications on the link's side (iPhone push design 5, 6, 9 and 11): the key a push is sealed to, the names
 * its extension draws (`entry.json`), `push.json`, which names the device's folder in the app group, the registration
 * the bots read, judged at each rest once the link is loaded, and the envelopes of the notifications the app shows, opened
 * for where each one leads. A link with no push folder and codec, the Mac's, does none of it.
 */
import { refKey } from "../../src/notification/ids.ts";
import { doneNoteId, requestNoteId } from "../../src/notification/note-id.ts";
import { KeyStoreFault } from "../../src/platform-js/key-store.ts";
import { toHex } from "../../src/protocol/bytes.ts";
import type { PushRegistration, PushState } from "../../src/protocol/index.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { serial } from "../../src/serial.ts";
import type { Results } from "../host-interface.ts";
import { type PushEntry, readEntry } from "../push/entry.ts";
import { placeOf, type Unsealed, unsealed } from "../push/open.ts";
import { sameValue } from "../same-value.ts";
import { drawnBot, shownChannel } from "../shown-names.ts";
import type { Codec } from "./host.ts";
import { SecureEnclaveKeyStore } from "./key-store.ts";
import type { PairingCore } from "./pairing.ts";
import { ENTRY_FILE, join, namedDevice, PUSH_FILE, PUSH_KEY } from "./path.ts";
import { readStoreFile, removeStoreFile, storeFailure, writeStoreFile } from "./store-disk.ts";
import type { Handlers } from "./table.ts";

/** A registration as the app says it: the key is the link's. */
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
  /** The public half read last, of the folder's key: the enclave is not asked again while its blob is there. */
  let known: { readonly folder: string; readonly key: Bytes } | undefined;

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
      bots: byId(state.bots).map(({ id, signing, device, profile }) => {
        const bot = toHex(id);
        const name = drawnBot(bot, {
          pending: cards[bot]?.name,
          card: profile?.card,
          note: pairing?.bots[bot]?.name,
          profile: profile?.name,
          device,
          label: pairing?.labels[bot],
        });
        return { id, name, signing };
      }),
      channels: byId(state.channels).map(({ id, name }) => ({
        id,
        name: shownChannel(toHex(id), name),
      })),
    };
  }

  /**
   * The public half of the key a push is sealed to, made when there is none. The one place that says where its blob is
   * kept: a file of `keys`, the key store over the device's folder, which the extension reads.
   */
  function pushKey(keys: SecureEnclaveKeyStore, folder: string): Bytes {
    const held = keys.has(PUSH_KEY, "receive");
    if (held && known?.folder === folder) return known.key;
    const key = held ? keys.publicKey(PUSH_KEY) : keys.make(PUSH_KEY, "receive");
    if (!key.ok) throw new KeyStoreFault("the push key cannot be made");
    known = { folder, key: key.value };
    return key.value;
  }

  /**
   * The device's folder brought up to date, taken once: `push.json` first, then the names when they differ from the ones
   * there, then, when `keyed`, the key, whose public half it gives.
   */
  function writeFiles(
    root: string,
    codec: Codec,
    device: string,
    state: PushState,
    keyed: boolean,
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
      return keyed ? pushKey(keys, folder) : undefined;
    } finally {
      keys.close();
    }
  }

  /**
   * At rest, the files brought up to date and the registration compared with the one that goes or is read back: a pending
   * one first. It is written again only when it differs, and never before its key and the names are on disk.
   */
  async function judge(): Promise<void> {
    const connection = core.connection();
    const { pushFolder: root, codec } = env;
    if (!root || !codec || !connection || leaving) return;
    const state = await connection.pushState();
    const device = core.state()?.device;
    if (!state || !device || core.connection() !== connection || leaving) return;
    let key: Bytes | undefined;
    try {
      key = writeFiles(root, codec, toHex(device), state, wanted?.registration !== undefined);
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
   * Each envelope opened with what the extension opened it with: the key and the names of the device's folder. Nothing is
   * written, and no folder is made where none is.
   */
  function read(envelopes: readonly Bytes[]): Results["push:read"] {
    const { pushFolder: root, codec } = env;
    const device = marked();
    const folder = root && device ? join(root, device) : undefined;
    const entry = folder && codec ? writtenEntry(codec, join(folder, ENTRY_FILE)) : undefined;
    if (!folder || !entry) return envelopes.map(() => null);
    const keys = new SecureEnclaveKeyStore(env.host, folder);
    try {
      return envelopes.map((envelope, at) => {
        const got = unsealed(env.host.crypto, keys, PUSH_KEY, envelope, entry);
        // `unsealed` took the phone the envelope names: this device's alone is told.
        return got && toHex(got.phone) === device ? placed(got, String(at)) : null;
      });
    } finally {
      keys.close();
    }
  }

  core.use({
    handle(event) {
      // A start's first rest comes before `loaded`, and a quiet link tells no rest after it.
      const settled =
        event.do === "loaded" ||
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
