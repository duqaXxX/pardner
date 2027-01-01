/**
 * A turn's tool calls as lines (turn work design 2.1, 2.2, 2.5; messages design 5): the reply writes a line when
 * it first sees it and a change of the fields that changed when its status, output or preview does. The outbox is
 * a record.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { referenceOf } from "../../../src/chat/relay/hex.ts";
import type { Inbound } from "../../../src/chat/relay/inbound.ts";
import { fitLine, type Line } from "../../../src/chat/relay/line.ts";
import type { Outbox } from "../../../src/chat/relay/outbox.ts";
import { RelayProvider } from "../../../src/chat/relay/provider.ts";
import { TurnTexts } from "../../../src/chat/relay/turn-texts.ts";
import type { Reply, TaskUpdate } from "../../../src/chat/seam.ts";
import { rowOf, writeItem } from "../../../src/protocol/items.ts";
import type { Draft } from "../../../src/protocol/outbox.ts";
import { platform } from "../../relay/support.ts";
import { inertOrder } from "./inert-order.ts";
import { looseTurns } from "./loose-turns.ts";

const self = new Uint8Array(32).fill(7);
const prompt = "ab".repeat(32) + "cd".repeat(16);
const ref = { channel: "01".repeat(32), thread: prompt };
const ROOM = 1_048_576 - 4096;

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

const preview = (body: string, over = {}) => ({
  title: "Update(a.txt)",
  summary: "Added 1 line, removed 1 line",
  body,
  language: "diff" as const,
  plain: false,
  record: false,
  ...over,
});

/** A reply for `prompt` over an outbox that records its drafts; `refuse` makes it say false. */
function setup(options: { prompt?: boolean; refuse?: (d: Draft) => boolean } = {}) {
  const queued: Draft[] = [];
  const state = { closed: false };
  const mine = new Set<string>();
  const outbox = {
    queue: async (_: unknown, draft: Draft) => {
      if (options.refuse?.(draft)) return false;
      // The name must be in the set already: the text can be read back as soon as it is queued.
      if (rowOf(draft) === "line")
        assert.ok(mine.has(Buffer.from(draft.name ?? []).toString("hex")));
      queued.push(draft);
      return true;
    },
    holds: () => true,
  } as unknown as Outbox;
  // The start of the prompt's turn, as the bot read it back.
  const turn = { start: { device: self, name: referenceOf(prompt)?.name }, texts: new TurnTexts() };
  const inbound = {
    ...looseTurns(self, platform, outbox),
    closed: () => state.closed,
    mine,
    turnOf: () => turn,
    resumedTurn: () => undefined,
  } as unknown as Inbound;
  let now = 1_000_000;
  const clock = { time: () => 50 };
  const provider = new RelayProvider(
    self,
    outbox,
    inbound,
    { ...platform, now: () => now },
    inertOrder(self),
    undefined,
    clock,
  );
  const reply: Reply = provider
    .thread(ref)
    .openReply(() => {}, options.prompt === false ? undefined : prompt);
  const body = (d: Draft | undefined) => JSON.parse(d?.content ?? "null");
  const rows = () => queued.map((d) => rowOf(d));
  return { reply, queued, rows, state, mine, body, tick: (ms: number) => (now += ms) };
}

