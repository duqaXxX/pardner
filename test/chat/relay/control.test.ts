/**
 * The app's `set` and `stop` controls (messages design 6, 9): handed to `ChatInbound.set` and `stop`, never to
 * `message`, and answered by one `control-answer` of the turn their start opens.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { idOf, toHex } from "../../../src/chat/relay/hex.ts";
import type { SetAnswer } from "../../../src/chat/seam.ts";
import { rowOf } from "../../../src/protocol/items.ts";
import type { Out } from "../../../src/protocol/reading.ts";
import { channel as defaultChannel } from "../../protocol/sequence.ts";
import { rig, wait } from "./inbound-rig.ts";

const CHANNEL = toHex(defaultChannel);
const NOT_RUN = "The bot did not run this prompt.";
const CUT = "Not known whether it was done.";

type R = ReturnType<typeof rig>;

/** A rig with one thread opened by a prompt: the thread's id, and the queue emptied. */
async function threaded() {
  const r = rig();
  r.prompt({ text: "hello" });
  await r.feed();
  await r.echo();
  const thread = r.messages[0]?.ref.thread as string;
  r.queued.length = 0;
  return { r, thread };
}

/** Sends the control and reads what the bot writes of it, start and answer. */
async function sent(r: R, content: object) {
  const item = r.control(content);
  await r.feed();
  await r.echo();
  await wait();
  return item;
}
const answers = (r: R) => r.queued.filter((q) => rowOf(q.draft) === "control-answer");
const said = (r: R) => JSON.parse(answers(r)[0]?.draft.content ?? "{}");

test("a stop control stops its thread and is answered, with no message to the core", async () => {
  const { r, thread } = await threaded();
  await sent(r, { do: "stop", thread });
  assert.deepEqual(r.stopping.asked, [{ channel: CHANNEL, thread }]);
  assert.equal(r.messages.length, 1);
  const [a] = answers(r);
  assert.ok(a);
  assert.deepEqual(JSON.parse(a.draft.content), { markdown: "" });
  assert.equal(a.draft.thread && idOf(a.draft.thread), thread);
  assert.equal(a.draft.name, undefined, "a control's answer is never a row");
});

test("a control's answer names its start, and a not-run names the control itself", async () => {
  const { r, thread } = await threaded();
  /** What the bot wrote into the sequence with `row` as its row, newest last. */
  const written = (row: string) => r.seq.items.map((m) => m.header).filter((h) => rowOf(h) === row);
  const stop = await sent(r, { do: "stop", thread });
  const start = written("started").at(-1);
  assert.deepEqual(start?.re?.name, stop.name);
  assert.deepEqual(answers(r)[0]?.draft.re?.name, start?.name);
  // A word the table does not hold: the control is not read, and no start is written.
  const unread = await sent(r, { do: "erase" });
  assert.deepEqual(written("not-run").at(-1)?.re?.name, unread.name);
});

test("a set control in a thread hands its values to the core and answers what is in force", async () => {
  const { r, thread } = await threaded();
  const settings = { model: "opus", effort: "high", mode: "plan" as const, bypass: false };
  r.setting.run = async (): Promise<SetAnswer> => ({ markdown: "This thread runs x.", settings });
  await sent(r, { do: "set", model: "opus", plan: true, bypass: false, thread });
  assert.deepEqual(r.setting.asked, [
    [
      { channel: CHANNEL, thread },
      { model: "opus", plan: true, bypass: false },
    ],
  ]);
  assert.deepEqual(said(r), { markdown: "This thread runs x.", settings });
});

test("a set control of a channel carries the folder's state and the defaults, in a thread that holds no session", async () => {
  const r = rig();
  r.setting.run = async (): Promise<SetAnswer> => ({
    markdown: "Bound.",
    bind: { folder: "/w/demo", state: "usable", applied: true },
    defaults: { model: "opus", effort: "default", mode: "plan", bypass: true },
  });
  const item = await sent(r, { do: "set", folder: "/w/demo", effort: "high", model: "opus" });
  assert.deepEqual(r.setting.asked, [
    [{ channel: CHANNEL }, { folder: "/w/demo", model: "opus", effort: "high" }],
  ]);
  const body = said(r);
  assert.deepEqual(body.bind, { folder: "/w/demo", state: "usable", applied: true });
  assert.deepEqual(body.defaults, { model: "opus", effort: "default", mode: "bypass", plan: true });
  assert.equal(body.session, false);
  const [a] = answers(r);
  assert.equal(
    a?.draft.thread && idOf(a.draft.thread),
    toHex(r.app.id) + toHex(item.name),
    "its thread is the control's own",
  );
});

