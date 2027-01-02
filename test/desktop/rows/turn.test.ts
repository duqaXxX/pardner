/**
 * What the thread's column under the bot's avatar reads off the rows (#608): whether a row stands in the bot's turn, and the kinds of
 * step a fold holds, whose icons its summary line draws.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildRows,
  foldKinds,
  type ThreadRow,
} from "../../../app/pages/shared/rows/thread-rows.ts";
import { ALICE, BOT, RAN, READ, Session } from "./session.ts";

/** Each row as what it is, with `|` before one that stands in the bot's turn. */
const turns = (rows: readonly ThreadRow[]): string[] =>
  rows.map((row) => `${row.turn ? "|" : ""}${row.content.is}`);

const never = () => false;

test("the bot's reply is one turn, from its head to the length of its work", () => {
  const s = new Session();
  s.text("Looking.");
  s.call();
  s.put("request", BOT, { at: 0, title: "Allow?", request: {} }, { re: s.turn, inThread: true });
  s.say("notice", "Stopped.");
  s.text("Done.");
  s.turnEnd("9s");
  const rows = buildRows(
    s.thread,
    (message) => message.body.is === "text" && message.body.say === "notice",
    never,
    true,
  );
  assert.deepEqual(turns(rows), [
    "|message",
    "|fold",
    "|message",
    "|message",
    "|message",
    "|worked",
  ]);
});

test("a person's words end the turn, and the bot's next row stands in one again", () => {
  const s = new Session();
  s.text("Looking.");
  s.put("text", ALICE, { markdown: "and one more thing" }, { inThread: true });
  s.call();
  s.text("Done.");
  assert.deepEqual(turns(s.rows), ["|message", "message", "|fold", "|message"]);
});

test("a row before the bot's first head, and a scheduled run's line, stand in no turn", () => {
  const s = new Session();
  s.text("Done.");
  s.turnEnd("4s");
  s.run();
  s.put("request", BOT, { at: 0, title: "Allow?", request: {} }, { re: s.turn, inThread: true });
  s.call();
  assert.deepEqual(turns(s.rows), ["|message", "message", "message", "|fold"]);
});

test("the steps of an open fold stand in the turn with it", () => {
  const s = new Session();
  s.call();
  const open = new Set([`l${s.firstLine.position}`]);
  assert.deepEqual(turns(buildRows(s.thread, never, never, false, open)), ["|fold", "|line"]);
});

test("a fold's kinds are each once, in order of first appearance, a line with none being a kind of its own", () => {
  const s = new Session();
  s.call("Read: a", { kind: "read" }, READ);
  s.call("Bash: ls", { kind: "shell" }, RAN);
  s.call("Read: b", { kind: "read" }, READ);
  s.call("WebFetch: x", {}, ["Called {n} tool", "Called {n} tools"]);
  s.step("Message from alpha", "message", ["Received {n} message", "Received {n} messages"]);
  s.call("Fetch: y", {}, ["Called {n} tool", "Called {n} tools"]);
  const [row] = s.rows;
  assert.ok(row?.content.is === "fold");
  assert.deepEqual(foldKinds(row.content.fold), ["read", "shell", undefined, "message"]);
});