test("a line is written at first sight and changed only when status, output or preview changes", async () => {
  const { reply, queued, rows, body } = setup();
  await reply.task(update({ startedAt: 48 }));
  await reply.task(update({ startedAt: 48, details: "more" })); // details alone: nothing
  await reply.task(update({ status: "complete", startedAt: 48 }));
  await reply.task(update({ status: "complete", startedAt: 48, output: "first line" }));
  await reply.task(update({ status: "complete", startedAt: 48, output: "first line", calls: 3 })); // nothing
  assert.deepEqual(rows(), ["line", "line-change", "line-change"]);
  const [line, ended, output] = queued as [Draft, Draft, Draft];
  assert.deepEqual(
    line.re,
    { device: self, name: referenceOf(prompt)?.name },
    "the line names the start of its turn",
  );
  assert.deepEqual(line.thread, referenceOf(prompt), "the thread is the header's");
  assert.deepEqual(body(line), {
    at: 0,
    title: "Bash(ls)",
    status: "in_progress",
    details: null,
    output: null,
    task: false,
    message: false,
    agent: null,
    calls: 0,
    preview: null,
    startedAt: 1_000_000 - 2000,
  });
  for (const change of [ended, output]) {
    assert.deepEqual(change.re, { device: self, name: line.name });
    assert.deepEqual(change.thread, referenceOf(prompt));
  }
  // The change that says how the line ended closes it, and no other does.
  assert.deepEqual([ended.closes, output.closes], [true, false]);
  assert.deepEqual(body(ended), { status: "complete" });
  assert.deepEqual(body(output), { output: "first line" });
});

test("an agent's type, model and effort go out in the line and the change that brings one, and a line with none writes no key", async () => {
  const { reply, queued, rows, body } = setup();
  const head = { task: true, agent: "Fix the fold", agentType: "implementer", effort: "high" };
  await reply.task(update({ ...head }));
  // The model comes with the launch's result, when the line's status, output and preview stay as
  // they were: the edit that carries it is the model's alone.
  await reply.task(update({ ...head, model: "Sonnet 5.5" }));
  await reply.task(update({ ...head, model: "Sonnet 5.5" })); // nothing
  await reply.task(update({ id: "toolu_2", title: "Bash(ls)" }));
  assert.deepEqual(rows(), ["line", "line-change", "line"]);
  const [line, change, plain] = queued as [Draft, Draft, Draft];
  assert.deepEqual(
    [body(line).agentType, body(line).effort, "model" in body(line)],
    ["implementer", "high", false],
  );
  assert.deepEqual(body(change), { model: "Sonnet 5.5" });
  for (const key of ["agentType", "model", "effort"]) assert.equal(key in body(plain), false, key);
});

test("a hook failure on a line goes out in a change of the line, and a line with none writes no key", async () => {
  const { reply, queued, rows, body } = setup();
  const failure = { title: "PreToolUse:Bash hook failed", line: "boom", text: "boom", count: 1 };
  await reply.task(update());
  // Nothing else of the line changed: the edit that carries the failure is the failure's alone.
  await reply.task(update({ hookFailures: [failure] }));
  await reply.task(update({ hookFailures: [failure] })); // nothing
  await reply.task(update({ hookFailures: [{ ...failure, count: 2 }] }));
  assert.deepEqual(rows(), ["line", "line-change", "line-change"]);
  const [line, first, second] = queued as [Draft, Draft, Draft];
  assert.equal("hookFailures" in body(line), false);
  assert.deepEqual(body(first), { hookFailures: [failure] });
  assert.equal(body(second).hookFailures[0].count, 2);
});

test("a line with five hook failures at the core's caps fits the room whole and reads back", () => {
  const failures = Array.from({ length: 5 }, (_, i) => ({
    title: `PreToolUse:Tool${i} hook failed`,
    line: "l".repeat(300),
    text: "t".repeat(1500),
    count: 99,
  }));
  const line = { ...lineOf("1 +a"), hookFailures: failures, preview: null };
  const json = fitLine("line", line, ROOM);
  assert.equal(json, writeItem("line", line as never));
  assert.deepEqual(JSON.parse(json as string).hookFailures, failures);
});

