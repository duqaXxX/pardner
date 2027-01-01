/**
 * `Stop` and what a thread's settings send (composer design 9, messages design 9): for a thread's
 * composer, and the activity row's `Stop`: a control to the session's bot in its thread.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isSendable, type Outgoing } from "../../../app/composer-rules.ts";
import {
  canCommand,
  chooseEffort,
  chooseModel,
  chooseSwitch,
  commandLine,
  pressSwitch,
  stop,
} from "../../../app/pages/composer/model/control.ts";
import { IDLE, press } from "../../../app/pages/composer/model/gate.ts";
import {
  NOT_REPORTED,
  settingsOff,
  settingsView,
  valuesOff,
} from "../../../app/pages/composer/model/settings.ts";
import type { Switches } from "../../../app/pages/shared/reading/session-settings.ts";
import { hexOf } from "../reading/fixtures.ts";
import {
  ALICE,
  BOBS,
  CHANNEL_ID,
  CHANNEL_PLACE,
  conversation,
  devices,
  id,
  MINE,
  MINI,
  PEOPLE,
  REMOVED,
  threadPlace,
} from "./rig.ts";
import { where, withProfile, withSettings } from "./world.ts";

const MODELS = [
  { value: "default", name: "Default (recommended)", effort: ["low", "high"] },
  { value: "haiku", name: "Haiku" },
  { value: "opus", name: "Opus 5.5", effort: ["low", "high"] },
];
const RUNNING = { model: "opus", effort: "high", mode: "normal", bypass: false };
const THREAD = { device: id(ALICE), name: hexOf(1, 16) };

/** The owner's thread with mini's profile (the model list), and what the bot reported, when it did. */
const world = (settings?: Record<string, unknown>, models: unknown[] = MODELS) => {
  const profiled = withProfile(conversation(), MINI, { name: "mini", models });
  return where(settings ? withSettings(profiled, settings) : profiled, threadPlace(MINE));
};
/** The control as the owner would type it. */
const text = (message: Outgoing | undefined) =>
  message?.is === "control" ? commandLine(message) : undefined;

test("Stop sends a stop control to the thread's bot, in the thread", () => {
  const made = stop(world());
  assert.deepEqual(made, {
    is: "control",
    channel: CHANNEL_ID,
    bot: id(MINI),
    thread: THREAD,
    do: "stop",
    files: [],
  });
  assert.equal(text(made), "/stop");
  assert.equal(isSendable(made), true, "the contract takes it as it is");
});

test("a row of a control that did not go says it as the owner would type it", () => {
  for (const [fields, line] of [
    [{ do: "set", model: "opus" }, "/model opus"],
    [{ do: "set", effort: "high" }, "/effort high"],
    [{ do: "set", plan: false, bypass: false }, "/plan off, /bypass-permissions off"],
    [{ do: "set", folder: "/srv/a b" }, "/bind /srv/a b"],
    [{ do: "set", folder: null }, "/unbind"],
    [{ do: "set" }, ""],
    [{ do: "stop" }, "/stop"],
    [{ panel: "word", text: "/help" }, ""],
  ] as const)
    assert.equal(commandLine(fields), line, JSON.stringify(fields));
});

test("Stop is not behind the send's gate: it goes while a long prompt's send awaits its answer, and a held key sends nothing", () => {
  const sending = press(IDLE).gate;
  assert.equal(sending.sending, true, "a normal send is awaiting its answer");
  assert.equal(text(stop(world())), "/stop", "Swift's command has no gate");
  assert.equal(text(stop(world(), {})), "/stop");
  assert.equal(text(stop(world(), { repeat: false })), "/stop");
  assert.equal(stop(world(), { repeat: true }), undefined, "a held key");
});

