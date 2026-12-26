/**
 * Two persons in the real app (persons design, P2): the one not in use has a link and nothing on screen, and writes nothing the
 * app has one of. The set's own rules are `persons.test.ts`, the isolation of the tables and files `persons-isolation.test.ts`.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDirSync } from "../../support/temp.ts";
import { runScenario } from "./run.ts";

test("a person not in use connects, opens no window, turns no menu item off and keeps their saved windows at a quit", async () => {
  const userData = join(tempDirSync("pardner-test-persons-"), "data");
  // As the link leaves a person's folders: the first's pairing store, and a second person.
  for (const folder of ["pairing", join("persons", "2")])
    mkdirSync(join(userData, folder), { recursive: true, mode: 0o700 });

  const outcome = await runScenario({ name: "persons", userData });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.deepEqual(outcome.result, {
    before: true,
    after: true,
    heard: [],
    opened: 0,
    first: true,
  });
  assert.equal(readFileSync(join(userData, "after-quit"), "utf8"), "theirs\n");
});
