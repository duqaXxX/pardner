/**
 * What the tests of the device's reading share: a person, a bot, the entries and messages of a
 * channel, all real bytes, and a relay reduced to the frames of a read (design 6.7). The relay's own
 * process is driven by `reading-relay.test.ts`.
 */
import assert from "node:assert/strict";
import { bytesEqual } from "../../src/protocol/bytes.ts";
import { generated } from "../../src/protocol/device-builders.ts";
import {
  checkDeviceEntry,
  decodeDeviceEntry,
  encodeDeviceEntry,
  generationOf,
  idKey,
  type LoggedEntry,
} from "../../src/protocol/device-log.ts";
import { type LoggedEpoch, sealEpochKey } from "../../src/protocol/epochs.ts";
import type { Frame } from "../../src/protocol/frames.ts";
import { readingSealInfo, sealSecret } from "../../src/protocol/generations.ts";
import { signedId } from "../../src/protocol/ids.ts";
import { head } from "../../src/protocol/items.ts";
import {
  checkMemberEntry,
  encodeMemberEntry,
  type LoggedMember,
  spaceNonce,
} from "../../src/protocol/member-log.ts";
import { decodeMessage, encodeHeader } from "../../src/protocol/messages.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { runningHash } from "../../src/protocol/proofs.ts";
import type { Out, Reading, Who } from "../../src/protocol/reading.ts";
import { type RelayKeys, relayKeys } from "../../src/relay/directory.ts";
import type { Sequence } from "../../src/relay/sequence.ts";
import { platform } from "../relay/support.ts";
import {
  epochEntry,
  fill,
  type Keyed,
  keyed,
  memberEntry,
  message,
  type Person,
  person,
  secretsOfLog,
  signedBy,
} from "../relay/world.ts";

export type Signed = { signed: Bytes; sig: Bytes };
export type Item = Signed & { kind: 1 | 2 | 3 | 4 | 6 };

/** The name the platform holds a keyed device's receiving key under. */
export const receivingOf = (k: Keyed): string => k.sign.replace(/\.s$/, ".r");

/** The relay's sequence as a list, and the frames it answers a read with. */
export class Wire {
  items: Item[] = [];
  incarnation: Bytes = fill(7, 16);
  /** The relay's keys: its `id` is what a device is given. */
  readonly key: RelayKeys;
  constructor(key = relayKeys(platform.random(32))) {
    this.key = key;
  }
  /** The `hello` a relay opens a connection with: its proof over `relayBinding`. */
  hello(relayNonce: Bytes, relayBinding: Bytes): Frame {
    return { type: "hello", relayNonce, ...this.key.proof(relayNonce, relayBinding) };
  }
  put(kind: Item["kind"], e: Signed): number {
    this.items.push({ kind, ...e });
    return this.items.length - 1;
  }
  /** The head over the first `n` items, marked by the relay; `chain` marks a running hash that is not theirs. */
  head(
    n = this.items.length,
    chain = runningHash(
      platform,
      this.items.slice(0, n).map((i) => signedId(platform, i.signed)),
    ),
  ): Extract<Frame, { type: "head" }> {
    const mark = this.key.mark({ relay: this.key.id, n, chain });
    return { type: "head", n, chain, mark };
  }
  served = (): Frame => ({ type: "served", incarnation: this.incarnation });
  /** A read from `from`: the position, each item, the head. */
  read(from = 0): Frame[] {
    return [
      { type: "position", from, incarnation: this.incarnation },
      ...this.items
        .slice(from)
        .map((i, at): Frame => ({ type: "item", position: from + at, ...i })),
      this.head(),
    ];
  }
  /** The item at `position` as the relay gives a message in a light read: its id and its header as signed. */
  stub(position: number): Frame {
    const i = this.items[position] as Item;
    const m = decodeMessage(i.signed);
    assert.ok(i.kind === 4 && m.ok, "a message");
    return {
      type: "stub",
      position,
      id: signedId(platform, i.signed),
      header: encodeHeader(m.value.header),
    };
  }
  /** A light read from `from`: as `read`, each message as its stub. */
  readLight(from = 0): Frame[] {
    return this.read(from).map((f) =>
      f.type === "item" && f.kind === 4 ? this.stub(f.position) : f,
    );
  }
  /** A `got` of the item at `position`, whole. */
  got(request: number, position: number): Frame {
    return { type: "got", request, position, ...(this.items[position] as Item) };
  }
  /** A push: the items from `from` up to `to`, and the head over them. */
  push(from: number, to = this.items.length): Frame[] {
    return [
      ...this.items
        .slice(from, to)
        .map((i, at): Frame => ({ type: "item", position: from + at, ...i })),
      this.head(to),
    ];
  }
}

