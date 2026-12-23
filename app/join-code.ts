/**
 * The text of the QR code the Mac shows for a new iPhone (iPhone app design, M8): a version and the
 * three values a new device is given, which the iPhone's scanner reads into the join form. Written
 * once, for the two sides.
 *
 * It holds public values only, the ones the pane shows beside it, and it is no protocol structure:
 * nothing signs or hashes it. A code made by anyone can point the iPhone at another relay or person;
 * the Mac still adds no device whose pairing string the owner did not check.
 */
import { address, MAX_JOIN_CODE, person, relayKey } from "./host-interface.ts";
import { int, object } from "./shape.ts";

const VERSION = 1;

/** The three values, under the names of the join form's fields (`pairing:join`). */
export interface JoinValues {
  address: string;
  relayKey: string;
  person: string;
}

/**
 * The link's reader of the three values (`readJoinValues`, `app/link/relay-address.ts`), which the
 * caller gives with its host's cryptography bound: this module has none. A string names the field
 * that does not read.
 */
export type ReadValues = (values: JoinValues) => object | "address" | "relayKey" | "person";

// Each field within the bound the join form's request takes, and no other field.
const code = object({ v: int(VERSION, VERSION), address, relayKey, person });
// Printable ASCII with no blank: all an address or hex holds. The link's reader drops the blanks
// around a value, which would let a line break through them.
const PLAIN = /^[!-~]+$/;

/** The code's text for these values. */
export const writeJoinCode = ({ address, relayKey, person }: JoinValues): string =>
  JSON.stringify({ v: VERSION, address, relayKey, person });

/** The values a scanned text holds, or undefined when it is not a code this version writes. */
export function readJoinCode(text: string, readValues: ReadValues): JoinValues | undefined {
  if (text.length > MAX_JOIN_CODE) return undefined;
  let read: unknown;
  try {
    read = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!code.is(read)) return undefined;
  const values = { address: read.address, relayKey: read.relayKey, person: read.person };
  if (!Object.values(values).every((value) => PLAIN.test(value))) return undefined;
  return typeof readValues(values) === "string" ? undefined : values;
}
