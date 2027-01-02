/**
 * The turns no prompt opened as the provider writes them (messages design 5 and 8): each reply ends only its own, a
 * request and a shared file name the turn at work, a deletion and a removal end those of the threads they take, and a
 * message of the bot's own is edited by what its id says.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { referenceOf } from "../../../src/chat/relay/hex.ts";
import { RelayProvider } from "../../../src/chat/relay/provider.ts";
import type { ChatInbound, InboundMessage, TaskUpdate } from "../../../src/chat/seam.ts";
import { rowOf } from "../../../src/protocol/items.ts";
import { fill } from "../../protocol/sequence.ts";
import { E1, inc, rig, wait } from "./inbound-rig.ts";
import { inertOrder } from "./inert-order.ts";

type Rig = ReturnType<typeof rig>;

const hex = (bytes: Uint8Array | undefined) => bytes && Buffer.from(bytes).toString("hex");

const update = (over: Partial<TaskUpdate> = {}): TaskUpdate =>
  ({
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
  }) as TaskUpdate;

const items = (r: Rig) =>
  r.queued.map(({ draft }) => ({
    row: rowOf(draft),
    re: hex(draft.re?.name),
    name: hex(draft.name),
    content: JSON.parse(draft.content),
  }));
const rowsOf = (r: Rig, row: string) => items(r).filter((i) => i.row === row);

const hold = {
  type: "hold",
  requestId: "r1",
  other: { channel: "c", thread: "t" },
  link: "l",
} as never;

const chatOf = (r: Rig) =>
  new RelayProvider(r.bot.id, r.outbox, r.inbound, r.bot.platform, inertOrder(r.bot.id));

/** A prompt handed to the core, its start read back. */
async function prompted(r: Rig, thread?: string) {
  r.prompt({ text: "go", ...(thread ? { thread } : {}) });
  await r.feed();
  await r.echo();
  const message = r.messages.at(-1);
  assert.ok(message?.id);
  return message as InboundMessage & { id: string };
}

/** A prompt answered, so that what the thread writes next is of no prompt's turn. */
async function answered() {
  const r = rig();
  const message = await prompted(r);
  const chat = chatOf(r);
  const reply = chat.thread(message.ref).openReply(() => {}, message.id);
  await reply.text("answer");
  await reply.task(update({ background: true }));
  await reply.finish([]);
  message.handled?.(true);
  await wait();
  r.queued.splice(0);
  return { r, chat, reply, message, thread: chat.thread(message.ref) };
}

for (const how of ["closeOut of a resting reply", "a line of a closed-out reply"])
  test(`a report being written is one turn whatever ${how} does`, async () => {
    const { r, reply, thread } = await answered();
    const late = how.startsWith("a line");
    if (late) await reply.closeOut();
    const report = thread.openReply(() => {});
    await report.text("The build is gr", { ending: true });
    if (late) await reply.task(update({ status: "complete", background: true }));
    else await reply.closeOut();
    await report.text("een.", { ending: true });
    await report.finish([]);
    await report.closeOut();
    assert.deepEqual(
      rowsOf(r, "closing").map((i) => i.content.texts),
      [["The build is green."]],
    );
    assert.equal(rowsOf(r, "started").length, 1);
  });

test("a scheduled run's turn is the one its reply writes, and that reply ends", async () => {
  const { r, reply, thread } = await answered();
  await thread.scheduledRun?.(5);
  await reply.closeOut(); // a resting reply ends nothing of the run
  assert.deepEqual(rowsOf(r, "closing").concat(rowsOf(r, "ended")), []);
  const run = thread.openReply(() => {});
  await run.text("done");
  await run.finish([]);
  const [start, ...more] = rowsOf(r, "started");
  assert.deepEqual(more, []);
  assert.deepEqual(
    rowsOf(r, "closing").map((i) => [i.re, i.content.texts]),
    [[start?.name, ["done"]]],
  );
});

test("a second scheduled run before a reply writes goes into the first one's turn", async () => {
  const { r, thread } = await answered();
  await thread.scheduledRun?.(5);
  await thread.scheduledRun?.(6);
  await thread.openReply(() => {}).finish([]);
  assert.equal(rowsOf(r, "started").length, 1);
  assert.equal(rowsOf(r, "line").length, 2);
  assert.equal(rowsOf(r, "ended").length, 1);
});

test("a scheduled run that writes nothing is ended by its reply", async () => {
  const { r, thread } = await answered();
  await thread.scheduledRun?.(5);
  const run = thread.openReply(() => {});
  await run.finish([]);
  assert.deepEqual(
    rowsOf(r, "ended").map((i) => i.re),
    rowsOf(r, "started").map((i) => i.name),
  );
});

test("a scheduled run whose thread closes before a reply writes is ended", async () => {
  const { r, thread } = await answered();
  await thread.scheduledRun?.(5);
  await thread.close();
  assert.equal(rowsOf(r, "ended").length, 1);
});

