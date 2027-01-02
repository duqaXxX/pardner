/**
 * The secrets of a person's reading key (keys design 4): a generation's seals and its block of earlier secrets, how a
 * holder of one receiving key learns them from the log, and when an app owes a `renew`.
 */
import { ascii, bytesEqual, decode, noBytes, Writer, zeroNonce } from "./bytes.ts";
import {
  generationAt,
  generationOf,
  idKey,
  type LoggedEntry,
  type PublicKeys,
  type ReadingSeal,
} from "./device-log.ts";
import { deviceId } from "./ids.ts";
import { labelBytes } from "./labels.ts";
import type { Bytes, Platform } from "./platform.ts";
import type { Result } from "./result.ts";

/** The secrets held of a person's generations, by `idKey` of the entry that made each. */
export type Secrets = Map<string, Bytes>;

/** Who opens seals: its id in the log, and the name the platform holds its receiving key under. */
export interface Opener {
  readonly id: Bytes;
  readonly receiving: string;
}

/** HPKE's `info` of a seal of a reading secret: the entry it is in (a genesis has no person and no prev) and its recipient. */
export function readingSealInfo(
  at: { person?: Bytes | undefined; prev?: Bytes | undefined; seq: number },
  recipient: Bytes,
): Bytes {
  const w = new Writer().label("reading-seal");
  w.opt(at.person, (x, v) => x.b32(v)).opt(at.prev, (x, v) => x.b32(v));
  return w.u64(at.seq).b32(recipient).bytes();
}

/** `secret` sealed to `recipient`'s receiving key; fails on a key that takes no seal. */
export function sealSecret(
  platform: Platform,
  recipient: Pick<PublicKeys, "receiving">,
  info: Bytes,
  secret: Bytes,
): Result<ReadingSeal> {
  return platform.hpkeSeal(recipient.receiving, info, noBytes(), secret);
}

// Each block is encrypted under a key that serves it alone, so its nonce is `zeroNonce` (keys design 4).
const blockKey = (platform: Platform, secret: Bytes) =>
  platform.hkdf(secret, labelBytes("reading-block"), 32);

/** The block of a generation: the earlier secrets `held`, under the key of the new one. */
export function writeBlock(platform: Platform, secret: Bytes, held: Secrets): Bytes {
  const w = new Writer().list([...held], (x, [generation, earlier]) =>
    x.b32(ascii(generation)).b32(earlier),
  );
  return platform.aesGcmSeal(blockKey(platform, secret), zeroNonce(), noBytes(), w.bytes());
}

/** The secrets a block holds under `secret`, as it claims them; none for one that does not open or read. */
export function readBlock(platform: Platform, secret: Bytes, block: Bytes): Secrets {
  const opened = platform.aesGcmOpen(blockKey(platform, secret), zeroNonce(), noBytes(), block);
  if (!opened.ok) return new Map();
  const read = decode(opened.value, (r) =>
    r.list((x): [string, Bytes] => [idKey(x.b32()), x.b32()]),
  );
  return new Map(read.ok ? read.value : []);
}

/** The generations of a log, oldest first, by `idKey` of their entries. */
function generationsOf(log: readonly LoggedEntry[]) {
  return new Map(
    log.flatMap(({ entry, id }) =>
      entry.kind === "add" ? [] : [[idKey(id), { ...entry.reading, at: entry }] as const],
    ),
  );
}

/**
 * The secrets `openers` learn from a log, put into `held`: the seals made to them, an `add`'s included, and the block of
 * every generation they know, over again until nothing new opens. A secret is one only when it gives the public key of the
 * generation it is claimed for.
 */
export function secretsOf(
  platform: Platform,
  log: readonly LoggedEntry[],
  openers: readonly Opener[],
  held: Secrets = new Map(),
): Secrets {
  const generations = generationsOf(log);
  const take = (generation: string, secret: Bytes) => {
    const made = generations.get(generation);
    if (made && !held.has(generation) && bytesEqual(platform.secretPublicKey(secret), made.key))
      held.set(generation, secret);
  };
  // An opener the key store does not answer for leaves the others to try: a recovery key a person typed needs no store.
  // The failure is thrown at the end, with what was learned already in `held`.
  let failed: { error: unknown } | undefined;
  const open = (generation: string, opener: Opener, seal: ReadingSeal, info: Bytes) => {
    if (held.has(generation)) return;
    try {
      const opened = platform.hpkeOpen(opener.receiving, seal.enc, info, noBytes(), seal.sealed);
      if (opened.ok && opened.value.length === 32) take(generation, opened.value);
    } catch (error) {
      failed = { error };
    }
  };
  const newestFirst = [...generations].reverse();
  const blocks = () => {
    for (let size = -1; size !== held.size; ) {
      size = held.size;
      for (const [generation, made] of newestFirst) {
        const secret = held.get(generation);
        if (!secret || newestFirst.every(([other]) => held.has(other))) continue;
        for (const [earlier, claimed] of readBlock(platform, secret, made.earlier))
          if (!held.has(earlier)) take(earlier, claimed);
      }
    }
  };
  // The newest first: its block usually gives every earlier secret, with one public-key operation.
  for (const [generation, made] of newestFirst) {
    blocks();
    for (const opener of openers) {
      const seal = made.seals.find((s) => bytesEqual(s.to, opener.id));
      if (seal) open(generation, opener, seal, readingSealInfo(made.at, opener.id));
    }
  }
  let current: string | undefined;
  for (const { entry, id } of log) {
    if (entry.kind !== "add") current = idKey(id);
    else {
      const added = deviceId(platform, entry.device);
      const opener = openers.find((o) => bytesEqual(o.id, added));
      if (opener && current !== undefined)
        open(current, opener, entry.seal, readingSealInfo(entry, added));
    }
  }
  blocks();
  if (failed) throw failed.error;
  return held;
}

/**
 * Whether the current generation lacks what an app holds (keys design 4): the app's seal did not open, or the last block does
 * not hold a secret it has. A `renew` it writes then puts them all under a new one.
 */
export function owesRenew(platform: Platform, log: readonly LoggedEntry[], held: Secrets): boolean {
  const current = generationOf(log);
  if (!current) return false;
  const made = generationAt(log, current.id);
  const secret = held.get(idKey(current.id));
  if (!secret || !made) return true;
  const block = readBlock(platform, secret, made.reading.earlier);
  return [...held].some(([generation, earlier]) => {
    const given = block.get(generation);
    return generation !== idKey(current.id) && !(given && bytesEqual(given, earlier));
  });
}

/** Whether a seal made to `receiving` opens with the key held under `name`: an app whose key is broken would renew without end. */
export function opensItsOwn(platform: Platform, keys: Pick<PublicKeys, "receiving">, name: string) {
  const info = labelBytes("reading-probe");
  const sealed = platform.hpkeSeal(keys.receiving, info, noBytes(), noBytes());
  if (!sealed.ok) return false;
  return platform.hpkeOpen(name, sealed.value.enc, info, noBytes(), sealed.value.sealed).ok;
}
