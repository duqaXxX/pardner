/** What the app reads of the session settings: the shared fixtures, the pickers' options and the terminal's words. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessage } from "../../../desktop/pages/shared/reading/message.ts";
import {
  advisorOptions,
  DEFAULT_WORD,
  defaultSwitches,
  effortOptions,
  modeHelp,
  modelOptions,
  type ProfileModel,
  readProfileModel,
  type SessionChoice,
  SessionWord,
  type Switches,
  settleChoice,
  switchesTitle,
  type ThreadSettings,
  threadSwitches,
  withSwitches,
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
      runs?: string;
    } | null;
  }>("content-vectors", "thread-settings-content");
  assert.ok(cases.length >= 9);
  assert.ok(cases.some((c) => c.settings?.runs !== undefined));
  for (const c of cases) {
    const expected = c.settings && {
      choice: {
        model: c.settings.model,
        effort: c.settings.effort,
        mode: c.settings.mode,
        ...(c.settings.advisor !== undefined && { advisor: c.settings.advisor }),
      },
      bypass: c.settings.bypass,
      ...(c.settings.runs !== undefined && { runs: c.settings.runs }),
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

// Mode and Bypass are two switches: the four states, as the two controls show them.
const N: Switches = { plan: false, bypass: false };
const B: Switches = { plan: false, bypass: true };
const P: Switches = { plan: true, bypass: false };
const PB: Switches = { plan: true, bypass: true };

test("a channel's defaults carry plan with bypass as `plan` beside the bypass mode, and no other `plan` reads", () => {
  const defaults = (value: unknown) => message({ markdown: "x", defaults: value }).defaults;
  const base = { model: "m", effort: "e" };
  assert.deepEqual(defaults({ ...base, mode: "bypass", plan: true }), {
    ...base,
    mode: "bypass",
    plan: true,
  });
  assert.deepEqual(defaults({ ...base, mode: "bypass", plan: true, advisor: "opus" }), {
    ...base,
    mode: "bypass",
    plan: true,
    advisor: "opus",
  });
  assert.equal("plan" in (defaults({ ...base, mode: "bypass" }) ?? {}), false);
  for (const bad of [false, null, 1, "true", {}])
    assert.equal(defaults({ ...base, mode: "bypass", plan: bad }), undefined, JSON.stringify(bad));
  for (const mode of ["normal", "plan"])
    assert.equal(defaults({ ...base, mode, plan: true }), undefined, `plan beside ${mode}`);
});

test("a thread's settings have no `plan` key: one is skipped like any key the app does not know", () => {
  const settings = (value: unknown) => message({ markdown: "x", settings: value }).settings;
  const base = { model: "m", effort: "e", mode: "normal", bypass: false };
  for (const plan of [true, "x"])
    assert.deepEqual(settings({ ...base, plan }), {
      choice: { model: "m", effort: "e", mode: "normal" },
      bypass: false,
    });
});

test("a thread's settings may name the mode in force as `runs`, 1 to 64 characters; any other value leaves them unread", () => {
  const settings = (value: unknown) => message({ markdown: "x", settings: value }).settings;
  const base = { model: "m", effort: "e", mode: "normal", bypass: false };
  const choice = { model: "m", effort: "e", mode: "normal" };
  assert.deepEqual(settings(base), { choice, bypass: false }, "no key is added");
  for (const runs of ["a", "auto", "accept edits", "x".repeat(64), "\u{1F642}".repeat(64)])
    assert.deepEqual(settings({ ...base, runs }), { choice, bypass: false, runs }, runs);
  for (const runs of ["", "x".repeat(65), "\u{1F642}".repeat(65), null, 1, true, ["auto"], {}])
    assert.equal(settings({ ...base, runs }), undefined, JSON.stringify(runs));
  assert.equal(
    message({ markdown: "x", defaults: { model: "m", effort: "e", mode: "normal", runs: "" } })
      .defaults?.mode,
    "normal",
    "defaults have no such key",
  );
});

test("a channel's defaults read as the two switches, and the two switches write as defaults", () => {
  const rows: [Switches, Partial<SessionChoice>][] = [
    [N, { mode: "normal" }],
    [B, { mode: "bypass" }],
    [P, { mode: "plan" }],
    [PB, { mode: "bypass", plan: true }],
  ];
  const base = { model: "opus", effort: "high", advisor: "haiku" };
  for (const [switches, wire] of rows) {
    assert.deepEqual(defaultSwitches({ ...base, ...wire } as SessionChoice), switches);
    for (const [, from] of rows)
      assert.deepEqual(
        withSwitches({ ...base, ...from } as SessionChoice, switches),
        { ...base, ...wire },
        `from ${JSON.stringify(from)}`,
      );
  }
});

test("a thread's settings read as the two switches: bypass is the mode in force, or what follows the plan", () => {
  const read = (mode: SessionChoice["mode"], bypass: boolean) =>
    threadSwitches({ choice: choice("opus", "high", mode), bypass });
  assert.deepEqual(read("normal", false), N);
  assert.deepEqual(read("normal", true), N, "stored on while another mode runs: not in force");
  assert.deepEqual(read("bypass", true), B);
  assert.deepEqual(read("bypass", false), B, "a folder whose own settings start in bypass");
  assert.deepEqual(read("plan", false), P);
  assert.deepEqual(read("plan", true), PB);
});

test("each pair of switches has its help line and its name", () => {
  assert.equal(
    modeHelp(N),
    "The bot uses the permission mode your Claude Code settings give on its Mac. In auto mode, most actions run without asking.",
  );
  assert.equal(modeHelp(B), "The bot acts without asking. Use only in folders you trust.");
  assert.equal(
    modeHelp(P),
    "The bot proposes a plan first. Once you approve it, it works in your default mode.",
  );
  assert.equal(
    modeHelp(PB),
    "The bot proposes a plan first. Once you approve it, it works without asking.",
  );
  assert.deepEqual([N, B, P, PB].map(switchesTitle), [
    "Default",
    "Bypass permissions",
    "Plan",
    "Plan, then bypass permissions",
  ]);
});

test("a set-up's words from any defaults to any other: /plan first for Plan with On, /bypass first for the rest", () => {
  const off = "/bypass off";
  const on = "/bypass on";
  const pairs: [Switches | undefined, Switches, string[]][] = [
    [N, N, []],
    [N, B, [on]],
    [N, P, ["/plan on"]],
    [N, PB, ["/plan on", on]],
    [B, N, [off]],
    [B, B, []],
    [B, P, [off, "/plan on"]],
    [B, PB, ["/plan on"]],
    [P, N, ["/plan off"]],
    [P, B, [on, "/plan off"]],
    [P, P, []],
    // The plan word goes also where plan is already on: nothing before `/bypass on` says the bot still plans.
    [P, PB, ["/plan on", on]],
    [PB, N, [off, "/plan off"]],
    [PB, B, ["/plan off"]],
    [PB, P, [off, "/plan on"]],
    [PB, PB, []],
    // Nothing said yet: both switches are set, whatever the bot holds.
    [undefined, N, [off, "/plan off"]],
    [undefined, B, [on, "/plan off"]],
    [undefined, P, [off, "/plan on"]],
    [undefined, PB, ["/plan on", on]],
  ];
  for (const [from, to, words] of pairs)
    assert.deepEqual(
      SessionWord.defaults(to, from),
      words,
      `${from ? switchesTitle(from) : "unknown"} to ${switchesTitle(to)}`,
    );
});

test("the defaults are never bypass without plan between two words, unless the old or the chosen default is Bypass", () => {
  const all: Switches[] = [
    { plan: false, bypass: false },
    { plan: false, bypass: true },
    { plan: true, bypass: false },
    { plan: true, bypass: true },
  ];
  const alone = ({ plan, bypass }: Switches) => bypass && !plan;
  const safe = all.filter((one) => !alone(one));
  // The words from what the bot said, and the words for a bot that has said nothing and holds `from`.
  for (const to of safe)
    for (const from of safe)
      for (const known of [from, undefined]) {
        let now = from;
        for (const word of SessionWord.defaults(to, known)) {
          now = word.startsWith("/plan")
            ? { ...now, plan: word === "/plan on" }
            : { ...now, bypass: word === "/bypass on" };
          assert.ok(
            !alone(now),
            `${switchesTitle(from)} to ${switchesTitle(to)}${known ? "" : ", unknown"}: ${word}`,
          );
        }
        assert.deepEqual(now, to);
      }
});

test("the words of the switches and of the values", () => {
  assert.equal(SessionWord.plan(true), "/plan on");
  assert.equal(SessionWord.plan(false), "/plan off");
  assert.equal(SessionWord.bypass(true), "/bypass on");
  assert.equal(SessionWord.bypass(false), "/bypass off");
  assert.equal(SessionWord.model("opus"), "/model opus");
  assert.equal(SessionWord.effort("default"), "/effort default");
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
  const planning = (bypass: boolean): ThreadSettings => ({
    ...settings("opus", "high", "plan", bypass),
    runs: "plan",
  });
  assert.equal(confirms("/bypass on", planning(true)), true, "on for after the plan");
  assert.equal(confirms("/bypass on", planning(false)), false);
  assert.equal(
    confirms("/bypass on", settings("opus", "high", "plan", true)),
    false,
    "a bot from before the two switches leaves plan on this word: still planning is no success",
  );
  assert.equal(confirms("/bypass off", planning(false)), true, "off, and plan stays");
  assert.equal(confirms("/bypass off", planning(true)), false);
  assert.equal(confirms("/plan on", settings("opus", "high", "plan")), true);
  assert.equal(confirms("/plan on", settings()), false);
  assert.equal(confirms("/plan off", settings("opus", "high", "bypass", true)), true);
  assert.equal(confirms("/plan off", settings("opus", "high", "plan")), false);
  assert.equal(confirms("/stop", settings()), false, "no other word is one that sets a value");
  assert.equal(confirms("/model", settings()), false);
  assert.equal(confirms("/model a b", settings("a b")), false);
});