test("no item names a start the outbox did not take", async () => {
  const { r, thread } = await answered();
  const report = thread.openReply(() => {});
  r.refusing.on = true;
  await report.text("one", { ending: true });
  await report.task(update({ id: "toolu_2" }));
  await assert.rejects(thread.ask("r1", hold, "Send?"));
  r.refusing.on = false; // the store writes again
  assert.equal(await report.settle(), false, "a text was lost");
  await report.text(" two", { ending: true });
  await report.finish([]);
  const starts = rowsOf(r, "started").map((i) => i.name);
  for (const item of items(r))
    if (item.re) assert.ok(starts.includes(item.re), `${item.row} names no start`);
});

const file = { name: "a.txt", title: "a", content: Uint8Array.of(1) };

test("a request and a shared file name the turn of the reply at work, not the latest prompt's", async () => {
  const r = rig();
  const first = await prompted(r);
  const second = await prompted(r, first.ref.thread); // handed on, waiting behind the first
  const thread = chatOf(r).thread(first.ref);
  const [one, two] = [first, second].map((m) => r.inbound.turnOf(referenceOf(m.id) as never));
  assert.ok(one && two);
  const named = async () => {
    r.queued.splice(0);
    await thread.ask("r1", hold, "Send?");
    await thread.share?.(file);
    return r.queued.map((q) => hex(q.draft.re?.name));
  };
  // Asked before anything is written: the turn of the oldest prompt the core holds.
  assert.deepEqual(await named(), [hex(one.start.name), hex(one.start.name)]);
  const reply = thread.openReply(() => {}, second.id);
  await reply.text("answering the second", { ending: true });
  assert.deepEqual(await named(), [hex(two.start.name), hex(two.start.name)]);
  await reply.finish([]);
  second.handled?.(true);
  await wait();
  const report = thread.openReply(() => {});
  await report.text("a report", { ending: true });
  const [start] = rowsOf(r, "started").slice(-1);
  assert.deepEqual(await named(), [start?.name, start?.name], "the report at work writes");
});

/** A report at work in an answered thread, and what a deletion and a removal do there. */
async function reporting() {
  const t = await answered();
  const report = t.thread.openReply(() => {});
  await report.text("half", { ending: true });
  const core = {
    ...t.r.target,
    deleted: async () => {},
    removed: () => [{ ref: t.message.ref, closes: true, done: Promise.resolve() }],
  } as unknown as ChatInbound;
  t.r.inbound.start(core);
  t.r.queued.splice(0);
  return { ...t, report };
}

const deleteThread = (r: Rig, message: InboundMessage) =>
  r.inbound.take({
    do: "deletion",
    channel: r.covering.channel,
    deletion: { scope: "thread", targets: [referenceOf(message.ref.thread)] },
    position: 99,
  } as never);

test("a removal that closes a thread ends its report as removed", async () => {
  const { r, report } = await reporting();
  r.inbound.take({ do: "removed", devices: [fill(9, 32)], position: 99 });
  await wait();
  await report.finish([]);
  assert.deepEqual(
    rowsOf(r, "closing").map((i) => i.content),
    [{ texts: ["half"], ended: "removed" }],
  );
});

test("a deletion of a report's thread ends it as stopped, and one that takes its start leaves no end", async () => {
  for (const covered of [false, true]) {
    const { r, report, message } = await reporting();
    r.outbox.covers = () => covered;
    deleteThread(r, message);
    await wait();
    await report.finish([]);
    assert.deepEqual(
      rowsOf(r, "closing").map((i) => i.content),
      covered ? [] : [{ texts: ["half"], ended: "stopped" }],
    );
    assert.deepEqual(rowsOf(r, "ended"), []);
  }
});

test("a text of the daemon's rewritten after a restart keeps its thread", async () => {
  const r = rig();
  const message = await prompted(r);
  const channel = () => chatOf(r).channel(message.ref.channel);
  const notice = await channel().notice("Restarting", message.id);
  assert.ok(typeof notice === "string");
  const text = r.queued.at(-1)?.draft;
  assert.ok(text?.thread, "the notice is in the prompt's thread");
  await r.echo();
  r.restart(); // and nothing read back yet
  r.queued.splice(0);
  await channel().rewrite(notice, "Restarted");
  const [{ draft }] = r.queued as [(typeof r.queued)[number]];
  assert.equal(rowOf(draft), "change");
  assert.deepEqual(draft.thread, text.thread);
  assert.deepEqual(draft.re?.name, text.name);
});

test("the crash repair of a request, before the bot reads back, ends it", async () => {
  const r = rig();
  const message = await prompted(r);
  const asked = await chatOf(r).thread(message.ref).ask("r1", hold, "Send?");
  assert.ok(typeof asked === "string");
  await r.echo();
  r.restart();
  r.queued.splice(0);
  // As the daemon does at a start: the repair runs before the chat is read.
  await chatOf(r).thread(message.ref).rewrite(asked, "Stopped before you answered.");
  assert.deepEqual(
    r.queued.map((q) => rowOf(q.draft)),
    ["outcome"],
  );
});

