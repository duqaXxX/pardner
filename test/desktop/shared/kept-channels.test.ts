// What this device keeps by channel (`shared/kept-channels.ts`), and until when. Synthetic ids.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Phase } from "../../../app/host-interface.ts";
import { keptChannels } from "../../../app/pages/shared/kept-channels.ts";
import type { Hex } from "../../../app/pages/shared/reading/ids.ts";

const [ONE, TWO] = ["1a".repeat(32), "2b".repeat(32)] as const;

test("a channel is kept until it is deleted, and none once the pairing is over", () => {
  const erased = new Set([ONE as Hex]);
  const kept = (phase: Phase["is"]) => [ONE, TWO].filter(keptChannels(phase, erased));
  assert.deepEqual(kept("paired"), [TWO]);
  assert.deepEqual(kept("starting"), [TWO]);
  assert.deepEqual(kept("keys-missing"), [TWO], "the pairing still stands");
  assert.deepEqual(kept("unpaired"), []);
  assert.deepEqual(kept("removed"), []);
});
