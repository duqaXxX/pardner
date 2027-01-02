/**
 * What the bot writes of a turn (messages design 4 to 6): pieces, lines and their changes, requests and their
 * outcomes, the one item that ends the turn, and the turns no prompt opened. The provider runs over the real
 * inbound side of `inbound-rig.ts`, its outbox a record.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { referenceOf } from "../../../src/chat/relay/hex.ts";
import { RelayProvider } from "../../../src/chat/relay/provider.ts";
import type { PushSink } from "../../../src/chat/relay/push.ts";
import type { Reply, TaskUpdate, ThreadRef, TurnEndFields } from "../../../src/chat/seam.ts";
import { rowOf } from "../../../src/protocol/items.ts";
import type { Reference } from "../../../src/protocol/messages.ts";
import type { Draft } from "../../../src/protocol/outbox.ts";
import { rig, wait } from "./inbound-rig.ts";
import { inertOrder } from "./inert-order.ts";

type Rig = ReturnType<typeof rig>;

const hex = (bytes: Uint8Array | undefined) => bytes && Buffer.from(bytes).toString("hex");

/** A draft as the tests read it: its row, what it names, its thread and its content. */
const seen = ({ draft }: { draft: Draft }) => ({
  row: rowOf(draft),
  re: hex(draft.re?.name),
  thread: draft.thread && hex(draft.thread.name),
  closes: draft.closes,
  content: JSON.parse(draft.content as string) as Record<string, unknown>,
});
const items = (r: Rig) => r.queued.map(seen);
const rows = (r: Rig) => r.queued.map((q) => rowOf(q.draft));
const named = (r: Rig, row: string) => r.queued.filter((q) => rowOf(q.draft) === row);
const nameOf = (r: Rig, row: string, at = 0) => hex(named(r, row)[at]?.draft.name) as string;

const pushes = () => {
  const told: unknown[][] = [];
  const sink: PushSink = {
    request: (ref, name) => void told.push(["request", ref, hex(name)]),
    done: (ref, name, ms) => void told.push(["done", ref, hex(name), ms]),
  };
  return { told, sink };
};

const provider = (r: Rig, sink?: PushSink) =>
  new RelayProvider(
    r.bot.id,
    r.outbox,
    r.inbound,
    r.bot.platform,
    inertOrder(r.bot.id),
    sink && ({ pushes: sink } as never),
  );

/** alice's prompt handed on, its start in the sequence: what the core is given, and the provider over it. */
async function handedOn(sink?: PushSink) {
  const r = rig();
  r.prompt({ text: "go" });
  await r.feed();
  await r.echo();
  const message = r.messages[0];
  assert.ok(message, "handed on");
  const started = r.seq.items.find((m) => rowOf(m.header) === "started");
  const start = hex(started?.header.name) as string;
  const prompt = referenceOf(message.id) as Reference;
  const chat = provider(r, sink);
  const ref: ThreadRef = message.ref;
  return {
    r,
    message,
    ref,
    chat,
    thread: chat.thread(ref),
    reply: chat.thread(ref).openReply(() => {}, message.id) as Reply,
    start,
    root: hex(prompt.name) as string,
    prompt,
  };
}

const update = (over: Partial<TaskUpdate> = {}): TaskUpdate => ({
  id: "toolu_1",
  title: "Bash(ls)",
  status: "in_progress",
  details: null,
  output: null,
  name: "Bash",
  task: false,
  message: false,
  agent: null,
  calls: 0,
  preview: null,
  startedAt: null,
  ...over,
});

const end = async (w: { message: { handled?: (s: boolean) => void }; reply: Reply }) => {
  await w.reply.finish([]);
  await w.reply.closeOut();
  w.message.handled?.(true);
  await wait();
};

test("a turn's texts and lines say where they stand, and one closing message holds the texts", async () => {
  const w = await handedOn();
  await w.reply.text("first");
  await w.reply.task(update());
  await w.reply.text("second");
  await w.reply.task(update({ status: "complete", output: "done" }));
  await end(w);
  const got = items(w.r);
  const line = nameOf(w.r, "line");
  const at = { thread: w.root };
  assert.deepEqual(
    got.map((i) => i.row),
    ["piece", "line", "piece", "line-change", "closing"],
  );
  assert.deepEqual(got[0], {
    ...at,
    row: "piece",
    re: w.start,
    closes: false,
    content: { at: 0, markdown: "first" },
  });
  assert.equal(got[1]?.re, w.start);
  assert.equal(got[1]?.closes, false);
  assert.deepEqual(
    [got[1]?.content.at, got[1]?.content.title, got[1]?.content.status],
    [1, "Bash(ls)", "in_progress"],
  );
  assert.deepEqual(got[2]?.content, { at: 1, markdown: "second" });
  // The change holds what changed and nothing else.
  assert.deepEqual(got[3], {
    ...at,
    row: "line-change",
    re: line,
    closes: true,
    content: { status: "complete", output: "done" },
  });
  assert.deepEqual(got[4], {
    ...at,
    row: "closing",
    re: w.start,
    closes: true,
    content: { texts: ["first", "second"] },
  });
});

