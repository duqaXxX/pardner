/**
 * The persons' menu in the real app (persons design, P7). The rows are `persons-menu.test.ts`'s, the menu's drawing
 * `persons-menu.window.ts`'s and the application menu's items `app-menu.test.ts`'s: here, what only the app's own processes show, a
 * panel's tell written to its person's folder, and the rows reaching the pages and the application menu of the one on screen.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDirSync } from "../../support/temp.ts";
import { runScenario } from "./run.ts";

/** The PNG signature of the scenario's picture, as `who.json` holds it. */
const PICTURE = "iVBORw0KGgo=";

test("the panels' tells make the rows of the sidebar's menu and the app's, and a person added has the way back", async () => {
  const userData = join(tempDirSync("pardner-test-persons-menu-"), "data");
  // As the link leaves a person's folders: the first's pairing store, and a second person's.
  for (const folder of ["pairing", join("persons", "2", "pairing")])
    mkdirSync(join(userData, folder), { recursive: true, mode: 0o700 });

  const outcome = await runScenario({ name: "persons-menu", userData });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  const names = ["Sam", "Test"];
  assert.deepEqual(outcome.result, {
    stored: [{ name: "Sam", picture: PICTURE }, { name: "Test" }],
    first: {
      menu: { names, checked: ["Sam"] },
      app: ["✓ Sam", "Test", "Add Person…"],
    },
    second: {
      menu: { names, checked: ["Test"] },
      app: ["Sam", "✓ Test", "Add Person…"],
    },
    unpaired: { app: ["Sam", "✓ Person 2", "Add Person…"] },
    added: { row: "Person 3", names: ["Sam", "Person 2", "Person 3"] },
    back: ["✓ Sam", "Person 2", "Person 3", "Add Person…"],
  });
});