export const play = (r: Reading, frames: Frame[]): Out[] => frames.flatMap((f) => r.take(f));
export const kinds = (outs: Out[]) => outs.map((o) => o.do);

/** alice (an app) and a bot, the entries that pair them, a channel (her space with `space`) and the first epoch, on a wire. */
export function scene(options: { space?: boolean } = {}) {
  const alice = person();
  const bot = keyed("bot");
  const wire = new Wire();
  const log: LoggedEntry[] = [];
  const members: LoggedMember[] = [];
  const epochs: LoggedEpoch[] = [];
  const genesis = alice.genesis;
  wire.put(1, genesis);
  const checked = checkDeviceEntry(platform, [], genesis.signed, genesis.sig);
  assert.ok(checked.ok);
  log.push(checked.value);
  /** Puts a device entry of alice's on the wire and in the tracked log. */
  const entry = (e: Signed) => {
    const v = checkDeviceEntry(platform, log, e.signed, e.sig);
    assert.ok(v.ok, "the entry holds");
    log.push(v.value);
    return wire.put(1, e);
  };
  entry(alice.add(log, bot));
  const create = memberEntry(alice, [], {
    kind: "create",
    nonce: options.space ? spaceNonce(platform, alice.id) : fill(3, 16),
  });
  const channel = signedId(platform, create.signed);
  const m = checkMemberEntry(platform, [], create.signed, create.sig, log);
  assert.ok(m.ok);
  members.push(m.value);
  wire.put(2, create);
  /** A new epoch at the heads of the tracked logs, sealed to alice's devices; it is put on the wire. */
  const epoch = (over = {}) => {
    const seq = {
      channels: new Map([[idKey(channel), { members, epochs }]]),
      devices: new Map([[idKey(alice.id), log]]),
    } as unknown as Sequence;
    const e = epochEntry(seq, channel, { person: alice, device: alice.first }, [alice], over);
    const logged = { entry: e.entry, id: signedId(platform, e.signed) };
    epochs.push(logged);
    wire.put(3, e);
    return { id: logged.id, key: e.key, entry: e.entry };
  };
  const who: Who = {
    platform,
    relay: wire.key.id,
    person: alice.id,
    self: bot.id,
    receiving: receivingOf(bot),
  };
  return { alice, bot, wire, log, members, epochs, channel, entry, epoch, who };
}
export type Scene = ReturnType<typeof scene>;

/** A prompt from alice's app to the bot, sealed in `epoch`. */
export function prompt(
  s: Scene,
  epoch: { id: Bytes; key: Bytes },
  name = fill(6, 16),
  counter = 1,
  incarnation = s.wire.incarnation,
) {
  const header = { ...head("prompt"), to: s.bot.id, name, counter, incarnation };
  return message(s.alice.first, s.channel, epoch, header, [], '{"text":"p"}');
}

/** alice's recovery key as `Reading.hold` and `AppLink.holdRecovery` take it. */
export const recoveryOf = (s: Scene) => ({
  id: s.alice.recovery.recoveryId,
  receiving: receivingOf(s.alice.recovery),
});

