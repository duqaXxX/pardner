/**
 * The run of a bot's set-up (the flow's cases): one `set` control with the folder and each value that differs; what an answer, a
 * refusal, a failed call or a closed window does; and the steps told to the composing windows, which hold the message of a first set-up
 * (`started` where it is taken, `done` where it is sent, `failed` where it is put back).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { hexOf } from "../reading/fixtures.ts";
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

/** Every value, as a first set-up of a bot that has said none sends them. */
const ALL = { model: "default", effort: "default", plan: false, bypass: false };

/** The answer that takes a first set-up's folder and values. */
const all = (folder = API) => ({ ...took(), ...bound(folder) });

test("one set carries the folder and every value, and its answer ends the run", async () => {
  const w = ready();
  assert.equal(w.view.canSubmit, true);
  const { flow } = await w.submit();
  assert.deepEqual(w.sent, [
    {
      is: "control",
      channel: CHANNEL_ID,
      bot: MINI_ID,
      do: "set",
      folder: API,
      ...ALL,
      files: [],
    },
  ]);
  assert.deepEqual(w.steps, ["started"], "the composer takes the message before anything goes");
  assert.equal(w.view.editing, false);
  assert.equal(w.view.waiting, "Waiting for mini\u2026");
  assert.equal(w.view.canSubmit, false, "one run at a time");
  assert.equal(w.setup.submit(), undefined);
  assert.equal(w.closed, 0);
  await w.answer(0, all());
  await flow;
  assert.equal(w.sent.length, 1);
  assert.deepEqual(w.steps, ["started", "done"]);
  assert.equal(w.closed, 1, "the window closes when the run ends");
  assert.equal(w.view.canSubmit, false, "and takes no other press");
  assert.equal(w.listening, 0, "no wait is left listening");
});

test("only the values that differ from the bot's defaults go, the two switches together", async () => {
  const w = rig({ bound: [API, "untrusted", true], defaults: KNOWN });
  assert.equal(w.view.folder, API, "a folder the bot stored is the field's start");
  assert.deepEqual(w.view.choice, KNOWN);
  w.setup.choose({ model: "haiku" });
  assert.equal(w.view.choice.effort, "default", "haiku takes no level: the effort goes back");
  w.setup.flip({ plan: true });
  const { flow } = await w.submit();
  assert.deepEqual(
    w.sets(),
    [{ folder: API, model: "haiku", effort: "default", plan: true, bypass: false }],
    "a first set-up binds even the folder it holds",
  );
  w.setup.stop();
  await flow;
});

test("a switch that changes takes the other with it, so the pair shown is what comes into force", async () => {
  const w = rig({
    bound: [API, "usable", true],
    defaults: { ...KNOWN, mode: "plan" },
    mode: "change",
  });
  w.setup.flip({ bypass: true });
  const { flow } = await w.submit();
  assert.deepEqual(w.sets(), [{ plan: true, bypass: true }]);
  w.setup.stop();
  await flow;
});

test("nothing chosen with the defaults known sends the folder alone", async () => {
  const w = ready({ defaults: { ...KNOWN, mode: "plan" } });
  const { flow } = await w.submit();
  assert.deepEqual(w.sets(), [{ folder: API }]);
  await w.answer(0, bound());
  await flow;
  assert.deepEqual(w.steps, ["started", "done"]);
});

