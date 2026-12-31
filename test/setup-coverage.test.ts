/**
 * `pardner setup` stays in step with the variables: it asks or writes only what a registry entry
 * declares, and every variable an entry requires. An optional one the owner adds by hand, or the app
 * holds (entry design 8).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseEnv } from "node:util";
import { REQUIRED, SELECTORS } from "../src/core/config.ts";
import { DEFAULT_INSTANCE } from "../src/core/instance.ts";
import { answerWizard } from "../src/core/wizard.ts";
import { REGISTRY } from "../src/registry.ts";
import { tempDirSync } from "./support/temp.ts";

const chat = REGISTRY.chat.setup?.(DEFAULT_INSTANCE);
const written = [
  ...Object.entries(REGISTRY.agents).map(([name, entry]) => ({
    name: `agent ${name}`,
    entry,
    sets: Object.keys(entry.setupValues ?? {}),
  })),
  {
    name: `chat ${REGISTRY.chat.name}`,
    entry: REGISTRY.chat,
    sets: chat?.questions.map((q) => q.variable) ?? [],
  },
];

for (const { name, entry, sets } of written) {
  test(`${name}: its setup writes every variable it requires, and only ones it declares`, () => {
    const declared = [...entry.required, ...entry.optional];
    for (const variable of entry.required) {
      assert.ok(sets.includes(variable), `add ${variable} to what setup writes for the module`);
    }
    for (const variable of sets) {
      assert.ok(
        declared.includes(variable),
        `the setup of ${name} writes ${variable}, which the entry does not declare in "required" or "optional"`,
      );
    }
  });
}

test("the chat has a setup", () => {
  assert.ok(chat !== undefined, "add a setup to the chat's registry entry");
});

test("the wizard writes every selector and every variable the core requires", async () => {
  const home = tempDirSync("pardner-test-coverage-");
  const projects = tempDirSync("pardner-test-coverage-root-");
  const { agent } = REGISTRY.defaults;
  // The modules ask nothing of their own here: what is left is the core's part of the file.
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    {
      chat: { name: REGISTRY.chat.name, setup: () => ({ intro: [], questions: [] }) },
      agents: { [agent]: {} },
      defaults: REGISTRY.defaults,
    },
    { out: () => {}, err: () => {} },
    {
      home,
      interactive: true,
      installService: null,
      prompter: {
        ask: async () => projects,
        choose: async () => assert.fail("a list"),
      },
    },
  );
  assert.equal(code, 0);
  const env = parseEnv(readFileSync(join(home, ".config", "pardner", ".env"), "utf8"));
  for (const variable of [...SELECTORS, ...REQUIRED]) {
    assert.ok(
      Object.hasOwn(env, variable),
      `add a question for ${variable} to the wizard core (src/core/wizard.ts)`,
    );
  }
});
