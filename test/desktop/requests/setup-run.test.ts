/**
 * The run of a bot's set-up (the flow's cases): `/bind`, then each value that differs, one after the
 * answer of the one before; what a refusal, a failed call or a closed window does; and the steps told to the composing windows, which hold the
 * message of a first set-up (`started` where it is taken, `done` where it is sent, `failed` where it is put back).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bound,
  CHANNEL_ID,
  KNOWN,
  MINI,
  MINI_ID,
  PICO,
  refusal,
  rig,
  took,
  under,
} from "./setup-rig.ts";

const API = under("work/api");

/** A first set-up with `/srv/code/work/api` chosen. */
function ready(options: Parameters<typeof rig>[0] = {}) {
  const w = rig(options);
  w.setup.type(API);
  return w;
}

test("the bind and then each value go one at a time, each after the answer of the one before", async () => {
  const w = ready();
  assert.equal(w.view.canSubmit, true);
  const { flow } = await w.submit();
  assert.deepEqual(w.sent, [
    {
      is: "prompt",
      channel: CHANNEL_ID,
      bot: MINI_ID,
      text: `/bind ${API}`,
      files: [],
      control: true,
    },
  ]);
  assert.deepEqual(w.steps, ["started"], "the composer takes the message before anything goes");
  assert.equal(w.view.editing, false);
  assert.equal(w.view.waiting, "Waiting for mini\u2026");
  assert.equal(w.view.canSubmit, false, "one run at a time");
  assert.equal(w.setup.submit(), undefined);
  await w.settle();
  assert.equal(w.sent.length, 1, "nothing goes before the answer");
  await w.answer(0, bound());
  assert.equal(w.texts()[1], "/model default", "the bot's defaults are not known: all three go");
  await w.answer(1, took());
  assert.equal(w.texts()[2], "/effort default");
  await w.answer(2, took());
  assert.equal(w.texts()[3], "/bypass off");
  await w.answer(3, took());
  assert.equal(w.texts()[4], "/plan off");
  assert.deepEqual(w.steps, ["started"]);
  assert.equal(w.closed, 0);
  await w.answer(4, took());
  await flow;
  assert.equal(w.sent.length, 5);
  assert.deepEqual(w.steps, ["started", "done"]);
  assert.equal(w.closed, 1, "the window closes when the run ends");
  assert.equal(w.view.canSubmit, false, "and takes no other press");
  assert.equal(w.listening, 0, "no wait is left listening");
});

test("only the values that differ from the bot's defaults go, in the order the bot checks them", async () => {
  const w = rig({ bound: [API, "untrusted", true], defaults: KNOWN });
  assert.equal(w.view.folder, API, "a folder the bot stored is the field's start");
  assert.deepEqual(w.view.choice, KNOWN);
  w.setup.choose({ model: "haiku" });
  assert.equal(w.view.choice.effort, "default", "haiku takes no level: the effort goes back");
  w.setup.flip({ plan: true });
  const { flow } = await w.submit();
  assert.deepEqual(w.texts(), [`/bind ${API}`], "a first set-up binds even the folder it holds");
  await w.answer(0, bound());
  assert.equal(w.texts()[1], "/model haiku");
  await w.answer(1, took("haiku", "high"));
  assert.equal(w.texts()[2], "/effort default");
  await w.answer(2, took("haiku"));
  assert.equal(w.texts()[3], "/plan on");
  await w.answer(3, took("haiku", "default", "plan"));
  await flow;
  assert.equal(w.sent.length, 4);
});

/** The bot's confirmation that new threads plan first and run in bypass after the approval. */
const tookBoth = {
  ...took(),
  defaults: { model: "default", effort: "default", mode: "bypass", plan: true },
};

test("Plan with On sends /plan on before /bypass on, and ends when the bot's answer holds both", async () => {
  const w = ready({ defaults: { ...KNOWN, model: "default", effort: "default" } });
  w.setup.flip({ plan: true });
  w.setup.flip({ bypass: true });
  const { flow } = await w.submit();
  await w.answer(0, bound());
  assert.equal(w.texts()[1], "/plan on");
  await w.answer(1, took("default", "default", "plan"));
  assert.equal(w.texts()[2], "/bypass on");
  await w.answer(2, tookBoth);
  await flow;
  assert.equal(w.sent.length, 3);
  assert.equal(w.view.problem, undefined);
  assert.deepEqual(w.steps, ["started", "done"]);
  assert.equal(w.closed, 1);
});

