/**
 * The one reader of a message content's `images` (#585), for the bot and for the app, which add their own rules after it (the bot matches an
 * entry to a file by its digest, the app by its name). Written once so that the agent's `[Image N]` and the thumbnails' order never read the
 * same list two ways. The app's reading model takes it as the one value it may import from `src/` (`test/desktop/reading/sources.test.ts`), so it stays a
 * pure function of its arguments: no state, no console, no storage.
 */

/** An entry the list holds: `at` in the first form only, `name` when the entry has one that is a string. */
export interface ImageEntry {
  readonly at?: number;
  readonly sha256: string;
  readonly name?: string;
}

const SHA256 = /^[0-9a-f]{64}$/;
const isHigh = (unit: number) => unit >= 0xd800 && unit <= 0xdbff;
const isLow = (unit: number) => unit >= 0xdc00 && unit <= 0xdfff;

/**
 * The entries of `value`, or undefined when the list is malformed, which skips it whole. The first form (every entry has an `at`) is read
 * against `text`: each `at` an integer from 0 to its length, strictly above the one before and not between the two halves of a surrogate pair;
 * with no `text` (a text to people has none) it is malformed. The second (none has an `at`) does not read `text`, and a digest may repeat.
 * A list that mixes the forms is malformed, as is an entry that is no record or whose `sha256` is not 64 lowercase hex digits.
 */
export function readImageList(value: unknown, text: string | undefined): ImageEntry[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const entries: ImageEntry[] = [];
  let before = -1;
  let withAt: boolean | undefined;
  for (const entry of value as unknown[]) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return undefined;
    const { at, sha256, name } = entry as Record<string, unknown>;
    const has = Object.hasOwn(entry, "at");
    if (withAt !== undefined && withAt !== has) return undefined;
    withAt = has;
    if (typeof sha256 !== "string" || !SHA256.test(sha256)) return undefined;
    const named = typeof name === "string" ? { name } : {};
    if (!has) {
      entries.push({ sha256, ...named });
      continue;
    }
    if (text === undefined) return undefined;
    if (typeof at !== "number" || !Number.isInteger(at) || at < 0 || at > text.length)
      return undefined;
    if (at <= before) return undefined;
    // An offset between the two halves of a surrogate pair would cut a character in two.
    if (isHigh(text.charCodeAt(at - 1)) && isLow(text.charCodeAt(at))) return undefined;
    entries.push({ at, sha256, ...named });
    before = at;
  }
  return entries;
}