test("Stop is off where the composer cannot command: a channel, a thread not read, a removed bot, a bot of another person, people's thread, devices not read", () => {
  const off = (w: ReturnType<typeof where>) => {
    assert.equal(canCommand(w), false);
    assert.equal(stop(w), undefined);
  };
  off(where(conversation(), CHANNEL_PLACE));
  off(where(conversation(), threadPlace(`${hexOf(ALICE, 32)}${hexOf(77, 16)}`)));
  off(where(conversation(), threadPlace(REMOVED)));
  off(where(conversation(), threadPlace(BOBS)));
  off(where(conversation(), threadPlace(PEOPLE)));
  off(where(conversation(), threadPlace(MINE), null));
  assert.equal(canCommand(world()), true);
});

test("a thread whose bot has not reported its settings offers the mode alone and says why the rest is off", () => {
  const w = world();
  assert.equal(settingsOff(w), undefined, "the mode words need no report");
  assert.equal(
    valuesOff(w),
    "Available once the bot has reported this thread's settings, with its first reply",
  );
  assert.equal(valuesOff(w), NOT_REPORTED);
  assert.equal(chooseModel(w, "opus"), undefined);
  assert.equal(chooseEffort(w, "low"), undefined);
  const presses = [
    ["plan", false],
    ["plan", true],
    ["bypass", false],
    ["bypass", true],
  ] as const;
  assert.deepEqual(
    presses.map(([which, on]) => text(chooseSwitch(w, which, on))),
    ["/plan off", "/plan on", "/bypass-permissions off", "/bypass-permissions on"],
    "each press sends the setting of its own switch",
  );
  for (const [which, on] of presses) {
    const made = chooseSwitch(w, which, on);
    assert.ok(made?.is === "control");
    assert.equal(made.do, "set");
    assert.deepEqual(made.thread, THREAD);
    assert.equal(made.bot, id(MINI));
  }
});

test("before a report, Normal turns bypass off and leaves plan in one set: plan off alone would put a Plan + Bypass thread in bypass; every other press sets one", () => {
  const w = world();
  const words = (which: keyof Switches, on: boolean) => text(pressSwitch(w, which, on));
  assert.equal(words("plan", false), "/plan off, /bypass-permissions off");
  assert.equal(words("plan", true), "/plan on");
  assert.equal(words("bypass", false), "/bypass-permissions off");
  assert.equal(words("bypass", true), "/bypass-permissions on");
  const made = pressSwitch(w, "plan", false);
  assert.ok(made?.is === "control");
  assert.deepEqual(made.thread, THREAD);
  assert.equal(isSendable(made), true);
  assert.equal(
    text(pressSwitch(inState("PB"), "plan", false)),
    "/plan off",
    "after a report, Mode moves Mode alone",
  );
  assert.equal(text(pressSwitch(inState("P"), "plan", true)), "/plan on");
  assert.equal(pressSwitch(where(conversation(), threadPlace(REMOVED)), "plan", false), undefined);
});

test("On and then Off, pressed before the bot answered the first: the Off press sends its word", () => {
  // Both presses are judged against the same report: the reading has not moved between them.
  const reported = inState("P");
  assert.equal(text(chooseSwitch(reported, "bypass", true)), "/bypass-permissions on");
  assert.equal(text(chooseSwitch(reported, "bypass", false)), "/bypass-permissions off");
  assert.equal(text(pressSwitch(reported, "bypass", false)), "/bypass-permissions off");
});

test("Normal and then Plan, pressed before the bot answered the first: the Plan press sends its word", () => {
  // With bypass after the plan, `/plan off` alone would leave bypass in force with no plan.
  const reported = inState("PB");
  assert.equal(text(chooseSwitch(reported, "plan", false)), "/plan off");
  assert.equal(text(chooseSwitch(reported, "plan", true)), "/plan on");
});

test("a thread with reported settings has all three rows on", () => {
  const w = world(RUNNING);
  assert.equal(settingsOff(w), undefined);
  assert.equal(valuesOff(w), undefined);
});

