/**
 * What the devices' tests share: a person's device log made by the real package (each device a
 * platform of its own), the pairing strings of devices that ask to join it, and the `devices` effect
 * a connection tells. Made at run time.
 */
import assert from "node:assert/strict";
import type { RelayEvent } from "../../../desktop/link/connection.ts";
import type { PairingState } from "../../../desktop/link/pairing-store.ts";
import { createNodePlatform } from "../../../src/platform-node/platform.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import { buildAdd, buildRemove, type SignedEntry } from "../../../src/protocol/device-builders.ts";
import {
  type DeviceKeys,
  decodeDeviceEntry,
  type LoggedEntry,
} from "../../../src/protocol/device-log.ts";
import { deviceId } from "../../../src/protocol/ids.ts";
import { buildGenesis, pairingString, SIGN } from "../../../src/protocol/index.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";
import { makeProof } from "../../protocol/proof.ts";
import { launched, stored } from "./pairing-rig.ts";

function maker(kind: "app" | "bot") {
  const platform = createNodePlatform();
  const signing = platform.makeKeyPair(SIGN, "sign");
  const receiving = platform.makeKeyPair("receive", "receive");
  assert.ok(signing.ok && receiving.ok);
  const keys: DeviceKeys = { kind, signing: signing.value, receiving: receiving.value };
  const id = deviceId(platform, keys.signing, keys.receiving);
  return { platform, keys, id, hex: toHex(id) };
}
export type Maker = ReturnType<typeof maker>;

/** The first device (this Mac), then the ones it adds. */
export const ME = maker("app");
export const A = maker("app");
export const B = maker("app");
export const X = maker("app");
export const S = maker("app");
export const BOT = maker("bot");

const recovery = maker("app").keys;
const built = (made: { ok: boolean; value?: SignedEntry }): SignedEntry => {
  assert.ok(made.ok && made.value);
  return made.value;
};
export const GENESIS = built(buildGenesis(ME.platform, SIGN, ME.keys, recovery));
export const PERSON_ID: Bytes = GENESIS.id;

const logged = (e: SignedEntry): LoggedEntry => {
  const read = decodeDeviceEntry(e.signed);
  assert.ok(read.ok);
  return { entry: read.value, id: e.id };
};
const proofOf = (d: Maker) => makeProof(d.platform, SIGN, PERSON_ID, d.keys);
const add = (log: SignedEntry[], d: Maker) =>
  built(buildAdd(ME.platform, SIGN, log.map(logged), ME.id, d.keys, proofOf(d)));
const remove = (log: SignedEntry[], d: Maker) =>
  built(buildRemove(ME.platform, SIGN, log.map(logged), ME.id, d.id));

export const ADD_A1 = add([GENESIS], A);
export const ADD_B2 = add([GENESIS, ADD_A1], B);
export const ADD_X1 = add([GENESIS], X);
export const ADD_A2 = add([GENESIS, ADD_X1], A);
export const ADD_S3 = add([GENESIS, ADD_A1, ADD_B2], S);
export const REM_A3 = remove([GENESIS, ADD_A1, ADD_B2], A);
export const REM_B4 = remove([GENESIS, ADD_A1, ADD_B2, REM_A3], B);

/** The string `d` shows to be added, with `name`. */
export function stringOf(d: Maker, name = "Studio Mac"): string {
  const made = pairingString(d.platform, d.keys, proofOf(d), name);
  assert.ok(made.ok);
  return made.value;
}
/** A string whose name starts with a space, which the encoder refuses to write. */
export const BAD_NAME_STRING = `${stringOf(A, "x").slice(0, -2)}2078`;

export interface Row {
  of: Maker;
  by?: Maker | undefined;
  position: number;
  active?: boolean;
  held?: number;
  short?: string;
  kind?: "app" | "bot";
}

/** The first 8 bytes of an id in four groups of four hex digits, as the package writes them. */
export const shortOf = (d: Maker) => (d.hex.slice(0, 16).match(/.{4}/g) as string[]).join("-");

export function effect(length: number, last: SignedEntry, rows: Row[], self = ME): RelayEvent {
  return {
    do: "devices",
    person: PERSON_ID,
    length,
    last: last.id,
    // Only the last id is known here: the entries before it stand in as zeros.
    entries: [...Array.from({ length: length - 1 }, () => new Uint8Array(32)), last.id],
    self: self.id,
    devices: rows.map((r) => ({
      id: r.of.id,
      kind: r.kind ?? r.of.keys.kind,
      active: r.active ?? true,
      addedBy: r.by?.id ?? null,
      position: r.position,
      onlyHolder: Array.from({ length: r.held ?? 0 }, () => ({
        channel: new Uint8Array(32),
        epoch: new Uint8Array(32),
      })),
      short: r.short ?? shortOf(r.of),
    })),
  };
}

export const me: Row = { of: ME, position: 0 };
export const rowA: Row = { of: A, by: ME, position: 1 };
export const rowB: Row = { of: B, by: ME, position: 2 };
/** The log `[genesis]`, `[genesis, addA1]` and `[genesis, addA1, addB2]`. */
export const logOne = () => effect(1, GENESIS, [me]);
export const logTwo = (a: Partial<Row> = {}) => effect(2, ADD_A1, [me, { ...rowA, ...a }]);
export const logThree = (
  o: {
    a?: Partial<Row>;
    b?: Partial<Row>;
    extra?: Row[];
    length?: number;
    last?: SignedEntry;
  } = {},
) =>
  effect(o.length ?? 3, o.last ?? ADD_B2, [
    me,
    { ...rowA, ...o.a },
    { ...rowB, ...o.b },
    ...(o.extra ?? []),
  ]);

export const paired = (more: Partial<PairingState> = {}): PairingState =>
  stored("paired", { person: PERSON_ID, labels: { [A.hex]: "Studio Mac" }, ...more });

/** A paired Mac, launched, whose connection has read what `log` says. */
export async function reading(state: PairingState = paired(), log?: RelayEvent, data?: string) {
  const r = await launched({ keys: true, state, ...(data !== undefined && { data }) });
  const read = async (...events: RelayEvent[]) => {
    r.link().emit(...events);
    await r.handled();
  };
  if (log) await read(log);
  return {
    ...r,
    read,
    /** The newest `link:devices`. */
    list: () => {
      const list = r.last("link:devices");
      assert.ok(list, "no devices state was told");
      return list;
    },
    stored: () => {
      const now = r.load();
      assert.ok(now, "no pairing is stored");
      return now;
    },
  };
}
export type DevicesRig = Awaited<ReturnType<typeof reading>>;
