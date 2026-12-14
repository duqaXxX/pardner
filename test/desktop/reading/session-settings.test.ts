/** What the app reads of the session settings: the shared fixtures, the pickers' options and the terminal's words. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessage } from "../../../desktop/pages/shared/reading/message.ts";
import {
  advisorOptions,
  DEFAULT_WORD,
  effortOptions,
  modelOptions,
  type ProfileModel,
  readProfileModel,
  type SessionChoice,
  SessionWord,
  settleChoice,
  type ThreadSettings,
} from "../../../desktop/pages/shared/reading/session-settings.ts";
import { fixture, messageView } from "./fixtures.ts";

const message = (content: unknown) => {
  const read = readMessage(messageView({ kind: 1, text: content }));
  assert.ok(read);
  return read;
};

test("every case of the shared defaults fixture reads as it says", () => {
  const cases = fixture<{ name: string; content: unknown; defaults: unknown }>(
    "content-vectors",
    "defaults-content",
  );
  assert.ok(cases.length >= 8);
  for (const c of cases) {
    const read = message(c.content);
    assert.deepEqual(read.defaults, c.defaults ?? undefined, c.name);
    assert.equal(read.settings, undefined);
  }
});

test("every case of the shared thread settings fixture reads as it says", () => {
  const cases = fixture<{
    name: string;
    content: unknown;
    settings: {
      model: string;
      effort: string;
      mode: string;
      bypass: boolean;
      advisor?: string;
    } | null;
  }>("content-vectors", "thread-settings-content");
  assert.ok(cases.length >= 9);
  for (const c of cases) {
    const expected = c.settings && {
      choice: {
        model: c.settings.model,
        effort: c.settings.effort,
        mode: c.settings.mode,
        ...(c.settings.advisor !== undefined && { advisor: c.settings.advisor }),
      },
      bypass: c.settings.bypass,
    };
    assert.deepEqual(message(c.content).settings, expected ?? undefined, c.name);
  }
});

test("every case of the shared answers fixture reads as it says", () => {
  const cases = fixture<{ name: string; content: unknown; answers: string | null }>(
    "content-vectors",
    "thread-answers-content",
  );
  assert.ok(cases.length >= 8);
  for (const c of cases) {
    const read = message(c.content).answers;
    assert.equal(read && read.device + read.name, c.answers ?? undefined, c.name);
  }
});

test("a choice needs the three fields, a model and an effort that are not empty, and a known mode", () => {
  const defaults = (value: unknown) => message({ markdown: "x", defaults: value }).defaults;
  assert.deepEqual(defaults({ model: "m", effort: "e", mode: "bypass" }), {
    model: "m",
    effort: "e",
    mode: "bypass",
  });
  for (const bad of [
    null,
    "x",
    [],
    {},
    { model: "", effort: "e", mode: "plan" },
    { model: "m", effort: "", mode: "plan" },
    { model: "m", effort: "e", mode: "auto" },
    { model: "m", effort: "e" },
    { model: 1, effort: "e", mode: "plan" },
  ])
    assert.equal(defaults(bad), undefined, JSON.stringify(bad));
  const settings = (value: unknown) => message({ markdown: "x", settings: value }).settings;
  assert.equal(settings({ model: "m", effort: "e", mode: "plan" }), undefined, "no bypass switch");
  assert.equal(
    settings({ model: "m", effort: "e", mode: "plan", bypass: 1 }),
    undefined,
    "1 is no boolean",
  );
});

test("a choice's advisor is optional: absent is off, a model name is kept, and any other value leaves the whole choice unread", () => {
  const defaults = (value: unknown) => message({ markdown: "x", defaults: value }).defaults;
  const base = { model: "m", effort: "e", mode: "plan" };
  assert.deepEqual(defaults({ ...base, advisor: "opus" }), { ...base, advisor: "opus" });
  assert.equal("advisor" in (defaults(base) ?? {}), false, "no key is added for off");
  for (const advisor of [null, 1, true, "", ["opus"], {}])
    assert.equal(defaults({ ...base, advisor }), undefined, JSON.stringify(advisor));
  const settings = (value: unknown) => message({ markdown: "x", settings: value }).settings;
  assert.deepEqual(settings({ ...base, bypass: false, advisor: "opus" }), {
    choice: { ...base, advisor: "opus" },
    bypass: false,
  });
  assert.equal(settings({ ...base, bypass: false, advisor: 2 }), undefined);
});

// A profile's entry: the lists the pickers offer.

test("an entry of a profile's model list needs a value of one word and a name, and keeps the levels that are text", () => {
  const model = (value: unknown) => readProfileModel(value);
  assert.deepEqual(
    model({ value: "default", name: "Default", effort: ["low", 3, "high"], default: true }),
    { value: "default", name: "Default", effort: ["low", "high"] },
  );
  assert.deepEqual(model({ value: "haiku", name: "Haiku" }), {
    value: "haiku",
    name: "Haiku",
    effort: [],
  });
  assert.deepEqual(model({ value: "haiku", name: "Haiku", effort: "low" }), {
    value: "haiku",
    name: "Haiku",
    effort: [],
  });
  assert.equal(model({ value: "two words", name: "x" }), undefined, "/model takes one word");
  assert.equal(model({ value: "tab\there", name: "x" }), undefined);
  assert.equal(model({ value: "no break", name: "x" }), undefined, "any white space");
  assert.equal(model({ value: "", name: "x" }), undefined);
  assert.equal(model({ name: "No value" }), undefined);
  assert.equal(model({ value: "v" }), undefined);
  assert.equal(model({ value: 1, name: "n" }), undefined);
  assert.equal(model(null), undefined);
  assert.equal(model("x"), undefined);
});

const list: ProfileModel[] = [
  { value: "default", name: "Default (recommended)", effort: ["low", "high"] },
  { value: "haiku", name: "Haiku", effort: [] },
  { value: "opus", name: "Opus 5.5", effort: ["low"] },
  { value: "opus", name: "Opus again", effort: [] },
];
const choice = (model: string, effort: string, mode: SessionChoice["mode"]): SessionChoice => ({
  model,
  effort,
  mode,
});
const values = (options: readonly { value: string }[] | undefined) => options?.map((o) => o.value);

test("with no model list the pickers offer Default and what the session runs", () => {
  assert.deepEqual(values(modelOptions([], "default")), ["default"]);
  assert.deepEqual(
    values(modelOptions([], "opus")),
    ["default", "opus"],
    "a value the list lacks is shown, never another",
  );
  assert.deepEqual(values(effortOptions([], "default", "high")), ["default", "high"]);
  const kept = choice("opus", "high", "plan");
  assert.deepEqual(settleChoice([], kept), kept, "with no list nothing is known to be wrong");
});

test("the list's first entry of a value wins and a model with no effort offers none", () => {
  assert.deepEqual(
    modelOptions(list, "default").map((o) => o.name),
    ["Default (recommended)", "Haiku", "Opus 5.5"],
  );
  assert.deepEqual(values(effortOptions(list, "default", "default")), ["default", "low", "high"]);
  assert.equal(
    effortOptions(list, "haiku", "default"),
    undefined,
    "a model of the list with no levels takes no effort",
  );
  assert.deepEqual(
    values(effortOptions(list, "gone", "default")),
    ["default"],
    "a model the list no longer holds",
  );
  assert.deepEqual(
    values(modelOptions([{ value: "a", name: "A", effort: [] }], "default")),
    ["default", "a"],
    "Default first when the list lacks it",
  );
});

test("the advisor picker offers Off and the list without its default entry", () => {
  assert.deepEqual(
    advisorOptions(list, undefined),
    [
      { value: "off", name: "Off" },
      { value: "haiku", name: "Haiku" },
      { value: "opus", name: "Opus 5.5" },
    ],
    "the list's default entry is no advisor",
  );
  assert.deepEqual(values(advisorOptions([], undefined)), ["off"]);
  assert.deepEqual(
    values(advisorOptions(list, "gone")),
    ["off", "haiku", "opus", "gone"],
    "an advisor the list lacks is shown, never another",
  );
  assert.deepEqual(values(advisorOptions(list, "opus")), ["off", "haiku", "opus"]);
});

test("an effort the new model does not take goes back to default", () => {
  assert.deepEqual(
    settleChoice(list, choice("opus", "high", "plan")),
    choice("opus", "default", "plan"),
  );
  assert.equal(settleChoice(list, choice("opus", "low", "normal")).effort, "low");
  assert.equal(settleChoice(list, choice("haiku", "low", "normal")).effort, "default");
  assert.equal(DEFAULT_WORD, "default");
});

test("the word that leaves a mode ends that mode and only that one", () => {
  const word = (to: SessionChoice["mode"], from: SessionChoice["mode"], stored = false) =>
    SessionWord.change(to, from, stored);
  assert.equal(word("plan", "normal"), "/plan on");
  assert.equal(word("bypass", "plan", true), "/bypass on");
  assert.equal(word("normal", "bypass", true), "/bypass off");
  assert.equal(word("normal", "plan"), "/plan off");
  assert.equal(
    word("normal", "plan", true),
    "/bypass off",
    "`/plan off` alone would return to the stored bypass",
  );
  assert.equal(word("plan", "plan"), undefined);
  assert.equal(SessionWord.model("opus"), "/model opus");
  assert.equal(SessionWord.effort("default"), "/effort default");
  assert.equal(SessionWord.mode("plan"), "/plan on");
  assert.equal(SessionWord.mode("bypass"), "/bypass on");
  assert.equal(SessionWord.mode("normal"), "/bypass off");
  assert.equal(SessionWord.advisor("opus"), "/advisor opus");
  assert.equal(SessionWord.advisor(undefined), "/advisor off");
});

test("the words are confirmed by what the line reports", () => {
  const settings = (
    model = "opus",
    effort = "high",
    mode: SessionChoice["mode"] = "normal",
    bypass = false,
  ): ThreadSettings => ({
    choice: choice(model, effort, mode),
    bypass,
  });
  const confirms = SessionWord.confirms;
  assert.equal(confirms("/model opus", settings()), true);
  assert.equal(confirms("/model haiku", settings()), false);
  assert.equal(confirms("/effort high", settings()), true);
  assert.equal(confirms("/effort low", settings()), false);
  const advised: ThreadSettings = {
    ...settings(),
    choice: { ...choice("opus", "high", "normal"), advisor: "haiku" },
  };
  assert.equal(confirms("/advisor haiku", advised), true);
  assert.equal(confirms("/advisor opus", advised), false);
  assert.equal(confirms("/advisor off", advised), false, "one runs: off is not in force");
  assert.equal(confirms("/advisor off", settings()), true, "none runs: off is in force");
  assert.equal(confirms("/advisor haiku", settings()), false);
  assert.equal(confirms("/bypass on", settings("opus", "high", "bypass", true)), true);
  assert.equal(
    confirms("/bypass on", settings("opus", "high", "normal", true)),
    false,
    "stored, but not in force",
  );
  assert.equal(confirms("/bypass off", settings()), true);
  assert.equal(confirms("/bypass off", settings("opus", "high", "bypass", true)), false);
  assert.equal(
    confirms("/bypass off", settings("opus", "high", "plan", true)),
    false,
    "plan over a stored bypass is not off",
  );
  assert.equal(
    confirms("/bypass off", settings("opus", "high", "normal", true)),
    false,
    "normal over a stored bypass is not off",
  );
  assert.equal(confirms("/plan on", settings("opus", "high", "plan")), true);
  assert.equal(confirms("/plan on", settings()), false);
  assert.equal(confirms("/plan off", settings("opus", "high", "bypass", true)), true);
  assert.equal(confirms("/plan off", settings("opus", "high", "plan")), false);
  assert.equal(confirms("/stop", settings()), false, "no other word is one that sets a value");
  assert.equal(confirms("/model", settings()), false);
  assert.equal(confirms("/model a b", settings("a b")), false);
});
