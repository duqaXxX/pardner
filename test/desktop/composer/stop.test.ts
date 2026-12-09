/**
 * `Stop` and the words a thread's settings send (composer design 9): cases of Swift's `SessionSettingsComposerTests` for a thread's
 * composer, and of the activity row's `Stop` (`ThreadPanel.swift:365-405`): a control prompt to the session's bot in its thread.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isSendable, type Outgoing } from "../../../desktop/composer-rules.ts";
import {
  canCommand,
  chooseEffort,
  chooseMode,
  chooseModel,
  controlPrompt,
  STOP,
  stop,
} from "../../../desktop/pages/composer/model/control.ts";
import { IDLE, press } from "../../../desktop/pages/composer/model/gate.ts";
import {
  NOT_REPORTED,
  settingsOff,
  settingsView,
  valuesOff,
} from "../../../desktop/pages/composer/model/settings.ts";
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
const text = (message: Outgoing | undefined) =>
  message?.is === "prompt" ? message.text : undefined;

test("Stop sends /stop as a control prompt to the thread's bot, in the thread", () => {
  const made = controlPrompt(world(), STOP);
  assert.deepEqual(made, {
    is: "prompt",
    channel: CHANNEL_ID,
    bot: id(MINI),
    thread: THREAD,
    text: "/stop",
    files: [],
    control: true,
  });
  assert.equal(STOP, "/stop");
  assert.equal(isSendable(made), true, "the contract takes it as it is");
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
  const words = ["plan", "bypass", "normal"].map((mode) => text(chooseMode(w, mode as "plan")));
  assert.deepEqual(
    words,
    ["/plan on", "/bypass on", "/bypass off"],
    "Normal ends plan and bypass alike, whatever runs",
  );
  for (const mode of ["plan", "bypass", "normal"] as const) {
    const made = chooseMode(w, mode);
    assert.ok(made?.is === "prompt");
    assert.equal(made.control, true);
    assert.deepEqual(made.thread, THREAD);
    assert.equal(made.bot, id(MINI));
  }
});

test("a thread with reported settings has all three rows on", () => {
  const w = world(RUNNING);
  assert.equal(settingsOff(w), undefined);
  assert.equal(valuesOff(w), undefined);
});

test("a change sends its word as a control prompt in the thread, and the picker keeps showing what the bot reported", () => {
  const w = world({ model: "default", effort: "default", mode: "normal", bypass: false });
  const sent = [chooseModel(w, "opus"), chooseEffort(w, "low"), chooseMode(w, "plan")];
  assert.deepEqual(sent.map(text), ["/model opus", "/effort low", "/plan on"]);
  for (const made of sent) {
    assert.ok(made?.is === "prompt");
    assert.equal(made.control, true);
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
  for (const value of ["opus\n/bypass on", "a b", "opus ", "", "a\tb", "a\u2028b", "a\u00a0b"]) {
    assert.equal(chooseModel(w, value), undefined, JSON.stringify(value));
    assert.equal(chooseEffort(w, value), undefined, JSON.stringify(value));
  }
  assert.equal(text(chooseModel(w, "claude-opus-4.5[1m]")), "/model claude-opus-4.5[1m]");
});

test("a value already in force sends nothing", () => {
  const w = world({ model: "opus", effort: "low", mode: "plan", bypass: false });
  assert.equal(chooseModel(w, "opus"), undefined);
  assert.equal(chooseEffort(w, "low"), undefined);
  assert.equal(chooseMode(w, "plan"), undefined);
});

test("Normal leaves the plan or the bypass that is in force", () => {
  const pick = (mode: string, bypass: boolean, to: "normal" | "plan" | "bypass") =>
    text(chooseMode(world({ model: "default", effort: "default", mode, bypass }), to));
  assert.equal(
    pick("plan", true, "normal"),
    "/bypass off",
    "plan over a stored bypass ends by /bypass off",
  );
  assert.equal(pick("plan", true, "plan"), undefined, "the mode already in force sends nothing");
  assert.equal(pick("plan", true, "bypass"), "/bypass on");
  assert.equal(pick("bypass", true, "normal"), "/bypass off");
  assert.equal(pick("plan", false, "normal"), "/plan off");
  assert.equal(pick("normal", false, "plan"), "/plan on");
});

test("a thread of a removed bot, and the channel's composer, have the settings off with no reason", () => {
  assert.equal(settingsOff(where(conversation(), threadPlace(REMOVED))), "");
  assert.equal(settingsOff(where(conversation(), CHANNEL_PLACE)), "");
  const off = where(conversation(), threadPlace(REMOVED));
  assert.equal(chooseMode(off, "plan"), undefined);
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
    { value: "normal", name: "Normal" },
    { value: "plan", name: "Plan" },
    { value: "bypass", name: "Bypass" },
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
  assert.equal(view.off, undefined);
});

test("a composer that cannot command has the whole popover off, with no reason", () => {
  const view = settingsView(where(conversation(), CHANNEL_PLACE));
  assert.equal(view.off, "");
  const removed = settingsView(where(conversation(), threadPlace(REMOVED)));
  assert.equal(removed.off, "");
  assert.equal(removed.mode.off, "");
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
