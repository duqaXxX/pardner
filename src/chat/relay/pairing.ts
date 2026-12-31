/**
 * The bot's pairing with a relay (security design 5.3, 5.8): its keys, and the files that say what
 * they were made for. The private keys stay in the platform's key file; nothing here holds their
 * bytes.
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { ConfigError } from "../../core/port.ts";
import { writeFileAtomic } from "../../platform-node/key-file.ts";
import { createNodePlatform, type NodePlatform } from "../../platform-node/platform.ts";
import { noBytes, RECEIVING_KEY, SIGNING_KEY } from "../../protocol/bytes.ts";
import type { DeviceKeys } from "../../protocol/device-log.ts";
import type { Bytes } from "../../protocol/platform.ts";
import { AGAIN, fromHex, toHex } from "./hex.ts";
import { type Identity, readIfThere, resetStore, storePath } from "./store.ts";

export const KEYS = "keys.json";
const PAIRING = "pairing.json";
/** The names the bot's three keys have in its platform: it signs with ML-DSA, its messages with P-256 (keys design 6). */
export const SIGN = "bot.s";
export const RECEIVE = "bot.r";
export const MESSAGE = "bot.m";

/** What a pairing was made for, and the bot's public keys. */
export interface Pairing {
  readonly person: Bytes;
  readonly relay: Bytes;
  readonly device: DeviceKeys;
}

/** The platform holding the bot's keys, in the instance's key file. */
export const botPlatform = (directory: string): NodePlatform =>
  createNodePlatform(undefined, { keyFile: join(directory, KEYS) });

/** The bot's three keys, made in `platform`. */
export function makeBotKeys(platform: NodePlatform): DeviceKeys {
  const signing = platform.makeKeyPair(SIGN, "sign");
  const receiving = platform.makeKeyPair(RECEIVE, "receive");
  const message = platform.makeKeyPair(MESSAGE, "p256-sign");
  if (!signing.ok || !receiving.ok || !message.ok) throw new Error("the platform made no key");
  return {
    kind: "bot",
    signing: signing.value,
    receiving: receiving.value,
    message: message.value,
  };
}

/** Writes the pairing file, which says what the keys of `directory` were made for: written last of the two. */
export function writePairingFile(directory: string, { person, relay, device }: Pairing): void {
  const text = JSON.stringify({
    person: toHex(person),
    relay: toHex(relay),
    signing: toHex(device.signing),
    receiving: toHex(device.receiving),
    message: toHex(device.message as Bytes),
  });
  writeFileAtomic(join(directory, PAIRING), text);
}

/** Removes the pairing file, then the keys, so that no file says what the keys that follow were made for. */
export function removePairing(directory: string): void {
  rmSync(join(directory, PAIRING), { force: true });
  rmSync(join(directory, KEYS), { force: true });
}

/**
 * Resets the store to `who`'s, before an entry writes the pairing file. A reset that fails does not fail the entry: `warn` is
 * told, and the next start finishes it (row N1), unless the store cannot be read.
 */
export function resetPairedStore(
  directory: string,
  who: Identity,
  warn?: (line: string) => void,
): void {
  try {
    resetStore(directory, who);
  } catch {
    warn?.(
      `The store at ${storePath(directory)} could not be reset. Remove it, then start the bot.`,
    );
  }
}

/** No pairing of the held keys: no pairing file, or one that does not fit them. A file that cannot be read is not this. */
export class NoPairing extends ConfigError {}

/**
 * The pairing of `directory`, checked against the key file: a start refuses, naming the file,
 * when there is none or when the keys are not the ones the pairing was made with.
 */
export function loadPairing(directory: string): Pairing {
  const path = join(directory, PAIRING);
  const bad = (why: string) => new NoPairing(`${path} ${why}: ${AGAIN}`);
  const content = readIfThere(path, AGAIN);
  let record: unknown;
  try {
    record = content === undefined ? undefined : JSON.parse(content);
  } catch {}
  if (record === undefined)
    throw bad("is missing or not JSON, so the bot is not paired or a pairing was cut short");
  const field = (name: string, length: number): Bytes => {
    const value = fromHex((record as Record<string, unknown> | null)?.[name]);
    if (value.length !== length) throw bad(`has no valid ${name}`);
    return value;
  };
  const person = field("person", 32);
  const relay = field("relay", 32);
  const signing = field("signing", SIGNING_KEY);
  const receiving = field("receiving", RECEIVING_KEY);
  const message = field("message", 65);
  let held: NodePlatform;
  try {
    held = botPlatform(directory);
  } catch (error) {
    throw new ConfigError(`${join(directory, KEYS)}: ${(error as Error).message}`);
  }
  try {
    const matches = (name: string, expected: Bytes) => {
      const key = held.publicKey(name);
      return key.ok && Buffer.compare(key.value, expected) === 0;
    };
    // Each key holds the use its name says: `hpkeOpen` answers `no-such-key` for a key that does
    // not receive. Nothing is signed.
    const asSigning = held.hpkeOpen(SIGN, noBytes(), noBytes(), noBytes(), noBytes());
    const asReceiving = held.hpkeOpen(RECEIVE, noBytes(), noBytes(), noBytes(), noBytes());
    const uses =
      !asSigning.ok &&
      asSigning.error === "no-such-key" &&
      !asReceiving.ok &&
      asReceiving.error !== "no-such-key";
    const all = matches(SIGN, signing) && matches(RECEIVE, receiving) && matches(MESSAGE, message);
    if (!uses || !all) {
      throw bad(`and ${KEYS} are not from one pairing`);
    }
  } finally {
    held.erase();
  }
  return { person, relay, device: { kind: "bot", signing, receiving, message } };
}
