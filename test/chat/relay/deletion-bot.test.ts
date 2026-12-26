/**
 * What the bot does with a deletion (deletion design 3.6, 3.7) against a real relay in a child process:
 * nothing is written into what a deletion covers, an outbox gives up what it covers, a result 12 keeps an item
 * until then, and the bot deletes the messages of its own the relay did not erase (the residual of the sweep, design 12.6).
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fromHex, toHex } from "../../../src/chat/relay/hex.ts";
import { bytesEqual } from "../../../src/protocol/bytes.ts";
import { answerName, decodeMessage, type Reference } from "../../../src/protocol/messages.ts";
import { KIND_DELETION } from "../../../src/protocol/outbox.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { platform } from "../../relay/support.ts";
import { fill, signedDeletion } from "../../relay/world.ts";
import { botOn, hex, incarnation, rig, type Submit } from "./relay-rig.ts";

type Rig = Awaited<ReturnType<typeof rig>>;
const line = (markdown = "x") => JSON.stringify({ say: "say", markdown });
/** A thread the deletions in these tests do not cover: a root nobody wrote. */
const other: Reference = { device: fill(5), name: fill(5, 16) };
const idOf = (m: Reference) => toHex(m.device) + toHex(m.name);

/** alice's deletion of `targets` (a channel's when none), placed by the relay. */
async function erase(r: Rig, n: number, targets: Reference[] = []) {
  const e = signedDeletion(r.alice.first, {
    channel: r.channel,
    signerPerson: r.alice.id,
    name: fill(n, 16),
    targets,
  });
  const answer = await r.as((link) => link.submit(6, e));
  assert.equal((answer as { code: number }).code, 0);
}

/**
 * The residual of the sweep (deletion design 12.6): a line of the bot's placed before the deletion that
 * names an outbox item `gone`, which the deletion then covers by its thread and the bot drops. The
 * relay's closure never meets that name and so keeps the line; the bot's own closure takes it in.
 * Returns once the line is on the relay and `gone` waits in the outbox.
 */
async function residual(
  r: Rig,
  b: ReturnType<typeof botOn>,
  hold: { on: boolean },
  root: Reference,
  gone: Uint8Array,
) {
  const edit = { device: r.botId as Uint8Array, name: gone };
  assert.equal(await b.outbox.queue(r.channel, { kind: 1, re: edit, content: line() }), true);
  await b.until(async () => (await r.held()).messages.some((m) => m.kind === 1));
  hold.on = true;
  assert.equal(
    await b.outbox.queue(r.channel, { kind: 1, name: gone, thread: root, content: line("gone") }),
    true,
  );
}
/** A submit that sends no message (item-kind 4) once `hold.on` is set: what `residual` queues last waits in the outbox until a deletion covers it. */
function holding() {
  const hold = { on: false };
  const submit =
    (real: Submit): Submit =>
    async (kind, signed, sig) =>
      hold.on && kind === 4 ? undefined : real(kind, signed, sig);
  return { hold, submit };
}

/**
 * Holds, until `release`, the end of every write of the store that records a decision of the reader's:
 * a hand-on waits behind such a write. The write itself lands, and the reading, whose writes record no
 * decision, goes on, so a test reads a deletion while the hand-on waits, however long that takes.
 */
function heldDecisions(b: ReturnType<typeof botOn>) {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  let count = 0;
  const change = b.store.change.bind(b.store);
  b.store.change = (edit) => {
    let decides = false;
    const written = change((saved, lists) =>
      edit(saved, {
        append: (kept) => lists.append(kept),
        decide: (changes) => {
          decides ||= changes.size > 0;
          lists.decide(changes);
        },
      }),
    );
    if (!decides) return written;
    count++;
    return Promise.all([written, released]).then(() => {});
  };
  return { release, count: () => count };
}

/** alice's prompt, handed to the core: the thread it opens. */
async function prompted(r: Rig, b: ReturnType<typeof botOn>) {
  const sent = await r.send({ to: r.botId, incarnation: incarnation(b) }, { text: "hi" });
  await b.until(() => b.messages.length === 1);
  return { device: r.alice.first.id, name: fromHex(sent.name) };
}

