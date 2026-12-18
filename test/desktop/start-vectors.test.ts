/**
 * The app's check of a new thread's `start` against the content vectors of the bot's reader (`prompt-start-content.json`): what the
 * window may send is what the bot reads, no more and no less. A `start` the app lets through and the bot refuses makes the bot answer
 * that it did not run the prompt; one the bot reads and the app refuses fails the window's Send for nothing.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { REQUESTS } from "../../desktop/host-interface.ts";

const FIELDS = ["model", "effort", "mode", "plan", "advisor"];
const vectors = JSON.parse(
  readFileSync(
    new URL("../protocol/content-vectors/prompt-start-content.json", import.meta.url),
    "utf8",
  ),
) as { cases: { name: string; content: { start?: unknown }; start: unknown }[] };

test("the app's start check gives the verdict of every vector the bot reads or refuses", () => {
  const differ: string[] = [];
  let judged = 0;
  for (const { name, content, start } of vectors.cases) {
    // The app writes no key the bot does not know: a vector of such a key tests the bot's skip, not this check.
    const keys =
      typeof content.start === "object" && content.start !== null ? Object.keys(content.start) : [];
    if (content.start === undefined || keys.some((key) => !FIELDS.includes(key))) continue;
    judged++;
    const app = REQUESTS["start:send"].arg.is({ choice: content.start });
    if (app !== (start !== null)) differ.push(`${name}: app ${app ? "accepts" : "refuses"}`);
  }
  assert.ok(judged > 30, "the vectors were read");
  assert.deepEqual(differ, []);
});
