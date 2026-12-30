/**
 * What a pick makes of the choice in the set-up window and in the message window (`choice.ts`). What the two windows show of it is
 * `setup-model.test.ts`'s and `start-model.test.ts`'s. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { chosen } from "../../../app/pages/requests/setup/choice.ts";
import type { SessionChoice } from "../../../app/pages/shared/reading/session-settings.ts";
import { MINI_ID, rig } from "./setup-rig.ts";

/** mini's models as the reading holds them: one that takes no level has an empty list. */
const MODELS = rig().reading.profiles.get(MINI_ID)?.models ?? [];
const OPUS: SessionChoice = { model: "opus", effort: "high", mode: "normal" };

test("a new model settles the effort it does not take; another pick leaves it", () => {
  assert.equal(chosen(MODELS, OPUS, { model: "haiku" }).effort, "default");
  assert.equal(chosen(MODELS, OPUS, { model: "default" }).effort, "high");
  assert.equal(chosen(MODELS, OPUS, { model: "gone" }).effort, "default");
  assert.equal(chosen(MODELS, { ...OPUS, model: "haiku" }, { effort: "low" }).effort, "low");
  // A bot that told no model says nothing of the levels.
  assert.equal(chosen([], OPUS, { model: "haiku" }).effort, "high");
});
