/**
 * The relay's two values as a form takes them (device pairing design 3.5 step 1): an address, which
 * `src/relay-address.ts` reads for the bot too, and a public key in hex.
 */
import type { Primitives } from "../../src/platform-js/primitives.ts";
import { isPublicKey } from "../../src/protocol/bytes.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { readAddress } from "../../src/relay-address.ts";
import type { PairingState } from "./pairing-store.ts";
import { bytesOfHex } from "./store-disk.ts";

/** The `size` bytes a field's hex spells, in either letter case, blanks around it aside. */
export const readHex = (text: string, size: number): Bytes | undefined =>
  bytesOfHex(text.trim().toLowerCase(), size);

/** The relay of the form's two fields, or the name of the one that does not read. */
export function readRelay(
  crypto: Pick<Primitives, "p256OnCurve">,
  address: string,
  relayKey: string,
): PairingState["relay"] | "address" | "relayKey" {
  const at = readAddress(address);
  if (!at) return "address";
  const key = readHex(relayKey, 65);
  if (!isPublicKey(key) || !crypto.p256OnCurve(key)) return "relayKey";
  return { ...at, key };
}

/**
 * The three values a device that joins is given, or the name of the first one that does not read: the
 * one rule of the join and recovery forms and of a scanned code (`../join-code.ts`).
 */
export function readJoinValues(
  crypto: Pick<Primitives, "p256OnCurve">,
  { address, relayKey, person }: { address: string; relayKey: string; person: string },
): { relay: PairingState["relay"]; person: Bytes } | "address" | "relayKey" | "person" {
  const relay = readRelay(crypto, address, relayKey);
  if (typeof relay === "string") return relay;
  const id = readHex(person, 32);
  return id ? { relay, person: id } : "person";
}
