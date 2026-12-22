/**
 * The relay's two values as a form takes them (device pairing design 3.5 step 1): an address that is
 * `host:port` or `[IPv6]:port`, with no scheme and no path, and a public key in hex.
 */
import { ECDH } from "node:crypto";
import { isIPv6 } from "node:net";
import type { PairingState } from "./pairing-store.ts";
import { bytesOfHex } from "./store-disk.ts";

/** Labels of letters, digits and hyphens, none empty and none edged by a hyphen: an IPv4 address is one. */
const LABEL = /^(?!-)[A-Za-z0-9-]+(?<!-)$/;

/** The host and the port `text` names, blanks around it aside; `undefined` when it does not read. */
export function readAddress(text: string): { host: string; port: number } | undefined {
  const parts = /^(?:\[([^\]]*)\]|([^[\]:]*)):([0-9]+)$/.exec(text.trim());
  if (!parts) return undefined;
  const [, six, name, digits] = parts;
  if (six !== undefined ? !isIPv6(six) : !name?.split(".").every((label) => LABEL.test(label)))
    return undefined;
  const port = Number(digits);
  if (port < 1 || port > 65535) return undefined;
  return { host: (six ?? name) as string, port };
}

/** The `size` bytes a field's hex spells, in either letter case, blanks around it aside. */
export const readHex = (text: string, size: number): Uint8Array | undefined =>
  bytesOfHex(text.trim().toLowerCase(), size);

/** The relay of the form's two fields, or the name of the one that does not read. */
export function readRelay(
  address: string,
  relayKey: string,
): PairingState["relay"] | "address" | "relayKey" {
  const at = readAddress(address);
  if (!at) return "address";
  const key = readHex(relayKey, 65);
  if (key?.[0] !== 4) return "relayKey";
  try {
    ECDH.convertKey(key, "prime256v1"); // throws for a point off the curve
  } catch {
    return "relayKey";
  }
  return { ...at, key };
}

/** The address as a person reads and types it: an IPv6 host in brackets. */
export const relayAddress = ({ host, port }: { host: string; port: number }): string =>
  `${host.includes(":") ? `[${host}]` : host}:${port}`;
