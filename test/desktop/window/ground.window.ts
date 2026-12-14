/**
 * A window has the page's own background before its page paints, under each theme, so that opening or
 * reopening one shows no white between the window and its page.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { GROUND } from "../../../desktop/main/ground.ts";
import { runScenario } from "./run.ts";

test("a window made by createWindow has the page's background in the theme in use", async () => {
  const outcome = await runScenario({ name: "window-ground" });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(outcome.result as Record<string, string>).map(([k, v]) => [
        k,
        v.toUpperCase(),
      ]),
    ),
    {
      "settings-light": GROUND.light,
      "form-light": GROUND.light,
      "settings-dark": GROUND.dark,
      "form-dark": GROUND.dark,
    },
  );
});