/**
 * The next epoch of the scene's channel under a new generation of alice's reading key whose seals to her devices hold
 * another secret, and the one to her recovery key its own: a device opens that epoch once it holds that key, and not
 * before (recovery design 2.6).
 */
export function lateEpoch(s: Scene) {
  const read = decodeDeviceEntry(s.alice.entry(s.log, { kind: "renew" }).signed);
  assert.ok(read.ok && read.value.kind === "renew");
  const made = read.value;
  made.reading.seals = made.reading.seals.map((seal) => {
    if (bytesEqual(seal.to, s.alice.recovery.recoveryId)) return seal;
    const device = bytesEqual(seal.to, s.bot.id) ? s.bot : s.alice.first;
    const info = readingSealInfo(made, seal.to);
    const wrong = sealSecret(platform, device.device, info, platform.random(32));
    assert.ok(wrong.ok);
    return { to: seal.to, ...wrong.value };
  });
  s.entry(signedBy(s.alice.first, encodeDeviceEntry(made)));
  return { epoch: s.epoch() };
}

/**
 * A clean generation after a late one, whose block leaves the late secret out: a device opens the epochs that follow,
 * and the late one still only with the recovery key.
 */
export function renewPast(s: Scene) {
  const late = generationOf(s.log);
  assert.ok(late);
  const earlier = secretsOfLog(s.log);
  assert.ok(earlier.delete(idKey(late.id)));
  const at = {
    person: s.alice.id,
    seq: s.log.length,
    prev: s.log.at(-1)?.id as Bytes,
    signer: s.alice.first.id,
  };
  const made = generated(platform, s.log, at, { kind: "renew" }, earlier);
  s.entry(signedBy(s.alice.first, encodeDeviceEntry(made)));
}

/**
 * A generation whose secret this app does not get, what `under` writes in its epoch, and a clean generation after it: an
 * honest relay places a message before the entry that closes its epoch (keys design 5). Returns the epoch that follows.
 */
export function lateGap(s: Scene, under: (late: ReturnType<Scene["epoch"]>) => void) {
  under(lateEpoch(s).epoch);
  renewPast(s);
  return s.epoch();
}

/** A seal of an epoch of the scene's channel to alice's current generation that holds `key`, which is not the epoch's. */
export function wrongSeal(s: Scene, key: Uint8Array) {
  const current = generationOf(s.log);
  assert.ok(current);
  const to = { person: s.alice.id, generation: current.id };
  const sealed = sealEpochKey(platform, s.channel, undefined, to, current.key, key);
  assert.ok(sealed.ok);
  return sealed.value;
}

export type { Person };
export { bytesEqual };

/** A channel of alice's put on `s`'s wire: the space's own nonce or another, by the first device or the bot. */
export function addChannel(s: Scene, nonce: Uint8Array, by: "first" | "bot" = "first") {
  const create =
    by === "first"
      ? memberEntry(s.alice, [], { kind: "create", nonce })
      : signedBy(
          s.bot,
          encodeMemberEntry({
            seq: 0,
            kind: "create",
            nonce,
            signerPerson: s.alice.id,
            signerDevice: s.bot.id,
          }),
        );
  const id = signedId(platform, create.signed);
  const m = checkMemberEntry(platform, [], create.signed, create.sig, s.log);
  assert.ok(m.ok);
  const members: LoggedMember[] = [m.value];
  const epochs: LoggedEpoch[] = [];
  s.wire.put(2, create);
  const epoch = () => {
    const seq = {
      channels: new Map([[idKey(id), { members, epochs }]]),
      devices: new Map([[idKey(s.alice.id), s.log]]),
    } as unknown as Sequence;
    const e = epochEntry(seq, id, { person: s.alice, device: s.alice.first }, [s.alice]);
    const logged = { entry: e.entry, id: signedId(platform, e.signed) };
    epochs.push(logged);
    s.wire.put(3, e);
    return { id: logged.id, key: e.key };
  };
  return { id, epoch, epochs };
}
