/**
 * What the app's link reads of its person's device log: the device list the screens are told at a rest (device pairing design 3.9 and 4.2),
 * the recovery keys the log named and the outcome of a recovery, and the shape of a pairing. `Devices` keeps what was last told of the list;
 * the public calls stay in `AppLink`.
 */
import type { AppEffect, DeviceView } from "./app-link-types.ts";
import { sized } from "./bytes.ts";
import {
  currentRecoveryId,
  type DeviceKeys,
  foldLog,
  idKey,
  type LoggedEntry,
  shapedKeys,
} from "./device-log.ts";
import { deviceId, recoveryKeyId } from "./ids.ts";
import { type KeeperReading, soleHolders } from "./keeper.ts";
import type { RecoveryOutcome } from "./link-types.ts";
import { shortForm } from "./pairing-string.ts";
import type { Bytes, Platform } from "./platform.ts";

/** What the device list asks of the link that holds it. */
export interface DevicesLink {
  platform: Platform;
  person: Bytes;
  self: Bytes;
  reading: Omit<KeeperReading, "key">;
}

export class Devices {
  #platform: Platform;
  #person: Bytes;
  #self: Bytes;
  #reading: DevicesLink["reading"];
  #rested = false; // a rest was delivered in this call
  #listed = ""; // the device log last told to the app, by length and last id

  constructor(o: DevicesLink) {
    this.#platform = o.platform;
    this.#person = o.person;
    this.#self = o.self;
    this.#reading = o.reading;
  }

  /** A rest once loaded: `listing` has work. */
  rest(): void {
    this.#rested = true;
  }

  // At a rest, the devices the log names when it is not the one last told (design 4.2).
  listing(): AppEffect[] {
    const rested = this.#rested;
    this.#rested = false;
    const log = this.#reading.devices;
    const last = log.at(-1);
    if (!rested || !last) return [];
    // The seals and epochs read move who holds what, with no entry of the device log.
    const r = this.#reading;
    const held = r.channels().reduce((n, c) => n + (r.channel(c)?.epochs.length ?? 0), 0);
    const at = `${log.length} ${idKey(last.id)} ${r.seals.length} ${held}`;
    if (at === this.#listed) return [];
    this.#listed = at;
    const devices = deviceViews(this.#platform, log, soleHolders(this.#platform, r));
    return [
      {
        do: "devices",
        person: this.#person,
        length: log.length,
        last: last.id,
        entries: log.map((e) => e.id),
        devices,
        self: this.#self,
      },
    ];
  }
}

// A pairing's shape, without `instanceof` (design 2.3: realms differ): the host's value is its own to get wrong.
export const shapedPairing = (
  p: { device?: Partial<DeviceKeys>; proof?: unknown } | undefined,
): boolean => {
  const d = p?.device;
  const proof = p?.proof;
  return !!d && (d.kind === "app" || d.kind === "bot") && shapedKeys(d) && sized(proof, 64);
};

// A log read by a recovery connection, as the devices it names; the rest of an outcome crosses as it is.
export function recovered(platform: Platform, person: Bytes, outcome: RecoveryOutcome): AppEffect {
  if (!("log" in outcome)) return { do: "recovery", outcome };
  const { log } = outcome;
  return {
    do: "recovery-log",
    person,
    length: log.length,
    last: (log.at(-1) as LoggedEntry).id,
    devices: deviceViews(platform, log, new Map()),
    // A recovery hands over only a log whose current key is the one typed.
    recovery: currentRecoveryId(platform, log) as Bytes,
    recoveries: recoveryIds(platform, log),
  };
}

/** The ids of the recovery keys a log named, in the order it named them; the last is the current one. */
export const recoveryIds = (platform: Platform, log: readonly LoggedEntry[]): Bytes[] =>
  [...foldLog(platform, log).recoveries.values()].map((k) =>
    recoveryKeyId(platform, k.signing, k.receiving),
  );

/** The devices a log names, each with whether it is active, who added it and what removing the others would lose it (`sole`). */
function deviceViews(
  platform: Platform,
  log: readonly LoggedEntry[],
  sole: Map<string, { channel: Bytes; epoch: Bytes }[]>,
): DeviceView[] {
  const { active } = foldLog(platform, log);
  return log.flatMap(({ entry: e }): DeviceView[] => {
    // An entry of the recovery key names its new device too, with no device as the adder.
    const named =
      "newDevice" in e
        ? e.newDevice?.device
        : e.kind === "add" || e.kind === "genesis"
          ? e.device
          : undefined;
    if (!named) return [];
    const id = deviceId(platform, named.signing, named.receiving);
    const addedBy = e.kind === "add" ? e.signer : null;
    const on = active.has(idKey(id));
    const onlyHolder = on ? (sole.get(idKey(id)) ?? []) : [];
    return [
      {
        id,
        kind: named.kind,
        active: on,
        addedBy,
        position: e.seq,
        onlyHolder,
        short: shortForm(platform, named),
      },
    ];
  });
}
