/**
 * The parity cases folded as a store folds them: each step taken from the state the step before left (`parity.test.ts` reads the same states
 * against the record). Here the states are held to what only a page needs of them: a state a fold started from reads the same after the
 * fold (nothing given in is written), and the channels the steps left are what a fold of their messages from scratch makes, hidden fields included.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readChannel } from "../../../../app/pages/shared/reading/channel.ts";
import { emptyReading } from "../../../../app/pages/shared/reading/reading.ts";
import { channelJson, modelJson } from "./normalize.ts";
import { take } from "./reading-fold.ts";
import type { Step } from "./world.ts";
import { CASES } from "./write-cases.ts";

/** A value as JSON writes it: an absent field and an `undefined` are the same. */
const plain = (value: unknown): string => JSON.stringify(value);

test("every case folded step by step writes no state it started from, and leaves what a fold from scratch makes", () => {
  let steps = 0;
  for (const file of readdirSync(CASES).filter((name) => name.endsWith(".json"))) {
    const made = JSON.parse(readFileSync(join(CASES, file), "utf8")) as {
      name: string;
      steps: Step[];
    };
    let state = emptyReading();
    made.steps.forEach((step, i) => {
      const before = plain(modelJson(state));
      const next = take(state, step);
      assert.equal(plain(modelJson(state)), before, `${made.name}, step ${i}: a base was written`);
      state = next;
      steps++;
    });
    const { ownApps: own, ownBots, goneBots, goneApps } = state;
    const ctx = { own, ownBots, goneBots, goneApps };
    for (const [id, channel] of state.channels)
      assert.deepEqual(
        JSON.parse(plain(channelJson(readChannel(id, channel.messages, ctx)))),
        JSON.parse(plain(channelJson(channel))),
        `${made.name}: the channel is what a fold from scratch makes`,
      );
  }
  assert.ok(steps > 200, "the steps of the cases");
});