test("a line's fold words go out in the line, which no change repeats; a line with none writes no key (#27)", async () => {
  const { reply, queued, body } = setup();
  const fold = ["Ran {n} shell command", "Ran {n} shell commands"] as const;
  await reply.task(update({ fold }));
  await reply.task(update({ fold, status: "complete" }));
  await reply.task(update({ id: "toolu_2", name: "WebFetch", title: "WebFetch: a" }));
  const [line, change, plain] = queued as [Draft, Draft, Draft];
  assert.deepEqual(body(line).fold, fold);
  assert.deepEqual(body(change), { status: "complete" });
  assert.equal("fold" in body(plain), false, "a tool with no words carries none");
});

test("a step's kind, mark and denial go out in the line and its changes, and a line with none writes no key (#608)", async () => {
  const { reply, queued, body } = setup();
  await reply.task(update({ status: "complete", kind: "shell", step: true }));
  await reply.task(update({ status: "error", kind: "shell", step: true, denied: true }));
  await reply.task(update({ id: "toolu_2" }));
  const [line, , change, plain] = queued as [Draft, Draft, Draft, Draft];
  assert.deepEqual([body(line).kind, body(line).step], ["shell", true]);
  assert.deepEqual(body(change), { status: "error", denied: true });
  assert.deepEqual(
    ["kind", "step", "denied"].filter((key) => key in body(plain)),
    [],
  );
});

test("a step of the daemon's is written as a line, and changed by its id (#608)", async () => {
  const { reply, queued, rows, body } = setup();
  const step = update({ id: "c1", name: "", task: true, status: "complete", kind: "agent" });
  assert.ok(reply.step);
  await reply.step(step);
  await reply.step({ ...step, status: "error", output: "no such agent" });
  assert.deepEqual(rows(), ["line", "line-change", "line-change"]);
  assert.deepEqual(
    queued.map((d) => [d.closes, body(d).status]),
    [
      [false, "complete"],
      [true, undefined],
      [false, "error"],
    ],
  );
});

test("a call's line that becomes a task's line is a change, and its agent goes out with it", async () => {
  // A background command's call: the call's end only makes the line a task's (`task`, `details`).
  const { reply, queued, rows, body } = setup();
  await reply.task(update({ startedAt: 48 }));
  await reply.task(update({ startedAt: 48, task: true, details: "Running in background" }));
  await reply.task(update({ startedAt: 48, task: true, details: "Running in background" })); // nothing
  assert.deepEqual(rows(), ["line", "line-change"]);
  assert.equal(body(queued[1]).task, true);
  await reply.task(update({ id: "toolu_2", task: true, agent: "Run ls", startedAt: 48 }));
  assert.equal(body(queued[2]).agent, "Run ls");
});

test("a changed preview is a change; an unchanged one is not", async () => {
  const { reply, rows } = setup();
  await reply.task(update({ status: "complete", preview: preview("1 +a") }));
  await reply.task(update({ status: "complete", preview: preview("1 +a") }));
  await reply.task(update({ status: "complete", preview: preview("1 +b") }));
  // The line, the change that ends it, and the one of the preview.
  assert.deepEqual(rows(), ["line", "line-change", "line-change"]);
});

test("finish writes a change for each closed line that differs, a line for one first seen there", async () => {
  const { reply, queued, rows, body } = setup();
  await reply.task(update({ id: "a" }));
  await reply.task(update({ id: "b", title: "Bash(sleep)" }));
  await reply.task(update({ id: "c", title: "Task", task: true }));
  await reply.finish([
    update({ id: "a", status: "error", output: "Stopped" }),
    update({ id: "b", title: "Bash(sleep)", details: "Running in background" }), // status unchanged, details differ
    update({ id: "c", title: "Task", task: true }), // identical: nothing
    update({ id: "d", title: "Late" }), // first seen here
  ]);
  assert.deepEqual(rows(), ["line", "line", "line", "line-change", "line-change", "line"]);
  assert.deepEqual(body(queued[3]), { status: "error", output: "Stopped" });
  assert.deepEqual(body(queued[4]), { details: "Running in background" });
  assert.equal(body(queued[5]).title, "Late");
});

