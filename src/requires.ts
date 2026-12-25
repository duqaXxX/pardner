/**
 * What a release declares of the other parts it works with: the `pardner` field of its
 * `package.json`, `{ "requires": { "<part>": { "<other part>": "<oldest version of it>" } } }`. The
 * bot reads it from npm before an update and hands it on; the app judges it. This file knows no
 * part by name (the parts are the app's to name), only the shape, so any layer may import it, as
 * `semver.ts`.
 */
import { isNewer, isVersion } from "./semver.ts";
import { isRecord } from "./values.ts";

/** For each part, the oldest version of each other part that it works with; a part or a key that is absent has no minimum. */
export type Requires = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** What a release says: it `declared` minimums (none at all possible), it declares nothing (`none`), or what it says cannot be read (`unknown`). */
export type Declaration =
  | { readonly kind: "declared"; readonly requires: Requires }
  | { readonly kind: "none" }
  | { readonly kind: "unknown" };

/** The field of a release's `package.json` that holds its declaration. */
export const DECLARATION_FIELD = "pardner";

/** More parts than a release names, or minimums for one: a field that holds more is not one of ours. */
const MOST_ENTRIES = 8;
const MOST_VERSION = 64;
// A part's name: lowercase words, so that `__proto__` and any key with a capital or a symbol is not read as one (`constructor`
// does match: an own key of a plain object, which touches no prototype).
const NAME = /^[a-z][a-z-]{0,15}$/;

/**
 * The declaration in `field`, the `pardner` field of the manifest of the release `own`: `none` for
 * no field, `unknown` for one that does not read. A minimum above `own` does not read, so a typo
 * cannot make a release that nothing can satisfy; a minimum that is no version (a range, a
 * `v`, a space) does not either.
 */
export function readDeclaration(field: unknown, own: string): Declaration {
  if (field === undefined) return { kind: "none" };
  const unknown: Declaration = { kind: "unknown" };
  const parts = isRecord(field) ? field.requires : undefined;
  if (!isRecord(parts) || Object.keys(parts).length > MOST_ENTRIES) return unknown;
  const requires: Record<string, Record<string, string>> = {};
  for (const [part, minimums] of Object.entries(parts)) {
    if (!NAME.test(part) || !isRecord(minimums) || Object.keys(minimums).length > MOST_ENTRIES)
      return unknown;
    const read: Record<string, string> = {};
    for (const [other, minimum] of Object.entries(minimums)) {
      if (
        !NAME.test(other) ||
        typeof minimum !== "string" ||
        minimum.length > MOST_VERSION ||
        !isVersion(minimum) ||
        isNewer(minimum, own)
      )
        return unknown;
      read[other] = minimum;
    }
    requires[part] = read;
  }
  return { kind: "declared", requires };
}