test(
  "a prompt's answer is named after the prompt, so a part is tied to it before the answer is placed",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const prompt = await prompted(r, b);
      assert.deepEqual(b.inbound.replyOf(prompt).name, answerName(platform, prompt));
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "from the moment a thread's deletion is read nothing is written into it, and the bot's other writes go on",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const root = await prompted(r, b);
      await erase(r, 9, [root]);
      await b.until(() => b.outs.some((o) => o.do === "deletion"));
      // The bot's own gate keeps the first line out; the relay would refuse it with 12 too.
      assert.equal(
        await b.outbox.queue(r.channel, { kind: 1, thread: root, content: line() }),
        true,
      );
      assert.equal(
        await b.outbox.queue(r.channel, { kind: 1, thread: other, content: line("kept") }),
        true,
      );
      await b.until(async () => (await r.held()).messages.some((m) => m.kind === 1));
      await b.until(() => b.queued().length === 0);
      const held = (await r.held()).messages;
      assert.deepEqual(
        held.map((m) => m.kind),
        [1],
        "the prompt and its start are erased, and no line of the thread was sent",
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "an outbox gives up what a deletion covers, a 12 keeps an item until then, and nothing is a fault",
  DARWIN,
  async () => {
    const r = await rig();
    const late = fill(77, 16);
    let twelves = 0;
    const b = botOn(r, {
      // The relay's answer to a message of a thread a deletion covers, as a start that forgot the refusals says it late: here it says 12 for one name.
      submit: (real) => async (kind, signed, sig) => {
        const m = decodeMessage(signed);
        if (m.ok && bytesEqual(m.value.header.name, late)) return ++twelves && 12;
        return real(kind, signed, sig);
      },
    });
    try {
      b.connection.start();
      await b.rested();
      const root = await prompted(r, b);
      assert.equal(
        await b.outbox.queue(r.channel, {
          kind: 1,
          name: late,
          thread: root,
          content: line("late"),
        }),
        true,
      );
      await b.until(() => twelves > 0);
      assert.equal(
        await b.outbox.queue(r.channel, { kind: 1, thread: other, content: line("after") }),
        true,
      );
      await b.until(async () => (await r.held()).messages.some((m) => m.kind === 1));
      assert.equal(b.queued().length, 1, "answered 12, it stays, and the item after it is sent");
      assert.deepEqual([...b.store.saved.faults], [], "and the channel is not stopped");
      await erase(r, 9, [root]);
      await b.until(() => b.queued().length === 0);
      assert.deepEqual([...b.store.saved.faults], []);
      assert.equal(b.outbox.holds([late]), false, "it never landed");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a message of its own in a deleted thread that the relay did not erase is deleted by the bot, once at rest, and read back",
  DARWIN,
  async () => {
    const r = await rig();
    const { hold, submit } = holding();
    const b = botOn(r, { submit });
    try {
      b.connection.start();
      await b.rested();
      const root = await prompted(r, b);
      await residual(r, b, hold, root, fill(70, 16));
      await erase(r, 9, [root]);
      await b.until(async () => !(await r.held()).messages.some((m) => m.kind === 1));
      await b.until(() => b.queued().length === 0);
      const sweeps = b.outs.filter(
        (o) =>
          o.do === "deletion" &&
          o.deletion.signer.every((x, i) => x === (b.inbound ? (r.botId as Uint8Array)[i] : 0)),
      );
      assert.equal(sweeps.length, 1, "the bot's own deletion is read back once");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a channel's deletion ends the bot's writing there: its outbox is dropped, and the channel is no longer its own",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r, { submit: () => async () => undefined }); // nothing is sent: the outbox holds what is queued
    try {
      b.connection.start();
      await b.rested();
      assert.equal(await b.outbox.queue(r.channel, { kind: 1, content: "{}" }), true);
      assert.equal(b.queued().length, 1);
      await erase(r, 9);
      await b.until(() => b.outs.some((o) => o.do === "deletion"));
      await b.until(() => b.queued().length === 0);
      assert.ok(!b.connection.reading.channels().some((c) => hex(c) === hex(r.channel)));
      assert.equal(await b.outbox.queue(r.channel, { kind: 1, content: "{}" }), true);
      assert.equal(b.queued().length, 0, "nothing is queued into a deleted channel");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "the bot asks for its deletion once, however many rests come before the relay places it",
  DARWIN,
  async () => {
    const r = await rig();
    const { hold, submit } = holding();
    const b = botOn(r, {
      submit: (real) => async (kind, signed, sig) =>
        kind === 6 ? undefined : submit(real)(kind, signed, sig),
    });
    try {
      b.connection.start();
      await b.rested();
      const root = await prompted(r, b);
      await residual(r, b, hold, root, fill(70, 16));
      await erase(r, 9, [root]);
      const deletions = () => b.queued().filter((i) => i.kind === KIND_DELETION);
      await b.until(() => deletions().length === 1);
      const rests = b.outs.filter((o) => o.do === "rest").length;
      for (let n = 0; n < 2; n++) {
        await r.send({ to: r.botId, incarnation: incarnation(b) }, { text: `more ${n}` });
        await b.until(() => b.outs.filter((o) => o.do === "rest").length > rests + n);
      }
      assert.equal(deletions().length, 1, "one deletion in the outbox");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a deletion the relay refuses is dropped with a line in the log, not a fault, and is not asked again in this run",
  DARWIN,
  async () => {
    const r = await rig();
    let sent = 0;
    const { hold, submit } = holding();
    const b = botOn(r, {
      submit: (real) => async (kind, signed, sig) => {
        if (kind !== 6) return submit(real)(kind, signed, sig);
        sent++;
        return 1;
      },
    });
    try {
      b.connection.start();
      await b.rested();
      const root = await prompted(r, b);
      await residual(r, b, hold, root, fill(70, 16));
      await erase(r, 9, [root]);
      await b.until(() => sent === 1);
      const rests = b.outs.filter((o) => o.do === "rest").length;
      for (let n = 0; n < 2; n++) {
        await r.send({ to: r.botId, incarnation: incarnation(b) }, { text: `more ${n}` });
        await b.until(() => b.outs.filter((o) => o.do === "rest").length > rests + n);
      }
      assert.equal(sent, 1);
      assert.deepEqual([...b.store.saved.faults], []);
      assert.ok(b.lines.some((l) => l.includes("a deletion was refused")));
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a deletion that covers a turn at work tells the core to stop its thread, which stays: writes into it go on",
  DARWIN,
  async () => {
    const r = await rig();
    const root = { device: r.alice.first.id, name: fill(0, 16) };
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const first = await prompted(r, b);
      Object.assign(root, first);
      // A second prompt of the thread, handed on and never answered: a turn at work.
      const second = await r.send(
        { to: r.botId, incarnation: incarnation(b) },
        { text: "again", thread: idOf(root) },
      );
      await b.until(() => b.messages.length === 2);
      await erase(r, 9, [{ device: r.alice.first.id, name: fromHex(second.name) }]);
      await b.until(() => b.gone.length === 1);
      assert.deepEqual(b.gone[0]?.stop, [{ channel: hex(r.channel), thread: idOf(root) }]);
      // The thread itself is not deleted: writes into it go on.
      assert.equal(
        await b.outbox.queue(r.channel, { kind: 1, thread: root, content: line("again") }),
        true,
      );
      await b.until(async () => (await r.held()).messages.some((m) => m.kind === 1));
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a deleted channel is told to the core whole, and a deleted prompt the bot read together with its deletion is never handed on",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      const sent = await r.send(
        { to: r.botId, incarnation: await r.incarnation() },
        { text: "hi" },
      );
      await erase(r, 8, [{ device: r.alice.first.id, name: fromHex(sent.name) }]);
      b.connection.start();
      await b.rested();
      await b.until(() => b.gone.length === 1);
      assert.deepEqual(b.messages, [], "a deleted prompt is never run");
      await erase(r, 9);
      await b.until(() => b.gone.length === 2);
      assert.deepEqual(b.gone[1], { stop: [], threads: [], channels: [hex(r.channel)] });
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a deletion that covers only the answer being written stops the turn, and an answered turn is no turn at work",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const first = await prompted(r, b);
      // The answer's parts are tied to the prompt by the answer's name: a deletion of that name covers them.
      await erase(r, 9, [{ device: r.botId, name: answerName(platform, first) }]);
      await b.until(() => b.gone.length === 1);
      assert.deepEqual(b.gone[0]?.stop, [{ channel: hex(r.channel), thread: idOf(first) }]);
      // Answered, the prompt is no turn at work: a deletion of it stops nothing, and the thread is told deleted.
      const again = await r.send({ to: r.botId, incarnation: incarnation(b) }, { text: "two" });
      await b.until(() => b.messages.length === 2);
      b.messages[1]?.handled?.(true);
      await b.until(async () => (await r.held()).messages.some((m) => m.kind === 5));
      const second = { device: r.alice.first.id, name: fromHex(again.name) };
      await erase(r, 10, [second]);
      await b.until(() => b.gone.length === 2);
      assert.deepEqual(b.gone[1], {
        stop: [],
        threads: [{ channel: hex(r.channel), thread: idOf(second) }],
        channels: [],
      });
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a prompt whose hand-on waits for the store when its deletion is read is never handed on [model X4]",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const held = heldDecisions(b);
      const sent = await r.send({ to: r.botId, incarnation: incarnation(b) }, { text: "hi" });
      // The bot's start read back is what hands the prompt on, after a write of the store the test holds.
      await b.until(() => held.count() === 1);
      await erase(r, 9, [{ device: r.alice.first.id, name: fromHex(sent.name) }]);
      await b.until(() => b.outs.some((o) => o.do === "deletion"));
      held.release();
      // The deletion's step is queued behind the hand-on: once the core is told, the hand-on has run.
      await b.until(() => b.gone.length === 1);
      assert.deepEqual(
        b.messages,
        [],
        "it was read, and its deletion with it, before the core had it",
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "an owner's reply a deletion covers is never handed on, though it was read before the deletion [unit 3 row 9]",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const first = await prompted(r, b);
      const asked = fill(60, 16);
      assert.equal(
        await b.outbox.queue(r.channel, {
          kind: 9,
          re: first,
          name: asked,
          thread: first,
          content: JSON.stringify({ request: { type: "permission" } }),
        }),
        true,
      );
      await b.until(() => b.queued().length === 0);
      b.inbound.expect(asked, {
        requestId: "id1",
        ref: { channel: hex(r.channel), thread: idOf(first) },
        type: "permission",
      });
      const held = heldDecisions(b);
      const reply = await r.send(
        { kind: 10, to: r.botId, re: { device: r.botId, name: asked } },
        { answer: { type: "permission", allow: true } },
      );
      // The bot's start of the reply read back is what hands it on, after a write of the store the test holds.
      await b.until(() => held.count() === 1);
      await erase(r, 9, [{ device: r.alice.first.id, name: fromHex(reply.name) }]);
      await b.until(() => b.outs.some((o) => o.do === "deletion"));
      held.release();
      // The deletion's step is queued behind the hand-on: once the core is told, the hand-on has run.
      await b.until(() => b.gone.length === 1);
      assert.deepEqual(b.answers, [], "read, and its deletion with it, before the core had it");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a close the core is long in finishing holds no prompt of another thread, and a prompt into its thread waits for it [unit 3 rows 10 and 15]",
  DARWIN,
  async () => {
    const r = await rig();
    let end: () => void = () => {};
    const closing = new Promise<void>((resolve) => (end = resolve));
    const b = botOn(r, { deleted: () => closing });
    try {
      b.connection.start();
      await b.rested();
      const root = await prompted(r, b);
      const second = await r.send(
        { to: r.botId, incarnation: incarnation(b) },
        { text: "again", thread: idOf(root) },
      );
      await b.until(() => b.messages.length === 2);
      await erase(r, 9, [{ device: r.alice.first.id, name: fromHex(second.name) }]);
      await b.until(() => b.gone.length === 1);
      // The close is not over: a prompt of another thread is handed on all the same.
      await r.send({ to: r.botId, incarnation: incarnation(b) }, { text: "other" });
      await b.until(() => b.messages.length === 3);
      // A prompt into the thread being closed is read and started, and waits.
      await r.send(
        { to: r.botId, incarnation: incarnation(b) },
        { text: "third", thread: idOf(root) },
      );
      await b.until(
        () => b.outs.filter((o) => o.do === "message" && o.message.header.kind === 3).length === 4,
      );
      await new Promise((resolve) => setTimeout(resolve, 300));
      assert.equal(b.messages.length, 3, "held back while the core closes the thread");
      end();
      await b.until(() => b.messages.length === 4);
      assert.equal(b.messages[3]?.text, "third");
    } finally {
      end();
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a prompt of a thread that stays, whose turn a deletion cuts, is said cut and never answered [unit 3 row 14]",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const root = await prompted(r, b);
      const second = await r.send(
        { to: r.botId, incarnation: incarnation(b) },
        { text: "again", thread: idOf(root) },
      );
      await b.until(() => b.messages.length === 2);
      await erase(r, 9, [{ device: r.alice.first.id, name: fromHex(second.name) }]);
      await b.until(() => b.gone.length === 1);
      await b.until(async () => (await r.held()).messages.some((m) => m.kind === 6));
      // The core is done with the cut turn: it would answer it, quoting what the close dropped.
      b.messages[0]?.handled?.(true);
      b.messages[1]?.handled?.(true);
      await b.until(() => b.queued().length === 0);
      const held = (await r.held()).messages;
      assert.deepEqual(
        held.filter((m) => m.kind === 6).map((m) => toHex(m.re?.name ?? new Uint8Array())),
        [toHex(root.name)],
        "the earlier prompt is cut, once",
      );
      assert.deepEqual(
        held.filter((m) => m.kind === 5),
        [],
        "no answer: the cut prompt's would quote, and the deleted prompt's is covered",
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a write dropped because a deletion covers it never lands, and its name is kept for what names it after a restart [unit 3 row 12]",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const root = await prompted(r, b);
      await erase(r, 9, [root]);
      await b.until(() => b.outs.some((o) => o.do === "deletion"));
      const name = fill(70, 16);
      assert.equal(
        await b.outbox.queue(r.channel, { kind: 1, name, thread: root, content: line() }),
        true,
      );
      assert.equal(await b.outbox.landed([name]), false);
      assert.ok(
        b.connection.reading.kept.fed?.some((f) => bytesEqual(f.name, name)),
        "kept with the store",
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a message with a file whose blob is put while a deletion is read is not appended [unit 3 row 12]",
  DARWIN,
  async () => {
    const r = await rig();
    let open: () => void = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    const b = botOn(r, {
      put: (real) => async (id, bytes) => {
        await gate;
        return real(id, bytes);
      },
    });
    try {
      b.connection.start();
      await b.rested();
      const root = await prompted(r, b);
      const sending = b.outbox.queueFile(r.channel, {
        kind: 1,
        thread: root,
        content: line("see"),
        files: [{ bytes: Uint8Array.of(1), type: "t", name: "a" }],
      });
      await erase(r, 9, [root]);
      await b.until(() => b.outs.some((o) => o.do === "deletion"));
      open();
      assert.equal(await sending, "queued");
      assert.equal(b.queued().length, 0);
      assert.deepEqual(
        (await r.held()).messages.filter((m) => m.kind === 1),
        [],
      );
    } finally {
      open();
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a deletion of the request card a turn waits on stops that thread, and nothing waits on the request any more [unit 3 row 7]",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const first = await prompted(r, b);
      const asked = fill(60, 16);
      await b.outbox.queue(r.channel, {
        kind: 9,
        re: first,
        name: asked,
        thread: first,
        content: JSON.stringify({ request: { type: "permission" } }),
      });
      await b.until(() => b.queued().length === 0);
      // The core's own id for the request is not the message's name.
      b.inbound.expect(asked, {
        requestId: "approval-1",
        ref: { channel: hex(r.channel), thread: idOf(first) },
        type: "permission",
      });
      await erase(r, 9, [{ device: r.botId, name: asked }]);
      await b.until(() => b.gone.length === 1);
      assert.deepEqual(b.gone[0]?.stop, [{ channel: hex(r.channel), thread: idOf(first) }]);
      assert.equal(b.inbound.waiting.size, 0);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

/** The line the bot logs for an item the judge's closure alone covers, answered deleted (no text, name or id). */
const JUDGED =
  "relay: an item answered deleted, linked to a deletion only through tombstones, not delivered";
/** A text no line of the log may hold. */
const SECRET = "a reply text that stays out of the log";

const blobsOf = (dir: string) => {
  const folder = join(dir, "blobs");
  return existsSync(folder) ? readdirSync(folder) : [];
};

test(
  "after a start, a part the relay answers deleted, whose chain to the deleted prompt runs through tombstones, leaves the outbox as not delivered with its file, logged with no content, and feeds nothing [tombstone headers, 3.6 point 2]",
  DARWIN,
  async () => {
    const r = await rig();
    const first = botOn(r);
    let root: Reference;
    try {
      first.connection.start();
      await first.rested();
      root = await prompted(r, first);
    } finally {
      await first.stop();
    }
    const codes: (number | undefined)[] = [];
    const b = botOn(r, {
      put: () => async () => 0, // the blob never reaches the relay: the part is queued while the bot is not connected
      submit: (real) => async (k, s, g) => {
        const answer = await real(k, s, g);
        codes.push(answer);
        return answer;
      },
    });
    // What the stored outbox holds at the moment each line is logged.
    const storedAt = new Map<string, string[]>();
    const log = b.lines.push.bind(b.lines);
    b.lines.push = (...l: string[]) => {
      for (const line of l)
        storedAt.set(
          line,
          b.queued().map((i) => toHex(i.name)),
        );
      return log(...l);
    };
    try {
      // Two replies after the prompt, then the prompt's deletion: the relay erases all three, and the bot reads
      // the second and the third as tombstones, which no one signed.
      const reply = await r.send({ kind: 1, re: root }, { text: "again", thread: idOf(root) });
      const last = await r.send(
        { kind: 1, re: { device: r.alice.first.id, name: fromHex(reply.name) } },
        { text: "and again", thread: idOf(root) },
      );
      const name = fill(70, 16);
      const part = {
        kind: 4,
        name,
        re: {
          device: r.botId,
          name: answerName(platform, { device: r.alice.first.id, name: fromHex(last.name) }),
        },
        content: JSON.stringify({ say: "say", markdown: SECRET }), // names no thread: only its `re` ties it to the deleted prompt
        files: [{ bytes: Uint8Array.of(1, 2, 3), type: "text/plain", name: "a.txt" }],
      };
      assert.equal(await b.outbox.queueFile(r.channel, part), "queued");
      assert.equal(blobsOf(r.dir).length, 1);
      await erase(r, 9, [root]);
      b.connection.start();
      await b.until(() => b.queued().length === 0);
      assert.ok(codes.includes(12), "the relay answered deleted");
      assert.equal(await b.outbox.landed([name]), false, "it never landed");
      assert.deepEqual(blobsOf(r.dir), [], "its file went with it");
      assert.equal(
        b.connection.reading.kept.fed?.some((f) => bytesEqual(f.name, name)) ?? false,
        false,
        "its name feeds no closure",
      );
      await b.until(() => b.lines.some((l) => l.includes("not delivered")));
      assert.deepEqual(
        b.lines.filter((l) => l.includes("not delivered")),
        [JUDGED],
        "one line",
      );
      const stored = storedAt.get(JUDGED);
      assert.ok(stored, "the line was seen as it was logged");
      assert.equal(
        stored.includes(toHex(name)),
        false,
        "logged once the store holds the removal, not before",
      );
      assert.deepEqual(
        b.lines.filter((l) => l.includes(SECRET) || l.includes(toHex(name))),
        [],
        "no line holds its text or its name",
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a part the relay answers deleted with no deletion behind it stays in the outbox [tombstone headers, 3.6 point 2]",
  DARWIN,
  async () => {
    const r = await rig();
    const codes: (number | undefined)[] = [];
    const b = botOn(r, {
      submit: (real) => async (k, s, g) => {
        const m = k === 4 ? decodeMessage(s) : undefined;
        if (!m?.ok || m.value.header.kind !== 1) return real(k, s, g); // the bot's other messages go through
        codes.push(12);
        return 12; // a relay at fault: nothing a device read covers it
      },
    });
    try {
      b.connection.start();
      await b.rested();
      const root = await prompted(r, b);
      assert.equal(
        await b.outbox.queue(r.channel, {
          kind: 1,
          name: fill(70, 16),
          thread: root,
          content: line(),
        }),
        true,
      );
      await b.until(() => codes.length > 0);
      await new Promise((s) => setTimeout(s, 200));
      assert.equal(b.queued().length, 1, "it stays");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "an item that names one the judge dropped leaves the outbox with it, so a start between the two answers leaves nothing sent again at every rest [tombstone headers, review row 1]",
  DARWIN,
  async () => {
    const r = await rig();
    const first = botOn(r);
    let root: Reference;
    try {
      first.connection.start();
      await first.rested();
      root = await prompted(r, first);
    } finally {
      await first.stop();
    }
    const reply = await r.send({ kind: 1, re: root }, { text: "again", thread: idOf(root) });
    const last = await r.send(
      { kind: 1, re: { device: r.alice.first.id, name: fromHex(reply.name) } },
      { text: "and again", thread: idOf(root) },
    );
    const nameI = fill(70, 16);
    const nameJ = fill(71, 16);
    const queue = async (b: ReturnType<typeof botOn>) => {
      // I names the answer to the last reply, so its chain to the prompt runs through tombstones; J names I.
      const i = {
        kind: 4,
        name: nameI,
        re: {
          device: r.botId,
          name: answerName(platform, { device: r.alice.first.id, name: fromHex(last.name) }),
        },
        content: JSON.stringify({ say: "say", markdown: "x" }),
      };
      assert.equal(await b.outbox.queue(r.channel, i), true);
      const j = { kind: 4, name: nameJ, re: { device: r.botId, name: nameI }, content: i.content };
      assert.equal(await b.outbox.queue(r.channel, j), true);
    };
    const codes: [number, number | undefined][] = [];
    const sent: string[] = [];
    // The first run: I goes to the relay and is answered 12; J is held, as if the bot stopped before its answer.
    const a = botOn(r, {
      submit: (real) => async (k, s, g) => {
        const m = k === 4 ? decodeMessage(s) : undefined;
        if (m?.ok && bytesEqual(m.value.header.name, nameJ)) return undefined;
        const answer = await real(k, s, g);
        if (m?.ok) codes.push([m.value.header.name[0] as number, answer]);
        return answer;
      },
    });
    try {
      await erase(r, 9, [root]);
      await queue(a);
      a.connection.start();
      await a.until(() => codes.length > 0 && !a.queued().some((i) => bytesEqual(i.name, nameI)));
      assert.deepEqual(codes, [[70, 12]]);
    } finally {
      await a.stop();
    }
    // The next start reads the log from 0, and the relay still answers 12 to what names the erased.
    const b = botOn(r, {
      submit: (real) => async (k, s, g) => {
        const answer = await real(k, s, g);
        const m = k === 4 ? decodeMessage(s) : undefined;
        if (m?.ok) sent.push(`${m.value.header.name[0]}:${answer}`);
        return answer;
      },
    });
    try {
      // Asked here, where a failure still stops the relay.
      await a.until(() => a.lines.some((l) => l.includes("not delivered")));
      assert.deepEqual(
        a.lines.filter((l) => l.includes("not delivered")),
        [`${JUDGED}, with 1 that name it`],
        "one line for I, which counts J",
      );
      b.connection.start();
      await b.rested();
      await new Promise((s) => setTimeout(s, 500));
      assert.deepEqual(sent, [], "nothing of the chain is sent again");
      assert.deepEqual(b.queued(), [], "I and J are both gone");
      assert.deepEqual([...b.store.saved.faults], []);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

/**
 * The owner deletes the thread a reply goes into while the reply's submit waits: `stage` runs inside that
 * submit, after the deletion is placed; the reply is sent once the reading is at rest again, and the relay
 * answers it deleted. A plain message queued behind it lands once the reply's step is over, so every line
 * that step logs is in by then.
 */
async function deletedInFlight(
  stage: (b: ReturnType<typeof botOn>, name: Uint8Array) => Promise<void>,
  hold?: (b: ReturnType<typeof botOn>) => void,
) {
  const r = await rig();
  let root: Reference | undefined;
  const armed = { on: false };
  const codes: (number | undefined)[] = [];
  const name = fill(70, 16);
  const after = fill(71, 16);
  const b: ReturnType<typeof botOn> = botOn(r, {
    submit: (real) => async (k, s, g) => {
      const m = k === 4 ? decodeMessage(s) : undefined;
      if (!armed.on || !m?.ok || !bytesEqual(m.value.header.name, name)) return real(k, s, g);
      armed.on = false;
      await erase(r, 9, [root as Reference]);
      await stage(b, name);
      // The deletion is read in a pass, and until the pass is at rest the link sends nothing: the submit would answer `undefined`.
      await b.until(() => b.connection.reading.sendable);
      const code = await real(k, s, g);
      codes.push(code);
      return code;
    },
  });
  hold?.(b);
  try {
    b.connection.start();
    await b.rested();
    root = await prompted(r, b);
    armed.on = true;
    const reply = { kind: 1, name, thread: root, content: line(SECRET) };
    assert.equal(await b.outbox.queue(r.channel, reply), true);
    assert.equal(await b.outbox.queue(r.channel, { kind: 1, name: after, content: line() }), true);
    assert.equal(await b.outbox.landed([after]), true, "the message behind it lands");
    assert.deepEqual(codes, [12], "the relay answers the reply deleted");
    assert.deepEqual(
      b.lines.filter((l) => l.includes("not delivered")),
      [],
      "no line: the deletion read took it",
    );
    assert.equal(
      b.connection.reading.kept.fed?.some((f) => bytesEqual(f.name, name)) ?? false,
      true,
      "its name is kept, as a deletion read keeps it",
    );
    assert.deepEqual(b.queued(), [], "the outbox is empty");
  } finally {
    await b.stop();
    await r.stop();
  }
}

test(
  "a reply in flight when the owner deletes its thread, dropped by the deletion read during its submit and then answered deleted, leaves with no line and its name kept [not delivered]",
  DARWIN,
  () => {
    // Told when the outbox takes the deletion, inside the reading's pass, so the reply always meets a pass not at rest yet: a poll met one only under load.
    let read = () => {};
    const deletion = new Promise<void>((resolve) => (read = resolve));
    return deletedInFlight(
      async (b, name) => {
        await deletion;
        assert.ok(!b.queued().some((i) => bytesEqual(i.name, name)), "the deletion read took it");
      },
      (b) => {
        const take = b.outbox.take.bind(b.outbox);
        b.outbox.take = (out) => {
          take(out);
          if (out.do === "deletion") read();
        };
      },
    );
  },
);

test(
  "a reply answered deleted while the reading holds the deletion that covers it and the outbox has not applied it yet leaves through that deletion's closure, with no line and its name kept [not delivered]",
  DARWIN,
  async () => {
    const waiting: Parameters<ReturnType<typeof botOn>["outbox"]["take"]>[0][] = [];
    let holding = false;
    await deletedInFlight(
      async (b, name) => {
        holding = true;
        await b.until(() => waiting.length === 1);
        assert.ok(
          b.queued().some((i) => bytesEqual(i.name, name)),
          "still held: the outbox was not told",
        );
      },
      (b) => {
        // The outbox is never told of the deletion: only the reading holds it when the answer comes.
        const real = b.outbox.take.bind(b.outbox);
        b.outbox.take = (out) => {
          if (holding && out.do === "deletion") waiting.push(out);
          else real(out);
        };
      },
    );
  },
);