test("a line finished when first written is closed at once, or its thread would stay open", async () => {
  const w = await handedOn();
  await w.reply.task(update({ title: "Update(a.txt)", status: "complete" }));
  await w.reply.task(update({ title: "Update(a.txt)", status: "complete" }));
  assert.deepEqual(rows(w.r), ["line", "line-change"]);
  assert.deepEqual(items(w.r)[1], {
    row: "line-change",
    re: nameOf(w.r, "line"),
    thread: w.root,
    closes: true,
    content: {},
  });
});

test("a line that goes on in the background closes only when its task ends", async () => {
  const w = await handedOn();
  await w.reply.task(update());
  await w.reply.task(update({ background: true, details: "Running in background" }));
  await w.reply.task(update({ background: true, status: "complete", details: null }));
  // What changes after its end is a change that ends nothing: the first end counted.
  await w.reply.task(update({ background: true, status: "error", details: null }));
  assert.deepEqual(
    items(w.r).map((i) => [i.row, i.closes, i.content.status, i.content.details]),
    [
      ["line", false, "in_progress", null],
      ["line-change", false, undefined, "Running in background"],
      ["line-change", true, "complete", null],
      ["line-change", false, "error", undefined],
    ],
  );
});

test("a turn that wrote no text ends with `ended`", async () => {
  const w = await handedOn();
  await end(w);
  assert.deepEqual(items(w.r), [
    { row: "ended", re: w.start, thread: w.root, closes: true, content: {} },
  ]);
});

test("what is written once the prompt is answered is a turn of its own, with a start, closed at its end", async () => {
  const w = await handedOn();
  await w.reply.text("answer");
  await end(w);
  w.r.queued.splice(0);
  const report = w.chat.thread(w.ref).openReply(() => {}) as Reply;
  await report.text("report one");
  await report.task(update({ id: "toolu_9", status: "complete" }));
  await report.text("report two");
  await report.finish([]);
  const loose = nameOf(w.r, "started");
  const got = items(w.r);
  assert.deepEqual(
    got.map((i) => i.row),
    ["started", "piece", "line", "line-change", "piece", "closing"],
  );
  assert.equal(got[0]?.re, undefined);
  assert.equal(got[0]?.thread, w.root);
  assert.deepEqual([got[1]?.re, got[2]?.re, got[4]?.re, got[5]?.re], [loose, loose, loose, loose]);
  assert.deepEqual(got[5]?.content, { texts: ["report one", "report two"] });
  // The next report is another turn; one with no text ends with `ended`.
  w.r.queued.splice(0);
  await report.task(update({ id: "toolu_10", status: "complete" }));
  await report.closeOut();
  assert.deepEqual(rows(w.r), ["started", "line", "line-change", "ended"]);
  assert.notEqual(nameOf(w.r, "started"), loose);
});

test("a text after its reply was closed out is a text of the thread's, in no turn", async () => {
  const w = await handedOn();
  await end(w);
  w.r.queued.splice(0);
  await w.reply.text("late");
  assert.deepEqual(items(w.r), [
    {
      row: "text",
      re: undefined,
      thread: w.root,
      closes: false,
      content: { markdown: "late", say: "say" },
    },
  ]);
});

test("a scheduled run is a turn of its own: its line, then what the run says", async () => {
  const w = await handedOn();
  await end(w);
  w.r.queued.splice(0);
  await w.thread.scheduledRun?.(1_700_000_000_000);
  const report = w.chat.thread(w.ref).openReply(() => {}) as Reply;
  await report.text("ran");
  await report.finish([]);
  const loose = nameOf(w.r, "started");
  const got = items(w.r);
  assert.deepEqual(
    got.map((i) => i.row),
    ["started", "line", "line-change", "piece", "closing"],
  );
  assert.deepEqual(got[1]?.content, {
    at: 0,
    title: "Running scheduled task",
    status: "complete",
    scheduledAt: 1_700_000_000_000,
  });
  assert.deepEqual([got[1]?.re, got[3]?.re, got[4]?.re], [loose, loose, loose]);
  assert.equal(got[2]?.closes, true);
});

