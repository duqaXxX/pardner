/** The ids of the relay as a device holds them in text: lowercase hex, since a `Map` compares strings by value. */

/** Lowercase hex digits, two for each byte. */
export type Hex = string;

/** How one message names another: its sender (32 bytes) and its name (16). */
export interface Ref {
  readonly device: Hex;
  readonly name: Hex;
}

/** Hex text of an even number of digits, in either case written in lowercase; `bytes` is the length it must have. */
export function readHex(value: unknown, bytes?: number): Hex | undefined {
  if (typeof value !== "string" || value.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(value))
    return undefined;
  return bytes === undefined || value.length === 2 * bytes ? value.toLowerCase() : undefined;
}

/** How a thread is keyed: the hex of the sender, then of the name. */
export const refKey = (ref: Ref): string => ref.device + ref.name;

/** The reference a key names: the sender's 64 lowercase hex digits and then the name's 32; `undefined` for any other text. */
export function refOfKey(key: string): Ref | undefined {
  if (!/^[0-9a-f]{96}$/.test(key)) return undefined;
  return { device: key.slice(0, 64), name: key.slice(64) };
}
