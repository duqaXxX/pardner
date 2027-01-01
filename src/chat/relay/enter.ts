/**
 * How a bot enters by a pasted text (entry design 8), for `pardner setup`, under the instance lock its caller holds. A bot
 * whose held keys of the text's relay and person are served is still in. Else new keys, made in memory, knock; nothing on
 * disk changes before the owner's `Yes` and a log, read with them, that holds them. A relay that then asks a newer Pardner
 * of them has taken their proof, so the app lists the bot: they are written for the update.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { StoredKey } from "../../platform-js/key-files.ts";
import { createPlatform } from "../../platform-js/platform.ts";
import { keyFileAt } from "../../platform-node/key-file.ts";
import type { NodePlatform } from "../../platform-node/platform.ts";
import { nodePrimitives } from "../../platform-node/primitives.ts";
import { bytesEqual } from "../../protocol/bytes.ts";
import { activeDevices, idKey } from "../../protocol/device-log.ts";
import { driveKnock, type Knocking, type KnockView, newEntry } from "../../protocol/entry-knock.ts";
import { decodeEntryText, type EntryTextRefusal } from "../../protocol/entry-text.ts";
import { deviceId } from "../../protocol/ids.ts";
import { LINK_TIMES } from "../../protocol/link.ts";
import { fitPairingName } from "../../protocol/name-rule.ts";
import { makePairingProof } from "../../protocol/pairing-string.ts";
import { readAddress } from "../../relay-address.ts";
import { dialRelay } from "../../relay-link/tls.ts";
import { installedVersion } from "../../version.ts";
import { Connection, type Update } from "./connection.ts";
import {
  botPlatform,
  KEYS,
  loadPairing,
  makeBotKeys,
  NoPairing,
  type Pairing,
  removePairing,
  resetPairedStore,
  SIGN,
  writePairingFile,
} from "./pairing.ts";
import { identityOf, storeOpens, unkept } from "./store.ts";

/** A bot's entry under way. */
export interface BotEntry {
  /** The name the app shows. */
  readonly name: string;
  /** The text's relay address: what setup writes to `.env`, and says while the relay does not answer. */
  readonly address: string;
  /**
   * What setup says: the code, the question (`asking`), `closed`, a relay that does not answer, and a failed read
   * (`unlisted`). With `update` the relay asks a newer Pardner: nothing more happens. After `Yes` the new keys and the
   * pairing are written by then.
   */
  view(): KnockView & { update?: Update };
  /** `Yes` to "Does the app say that <name> is added?". A log that does not hold the bot leaves `asking` on, for another. */
  yes(): void;
  /** Ctrl-C, or a `closed` before the code: nothing more happens. */
  stop(): void;
  /** `still-in`: the held keys are served; `added`: the new keys and the pairing are written. */
  readonly done: Promise<"still-in" | "added">;
}

type Address = { host: string; port: number };
type Standing = "in" | "out" | "fault" | "unanswered" | Update;

/**
 * What the relay at `address` says of the keys `platform` holds, keeping nothing: `in` once it served them and the log
 * read holds them, `out` when it refused them as removed or unknown, `required` or `to-go-on` when it asks a newer
 * Pardner, `fault` for any other refusal, a fault of its sequence or a put-back, and `unanswered` when the reading got
 * no further and did not reach `rest` in `patience` ms.
 */
function standing(
  address: Address,
  pairing: Pairing,
  platform: NodePlatform,
  patience: number,
  signal: AbortSignal,
): Promise<Standing> {
  return new Promise((resolve) => {
    let timer: NodeJS.Timeout | undefined;
    /** How far the log was read at the last `incarnation` that stopped the patience. */
    let read = -1;
    const end = (answer: Standing) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", aborted);
      void connection.stop();
      resolve(answer);
    };
    const aborted = () => end("unanswered");
    const connection: Connection = new Connection({
      // Read at each dial: after a drop of a served connection the patience runs again.
      address: () => {
        timer ??= setTimeout(aborted, patience);
        return address;
      },
      pairing,
      platform,
      store: unkept(identityOf(platform, pairing.device, pairing.relay)),
      log: () => {},
      version: installedVersion(),
      on: (out) => {
        // A served connection may take as long as its log, and so may the next one that carries the reading on. A
        // relay that serves and sends nothing more leaves the patience running: it does not answer.
        if (out.do === "incarnation" && connection.reading.cursor > read) {
          read = connection.reading.cursor;
          clearTimeout(timer); // served: the log follows
          timer = undefined;
        } else if (out.do === "rest") {
          const held = activeDevices(platform, connection.reading.devices);
          end(held.has(idKey(deviceId(platform, pairing.device))) ? "in" : "out");
        } else if (out.do === "fault" || out.do === "put-back") end("fault");
        else if (out.do === "update-needed") end("to-go-on");
      },
      refused: (reason) => {
        if (reason === 7) end("required");
        else end(reason === 1 || reason === 2 ? "out" : "fault");
      },
    });
    signal.addEventListener("abort", aborted);
    connection.start();
  });
}

/** What a pasted text holds for a bot, or why a bot refuses it. */
export function readBotText(platform: NodePlatform, pasted: string) {
  const read = decodeEntryText(platform, pasted);
  if (!read.ok) return { refused: read.error };
  const { person } = read.value;
  if (!person) return { refused: "first-device" as const };
  const address = readAddress(read.value.address);
  if (!address) return { refused: "not-a-text" as const };
  return { text: { ...read.value, person }, address };
}