test("a request names its turn, says the texts before it, and ends with its outcome", async () => {
  const p = pushes();
  const w = await handedOn(p.sink);
  await w.reply.text("before");
  const ask = (id: string) =>
    w.thread.ask(id, { type: "shell", requestId: id, command: "ls", folder: "demo" }, `run ${id}`);
  const one = await ask("r1");
  const two = await ask("r2");
  const three = await ask("r3");
  const [first] = items(w.r).filter((i) => i.row === "request");
  assert.deepEqual(first, {
    row: "request",
    re: w.start,
    thread: w.root,
    closes: false,
    content: { at: 1, title: "run r1", request: { type: "shell", command: "ls", folder: "demo" } },
  });
  assert.deepEqual(p.told[0], ["request", w.ref, one]);
  w.r.queued.splice(0);
  assert.equal(await w.thread.withdraw(one), true);
  await w.thread.keepAnswers(two, [], {});
  await w.thread.rewrite(three, "gone");
  const outcome = (re: string, content: object) => ({
    row: "outcome",
    re: re.slice(-32),
    thread: w.root,
    closes: true,
    content,
  });
  assert.deepEqual(items(w.r), [
    outcome(one, { withdrawn: true }),
    outcome(two, { answered: true }),
    outcome(three, { markdown: "gone" }),
  ]);
  assert.equal(w.r.inbound.waiting.size, 0);
  // A request of work that goes on after its turn closed names that turn still.
  await end(w);
  w.r.queued.splice(0);
  await ask("r4");
  assert.deepEqual(rows(w.r), ["request"]);
  assert.equal(items(w.r)[0]?.re, w.start);
});

test("a text of the daemon's own is written again or withdrawn by a change", async () => {
  const w = await handedOn();
  const notice = (await w.thread.withdrawableNotice("waiting")) as string;
  await w.thread.withdraw(notice);
  await w.thread.rewrite(notice, "done waiting");
  assert.deepEqual(items(w.r), [
    {
      row: "text",
      re: undefined,
      thread: w.root,
      closes: false,
      content: { markdown: "waiting", say: "notice" },
    },
    {
      row: "change",
      re: notice.slice(-32),
      thread: w.root,
      closes: false,
      content: { withdrawn: true },
    },
    {
      row: "change",
      re: notice.slice(-32),
      thread: w.root,
      closes: false,
      content: { markdown: "done waiting" },
    },
  ]);
});

test("a line that answers a prompt names the prompt's turn and carries its thread", async () => {
  const w = await handedOn();
  const channel = w.chat.channel(w.ref.channel);
  const sent = (await channel.notice("no such folder", w.message.id)) as string;
  await channel.rewrite(sent, "no folder");
  await w.thread.tell("plan mode on", { answers: w.message.id });
  await w.thread.notice("Stopped");
  assert.deepEqual(
    items(w.r).map((i) => [i.row, i.re, i.thread, i.content]),
    [
      ["text", w.start, w.root, { markdown: "no such folder", say: "notice" }],
      ["change", sent.slice(-32), w.root, { markdown: "no folder" }],
      ["text", w.start, w.root, { markdown: "plan mode on", say: "tell" }],
      ["text", undefined, w.root, { markdown: "Stopped", say: "notice" }],
    ],
  );
});

test("a shared file is a text with its title, in the turn at work", async () => {
  const w = await handedOn();
  const file = { name: "a.txt", title: "The report", content: new Uint8Array([1]) };
  await w.thread.share?.(file);
  await end(w);
  await w.thread.share?.(file);
  assert.deepEqual(
    items(w.r).filter((i) => i.row === "text"),
    [w.start, undefined].map((re) => ({
      row: "text",
      re,
      thread: w.root,
      closes: false,
      content: { markdown: "", title: "The report" },
    })),
  );
});

test("the images of a line are a line of their own that names it, closed at once", async () => {
  const w = await handedOn();
  await w.reply.task(update({ status: "complete" }));
  const line = nameOf(w.r, "line");
  w.r.queued.splice(0);
  await w.reply.image?.("toolu_1", [{ data: new Uint8Array([1]), mediaType: "image/png" }]);
  await wait();
  const [image, closed] = items(w.r);
  assert.equal(rows(w.r).length, 2);
  assert.deepEqual(image?.content, {
    at: 0,
    title: "",
    status: "complete",
    of: line,
  });
  assert.equal(image?.re, w.start);
  assert.equal(w.r.queued[0]?.draft.files?.[0]?.name, "image-1.png");
  assert.deepEqual(
    [closed?.row, closed?.re, closed?.closes],
    ["line-change", nameOf(w.r, "line"), true],
  );
});