test("a change sends a set in the thread, and the picker keeps showing what the bot reported", () => {
  const w = world({ model: "default", effort: "default", mode: "normal", bypass: false });
  const sent = [chooseModel(w, "opus"), chooseEffort(w, "low"), chooseSwitch(w, "plan", true)];
  assert.deepEqual(sent.map(text), ["/model opus", "/effort low", "/plan on"]);
  for (const made of sent) {
    assert.ok(made?.is === "control");
    assert.equal(made.do, "set");
    assert.equal(made.bot, id(MINI));
    assert.deepEqual(made.thread, THREAD);
    assert.equal(isSendable(made), true);
  }
  const view = settingsView(w);
  assert.equal(view.model.value, "default", "never an optimistic value");
  assert.equal(view.effort.value, "default");
  assert.equal(view.mode.value, "normal");
  assert.deepEqual(settingsView(w), view, "after the sends, the same");
});

test("a model or effort value with a space or a newline sends nothing: the bot would read a second argument or a command", () => {
  const w = world({ model: "default", effort: "default", mode: "normal", bypass: false });
  for (const value of [
    "opus\n/bypass-permissions on",
    "a b",
    "opus ",
    "",
    "a\tb",
    "a\u2028b",
    "a\u00a0b",
  ]) {
    assert.equal(chooseModel(w, value), undefined, JSON.stringify(value));
    assert.equal(chooseEffort(w, value), undefined, JSON.stringify(value));
  }
  assert.equal(text(chooseModel(w, "claude-opus-4.5[1m]")), "/model claude-opus-4.5[1m]");
});

test("a value already in force sends nothing", () => {
  const w = world({ model: "opus", effort: "low", mode: "plan", bypass: false });
  assert.equal(chooseModel(w, "opus"), undefined);
  assert.equal(chooseEffort(w, "low"), undefined);
});

// The four states of a thread, as a bot that names the mode in force reports them.
const STATES = {
  N: { mode: "normal", bypass: false, runs: "auto" },
  B: { mode: "bypass", bypass: true, runs: "bypass" },
  P: { mode: "plan", bypass: false, runs: "plan" },
  PB: { mode: "plan", bypass: true, runs: "plan" },
};
type State = keyof typeof STATES;
const SWITCHES: Record<State, Switches> = {
  N: { plan: false, bypass: false },
  B: { plan: false, bypass: true },
  P: { plan: true, bypass: false },
  PB: { plan: true, bypass: true },
};
const inState = (state: State) => world({ model: "default", effort: "default", ...STATES[state] });

test("a press moves one switch of a thread: each state by each press, one word or none, and Plan and Off their word in every state", () => {
  const sent: Record<State, [string?, string?, string?, string?]> = {
    //    Normal       Plan        Off            On
    N: [undefined, "/plan on", "/bypass-permissions off", "/bypass-permissions on"],
    B: [undefined, "/plan on", "/bypass-permissions off", undefined],
    P: ["/plan off", "/plan on", "/bypass-permissions off", "/bypass-permissions on"],
    PB: ["/plan off", "/plan on", "/bypass-permissions off", undefined],
  };
  for (const state of Object.keys(sent) as State[]) {
    const w = inState(state);
    assert.deepEqual(
      [
        text(chooseSwitch(w, "plan", false)),
        text(chooseSwitch(w, "plan", true)),
        text(chooseSwitch(w, "bypass", false)),
        text(chooseSwitch(w, "bypass", true)),
      ],
      sent[state],
      state,
    );
  }
});

