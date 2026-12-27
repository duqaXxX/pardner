/**
 * What the iPhone's notification extension verifies and names with, one file for each device id in
 * the app group (`entry.json`). The link writes it with `encode` of `app/codec.ts`, the extension
 * only reads it.
 */
import type { Bytes } from "../../src/protocol/platform.ts";
import { bytes, list, object, only, type Shape, text } from "../shape.ts";

export interface PushEntry {
  version: 1;
  bots: { id: Bytes; signing: Bytes; name: string }[];
  channels: { id: Bytes; name: string }[];
}

// The app wrote the file: no limit of its own on a name or on a list.
const ANY = Number.MAX_SAFE_INTEGER;
const names = { name: text(ANY) };
/** The value of `entry.json` once decoded: the link and the extension check it alike. */
export const pushEntry: Shape<PushEntry> = object({
  version: only(1),
  bots: list(object({ id: bytes(32), signing: bytes(65), ...names }), ANY),
  channels: list(object({ id: bytes(32), ...names }), ANY),
});

/** The entry of `entry.json`'s text, by the reader of `app/codec.ts` given; `undefined` for any other text. */
export function readEntry(
  decode: (text: string) => unknown,
  written: string,
): PushEntry | undefined {
  try {
    const value = decode(written);
    return pushEntry.is(value) ? value : undefined;
  } catch {
    return undefined;
  }
}
