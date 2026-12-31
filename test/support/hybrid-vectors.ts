/** `hybrid-vectors.js` for the Node tests. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInThisContext } from "node:vm";
import { createHpke } from "../../src/platform-js/hpke.ts";
import type { Primitives } from "../../src/platform-js/primitives.ts";
import type { VectorFile } from "../../src/protocol/vectors.ts";

const run = runInThisContext(
  readFileSync(join(import.meta.dirname, "hybrid-vectors.js"), "utf8"),
) as (hpke: ReturnType<typeof createHpke>, primitives: Primitives, file: VectorFile) => string[];

/** The names of the cases of `hybrid.json`, read as `file`, that fail on `primitives`. */
export const failedHybrid = (primitives: Primitives, file: VectorFile): string[] =>
  run(createHpke(primitives), primitives, file);