test("from any state of a thread to any other: Mode first into plan, Bypass first out of it, and bypass is never in force on the way to a plan", () => {
  // What the bot does with a word (design, Transitions).
  const after = (from: Switches, word: string): Switches =>
    word.startsWith("/plan")
      ? { ...from, plan: word === "/plan on" }
      : { ...from, bypass: word === "/bypass-permissions on" };
  const press = (from: Switches, which: keyof Switches, on: boolean) => {
    const state = (Object.keys(SWITCHES) as State[]).find(
      (s) => SWITCHES[s].plan === from.plan && SWITCHES[s].bypass === from.bypass,
    );
    assert.ok(state);
    return text(chooseSwitch(inState(state), which, on));
  };
  const paths: Record<State, Record<State, string[]>> = {
    N: {
      N: [],
      B: ["/bypass-permissions on"],
      P: ["/plan on"],
      PB: ["/plan on", "/bypass-permissions on"],
    },
    B: {
      N: ["/bypass-permissions off"],
      B: [],
      P: ["/plan on", "/bypass-permissions off"],
      PB: ["/plan on"],
    },
    P: {
      N: ["/plan off"],
      B: ["/plan off", "/bypass-permissions on"],
      P: [],
      PB: ["/bypass-permissions on"],
    },
    PB: {
      N: ["/bypass-permissions off", "/plan off"],
      B: ["/plan off"],
      P: ["/bypass-permissions off"],
      PB: [],
    },
  };
  for (const from of Object.keys(paths) as State[]) {
    for (const to of Object.keys(paths) as State[]) {
      const end = SWITCHES[to];
      const order: (keyof Switches)[] =
        SWITCHES[from].plan && !end.bypass ? ["bypass", "plan"] : ["plan", "bypass"];
      let now = SWITCHES[from];
      const words: string[] = [];
      for (const which of order) {
        if (now[which] === end[which]) continue;
        const word = press(now, which, end[which]);
        if (word === undefined) continue;
        words.push(word);
        now = after(now, word);
        if (end.plan)
          assert.ok(now.plan || !now.bypass || from === "B", `${from} to ${to}: ${word}`);
      }
      assert.deepEqual(words, paths[from][to], `${from} to ${to}`);
      assert.deepEqual(now, end, `${from} to ${to}`);
    }
  }
});

test("while a thread plans, Bypass On can be pressed whether or not the bot's settings name the mode in force", () => {
  const w = world({ model: "default", effort: "default", mode: "plan", bypass: false });
  assert.equal(text(chooseSwitch(w, "bypass", true)), "/bypass-permissions on");
  const view = settingsView(w);
  assert.equal(view.bypass.off, undefined);
  assert.deepEqual(view.bypass.options, [
    { value: "off", name: "Off" },
    { value: "on", name: "On" },
  ]);
});

test("the two switches show what the bot reported, with the help line of the pair and the note under Plan", () => {
  const note =
    "While it plans, shell commands can run without asking when auto mode is available, and an edit you approve is written.";
  const shows = (state: State) => {
    const { mode, bypass, help, planNote } = settingsView(inState(state));
    return [mode.value, bypass.value, help, planNote];
  };
  assert.deepEqual(shows("N"), [
    "normal",
    "off",
    "The bot uses the permission mode your Claude Code settings give on its Mac. In auto mode, most actions run without asking.",
    undefined,
  ]);
  assert.deepEqual(shows("B"), [
    "normal",
    "on",
    "The bot acts without asking. Use only in folders you trust.",
    undefined,
  ]);
  assert.deepEqual(shows("P"), [
    "plan",
    "off",
    "The bot proposes a plan first. Once you approve it, it works in your default mode.",
    note,
  ]);
  assert.deepEqual(shows("PB"), [
    "plan",
    "on",
    "The bot proposes a plan first. Once you approve it, it works without asking.",
    note,
  ]);
  const kept = settingsView(
    world({ model: "default", effort: "default", mode: "normal", bypass: true }),
  );
  assert.equal(kept.bypass.value, "off", "stored on while another mode runs: not in force");
});

test("a thread of a removed bot, and the channel's composer, have the settings off with no reason", () => {
  assert.equal(settingsOff(where(conversation(), threadPlace(REMOVED))), "");
  assert.equal(settingsOff(where(conversation(), CHANNEL_PLACE)), "");
  const off = where(conversation(), threadPlace(REMOVED));
  assert.equal(chooseSwitch(off, "plan", true), undefined);
  assert.equal(chooseSwitch(off, "bypass", true), undefined);
  assert.equal(chooseModel(off, "opus"), undefined);
});