const turnEnd = (over: Partial<TurnEndFields> = {}): TurnEndFields => ({
  bypass: false,
  planning: false,
  model: "Opus 5.5",
  effort: null,
  effortObserved: null,
  folder: null,
  branch: null,
  gitUntrusted: false,
  changes: null,
  sessionTokens: null,
  contextPercent: null,
  sessionLimit: null,
  weekLimit: null,
  account: null,
  accountPlan: null,
  sessionCost: null,
  work: { durationMs: 12_000, doneAt: 1_763_999_820_000 },
  ...over,
});

test("a work's end is a `work-done` with its line, and the mark that it is done one with its length", async () => {
  const p = pushes();
  const w = await handedOn(p.sink);
  await w.thread.workEnded?.(12_000);
  await w.reply.showTurnEnd(turnEnd());
  const got = items(w.r);
  assert.deepEqual(got[0], {
    row: "work-done",
    re: undefined,
    thread: w.root,
    closes: false,
    content: { durationMs: 12_000 },
  });
  assert.deepEqual(got[1]?.content, { duration: "12s", session: "Opus 5.5" });
  assert.deepEqual(rows(w.r), ["work-done", "work-done", "work"]);
  assert.deepEqual(p.told, [["done", w.ref, nameOf(w.r, "work-done"), 12_000]]);
});

test("a work's end with neither length nor line writes no item of its own", async () => {
  const w = await handedOn();
  await w.reply.showTurnEnd(turnEnd({ work: null, model: null }));
  assert.deepEqual(rows(w.r), []);
});

test("a session's title is its field alone, and a guess at the next prompt an item of its own", async () => {
  const w = await handedOn();
  await w.chat.titleThread(w.ref, "The title");
  await w.thread.suggestNext?.("run the tests");
  assert.deepEqual(
    items(w.r).map((i) => [i.row, i.thread, i.content]),
    [
      ["title", w.root, { title: "The title" }],
      ["next", w.root, { next: "run the tests" }],
    ],
  );
});

test("work taken up goes on in its prompt's turn: one message holds the texts of both runs", async () => {
  const w = await handedOn();
  await w.reply.text("before the restart");
  await w.reply.settle(); // a text is held a while before it is written
  await w.r.echo();
  w.r.queued.splice(0);
  w.r.restart();
  let taken: ReturnType<RelayProvider["resume"]> | undefined;
  w.r.inbound.start({
    ...w.r.target,
    caughtUp: async () => {
      taken = w.r.inbound.resume(w.ref, [w.message.id], [hex(w.r.app.id) as string]);
      return [];
    },
  });
  await w.r.feed();
  assert.ok(taken && "handled" in taken);
  const chat = provider(w.r);
  // The prompt that takes the work up is the daemon's own: its reply names no prompt.
  const reply = chat.thread(w.ref).openReply(() => {}) as Reply;
  await reply.text("after it");
  await reply.finish([]);
  await reply.closeOut();
  taken.handled(true);
  await wait();
  assert.deepEqual(
    items(w.r).map((i) => [i.row, i.re, i.content]),
    [
      ["piece", w.start, { at: 1, markdown: "after it" }],
      ["closing", w.start, { texts: ["before the restart", "after it"] }],
    ],
  );
});

test("work given up later in the run, after it was to wait for the next start, closes its turn then", async () => {
  const w = await handedOn();
  w.r.queued.splice(0);
  w.r.restart();
  let taken: ReturnType<RelayProvider["resume"]> | undefined;
  w.r.inbound.start({
    ...w.r.target,
    caughtUp: async () => {
      taken = w.r.inbound.resume(w.ref, [w.message.id], [hex(w.r.app.id) as string]);
      return [];
    },
  });
  await w.r.feed();
  assert.ok(taken && "handled" in taken);
  taken.handled(false, true); // the login expired: the work waits
  await wait();
  assert.deepEqual(rows(w.r), []);
  taken.handled(false); // the owner gave it up
  await wait();
  assert.deepEqual(
    items(w.r).map((i) => [i.row, i.re, i.content]),
    [["ended", w.start, { ended: "restart" }]],
  );
});
