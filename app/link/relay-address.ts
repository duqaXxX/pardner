/**
 * The relay's two values as a form takes them (device pairing design 3.5 step 1): an address, which
 * `src/relay-address.ts` reads for the bot too, and the id of the relay's key in hex (keys design 6).
 */
import type { Bytes } from "../../src/protocol/platform.ts";
import { readAddress } from "../../src/relay-address.ts";
import type { PairingState } from "./pairing-store.ts";
import { bytesOfHex } from "./store-disk.ts";

/** The `size` bytes a field's hex spells, in either letter case, blanks around it aside. */
export const readHex = (text: string, size: number): Bytes | undefined =>
  bytesOfHex(text.trim().toLowerCase(), size);

/** The relay of the form's two fields, or the name of the one that does not read. */
export function readRelay(
  address: string,
  relayKey: string,
): PairingState["relay"] | "address" | "relayKey" {
  const at = readAddress(address);
  if (!at) return "address";
  const key = readHex(relayKey, 32);
  return key ? { ...at, key } : "relayKey";
}

/** The three values of the recovery form, or the name of the first one that does not read. */
export function readJoinValues({
  address,
  relayKey,
  person,
}: {
  address: string;
  relayKey: string;
  person: string;
}): { relay: PairingState["relay"]; person: Bytes } | "address" | "relayKey" | "person" {
  const relay = readRelay(address, relayKey);
  if (typeof relay === "string") return relay;
  const id = readHex(person, 32);
  return id ? { relay, person: id } : "person";
}