// The next run of the bot, which finds in the sequence a report's start it did not write.
test("a start with no prompt that this run sends for an earlier one is closed at its rest", async () => {
  const { r, thread } = await answered();
  const report = thread.openReply(() => {});
  await report.text("cut", { ending: true });
  const unsent = r.queued.splice(0);
  r.restart();
  // Sent by the new run: the outbox keeps a start with no `re`.
  for (const { draft } of unsent) r.bot.say(draft);
  r.bot.flush(r.seq, E1, inc);
  r.bot.outbox = [];
  await r.feed();
  assert.deepEqual(
    rowsOf(r, "closing").map((i) => i.content),
    [{ texts: ["cut"], ended: "restart" }],
  );
});

test("a question and a file asked for a message are of its turn, and cut no other text", async () => {
  const r = rig();
  const first = await prompted(r);
  const thread = chatOf(r).thread(first.ref);
  const reply = thread.openReply(() => {}, first.id);
  await reply.text("The build is gr", { ending: true });
  const word = await prompted(r, first.ref.thread);
  const turn = r.inbound.turnOf(referenceOf(word.id) as never);
  assert.ok(turn);
  r.queued.splice(0);
  await thread.ask("r1", hold, "Send?", word.id);
  await thread.share?.({ ...file, prompt: word.id });
  assert.deepEqual(
    r.queued.map((q) => hex(q.draft.re?.name)),
    [hex(turn.start.name), hex(turn.start.name)],
  );
  await reply.text("een.", { ending: true });
  await reply.finish([]);
  first.handled?.(true);
  await wait();
  assert.deepEqual(rowsOf(r, "closing")[0]?.content.texts, ["The build is green."]);
});

test("a report that goes on in a resting reply is the turn at work, not a waiting message's", async () => {
  const { r, reply, message, thread } = await answered();
  reply.turnStarts?.();
  await reply.task(update({ id: "toolu_2" }));
  const [line] = rowsOf(r, "line");
  assert.ok(line);
  await prompted(r, message.ref.thread); // handed on, waiting behind the report
  await thread.ask("r1", hold, "Allow?");
  assert.equal(rowsOf(r, "request")[0]?.re, line.re);
});

test("a resting reply leaves the turn a scheduled run opened to the reply that renders it", async () => {
  const { r, chat, reply, message, thread } = await answered();
  await thread.scheduledRun?.(1_700_000_000_000);
  const [start] = rowsOf(r, "started");
  await reply.task(update({ id: "toolu_2" })); // late, of the work behind it
  const run = chat.thread(message.ref).openReply(() => {});
  run.turnStarts?.();
  await run.text("ran", { ending: true });
  assert.equal(rowsOf(r, "piece").at(-1)?.re, start?.name);
});

for (const covered of [false, true])
  test(`a report a deletion ${covered ? "takes" : "stops"} writes no new turn with what it still held`, async () => {
    const { r, report, message } = await reporting();
    await report.text(" and its last words"); // held
    r.outbox.covers = () => covered;
    deleteThread(r, message);
    await wait();
    await report.finish([]);
    await report.closeOut();
    await report.text("later still");
    await wait();
    assert.deepEqual(
      items(r).map((i) => [i.row, i.content.texts]),
      covered ? [] : [["closing", ["half"]]],
    );
  });

test("a report a removal ends writes no new turn with what it still held", async () => {
  const { r, report } = await reporting();
  await report.text(" and its last words"); // held
  r.inbound.take({ do: "removed", devices: [fill(9, 32)], position: 99 });
  await wait();
  await report.finish([]);
  await report.closeOut();
  assert.deepEqual(
    items(r).map((i) => [i.row, i.content.texts]),
    [["closing", ["half"]]],
  );
});

test("deleting a report alone stops no session, and drops the rest of that report only", async () => {
  const { r, report } = await reporting();
  const taken: unknown[] = [];
  r.inbound.start({ ...r.target, deleted: async (gone) => void taken.push(gone) } as ChatInbound);
  await report.task(update({ id: "toolu_9" }));
  const start = r.queued.length;
  const [turn] = r.inbound.reports.list();
  assert.ok(turn);
  r.outbox.covers = (_, held) => hex(held.name) === hex(turn.start.name);
  r.inbound.take({
    do: "deletion",
    channel: r.covering.channel,
    deletion: { scope: "thread", targets: [turn.start] },
    position: 99,
  } as never);
  await wait();
  assert.deepEqual((taken[0] as { stop: unknown[] }).stop, []);
  await report.text("the rest of it", { ending: true });
  await report.task(update({ id: "toolu_2" }));
  await report.task(update({ id: "toolu_9", status: "complete" }));
  await report.image?.("toolu_9", [{ data: Uint8Array.of(1), mediaType: "image/png" }]);
  await wait();
  assert.equal(r.queued.length, start, "nothing more of the deleted turn");
  report.turnStarts?.();
  await report.text("another turn", { ending: true });
  assert.deepEqual(
    items(r)
      .slice(start)
      .map((i) => i.row),
    ["started", "piece"],
  );
});
