/**
 * The door of the reading model (design 4.1, plan 2.1): what a value of any shape must be to be read, and the ids as the page holds
 * them. A value that is not of the expected shape is skipped (`undefined`), never thrown at. Ids are lowercase hex, because a `Map`
 * compares strings by value and the requests take hex (`host-interface.ts`); a picture stays bytes.
 */

/** Lowercase hex digits, two for each byte. */
export type Hex = string;

/** How one message names another: its sender (32 bytes) and its name (16). */
export interface Ref {
  readonly device: Hex;
  readonly name: Hex;
}

/** An object that is no list, no byte string and no null: what a JSON object reads as. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  !ArrayBuffer.isView(value);

/** U+FEFF, which a JSON text may start with: the codec's `JSON.parse` refuses it and the system's reader skips it. */
export const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

/** The deepest a non-empty list or object may sit in a body: the system's JSON reader refuses a body that nests further, and so does this one. */
const MOST_LEVELS = 512;

/** Whether a list or object that holds something sits deeper than `MOST_LEVELS` in `body`, walked without recursion so that a body nested a million levels deep cannot end the page. */
function nestsTooDeep(body: unknown): boolean {
  const pending: { value: unknown; level: number }[] = [{ value: body, level: 1 }];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { value, level } = next;
    const children = Array.isArray(value) ? value : isRecord(value) ? Object.values(value) : [];
    if (children.length === 0) continue;
    if (level > MOST_LEVELS) return true;
    for (const child of children)
      if (Array.isArray(child) || isRecord(child)) pending.push({ value: child, level: level + 1 });
  }
  return false;
}

/** The object a JSON text holds, as the system's JSON reader gives it (a byte order mark skipped, a body nested past `MOST_LEVELS` refused); `undefined` for any other text, and for a value that is no object. */
export function parseObject(text: unknown): Record<string, unknown> | undefined {
  if (typeof text !== "string") return undefined;
  try {
    const json: unknown = JSON.parse(text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text);
    return isRecord(json) && !nestsTooDeep(json) ? json : undefined;
  } catch {
    return undefined;
  }
}

/** A JSON number: finite, and no boolean (Swift's `number`). */
export const jsonNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/** A JSON number with a whole value (`5` and `5.0`, as the bot's `Number.isInteger` reads them) below 1e15. */
export const jsonInteger = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isInteger(value) && Math.abs(value) < 1e15
    ? value
    : undefined;

/** The hex of `bytes`. */
export const toHex = (bytes: Uint8Array): Hex =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

/** The bytes of hex that is already valid (`readHex` or `toHex` made it). */
export const fromHex = (hex: Hex): Uint8Array =>
  Uint8Array.from({ length: hex.length / 2 }, (_, i) =>
    Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16),
  );

/** Hex text of an even number of digits, in either case (as Swift's `Data(hex:)`), written in lowercase; `bytes` is the length it must have. */
export function readHex(value: unknown, bytes?: number): Hex | undefined {
  if (typeof value !== "string" || value.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(value))
    return undefined;
  return bytes === undefined || value.length === 2 * bytes ? value.toLowerCase() : undefined;
}

/** The id a view carries as bytes: exactly `length` bytes of a `Uint8Array`, as hex. */
export function readBytesId(value: unknown, length: number): Hex | undefined {
  return value instanceof Uint8Array && value.length === length ? toHex(value) : undefined;
}

/** A reference of a view: `{ device, name }` of 32 and 16 bytes. */
export function readRef(value: unknown): Ref | undefined {
  if (!isRecord(value)) return undefined;
  const device = readBytesId(value.device, 32);
  const name = readBytesId(value.name, 16);
  return device === undefined || name === undefined ? undefined : { device, name };
}

/** How a thread is keyed: the hex of the sender, then of the name. */
export const refKey = (ref: Ref): string => ref.device + ref.name;

/** The reference a key names: the sender's 64 lowercase hex digits and then the name's 32; `undefined` for any other text. */
export function refOfKey(key: string): Ref | undefined {
  if (!/^[0-9a-f]{96}$/.test(key)) return undefined;
  return { device: key.slice(0, 64), name: key.slice(64) };
}
