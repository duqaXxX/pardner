/**
 * The frame of a record of the relay's files, the journal's and the seals':
 * `length: u32 ‖ body ‖ check: B32`. `length` counts the bytes after it; `check` is SHA-256 of
 * every byte of the record before it.
 */
import { bytesEqual, Writer } from "../protocol/bytes.ts";
import type { Bytes, Platform } from "../protocol/platform.ts";

/** The record that holds `body`. */
export function checked(platform: Platform, body: Bytes): Buffer {
  const head = new Writer()
    .u32(body.length + 32)
    .raw(body)
    .bytes();
  return Buffer.concat([head, platform.sha256(head)]);
}

/** Whether `record` ends with the check of the bytes before it. */
export const isChecked = (platform: Platform, record: Bytes): boolean =>
  bytesEqual(record.subarray(-32), platform.sha256(record.subarray(0, -32)));
