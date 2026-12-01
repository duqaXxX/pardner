/**
 * The agent's model list as the profile carries it (session settings design 3.5): what is written
 * of each entry, and what the codec's rules leave out so that one bad entry never makes the whole
 * profile unreadable.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ModelInfo } from "../../../src/agent/seam.ts";
import { profileModels } from "../../../src/chat/relay/profile.ts";
import { encodeProfile, readableModels, readProfile } from "../../../src/protocol/profile.ts";

const model = (value: string, over: Partial<ModelInfo> = {}): ModelInfo => ({
  value,
  isDefault: false,
  resolvedModel: null,
  displayName: value,
  description: null,
  supportsEffort: false,
  supportedEffortLevels: [],
  ...over,
});

test("an entry carries its value, its name, its levels when it takes effort, and a mark when it is the default", () => {
  assert.deepEqual(
    profileModels([
      model("default", {
        isDefault: true,
        displayName: "Default (recommended)",
        supportsEffort: true,
        supportedEffortLevels: ["low", "high"],
      }),
      model("haiku", { displayName: "Haiku", description: "fast", resolvedModel: "claude-haiku" }),
      model("odd", { supportsEffort: true }),
      model("ghost", { supportsEffort: false, supportedEffortLevels: ["low"] }),
    ]),
    [
      { value: "default", name: "Default (recommended)", effort: ["low", "high"], default: true },
      { value: "haiku", name: "Haiku" },
      { value: "odd", name: "odd" },
      { value: "ghost", name: "ghost" },
    ],
    "a model that lists no level, or says it takes none, has no levels",
  );
});

test("an entry the codec refuses is left out, the others stay, and the list is cut at 64: the profile still encodes", () => {
  const many = Array.from({ length: 70 }, (_, i) => model(`m${i}`));
  const listed = profileModels([
    model("ok"),
    model("v".repeat(129)),
    model("hidden", { displayName: "Op‮us" }),
    model("levels", { supportsEffort: true, supportedEffortLevels: Array(17).fill("x") }),
    model("level", { supportsEffort: true, supportedEffortLevels: ["l".repeat(33)] }),
    ...many,
  ]);
  assert.equal(listed.length, 64);
  assert.deepEqual(
    listed.slice(0, 3).map((m) => m.value),
    ["ok", "m0", "m1"],
  );
  const content = encodeProfile({ name: "mini", models: listed });
  assert.deepEqual(readProfile(content), { ok: true, value: { name: "mini", models: listed } });
  assert.deepEqual(profileModels([]), []);
});

test("an entry whose optional field is `undefined` reads as one without it; a field that is there and wrong is still refused", () => {
  const plain = { value: "a", name: "A" };
  const unset = { ...plain, effort: undefined, default: undefined };
  assert.deepEqual(readableModels([unset]), [unset]);
  assert.equal(
    encodeProfile({ name: "mini", models: [unset] }),
    encodeProfile({ name: "mini", models: [plain] }),
  );
  const wrong = [
    { ...plain, effort: null },
    { ...plain, default: null },
    { ...plain, effort: [] },
  ];
  assert.deepEqual(readableModels(wrong as never), []);
  assert.equal(
    readProfile('{"name":"mini","models":[{"value":"a","name":"A","effort":null}]}').ok,
    false,
  );
});