test("the settings words: This thread uses, Model, Effort, Mode, Default first, Not for this model", () => {
  const view = settingsView(world(RUNNING));
  assert.equal(view.heading, "This thread uses");
  assert.equal(view.footnote, "Applies to this thread only");
  assert.deepEqual(
    view.model.options.map((o) => [o.value, o.name]),
    [
      ["default", "Default (recommended)"],
      ["haiku", "Haiku"],
      ["opus", "Opus 5.5"],
    ],
  );
  assert.equal(view.model.value, "opus");
  assert.deepEqual(
    view.effort.options?.map((o) => o.value),
    ["default", "low", "high"],
    "Default first",
  );
  assert.equal(view.effort.value, "high");
  assert.deepEqual(view.mode.options, [
    { value: "normal", name: "Default" },
    { value: "plan", name: "Plan" },
  ]);
  assert.deepEqual(view.bypass.options, [
    { value: "off", name: "Off" },
    { value: "on", name: "On" },
  ]);
  assert.equal(view.mode.value, "normal");
  assert.equal(view.model.off, undefined);
  // A model that takes no effort: the picker says so and keeps the value.
  const haiku = settingsView(world({ ...RUNNING, model: "haiku", effort: "default" }));
  assert.equal(haiku.effort.options, undefined);
  assert.equal(haiku.effort.notForModel, "Not for this model");
  assert.equal(haiku.effort.value, "default");
  // Default is first even when the profile's list leaves it out; the current value is added when the list lacks it.
  const lacking = settingsView(
    world({ ...RUNNING, model: "sonnet" }, [{ value: "opus", name: "Opus" }]),
  );
  assert.deepEqual(
    lacking.model.options.map((o) => o.value),
    ["default", "opus", "sonnet"],
  );
});

test("before the first report Model and Effort are off with their reason and hold no value, Mode works", () => {
  const view = settingsView(world());
  assert.equal(view.model.off, NOT_REPORTED);
  assert.equal(view.effort.off, NOT_REPORTED);
  assert.equal(view.mode.off, undefined);
  assert.equal(view.model.value, undefined);
  assert.deepEqual(view.model.options, []);
  assert.equal(view.mode.value, undefined);
  assert.equal(view.bypass.value, undefined);
  assert.equal(view.bypass.off, undefined);
  assert.equal(view.help, undefined, "no line for switches nobody reported");
  assert.equal(view.planNote, undefined);
  assert.equal(view.off, undefined);
});

test("a composer that cannot command has the whole popover off, with no reason", () => {
  const view = settingsView(where(conversation(), CHANNEL_PLACE));
  assert.equal(view.off, "");
  const removed = settingsView(where(conversation(), threadPlace(REMOVED)));
  assert.equal(removed.off, "");
  assert.equal(removed.mode.off, "");
  assert.equal(removed.bypass.off, "");
});

test("a model's name is the bot's text: a direction override is a number, a stack of marks is counted", () => {
  const view = settingsView(
    world(RUNNING, [
      { value: "x", name: "\u202Eevil" },
      { value: "y", name: `a${"\u0301".repeat(40)}` },
    ]),
  );
  const shown = view.model.options.map((o) => o.name).join("|");
  assert.doesNotMatch(shown, /\u202E/u);
  assert.match(shown, /U\+202E/u);
  assert.match(shown, /more\]/u);
  assert.equal(
    view.model.options.find((o) => o.value === "x")?.value,
    "x",
    "the value sent is untouched",
  );
});

void devices;

test("the row of a bypass set that did not go reads as the word the owner types", () => {
  assert.equal(commandLine({ do: "set", bypass: true }), "/bypass-permissions on");
  assert.equal(commandLine({ do: "set", bypass: false }), "/bypass-permissions off");
});