test("another bot's answer, and the bot's own start, do not end the wait", async () => {
  const w = ready();
  const { flow } = await w.submit();
  await w.answer(0, all(), PICO);
  assert.equal(w.view.editing, false, "pico's answer is not mini's");
  assert.equal(w.closed, 0);
  await w.answer(0, all(), MINI);
  await flow;
  assert.equal(w.closed, 1);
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

test("a refused set shows the bot's words and gives the message back; the next press sends a new one", async () => {
  const w = rig();
  w.setup.type("/elsewhere");
  const { flow } = await w.submit();
  await w.answer(0, refusal("That folder is not under the allowed root."));
  await flow;
  assert.equal(w.view.problem, "That folder is not under the allowed root.");
  assert.equal(w.view.editing, true);
  assert.deepEqual(w.steps, ["started", "failed"]);
  assert.equal(w.closed, 0, "the window stays");
  assert.equal(w.view.canSubmit, true, "and can try again");
  w.setup.type("/work/other");
  assert.equal(w.view.problem, undefined, "typing takes the answer back");
  const again = await w.submit();
  assert.equal(w.sets()[1]?.folder, "/work/other");
  assert.deepEqual(w.steps, ["started", "failed", "started"], "the message is taken again");
  w.setup.stop();
  await again.flow;
});

test("a set the bot did not run says so, and one answered with no text that it did not accept it", async () => {
  for (const [row, body, line] of [
    ["not-run", {}, "mini did not read the request."],
    ["control-answer", {}, "mini did not accept it."],
  ] as const) {
    const w = ready();
    const { flow } = await w.submit();
    await w.answer(0, body, MINI, row);
    await flow;
    assert.equal(w.view.problem, line);
    assert.deepEqual(w.steps, ["started", "failed"]);
  }
});

test("a set the relay refuses for good says it was not saved, with the reason", async () => {
  for (const [code, line] of [
    [1, "Not saved. The relay refused it."],
    [8, "Not saved. It is too large."],
    [undefined, "Not saved."],
  ] as const) {
    const w = ready();
    const { flow } = await w.submit();
    await w.undelivered(0, code);
    await flow;
    assert.equal(w.view.problem, line);
    assert.equal(w.view.editing, true);
    assert.deepEqual(w.steps, ["started", "failed"]);
    assert.equal(w.listening, 0);
    // The window says it: no row above the composer says it again (messages design 10).
    assert.deepEqual(w.acknowledged, [{ channel: CHANNEL_ID, names: [hexOf(0xe1, 16)] }]);
  }
});

test("an answer whose folder was not applied, or is not usable, is a refusal in the bot's words", async () => {
  const notApplied = bound(API, "usable", false, "A thread is working: try again when it ends.");
  // `bound` takes a default for an `applied` of undefined, so the answer is written out.
  const noApplied = { markdown: "Bound.", bind: { folder: API, state: "usable" } };
  const unusable = ["untrusted", "missing", "unreadable"].map((state) =>
    bound(API, state, true, "Open that folder in Claude Code once."),
  );
  for (const answer of [notApplied, noApplied, ...unusable]) {
    const w = ready();
    const { flow } = await w.submit();
    await w.answer(0, { ...took(), ...answer });
    await flow;
    assert.equal(w.view.problem, answer.markdown, JSON.stringify(answer));
    assert.deepEqual(w.steps, ["started", "failed"]);
  }
});

test("an answer that holds no defaults for the values asked is a refusal", async () => {
  const w = ready();
  const { flow } = await w.submit();
  await w.answer(0, bound(API, "usable", true, "`default` is not a model of this bot."));
  await flow;
  assert.equal(w.view.problem, "`default` is not a model of this bot.");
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
    [{ is: "refused", why: "not-member" }, "This Mac is not a member of this channel."],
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

test("a window closed while it waits says no step", async () => {
  const w = ready();
  const { flow } = await w.submit();
  w.setup.stop();
  await flow; // the run wakes and ends: it does not wait for a change that may never come
  await w.answer(0, all());
  assert.equal(w.sent.length, 1);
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

test("the bot has not answered yet after the patience", async (t) => {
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
  await w.answer(0, refusal("No."));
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

test("with no models only the folder goes", async () => {
  const w = ready({ models: false });
  w.setup.flip({ plan: true });
  w.setup.choose({ model: "opus" });
  assert.deepEqual(w.view.choice, { model: "default", effort: "default", mode: "normal" });
  const { flow } = await w.submit();
  assert.deepEqual(w.sets(), [{ folder: API }]);
  await w.answer(0, bound());
  await flow;
});

test("Save sends only the changed values: no folder for the same folder, and no step", async () => {
  const w = rig({ bound: [API, "usable", true], defaults: KNOWN, mode: "change" });
  assert.equal(w.view.folder, API);
  assert.equal(w.view.button, "Save");
  assert.equal(w.view.canSubmit, false, "nothing changed");
  w.setup.flip({ plan: true });
  const { flow } = await w.submit();
  assert.deepEqual(w.sets(), [{ plan: true, bypass: false }]);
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
  assert.deepEqual(w.sets(), [{ folder: API }], "the values were the bot's own");
  await w.answer(0, bound());
  await flow;
  assert.equal(w.closed, 1);
});

test("Save with a new folder sends it and no value nobody changed", async () => {
  const w = rig({ bound: [API, "usable", true], defaults: KNOWN, mode: "change" });
  w.setup.pick(under("work/zeta"));
  const { flow } = await w.submit();
  assert.deepEqual(w.sets(), [{ folder: under("work/zeta") }]);
  await w.answer(0, bound(under("work/zeta")));
  await flow;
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

test("a change with the defaults unknown still changes the folder, with the folder alone", async () => {
  const w = rig({ bound: [API, "usable", true], mode: "change" });
  w.setup.choose({ model: "haiku" });
  w.setup.choose({ effort: "high" });
  w.setup.flip({ bypass: true });
  assert.deepEqual(w.view.choice, { model: "default", effort: "default", mode: "normal" });
  w.setup.pick(under("work/zeta"));
  const { flow } = await w.submit();
  assert.deepEqual(w.sets(), [{ folder: under("work/zeta") }]);
  w.setup.stop();
  await flow;
});

test("a padded folder equal to the one the window opened with sends no folder", async () => {
  const w = rig({ bound: [API, "usable", true], defaults: KNOWN, mode: "change" });
  w.setup.type(`  ${API} \u3000`);
  w.setup.flip({ plan: true });
  const { flow } = await w.submit();
  assert.deepEqual(w.sets(), [{ plan: true, bypass: false }], "a stray space is not a new folder");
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
    return w.sets()[before]?.folder;
  };
  assert.equal(await asked("  nothing/api \u200b"), "nothing/api");
  assert.equal(await asked("~/work"), "~/work", "a typed path is the owner's own words");
  assert.equal(await asked(under("a b "), true), `${under("a b ")}/`);
  assert.equal(await asked(under("plain"), true), under("plain"));
  assert.equal(await asked(under(" lead"), true), under(" lead"));
});

test("a listed folder with hidden code points is sent as it is", async () => {
  const folder = "a\u200bb\u202ec";
  const w = rig({ folders: [folder] });
  w.setup.pick(under(folder));
  const { flow } = await w.submit();
  assert.equal(w.sets()[0]?.folder, under(folder));
  w.setup.stop();
  await flow;
});

test("the button sends nothing for a bot that is not active, an unread log or no folder", () => {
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
  w.set({ devices: null });
  assert.equal(w.view.canSubmit, false, "the log is not read");
  assert.equal(w.setup.submit(), undefined);
});

test("a set-up opened from Channel Settings tells no step, as no message waits for it", async () => {
  const w = rig({ mode: "settings" });
  w.setup.type(API);
  const flow = w.setup.submit();
  await w.settle();
  await w.answer(0, all());
  await flow;
  assert.deepEqual(w.steps, [], "the composer's flow is the first mention's alone");
  assert.equal(w.closed, 1, "the window closes when the run ends");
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