test("Plan with On on a bot that answers anything else puts plan back and says to update the bot", async () => {
  for (const mode of ["bypass", "plan", "normal"]) {
    const w = ready({ defaults: { ...KNOWN, model: "default", effort: "default" } });
    w.setup.flip({ plan: true });
    w.setup.flip({ bypass: true });
    const { flow } = await w.submit();
    await w.answer(0, bound());
    await w.answer(1, took("default", "default", "plan"));
    assert.equal(w.texts()[2], "/bypass on");
    await w.answer(2, took("default", "default", mode));
    assert.equal(w.texts()[3], "/plan on", mode);
    assert.equal(w.view.problem, undefined, "the run is not over before plan is put back");
    assert.deepEqual(w.steps, ["started"], mode);
    await w.answer(3, took("default", "default", "plan"));
    await flow;
    assert.equal(w.sent.length, 4, mode);
    assert.equal(w.view.problem, "Update mini to combine Plan and Bypass permissions", mode);
    assert.equal(w.view.editing, true, mode);
    assert.deepEqual(w.steps, ["started", "failed"], mode);
    assert.equal(w.closed, 0, mode);
    assert.equal(w.listening, 0, mode);
  }
});

test("Plan with On from Bypass sends the plan word alone, and its answer is the one compared", async () => {
  const w = ready({ defaults: { ...KNOWN, model: "default", effort: "default", mode: "bypass" } });
  w.setup.flip({ plan: true });
  const { flow } = await w.submit();
  await w.answer(0, bound());
  assert.equal(w.texts()[1], "/plan on");
  await w.answer(1, took("default", "default", "plan"));
  assert.equal(w.texts()[2], "/plan on", "the older bot left bypass");
  await w.answer(2, took("default", "default", "plan"));
  await flow;
  assert.equal(w.view.problem, "Update mini to combine Plan and Bypass permissions");
  assert.equal(w.sent.length, 3);
});

test("a plan word that is not queued again keeps its own words, and a window closed while it waits says nothing", async () => {
  const chosen = async () => {
    const w = ready({ defaults: { ...KNOWN, model: "default", effort: "default" } });
    w.setup.flip({ plan: true });
    w.setup.flip({ bypass: true });
    const { flow } = await w.submit();
    await w.answer(0, bound());
    await w.answer(1, took("default", "default", "plan"));
    return { w, flow };
  };
  const unsent = await chosen();
  unsent.w.refuse({ is: "ended" });
  await unsent.w.answer(2, took("default", "default", "bypass"));
  await unsent.flow;
  assert.equal(unsent.w.view.problem, "Pardner is not connected. Try again in a moment.");
  assert.deepEqual(unsent.w.steps, ["started", "failed"]);

  const closed = await chosen();
  await closed.w.answer(2, took("default", "default", "bypass"));
  assert.equal(closed.w.texts()[3], "/plan on");
  closed.w.setup.stop();
  await closed.flow;
  assert.equal(closed.w.view.problem, undefined);
  assert.deepEqual(closed.w.steps, ["started"]);
  assert.equal(closed.w.closed, 0);
});

test("nothing chosen with the defaults known sends the bind alone", async () => {
  const w = ready({ defaults: { ...KNOWN, mode: "plan" } });
  const { flow } = await w.submit();
  await w.answer(0, bound());
  await flow;
  assert.equal(w.sent.length, 1);
  assert.deepEqual(w.steps, ["started", "done"]);
});

test("another bot's answer, and the bot's own start, do not end the wait", async () => {
  const w = ready();
  const { flow } = await w.submit();
  await w.answer(0, bound(), PICO);
  assert.equal(w.sent.length, 1, "pico's answer is not mini's");
  assert.equal(w.view.editing, false);
  await w.answer(0, bound(), MINI);
  assert.equal(w.sent.length, 2);
  w.setup.stop();
  await flow;
});

test("an answer read before send resolves is found", async () => {
  const w = ready({ defaults: { ...KNOWN, mode: "plan" } });
  let early: Promise<void> | undefined;
  w.whileSending((index) => {
    early = w.answer(index, bound());
  });
  const flow = w.setup.submit();
  await early;
  await flow;
  assert.deepEqual(w.steps, ["started", "done"]);
  assert.equal(w.closed, 1);
});

