/**
 * The one reader of a message content's `images` (#585), for the bot and for the app, which add their own rules after it (the bot matches an
 * entry to a file by its digest, the app by its name). Written once so that the agent's `[Image N]` and the thumbnails' order never read the
 * same list two ways. The app's reading model loads it (`test/desktop/reading/sources.test.ts` lists what it may), so it stays a pure function
 * of its arguments: no state, no console, no storage.
 */

import { isRecord } from "./bytes.ts";

/** An entry the list holds: `name` when the entry has one that is a string. */
export interface ImageEntry {
  readonly sha256: string;
  readonly name?: string;
}

const SHA256 = /^[0-9a-f]{64}$/;

/**
 * The entries of `value`, in the order of the images, or undefined when the list is malformed, which skips it whole: it is no list, or an
 * entry is no record or its `sha256` is not 64 lowercase hex digits. A digest may repeat, and a key the reader does not know is skipped.
 */
export function readImageList(value: unknown): ImageEntry[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const entries: ImageEntry[] = [];
  for (const entry of value as unknown[]) {
    if (!isRecord(entry)) return undefined;
    const { sha256, name } = entry;
    if (typeof sha256 !== "string" || !SHA256.test(sha256)) return undefined;
    entries.push({ sha256, ...(typeof name === "string" && { name }) });
  }
  return entries;
}
