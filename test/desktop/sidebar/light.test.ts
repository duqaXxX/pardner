/** The connection light: its word, its colour, and when Pair again is asked. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Events } from "../../../app/host-interface.ts";
import {
  asksPairAgain,
  FIRST_LIGHT,
  lightColour,
  lightWord,
} from "../../../app/pages/sidebar/model/light.ts";

const LIGHTS: Events["link:light"][] = [
  "connected",
  "reconnecting",
  "unreached",
  "ended",
  "other-key",
];

test("the dot says each state in words", () => {
  assert.deepEqual(LIGHTS.map(lightWord), [
    "Connected",
    "Reconnecting…",
    "Not connected",
    "Not connected",
    "Other relay key",
  ]);
  assert.equal(FIRST_LIGHT, "reconnecting");
});

test("each state has its sidebar colour, a token of both themes", () => {
  const [on, wait, off] = ["on", "wait", "off"].map((name) => `--color-side-light-${name}`);
  const colours = (warned: boolean) => LIGHTS.map((light) => lightColour(light, warned));
  assert.deepEqual(colours(false), [on, wait, off, off, off]);
  // With a warning of the app and the relay, only the connected dot changes: it takes the waiting colour.
  assert.deepEqual(colours(true), [wait, wait, off, off, off]);
  const tokens = readFileSync(
    new URL("../../../app/pages/shared/tokens.css", import.meta.url),
    "utf8",
  );
  // Once in each theme, and the dark one again for a page that follows the Mac before its script.
  for (const name of [on, wait, off]) assert.equal(tokens.split(`${name}:`).length - 1, 3, name);
});

test("Pair again is asked only while another key answers and nothing reached the relay", () => {
  assert.equal(asksPairAgain("other-key", false), true);
  assert.equal(asksPairAgain("other-key", true), false);
  for (const light of LIGHTS.filter((l) => l !== "other-key"))
    assert.equal(asksPairAgain(light, false), false, light);
});