test("a refused bind shows the bot's words, stops the run and gives the message back", async () => {
  const w = rig();
  w.setup.type("/elsewhere");
  const { flow } = await w.submit();
  await w.answer(0, refusal("That folder is not under the allowed root."));
  await flow;
  assert.equal(w.view.problem, "That folder is not under the allowed root.");
  assert.equal(w.view.editing, true);
  assert.equal(w.sent.length, 1, "no value is sent after a refusal");
  assert.deepEqual(w.steps, ["started", "failed"]);
  assert.equal(w.closed, 0, "the window stays");
  assert.equal(w.view.canSubmit, true, "and can try again");
  w.setup.type("/work/other");
  assert.equal(w.view.problem, undefined, "typing takes the answer back");
  const again = await w.submit();
  assert.equal(w.texts()[1], "/bind /work/other");
  assert.deepEqual(w.steps, ["started", "failed", "started"], "the message is taken again");
  w.setup.stop();
  await again.flow;
});

test("a word the bot did not read, cut, or answered with no text says the bot did not accept it", async () => {
  for (const [kind, body] of [
    [7, {}],
    [6, {}],
    [1, refusal("")],
  ] as const) {
    const w = ready();
    const { flow } = await w.submit();
    await w.answer(0, body, MINI, kind);
    await flow;
    assert.equal(w.view.problem, "mini did not accept it.");
    assert.equal(w.sent.length, 1);
    assert.deepEqual(w.steps, ["started", "failed"]);
  }
});

test("a bind answer that carries the old folder but was not applied is a refusal", async () => {
  const w = ready();
  const { flow } = await w.submit();
  await w.answer(0, bound(API, "usable", false, "A thread is working: try again when it ends."));
  await flow;
  assert.equal(w.view.problem, "A thread is working: try again when it ends.");
  assert.equal(w.sent.length, 1);
});

test("a bind answer with no applied is an older bot's, and says so", async () => {
  const w = ready();
  const { flow } = await w.submit();
  // `bound` takes a default for an `applied` of undefined.
  await w.answer(0, { say: "notice", markdown: "Bound.", bind: { folder: API, state: "usable" } });
  await flow;
  assert.equal(w.view.problem, "mini is too old to be set up from the app. Update it.");
  assert.equal(w.sent.length, 1);
  assert.deepEqual(w.steps, ["started", "failed"]);
});

test("an applied bind of a folder that is not usable shows the bot's words and stops", async () => {
  for (const state of ["untrusted", "missing", "unreadable"]) {
    const w = ready();
    const { flow } = await w.submit();
    await w.answer(0, bound(API, state, true, "Open that folder in Claude Code once."));
    await flow;
    assert.equal(w.view.problem, "Open that folder in Claude Code once.", state);
    assert.equal(w.sent.length, 1, state);
  }
});

test("a refused value is shown, the bind stays and the next word is not sent", async () => {
  const w = ready();
  const { flow } = await w.submit();
  await w.answer(0, bound());
  await w.answer(1, refusal("`default` is not a model of this bot."));
  await flow;
  assert.equal(w.view.problem, "`default` is not a model of this bot.");
  assert.equal(w.sent.length, 2, "the next word is not sent");
  assert.equal(w.reading.channels.get(CHANNEL_ID)?.bound.get(MINI_ID)?.bind.folder, API);
  assert.equal(w.view.editing, true);
  assert.deepEqual(w.steps, ["started", "failed"]);
});

test("the bot's words are drawn as prose: a hidden code point shows its number", async () => {
  const w = ready();
  const { flow } = await w.submit();
  await w.answer(0, refusal("No \u202e<b>way</b>.\nSecond line."));
  await flow;
  assert.equal(w.view.problem, "No [U+202E]<b>way</b>.\nSecond line.");
});

test("a call that queued nothing stops the run with its words, and one that threw too", async () => {
  const cases = [
    [{ is: "refused", why: "fault" }, "Pardner stopped sending in this channel."],
    [{ is: "ended" }, "Pardner is not connected. Try again in a moment."],
    [{ is: "not-saved" }, "Pardner could not save the message. Try again."],
    [
      new Error("the host said no"),
      "Pardner could not send the message: an unexpected error. Try again.",
    ],
  ] as const;
  for (const [outcome, line] of cases) {
    const w = ready();
    w.refuse(outcome);
    await w.setup.submit();
    assert.equal(w.view.problem, line);
    assert.equal(w.view.editing, true, line);
    assert.deepEqual(w.steps, ["started", "failed"], line);
    assert.equal(w.closed, 0, line);
  }
});

