import assert from "node:assert/strict";
import { test } from "node:test";
import { agentInfo } from "../../../src/agent/claude/info.ts";
import type { ModelInfo } from "../../../src/agent/seam.ts";
import { choiceOf, DEFAULT, DEFAULT_CHOICE, effortLevels } from "../../../src/core/setup.ts";
import { sdkJson } from "../../support/fixtures.ts";

// The CLI's own list (test/fixtures/sdk/server-info.json, Claude Code 2.1.332): the first entry
// is `default`, and Haiku 4.5 carries no effort fields at all.
const HAIKU_45 = "claude-haiku-4-5-20251001";
const MODELS: readonly ModelInfo[] = agentInfo(sdkJson("server-info")).models;

const untouched = { model: DEFAULT, effort: DEFAULT, bypass: false };

test("the models of the recording keep the cli s order and fields", () => {
  assert.equal(MODELS[0]?.value, DEFAULT);
  assert.equal(MODELS[0]?.displayName, "Default (recommended)");
  const haiku = MODELS.find((m) => m.value === HAIKU_45);
  assert.deepEqual([haiku?.supportsEffort, haiku?.supportedEffortLevels], [false, []]);
});

test("a model offers its levels in the cli s order", () => {
  assert.deepEqual(effortLevels(MODELS, "opus"), ["low", "medium", "high", "xhigh", "max"]);
});

test("a model without effort, or one not listed, offers no level", () => {
  assert.deepEqual(effortLevels(MODELS, HAIKU_45), []);
  assert.deepEqual(effortLevels(MODELS, "gpt-x"), []);
});

test("an untouched selection reads as all defaults", () => {
  assert.deepEqual(choiceOf(MODELS, untouched), DEFAULT_CHOICE);
  assert.deepEqual(choiceOf([], untouched), DEFAULT_CHOICE);
});

test("each part of a selection is kept when the models list it", () => {
  const selection = { model: "opus", effort: "high", bypass: true };
  const { model, effort } = selection;
  assert.deepEqual(choiceOf(MODELS, selection), { model, effort, mode: "bypass" });
});

test("an effort the model does not support reads as default", () => {
  const choice = choiceOf(MODELS, { model: HAIKU_45, effort: "high", bypass: false });
  assert.deepEqual(choice, { model: HAIKU_45, effort: DEFAULT, mode: "normal" });
});

test("a model the agent did not list reads as default, with its effort", () => {
  const choice = choiceOf(MODELS, { model: "gpt-x", effort: "high", bypass: true });
  // The default model is listed by the recording, so its levels apply once the model is reset.
  assert.deepEqual(choice, { model: DEFAULT, effort: "high", mode: "bypass" });
  assert.deepEqual(choiceOf([], { model: "gpt-x", effort: "high", bypass: false }), DEFAULT_CHOICE);
});

test("the default choice is the entry the list marks, whatever its value", () => {
  const entry = (value: string, isDefault: boolean, levels: readonly string[]): ModelInfo => ({
    value,
    isDefault,
    resolvedModel: null,
    displayName: `Name of ${value}`,
    description: null,
    supportsEffort: levels.length > 0,
    supportedEffortLevels: levels,
  });
  const list = [entry("big", false, []), entry("standard", true, ["low", "high"])];
  assert.deepEqual(effortLevels(list, DEFAULT), ["low", "high"]);
  assert.deepEqual(choiceOf(list, untouched), DEFAULT_CHOICE);
});
