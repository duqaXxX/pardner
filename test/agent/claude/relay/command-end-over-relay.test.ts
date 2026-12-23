/**
 * Two background commands started in two consecutive turns, over the real relay chat (#186, ledger row
 * I1 of the reply-last design). Reply A starts the first command, reply B the second, and each prompt's
 * answer (kind 5) is written when its turn ends. The first report lands in B, which is below A, so it
 * opens with the end step (#608). The second report lands in B, which holds that command's line in
 * sight: no end step. A tracker that counted the bot's own answers as rows (the app draws an answer
 * inside the reply's parts) would make B not last and open a reply of its own for the second report,
 * with a duplicate end step; one that answered `last` true would write the first report into A, with
 * none.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { DARWIN } from "../../../relay/process-support.ts";
import { harnessFor } from "../../../support/sessions.ts";
import { renamedBackground, splitBackground, withResult } from "../sessions/helpers.ts";
import { type Read, relayWorld } from "./relay-session.ts";

const END_TITLE = /^Background command "[^"]*" completed \(exit code 0\)/;
const REPORT = "The background command completed";

/** What alice reads as words of the bot: the parts of replies and the texts of the thread (an answer repeats its parts). */
const words = (read: Read) => [
  ...read.parts.map((part) => String(part.body.markdown)),
  ...read.texts.flatMap((text) => (text.body.say === "say" ? [String(text.body.markdown)] : [])),
];
const count = (read: Read, part: string) =>
  words(read).filter((text) => text.includes(part)).length;
const taskLines = (read: Read) =>
  read.texts.flatMap((text) =>
    text.body.say === "task" ? [text.body.task as { title: string; kind?: string }] : [],
  );
const lines = (read: Read) => taskLines(read).length;
const endSteps = (read: Read) =>
  taskLines(read).filter((line) => line.kind === "shell" && END_TITLE.test(line.title)).length;

test(
  "two commands in consecutive turns: the second report lands in the reply that holds its line, with no end step",
  DARWIN,
  async (t) => {
    const w = await relayWorld(t);
    const [first1, notice1, injected1] = splitBackground();
    const [first2, notice2, injected2] = renamedBackground();
    const h = harnessFor(t, {}, w.setup)({ turns: [first1, first2] });
    await w.attach(h);
    await w.connect();
    await w.begin("start it");
    await w.until((read) => lines(read) === 1);
    await w.prompt("start the other");
    await w.until((read) => lines(read) === 2);
    h.clients[0]?.inject([...notice1, ...withResult(injected1, "REPORT ONE")]);
    await w.until((read) => count(read, REPORT) === 1);
    // A is not the last thing in the thread, so its report went below it, with the words of its line.
    assert.equal(endSteps(await w.read()), 1, "the first report opens with the end step");
    h.clients[0]?.inject([...notice2, ...withResult(injected2, "REPORT TWO")]);
    await w.until((read) => count(read, REPORT) === 2);
    const read = await w.read();
    assert.equal(endSteps(read), 1, JSON.stringify(taskLines(read)));
    assert.equal(count(read, "✓ Background command"), 0, "the end is no words of a reply");
  },
);