test("a set control with no value asks what is in force, and a folder of null takes it away", async () => {
  const r = rig();
  await sent(r, { do: "set" });
  await sent(r, { do: "set", folder: null });
  assert.deepEqual(r.setting.asked, [
    [{ channel: CHANNEL }, {}],
    [{ channel: CHANNEL }, { folder: null }],
  ]);
});

test("a control the core cannot take says the bot did not run it", async () => {
  for (const [content, arrange] of [
    [{ do: "stop" }, () => {}],
    [{ do: "set" }, (r: R) => delete (r.target as { set?: unknown }).set],
    [
      { do: "set" },
      (r: R) => {
        r.setting.run = async () => {
          throw new Error("boom");
        };
      },
    ],
  ] as const) {
    const r = rig();
    arrange(r);
    await sent(r, content);
    assert.deepEqual(said(r), { markdown: NOT_RUN, session: false }, JSON.stringify(content));
    assert.equal(r.messages.length, 0);
  }
});

test("a set control cut by a restart of the bot is answered that it is not known whether it was done", async () => {
  const r = rig();
  r.setting.run = () => new Promise(() => {});
  r.control({ do: "set", model: "opus" });
  await r.feed();
  await r.echo();
  assert.equal(r.setting.asked.length, 1);
  r.restart();
  await r.feed();
  await wait();
  assert.deepEqual(said(r), { markdown: CUT, unknown: true });
  assert.equal(r.setting.asked.length, 1, "never run twice");
});

test("a new issue a restart cut is answered with a warning to look before asking again", async () => {
  const { r } = await threaded();
  r.panels.run = () => new Promise(() => {});
  r.control({ panel: "issue", about: { channel: "ab".repeat(16) }, title: "T", body: "" });
  await r.feed();
  await r.echo();
  r.restart();
  await r.feed();
  await wait();
  assert.deepEqual(said(r), {
    markdown: `${CUT} The issue may exist: check the repository before creating it again.`,
    unknown: true,
  });
});

test("a removal or a deletion aborts what the core was given for a set, an issue and an update", async () => {
  for (const end of ["removal", "deletion"] as const) {
    const { r, thread } = await threaded();
    r.setting.run = () => new Promise(() => {});
    r.panels.run = () => new Promise(() => {});
    const about = { channel: "ab".repeat(16) };
    const sent = [
      r.control({ do: "set", model: "opus", thread }),
      r.control({ panel: "issue", about, title: "T", body: "" }),
      r.control({ panel: "update", expect: "1.0.0" }),
    ];
    await r.feed();
    await r.echo();
    await wait();
    const signals = [...r.setting.dropped, ...r.panels.dropped];
    assert.deepEqual(
      signals.map((signal) => signal.aborted),
      [false, false, false],
    );
    if (end === "removal") {
      r.inbound.take({ do: "removed", devices: [r.app.id], position: r.seq.items.length });
    } else {
      (r.target as { deleted?: () => Promise<void> }).deleted = async () => {};
      r.covering.on = true;
      r.inbound.take({
        do: "deletion",
        channel: r.covering.channel,
        deletion: {
          scope: "channel",
          targets: sent.map((item) => ({ device: r.app.id, name: item.name })),
        },
      } as unknown as Out);
    }
    await wait();
    assert.deepEqual(
      signals.map((signal) => signal.aborted),
      [true, true, true],
      end,
    );
  }
});

test("a removal of the device cuts the set it waits for, and the core's late answer writes nothing", async () => {
  const { r, thread } = await threaded();
  let give: (answer: SetAnswer) => void = () => {};
  r.setting.run = () => new Promise<SetAnswer>((resolve) => (give = resolve));
  r.control({ do: "set", model: "opus", thread });
  await r.feed();
  await r.echo();
  r.inbound.take({ do: "removed", devices: [r.app.id], position: r.seq.items.length });
  await wait();
  assert.deepEqual(said(r), { markdown: CUT, unknown: true });
  give({ markdown: "late" });
  await wait();
  assert.equal(answers(r).length, 1);
});

test("a control is handed on in the order it was sent among the prompts", async () => {
  const { r, thread } = await threaded();
  const order: string[] = [];
  r.stopping.run = async () => {
    order.push("stop");
    return true;
  };
  const taken = r.messages.length;
  r.prompt({ text: "one", thread });
  r.control({ do: "stop", thread });
  r.prompt({ text: "two", thread });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(
    r.messages.slice(taken).map((m) => m.text),
    ["one", "two"],
  );
  assert.deepEqual(order, ["stop"]);
});