test("a line is written for as long as the reply lives: after the answer, after finish, with no prompt", async () => {
  // Once the prompt is answered, what follows is a turn of its own, which the reply ends.
  const answered = setup();
  answered.state.closed = true;
  await answered.reply.task(update({ task: true }));
  await answered.reply.task(update({ task: true, status: "complete" }));
  await answered.reply.finish([update({ id: "y" })]);
  assert.deepEqual(answered.rows(), ["started", "line", "line-change", "line", "ended"]);
  const start = { device: self, name: answered.queued[0]?.name };
  assert.deepEqual([answered.queued[1]?.re, answered.queued[4]?.re], [start, start]);

  // A reply with no prompt (a scheduled run, a report turn that opened its own reply): a turn of its own too.
  const none = setup({ prompt: false });
  await none.reply.task(update());
  await none.reply.finish([update({ status: "complete" })]);
  assert.deepEqual(none.rows(), ["started", "line", "line-change", "ended"]);
  assert.equal(none.queued[0]?.re, undefined);
  assert.deepEqual(none.queued[1]?.re, { device: self, name: none.queued[0]?.name });
  assert.deepEqual(none.queued[2]?.re, { device: self, name: none.queued[1]?.name });

  // Once finish has run the reply still writes a line's later change (a task that ends after the turn).
  const done = setup();
  await done.reply.task(update({ task: true }));
  await done.reply.finish([]);
  await done.reply.task(update({ task: true, status: "complete" }));
  await done.reply.task(update({ id: "z", task: true }));
  assert.deepEqual(done.rows(), ["line", "line-change", "line"]);
});

test("a line's name is in the bot's own set before its text is queued, and stays", async () => {
  const { reply, queued, mine } = setup();
  const seen: boolean[] = [];
  await reply.task(update());
  await reply.task(update({ status: "complete" }));
  seen.push(mine.has(Buffer.from(queued[0]?.name ?? []).toString("hex")));
  assert.deepEqual(seen, [true]);
  assert.equal(mine.size, 1, "the change adds no name of its own");
});

test("a refused line never makes the reply unlanded, and is written once whatever the queue said", async () => {
  const { reply, rows } = setup({ refuse: (d) => rowOf(d) === "line" });
  await reply.task(update());
  assert.equal(await reply.settle(), true, "the line is no part of what must land");
  await reply.task(update({ status: "complete" }));
  await reply.task(update({ status: "complete" }));
  assert.deepEqual(rows(), ["line-change"], "no second line for the same call");
});

test("finish stops at an aborted signal; a task's update after it is still written", async () => {
  const { reply, queued } = setup();
  const abort = new AbortController();
  abort.abort();
  await reply.finish([update({ id: "a" })], abort.signal);
  assert.deepEqual(queued, []);
  await reply.task(update({ id: "b" }));
  assert.equal(queued.length, 1);
});

test("startedAt is wall-clock milliseconds computed when the line is written", async () => {
  const { reply, queued, body, tick } = setup();
  await reply.task(update({ startedAt: 49.5 }));
  tick(10_000);
  await reply.task(update({ startedAt: 49.5, status: "complete" }));
  assert.equal(body(queued[0]).startedAt, 1_000_000 - 500);
  assert.deepEqual(body(queued[1]), { status: "complete" }, "the call's start is not said again");
});

const lineOf = (body: string): Line & { at: number } => ({
  at: 0,
  title: "t",
  status: "complete",
  details: null,
  output: null,
  task: false,
  message: false,
  agent: null,
  calls: 0,
  preview: preview(body),
  startedAt: null,
});
const size = (json: string | undefined) => Buffer.byteLength(json ?? "");

test("a line within the room is written as is", () => {
  const line = lineOf("1 +a\n2 -b");
  assert.equal(fitLine("line", line, ROOM), writeItem("line", line as never));
});

