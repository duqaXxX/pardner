/**
 * What a search finds of a message (design 3.3, 4.2): the searchable fields of its row, what is never a row of the screens, and the hit of one
 * that says the words, on messages as the link reads them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { hitOf, searchable } from "../../../app/link/search-hit.ts";
import { highlights } from "../../../app/pages/shared/match.ts";
import { readMessage } from "../../../app/pages/shared/reading/message.ts";
import { head } from "../../../src/protocol/items.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import { hexOf } from "../reading/fixtures.ts";

const BOT = 3;
const ALICE = 2;
const filled = (byte: number, length: number) => new Uint8Array(length).fill(byte);

/** Alice's message `n` of the row `row` with the body `text`, in a thread of the name byte `thread` when there is one. */
const view = (n: number, row: RowName, text: string, thread?: number) => ({
  do: "message",
  position: n,
  channel: filled(1, 32),
  sender: filled(ALICE, 32),
  name: filled(n, 16),
  time: 1_700_000_000_000 + n,
  ...head(row),
  ...(row === "prompt" && { to: filled(BOT, 32) }),
  ...(thread !== undefined && { thread: { device: filled(BOT, 32), name: filled(thread, 16) } }),
  text,
});

const json = (fields: unknown): string => JSON.stringify(fields);
const say = (markdown: string): string => json({ say: "say", markdown });
const line = (fields: object): string =>
  json({ at: 0, title: "needle call", status: "complete", ...fields });
const textOf = (n: number, row: RowName, body: string, thread?: number): string | undefined =>
  searchable(readMessage(view(n, row, body, thread)), body);

test("the text of each row is its searchable fields, and nothing of a call's details, a request's body or a call's output", () => {
  const rows: [RowName, string, string | undefined, string][] = [
    ["text", say("needle in a text"), "needle in a text", "a text's markdown"],
    ["text", json({ markdown: "", title: "needle.txt" }), "needle.txt", "a file's title"],
    ["text", json({ markdown: "with", title: "needle.txt" }), "with\nneedle.txt", "both fields"],
    ["line", line({ details: "x", output: "y" }), "needle call", "a line's title alone"],
    [
      "line",
      line({ step: true, output: "the words" }),
      "needle call\nthe words",
      "a step of the daemon's own, its title and its words",
    ],
    ["line", line({ step: true, output: null }), "needle call", "a step with no words"],
    ["prompt", json({ text: "needle prompt" }), "needle prompt", "a prompt's text"],
    ["closing", json({ texts: ["needle", "answer"] }), "needle\nanswer", "a reply's texts"],
    [
      "request",
      json({ at: 0, title: "needle?", request: { type: "question", text: "other" } }),
      "needle?",
      "a request's title, not its body",
    ],
    ["piece", json({ at: 0, markdown: "needle" }), undefined, "a piece: its closing says it"],
    ["started", json({ markdown: "needle" }), undefined, "a start"],
    ["change", json({ markdown: "needle" }), undefined, "an edit"],
    ["line-change", json({ title: "needle" }), undefined, "a line's change"],
    ["text", "not json", undefined, "a body that does not read"],
    ["closing", json({ no: "texts" }), undefined, "a reply with no text"],
  ];
  for (const [row, body, want, why] of rows) assert.equal(textOf(1, row, body), want, why);
});

test("what is never a row of the screens is skipped: the work's end, a scheduled run, the guess and a control", () => {
  const skipped: [RowName, string, string][] = [
    ["work-done", json({ duration: "needle" }), "the work's end"],
    ["next", json({ next: "needle" }), "the guess at the next prompt"],
    ["line", line({ scheduledAt: 1_700_000_000_000 }), "a scheduled run"],
    ["control", json({ do: "set", model: "needle" }), "a control"],
    ["control-answer", json({ markdown: "needle" }), "a control's answer"],
  ];
  for (const [row, body, why] of skipped) assert.equal(textOf(1, row, body, 9), undefined, why);
});

test("the session's title is searched in its thread; an empty one, or one outside a thread, is not", () => {
  const title = json({ title: "needle title" });
  assert.equal(textOf(1, "title", title, 9), "needle title");
  assert.equal(textOf(2, "title", json({ title: "" }), 9), undefined, "a cleared title");
  assert.equal(textOf(3, "title", title), undefined, "a title with no thread has nothing to open");
});

test("a body the conversation hides because of another message is searched all the same (S9)", () => {
  assert.equal(textOf(1, "text", say("a withdrawn needle")), "a withdrawn needle");
});

test("a hold's request is no hit: its text is the bot's own question, and the thread may draw it no more (#575)", () => {
  const request = (type: string) => json({ at: 0, title: "needle?", request: { type, link: "" } });
  assert.equal(textOf(1, "request", request("hold"), 4), undefined);
  assert.equal(textOf(2, "request", request("permission"), 4), "needle?");
  assert.equal(textOf(3, "request", request("shell"), 4), "needle?");
});

test("a step with no title is searched by its output alone, and a call's image, which no row draws, not at all", () => {
  assert.equal(
    textOf(1, "line", line({ step: true, title: "", output: "the words" })),
    "the words",
  );
  assert.equal(textOf(2, "line", line({ of: hexOf(7, 16) })), undefined);
});

test("a hit has the header of its message and a short line around the match, which ignores case and accents", () => {
  const long = `${"x".repeat(100)} La CITTÀ vecchia ${"y".repeat(200)}`;
  const hit = hitOf(view(7, "text", say(long), 9), "citta");
  assert.ok(hit);
  const { snippet, ...header } = hit;
  assert.deepEqual(header, {
    position: 7,
    key: hexOf(ALICE, 32) + hexOf(7, 16),
    sender: hexOf(ALICE, 32),
    name: hexOf(7, 16),
    channel: hexOf(1, 32),
    thread: hexOf(BOT, 32) + hexOf(9, 16),
    row: "text",
    time: 1_700_000_000_007,
  });
  assert.ok(snippet.length < 170 && snippet.startsWith("…") && snippet.endsWith("…"), snippet);
  assert.deepEqual(
    highlights(snippet, "citta").map(([from, to]) => snippet.slice(from, to)),
    ["CITTÀ"],
  );
  assert.equal("thread" in (hitOf(view(8, "text", say("citta")), "citta") ?? {}), false);
});

test("a message that does not say the words, one with no text and what is no message are no hit, and a query of accents alone finds nothing", () => {
  assert.equal(hitOf(view(1, "text", say("niente")), "needle"), undefined);
  assert.equal(hitOf(view(1, "started", json({})), "needle"), undefined);
  assert.equal(hitOf({ do: "deletion" }, "needle"), undefined);
  assert.equal(hitOf(view(1, "text", say("needle")), "\u0301"), undefined);
});

test("the hit of a session's title says so", () => {
  const title = json({ title: "needle title" });
  const hit = hitOf(view(1, "title", title, 9), "needle");
  assert.deepEqual([hit?.title, hit?.snippet, hit?.row], [true, "needle title", "title"]);
  assert.equal("title" in (hitOf(view(1, "text", say("needle"), 9), "needle") ?? {}), false);
});
