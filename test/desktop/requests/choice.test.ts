/**
 * What a pick makes of the choice in the set-up window and in the message window (`choice.ts`). What the two windows show of it is
 * `setup-model.test.ts`'s and `start-model.test.ts`'s. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { chosen } from "../../../app/pages/requests/setup/choice.ts";
import { NEW_SETUP, setupView } from "../../../app/pages/requests/setup/model.ts";
import type { SessionChoice } from "../../../app/pages/shared/reading/session-settings.ts";
import { devices, KNOWN, MINI_ID, rig } from "./setup-rig.ts";

/** mini's models as the reading holds them: one that takes no level has an empty list. */
const MODELS = rig().reading.profiles.get(MINI_ID)?.models ?? [];
const OPUS: SessionChoice = { model: "opus", effort: "high", mode: "normal", advisor: "haiku" };

test("an advisor turned off is no key, and one picked is", () => {
  const off = chosen(MODELS, OPUS, { advisor: undefined });
  assert.deepEqual(off, { model: "opus", effort: "high", mode: "normal" });
  assert.deepEqual(chosen(MODELS, off, { advisor: "haiku" }), OPUS);
  // Also where the pick is of something else.
  assert.equal(
    "advisor" in chosen(MODELS, { ...off, advisor: undefined }, { effort: "low" }),
    false,
  );
});

test("a new model settles the effort it does not take; another pick leaves it", () => {
  assert.equal(chosen(MODELS, OPUS, { model: "haiku" }).effort, "default");
  assert.equal(chosen(MODELS, OPUS, { model: "default" }).effort, "high");
  assert.equal(chosen(MODELS, OPUS, { model: "gone" }).effort, "default");
  assert.equal(chosen(MODELS, { ...OPUS, model: "haiku" }, { effort: "low" }).effort, "low");
  // A bot that told no model says nothing of the levels.
  assert.equal(chosen([], OPUS, { model: "haiku" }).effort, "high");
});

test("the set-up sends the same words with the advisor's key at undefined and without it", () => {
  const off: SessionChoice = { model: "haiku", effort: "default", mode: "normal" };
  for (const defaults of [undefined, KNOWN, { ...KNOWN, advisor: "haiku" }]) {
    const r = rig(defaults && { defaults });
    const world = {
      reading: r.reading,
      devices: devices(),
      faulted: [],
      presence: { light: "connected" as const, present: [MINI_ID] },
    };
    const view = (draft: SessionChoice) => setupView(r.target, world, { ...NEW_SETUP, draft });
    const without = view(off);
    const keyed = view({ ...off, advisor: undefined });
    assert.ok(without.sends.length > 0);
    assert.deepEqual(keyed.sends, without.sends);
    assert.equal(keyed.canSubmit, without.canSubmit);
  }
});