test("a preview body past the room is cut at a line end and says how many lines went", () => {
  const rows = Array.from({ length: 40_000 }, (_, i) => `${i} +${"x".repeat(60)}`);
  const json = fitLine("line", lineOf(rows.join("\n")), ROOM);
  assert.ok(size(json) <= ROOM && size(json) > ROOM - 200);
  const cut = JSON.parse(json as string).preview.body as string;
  const kept = cut.split("\n");
  const marker = kept.pop() as string;
  assert.match(marker, /^… \+\d+ lines$/);
  assert.equal(kept.length + Number(marker.match(/\d+/)), rows.length);
  assert.deepEqual(kept, rows.slice(0, kept.length), "whole lines only");
});

const bodyOf = (json: string | undefined) => JSON.parse(json as string) as Line;
const text = (n: number, line = "y") => `${line}\n`.repeat(n);

test("the longest of body, details and output is cut first, to the room the rest leaves", () => {
  const task = bodyOf(fitLine("line", { ...lineOf(text(150_000)), output: text(450_000) }, ROOM));
  assert.match(task.output ?? "", /\n… \+\d+ lines$/, "the longer output is cut");
  assert.equal(task.preview?.body, text(150_000), "and the body, which then fits, is whole");
  const small = bodyOf(fitLine("line", { ...lineOf("1 +a"), details: text(700_000) }, ROOM));
  assert.equal(small.preview?.body, "1 +a", "a small body stays");
  assert.match(small.details ?? "", /\n… \+\d+ lines$/);
});

test("two long fields that fit together once one is cut both keep content", () => {
  const task = bodyOf(
    fitLine(
      "line",
      {
        ...lineOf("1 +a"),
        details: text(7000, "y".repeat(99)),
        output: text(7000, "z".repeat(99)),
      },
      ROOM,
    ),
  );
  assert.match(
    task.details ?? "",
    /^y{99}\ny{99}\n[\s\S]*\n… \+\d+ lines$/,
    "the first of the two is cut",
  );
  assert.equal(task.output, text(7000, "z".repeat(99)), "the other then fits whole");
  assert.equal(task.preview?.body, "1 +a");
});

test("when no one field is enough the longest is cut to its marker and the next goes on", () => {
  const big = text(7000, "q".repeat(99));
  const json = fitLine("line", { ...lineOf(big), details: big, output: big }, ROOM);
  assert.ok(size(json) <= ROOM);
  const task = bodyOf(json);
  for (const field of [task.preview?.body, task.details])
    assert.match(field ?? "", /\n… \+\d+ lines$/, "a count, never a bare ellipsis");
  assert.equal(task.output, big, "the room that is left holds the last one whole");
});

test("a first line past the room is cut between characters, then says how many lines followed", () => {
  const json = fitLine("line", lineOf(`${"a".repeat(2_000_000)}\nb\nc`), ROOM);
  assert.ok(size(json) <= ROOM && size(json) > ROOM - 20);
  const cut = bodyOf(json).preview?.body ?? "";
  assert.match(cut, /^a+…\n… \+2 lines$/);
});

test("a preview of 9 MB is cut well inside a second", () => {
  const rows = Array.from({ length: 150_000 }, (_, i) => `${i} +${"x".repeat(56)}`).join("\n");
  const started = performance.now();
  const json = fitLine("line", lineOf(rows), ROOM);
  const ms = performance.now() - started;
  console.log(`fitLine on ${(rows.length / 1e6).toFixed(1)} MB: ${ms.toFixed(0)} ms`);
  assert.ok(size(json) <= ROOM && ms < 1000, `took ${ms} ms`);
});

test("a line the three fields cannot save is not written", async () => {
  const { reply, queued } = setup();
  await reply.task(update({ title: "x".repeat(ROOM) }));
  assert.deepEqual(queued, []);
});

