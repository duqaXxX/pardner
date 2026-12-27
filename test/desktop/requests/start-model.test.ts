/**
 * The message window (new thread window design, section 4): what it shows from the channel's defaults and the bot's profile, what its
 * pickers change, what Send sends, and the words of what it cannot do. Pure state and a stand-in `sendStart`; its page is in `start-page.window.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import type { DevicesState, HostApi, Results } from "../../../app/host-interface.ts";
import type { SetupWorld } from "../../../app/pages/requests/setup/model.ts";
import { type StartTarget, startView } from "../../../app/pages/requests/start/model.ts";
import { startRun } from "../../../app/pages/requests/start/run.ts";
import type { Presence } from "../../../app/pages/shared/presence.ts";
import {
  emptyReading,
  setOwn,
  takeProfile,
  takeViews,
} from "../../../app/pages/shared/reading/reading.ts";
import { INITIAL_CHOICE } from "../../../app/pages/shared/reading/session-settings.ts";
import { FAILED } from "../../../app/pages/shared/sentences.ts";
import { filled, hexOf, labelled, messageView } from "../reading/fixtures.ts";
import { ALICE, CHANNEL_ID, devices, KNOWN, MINI, MINI_ID, MODELS, PICO_ID } from "./setup-rig.ts";

const TARGET: StartTarget = { channel: CHANNEL_ID, bot: MINI_ID };

/** The window's world: alice's Mac, mini with its profile, and (unless `defaults` is false) mini's state with the channel's defaults. */
function rig(
  options: {
    defaults?: object | false;
    models?: boolean;
    folder?: string;
    late?: boolean;
    start?: boolean;
  } = {},
) {
  let reading = setOwn(emptyReading(), new Set([hexOf(ALICE, 32)]), new Set([MINI_ID, PICO_ID]));
  let list: DevicesState | undefined = devices();
  let faulted: string[] = [];
  let presence: Presence = { light: "connected", present: [MINI_ID] };
  let position = 0;
  const listeners = new Set<() => void>();
  let held: SetupWorld | undefined;
  const get = () => {
    held ??= { reading, devices: list, faulted, presence };
    return held;
  };
  const tell = () => {
    held = undefined;
    for (const listener of [...listeners]) listener();
  };
  const state = (defaults: object) => {
    reading = takeViews(reading, [
      messageView({
        position: ++position,
        kind: 8,
        sender: MINI,
        name: position,
        text: {
          folder: options.folder ?? "/srv/code/work/api",
          state: "usable",
          defaults,
          working: [],
          unbound: false,
        },
      }),
    ]);
    tell();
  };
  const arrive = () => {
    reading = takeProfile(reading, {
      do: "profile",
      bot: filled(MINI, 32),
      profile: {
        name: "mini",
        ...((options.models ?? true) && { models: MODELS }),
        root: "/srv/code",
        folders: [],
        ...((options.start ?? true) && { start: true }),
      },
    });
    if (options.defaults !== false) state(options.defaults ?? KNOWN);
    else tell();
  };
  if (!options.late) arrive();

  const calls: unknown[] = [];
  let answer: Results["start:send"] | Error = { is: "sent" };
  const host: Pick<HostApi, "sendStart"> = {
    sendStart: async (argument) => {
      calls.push(argument);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  const run = startRun(TARGET, {
    host,
    world: {
      get,
      subscribe(listener) {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
  });
  return {
    run,
    calls,
    /** How many listeners the run still has on the world. */
    listening: () => listeners.size,
    arrive,
    state,
    get view() {
      return startView(TARGET, get(), run.snapshot());
    },
    answers(next: typeof answer) {
      answer = next;
    },
    set(change: { devices?: DevicesState | null; faulted?: string[]; presence?: Presence }) {
      if (change.devices !== undefined) list = change.devices ?? undefined;
      // The page's store takes the labels from the same list.
      reading = labelled(reading, list);
      faulted = change.faulted ?? faulted;
      presence = change.presence ?? presence;
      tell();
    },
  };
}

test("the window opens on the channel's defaults for the bot, with the bot's name and every picker on", () => {
  const w = rig({ defaults: { ...KNOWN, advisor: "haiku" } });
  const { view } = w;
  assert.equal(view.title, "Send to mini");
  assert.deepEqual(view.choice, { ...KNOWN, advisor: "haiku" });
  assert.equal(view.pickersOff, undefined);
  assert.equal(view.canSend, true);
  assert.equal(view.offline, undefined);
  assert.deepEqual(view.sends, { ...KNOWN, advisor: "haiku" }, "Send sends all five values");
  assert.deepEqual(
    view.models.map((m) => m.value),
    ["default", "haiku", "opus"],
  );
});

test("Send sends the values as they were opened with, though none was changed", async () => {
  const w = rig();
  await w.run.send();
  assert.deepEqual(w.calls, [{ choice: KNOWN }]);
});

test("a pick changes the window's copy: the model settles the effort, and Plan with Bypass is the wire's mode bypass with plan", async () => {
  const w = rig();
  w.run.choose({ model: "haiku" });
  assert.equal(w.view.choice.model, "haiku");
  assert.equal(w.view.choice.effort, "default", "haiku takes no level");
  assert.equal(w.view.efforts, undefined);
  w.run.choose({ model: "opus" });
  w.run.choose({ effort: "low" });
  w.run.choose({ advisor: "haiku" });
  w.run.flip({ plan: true });
  assert.equal(w.view.planNote !== undefined, true, "Plan says what it does not hold back");
  assert.equal(w.view.sends?.mode, "plan");
  w.run.flip({ bypass: true });
  assert.deepEqual(w.view.sends, {
    model: "opus",
    effort: "low",
    mode: "bypass",
    plan: true,
    advisor: "haiku",
  });
  w.run.flip({ plan: false });
  assert.deepEqual(w.view.sends, {
    model: "opus",
    effort: "low",
    mode: "bypass",
    advisor: "haiku",
  });
  w.run.choose({ advisor: undefined });
  await w.run.send();
  assert.deepEqual(w.calls, [{ choice: { model: "opus", effort: "low", mode: "bypass" } }]);
});

test("the channel's defaults changing while the window is open change nothing it shows or sends", async () => {
  const w = rig();
  w.state({ model: "haiku", effort: "default", mode: "bypass" });
  assert.deepEqual(w.view.choice, KNOWN);
  w.run.flip({ plan: true });
  w.state({ model: "default", effort: "default", mode: "normal" });
  assert.equal(w.view.choice.model, "opus");
  await w.run.send();
  assert.deepEqual(w.calls, [{ choice: { ...KNOWN, mode: "plan" } }]);
});

test("a bot that reported no defaults: the pickers are off with the line, Send sends no choice, and the values are the app's start", async () => {
  const w = rig({ defaults: false });
  assert.equal(
    w.view.pickersOff,
    "mini has not reported this channel's defaults yet: the message is sent with them.",
  );
  assert.deepEqual(w.view.choice, INITIAL_CHOICE);
  assert.equal(w.view.sends, undefined);
  assert.equal(w.view.planNote, undefined);
  w.run.choose({ model: "haiku" });
  w.run.flip({ bypass: true });
  assert.deepEqual(w.view.choice, INITIAL_CHOICE, "a pick of an off picker is none");
  assert.equal(w.view.canSend, true, "the thread can still start");
  await w.run.send();
  assert.deepEqual(w.calls, [{}], "no start");
});

test("defaults that arrive after the window opened are the window's values, once", () => {
  const w = rig({ late: true });
  assert.notEqual(w.view.pickersOff, undefined);
  w.arrive();
  assert.equal(w.view.pickersOff, undefined);
  assert.deepEqual(w.view.choice, KNOWN);
});

test("an offline bot has its line, and Send stays on: the outbox delivers", () => {
  const w = rig();
  w.set({ presence: { light: "connected", present: [] } });
  assert.equal(w.view.offline, "mini is offline: the message is sent when it is back.");
  assert.equal(w.view.canSend, true);
  w.set({ presence: { light: "reconnecting", present: undefined } });
  assert.equal(w.view.offline, undefined, "an unknown light says nothing");
});

test("a bot known only by its pairing label is named in quotes, its initial taken bare", () => {
  const w = rig({ late: true });
  w.set({ devices: devices("mini-dev") });
  assert.equal(w.view.title, "Send to \u201cmini-dev\u201d");
  assert.equal(w.view.markName, "mini-dev");
});

test("Send is off before the devices are read, in a faulted channel and for a bot that is no active device", () => {
  const w = rig();
  w.set({ devices: null });
  assert.equal(w.view.canSend, false);
  w.set({ devices: devices() });
  assert.equal(w.view.canSend, true);
  w.set({ faulted: [CHANNEL_ID] });
  assert.equal(w.view.canSend, false);
  w.set({ faulted: [] });
  const gone = devices();
  w.set({ devices: { ...gone, rows: gone.rows.filter((row) => row.id !== MINI_ID) } });
  assert.equal(w.view.canSend, false);
});

test("a bot with no models reported keeps the pickers on with Default and what the defaults say", () => {
  const w = rig({ models: false });
  assert.equal(w.view.pickersOff, undefined);
  assert.deepEqual(
    w.view.models.map((m) => m.value),
    ["default", "opus"],
  );
});

test("Send says what main answered: sent is silent, a label gone, an empty draft and a long one are worded, and the window stays", async () => {
  const w = rig();
  w.answers({ is: "no-mention" });
  await w.run.send();
  assert.equal(w.view.problem, "The message no longer mentions mini.");
  assert.equal(w.view.sending, false);
  w.answers({ is: "no-items" });
  await w.run.send();
  assert.equal(w.view.problem, "No item of mini is ticked anymore.");
  w.answers({ is: "no-message" });
  await w.run.send();
  assert.equal(w.view.problem, "There is no message to send.");
  w.answers({ is: "now-command" });
  await w.run.send();
  assert.equal(w.view.problem, "The message is now a command: send it from the composer.");
  assert.equal(w.view.sending, false);
  w.answers({ is: "refused", line: "This message is too long to send." });
  await w.run.send();
  assert.equal(w.view.problem, "This message is too long to send.");
  w.answers(new Error("host gone"));
  await w.run.send();
  assert.equal(w.view.problem, FAILED);
  assert.equal(w.view.canSend, true, "a failed Send can be tried again");
  w.answers({ is: "sent" });
  await w.run.send();
  assert.equal(w.view.problem, undefined, "a new try takes back the last answer");
  assert.equal(w.view.sending, true, "sent: main closes the window, which takes no other press");
  assert.equal(w.view.canSend, false);
});

test("one Send at a time: a second press while one is out sends nothing, and the pickers wait", async () => {
  const w = rig();
  const first = w.run.send();
  const second = w.run.send();
  assert.equal(w.view.sending, true);
  assert.equal(w.view.canSend, false);
  w.run.choose({ model: "haiku" });
  assert.equal(w.view.choice.model, "opus");
  await Promise.all([first, second]);
  await settle();
  assert.equal(w.calls.length, 1);
});

test("the window offers its pickers only for a bot whose profile says it reads a thread's start", async () => {
  const w = rig({ start: false });
  assert.equal(w.view.pickersOff, "Update mini to choose these settings.");
  await w.run.send();
  await settle();
  assert.deepEqual(
    w.calls,
    [{}],
    "the message goes with no start: a bot without the key would ignore it",
  );
});

test("the run listens to the world only until the channel's defaults are read, and keeps what it first read", () => {
  const early = rig();
  assert.equal(early.listening(), 0, "read when the window opened: nothing is listened to");
  const late = rig({ late: true });
  assert.equal(late.listening(), 1, "still waiting for the defaults");
  late.arrive();
  assert.equal(late.listening(), 0, "latched: the run stops listening");
  assert.deepEqual(late.run.snapshot().initial, KNOWN);
  late.state({ ...KNOWN, model: "haiku" });
  assert.deepEqual(
    late.run.snapshot().initial,
    KNOWN,
    "what changes them after is not this thread's",
  );
});

test("a run stopped with its screen listens to nothing and sends nothing", async () => {
  const early = rig();
  early.run.stop();
  await early.run.send();
  assert.deepEqual(early.calls, []);
  const late = rig({ late: true });
  late.run.stop();
  assert.equal(late.listening(), 0);
});
