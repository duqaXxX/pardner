/**
 * The door of the reading model (design 4.1, plan 2.1): what a value of any shape must be to be read, and the ids as the page holds
 * them. A value that is not of the expected shape is skipped (`undefined`), never thrown at. Ids are lowercase hex, because a `Map`
 * compares strings by value and the requests take hex (`host-interface.ts`); a picture stays bytes.
 */

import { type Hex, type Ref, readHex, refKey, refOfKey } from "../../../../src/notification/ids.ts";
import { fromHex, toHex } from "../../../../src/protocol/bytes.ts";
import { parseObject } from "../../../../src/values.ts";

export { fromHex, type Hex, parseObject, type Ref, readHex, refKey, refOfKey, toHex };

/** An object that is no list, no byte string and no null: what a JSON object reads as. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  !ArrayBuffer.isView(value);

/** A thread of a channel, as the settings, a row's identity and the drawn thread name it, and as the notifications keep it. */
export const placeKey = (channel: Hex, thread: string): string => `${channel}/${thread}`;

/** A JSON number: finite, and no boolean. */
export const jsonNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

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
