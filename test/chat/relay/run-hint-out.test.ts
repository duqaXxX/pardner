/**
 * A scheduled run's line and the bot's guess at the next prompt as texts of the bot (step E1 design
 * 3.1 and 3.2). The outbox is a record; the content shapes are the shared vector file the app's tests
 * read too.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { referenceOf } from "../../../src/chat/relay/hex.ts";
import type { Inbound } from "../../../src/chat/relay/inbound.ts";
import type { Outbox } from "../../../src/chat/relay/outbox.ts";
import { RelayProvider } from "../../../src/chat/relay/provider.ts";
import { TurnTexts } from "../../../src/chat/relay/turn-texts.ts";
import { setWriter } from "../../../src/log.ts";
import { rowOf } from "../../../src/protocol/items.ts";
import type { Draft } from "../../../src/protocol/outbox.ts";
import { platform } from "../../relay/support.ts";
import { inertOrder } from "./inert-order.ts";
import { looseTurns } from "./loose-turns.ts";

const self = new Uint8Array(32).fill(7);
const prompt = "ab".repeat(32) + "cd".repeat(16);
const ref = { channel: "01".repeat(32), thread: prompt };

const vectors = JSON.parse(
  readFileSync(
    new URL("../../protocol/content-vectors/session-text-content.json", import.meta.url),
    "utf8",
  ),
) as { texts: Array<{ name: string; content: Record<string, unknown> }> };
const vector = (name: string) =>
  (vectors.texts.find((t) => t.name === name) as { content: Record<string, unknown> }).content;

/** A provider over an outbox that records its drafts; `answers` says what each queue gives, in turn. */
function setup(answers: Array<boolean | Error> = []) {
  const queued: Draft[] = [];
  const outbox = {
    queue: async (_: unknown, draft: Draft) => {
      const answer = answers.shift() ?? true;
      queued.push(draft);
      if (answer instanceof Error) throw answer;
      return answer;
    },
    holds: () => true,
  } as unknown as Outbox;
  const inbound = {
    ...looseTurns(self, platform, outbox),
    closed: () => false,
    mine: new Set<string>(),
    turnOf: () => ({ start: { device: self, name: new Uint8Array(16) }, texts: new TurnTexts() }),
  } as unknown as Inbound;
  const provider = new RelayProvider(self, outbox, inbound, platform, inertOrder(self));
  const thread = provider.thread(ref);
  const body = (d: Draft | undefined) => JSON.parse(d?.content ?? "null");
  const rows = () => queued.map((d) => rowOf(d));
  return { provider, thread, queued, rows, body };
}

test("the relay declares the run line and the next prompt hint, and no loop card", () => {
  const { provider, thread } = setup();
  const { capabilities } = provider;
  assert.equal(capabilities.scheduledRunLine, true);
  assert.equal(capabilities.nextPromptHint, true);
  assert.equal(capabilities.loopCard, false);
  assert.equal(typeof thread.scheduledRun, "function");
  assert.equal(typeof thread.suggestNext, "function");
});

test("a run's line is a line of a turn of its own: the time and the words, ended at once", async () => {
  const w = setup();
  const { at, markdown } = vector("scheduled run line") as { at: number; markdown: string };
  await w.thread.scheduledRun?.(at);
  assert.deepEqual(w.rows(), ["started", "line", "line-change"]);
  const [started, line, done] = w.queued;
  assert.equal(started?.re, undefined, "no prompt opened the turn");
  assert.deepEqual(line?.re?.name, started?.name);
  assert.deepEqual(w.body(line), { at: 0, title: markdown, status: "complete", scheduledAt: at });
  assert.deepEqual([done?.re?.name, done?.closes], [line?.name, true]);
  assert.deepEqual(line?.thread, referenceOf(prompt), "the thread is the header's");
});

test("a guess is the thread's next field, no text of the thread", async () => {
  const w = setup();
  await w.thread.suggestNext?.("run the tests");
  assert.deepEqual(w.rows(), ["next"]);
  const [draft] = w.queued;
  assert.equal(draft?.re, undefined);
  assert.deepEqual(w.body(draft), { next: vector("suggested next prompt").next });
  assert.deepEqual(draft?.thread, referenceOf(prompt), "the thread is the header's");
});

test("a guess is cut to 2,000 characters", async () => {
  const w = setup();
  await w.thread.suggestNext?.("x".repeat(5000));
  assert.equal(w.body(w.queued[0]).next.length, 2000);
});

test("the cut never splits a character: a 4-byte one at the boundary stays whole or goes", async () => {
  const w = setup();
  await w.thread.suggestNext?.(`${"x".repeat(1999)}\u{1F600}y`);
  const cut = w.body(w.queued[0]).next as string;
  assert.equal(Array.from(cut).length, 2000);
  assert.equal(cut.endsWith("\u{1F600}"), true);
  assert.equal(/\p{Surrogate}/u.test(cut), false, "no lone surrogate");
});

test("both lands after the text the reply still holds", async () => {
  for (const write of [
    (t: ReturnType<typeof setup>["thread"]) => t.scheduledRun?.(1_763_999_940_000),
    (t: ReturnType<typeof setup>["thread"]) => t.suggestNext?.("run the tests"),
  ]) {
    const w = setup();
    const reply = w.thread.openReply(() => {}, prompt);
    await reply.text("held words");
    await write(w.thread);
    assert.equal(w.rows()[0], "piece");
    assert.equal(w.body(w.queued[0]).markdown, "held words");
  }
});

test("a refused queue never rejects, is logged by name, and the run's reply goes on", async (t) => {
  const lines: string[] = [];
  const writer = setWriter((line) => lines.push(line));
  t.after(() => setWriter(writer));
  for (const answer of [false, new Error("disk")]) {
    // The run's turn starts, and its line is refused.
    const run = setup([true, answer]);
    await assert.doesNotReject(async () => run.thread.scheduledRun?.(1), "run");
    const next = setup([answer]);
    await assert.doesNotReject(async () => next.thread.suggestNext?.("run the tests"), "next");
  }
  assert.equal(lines.length, 4);
  assert.equal(lines.filter((line) => line.endsWith(": relay_not_queued")).length, 1);
  assert.ok(
    lines.some((line) => line.includes("Error")),
    "an error is named",
  );
  assert.equal(lines.filter((line) => line.includes("next field")).length, 2);
  assert.ok(
    lines.every((line) => !line.includes("run the tests")),
    "no words in the log",
  );
});
