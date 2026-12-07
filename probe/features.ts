/**
 * The coverage map in `docs/features.md` and the pages it links (`docs/features/<page>.md`): which
 * probe claims each feature has (or why it has none), and what is left to check by hand. The probe
 * prints the second at the end of a run; `test/probe/features.test.ts` keeps the first in step with
 * `CLAIMS`.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readRests } from "./diff.ts";
import { pagesOf } from "./doc-pages.ts";

const ROOT = join(import.meta.dirname, "..");
export const FEATURES = join(ROOT, "docs", "features.md");
// The fields under a function's heading, as the list labels them.
const FIELDS = ["Test suite", "Probe", "Rests on", "By hand"] as const;
type Field = (typeof FIELDS)[number];

export interface Feature {
  readonly name: string;
  /** Test modules, each the path of a `*.test.ts` file. */
  readonly tests: readonly string[];
  /** Probe claim ids, as `P1` or `L1`; empty when `notApplicable` is set. */
  readonly claims: readonly string[];
  /** Why no claim can check the feature (it does not rest on the SDK), null otherwise. */
  readonly notApplicable: string | null;
  /** Why the feature rests on the SDK and the probe cannot see it, null otherwise. */
  readonly probeByHand: string | null;
  /** The SDK names and `/commands` the feature depends on; empty when none shows a change. */
  readonly restsOn: readonly string[];
  /** Why the `Rests on` field cannot be read, null when it can: the run goes on without the names. */
  readonly restsOnError: string | null;
  /** Empty when nothing is left to check by hand. */
  readonly byHand: string;
}

/** The `Feature` of a function, from its name and the text of its four fields. */
function featureOf(name: string, fields: ReadonlyMap<Field, string>): Feature {
  const tests = fields.get("Test suite") ?? "";
  const rested = readRests(fields.get("Rests on") ?? "", name);
  const byHand = fields.get("By hand") ?? "";
  return {
    name,
    tests: [...tests.matchAll(/`([\w./-]+\.test\.ts)`/g)].map((m) => m[1] ?? ""),
    ...coverageOf(fields.get("Probe") ?? "", name),
    restsOn: rested.names,
    restsOnError: rested.error,
    byHand: byHand === "none" ? "" : byHand,
  };
}

/**
 * The functions of a page: each `##` heading is a name, and the list under it holds its four
 * fields, `- Test suite: ...`, `- Probe: ...`, `- Rests on: ...` and `- By hand: ...`. Text under
 * a deeper heading (`### Details`) is not read. Throws on a field that is missing, repeated or
 * unknown, and on any other line in the list: a broken function is an error, never one left out
 * of the checks and the checklist.
 */
function functionsOf(text: string, file: string): Feature[] {
  const out: Feature[] = [];
  let name: string | null = null;
  let fields = new Map<Field, string>();
  // True from a function's heading to the next heading of any level.
  let reading = false;
  let fenced = false;
  const finish = () => {
    if (name === null) return;
    const missing = FIELDS.filter((field) => !fields.has(field));
    if (missing.length > 0) {
      throw new RangeError(`${file}: ${name.slice(0, 60)}: no ${missing.join(", ")} field`);
    }
    out.push(featureOf(name, fields));
    name = null;
    fields = new Map();
  };
  for (const line of text.split(/\r?\n/)) {
    // Both fences of a block are skipped: the closing one is no field either.
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    const heading = fenced ? null : /^(#{1,6}) (.*)$/.exec(line);
    if (heading) {
      // A function ends at the next heading of any level, and a page's other headings are not functions.
      if (heading[1]?.length === 2) {
        finish();
        name = (heading[2] ?? "").trim();
        reading = true;
      } else {
        reading = false;
      }
      continue;
    }
    if (!reading || fenced || line.trim() === "") continue;
    const field = /^- ([^:]+):(?: (.*))?$/.exec(line);
    const label = FIELDS.find((known) => known === field?.[1]);
    if (field === null || label === undefined) {
      throw new RangeError(
        `${file}: ${(name ?? "").slice(0, 60)}: unknown field '${line.slice(0, 40)}'`,
      );
    }
    if (fields.has(label)) {
      throw new RangeError(`${file}: ${(name ?? "").slice(0, 60)}: the field ${label} twice`);
    }
    fields.set(label, (field[2] ?? "").trim());
  }
  finish();
  return out;
}

/**
 * The functions of every page `docs/features.md` links, in the order of its list. Throws when the
 * index links no page, or a function is malformed.
 */
export function features(path: string = FEATURES): Feature[] {
  const pages = pagesOf(path, readFileSync(path, "utf8"));
  if (pages.length === 0) throw new RangeError(`${basename(path)}: no page of functions is linked`);
  return pages.flatMap((page) => functionsOf(readFileSync(page, "utf8"), basename(page)));
}

const ID = /^[PL][1-9]\d*$/;

/**
 * The Probe field of a function: claim ids joined by commas, `n/a: <reason>` for a feature that does
 * not rest on the SDK, or `by hand: <why>` for one that does and that the probe cannot see.
 * Throws on `none`, an empty field, a mix, a repeated id, a reason that names a claim, or any
 * other text: a function with no claim says why.
 */
function coverageOf(
  cell: string,
  row: string,
): Pick<Feature, "claims" | "notApplicable" | "probeByHand"> {
  const bad = (why: string) =>
    new RangeError(`${row.slice(0, 60)}: the Probe cell '${cell}' ${why}`);
  const said = /^(n\/a|by hand): (.+)$/.exec(cell);
  if (said) {
    const reason = said[2] ?? "";
    if (/\b[PL][1-9]\d*\b/.test(reason)) throw bad("gives a reason that names a claim");
    return said[1] === "n/a"
      ? { claims: [], notApplicable: reason, probeByHand: null }
      : { claims: [], notApplicable: null, probeByHand: reason };
  }
  const ids = cell.split(",").map((id) => id.trim());
  if (!ids.every((id) => ID.test(id))) {
    throw bad("is neither claim ids, 'n/a: <reason>' nor 'by hand: <why>'");
  }
  if (new Set(ids).size !== ids.length) throw bad("names a claim twice");
  return { claims: ids, notApplicable: null, probeByHand: null };
}

function basename(path: string): string {
  return path.split("/").at(-1) ?? path;
}

/** Whether a test module a function names exists. */
export function testModuleExists(module: string): boolean {
  return existsSync(join(ROOT, module));
}

/** The checks no test and no probe claim makes, as the probe prints them. */
export function byHand(path: string = FEATURES): string {
  const left = features(path).filter((f) => f.byHand || f.probeByHand);
  if (left.length === 0) return "";
  const lines = [
    "Checked by nothing automatic (docs/features.md), when the feature or the chat changes:",
    "",
  ];
  for (const f of left) {
    lines.push(`  [ ] ${f.name}`);
    if (f.probeByHand) lines.push(`      the probe cannot see it: ${f.probeByHand}`);
    if (f.byHand) lines.push(`      how: ${f.byHand}`);
  }
  return lines.join("\n");
}