test("a call's path is written in its line, kept whole, and dropped when it is longer than a path can be", async () => {
  const { reply, queued, body } = setup();
  await reply.task(
    update({ title: "Read(a.ts)", name: "Read", path: "/work/src/a.ts", startedAt: 48 }),
  );
  assert.equal(body(queued[0]).path, "/work/src/a.ts");
  const long = `/${"d".repeat(5000)}`;
  const kept = JSON.parse(fitLine("line", { ...lineOf("x"), path: long }, ROOM) ?? "null");
  assert.equal(kept.path, undefined, "a cut path names another file: it is dropped");
  assert.equal(kept.title, "t");
  const noisy = JSON.parse(
    fitLine("line", { ...lineOf("y".repeat(2_000_000)), path: "/a/b" }, ROOM) ?? "null",
  );
  assert.equal(noisy.path, "/a/b", "a path stays when the output is cut");
});

test("a line too large with its path goes without it, and a path is measured escaped", () => {
  const path = `/${'"'.repeat(3000)}`; // 3001 bytes raw, 6001 escaped
  const line = { ...lineOf("x"), path };
  const room = writeItem("line", { ...line, path: undefined } as never).length + 100;
  const json = fitLine("line", line, room);
  assert.ok(json !== undefined, "the line is written without the path, not lost");
  assert.equal(JSON.parse(json).path, undefined);
  const wide = `/${'"'.repeat(2500)}`; // 2501 bytes raw, under PATH_ROOM; 5001 escaped, over it
  assert.equal(
    JSON.parse(fitLine("line", { ...lineOf("x"), path: wide }, ROOM) ?? "null").path,
    undefined,
  );
});

test("a step's detail goes out with its line, and an edit follows when the detail alone changes", async () => {
  const { reply, queued, rows, body } = setup();
  await reply.task(update({ detail: { input: "ls" } }));
  await reply.task(update({ detail: { input: "ls" }, details: "more" })); // details alone: nothing
  await reply.task(update({ detail: { input: "ls", output: "a.txt" } }));
  assert.deepEqual(rows(), ["line", "line-change"]);
  assert.deepEqual(body(queued[0]).detail, { input: "ls" });
  assert.deepEqual(body(queued[1]).detail, { input: "ls", output: "a.txt" });
});

test("a step's detail is cut to the room, its input and its output alike", () => {
  const big = text(7000, "q".repeat(99));
  const json = fitLine(
    "line",
    { ...lineOf("1 +a"), detail: { input: big, output: big, prose: true } },
    ROOM,
  );
  assert.ok(size(json) <= ROOM && size(json) > ROOM - 200);
  const { detail, preview: shown } = bodyOf(json);
  assert.match(detail?.output ?? "", /^q{99}\n[\s\S]*\n… \+\d+ lines$/, "of two alike, the output");
  assert.equal(detail?.input, big, "and the input then fits whole");
  assert.equal(detail?.prose, true);
  assert.equal(shown?.body, "1 +a");
});

test("a failed step's output past the room keeps its first line and its last lines", () => {
  const rows = [
    "Exit code 1",
    ...Array.from({ length: 20_000 }, (_, i) => `ok ${i} ${"x".repeat(60)}`),
  ];
  rows.push("error: build failed at step 12");
  const output = rows.join("\n");
  const json = fitLine("line", { ...lineOf("1 +a"), status: "error", detail: { output } }, ROOM);
  assert.ok(size(json) <= ROOM && size(json) > ROOM - 200);
  const cut = bodyOf(json).detail?.output ?? "";
  assert.match(cut, /^Exit code 1\n… \+\d+ lines\nok /);
  assert.ok(cut.endsWith("\nerror: build failed at step 12"));
  const ended = bodyOf(
    fitLine("line", { ...lineOf("1 +a"), status: "complete", detail: { output } }, ROOM),
  ).detail?.output;
  assert.match(
    ended ?? "",
    /^Exit code 1\nok [\s\S]*\n… \+\d+ lines$/,
    "an ended well one keeps its head",
  );
});