test("a later word that is not queued stops there, the bind in force", async () => {
  const w = ready();
  const { flow } = await w.submit();
  w.refuse({ is: "ended" });
  await w.answer(0, bound());
  await flow;
  assert.equal(w.view.problem, "Pardner is not connected. Try again in a moment.");
  assert.equal(w.sent.length, 1);
  assert.deepEqual(w.steps, ["started", "failed"]);
});

test("a window closed while it waits sends nothing more and says no step", async () => {
  const w = ready();
  const { flow } = await w.submit();
  w.setup.stop();
  await flow; // the run wakes and ends: it does not wait for a change that may never come
  await w.answer(0, bound());
  assert.equal(w.sent.length, 1, "what was sent stays in force, nothing more goes");
  assert.deepEqual(w.steps, ["started"], "the main process says `closed`");
  assert.equal(w.closed, 0);
  assert.equal(w.listening, 0);
  assert.equal(w.setup.submit(), undefined);
});

test("a window closed while a call is out says nothing of how it ended", async () => {
  for (const outcome of [undefined, { is: "ended" } as const, new Error("gone")]) {
    const w = ready();
    w.refuse(outcome);
    const flow = w.setup.submit();
    w.setup.stop();
    await flow;
    assert.deepEqual(w.steps, ["started"]);
    assert.equal(w.view.problem, undefined);
    assert.ok(w.sent.length <= 1);
  }
});

test("the bot has not answered yet after the patience, and the next word starts it again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const w = ready({ patience: 20 });
  const { flow } = await w.submit();
  t.mock.timers.tick(19);
  assert.equal(w.view.waiting, "Waiting for mini\u2026", "not before the patience");
  t.mock.timers.tick(1);
  assert.equal(
    w.view.waiting,
    "mini has not answered yet. It may be offline. Close this window to keep your message in the composer.",
  );
  assert.equal(w.view.canSubmit, false, "no timeout: the run goes on waiting");
  await w.answer(0, bound());
  assert.equal(w.view.waiting, "Waiting for mini\u2026");
  t.mock.timers.tick(19);
  assert.equal(w.view.waiting, "Waiting for mini\u2026", "the whole patience again");
  await w.answer(1, refusal("No."));
  await flow;
  assert.equal(w.view.waiting, undefined);
  t.mock.timers.tick(60);
  assert.equal(w.view.waiting, undefined, "an ended run leaves no clock behind");
});

test("a phone's screen, which is left by its back arrow, is not called a window", async () => {
  const w = ready({ patience: 60_000 });
  w.set({ presence: { light: "connected", present: [] } });
  await w.submit();
  assert.equal(
    w.onScreen().waiting,
    "mini is offline. Go back to keep your message in the composer.",
  );
  w.setup.stop();
});

test("a bot whose light is offline is said so at once, and the line follows the light", async () => {
  const w = ready({ patience: 60_000 });
  w.set({ presence: { light: "connected", present: [] } });
  assert.equal(w.view.waiting, undefined, "editing: nothing waits");
  const { flow } = await w.submit();
  assert.equal(
    w.view.waiting,
    "mini is offline. Close this window to keep your message in the composer.",
  );
  for (const presence of [
    { light: "connected", present: [MINI_ID] },
    { light: "reconnecting", present: [] },
    { light: "connected", present: null },
    { light: "connected", present: undefined },
  ] as const) {
    w.set({ presence: presence as never });
    assert.equal(w.view.waiting, "Waiting for mini\u2026", JSON.stringify(presence));
  }
  w.setup.stop();
  await flow;
});

test("a change promises no message: not offline, not silent", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const options = {
    bound: [API, "usable", true] as [string, string, boolean],
    defaults: KNOWN,
    mode: "change" as const,
    patience: 20,
  };
  const w = rig(options);
  w.setup.pick(under("work/zeta"));
  const { flow } = await w.submit();
  t.mock.timers.tick(20);
  assert.equal(w.view.waiting, "mini has not answered yet. It may be offline.");
  w.set({ presence: { light: "connected", present: [] } });
  assert.equal(w.view.waiting, "mini is offline.");
  w.setup.stop();
  await flow;
});