/** Reads the pasted `text`; `name` is the bot's, cut to a device's. Throws on a key, pairing or store file that does not read. */
export function enterByText(options: {
  directory: string;
  text: string;
  name: string;
  /** `view` may have changed. */
  changed(): void;
  /** Told of a store that could not be reset once the bot is added. */
  warn?(line: string): void;
  /** Tests shorten the link's delays. */
  constants?: Partial<typeof LINK_TIMES>;
}): BotEntry | { refused: EntryTextRefusal | "first-device" } {
  const { directory, changed, constants } = options;
  const { first, max, patience } = { ...LINK_TIMES, ...constants };
  let held: Record<string, StoredKey> = {};
  // The new keys' platform: its key file is memory until `Yes`.
  const platform = createPlatform(nodePrimitives, undefined, {
    read: () => ({}),
    write: (keys) => {
      held = keys;
    },
  });
  // The new keys are wiped, and their text form dropped, once the entry ends.
  const forget = () => {
    platform.erase();
    held = {};
  };
  const read = readBotText(platform, options.text);
  if (!read.text) return { refused: read.refused };
  const { text, address } = read;
  const { person, relay } = text;
  const name = fitPairingName(platform, options.name) || "bot";
  // Before anything is made: a key, a pairing or a store that cannot be read stops setup, and is never taken for none.
  let found: Pairing | undefined;
  try {
    found = loadPairing(directory);
  } catch (error) {
    if (!(error instanceof NoPairing)) throw error;
  }
  const opens = storeOpens(directory, found && identityOf(platform, found.device, found.relay));
  const stopper = new AbortController();
  let knocking: Knocking | undefined;
  let unanswered = false;
  let update: Update | undefined;

  const stop = () => {
    stopper.abort();
    knocking?.stop();
    forget();
  };

  /** Writes the new keys, a store of their own and `pairing`, over what the folder held: only after `Yes`. */
  const keep = (pairing: Pairing): void => {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    removePairing(directory);
    keyFileAt(join(directory, KEYS)).write(held);
    // Reset first: a stop in between leaves no pairing, never a new one beside a store that dials no more (case 21).
    resetPairedStore(directory, identityOf(platform, pairing.device, relay), options.warn);
    writePairingFile(directory, pairing);
  };

  /**
   * Whether the relay serves `keys`: asked, the wait doubling, until an answer decides it, so that silence decides
   * nothing. A `fault` decides only after `Yes`: the log then does not hold the bot.
   */
  const served = async (pairing: Pairing, keys: NodePlatform, yes: boolean): Promise<boolean> => {
    for (let pause = first; !stopper.signal.aborted; pause = Math.min(pause * 2, max)) {
      const answer = await standing(address, pairing, keys, patience, stopper.signal);
      if (stopper.signal.aborted) break;
      // No wait ends this: nothing more is asked, and setup says to update.
      if (answer === "required" || answer === "to-go-on") {
        // Before `stop`, which wipes them. Setup run again finds them still in.
        if (yes) keep(pairing);
        update = answer;
        stop();
        changed();
        break;
      }
      unanswered = answer === "unanswered" || (answer === "fault" && !yes);
      if (!unanswered) return answer === "in";
      changed();
      await wait(pause, undefined, { signal: stopper.signal }).catch(() => {});
    }
    return false;
  };

  /** Whether the keys the folder holds, made for this relay and person, are still served. */
  const stillIn = async (): Promise<boolean> => {
    if (!found || !opens) return false;
    if (!bytesEqual(found.person, person) || !bytesEqual(found.relay, relay)) return false;
    const own = botPlatform(directory);
    try {
      return await served(found, own, false);
    } finally {
      own.erase();
    }
  };

  /** Knocks with new keys until, after `Yes`, a log read with them holds them: then they are written. */
  const knock = (finish: (how: "added") => void, fail: (error: unknown) => void): void => {
    let device: Pairing["device"] | undefined;
    const record = newEntry(platform, text, true, (id) => {
      device = makeBotKeys(platform);
      const proof = makePairingProof(platform, SIGN, id, device);
      if (!proof.ok) throw new Error("the platform did not sign");
      return { device, proof: proof.value, name };
    });
    const pairing = { person, relay, device: device as Pairing["device"] };
    const enter = async () => {
      const inLog = await served(pairing, platform, true);
      if (stopper.signal.aborted) return;
      if (!inLog) return mine.notIn();
      mine.stop();
      keep(pairing);
      finish("added");
    };
    const mine = driveKnock(
      platform,
      record,
      {
        dial(events) {
          const socket = dialRelay({
            ...address,
            opened: (_, relayBinding) => events.opened(relayBinding),
            received: (bytes) => events.received(new Uint8Array(bytes)),
            closed: () => events.closed(),
            failed: () => {},
          });
          return { send: (bytes) => void socket.write(bytes), close: () => void socket.destroy() };
        },
        monotonic: () => performance.now(),
        timer: (ms, fire) => {
          const timer = setTimeout(fire, ms);
          return () => clearTimeout(timer);
        },
        store: () => {}, // in memory alone: a stopped setup starts from the paste
        enter: () => void enter().catch(fail),
        changed,
      },
      constants,
    );
    knocking = mine;
    mine.start();
  };

  const done = new Promise<"still-in" | "added">((finish, fail) => {
    stillIn()
      .then((in_) => {
        if (in_) finish("still-in");
        else if (!stopper.signal.aborted) knock(finish, fail);
      })
      .catch(fail);
  }).finally(forget);

  return {
    name,
    address: text.address,
    done,
    view: () => {
      const view = knocking?.view();
      return {
        code: view?.code,
        asking: view?.asking ?? false,
        reading: view?.reading ?? false,
        closed: view?.closed ?? false,
        unanswered: unanswered || (view?.unanswered ?? false),
        ...(view?.unlisted && { unlisted: true as const }),
        ...(update && { update }),
      };
    },
    yes: () => knocking?.yes(),
    stop,
  };
}
