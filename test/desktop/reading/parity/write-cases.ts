/**
 * Writes `cases/` from the scenarios: `node test/desktop/reading/parity/write-cases.ts`. The folder is the cases' one copy that both sides read;
 * `parity.test.ts` fails when it differs from what the scenarios make.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { caseOf, scenarios } from "./all-scenarios.ts";
import type { Case } from "./world.ts";

export const CASES = join(import.meta.dirname, "cases");

/** A case as its file holds it. */
export const serialize = (made: Case): string =>
  `${JSON.stringify(made, null, 2).replace(/\{\s+"\$hex": ("[0-9a-f]*")\s+\}/g, '{ "$hex": $1 }')}\n`;

if (import.meta.main) {
  mkdirSync(CASES, { recursive: true });
  for (const file of readdirSync(CASES)) rmSync(join(CASES, file));
  for (const scenario of scenarios)
    writeFileSync(join(CASES, `${scenario.name}.json`), serialize(caseOf(scenario)));
}