test("with no models only the bind goes", async () => {
  const w = ready({ models: false });
  w.setup.flip({ plan: true });
  w.setup.choose({ model: "opus" });
  assert.deepEqual(w.view.choice, { model: "default", effort: "default", mode: "normal" });
  const { flow } = await w.submit();
  await w.answer(0, bound());
  await flow;
  assert.equal(w.sent.length, 1);
});

test("Save sends only the changed values: no bind for the same folder, and no step", async () => {
  const w = rig({ bound: [API, "usable", true], defaults: KNOWN, mode: "change" });
  assert.equal(w.view.folder, API);
  assert.equal(w.view.button, "Save");
  assert.equal(w.view.canSubmit, false, "nothing changed");
  w.setup.flip({ plan: true });
  const { flow } = await w.submit();
  assert.deepEqual(w.texts(), ["/plan on"]);
  await w.answer(0, took("opus", "high", "plan"));
  await flow;
  assert.equal(w.closed, 1);
  assert.deepEqual(w.steps, [], "a change holds no message of a composer");
});

test("Save on a bot whose folder was removed binds the last folder again", async () => {
  const w = rig({ bound: [API, "usable", true], removed: API, mode: "change" });
  assert.equal(w.view.folder, API);
  assert.equal(
    w.view.canSubmit,
    true,
    "the folder is the one it opened with, and the bot has none",
  );
  const { flow } = await w.submit();
  assert.deepEqual(w.texts(), [`/bind ${API}`]);
  await w.answer(0, bound());
  await flow;
  assert.equal(w.sent.length, 1, "the values were the bot's own: no word");
  assert.equal(w.closed, 1);
});

test("Save with a new folder binds first and sends no value nobody changed", async () => {
  const w = rig({ bound: [API, "usable", true], defaults: KNOWN, mode: "change" });
  w.setup.pick(under("work/zeta"));
  const { flow } = await w.submit();
  assert.deepEqual(w.texts(), [`/bind ${under("work/zeta")}`]);
  await w.answer(0, bound(under("work/zeta")));
  await flow;
  assert.equal(w.sent.length, 1);
  assert.equal(w.closed, 1);
});

test("a change that is refused stays open with the bot's words, and says no step", async () => {
  const w = rig({ bound: [API, "usable", true], defaults: KNOWN, mode: "change" });
  w.setup.choose({ model: "haiku" });
  const { flow } = await w.submit();
  await w.answer(0, refusal("Not that one."));
  await flow;
  assert.equal(w.view.problem, "Not that one.");
  assert.equal(w.closed, 0);
  assert.deepEqual(w.steps, []);
});

test("a change with the defaults unknown still changes the folder, with the bind alone", async () => {
  const w = rig({ bound: [API, "usable", true], mode: "change" });
  w.setup.choose({ model: "haiku" });
  w.setup.choose({ effort: "high" });
  w.setup.flip({ bypass: true });
  assert.deepEqual(w.view.choice, { model: "default", effort: "default", mode: "normal" });
  w.setup.pick(under("work/zeta"));
  const { flow } = await w.submit();
  assert.deepEqual(w.texts(), [`/bind ${under("work/zeta")}`]);
  await w.answer(0, bound(under("work/zeta")));
  await flow;
  assert.equal(w.sent.length, 1);
});

test("a padded folder equal to the one the window opened with sends no bind", async () => {
  const w = rig({ bound: [API, "usable", true], defaults: KNOWN, mode: "change" });
  w.setup.type(`  ${API} \u3000`);
  w.setup.flip({ plan: true });
  const { flow } = await w.submit();
  assert.deepEqual(w.texts(), ["/plan on"], "a stray space is not a new folder");
  w.setup.stop();
  await flow;
});

test("a typed folder is sent trimmed, a listed one in the form /bind takes", async () => {
  const w = rig({ folders: ["a b ", " lead", "~x", "plain"] });
  const asked = async (folder: string, pick = false) => {
    if (pick) w.setup.pick(folder);
    else w.setup.type(folder);
    const before = w.sent.length;
    const { flow } = await w.submit();
    await w.answer(before, refusal("No."));
    await flow;
    return w.texts()[before];
  };
  assert.equal(await asked("  nothing/api \u200b"), "/bind nothing/api");
  assert.equal(await asked("~/work"), "/bind ~/work", "a typed path is the owner's own words");
  assert.equal(await asked(under("a b "), true), `/bind ${under("a b ")}/`);
  assert.equal(await asked(under("plain"), true), `/bind ${under("plain")}`);
  assert.equal(await asked(under(" lead"), true), `/bind ${under(" lead")}`);
});

test("a listed folder with hidden code points is sent as it is", async () => {
  const folder = "a\u200bb\u202ec";
  const w = rig({ folders: [folder] });
  w.setup.pick(under(folder));
  const { flow } = await w.submit();
  assert.deepEqual(w.texts(), [`/bind ${under(folder)}`]);
  w.setup.stop();
  await flow;
});

test("the button sends nothing for a bot that is not active, a faulted channel, an unread log or no folder", () => {
  const w = rig();
  assert.equal(w.view.canSubmit, false, "a first set-up needs a folder");
  w.setup.type("   ");
  assert.equal(w.view.canSubmit, false);
  w.setup.type(API);
  assert.equal(w.view.canSubmit, true);
  const gone = rig({ bot: "04".repeat(32) });
  gone.setup.type(API);
  assert.equal(gone.view.canSubmit, false);
  assert.equal(gone.setup.submit(), undefined);
  w.set({ faulted: [CHANNEL_ID] });
  assert.equal(w.view.canSubmit, false);
  assert.equal(w.setup.submit(), undefined);
  w.set({ faulted: ["0f".repeat(32)] });
  assert.equal(w.view.canSubmit, true, "another channel's fault");
  w.set({ devices: null });
  assert.equal(w.view.canSubmit, false, "the log is not read");
});

test("a set-up opened from Channel Settings tells no step, as no message waits for it", async () => {
  const w = rig({ mode: "settings" });
  w.setup.type(API);
  const flow = w.setup.submit();
  await w.settle();
  await w.answer(0, bound());
  await w.answer(1, took());
  await w.answer(2, took());
  await w.answer(3, took());
  await w.answer(4, took());
  await flow;
  assert.deepEqual(w.steps, [], "the composer's flow is the first mention's alone");
  assert.equal(w.closed, 1, "the window closes when the run ends");
});

test("a change of the advisor alone sends its word, and Save closes on the bot's answer", async () => {
  const w = rig({ bound: [API, "usable", true], defaults: KNOWN, mode: "change" });
  w.setup.choose({ advisor: "opus" });
  const { flow } = await w.submit();
  assert.deepEqual(w.texts(), ["/advisor opus"]);
  await w.answer(0, took("opus", "high", "normal", "opus"));
  await flow;
  assert.equal(w.closed, 1);
});

test("turning the advisor off sends /advisor off, and a refusal of it stays in the window", async () => {
  const w = rig({
    bound: [API, "usable", true],
    defaults: { ...KNOWN, advisor: "opus" },
    mode: "change",
  });
  w.setup.choose({ advisor: undefined });
  const { flow } = await w.submit();
  assert.deepEqual(w.texts(), ["/advisor off"]);
  await w.answer(0, refusal("Not now."));
  await flow;
  assert.equal(w.view.problem, "Not now.");
  assert.equal(w.closed, 0);
});

test("bypass added after a plan goes as /plan on, then /bypass on once the bot answered", async () => {
  const w = rig({
    bound: [API, "usable", true],
    defaults: { ...KNOWN, mode: "plan" },
    mode: "change",
  });
  w.setup.flip({ bypass: true });
  const { flow } = await w.submit();
  assert.deepEqual(w.texts(), ["/plan on"]);
  await w.answer(0, took("opus", "high", "plan"));
  assert.deepEqual(w.texts(), ["/plan on", "/bypass on"]);
  await w.answer(1, tookBoth);
  await flow;
  assert.equal(w.sent.length, 2);
  assert.equal(w.closed, 1);
});

test("a set-up left while its last step is told closes nothing: on the phone another screen may be there", async () => {
  const w = rig({ bound: [API, "untrusted", true], defaults: KNOWN });
  w.whileStepping((step) => step === "done" && w.setup.stop());
  const { flow } = await w.submit();
  await w.answer(0, bound());
  await flow;
  assert.deepEqual(w.steps, ["started", "done"]);
  assert.equal(w.closed, 0);
});
