/**
 * The sessions as a whole: what a thread's session does from a prompt to its reply, what ends
 * it, and what the manager does across threads.
 *
 * The scripted agent stands at the agent seam (`test/support/sessions.ts`). A test of what the
 * back end does with a start (the SDK's own options, the `--chrome` argument) is the agent
 * module's, and is not here.
 */
import assert from "node:assert/strict";
import fs, {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { agentInfo } from "../../../../src/agent/claude/info.ts";
import { questionResult } from "../../../../src/agent/claude/requests.ts";
import { ResumeRefused, type SessionEvent } from "../../../../src/agent/seam.ts";
import {
  type Activity,
  ChatError,
  type Reply,
  type TaskUpdate,
  type TurnEndFields,
} from "../../../../src/chat/seam.ts";
import { resolvePath } from "../../../../src/core/paths.ts";
import type { TurnRenderer } from "../../../../src/core/reply/renderer.ts";
import { APPROVE, type Outcome } from "../../../../src/core/requests.ts";
import {
  ASKED_LIMIT,
  DRAIN_POLL_SECONDS,
  IDLE_CLOSE_SECONDS,
  INJECTED_TURN_WAIT,
  STOP_TAIL_WAIT,
} from "../../../../src/core/sessions/constants.ts";
import {
  checkDirectory,
  resolveDirectory,
  terminalLine,
} from "../../../../src/core/sessions/directory.ts";
import { DirectoryMissing, SessionClosed } from "../../../../src/core/sessions/errors.ts";
import { SessionManager } from "../../../../src/core/sessions/manager.ts";
import { ThreadSession } from "../../../../src/core/sessions/session.ts";
import { asked, Turn } from "../../../../src/core/sessions/turn.ts";
import { StateStore } from "../../../../src/core/state.ts";
import * as texts from "../../../../src/core/texts.ts";
import { formatTokens } from "../../../../src/core/turn-end.ts";
import { setLevel, setWriter } from "../../../../src/log.ts";
import { shellQuote } from "../../../../src/text.ts";
import { AsyncEvent } from "../../../support/fake-clock.ts";
import { type JsonObject, sdkJson } from "../../../support/fixtures.ts";
import { repoUnder } from "../../../support/git-layouts.ts";
import { CHANNEL, OTHER_THREAD, THREAD } from "../../../support/ids.ts";
import { assertMarked, ticked } from "../../../support/memory-chat/marking.ts";
import { markedChats } from "../../../support/memory-session-chat.ts";
import { MEMORY_NAMES, NAMES } from "../../../support/names.ts";
import {
  canUseToolCall,
  END_OF_STREAM,
  event,
  type FakeAgentSession,
  type Harness,
  harnessFor,
  hookRun,
  type Item,
  isRecord,
  isResult,
  isSystem,
  memoryHarnessFor,
  recordOf,
  sdkMessages,
  splitTurns,
} from "../../../support/sessions.ts";
import { STATE_MODULES } from "../../../support/state-modules.ts";
import {
  activityKinds,
  closedLines,
  eachChat,
  expectedTurns,
  inside,
  isReport,
  isToolResult,
  logged,
  messageTitles,
  nestedBackgroundEndingMidTurn,
  nestedBackgroundRunning,
  pending,
  renamedBackground,
  replyCount,
  splitAtTaskStart,
  splitBackground,
  splitNestedBackground,
  splitNestedCommand,
  splitShell,
  startedOf,
  stoppedEnd,
  systemRecord,
  toolCards,
  toolUseOf,
  turnEnds,
  withResult,
  withTaskStatus,
} from "./helpers.ts";

const POSIX_ONLY = {
  skip:
    process.platform === "win32" &&
    "a mode, a symbolic link and a git layout are read by POSIX rules",
};

function at<T>(list: readonly T[], index: number): T {
  const found = list.at(index);
  if (found === undefined) throw new Error(`nothing at ${index}`);
  return found;
}

/**
 * The statuses the root of `thread` was told to show, in order. A call that repeats the status
 * the root shows is no change of it, and is read once.
 */
function statuses(h: Harness, thread: string = THREAD): string[] {
  return h.room
    .calls("showStatus")
    .filter((call) => call.ref?.thread === thread)
    .map((call) => String(call.args[0]))
    .filter((status, index, all) => index === 0 || status !== all[index - 1]);
}

function thread(h: Harness, threadTs: string = THREAD) {
  const stored = h.state.thread(CHANNEL, threadTs);
  assert.ok(stored !== null);
  return stored;
}

/** An object a record holds under `key`; empty when the item is no record or holds none. */
function part(item: Item | undefined, key: string): JsonObject {
  const value = recordOf(item)?.[key];
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
}

/** Resolve the one request that waits, as the owner's click would. */
function resolve(h: Harness, outcome: Outcome): void {
  const approvalId = at(pending(h.approvals), 0);
  assert.notEqual(h.approvals.resolve(approvalId, CHANNEL, THREAD, outcome), null);
}

/** The recorded question the SDK asked permission for (`ask-can-use-tool.json`). */
function recordedQuestion(): { toolName: string; input: JsonObject; questions: JsonObject[] } {
  const recorded = sdkJson("ask-can-use-tool") as JsonObject;
  const input = recorded.input as JsonObject;
  return {
    toolName: String(recorded.tool_name),
    input,
    questions: input.questions as JsonObject[],
  };
}

/** Each question answered with its first option. */
function firstOptions(questions: readonly JsonObject[]): Record<string, string> {
  return Object.fromEntries(
    questions.map((q) => [String(q.question), String(at(q.options as JsonObject[], 0).label)]),
  );
}

/** What connect raises for a session id Claude Code no longer has. */
function gone(): Error {
  return new ResumeRefused();
}

test("a turn replies in the thread and records the session", async (t) => {
  const turnMessages = sdkMessages("tools");
  const h = memoryHarnessFor(t)({ turns: [turnMessages] });
  const turn = await h.session().submit("list the files");
  await turn.done.wait();
  assert.deepEqual(h.clients[0]?.queries, ["list the files"]);
  const written = h.room.written(h.channel);
  assert.ok(written.length > 0 && written.every((message) => !message.topLevel));
  const result = turnMessages.at(-1);
  assert.ok(isResult(result));
  assert.equal(thread(h).sessionId, recordOf(result)?.session_id);
  // The one reply ended, and its end carries no turn-end message yet.
  assert.equal(replyCount(h), 1);
  assert.ok(written.every((message) => !message.unfinished));
  await h.idle();
  // The session has ended: the turn-end message closes the reply, by an edit.
  assert.deepEqual(turnEnds(h), [true]);
});

test("the client is launched as the design says", async (t) => {
  // What the core asks of the seam. What the back end makes of it for the SDK (partial
  // messages, the extra arguments, the permission callback, the CLI's path) is the agent
  // module's to test.
  const h = memoryHarnessFor(t)({});
  await h.session().ensureConnected();
  assert.deepEqual(h.clients[0]?.options, {
    folder: h.tmpPath,
    resume: null,
    model: null,
    effort: null,
    // The thread's own advisor, none included: no settings file decides it (#420).
    advisor: null,
  });
});

test("clear records the new session id", async (t) => {
  const [first, second] = splitTurns(sdkMessages("clear")) as [Item[], Item[]];
  const h = memoryHarnessFor(t)({ turns: [first, second] });
  const session = h.session();
  await (await session.submit("hi")).done.wait();
  await (await session.submit("/clear")).done.wait();
  assert.ok(isResult(second.at(-1)));
  assert.equal(thread(h).sessionId, recordOf(second.at(-1))?.session_id);
});

test("a thread is live exactly when get would give it a session", async (t) => {
  const h = memoryHarnessFor(t)();
  assert.equal(h.manager.live(CHANNEL, THREAD), false, "no entry in state.json");
  h.session();
  assert.equal(h.manager.live(CHANNEL, THREAD), true);
  assert.notEqual(h.manager.get(CHANNEL, THREAD), null);
  assert.ok(await h.manager.release(CHANNEL, THREAD));
  assert.equal(h.manager.live(CHANNEL, THREAD), false, "a released thread is held");
  h.manager.free(CHANNEL, THREAD);
  assert.equal(h.manager.live(CHANNEL, THREAD), true);
});

test("a gone session keeps its entry and says so", async (t) => {
  // A stored session id that fails to resume no longer falls back to a fresh session, and the
  // thread's entry stays: its messages remain, and the next start tries the resume again (#148).
  const h = memoryHarnessFor(t)({ startError: gone() });
  h.session(); // opens the thread
  h.state.setSession(CHANNEL, THREAD, "gone");
  const session = h.session();
  const turn = await session.submit("hello");
  await turn.done.wait();
  assert.deepEqual(
    h.clients.map((client) => client.options.resume),
    ["gone"],
  );
  assert.deepEqual(h.bodies(), [texts.named(texts.SESSION_GONE, NAMES)]);
  assert.equal(h.state.thread(CHANNEL, THREAD)?.sessionId, "gone");
  const rebuilt = h.manager.get(CHANNEL, THREAD);
  assert.ok(rebuilt !== null && rebuilt !== session, "a new session, built from the kept entry");
  // The one reply says it and ended.
  assert.equal(replyCount(h), 1);
  assert.ok(h.room.written(h.channel).every((message) => !message.unfinished));
});

test("a gone session fails a queued turn and leaks no process", async (t) => {
  // Regression: the worker used to take the next queued turn after SessionGone and start a
  // second, unrecorded Claude Code session for it instead of refusing.
  const h = memoryHarnessFor(t)({ startError: gone() });
  const session = h.session(); // opens the thread
  h.state.setSession(CHANNEL, THREAD, "gone");
  const first = await session.submit("hello");
  const second = await session.submit("again");
  await Promise.all([first.done.wait(), second.done.wait()]);
  // Only the one failed attempt: no second client started for the queued turn.
  assert.deepEqual(
    h.clients.map((client) => client.options.resume),
    ["gone"],
  );
  assert.deepEqual(h.bodies(), [
    texts.named(texts.SESSION_GONE, NAMES),
    texts.named(texts.SESSION_GONE, NAMES),
  ]);
  // The worker must not be left spinning on an empty queue nobody will ever fill again: the
  // task says whether it has ended.
  await h.idle();
  assert.equal(inside(session).worker?.done, true);
  assert.equal(inside(session).idleExpiry, null);
  await h.manager.closeAll();
  assert.ok(h.clients.every((client) => !client.connected));
});

/** Hold each `submit` where its reply is made, one gate per call. */
function gatedSinks(t: TestContext, gates: readonly AsyncEvent[]): { entered: number } {
  const state = { entered: 0 };
  const prototype = ThreadSession.prototype as unknown as { sink(): Reply | Promise<Reply> };
  const real = prototype.sink;
  t.mock.method(prototype, "sink", async function (this: ThreadSession) {
    const reply = await real.call(this);
    const gate = at(gates, state.entered);
    state.entered += 1;
    await gate.wait();
    return reply;
  });
  return state;
}

test("a turn that races a refused resume while its sink is made gets session gone", async (t) => {
  // `ensureConnected` finds the stored session gone, closes the session and drains the queue
  // (empty at that point). The second turn is queued only after that: nothing will ever take
  // it from an ended worker, so it must be resolved right there, as gone too.
  const h = memoryHarnessFor(t)({ startError: gone() });
  const session = h.session();
  h.state.setSession(CHANNEL, THREAD, "gone");
  const gates = [new AsyncEvent(), new AsyncEvent()];
  const sinks = gatedSinks(t, gates);
  const firstTask = session.submit("hello");
  await h.until(() => sinks.entered === 1); // "hello" is paused while its sink is made
  const secondTask = session.submit("again");
  await h.until(() => sinks.entered === 2); // "again" is paused there too
  at(gates, 0).set(); // let "hello" queue itself and start its worker
  const firstTurn = await firstTask;
  await firstTurn.done.wait();
  assert.ok(session.closed); // the SessionGone branch has already closed and drained the queue
  at(gates, 1).set(); // only now does "again" reach the point where it would enqueue itself
  const secondTurn = await secondTask;
  await secondTurn.done.wait();
  assert.deepEqual(h.bodies(), [
    texts.named(texts.SESSION_GONE, NAMES),
    texts.named(texts.SESSION_GONE, NAMES),
  ]);
  await h.idle();
  assert.equal(inside(session).worker?.done, true);
  await h.manager.closeAll();
});

test("a turn that races a plain close while its sink is made gets session closed", async (t) => {
  // Whatever closed the session while the sink was made, it must not always be answered as
  // SessionGone: a refused resume sets the session's `resumeRefused`, a plain close (an idle
  // close, a restart) does not, and that is the only thing telling the two apart once the
  // session is closed either way (the thread's entry stays in both).
  const h = memoryHarnessFor(t)({});
  const session = h.session();
  const gate = new AsyncEvent();
  const sinks = gatedSinks(t, [gate]);
  const submitTask = session.submit("hello");
  await h.until(() => sinks.entered === 1); // paused while its sink is made
  await session.close(); // a plain close: the thread's entry stays in state.json
  assert.notEqual(h.state.thread(CHANNEL, THREAD), null);
  gate.set();
  const turn = await submitTask;
  await turn.done.wait();
  assert.deepEqual(h.bodies(), [texts.SESSION_CLOSED]);
});

test("a direct sessiongone call leaves no idle timer task", async (t) => {
  // `/status` (or `/bypass-permissions`) can hit SessionGone with no worker ever created: the idle-close
  // timer armed when the session was handed out must not be left running past the close.
  const h = memoryHarnessFor(t)({ startError: gone() });
  const session = h.session(); // touched on hand-out: its idle-close timer is armed already
  h.state.setSession(CHANNEL, THREAD, "gone");
  await session.status();
  assert.ok(session.closed);
  await h.idle();
  assert.equal(inside(session).idleExpiry, null);
  assert.equal(inside(session).worker, null);
});

test("a direct gone call rescues the worker s taken turn", async (t) => {
  // A direct call (`/status`) found the session gone while the worker, having taken a turn,
  // waited on the same connect lock: cancelling the worker (to end it) lost that turn:
  // cancelled in its wait, it never reached its own catch, so the taken turn was never failed
  // and the reply stayed "writing" forever.
  const gate = new AsyncEvent();
  const h = memoryHarnessFor(t)({ startError: gone(), startGate: gate });
  const session = h.session();
  h.state.setSession(CHANNEL, THREAD, "gone");
  const statusTask = session.status(); // holds the connect lock, gated
  await h.until(() => h.clients.length === 1);
  const turn = await session.submit("hello");
  await h.until(() => inside(session).taken !== null); // the worker took it, now waits on the lock
  gate.set();
  await statusTask;
  assert.ok(session.closed);
  await turn.done.wait(); // must not hang
  assert.deepEqual(h.bodies(), [texts.named(texts.SESSION_GONE, NAMES)]);
});

test("a restart rebuilds a stored thread with its bypass", async (t) => {
  const h = memoryHarnessFor(t)({}, {});
  const session = h.session();
  await session.setBypass(true);
  assert.deepEqual(h.clients[0]?.modes, ["bypassPermissions"]);
  assert.ok(session.bypass);
  const path = join(h.tmpPath, "state.json");
  const stored = JSON.parse(readFileSync(path, "utf8"));
  assert.ok(stored.channels[CHANNEL].threads[THREAD].bypass);
  // A new daemon: state.json read again, a new manager, a new Claude Code process.
  const reloaded = { ...h.deps, state: new StateStore(path, { modules: STATE_MODULES }) };
  const restarted = new SessionManager(reloaded).get(CHANNEL, THREAD);
  assert.ok(restarted?.bypass);
  await restarted.ensureConnected();
  assert.deepEqual(h.clients[1]?.modes, ["bypassPermissions"]);
  await restarted.setBypass(false);
  assert.equal(h.clients[1]?.modes.at(-1), "default");
  assert.ok(!new StateStore(path, { modules: STATE_MODULES }).thread(CHANNEL, THREAD)?.bypass);
  await restarted.close();
});

test("plan mode is session only: a reconnect does not reapply it, and setting bypass on the session ends it", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")] }, {});
  const session = h.session();
  await (await session.submit("list the files")).done.wait(); // the thread's start is behind it
  assert.equal(await session.switchPlan(true), true);
  assert.deepEqual(h.clients[0]?.modes, ["plan"]);
  assert.ok(session.planning);
  assert.ok((await session.status()).includes("Mode: `plan`"));
  // Nothing is stored about it.
  assert.equal(thread(h).bypass, null);
  // `setBypass` sets a mode of its own, which replaces plan; the owner's `/bypass-permissions` word does not call it while planning.
  await session.setBypass(true);
  assert.ok(!session.planning);
  assert.deepEqual(h.clients[0]?.modes, ["plan", "bypassPermissions"]);
  // Bypass on: leaving plan mode returns to bypass.
  assert.equal(await session.switchPlan(true), true);
  assert.equal(await session.switchPlan(false), true);
  assert.deepEqual(h.clients[0]?.modes.slice(-2), ["plan", "bypassPermissions"]);
  // A new client (a restart, an idle close) starts as the thread would without plan.
  const path = join(h.tmpPath, "state.json");
  const restarted = new SessionManager({
    ...h.deps,
    state: new StateStore(path, { modules: STATE_MODULES }),
  }).get(CHANNEL, THREAD);
  await restarted?.ensureConnected();
  assert.deepEqual(h.clients[1]?.modes, ["bypassPermissions"]);
  assert.ok(!restarted?.planning);
  await restarted?.close();
});

test("a prompt sent while an approval is pending is sent at once", async (t) => {
  const ask = canUseToolCall("Bash", { command: "ls" });
  const h = memoryHarnessFor(t)({ turns: [[ask, ...sdkMessages("tools")], sdkMessages("tools")] });
  const session = h.session();
  const first = await session.submit("first");
  const second = await session.submit("second");
  await h.until(() => h.room.requests().length > 0);
  await h.until(() => h.clients[0]?.queries.length === 2);
  assert.deepEqual(h.clients[0]?.queries, ["first", "second"]);
  assert.ok(session.busy);
  resolve(h, APPROVE);
  await second.done.wait();
  assert.ok(first.done.isSet);
  assert.deepEqual(h.clients[0]?.queries, ["first", "second"]);
  assert.deepEqual(h.clients[0]?.permissionResults[0], { allow: true });
});

test("restart hold says what a stop waits for in the thread", async (t) => {
  const h = memoryHarnessFor(t)({
    turns: [[canUseToolCall("Bash", { command: "rm -rf build" }), ...sdkMessages("interrupt")]],
  });
  const session = h.session();
  assert.equal(session.restartHold, ""); // nothing runs: the thread holds no stop
  const turn = await session.submit("clean");
  await h.until(() => pending(h.approvals).length > 0);
  assert.equal(session.restartHold, texts.RESTART_HOLD_OWNER);
  // Listed with no stop under way too: the question before a restart is asked on it (#632).
  assert.deepEqual(h.manager.restartHolds(), [[session, texts.RESTART_HOLD_OWNER]]);
  await session.stop();
  await turn.done.wait();
  assert.equal(session.restartHold, "");
});

test("stop landed gives up when the stopped turn never ends", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [[canUseToolCall("Bash", { command: "rm -rf build" })]] });
  const session = h.session();
  const turn = await session.submit("clean");
  await h.until(() => pending(h.approvals).length > 0);
  assert.equal(await session.stop(), true);
  // The sessions' clock crosses STOP_TAIL_WAIT.
  let landed = false;
  const waiting = session.stopLanded().then(() => {
    landed = true;
  });
  await h.clock.advance(STOP_TAIL_WAIT - 1);
  assert.equal(landed, false);
  await h.clock.advance(1);
  await waiting;
  assert.ok(!turn.done.isSet); // it did not end: the wait is bounded
});

test("stop denies pending and interrupts", async (t) => {
  const h = memoryHarnessFor(t)({
    turns: [[canUseToolCall("Bash", { command: "rm -rf build" }), ...sdkMessages("interrupt")]],
  });
  const session = h.session();
  const turn = await session.submit("clean");
  await h.until(() => pending(h.approvals).length > 0);
  const [asked] = h.room.requests();
  assert.ok(asked !== undefined, "the approval is on offer");
  assert.equal(await session.stop(), true);
  // The answer to the stop waits for the reply it cut short: it sits under its turn-end message.
  await session.stopLanded();
  assert.ok(turn.done.isSet);
  assert.equal(h.clients[0]?.interrupts, 1);
  const denied = at(h.clients[0]?.permissionResults ?? [], 0);
  assert.ok("allow" in denied && !denied.allow);
  assert.equal(h.room.message(asked.message), null, "the approval message is withdrawn");
  assert.deepEqual(h.room.requests(), []);
  // Crash repair: `deleteRequest` clears the state entry too.
  assert.deepEqual(thread(h).requests, []);
  assert.equal(await session.stop(), false);
});

test("ask user question returns answers", async (t) => {
  const recorded = recordedQuestion();
  const call = canUseToolCall(recorded.toolName, recorded.input);
  const h = memoryHarnessFor(t)({ turns: [[call, ...sdkMessages("tools")]] });
  const turn = await h.session().submit("ask me");
  await h.until(() => pending(h.approvals).length > 0);
  const answers = firstOptions(recorded.questions);
  resolve(h, { kind: "answer", answers, notes: {} });
  await turn.done.wait();
  const result = at(h.clients[0]?.permissionResults ?? [], 0);
  assert.ok("answered" in result && result.answered);
  assert.deepEqual(result.answers, answers);
  // As the back end hands it to the SDK: allowed, with the questions as asked and the answers.
  assert.deepEqual(questionResult(result, recorded.input), {
    behavior: "allow",
    updatedInput: { questions: recorded.questions, answers },
  });
});

/**
 * The recorded turn of an answered question (ask-answered.jsonl, CLI 2.1.286), with the
 * permission request where the CLI makes it: after the call, before its result. With it, the
 * call's id, which the request carries (measured), and the call's input.
 */
function answeredTurn(): [batch: Item[], callId: string, input: JsonObject] {
  const messages = sdkMessages("ask-answered");
  const calling = messages.find((item) => toolUseOf(item) !== null);
  const callId = toolUseOf(calling);
  assert.ok(callId !== null);
  const content = part(calling, "message").content as JsonObject[];
  const call = at(
    content.filter((block) => block.type === "tool_use"),
    0,
  );
  const where = messages.findIndex((item) => isRecord(item, "user"));
  const ask = canUseToolCall(String(call.name), call.input as JsonObject, callId);
  return [
    [...messages.slice(0, where), ask, ...messages.slice(where)],
    callId,
    call.input as JsonObject,
  ];
}

test("an answered question stays in the reply and its request goes", async (t) => {
  // the answers show under the call's line, where the question was asked, so what
  // Claude does next shows below them; the request message has done its job.
  const [batch, , askedInput] = answeredTurn();
  const questions = askedInput.questions as JsonObject[];
  const h = memoryHarnessFor(t)({ turns: [batch] });
  const turn = await h.session().submit("ask me");
  await h.until(() => pending(h.approvals).length > 0);
  const [asked] = h.room.requests();
  assert.ok(asked !== undefined, "the question is on offer");
  const requestTs = asked.message;
  assert.deepEqual(thread(h).requests, [requestTs]);
  resolve(h, { kind: "answer", answers: firstOptions(questions), notes: {} });
  await turn.done.wait();
  assert.equal(h.room.message(requestTs), null, "the request message goes");
  assert.deepEqual(thread(h).requests, []);
  // The record is in the reply, under the call's line, headed by the title.
  const first = at(questions, 0);
  const label = at(first.options as JsonObject[], 0).label;
  const [reply, ...more] = h.room.written(h.channel).filter((message) => message.kind === "reply");
  assert.equal(more.length, 0);
  assert.ok(!reply?.unfinished, "the reply ended");
  assert.ok(reply?.text.includes(`· ${first.question} → ${label}`), String(reply?.text));
  assert.ok(reply?.text.includes(texts.named(texts.ANSWERED, NAMES)), String(reply?.text));
});

test("answers the reply cannot show stay in the request", async (t) => {
  // A question whose call the reply holds no line for (asked inside a subagent, say): the
  // request is rewritten into the record, with no buttons, as the terminal keeps it.
  const recorded = recordedQuestion();
  const call = canUseToolCall(recorded.toolName, recorded.input, "toolu_unseen");
  const h = memoryHarnessFor(t)({ turns: [[call, ...sdkMessages("tools")]] });
  const turn = await h.session().submit("ask me");
  await h.until(() => pending(h.approvals).length > 0);
  const [asked] = h.room.requests();
  assert.ok(asked !== undefined, "the question is on offer");
  resolve(h, { kind: "answer", answers: firstOptions(recorded.questions), notes: {} });
  await turn.done.wait();
  // The request stays, as the record of the answers with nothing left to press.
  const kept = h.room.message(asked.message);
  assert.ok(kept !== null, "the request message stays");
  assert.deepEqual(h.room.requests(), []);
  const answers = firstOptions(recorded.questions);
  assert.equal(
    kept.text,
    recorded.questions.map((q) => `${q.question}: ${answers[String(q.question)]}`).join("\n"),
  );
  assert.deepEqual(thread(h).requests, []);
});

test("a record the chat refuses removes the request", async (t) => {
  const recorded = recordedQuestion();
  const call = canUseToolCall(recorded.toolName, recorded.input, "toolu_unseen");
  const h = memoryHarnessFor(t)({ turns: [[call, ...sdkMessages("tools")]] });
  const turn = await h.session().submit("ask me");
  await h.until(() => pending(h.approvals).length > 0);
  const [asked] = h.room.requests();
  assert.ok(asked !== undefined, "the question is on offer");
  h.room.refuse("rewrite", asked.message);
  resolve(h, { kind: "answer", answers: firstOptions(recorded.questions), notes: {} });
  // Its buttons would no longer work: the request goes.
  await h.until(() => h.room.message(asked.message) === null);
  await turn.done.wait();
  assert.deepEqual(h.room.requests(), []);
});

test("the status field tracks working then clears once done", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")] });
  const session = h.session();
  const turn = await session.submit("list the files");
  assert.equal(thread(h).status, "working");
  await turn.done.wait();
  await h.until(() => thread(h).status === null);
});

test("the ended field keeps the roots final reaction until work starts again", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools"), sdkMessages("tools")] });
  const session = h.session();
  const turn = await session.submit("list the files");
  assert.equal(thread(h).ended, null);
  await turn.done.wait();
  await h.until(() => thread(h).ended === "done");
  await session.submit("and again");
  const stored = thread(h);
  assert.deepEqual([stored.status, stored.ended], ["working", null]);
});

test("a close that cuts a turn short keeps x as the ended reaction", async (t) => {
  const ask = canUseToolCall("Bash", { command: "rm -rf build" });
  const h = memoryHarnessFor(t)({ turns: [[ask, ...sdkMessages("tools")]] });
  const session = h.session();
  await session.submit("clean");
  await h.until(() => pending(h.approvals).length > 0);
  await session.close();
  const stored = thread(h);
  assert.deepEqual([stored.status, stored.ended], [null, "error"]);
});

test("close leaves every repair field cleared", async (t) => {
  const ask = canUseToolCall("Bash", { command: "rm -rf build" });
  const h = memoryHarnessFor(t)({ turns: [[ask, ...sdkMessages("tools")]] });
  const session = h.session();
  await session.submit("clean");
  await h.until(() => pending(h.approvals).length > 0);
  const requestTs = at(h.room.requests(), 0).message;
  assert.equal(h.approvals.get(at(pending(h.approvals), 0))?.messageId, requestTs);
  assert.ok(h.room.message(requestTs) !== null);
  await session.close();
  const stored = thread(h);
  assert.deepEqual(stored.openReplies, []);
  assert.deepEqual(stored.requests, []);
  assert.equal(stored.status, null);
  // The pending approval's own message is actually deleted too.
  assert.equal(h.room.message(requestTs), null);
  assert.deepEqual(h.room.requests(), []);
});

// the agent takes the denial of the request a close settles and can ask again at
// once, while the close still waits on the first handler. Nobody is left to answer that one.
test("a request that comes while the session closes is refused and never shown", async (t) => {
  const first = canUseToolCall("Bash", { command: "rm -rf build" });
  const second = canUseToolCall("Bash", { command: "rm -rf dist" });
  const h = memoryHarnessFor(t)({ turns: [[first, second, ...sdkMessages("tools")]] });
  const offered = t.mock.method(h.room, "addRequest");
  const session = h.session();
  await session.submit("clean");
  await h.until(() => pending(h.approvals).length > 0);
  await session.close();
  // Both requests reached the session and were answered: the second was not simply never sent.
  assert.equal(h.clients[0]?.permissionResults.length, 2);
  assert.deepEqual(pending(h.approvals), []);
  assert.equal(offered.mock.callCount(), 1, "only the first request was ever put to the owner");
  assert.deepEqual(h.room.requests(), [], "and it was withdrawn");
});

test("waiting for owner reflects an open approval", async (t) => {
  const ask = canUseToolCall("Bash", { command: "ls" });
  const h = memoryHarnessFor(t)({ turns: [[ask, ...sdkMessages("tools")]] });
  const session = h.session();
  await session.submit("list the files");
  await h.until(() => pending(h.approvals).length > 0);
  assert.equal(session.waitingForOwner, true);
  resolve(h, APPROVE);
  await h.until(() => session.waitingForOwner === false);
});

test("no reply ever carries a channel mention", async (t) => {
  // `<!channel>` was removed with the thread model: a full turn that ends with a closing
  // message, posts an approval request and a question request must never bring it back.
  const recorded = recordedQuestion();
  const ask = canUseToolCall("Bash", { command: "ls" });
  const question = canUseToolCall(recorded.toolName, recorded.input);
  const h = memoryHarnessFor(t)({ turns: [[ask, question, ...sdkMessages("tools")]] });
  const turn = await h.session().submit("do it");
  await h.until(() => pending(h.approvals).length > 0);
  const approvalId = at(pending(h.approvals), 0);
  resolve(h, APPROVE);
  await h.until(() => pending(h.approvals).some((id) => id !== approvalId));
  resolve(h, { kind: "answer", answers: firstOptions(recorded.questions), notes: {} });
  await turn.done.wait();
  const written = h.room.written(h.channel);
  assert.ok(written.some((message) => message.kind === "reply"));
  for (const message of written) assert.ok(!message.text.includes("<!channel>"));
});

test("a turn with a task an approval and a question is one stream, two requests and the ending", async (t) => {
  // A turn that starts a background task, asks for an approval and a question, then the report
  // turn for that task, writes exactly the approval request, the question request, and one
  // stream for the reply, which stops once, when the turn ends with the task still running, and
  // the report's ending, posted when the task's report is in. Nothing else.
  const [first, notice, injected] = splitBackground();
  const recorded = recordedQuestion();
  const ask = canUseToolCall("Bash", { command: "ls" });
  const question = canUseToolCall(recorded.toolName, recorded.input);
  const h = memoryHarnessFor(t)({ turns: [[ask, question, ...first]] });
  const offered = t.mock.method(h.room, "addRequest");
  const session = h.session();
  const turn = await session.submit("do it and start something");
  await h.until(() => pending(h.approvals).length > 0);
  const approvalId = at(pending(h.approvals), 0);
  resolve(h, APPROVE);
  await h.until(() => pending(h.approvals).some((id) => id !== approvalId));
  resolve(h, { kind: "answer", answers: firstOptions(recorded.questions), notes: {} });
  await turn.done.wait();
  // The turn ended with the task still running: the reply waits, with no ending of its own yet.
  await h.until(() => replyCount(h) === 1);
  h.clients[0]?.inject([...notice, ...injected]);
  await h.until(() => h.bodies().some(isReport));
  await h.sleep(0.05);
  // Exactly these two requests, in this order, and one reply that holds the report, ended.
  assert.deepEqual(
    offered.mock.calls.map((call) => call.arguments[0].title),
    ["Bash: ls", "AskUserQuestion"],
  );
  // The approval stays as asked; the question stays as the record of its answers.
  assert.deepEqual(posted(h), [
    "Bash: ls",
    "Which colour do you prefer?: Red\nDo you also like green?: Yes",
  ]);
  assert.equal(replyCount(h), 1);
  assert.ok(h.room.written(h.channel).every((message) => !message.unfinished));
});

test("asked cuts a long prompt and names an image only prompt", () => {
  const longPrompt = "word ".repeat(30); // more characters than ASKED_LIMIT
  const cut = asked(longPrompt);
  assert.ok(Array.from(cut).length === ASKED_LIMIT && cut.endsWith("…"));
  const image = { type: "image", mediaType: "image/png", data: "x" } as const;
  assert.equal(asked([image]), texts.PROMPT_IMAGE);
  assert.equal(asked([{ type: "text", text: "look at this" }, image]), "look at this");
});

test("rate limit event invalidates usage", async (t) => {
  const events = sdkMessages("tools").filter((item) => isRecord(item, "rate_limit_event"));
  // the spec measured one RateLimitEvent on a client's first turn
  assert.ok(events.length > 0);
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")] });
  h.usageResetsAt = Date.now() + 3_600_000; // no read at the turn's end: the event's alone
  const session = h.session();
  await (await session.submit("a")).done.wait();
  await h.until(() => h.usageFetches === 1);
  await h.usage.refreshIfStale();
  assert.equal(h.usageFetches, 1); // still fresh
  h.clients[0]?.inject([at(events, 0)]);
  await h.sleep(0.05);
  await h.usage.refreshIfStale();
  assert.equal(h.usageFetches, 2);
});

test("logs hold no message content", async (t) => {
  // A turn that asks for an approval, so that the session logs something to read.
  const ask = canUseToolCall("Bash", { command: "SECRET-COMMAND-CONTENT" });
  const h = memoryHarnessFor(t)({ turns: [[ask, ...sdkMessages("tools")]] });
  // Every line the daemon logs, down to DEBUG: every module logs through `src/log.ts`.
  const lines: string[] = [];
  const writer = setWriter((line) => lines.push(line));
  setLevel("DEBUG");
  try {
    const turn = await h.session().submit("SECRET-PROMPT-CONTENT");
    await h.until(() => pending(h.approvals).length > 0);
    resolve(h, APPROVE);
    await turn.done.wait();
    await h.idle();
  } finally {
    setLevel("INFO");
    setWriter(writer);
  }
  assert.ok(lines.length > 0); // the log was read, not silent
  assert.ok(!lines.join("\n").includes("SECRET-PROMPT-CONTENT"));
  assert.ok(!lines.join("\n").includes("SECRET-COMMAND-CONTENT"));
});

test("an api error is logged by category and thread never by its text", async (t) => {
  const messages = sdkMessages("server-error");
  const [words, ...more] = messages.filter(isResult).map((item) => String(recordOf(item)?.result));
  assert.ok(more.length === 0 && words);
  const h = memoryHarnessFor(t)({ turns: [messages] });
  const logs = [...(["info", "warning", "error"] as const)].map((level) => logged(t, level));
  const session = h.session();
  const turn = await session.submit("hello");
  await turn.done.wait();
  const lines = logs.flat();
  const [line, ...others] = lines.filter((m) => m.includes("reported an error"));
  assert.equal(others.length, 0);
  assert.ok(line?.endsWith(`${session.channelId}/${session.threadId}: server_error`));
  assert.ok(!lines.some((m) => m.includes(words)));
});

test("bind is refused while a thread of the channel is busy", async (t) => {
  const ask = canUseToolCall("Bash", { command: "ls" });
  const h = memoryHarnessFor(t)({ turns: [[ask, ...sdkMessages("tools")]] });
  const session = h.session();
  await session.submit("list the files");
  await h.until(() => pending(h.approvals).length > 0);
  const other = join(h.tmpPath, "other");
  mkdirSync(other);
  assert.equal(await h.manager.bind(CHANNEL, other), false);
  assert.equal(h.state.channel(CHANNEL)?.directory, h.tmpPath);
  resolve(h, APPROVE);
  await h.until(() => session.idle);
});

test("bind accepted when every thread is idle keeps the old thread s folder", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  const other = join(h.tmpPath, "other");
  mkdirSync(other);
  assert.equal(await h.manager.bind(CHANNEL, other), true);
  assert.equal(h.state.channel(CHANNEL)?.directory, other);
  // The thread already open is untouched: same folder, same live session, no closing.
  assert.equal(thread(h).directory, h.tmpPath);
  assert.ok(session.directory === h.tmpPath && h.session() === session);
  assert.equal(h.clients[0]?.connected, true);
  // A thread opened after the bind gets the new folder.
  const fresh = h.manager.open(CHANNEL, OTHER_THREAD);
  assert.equal(fresh?.directory, other);
});

test("two threads of one channel are two sessions with separate clients", async (t) => {
  const h = memoryHarnessFor(t)(
    { turns: [sdkMessages("tools")] },
    { turns: [sdkMessages("tools")] },
  );
  const first = h.manager.open(CHANNEL, THREAD);
  const second = h.manager.open(CHANNEL, OTHER_THREAD);
  assert.ok(first !== null && second !== null && first !== second);
  assert.equal(h.manager.get(CHANNEL, THREAD), first); // the same live session, not rebuilt
  await (await first.submit("a")).done.wait();
  await (await second.submit("b")).done.wait();
  assert.equal(h.clients.length, 2);
  assert.deepEqual(h.clients[0]?.queries, ["a"]);
  assert.deepEqual(h.clients[1]?.queries, ["b"]);
  assert.deepEqual(new Set(h.manager.sessionsOf(CHANNEL)), new Set([first, second]));
  for (const thread of [THREAD, OTHER_THREAD]) {
    const replies = h.room
      .messages(h.channel, thread)
      .filter((message) => message.kind === "reply");
    assert.equal(replies.length, 1, `one reply in ${thread}`);
  }
});

test("stop channel stops every busy session of the channel", async (t) => {
  const turn = [canUseToolCall("Bash", { command: "rm -rf build" }), ...sdkMessages("interrupt")];
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [turn] }, { turns: [turn] });
  const first = h.session();
  const second = h.session(OTHER_THREAD);
  const a = await first.submit("a");
  const b = await second.submit("b");
  await h.until(() => pending(h.approvals).length === 2);
  assert.equal(await h.manager.stopChannel(CHANNEL), true);
  await Promise.all([a.done.wait(), b.done.wait()]);
  assert.ok(h.clients[0]?.interrupts === 1 && h.clients[1]?.interrupts === 1);
  assert.equal(statuses(h, THREAD).at(-1), "done"); // a stop is not an error
  assert.equal(statuses(h, OTHER_THREAD).at(-1), "done");
  assert.equal(await h.manager.stopChannel(CHANNEL), false);
});

/** What `resolveDirectory` answers: the folder, or the reason it names none. */
function resolved(raw: string, root: string): string {
  const answer = resolveDirectory(raw, root);
  return "directory" in answer ? answer.directory : answer.refused;
}

test("resolve directory", POSIX_ONLY, (t) => {
  const tmpPath = realpathSync(mkdtempSync(join(tmpdir(), "pardner-test-resolve-")));
  t.after(() => rmSync(tmpPath, { recursive: true, force: true }));
  const root = join(tmpPath, "root");
  mkdirSync(join(root, "app"), { recursive: true });
  writeFileSync(join(root, "file.txt"), "x");
  mkdirSync(join(tmpPath, "outside"));
  symlinkSync(join(tmpPath, "outside"), join(root, "escape"));
  assert.equal(resolved(join(root, "app"), root), join(root, "app"));
  assert.equal(resolved(root, root), root);
  assert.equal(resolved(`${root}/app/../../outside`, root), "outside");
  assert.equal(resolved(join(root, "escape"), root), "outside");
  assert.equal(resolved(join(root, "file.txt"), root), "file");
  assert.equal(resolved(join(root, "missing"), root), "missing");
});

test("resolve directory follows a link before the `..` after it", POSIX_ONLY, (t) => {
  // What Python's `(root / raw).resolve()` gives on this layout (run 2026-10-11): the disk goes
  // up from where a link leads, where `path.resolve` folds `link/..` away as text.
  const tmpPath = realpathSync(mkdtempSync(join(tmpdir(), "pardner-test-resolve-")));
  t.after(() => rmSync(tmpPath, { recursive: true, force: true }));
  const root = join(tmpPath, "root");
  mkdirSync(join(root, "in", "deep"), { recursive: true });
  mkdirSync(join(root, "a"));
  mkdirSync(join(tmpPath, "elsewhere", "deep"), { recursive: true });
  symlinkSync(join("..", "in", "deep"), join(root, "a", "link"));
  symlinkSync(join("..", "elsewhere", "deep"), join(root, "out"));
  symlinkSync(join("a", "link"), join(root, "chain"));
  symlinkSync(join(root, "in"), join(root, "absolute"));
  symlinkSync("loop2", join(root, "loop1"));
  symlinkSync("loop1", join(root, "loop2"));
  assert.equal(resolved("a/link", root), join(root, "in", "deep"));
  assert.equal(resolved("a/link/..", root), join(root, "in"));
  assert.equal(resolved(`${root}/a/link/..`, root), join(root, "in"));
  assert.equal(resolved("chain/..", root), join(root, "in"));
  assert.equal(resolved("absolute/deep/../..", root), root);
  assert.equal(resolved("out/..", root), "outside"); // `elsewhere`, outside the root
  assert.equal(resolved("a/link/../missing", root), "missing");
  // A name that is not there is kept and the walk goes on: the link after it is still followed.
  assert.equal(resolved("missing/../out", root), "outside");
  assert.equal(resolved("in/deep/../../out/..", root), "outside");
  assert.equal(resolved("missing/../a/link/..", root), join(root, "in"));
  assert.equal(resolved("a/missing/../link/..", root), join(root, "in"));
  // A path through a loop of links names nothing, as the kernel answers it. Python's
  // `resolve` kept the rest of such a path as written and unread: `loop1/../out` was the root's
  // `out`, which leads outside (run 2026-10-11).
  assert.equal(resolved("loop1", root), "missing");
  assert.equal(resolved("loop1/..", root), "missing");
  assert.equal(resolved("loop1/../out", root), "missing");
  assert.equal(resolved("loop1/../in", root), "missing");
});

// A report is Claude Code's own turn about a task. An agent's end is its summary line (recorded:
// `Agent "..." finished`) or its card, never a tool line; a command's end is said by its line,
// which closes in place, and the report holds only the agent's words (#166).

test("a command s report has no end text, its line says the end, and takes the turn-end message", async (t) => {
  const [first, notice, injected] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] });
  await (await h.session().submit("start it")).done.wait();
  h.clients[0]?.inject([...notice, ...injected]);
  await h.until(() => isReport(h.bodies()[0] ?? ""));
  await h.sleep(0.05);
  const report = at(h.bodies(), 0); // appended to the one reply there is
  const summary = systemRecord(notice, "task_notification").summary;
  // The command's line closes in place and says how it ended: no end text of the bot (#166).
  assert.ok(typeof summary === "string" && !report.includes(summary), report);
  assert.ok(closedLines(h).length > 0, "the command's line closed");
  // The task has now fully ended (report in, nothing else owed): the reply ends, with its turn-end message.
  assert.ok(noStreamOpen(h));
  assert.deepEqual(turnEnds(h), [true]);
});

test("a report turn s writes debounce like any other reply", async (t) => {
  // The reply it renders into has already finished its body, which used to make every
  // streamed delta flush its own `chat.update` instead of debouncing.
  const [first, notice, injected] = splitBackground();
  const deltas = injected.filter((item) => {
    const event = recordOf(item)?.event as JsonObject | undefined;
    const delta = event?.delta as JsonObject | undefined;
    return (
      isRecord(item, "stream_event") &&
      event?.type === "content_block_delta" &&
      delta?.type === "text_delta"
    );
  }).length;
  assert.ok(deltas > 3); // the recording should have enough deltas to prove debouncing
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  const before = h.room.calls("text").length;
  h.clients[0]?.inject([...notice, ...injected]);
  await h.until(() => isReport(h.bodies()[0] ?? ""));
  await h.sleep(0.2);
  const writes = h.room.calls("text").length - before;
  assert.ok(writes > 0 && writes <= 3, `${writes} text writes for one report turn (no debounce)`);
});

test("an owner answer behind a wrong guess takes the turn-end message once the report wait is over", async (t) => {
  const [first, notice] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  h.clients[0]?.inject(notice); // the session now expects Claude Code's own turn
  await h.sleep(0.05);
  h.clients[0]?.inject(sdkMessages("tools")); // but the result says a person asked for it
  await h.until(() => noStreamOpen(h));
  // the answer joins the reply that waited for the task, which ends
  assert.equal(replyCount(h), 1);
  await h.clock.advance(INJECTED_TURN_WAIT);
  await h.until(() => session.idle);
  await h.sleep(3);
  assert.deepEqual(turnEnds(h), [true], "under the app's last message");
});

// A background agent's end, as the SDK delivered it (recorded 2026-09-24): its summary is the
// agent's result, not a status line.
function agentEnd(taskId: string, toolUseId: string, ended: Record<string, unknown> = {}): Item {
  return {
    record: {
      type: "system",
      subtype: "task_notification",
      task_id: taskId,
      tool_use_id: toolUseId,
      status: "completed",
      output_file: "/home/dev/tasks/out",
      summary: "| File | Lines |\n|---|---|\n| README.md | 3 |",
      usage: { total_tokens: 11181, tool_uses: 0, duration_ms: 10400 },
      ...ended,
      session_id: "00000000-0000-0000-0000-000000000001",
      uuid: "00000000-0000-0000-0000-000000000002",
    },
  };
}

/** The `agentType` each card of an agent's reply carries, in order. */
function cardTypes(h: Harness): (string | undefined)[] {
  return h.room
    .calls("task")
    .map((call) => call.args[0] as TaskUpdate)
    .filter((update) => update.message)
    .map((update) => update.agentType);
}

test("a background agent s end is its end line, with its card under it", async (t) => {
  const first = at(splitTurns(sdkMessages("subagent")), 0);
  const started = systemRecord(first, "task_started");
  const h = memoryHarnessFor(t)({ turns: [first] });
  await (await h.session().submit("start it")).done.wait();
  assert.ok(typeof started.tool_use_id === "string");
  h.clients[0]?.inject([
    agentEnd(String(started.task_id), started.tool_use_id),
    ...sdkMessages("tools"),
  ]);
  await h.until(() => isReport(h.bodies()[0] ?? ""));
  await h.sleep(0.05);
  // In the one reply there is, not a body of its own: the end line, and the card under it.
  assert.equal(h.bodies().length, 1);
  const description = String(started.description);
  assert.ok(
    at(h.bodies(), 0).includes(`✓ Agent "${description}" finished · 10s`),
    at(h.bodies(), 0),
  );
  assert.deepEqual(messageTitles(cardsOf(h)), ["Message from @general-purpose"]);
  // The card names the type too, which is how an app tells it from an older bot's reply line.
  assert.deepEqual(cardTypes(h), ["general-purpose"]);
});

test("an agent's end line says its time and its calls, and a failed one says why", async (t) => {
  const first = at(splitTurns(sdkMessages("subagent")), 0);
  const started = systemRecord(first, "task_started");
  assert.ok(typeof started.tool_use_id === "string");
  const call = started.tool_use_id;
  const name = `Agent "${String(started.description)}"`;
  const failed = { status: "failed", summary: "Request refused" };
  for (const [ended, expected] of [
    [{ usage: { tool_uses: 23, duration_ms: 421000 } }, `✓ ${name} finished · 7m 1s · 23 calls`],
    [{ usage: { tool_uses: 1, duration_ms: 4000 } }, `✓ ${name} finished · 4s · 1 call`],
    [{ usage: { tool_uses: 0, duration_ms: 4000 } }, `✓ ${name} finished · 4s`],
    [{ usage: { duration_ms: 4000 } }, `✓ ${name} finished · 4s`],
    [{ usage: { tool_uses: 5 } }, `✓ ${name} finished · 5 calls`],
    [
      { ...failed, usage: { tool_uses: 3, duration_ms: 64000 } },
      `✗ ${name} failed: Request refused · 1m 4s · 3 calls`,
    ],
  ] as const) {
    const h = memoryHarnessFor(t)({ turns: [first] });
    await (await h.session().submit("start it")).done.wait();
    h.clients[0]?.inject([agentEnd(String(started.task_id), call, ended), ...sdkMessages("tools")]);
    await h.until(() => h.bodies().join("\n").includes(expected));
  }
});

test("an agent the call waits for says its end on a line too, with its time and calls", async (t) => {
  // The head of a newer bot's agent counts no calls, so this line is where the count and the
  // time are said (`subagent-foreground.jsonl`, `is_backgrounded: false`).
  const turn = sdkMessages("subagent-foreground");
  const description = String(systemRecord(turn, "task_started").description);
  const h = memoryHarnessFor(t)({ turns: [turn] });
  const session = h.session();
  await (await session.submit("go")).done.wait();
  await h.until(() => session.idle);
  const body = h.bodies().join("\n");
  assert.ok(body.includes(`✓ Agent "${description}" finished · 3s · 1 call`), body);
  assert.equal(body.split("✓ Agent ").length - 1, 1, body);
});

test("an agent the call waits for, named by a run, leaves the session idle with its turn", async (t) => {
  // A task the call waits for carries a `run_id` from CLI 2.1.300 on (`monitor-ended-in-turn.jsonl`,
  // a waited Bash task): its end is said in the turn and no report turn follows it.
  const turn = sdkMessages("subagent-foreground").map((item) => {
    const record = recordOf(item);
    if (record === null) return item;
    if (!isSystem(item, "task_started") && !isSystem(item, "task_notification")) return item;
    return { record: { ...record, run_id: "run-1" } };
  });
  const h = memoryHarnessFor(t)({ turns: [turn] });
  const session = h.session();
  await (await session.submit("go")).done.wait();
  await h.until(() => session.idle, 2.0);
  assert.ok(h.bodies().join("\n").includes("✓ Agent "), h.bodies().join("\n"));
});

test("a forked skill's agent, which no head names, says no end line", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("skill-fork")] });
  const session = h.session();
  await (await session.submit("go")).done.wait();
  await h.until(() => session.idle);
  assert.ok(!h.bodies().join("\n").includes("✓ Agent "), h.bodies().join("\n"));
});

test("an agent that names no type has an untyped card title, and one that does an @", async (t) => {
  const first = at(splitTurns(sdkMessages("subagent")), 0);
  const untyped = first.map((item) => {
    const record = recordOf(item);
    if (record === null || !isSystem(item, "task_started")) return item;
    const { subagent_type: _gone, ...rest } = record;
    return { record: rest };
  });
  const started = systemRecord(first, "task_started");
  assert.ok(typeof started.tool_use_id === "string");
  const h = memoryHarnessFor(t)({ turns: [untyped] });
  await (await h.session().submit("start it")).done.wait();
  h.clients[0]?.inject([
    agentEnd(String(started.task_id), started.tool_use_id),
    ...sdkMessages("tools"),
  ]);
  await h.until(() => isReport(h.bodies()[0] ?? ""));
  assert.deepEqual(messageTitles(cardsOf(h)), ["Message from Agent"]);
  assert.deepEqual(cardTypes(h), ["Agent"], "the generic word, as on the agent's line");
});

test("an agent Claude stops itself says the same stopped line as one the owner stops", async (t) => {
  // One rule for every stopped end: the check mark `endedLine` has always drawn for a status
  // that is not `failed` (a stopped command's too), never a mark of its own.
  const first = at(splitTurns(sdkMessages("subagent")), 0);
  const started = systemRecord(first, "task_started");
  assert.ok(typeof started.tool_use_id === "string");
  const h = memoryHarnessFor(t)({ turns: [first] });
  await (await h.session().submit("start it")).done.wait();
  h.clients[0]?.inject([
    agentEnd(String(started.task_id), started.tool_use_id, {
      status: "stopped",
      summary: "stopped",
      usage: { tool_uses: 2, duration_ms: 40000 },
    }),
    ...sdkMessages("tools"),
  ]);
  await h.until(() =>
    h
      .bodies()
      .join("\n")
      .includes(`✓ Agent "${String(started.description)}" stopped · 40s · 2 calls`),
  );
});

test("an agent the owner stops says its end on a line too, with its time and calls", async (t) => {
  // `stopTask` ends the agent with a `stopped` notification while the stopped turn still writes
  // (`interrupt.jsonl` for a command; sdk.d.ts 0.3.352 for the status). Decided by the maintainer, 2026-12-19.
  const first = at(splitTurns(sdkMessages("subagent")), 0);
  const started = systemRecord(first, "task_started");
  assert.ok(typeof started.tool_use_id === "string");
  const h = memoryHarnessFor(t)({ turns: [first.slice(0, -1)] });
  const session = h.session();
  await session.submit("start it");
  await h.until(() => inside(session).runningTaskIds().length > 0);
  assert.ok(await session.stop());
  h.clients[0]?.inject([
    // `stop_task`'s own pair: a `killed` update and a `stopped` notification.
    {
      record: {
        type: "system",
        subtype: "task_updated",
        task_id: String(started.task_id),
        patch: { status: "killed" },
        session_id: "00000000-0000-0000-0000-000000000001",
        uuid: "00000000-0000-0000-0000-000000000003",
      },
    },
    agentEnd(String(started.task_id), started.tool_use_id, {
      status: "stopped",
      summary: "stopped",
      usage: { tool_uses: 2, duration_ms: 40000 },
    }),
    at(first, -1),
  ]);
  await h.until(() => session.runningKinds === "");
  await h.until(() =>
    h
      .bodies()
      .join("\n")
      .includes(`✓ Agent "${String(started.description)}" stopped · 40s · 2 calls`),
  );
  assert.equal(replyCount(h), 1);
});

/** `agentEnd` with the note Claude Code writes for a subagent's report (`subagent-handback`). */
function agentNoted(taskId: string, toolUseId: string): Item {
  const ended = agentEnd(taskId, toolUseId);
  const summary =
    'This agent\'s report was delivered to you as a message from "a1" (its SubagentHandback call). Read it there; it is not repeated here.\n';
  // The note always comes with the report apart (recorded in `subagent-handback`, 2.1.296).
  return {
    record: { ...recordOf(ended), summary, handback: "send", handback_report: { text: "done" } },
  };
}

/** A command a subagent started in the background, in the shape recorded on 2026-10-24 (2.1.309). */
function childStarted(taskId: string, parent: string): Item {
  return {
    record: {
      type: "system",
      subtype: "task_started",
      task_id: taskId,
      tool_use_id: "toolu_child",
      description: "Sleep 30 seconds then print date",
      task_type: "local_bash",
      is_backgrounded: true,
      parent_task_id: parent,
      owned_by_subagent: true,
      session_id: "00000000-0000-0000-0000-000000000001",
      uuid: "00000000-0000-0000-0000-000000000003",
    },
  };
}

function childEnded(taskId: string): Item[] {
  const base = {
    session_id: "00000000-0000-0000-0000-000000000001",
    uuid: "00000000-0000-0000-0000-000000000004",
  };
  return [
    {
      record: {
        ...base,
        type: "system",
        subtype: "task_updated",
        task_id: taskId,
        patch: { status: "completed", end_time: 1 },
      },
    },
    {
      record: {
        ...base,
        type: "system",
        subtype: "task_notification",
        task_id: taskId,
        tool_use_id: "toolu_child",
        status: "completed",
        output_file: "/home/dev/tasks/child",
        summary: 'Background command "Sleep 30 seconds then print date" completed (exit code 0)',
      },
    },
  ];
}

// Claude Code 2.1.299 says when "an agent is only waiting on its own background work". The
// notification's summary is a note for Claude either way: the terminal's words come from what
// the agent still runs (measured 2026-10-24, SDK 0.3.309: two sessions, each end set against the
// words the model got for it).
async function agentEnds(
  t: TestContext,
  before: (agent: string) => Item[],
): Promise<[body: string, cards: string[]]> {
  const first = at(splitTurns(sdkMessages("subagent")), 0);
  const started = systemRecord(first, "task_started");
  const h = memoryHarnessFor(t)({ turns: [first] });
  await (await h.session().submit("start it")).done.wait();
  assert.ok(typeof started.tool_use_id === "string");
  const agent = String(started.task_id);
  h.clients[0]?.inject([
    ...before(agent),
    agentNoted(agent, started.tool_use_id),
    ...sdkMessages("tools"),
  ]);
  // The end text, when there is one, is written before the card.
  await h.until(() => messageTitles(cardsOf(h)).length > 0);
  await h.sleep(0.05);
  return [at(h.bodies(), 0), messageTitles(cardsOf(h))];
}

test("a subagent whose own background work still runs is waiting, with no mark", async (t) => {
  const [body, cards] = await agentEnds(t, (agent) => [childStarted("bchild1", agent)]);
  const first = at(splitTurns(sdkMessages("subagent")), 0);
  const description = String(systemRecord(first, "task_started").description);
  assert.ok(
    body.split("\n").includes(`Agent "${description}" is waiting on its own background work · 10s`),
    body,
  );
  assert.ok(!body.includes(`✓ Agent "${description}"`), "no end is claimed");
  assert.ok(!body.includes("delivered to you"));
  // A report it sent stands while it waits, as the terminal shows it (auto mode): its card.
  assert.deepEqual(cards, ["Message from @general-purpose"]);
});

/** The owner's turn of `subagent.jsonl` with `middle` placed before its result, the agent's ends among them. */
function turnWith(middle: (agent: string, call: string) => Item[]): [Item[], string] {
  const first = at(splitTurns(sdkMessages("subagent")), 0);
  const started = systemRecord(first, "task_started");
  assert.ok(typeof started.tool_use_id === "string");
  return [
    [...first.slice(0, -1), ...middle(String(started.task_id), started.tool_use_id), at(first, -1)],
    String(started.description),
  ];
}

test("a background agent that ends inside its turn closes its line and writes its report as a card", async (t) => {
  const [turn, description] = turnWith((agent, call) => [agentNoted(agent, call)]);
  const h = memoryHarnessFor(t)({ turns: [turn] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await h.until(() => session.idle);
  const body = at(h.bodies(), 0);
  assert.ok(body.includes(`✓ Agent "${description}" finished · 10s`), body); // and its card under it
  assert.deepEqual(
    toolCards(cardsOf(h)).map((card) => [card.title, card.status]),
    [["Agent: Run ls and report contents", "complete"]],
  );
  assert.deepEqual(messageTitles(cardsOf(h)), ["Message from @general-purpose"]);
  assert.equal(session.runningKinds, "");
});

test("an agent's card is written where the conversation is when its task ends in a later turn or while a message waits", async (t) => {
  const first = at(splitTurns(sdkMessages("subagent")), 0);
  const started = systemRecord(first, "task_started");
  assert.ok(typeof started.tool_use_id === "string");
  const noted = agentNoted(String(started.task_id), started.tool_use_id);
  // The end falls between the message and the start of its turn.
  const waiting = memoryHarnessFor(t)({ turns: [first, sdkMessages("tools")] });
  const one = waiting.session();
  await (await one.submit("start it")).done.wait();
  const next = one.submit("hello");
  waiting.clients[0]?.inject([noted]);
  await (await next).done.wait();
  await waiting.until(() => one.idle);
  assert.deepEqual(messageTitles(cardsOf(waiting)), ["Message from @general-purpose"]);
  assert.ok(waiting.bodies().join("\n").includes("✓ Agent"));
  // The end comes during a later turn of the thread.
  const later = memoryHarnessFor(t)({ turns: [first, sdkMessages("tools").slice(0, -1)] });
  const two = later.session();
  await (await two.submit("start it")).done.wait();
  await two.submit("second");
  await later.until(() => inside(two).active !== null);
  later.clients[0]?.inject([noted]);
  await later.sleep(0.05);
  later.clients[0]?.inject([at(sdkMessages("tools"), -1)]);
  await later.until(() => two.idle);
  assert.deepEqual(messageTitles(cardsOf(later)), ["Message from @general-purpose"]);
  assert.ok(later.bodies().join("\n").includes("✓ Agent"));
});

test("a background agent that waits on its own work inside its turn keeps its line running", async (t) => {
  const [turn, description] = turnWith((agent, call) => [
    childStarted("bchild1", agent),
    agentNoted(agent, call),
  ]);
  const h = memoryHarnessFor(t)({ turns: [turn] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await h.sleep(0.05);
  const body = at(h.bodies(), 0);
  assert.ok(body.includes(`Agent "${description}" is waiting on its own background work`), body);
  // Neither end event closed the line, and the session still knows the task as an agent.
  assert.deepEqual(
    toolCards(cardsOf(h)).map((card) => card.status),
    ["in_progress"],
  );
  assert.ok(inside(session).runningTaskIds().length > 0);
  assert.ok(session.runningKinds.includes("agent"), session.runningKinds);
  assert.ok([...inside(session).tasks.values()].some(([kind]) => kind === "subagent"));
  // Its final end, once its own work has ended, closes the line.
  const started = systemRecord(at(splitTurns(sdkMessages("subagent")), 0), "task_started");
  assert.ok(typeof started.tool_use_id === "string");
  h.clients[0]?.inject([
    ...childEnded("bchild1"),
    agentEnd(String(started.task_id), started.tool_use_id),
    ...sdkMessages("tools"),
  ]);
  await h.until(() => session.idle);
  assert.deepEqual(
    toolCards(cardsOf(h))
      .filter((card) => card.title === "Agent: Run ls and report contents")
      .map((card) => card.status)
      .at(-1),
    "complete",
  );
});

test("what a waiting subagent said last is no message until it is done", async (t) => {
  // Bypass: no hand-back, the summary is what the agent said as its turn ended.
  const first = at(splitTurns(sdkMessages("subagent")), 0);
  const started = systemRecord(first, "task_started");
  const h = memoryHarnessFor(t)({ turns: [first] });
  await (await h.session().submit("start it")).done.wait();
  assert.ok(typeof started.tool_use_id === "string");
  const agent = String(started.task_id);
  const provisional = agentEnd(agent, started.tool_use_id);
  const said = { record: { ...recordOf(provisional), summary: "No output yet." } };
  h.clients[0]?.inject([childStarted("bchild1", agent), said, ...sdkMessages("tools")]);
  await h.until(() => (h.bodies()[0] ?? "").includes("is waiting on its own background work"));
  await h.sleep(0.05);
  const body = at(h.bodies(), 0);
  assert.deepEqual(messageTitles(cardsOf(h)), [], body);
  assert.ok(!body.includes("No output yet."));
});

test("a subagent whose own work has ended is finished", async (t) => {
  const [body, cards] = await agentEnds(t, (agent) => [
    childStarted("bchild1", agent),
    ...childEnded("bchild1"),
  ]);
  const first = at(splitTurns(sdkMessages("subagent")), 0);
  const description = String(systemRecord(first, "task_started").description);
  assert.ok(body.includes(`✓ Agent "${description}" finished`), body); // its card is under it
  assert.deepEqual(cards, ["Message from @general-purpose"]);
  assert.ok(!body.includes("is waiting on its own background work"));
  assert.ok(!body.includes("delivered to you"));
});

test("the task record is bounded", async (t) => {
  const [first] = splitBackground();
  const renamed = first.map((item) => {
    const record = recordOf(item);
    return record !== null && isSystem(item, "task_started")
      ? { record: { ...record, task_id: "other" } }
      : item;
  });
  // One task is kept (`tasksKept: 1`).
  const h = memoryHarnessFor(t, { tasksKept: 1 })({ turns: [first, renamed] });
  const session = h.session();
  await (await session.submit("one")).done.wait();
  await (await session.submit("two")).done.wait();
  assert.deepEqual([...inside(session).tasks.keys()], ["other"]);
});

test("a report line never outlives its chance", async (t) => {
  const [first, notice] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  h.clients[0]?.inject(notice); // and Claude Code starts no turn of its own
  await h.idle();
  await h.clock.advance(INJECTED_TURN_WAIT);
  await h.idle();
  assert.deepEqual(inside(session).ended, []);
});

test("the task bookkeeping goes with the process", async (t) => {
  const [first] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  assert.ok(inside(session).tasks.size > 0);
  h.clients[0]?.inject([END_OF_STREAM]);
  await h.until(() => inside(session).client === null);
  assert.ok(inside(session).tasks.size === 0 && inside(session).ended.length === 0);
});

function notNotification(item: Item): boolean {
  return !isSystem(item, "task_notification");
}

test("a suppressed notification s closing still posts eventually", async (t) => {
  // The CLI can suppress the notification altogether (SDK TaskUpdatedMessage docstring). Only
  // the terminal task_updated arrives; the closing message must still post once
  // INJECTED_TURN_WAIT passes, not wait on it forever.
  const [first, notice] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  const a = inside(session).taskReplies.get("bny2rux7d");
  assert.ok(a !== undefined);
  h.clients[0]?.inject(notice.filter(notNotification));
  await h.idle();
  await h.clock.advance(INJECTED_TURN_WAIT);
  await h.until(() => a.closedOut, 1.0);
});

test("a report whose target already closed out gets its own reply", async (t) => {
  // A notification arriving later than INJECTED_TURN_WAIT lets `expireUnreported` close the
  // reply out first; the report turn the CLI starts once that late notification finally comes
  // must not render into that already-closed reply (an edit, which never notifies, with any
  // overflow posting below the closing it can no longer touch): it gets a fresh reply.
  const [first, notice, injected] = splitBackground();
  const ended = notice.filter(notNotification);
  const notification = notice.filter((item) => !notNotification(item));
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  const a = inside(session).taskReplies.get("bny2rux7d");
  assert.ok(a !== undefined);
  h.clients[0]?.inject(ended);
  await h.idle();
  await h.clock.advance(INJECTED_TURN_WAIT);
  // closed out already, on the late-notification path
  await h.until(() => a.closedOut, 1.0);
  h.clients[0]?.inject([...notification, ...injected]);
  await h.until(() => h.replies().some(isReport));
  await h.sleep(0.05);
  assert.ok(!isReport(at(h.bodies(), 0))); // a's own body is untouched
  assert.ok(h.bodies().slice(1).some(isReport)); // the report got a reply of its own
});

test("a report in a reply of its own gets the turn-end message of its end and the reply above keeps its own", async (t) => {
  // The reply that started the task ended, with its turn-end message, when the wait for the report ran
  // out: the session had ended. The report starts new work, and its reply ends with a turn-end message too.
  const [first, notice, injected] = splitBackground();
  const ended = notice.filter(notNotification);
  const notification = notice.filter((item) => !notNotification(item));
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  const a = inside(session).taskReplies.get("bny2rux7d");
  assert.ok(a !== undefined);
  h.clients[0]?.inject(ended);
  await h.idle();
  await h.clock.advance(INJECTED_TURN_WAIT);
  await h.until(() => a.closedOut, 1.0);
  await h.idle();
  await h.sleep(3); // the turn-end message is an edit, which waits its debounce
  assert.deepEqual(turnEnds(h), [true]); // the session ended: the first reply has its turn-end message
  h.clients[0]?.inject([...notification, ...injected]);
  await h.until(() => h.replies().some(isReport));
  await h.until(() => !session.busy);
  await h.idle();
  await h.sleep(3); // the edit waits its debounce, as every change to an ended reply does
  assert.deepEqual(turnEnds(h), [true, true]);
  // The turn-end message of the first reply stayed where it was.
  assert.equal(h.room.written(h.channel).filter((message) => message.kind === "reply").length, 2);
});

test("each end of the whole session keeps its turn-end message, whatever sits between the replies", async (t) => {
  // The reply above the report is here an owner's turn that did not start the task; the task's
  // own reply has the owner's prompt below it.
  const [first, notice, injected] = splitBackground();
  const ended = notice.filter(notNotification);
  const notification = notice.filter((item) => !notNotification(item));
  const h = memoryHarnessFor(t)({ turns: [first, sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  const a = inside(session).taskReplies.get("bny2rux7d");
  assert.ok(a !== undefined);
  h.clients[0]?.inject(ended);
  await h.idle();
  await h.clock.advance(INJECTED_TURN_WAIT);
  await h.until(() => a.closedOut, 1.0);
  await (await session.submit("something else")).done.wait();
  await h.idle();
  await h.sleep(3);
  assert.deepEqual(turnEnds(h), [true, true]);
  h.clients[0]?.inject([...notification, ...injected]);
  await h.until(() => h.replies().some(isReport));
  await h.until(() => !session.busy);
  await h.idle();
  await h.sleep(3);
  // Each end of the session drew its turn-end message where the app's last message was then.
  assert.deepEqual(turnEnds(h), [true, true, true]);
});

test("a lost process ends the reply, then draws the turn-end message by an edit written at once", async (t) => {
  // A lost process ends the replies first and draws the turn-end message after, by an edit.
  const [first] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  h.clients[0]?.inject([END_OF_STREAM]);
  await h.until(() => inside(session).client === null);
  await h.until(() => session.idle);
  await h.idle();
  assert.deepEqual(turnEnds(h), [true]); // written at once, no debounce for a close to flush
  await session.close();
  assert.deepEqual(turnEnds(h), [true]);
});

test("an owner's next prompt leaves the turn-end message of the reply above it", async (t) => {
  const tools = sdkMessages("tools");
  const h = memoryHarnessFor(t)({ turns: [tools, tools] });
  const session = h.session();
  await (await session.submit("first")).done.wait();
  await h.idle(); // the session ends: the turn-end message is drawn before the next prompt
  await (await session.submit("second")).done.wait();
  await h.idle();
  assert.deepEqual(turnEnds(h), [true, true]);
});

test("the unreported expiry timer does not outlive close", async (t) => {
  // `expireUnreported`'s own task lives in a set of its own, which `close` must cancel along
  // with everything else, or it would try to post through a session that is already gone once
  // its wait finally elapses.
  const [first, notice] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  h.clients[0]?.inject(notice.filter(notNotification));
  await h.until(() => inside(session).unreported.size > 0);
  const timers = [...inside(session).expiring];
  assert.ok(timers.length > 0);
  await session.close(texts.ENDED_IDLE);
  assert.ok(timers.every((timer) => timer.done));
  assert.ok([...inside(session).expiring].every((timer) => timer.done));
});

test("closing a session does not cancel a pending usage refresh", async (t) => {
  // A usage refresh shares one probe, and its one client, across every session; a refresh cut
  // in the middle would leave that shared client answering the next lookup, of any session,
  // late. `close` cancels its own timers, never a refresh. The refresh is given no signal at
  // all, and the test reads that it is still under way.
  const h = memoryHarnessFor(t)({});
  const session = h.session();
  const started = new AsyncEvent();
  const release = new AsyncEvent();
  let finished = false;
  t.mock.method(h.usage, "refreshIfStale", async () => {
    started.set();
    await release.wait();
    finished = true;
  });
  inside(session).refreshUsage();
  await started.wait();
  await session.close(texts.ENDED_IDLE);
  assert.equal(finished, false);
  release.set(); // nothing else will, once the test is done with it
});

type Gate = ReturnType<Harness["room"]["hold"]>;

/**
 * Hold a call of the chat from now on: the end of a reply, where the expiry's work holds, or a
 * write of text, which is where the expiry holds when it posts the update of a reply it no
 * longer tracks.
 */
function armGate(h: Harness, call: "closeOut" | "text" = "closeOut"): Gate {
  return h.room.hold(call);
}

/**
 * The wait for a report turn runs out: the sessions' clock crosses INJECTED_TURN_WAIT once what
 * was injected has been read.
 */
async function reportTurnNeverCame(h: Harness): Promise<void> {
  await h.idle();
  await h.clock.advance(INJECTED_TURN_WAIT);
}

function taskReply(session: ThreadSession, taskId: string): TurnRenderer {
  const reply = inside(session).taskReplies.get(taskId);
  assert.ok(reply !== undefined);
  return reply;
}

test("a report turn starting over the expiry s write leaves the root on done", async (t) => {
  // The report turn starts after INJECTED_TURN_WAIT, while `expireInjectedTurn` already writes
  // the end of the reply that started the task: `startTurn` cancels that write, which must not
  // leave the reply's end unresolved (and ⏳ on the root for good).
  const [first, notice, injected] = splitBackground();
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  const a = taskReply(session, "bny2rux7d");
  const gate = armGate(h);
  h.clients[0]?.inject(notice);
  await reportTurnNeverCame(h);
  await gate.reached.wait(); // the expiry's end is inside its write
  h.clients[0]?.inject(injected); // the report turn starts over that write
  await h.until(() => inside(session).active !== null, 1.0);
  gate.release();
  await h.until(() => statuses(h).at(-1) === "done" && session.idle, 3.0);
  assert.equal(inside(session).unlanded.size, 0);
  assert.equal(await a.sink.waitLanded(), true);
});

test("two notifications a moment apart end both replies and show done", async (t) => {
  const [first, notice, injected] = splitBackground();
  const [firstB, noticeB] = renamedBackground();
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [first, firstB] });
  const session = h.session();
  await (await session.submit("start A")).done.wait();
  await (await session.submit("start B")).done.wait();
  const a = taskReply(session, "bny2rux7d");
  const b = taskReply(session, "bc41other");
  const gate = armGate(h);
  h.clients[0]?.inject(notice);
  await reportTurnNeverCame(h);
  await gate.reached.wait(); // the expiry's end of A is in its write
  h.clients[0]?.inject([...noticeB, ...injected]); // the report turn starts over it
  await h.until(() => inside(session).active !== null, 1.0);
  gate.release();
  await h.until(() => a.closedOut && b.closedOut, 2.0);
  await h.until(() => statuses(h).at(-1) === "done" && session.idle, 3.0);
  assert.ok(inside(session).unlanded.size === 0 && !inside(session).injectedExpected);
  assert.equal(await a.sink.waitLanded(), true);
  assert.equal(await b.sink.waitLanded(), true);
  assert.equal(replyCount(h), 2);
  assert.ok(noStreamOpen(h));
});

test("a report turn keeps the reply it renders into open while the expiry sweeps", async (t) => {
  // Guard against letting the expiry's work run beside a turn (`startTurn`'s cancel is the
  // exclusion). Replies A and B each hold a task. The first notification's wait passes and the
  // expiry's sweep stops on the end of that reply; the second notification arrives and the
  // report turn starts, rendering into the second reply. A sweep that resumed under the turn
  // would close that reply with its snapshot of the active turn (none). The sweep walks the
  // replies in the order their tasks started, which is the order the test needs (A first).
  const [first, notice, injected] = splitBackground();
  const [firstB, noticeB] = renamedBackground();
  const h = memoryHarnessFor(t)({ turns: [first, firstB] });
  const session = h.session();
  await (await session.submit("start A")).done.wait();
  await (await session.submit("start B")).done.wait();
  const target = taskReply(session, "bc41other"); // the second notified: the turn renders there
  const gate = armGate(h);
  h.clients[0]?.inject(notice);
  await reportTurnNeverCame(h);
  await gate.reached.wait();
  h.clients[0]?.inject([...noticeB, ...injected.slice(0, 3)]); // the turn's first message starts it
  await h.until(() => inside(session).active !== null, 1.0);
  gate.release();
  await h.sleep(0.05); // whatever the sweep still does, it has done by now
  assert.ok(!target.closedOut);
  h.clients[0]?.inject(injected.slice(3));
  await h.until(() => target.closedOut, 3.0);
  await h.until(() => noStreamOpen(h), 2.0);
  // the report turn's turn-end message, not the first's: the last reply is the one it rendered into
  const shown = at(replyTexts(h), -1);
  assert.ok(shown.split("\n").some((line) => line.startsWith("worked ·")));
  assert.equal(formatTokens(lastTurnEnd(h)?.sessionTokens ?? 0), "49.2k");
});

test("an owner prompt sent during the expiry s work runs after it", async (t) => {
  const [first, notice] = splitBackground();
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  const a = taskReply(session, "bny2rux7d");
  const gate = armGate(h);
  h.clients[0]?.inject(notice);
  await reportTurnNeverCame(h);
  await gate.reached.wait(); // the expiry's end is inside its write
  const turn = await session.submit("and now?");
  await h.until(() => h.clients[0]?.queries.at(-1) === "and now?", 1.0);
  h.clients[0]?.answer(sdkMessages("tools")); // its turn starts over that write
  await h.until(() => inside(session).active !== null, 1.0);
  gate.release();
  await turn.done.wait();
  await h.until(() => statuses(h).at(-1) === "done" && session.idle, 2.0);
  assert.equal(inside(session).unlanded.size, 0);
  assert.equal(await a.sink.waitLanded(), true);
});

test("a close during the expiry s work ends promptly and leaks no task", async (t) => {
  const [first, notice] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  const a = taskReply(session, "bny2rux7d");
  // `close` settles every reply, which waits for the write in flight. That write is held at a
  // gate and let go once the close has reached it, and no clock is read.
  const gate = armGate(h);
  h.clients[0]?.inject(notice);
  await reportTurnNeverCame(h);
  await h.until(() => a.closedOut, 1.0); // the expiry is writing
  await gate.reached.wait();
  const working = inside(session).expiry;
  let closed = false;
  const closing = session.close().then(() => {
    closed = true;
  });
  await h.idle();
  assert.equal(closed, false); // the close waits for the write the chat still holds, and no longer
  gate.release();
  await closing;
  await h.sleep(0.2); // the write the chat still held answers, then nothing is left
  // The expiry task has ended and no other was made.
  assert.ok(working?.done && inside(session).expiry === working);
  assert.equal(await a.sink.waitLanded(), true);
});

/**
 * Two replies, each holding a background task, and the chat's gate armed on the first
 * notification's expiry (`call`: where it holds). Returns the records of the first
 * notification, those of the second, the report turn, the second reply and the gate.
 */
async function twoRepliesWithAGate(
  h: Harness,
  session: ThreadSession,
  call: "closeOut" | "text" = "closeOut",
): Promise<[Item[], Item[], Item[], TurnRenderer, Gate]> {
  const [, notice, injected] = splitBackground();
  const [, noticeB] = renamedBackground();
  await (await session.submit("start A")).done.wait();
  await (await session.submit("start B")).done.wait();
  const gate = armGate(h, call);
  return [notice, noticeB, injected, taskReply(session, "bc41other"), gate];
}

function twoBackgrounds(t: TestContext): [Harness, ThreadSession] {
  const [first] = splitBackground();
  const [firstB] = renamedBackground();
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [first, firstB] });
  return [h, h.session()];
}

test("a notification during the expiry s standalone write waits for its own turn, the prompt goes out", async (t) => {
  // The expiry posts a background update (a task of no tracked reply) and a second notification
  // arrives while that write is out. Its wait starts when the write ends, not never: the
  // session keeps reading as waiting for the report turn, and the owner's prompt stays behind
  // it.
  const [h, session] = twoBackgrounds(t);
  const [notice, noticeB, injected, b, gate] = await twoRepliesWithAGate(h, session, "text");
  inside(session).taskReplies.delete("bny2rux7d"); // A's reply is gone: its records are held
  h.clients[0]?.inject(notice);
  await reportTurnNeverCame(h);
  await gate.reached.wait(); // the expiry's standalone is in its write
  // The next wait outlives the test: the sessions' clock is not moved again.
  h.clients[0]?.inject(noticeB);
  await h.until(() => inside(session).injectedExpected);
  const working = inside(session).expiry;
  gate.release();
  await h.until(() => inside(session).expiry !== working); // the wait of the second notification
  assert.equal(replyCount(h), 2); // the expiry wrote the held update into B, the last reply
  assert.equal(inside(session).expiry?.done, false);
  assert.ok(inside(session).injectedExpected && !inside(session).settled.isSet && !session.idle);
  await session.submit("and now?");
  await h.sleep(0.1);
  assert.deepEqual(h.clients[0]?.queries, ["start A", "start B", "and now?"]); // sent at once
  assert.ok(!statuses(h).slice(2).includes("done"));
  h.clients[0]?.inject(injected);
  await h.until(() => b.closedOut && inside(session).settled.isSet, 3.0);
  assert.ok(!inside(session).injectedExpected);
});

test("a notification during the expiry s sweep gets its wait started after it", async (t) => {
  // The sweep ends A's reply while the second notification arrives: with nothing armed for it
  // the session would read as waiting for ever, holding every prompt behind a turn that may
  // never come. Its own wait runs out, and the session reads idle again.
  const [h, session] = twoBackgrounds(t);
  const [notice, noticeB, , b, gate] = await twoRepliesWithAGate(h, session);
  const a = taskReply(session, "bny2rux7d");
  h.clients[0]?.inject(notice);
  await reportTurnNeverCame(h);
  await gate.reached.wait(); // the sweep is in the end of A
  h.clients[0]?.inject(noticeB);
  await h.until(() => inside(session).injectedExpected);
  const working = inside(session).expiry;
  gate.release();
  await h.until(() => inside(session).expiry !== working);
  await reportTurnNeverCame(h); // the second notification's own wait runs out
  await h.until(() => a.closedOut && b.closedOut, 3.0);
  await h.until(() => statuses(h).at(-1) === "done" && session.idle, 3.0);
  assert.ok(!inside(session).injectedExpected && inside(session).settled.isSet);
  assert.equal(inside(session).unlanded.size, 0);
});

test("a close while a notification waits after the expiry s work leaks no task", async (t) => {
  const [h, session] = twoBackgrounds(t);
  const [notice, noticeB, , , gate] = await twoRepliesWithAGate(h, session);
  h.clients[0]?.inject(notice);
  await reportTurnNeverCame(h);
  await gate.reached.wait();
  h.clients[0]?.inject(noticeB);
  await h.until(() => inside(session).injectedExpected);
  const working = inside(session).expiry;
  gate.release();
  await h.until(() => inside(session).expiry !== working);
  const waiting = inside(session).expiry;
  assert.ok(waiting !== null && !waiting.done);
  await session.close();
  assert.ok(waiting.done);
  // No expiry task was made after this one.
  assert.equal(inside(session).expiry, waiting);
});

test("a close during the expiry s write with a notification pending arms no timer", async (t) => {
  // The expiry task `close` is cancelling must not arm the wait of the notification that came
  // during its write: `close` cancels twice, which is all that would catch such a timer.
  // A timer is a task the session keeps, and the one the session holds after the close is still
  // the one that was writing.
  const [h, session] = twoBackgrounds(t);
  const [notice, noticeB, , , gate] = await twoRepliesWithAGate(h, session, "text");
  inside(session).taskReplies.delete("bny2rux7d"); // A's records are held: the expiry posts them
  h.clients[0]?.inject(notice);
  await reportTurnNeverCame(h);
  await gate.reached.wait(); // the standalone is in its write
  h.clients[0]?.inject(noticeB);
  await h.until(() => inside(session).injectedExpected);
  const writing = inside(session).expiry;
  const closing = session.close();
  await h.until(() => session.closed);
  gate.release();
  await closing;
  const written = JSON.stringify([h.room.written(h.channel), h.room.calls()]);
  assert.ok(replyCount(h) > 0);
  await h.sleep(0.2);
  await h.clock.advance(INJECTED_TURN_WAIT);
  assert.ok(writing?.done && inside(session).expiry === writing); // the one that was writing, and no other
  // nothing writes to the chat after the close
  assert.equal(JSON.stringify([h.room.written(h.channel), h.room.calls()]), written);
});

test("a sweep that fails still arms the wait of a notification that came during it", async (t) => {
  const [h, session] = twoBackgrounds(t);
  const [notice, noticeB, , , gate] = await twoRepliesWithAGate(h, session);
  gate.release();
  let sweeps = 0;
  t.mock.method(inside(session), "sweepClosedOut", async (signal?: AbortSignal) => {
    // `expireUnreported` sweeps too: only the expiry's own sweep fails. The sweep is handed the
    // signal of the task that calls it.
    if (signal === undefined || signal !== inside(session).expiry?.signal) return;
    sweeps += 1;
    if (sweeps === 1) {
      h.clients[0]?.inject(noticeB); // a notification arrives during the sweep's writes
      await h.until(() => inside(session).injectedExpected);
      throw new Error("the sweep failed");
    }
  });
  h.clients[0]?.inject(notice);
  await h.idle();
  // The timer of the first notification, which does the sweep: read before its wait runs out,
  // since here the failed sweep is over by the time the clock has been moved.
  const working = inside(session).expiry;
  assert.ok(working !== null);
  await h.clock.advance(INJECTED_TURN_WAIT);
  await h.until(() => sweeps === 1);
  await h.until(() => inside(session).expiry !== working);
  assert.equal(inside(session).expiry?.done, false);
  assert.ok(inside(session).injectedExpected && !inside(session).settled.isSet);
});

test("an owner query is sent at once while a background turn is expected", async (t) => {
  const [first, notice, injected] = splitBackground();
  assert.ok(notice.some((item) => isSystem(item, "task_notification")));
  const h = memoryHarnessFor(t)({ turns: [first, sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  h.clients[0]?.inject(notice);
  await h.sleep(0.05);
  const second = await session.submit("next");
  await h.until(() => h.clients[0]?.queries.length === 2);
  assert.deepEqual(h.clients[0]?.queries, ["start it", "next"]);
  h.clients[0]?.inject(injected);
  await second.done.wait();
  assert.deepEqual(h.clients[0]?.queries, ["start it", "next"]);
  const background = h.bodies().map(isReport);
  // The prompt went out at once, so its turn ran before the report turn: the command's line
  // says its end, so no end text opens the answer (#166), and the thread holds the first reply
  // and that one.
  assert.deepEqual(background, [false, false]);
});

/** The task lines the replies show (`[status] title`), in order: a card each on a chat that draws them. */
function cardsOf(h: Harness): { title: string; status: string }[] {
  return replyTexts(h).flatMap((text) =>
    text.split("\n").flatMap((line) => {
      const card = /^\[([a-z_]+)\] (.+)$/.exec(line);
      return card === null ? [] : [{ status: String(card[1]), title: String(card[2]) }];
    }),
  );
}

/** What the daemon wrote that is no reply: requests, notices, notes. */
function posted(h: Harness): string[] {
  return h.room
    .written(h.channel)
    .filter((message) => message.kind !== "reply")
    .map((message) => message.text);
}

/** The task updates the chat was handed, in order: a card each on a chat that draws them. */
function taskUpdates(h: Harness): TaskUpdate[] {
  return h.room.calls("task").map((call) => call.args[0] as TaskUpdate);
}

/** What the thread's activity line was last told to show; null once it was cleared. */
function lastActivity(h: Harness): Activity | null | undefined {
  return h.room.calls("showActivity").at(-1)?.args[0] as Activity | null | undefined;
}

/** What a restart that waits for one shell says on the activity line. */
const WAITS_ON_ONE_SHELL: Activity = { kind: "restart-wait", counts: "1 shell", single: true };

/** The text of each reply of the thread, oldest first. */
function replyTexts(h: Harness): string[] {
  return h.room
    .written(h.channel)
    .filter((message) => message.kind === "reply")
    .map((message) => message.text);
}

/** The title of the list of what still runs that a reply shows, if any. */
function runningTitle(text: string | undefined): string | null {
  return text?.split("\n").find((line) => / still running$/.test(line)) ?? null;
}

/** Whether every reply of the thread has ended (there is at least one). */
function noStreamOpen(h: Harness): boolean {
  const replies = h.room.written(h.channel).filter((message) => message.kind === "reply");
  return replies.length > 0 && replies.every((message) => !message.unfinished);
}

test("the list follows the thread's last reply at rest", async (t) => {
  const [first, notice, injected] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first, sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  // The first reply waits for the task and rests: it holds the list, above its turn-end message.
  await h.until(() => runningTitle(at(replyTexts(h), 0)) === "1 shell still running");
  await (await session.submit("next")).done.wait();
  // The new, unrelated reply ended below it: the list moved to it, and the first shows none.
  assert.equal(replyCount(h), 2);
  await h.until(() => runningTitle(at(replyTexts(h), -1)) === "1 shell still running");
  await h.until(() => runningTitle(at(replyTexts(h), 0)) === null);
  h.clients[0]?.inject([...notice, ...injected]);
  // The first reply is no longer the last thing in the thread: the report opens a reply of its
  // own at the bottom.
  await h.until(() => h.bodies().some(isReport));
  // the task has ended: no reply shows a list any more. The second reply already stopped, so
  // this update of it debounces like any other change to a finished reply: `until` gives it the
  // room to land.
  await h.until(() => replyTexts(h).every((text) => runningTitle(text) === null));
  assert.ok(replyCount(h) >= 2);
});

test("two prompts in a row: the last reply rests for the first command and takes its report", async (t) => {
  const [first, notice, injected] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first, sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  // The first reply's stream stays open for its background task: nothing has stopped yet.
  assert.equal(replyCount(h), 1);
  assert.ok(!noStreamOpen(h), "the reply is still open");
  await (await session.submit("next")).done.wait();
  // the second reply has nothing of its own pending, but it is the last reply and the first
  // command still runs: it rests, to take that command's report
  assert.equal(replyCount(h), 2);
  assert.deepEqual(turnEnds(h), [false, false]);
  h.clients[0]?.inject([...notice, ...injected]);
  // The first reply is no longer the last thing in the thread: the report renders into the
  // second, which then ends, and the first stops in place with it. One turn-end message, under the last
  // message.
  await h.until(() => session.idle);
  await h.sleep(3);
  assert.equal(replyCount(h), 2);
  assert.ok(h.bodies().some(isReport));
  assert.equal(turnEnds(h).filter(Boolean).length, 1, "the session ended with the report");
  assert.equal(turnEnds(h).at(-1), true);
  assert.ok(noStreamOpen(h), "both replies ended");
});

test("two prompts tasks ending together each reply ends", async (t) => {
  // The CLI's one report turn opens with the end of every task that finished together but
  // renders into only one reply: the first of the tasks' replies that is the last thing in the
  // thread, B's here, since B sits below A. The other must still end, not wait forever for a
  // report turn that was never coming for it specifically.
  const [first, notice, injected] = splitBackground();
  const [firstB, noticeB] = renamedBackground();
  const h = memoryHarnessFor(t)({ turns: [first, firstB] });
  const session = h.session();
  await (await session.submit("start A")).done.wait();
  await (await session.submit("start B")).done.wait();
  const a = taskReply(session, "bny2rux7d");
  const b = taskReply(session, "bc41other");
  assert.notEqual(a, b);
  // Both tasks end while idle, then Claude Code's one report turn, which renders into A's
  // reply (the first of the two ended tasks).
  h.clients[0]?.inject([...notice, ...noticeB, ...injected]);
  await h.until(() => a.closedOut);
  // The sessions' clock crosses the wait.
  await h.clock.advance(INJECTED_TURN_WAIT);
  await h.until(() => b.closedOut);
  await h.until(() => noStreamOpen(h));
  assert.equal(replyCount(h), 2);
});

test("a background task frame stays out of other replies", async (t) => {
  const [first, notice, injected] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] });
  await (await h.session().submit("start it")).done.wait();
  h.clients[0]?.inject([...notice, ...injected]);
  await h.until(() => h.replies().some(isReport));
  await h.sleep(0.05);
  const report = h.replies().find(isReport);
  const taskId = String(systemRecord(notice, "task_notification").task_id);
  assert.ok(report !== undefined && !report.includes(taskId));
});

function hasParent(item: Item): boolean {
  return (recordOf(item)?.parent_tool_use_id ?? null) !== null;
}

test("a background agent keeps its call's line, and its calls write nothing", async (t) => {
  // subagent.jsonl: the agent's own calls arrive after the turn that started it has ended.
  const [first, ...later] = splitTurns(sdkMessages("subagent")) as [Item[], ...Item[][]];
  assert.ok(later.flat().some(hasParent));
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  assert.ok(!at(h.bodies(), 0).includes("Running in background")); // no text for the launch
  assert.deepEqual(
    toolCards(cardsOf(h)).map((card) => [card.title, card.status]),
    [["Agent: Run ls and report contents", "in_progress"]],
  );
  h.clients[0]?.inject(later.flat());
  await h.until(() => statuses(h).at(-1) === "done" && session.idle, 3.0);
  // One line for the agent and none for what it ran, and one reply.
  assert.equal(replyCount(h), 1);
  assert.deepEqual(
    toolCards(cardsOf(h)).map((card) => card.title),
    ["Agent: Run ls and report contents"],
  );
  const body = at(h.bodies(), 0);
  assert.ok(body.includes('✓ Agent "Run ls and report contents" finished'), body);
});
test("a background agent that ends while a turn runs closes its line and says its end", async (t) => {
  // subagent.jsonl with the frames of the agent's end moved before the first turn's result, as
  // for an agent quicker than the turn that started it. Its line is closed in place with its
  // end, the end is written as a line, and the agent's words, when it gave any, are a card under it.
  const [first, ...later] = splitTurns(sdkMessages("subagent")) as [Item[], ...Item[][]];
  const ends = later
    .flat()
    .filter((item) => isSystem(item, "task_updated") || isSystem(item, "task_notification"));
  assert.equal(ends.length, 2);
  const h = memoryHarnessFor(t)({ turns: [[...first.slice(0, -1), ...ends, at(first, -1)]] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await h.until(() => session.idle);
  const body = at(h.bodies(), 0);
  assert.ok(body.includes('✓ Agent "Run ls and report contents" finished'), body);
  assert.deepEqual(
    toolCards(cardsOf(h)).map((card) => [card.title, card.status]),
    [["Agent: Run ls and report contents", "complete"]],
  );
  assert.equal(session.runningKinds, "");
});
test("a background agent that ends while a message waits closes its line in the reply that started it", async (t) => {
  // Seen in a real session (2026-10-13): of two agents ending as the owner wrote, one end fell
  // between the message and the start of its turn. With the agent's line kept, the end closes
  // that line, and the session writes the end text where the conversation is.
  const [first, ...later] = splitTurns(sdkMessages("subagent")) as [Item[], ...Item[][]];
  const ends = later
    .flat()
    .filter((item) => isSystem(item, "task_updated") || isSystem(item, "task_notification"));
  const h = memoryHarnessFor(t)({ turns: [first, sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  const waiting = session.submit("hello");
  h.clients[0]?.inject(ends);
  await (await waiting).done.wait();
  await h.until(() => session.idle);
  assert.ok(h.bodies().join("\n").includes('✓ Agent "Run ls and report contents" finished'));
  assert.deepEqual(
    cardsOf(h)
      .filter((card) => card.title === "Agent: Run ls and report contents")
      .map((card) => card.status)
      .at(-1),
    "complete",
  );
});
test("ended tasks are forgotten past the limit", async (t) => {
  const [first, notice, injected] = splitBackground();
  const renamed = first.map((item) => {
    const record = recordOf(item);
    const task = ["task_started", "task_notification", "task_updated"].some((subtype) =>
      isSystem(item, subtype),
    );
    return record !== null && task ? { record: { ...record, task_id: "other" } } : item;
  });
  // One task reply is kept (`taskRepliesKept: 1`).
  const h = memoryHarnessFor(t, { taskRepliesKept: 1 })({ turns: [first, renamed] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  h.clients[0]?.inject([...notice, ...injected]);
  await h.until(() => isReport(h.bodies()[0] ?? ""));
  await (await session.submit("again")).done.wait();
  assert.deepEqual([...inside(session).taskReplies.keys()], ["other"]);
});

test("a failed background task shows why in the reply that started it", async (t) => {
  const [first, notice, injected] = splitBackground();
  // The recorded order: a terminal task_updated (no summary), then task_notification (summary).
  const failed = notice.map((item) => withTaskStatus(item, "failed"));
  const summary = String(systemRecord(notice, "task_notification").summary);
  const h = memoryHarnessFor(t)({ turns: [first] });
  await (await h.session().submit("start it")).done.wait();
  h.clients[0]?.inject([...failed, ...injected]);
  await h.until(() => h.replies().some(isReport));
  const words = summary.split(/\s+/).filter(Boolean).join(" ").slice(0, 40);
  // The command's line closes in error and says why in its output: no end text of the bot (#166).
  assert.ok(
    taskUpdates(h).some((update) => update.status === "error" && update.output?.includes(words)),
  );
  assert.ok(!at(h.replies(), 0).includes("✗"));
});

test("closing the session leaves no card and no stream for running tasks", async (t) => {
  const [first] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] });
  await (await h.session().submit("start it")).done.wait();
  await h.manager.closeAll();
  assert.equal(runningTitle(at(replyTexts(h), 0)), null);
  // A command left running has no card to stop: the list is all that showed it. The call that
  // started it ended, and its run keeps the card that lists its command (#29).
  assert.deepEqual(
    toolCards(cardsOf(h)).map((card) => [card.title, card.status]),
    [["Sleep for 5 seconds then print done", "complete"]],
  );
  assert.ok(noStreamOpen(h));
});

test("a shutdown during an active turn with a background task ends both replies", async (t) => {
  // A restart or shutdown while a turn is active, with an earlier background task still
  // running: `closeReply` with `force` runs before `stopTaskReplies` has actually stopped the
  // task, and both replies still end with their streams stopped, nothing posted.
  const [first] = splitBackground();
  const partial = sdkMessages("tools")
    .filter((item) => !isResult(item))
    .slice(0, 22);
  const h = memoryHarnessFor(t)({ turns: [first, partial] }); // the second query gets no scripted result
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await session.submit("second");
  await h.until(() => inside(session).active !== null);
  await session.close(); // a restart or a shutdown: ends everything
  assert.deepEqual(posted(h), []);
  assert.ok(noStreamOpen(h));
  assert.equal(replyCount(h), 2);
});

test("an idle close ends a reply that still waited for its task", async (t) => {
  // An idle close (like a restart or SessionGone) stops the still-open stream at once and puts
  // the turn-end message under it, which the close flushes.
  const [first] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  assert.equal(replyCount(h), 1);
  assert.ok(!noStreamOpen(h), "the reply still waits for its task");
  await session.close(texts.ENDED_IDLE);
  assert.ok(noStreamOpen(h));
  assert.deepEqual(turnEnds(h), [true]);
  assert.deepEqual(posted(h), []);
});

eachChat(
  "a notification with no turn writes the end text in the reply to the owner's message and releases the queue",
  async (t, chat) => {
    const [first, notice] = splitBackground();
    const h = memoryHarnessFor(t, {}, chat)({ turns: [first, sdkMessages("tools")] });
    const session = h.session();
    await (await session.submit("start it")).done.wait();
    h.clients[0]?.inject(notice);
    await h.sleep(0.05);
    const second = await session.submit("next");
    await reportTurnNeverCame(h); // the wait for a report turn passes
    await second.done.wait();
    // The owner's message came before any report: the line, closed in the first reply, is out of
    // sight in the reply to that message, which opens with the end text once (#186), and no post
    // of its own.
    const [, answer] = h.replies();
    assert.match(answer ?? "", /^✓ Background command "[^"]*" completed/);
    assert.equal(h.replies().join("\n").split("Background command").length - 1, 1);
    assert.ok(closedLines(h).length > 0, "the command's line closed");
    assert.equal(replyCount(h), 2);
    assert.deepEqual(posted(h), []);
    assert.deepEqual(h.clients[0]?.queries, ["start it", "next"]);
  },
);

/** A recorded background task's records, as another task of the same turn. */
function asSecondTask(item: Item): Item {
  return JSON.parse(
    JSON.stringify(item)
      .replaceAll("bny2rux7d", "bny2other")
      .replaceAll("toolu_01LiZwhcy5g12fYSVLgAq5TS", "toolu_01OTHERxxxxxxxxxxxxxxxxx")
      .replaceAll("Sleep for 5 seconds then print done", "Second sleep"),
  );
}

test("a task that ends after a report turn began waits for the next report turn", async (t) => {
  // Measured 2026-10-14 (Claude Code 2.1.296): of two tasks ending 0.3 s apart, the second was
  // notified after the first report turn began, and that turn knew of the first alone. The
  // records of the second task are the recorded ones under other ids.
  const [first, notice, injected] = splitBackground();
  const started = first.findIndex((item) => isSystem(item, "task_started"));
  const turn = [
    ...first.slice(0, started + 1),
    asSecondTask(at(first, started)),
    ...first.slice(started + 1),
  ];
  const late = notice.filter(
    (item) => isSystem(item, "task_updated") || isSystem(item, "task_notification"),
  );
  const h = memoryHarnessFor(t)({ turns: [turn] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  h.clients[0]?.inject(notice);
  await h.sleep(0.05);
  h.clients[0]?.inject(injected.slice(0, 1)); // the report turn begins with its init record
  await h.sleep(0.05);
  h.clients[0]?.inject(late.map(asSecondTask)); // the second task ends before the turn's first message
  await h.sleep(0.05);
  h.clients[0]?.inject(injected.slice(1));
  await h.until(() => inside(session).active === null && h.replies().some(isReport), 3.0);
  // The command's line says its end: no end text in the report (#166).
  assert.ok(!h.replies().join("\n").includes("Background command"));
  assert.ok(closedLines(h).length > 0, "the first command's line closed");
  // The second task's end waits for the next report turn.
  assert.equal(inside(session).ended.length, 1);
  // No turn comes to report the second: once the wait for one has passed, its end waits no more
  // (its line says it, so no text is written). The first report's start had cancelled the wait.
  await reportTurnNeverCame(h);
  await h.until(() => inside(session).ended.length === 0, 3.0);
});

test("a query crossing a notification never hangs", async (t) => {
  const [first, notice, injected] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first, sdkMessages("tools"), sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  h.clients[0]?.inject(notice);
  const second = await session.submit("next");
  await second.done.wait();
  h.clients[0]?.inject(injected);
  const third = await session.submit("after");
  await third.done.wait();
  assert.deepEqual(h.clients[0]?.queries, ["start it", "next", "after"]);
});

test("a notification after the owner query was sent leaves the turn to the owner", async (t) => {
  // Measured 2026-09-24: the owner's prompt reached the CLI queue first, then the task ended;
  // the CLI reported the task inside the owner's turn and started no turn of its own.
  const [first, notice] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  const second = await session.submit("next");
  await h.until(() => h.clients[0]?.queries.join() === "start it,next");
  h.clients[0]?.inject(notice);
  await h.sleep(0.05);
  h.clients[0]?.answer(sdkMessages("tools"));
  await second.done.wait();
  // The command's end closes its line in the reply that started it; no report reply of its own
  // follows. No row says where it ended: that is written for a task that ends after its turn.
  const replies = h.replies();
  assert.equal(replies.length, 2);
  assert.ok(!isReport(at(replies, 0)) && !isReport(at(replies, 1)));
  assert.equal(replyCount(h), 2);
});

/** Every write of the daemon is refused: the chat no longer holds the channel. */
function loseEveryWrite(h: Harness): void {
  h.room.removeChannel(h.channel);
}

test("a chat network error does not stop the session", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools"), sdkMessages("tools")] });
  loseEveryWrite(h);
  const session = h.session();
  await (await session.submit("while offline")).done.wait();
  assert.ok(h.clients[0]?.connected);
  h.room.openChannel("1");
  await (await session.submit("back online")).done.wait();
  assert.deepEqual(h.clients[0]?.queries, ["while offline", "back online"]);
  assert.equal(h.clients.length, 1);
});

test("a cli that exits ends the turn and the next message reconnects", async (t) => {
  const h = memoryHarnessFor(t)(
    { turns: [[...sdkMessages("tools").slice(0, 3), END_OF_STREAM]] },
    { turns: [sdkMessages("tools")] },
  );
  const session = h.session();
  await (await session.submit("first")).done.wait();
  await (await session.submit("second")).done.wait();
  assert.deepEqual(
    h.clients.map((client) => client.queries),
    [["first"], ["second"]],
  );
});

test("a cli that exits mid turn ends its reply once", async (t) => {
  // Cut right after the reply's first message_start: where that falls among the init, status
  // and rate-limit messages changes between CLI releases.
  const tools = sdkMessages("tools");
  const started = tools.findIndex(
    (item) => isRecord(item, "stream_event") && part(item, "event").type === "message_start",
  );
  assert.notEqual(started, -1);
  const h = memoryHarnessFor(t)({ turns: [[...tools.slice(0, started + 1), END_OF_STREAM]] });
  const session = h.session();
  await (await session.submit("first")).done.wait();
  assert.equal(replyCount(h), 1);
  assert.ok(noStreamOpen(h));
});

test("a failed background post still releases the queue", async (t) => {
  const [first, notice] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first, sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  loseEveryWrite(h);
  h.clients[0]?.inject(notice);
  await h.sleep(0.02);
  const second = await session.submit("next");
  await reportTurnNeverCame(h); // the wait for a report turn passes
  await second.done.wait();
  assert.deepEqual(h.clients[0]?.queries, ["start it", "next"]);
});

test("a missing directory starts nothing and says so", async (t) => {
  const h = memoryHarnessFor(t)({});
  const missing = join(h.tmpPath, "gone");
  mkdirSync(missing);
  h.state.bind(CHANNEL, missing);
  rmdirSync(missing);
  const turn = await h.session().submit("hello");
  await turn.done.wait();
  assert.deepEqual(h.clients, []);
  assert.deepEqual(h.bodies(), [
    texts.fill(texts.DIRECTORY_MISSING, { directory: `\`${missing}\`` }),
  ]);
  // The reply's one end: an error the owner has to act on.
  assert.ok(h.room.written(h.channel).every((message) => !message.unfinished));
});

test("an unreadable directory says how to grant access", POSIX_ONLY, async (t) => {
  const h = memoryHarnessFor(t)({});
  const locked = join(h.tmpPath, "locked");
  mkdirSync(locked);
  h.state.bind(CHANNEL, locked);
  chmodSync(locked, 0);
  try {
    const turn = await h.session().submit("hello");
    await turn.done.wait();
  } finally {
    chmodSync(locked, 0o755);
  }
  assert.deepEqual(h.clients, []);
  assert.deepEqual(h.bodies(), [
    texts.fill(texts.DIRECTORY_UNREADABLE, { directory: `\`${locked}\`` }),
  ]);
  assert.ok(h.room.written(h.channel).every((message) => !message.unfinished));
});

test(
  "a directory under a folder the daemon cannot enter says how to grant access",
  POSIX_ONLY,
  async (t) => {
    // The stat itself is refused there. It read as a folder that no longer exists.
    const h = memoryHarnessFor(t)({});
    const locked = join(h.tmpPath, "locked");
    const inside = join(locked, "inside");
    mkdirSync(inside, { recursive: true });
    h.state.bind(CHANNEL, inside);
    chmodSync(locked, 0);
    try {
      const turn = await h.session().submit("hello");
      await turn.done.wait();
    } finally {
      chmodSync(locked, 0o755);
    }
    assert.deepEqual(h.clients, []);
    assert.deepEqual(h.bodies(), [
      texts.fill(texts.DIRECTORY_UNREADABLE, { directory: `\`${inside}\`` }),
    ]);
  },
);

test("a path the system refuses to look at names no folder", async () => {
  // A null in a path: Node throws before any call to the system, and the folder is missing.
  await assert.rejects(
    checkDirectory(
      "/home/dev/pro\0ject",
      async () => true,
      NAMES,
      (text) => `\`${text}\``,
    ),
    (error: unknown) => error instanceof DirectoryMissing,
  );
});

/** The fields of the turn-end message the last `showTurnEnd` carried: what the core decided it says. */
function lastTurnEnd(h: Harness): TurnEndFields | undefined {
  return h.room.calls("showTurnEnd").at(-1)?.args[0] as TurnEndFields | undefined;
}

/** The parts of the turn-end message line the last reply ends with, which the chat draws from the fields. */
function turnEndParts(h: Harness): string[] {
  const line = replyTexts(h)
    .at(-1)
    ?.split("\n")
    .findLast((candidate) => candidate.includes(h.tmpPath));
  return line?.split(" · ") ?? [];
}

/** The effort the last turn-end message shows, with the level the last turn ran at beside the agent's word. */
function effortShown(h: Harness): string | null | undefined {
  const turnEnd = lastTurnEnd(h);
  if (turnEnd === undefined) return undefined;
  return turnEnd.effortObserved === null
    ? turnEnd.effort
    : `${turnEnd.effort} (${turnEnd.effortObserved})`;
}

test("the turn-end message carries the session's latest estimated cost, and a result with none keeps it", async (t) => {
  const tools = sdkMessages("tools");
  const last = recordOf(tools.at(-1));
  assert.ok(last !== null);
  // The same turn ending in an error with a zeroed total, as a crashed turn may.
  const zeroed = [
    ...tools.slice(0, -1),
    { record: { ...last, is_error: true, total_cost_usd: 0 } },
  ];
  const h = memoryHarnessFor(t)({ turns: [tools, zeroed] });
  const session = h.session();
  await (await session.submit("one")).done.wait();
  await h.idle();
  const cost = lastTurnEnd(h)?.sessionCost;
  assert.equal(typeof cost, "number");
  assert.ok((cost as number) > 0);
  await (await session.submit("two")).done.wait();
  await h.idle();
  assert.equal(
    lastTurnEnd(h)?.sessionCost,
    cost,
    "a zeroed error result does not replace the total",
  );
});

// The plan the agent reported at connect decides, as the bot's profile does: a limits reading kept
// from before a login switch never hides the cost of an account with no plan (D3-B1).
test("the turn-end message carries a cost only for an account the agent reported with no plan", async (t) => {
  const run = async (plan: string | undefined, usagePlan: string | null) => {
    const account: Record<string, string> = { email: "alice@example.com" };
    if (plan !== undefined) account.subscriptionType = plan;
    const h = memoryHarnessFor(t)({
      turns: [sdkMessages("tools")],
      info: infoOf({ commands: [], current_permission_mode: "default", account }),
    });
    h.usageAccount = { name: "alice@example.com", plan: usagePlan };
    await (await h.session().submit("one")).done.wait();
    await h.idle();
    return lastTurnEnd(h)?.sessionCost;
  };
  assert.equal(typeof (await run(undefined, "Claude Max")), "number", "a stale plan in the limits");
  assert.equal(await run("Claude Max", null), null, "a plan at connect");
});

test("the turn-end message follows an effort set from the chat", async (t) => {
  const effortTurn = withResult(
    sdkMessages("usage"),
    "Set effort level to high (this session only): Comprehensive",
    "effort",
  );
  const h = memoryHarnessFor(t)({ turns: [effortTurn, sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("/effort high")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  await (await session.submit("next")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.equal(effortShown(h), "high");
});

/** A recorded turn with the CLI's Stop hook call where the CLI makes it: before the result. */
function withStopHook(turn: readonly Item[], hookInput: JsonObject): Item[] {
  return [...turn.slice(0, -1), hookRun(hookInput), at(turn, -1)];
}

test("the turn-end message shows the effort claude code reports", async (t) => {
  // A top-level effortLevel in the settings does not decide the level (Opus 5.5 ignores the
  // user's): the level Claude Code runs at is the one its Stop hook reports.
  const hookInput = sdkJson("stop-hook") as JsonObject;
  const h = memoryHarnessFor(t)({ turns: [withStopHook(sdkMessages("tools"), hookInput)] });
  mkdirSync(join(h.tmpPath, ".claude"));
  writeFileSync(join(h.tmpPath, ".claude", "settings.json"), '{"effortLevel": "high"}');
  await (await h.session().submit("list the files")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.equal(effortShown(h), "auto (medium)");
});

test("the turn-end message says auto, with no level, until claude code reports one", async (t) => {
  // A local command's turn (`/usage`) runs no Stop hook: the level is not known yet. A session
  // that never fixed a level is at the terminal's `auto`.
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("usage")] });
  await (await h.session().submit("/usage")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.equal(effortShown(h), "auto");
});

test("the turn-end message says not supported when claude code reports no effort", async (t) => {
  // Claude Code leaves the field out when the model takes no effort parameter.
  const { effort: _effort, ...hookInput } = sdkJson("stop-hook") as JsonObject;
  const h = memoryHarnessFor(t)({ turns: [withStopHook(sdkMessages("tools"), hookInput)] });
  await (await h.session().submit("list the files")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.equal(effortShown(h), "not supported");
  assert.ok((await h.session().status()).includes("Effort: `not supported`"));
});

test("a fixed level on a model a turn reports no effort for shows not supported, until a level comes", async (t) => {
  const { effort: _effort, ...none } = sdkJson("stop-hook") as JsonObject;
  const modelCommand = withResult(sdkMessages("usage"), "Set model to Opus 5.5", "model");
  const h = memoryHarnessFor(t)({
    turns: [
      withStopHook(sdkMessages("tools"), none),
      modelCommand,
      withStopHook(sdkMessages("tools"), sdkJson("stop-hook") as JsonObject),
    ],
  });
  const session = h.session();
  h.state.setEffort(CHANNEL, THREAD, "high");
  await session.ensureConnected();
  assert.ok(
    (await session.status()).includes("Effort: `high`"),
    "before any turn: the fixed level",
  );
  await (await session.submit("list the files")).done.wait();
  await h.idle();
  assert.equal(effortShown(h), "not supported");
  assert.ok((await session.status()).includes("Effort: `not supported`"));
  await (await session.submit("/model opus")).done.wait();
  await h.idle();
  await (await session.submit("next")).done.wait();
  await h.idle();
  // The turn reports medium, but the fixed level ran differently: what ran is shown.
  assert.equal(effortShown(h), "medium");
});

test("a session on the default shows auto again once a model with effort reports a level", async (t) => {
  const { effort: _effort, ...none } = sdkJson("stop-hook") as JsonObject;
  const h = memoryHarnessFor(t)({
    turns: [
      withStopHook(sdkMessages("tools"), none),
      withStopHook(sdkMessages("tools"), sdkJson("stop-hook") as JsonObject),
    ],
  });
  const session = h.session();
  assert.ok((await session.status()).includes("Effort: `auto`"));
  await (await session.submit("one")).done.wait();
  await h.idle();
  assert.equal(effortShown(h), "not supported");
  await (await session.submit("two")).done.wait();
  await h.idle();
  assert.equal(effortShown(h), "auto (medium)");
});

test("a session that never fixed a level shows the level of each turn after auto", async (t) => {
  const hookInput = sdkJson("stop-hook") as JsonObject; // reports medium
  const h = memoryHarnessFor(t)({ turns: [withStopHook(sdkMessages("tools"), hookInput)] });
  await (await h.session().submit("list the files")).done.wait();
  await h.idle();
  assert.equal(effortShown(h), "auto (medium)");
});

test("the turn-end message follows the effort commands and the level a turn ran at", async (t) => {
  // The sequence seen in the chat on 2026-10-16: setup low, /effort medium, /effort auto, then a prompt whose
  // Stop hook reports medium. The terminal reads `auto (currently medium)` for the last.
  const command = (output: string) => withResult(sdkMessages("usage"), output, "effort");
  const h = memoryHarnessFor(t)({
    turns: [
      command("Set effort level to low (this session only): Quick"),
      command("Set effort level to medium (this session only): Balanced"),
      command("Effort level set to auto (this session only)"),
      withStopHook(sdkMessages("tools"), sdkJson("stop-hook") as JsonObject),
    ],
  });
  const session = h.session();
  h.state.setEffort(CHANNEL, THREAD, "low");
  await session.ensureConnected();
  assert.ok((await session.status()).includes("Effort: `low`"));
  await (await session.submit("/effort low")).done.wait();
  await h.idle();
  assert.equal(effortShown(h), "low");
  await (await session.submit("/effort medium")).done.wait();
  await h.idle();
  assert.equal(effortShown(h), "medium");
  await (await session.submit("/effort auto")).done.wait();
  await h.idle();
  assert.equal(effortShown(h), "auto");
  assert.equal(thread(h).effort, null, "the stored effort is back to none");
  await (await session.submit("next")).done.wait();
  await h.idle();
  assert.equal(effortShown(h), "auto (medium)");
  assert.ok((await session.status()).includes("Effort: `auto (medium)`"));
});

test("a fixed level that a turn reports differently shows the reported one", async (t) => {
  const h = memoryHarnessFor(t)({
    turns: [withStopHook(sdkMessages("tools"), sdkJson("stop-hook") as JsonObject)], // medium
  });
  const session = h.session();
  h.state.setEffort(CHANNEL, THREAD, "low");
  await (await session.submit("list the files")).done.wait();
  await h.idle();
  assert.equal(effortShown(h), "medium");
});

test("a fixed level survives a turn that reports it", async (t) => {
  const hookInput = { ...(sdkJson("stop-hook") as JsonObject), effort: { level: "high" } };
  const h = memoryHarnessFor(t)({ turns: [withStopHook(sdkMessages("tools"), hookInput)] });
  const session = h.session();
  h.state.setEffort(CHANNEL, THREAD, "high");
  await (await session.submit("list the files")).done.wait();
  await h.idle();
  assert.equal(effortShown(h), "high");
});

test("a resumed session with no stored level shows auto, then auto with the level", async (t) => {
  const h = memoryHarnessFor(t)({
    turns: [withStopHook(sdkMessages("tools"), sdkJson("stop-hook") as JsonObject)],
  });
  const session = h.session();
  assert.ok((await session.status()).includes("Effort: `auto`"));
  await (await session.submit("list the files")).done.wait();
  await h.idle();
  assert.ok((await session.status()).includes("Effort: `auto (medium)`"));
});

test("an effort set before a restart is not carried over", async (t) => {
  // Measured 2026-09-25: a resumed session runs at the settings' level, not the `/effort` one.
  const effortTurn = withResult(
    sdkMessages("usage"),
    "Set effort level to low (this session only): Quick",
    "effort",
  );
  const h = memoryHarnessFor(t)(
    { turns: [effortTurn] },
    { turns: [withStopHook(sdkMessages("tools"), sdkJson("stop-hook") as JsonObject)] },
  );
  await (await h.session().submit("/effort low")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.equal(effortShown(h), "low");
  await h.restart();
  await (await h.session().submit("next")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.equal(effortShown(h), "medium");
});

test("an approval the chat refuses to show is denied and logged", async (t) => {
  // The approval request is the only post: the chat refuses it; the reply's stream is unaffected.
  const h = memoryHarnessFor(t)({
    turns: [[canUseToolCall("Bash", { command: "ls" }), ...sdkMessages("tools")]],
  });
  const errors = logged(t, "error");
  t.mock.method(h.room, "addRequest", () => {
    throw new ChatError("ratelimited");
  });
  const turn = await h.session().submit("list the files");
  await turn.done.wait();
  assert.deepEqual(at(h.clients[0]?.permissionResults ?? [], 0), {
    allow: false,
    message: texts.named(texts.APPROVAL_UNPOSTED, MEMORY_NAMES),
  });
  const line = errors.find((said) => said.includes("could not post an approval request"));
  assert.ok(line?.includes("ratelimited"));
});

test("a turn-end message that fails to build still ends the reply", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")] });
  // The lookup `gitState` makes of the back end fails, which is the one part of it the session
  // supplies, and `gitState` lets any failure but its own timeout through.
  h.backend.repository = async () => {
    throw new TypeError("invalid start byte");
  };
  const turn = await h.session().submit("list the files");
  await turn.done.wait();
  assert.equal(replyCount(h), 1);
  assert.ok(noStreamOpen(h), "the reply ended");
  // Only the git part of the turn-end message is missing: the turn-end message itself still follows the end.
  await h.idle();
  assert.deepEqual(turnEnds(h), [true]);
  assert.equal(lastTurnEnd(h)?.branch, null);
});

test("a usage entry without a token count still gets a turn-end message", async (t) => {
  const messages = sdkMessages("tools");
  const result = recordOf(messages.at(-1));
  assert.ok(result !== null && isResult(messages.at(-1)));
  const usage = result.modelUsage as JsonObject;
  const model = at(Object.keys(usage), 0);
  const trimmed = {
    record: { ...result, modelUsage: { [model]: { inputTokens: 1000, outputTokens: 500 } } },
  };
  const h = memoryHarnessFor(t)({ turns: [[...messages.slice(0, -1), trimmed]] });
  const turn = await h.session().submit("list the files");
  await turn.done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.equal(lastTurnEnd(h)?.sessionTokens, 1500);
});

test("a context usage failure is logged", async (t) => {
  const h = memoryHarnessFor(t)({
    turns: [sdkMessages("tools")],
    contextUsageError: new Error("x"),
  });
  const warnings = logged(t, "warning");
  const turn = await h.session().submit("list the files");
  await turn.done.wait();
  assert.ok(warnings.some((line) => line.includes("could not read the context usage")));
});

/** An error as a library would raise it: what a log line says of it is its name. */
function named(name: string): Error {
  return Object.assign(new Error("x"), { name });
}

test("a failed disconnect is logged", async (t) => {
  const h = memoryHarnessFor(t)({ closeError: named("BrokenPipeError") });
  const warnings = logged(t, "warning");
  await h.session().ensureConnected();
  await h.session().close();
  const line = warnings.find((said) => said.includes("could not close Claude Code"));
  assert.ok(line?.includes("BrokenPipeError"));
});

test("a turn taken while claude code starts is ended on close", async (t) => {
  const gate = new AsyncEvent();
  const h = memoryHarnessFor(t)({ startGate: gate });
  const session = h.session();
  const turn = await session.submit("hello");
  await h.sleep(0.05); // the worker has taken the turn and waits for the CLI
  const closing = session.close();
  const closed = finishing(closing);
  await h.sleep(0.05);
  // the turn is ended, yet the close waits for the CLI to finish starting
  assert.ok(turn.done.isSet);
  assert.ok(!closed.done());
  gate.set();
  await closing;
  // no reply had started: the taken message is named in one message of its own
  const [note, ...more] = posted(h);
  assert.equal(more.length, 0);
  assert.equal(replyCount(h), 0);
  const said = texts.fill(texts.NOT_SENT_ONE, { count: 1, because: texts.BECAUSE_SHUTDOWN });
  assert.ok(String(note).includes(said));
});

test("a setup failure after connect closes the client", async (t) => {
  const h = memoryHarnessFor(t)({ infoError: named("RuntimeError") }, {});
  await assert.rejects(h.session().ensureConnected(), { name: "RuntimeError" });
  assert.equal(h.clients[0]?.connected, false);
  await h.session().ensureConnected(); // the next attempt starts one process, not two
  assert.ok(h.clients.length === 2 && h.clients[1]?.connected);
});

test("a bind after a turn never touches that thread s own record", async (t) => {
  const messages = sdkMessages("tools");
  const h = memoryHarnessFor(t)({ turns: [messages] });
  const result = recordOf(messages.at(-1));
  assert.ok(result !== null && isResult(messages.at(-1)));
  await (await h.session().submit("list the files")).done.wait();
  assert.equal(thread(h).sessionId, result.session_id);
  const other = join(h.tmpPath, "other");
  mkdirSync(other);
  assert.equal(await h.manager.bind(CHANNEL, other), true); // affects only the channel's next thread
  assert.equal(h.state.channel(CHANNEL)?.directory, other);
  assert.equal(thread(h).directory, h.tmpPath);
  assert.equal(thread(h).sessionId, result.session_id);
});

test("a folder claude code does not trust is not started", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")] });
  h.backend.trusted = async () => false;
  const turn = await h.session().submit("list the files");
  await turn.done.wait();
  assert.deepEqual(h.clients, []); // no Claude Code process, so no hook of the folder's ran
  assert.ok(h.replies().join("\n").includes("trust"));
});

/** What a session answers `info()` with, from the keys the CLI's answer holds. */
function infoOf(raw: JsonObject) {
  return agentInfo(raw);
}

test("bypass from the folder s own settings shows and turns off", async (t) => {
  const info = infoOf({ commands: [], current_permission_mode: "bypassPermissions" });
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools"), sdkMessages("tools")], info });
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.equal(lastTurnEnd(h)?.bypass, true);
  await session.setBypass(false);
  assert.equal(h.clients[0]?.modes.at(-1), "default");
  assert.ok((await session.status()).includes("Mode: `default`"));
  await (await session.submit("again")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.equal(lastTurnEnd(h)?.bypass, false);
});

test("/plan off in a folder whose settings start in plan returns to the default mode", async (t) => {
  const info = infoOf({ commands: [], current_permission_mode: "plan" });
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")], info });
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  assert.ok(session.planning);
  assert.equal(await session.switchPlan(false), true);
  assert.deepEqual(h.clients[0]?.modes, ["default"]);
  assert.ok(!session.planning);
  assert.ok((await session.status()).includes("Mode: `default`"));
});

test("the turn-end message shows plan in place of bypass while planning, and bypass again after", async (t) => {
  const h = memoryHarnessFor(t)({
    turns: [sdkMessages("tools"), sdkMessages("tools"), sdkMessages("tools")],
  });
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  await session.setBypass(true);
  await session.switchPlan(true);
  await (await session.submit("again")).done.wait();
  await h.idle();
  assert.equal(lastTurnEnd(h)?.planning, true);
  // Plan is shown in place of bypass.
  assert.ok(turnEndParts(h).includes("plan") && !turnEndParts(h).includes("bypass"));
  await session.switchPlan(false);
  await (await session.submit("third")).done.wait();
  await h.idle();
  assert.equal(lastTurnEnd(h)?.bypass, true);
  assert.ok(turnEndParts(h).includes("bypass") && !turnEndParts(h).includes("plan"));
});

test("a stored bypass off is sent when the agent reports no mode, with one line in the log", async (t) => {
  // The initialize answer without `current_permission_mode`, which no SDK type declares: what a
  // release that drops the field gives. The process may have started in bypass.
  const info = infoOf({ commands: [] });
  assert.equal(info.permissionMode, null);
  const warnings = logged(t, "warning");
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")], info });
  const session = h.session();
  h.state.setBypass(CHANNEL, THREAD, false);
  await (await session.submit("list the files")).done.wait();
  assert.deepEqual(h.clients[0]?.modes, ["default"]);
  assert.equal(session.mode, "default");
  const unreported = warnings.filter((line) => line.includes("reported no permission mode"));
  assert.equal(unreported.length, 1, warnings.join("\n"));
  assert.ok(unreported[0]?.includes(`${CHANNEL}/${THREAD}`));
});

test("a stored bypass off sends nothing when the agent reports the default mode", async (t) => {
  const info = infoOf({ commands: [], current_permission_mode: "default" });
  const warnings = logged(t, "warning");
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")], info });
  const session = h.session();
  h.state.setBypass(CHANNEL, THREAD, false);
  await (await session.submit("list the files")).done.wait();
  assert.deepEqual(h.clients[0]?.modes, []);
  assert.ok(!warnings.some((line) => line.includes("reported no permission mode")));
});

const AUTO_INFO = infoOf({ commands: [], current_permission_mode: "auto" });

test("a thread claude code started in auto mode says so in status only", async (t) => {
  // Bypass never chosen: the mode is the one the owner's own settings start Claude Code in.
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")], info: AUTO_INFO });
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  assert.deepEqual(h.clients[0]?.modes, []); // the daemon set no mode of its own
  // The turn-end message marks bypass alone: with it off, the mode is on `/status`.
  await h.idle(); // the turn-end message is drawn once the session has ended
  const turnEnd = lastTurnEnd(h);
  assert.ok(turnEnd !== undefined && !turnEnd.bypass && !turnEnd.planning);
  assert.ok((await session.status()).includes("Mode: `auto`"));
});

test("bypass off returns an auto thread to auto", async (t) => {
  const h = memoryHarnessFor(t)({
    turns: [sdkMessages("tools"), sdkMessages("tools")],
    info: AUTO_INFO,
  });
  const session = h.session();
  await session.setBypass(true);
  await (await session.submit("list the files")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.equal(lastTurnEnd(h)?.bypass, true);
  await session.setBypass(false);
  assert.deepEqual(h.clients[0]?.modes, ["bypassPermissions", "auto"]);
  assert.ok((await session.status()).includes("Mode: `auto`"));
  await (await session.submit("again")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.equal(lastTurnEnd(h)?.bypass, false);
});

test("bypass off lands on default when claude code refuses auto", async (t) => {
  // The refusal as the CLI words it for a model with no auto mode (measured 2026-10-08, SDK
  // 0.2.164): it left the session in bypass, so off has to land somewhere that is not bypass.
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")], info: AUTO_INFO });
  const session = h.session();
  await session.ensureConnected();
  const client = at(h.clients, 0);
  await session.setBypass(true);
  const accepted = client.setPermissionMode.bind(client);
  client.setPermissionMode = async (mode) => {
    if (mode === "auto") {
      throw new Error("Cannot set permission mode to auto: auto mode unavailable");
    }
    await accepted(mode);
  };
  await session.setBypass(false);
  assert.deepEqual(client.modes, ["bypassPermissions", "default"]);
  assert.equal(thread(h).bypass, false);
  assert.ok((await session.status()).includes("Mode: `default`"));
  await (await session.submit("list the files")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.equal(lastTurnEnd(h)?.bypass, false);
});

test("bypass off that no mode accepts is not recorded", async (t) => {
  const h = memoryHarnessFor(t)({ info: AUTO_INFO });
  const session = h.session();
  await session.ensureConnected();
  const client = at(h.clients, 0);
  await session.setBypass(true);
  client.setPermissionMode = async () => {
    throw named("ConnectionError");
  };
  await assert.rejects(session.setBypass(false), { name: "ConnectionError" });
  assert.equal(thread(h).bypass, true);
  assert.ok(session.bypass);
});

test("the mode claude code reports is the one shown", async (t) => {
  // Both reports as recorded after `set_permission_mode` (2026-10-08, SDK 0.2.164): the mode
  // shown follows them, whatever the session started in.
  const [bypassReported, autoReported] = sdkMessages("permission-mode-status") as [Item, Item];
  const turns = [
    [autoReported, ...sdkMessages("tools")],
    [bypassReported, ...sdkMessages("tools")],
  ];
  const h = memoryHarnessFor(t)({ turns });
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  assert.ok((await session.status()).includes("Mode: `auto`"));
  await (await session.submit("again")).done.wait();
  assert.ok((await session.status()).includes("Mode: `bypassPermissions`"));
});

test("bypass off does not trade another refused mode for default", async (t) => {
  // Only auto mode's refusal was measured: any other mode that fails stays an error.
  const info = infoOf({ commands: [], current_permission_mode: "acceptEdits" });
  const h = memoryHarnessFor(t)({ info });
  const session = h.session();
  await session.ensureConnected();
  const client = at(h.clients, 0);
  await session.setBypass(true);
  const accepted = client.setPermissionMode.bind(client);
  client.setPermissionMode = async (mode) => {
    if (mode === "acceptEdits") throw new Error("Cannot set permission mode to acceptEdits");
    await accepted(mode);
  };
  await assert.rejects(session.setBypass(false), /acceptEdits/);
  assert.deepEqual(client.modes, ["bypassPermissions"]);
  assert.ok(session.bypass);
});

test("resume creates a new thread already on the given session", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")] }, {});
  await (await h.session().submit("list the files")).done.wait();
  const other = "68da9311-0000-4000-8000-00000000abcd";
  const resumed = await h.manager.resume(CHANNEL, OTHER_THREAD, other);
  assert.ok(resumed !== null);
  assert.equal(thread(h, OTHER_THREAD).sessionId, other);
  assert.notEqual(thread(h).sessionId, other); // the original thread is untouched
  await resumed.ensureConnected(); // the next message on the new thread starts on that session
  assert.equal(h.clients.at(-1)?.options.resume, other);
});

test("resume creates a thread with bypass off regardless of others", async (t) => {
  const h = memoryHarnessFor(t)({}, {});
  await h.session().setBypass(true); // bypass is per thread: only the original thread's
  const resumed = await h.manager.resume(
    CHANNEL,
    OTHER_THREAD,
    "68da9311-0000-4000-8000-00000000abcd",
  );
  assert.ok(resumed !== null && !resumed.bypass);
  await resumed.ensureConnected();
  assert.deepEqual(h.clients.at(-1)?.modes, []);
});

test("resume creates an independent thread even while another is busy", async (t) => {
  const ask = canUseToolCall("Bash", { command: "ls" });
  const h = memoryHarnessFor(t)({ turns: [[ask, ...sdkMessages("tools")]] });
  await h.session().submit("list the files");
  await h.until(() => pending(h.approvals).length === 1);
  const resumed = await h.manager.resume(
    CHANNEL,
    OTHER_THREAD,
    "68da9311-0000-4000-8000-00000000abcd",
  );
  assert.ok(resumed !== null);
  assert.notEqual(h.state.thread(CHANNEL, OTHER_THREAD), null);
  assert.ok(h.session().busy); // the original thread's turn is unaffected
});

test("resume returns none when the channel is unbound", async (t) => {
  const h = memoryHarnessFor(t)();
  assert.equal(await h.manager.resume("C000OTHER", THREAD, "some-session"), null);
});

test("open returns none when the channel is unbound", (t) => {
  const h = memoryHarnessFor(t)();
  assert.equal(h.manager.open("C000OTHER", THREAD), null);
});

test("the turn-end message names the bound folder", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")] });
  await (await h.session().submit("list the files")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.equal(lastTurnEnd(h)?.model, "Haiku 4.5");
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.equal(lastTurnEnd(h)?.folder, h.tmpPath);
});

test("the turn-end message follows the folder the session works in", async (t) => {
  // The layout where the bound folder's branch was always missing. The folder shown
  // stays the channel's, where the owner bound it; the branch is the session's.
  const make = memoryHarnessFor(t);
  const repo = repoUnder(make.tmpPath);
  const moved = { ...(sdkJson("stop-hook") as JsonObject), cwd: repo };
  const h = make({ turns: [withStopHook(sdkMessages("tools"), moved)] });
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  const turnEnd = lastTurnEnd(h);
  assert.equal(turnEnd?.folder, h.tmpPath);
  assert.equal(turnEnd?.branch, "feature-x");
  assert.deepEqual(turnEnd?.changes, [0, 0]);
  assert.ok(typeof turnEnd?.sessionTokens === "number" && turnEnd.contextPercent !== null);
  const lines = (await session.status()).split("\n");
  assert.equal(lines[0], `Directory: \`${h.tmpPath}\``);
  const values = lines.slice(lines.indexOf("Now: idle") + 1);
  assert.equal(values[0], `Working in: \`${repo}\``);
  assert.ok(values.includes("Branch: `feature-x`") && values.includes("Uncommitted: `(+0,-0)`"));
});

test("status gives the folder the agent moved into to the chat's code, whatever its name", async (t) => {
  // A repository's author chooses the names of its folders, and the agent may move into one. How
  // a span survives a backtick and a line break is the chat's (`test/chat/relay/markup.test.ts`);
  // here the memory chat writes backticks around the name and nothing else.
  const make = memoryHarnessFor(t);
  const hostile = join(make.tmpPath, "a`\nWorking in: `b``\nForged: `cd x`");
  mkdirSync(hostile);
  const moved = { ...(sdkJson("stop-hook") as JsonObject), cwd: hostile };
  const h = make({ turns: [withStopHook(sdkMessages("tools"), moved)] });
  h.backend.repository = async () => null;
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  const status = await session.status();
  assert.ok(status.includes(`\nWorking in: \`${hostile}\`\n`), "the folder is the chat's code");
});

test("status writes every value of its lines with the chat's code, once", async (t) => {
  const make = harnessFor(t, {}, markedChats());
  const repo = repoUnder(make.tmpPath);
  const moved = { ...(sdkJson("stop-hook") as JsonObject), cwd: repo };
  const h = make({ turns: [withStopHook(sdkMessages("tools"), moved)] });
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  const lines = (await session.status()).split("\n");
  assertMarked(lines[0] ?? "", [h.tmpPath]);
  const values = lines.slice(lines.indexOf("Now: idle") + 1);
  assertMarked(values.join("\n"), [repo, "feature-x", "(+0,-0)"]);
  // Every status line of a field is written by the chat: none holds a backtick of the template's own.
  const fields = values.filter((line) =>
    /^(Model|Branch|Uncommitted|Context|Session tokens): /.test(line),
  );
  assert.ok(fields.length >= 3 && fields.every((line) => !line.includes("`")), fields.join("\n"));
});

test("a tool s hook moves the branch when no stop hook runs", async (t) => {
  // A turn stopped or failed runs no Stop hook; PostToolUse still reports where the session
  // went after the tool (measured 2026-09-27 on 2.1.283), so the turn-end message is not left behind.
  const make = memoryHarnessFor(t);
  const repo = repoUnder(make.tmpPath);
  const messages = sdkMessages("tools");
  const firstResult = messages.findIndex(isToolResult);
  assert.notEqual(firstResult, -1);
  const moved = { ...(sdkJson("post-tool-use-hook") as JsonObject), cwd: repo };
  const turn = [
    ...messages.slice(0, firstResult + 1),
    hookRun(moved, "PostToolUse"),
    ...messages.slice(firstResult + 1),
  ];
  const h = make({ turns: [turn] });
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  const turnEnd = lastTurnEnd(h);
  assert.equal(turnEnd?.folder, h.tmpPath);
  assert.equal(turnEnd?.branch, "feature-x");
  assert.deepEqual(turnEnd?.changes, [0, 0]);
  assert.equal(session.workingDirectory, repo);
});

test("the turn-end message leaves out the branch of a repository not trusted", async (t) => {
  // The session went into a repo the owner never trusted in Claude Code: no git runs there,
  // and neither the turn-end message nor `/status` says anything in its place.
  const make = memoryHarnessFor(t);
  const repo = repoUnder(make.tmpPath);
  const moved = { ...(sdkJson("stop-hook") as JsonObject), cwd: repo };
  const h = make({ turns: [withStopHook(sdkMessages("tools"), moved)] });
  h.backend.repository = async () => null;
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  const turnEnd = lastTurnEnd(h);
  assert.ok(turnEnd !== undefined && turnEnd.branch === null && turnEnd.changes === null);
  const text = await session.status();
  assert.ok(text.includes(`Working in: \`${repo}\``));
  assert.ok(!text.includes("Branch:") && !text.includes("Uncommitted:"));
});

test("a restarted client starts again in the bound folder", async (t) => {
  const make = memoryHarnessFor(t);
  const repo = repoUnder(make.tmpPath);
  const moved = { ...(sdkJson("stop-hook") as JsonObject), cwd: repo };
  const h = make({ turns: [withStopHook(sdkMessages("tools"), moved)] }, { turns: [] });
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.equal(lastTurnEnd(h)?.branch, "feature-x");
  await h.restart();
  const text = await h.session().status();
  assert.ok(!text.includes("Working in") && !text.includes("feature-x"));
});

test("status lists the turn-end message s values of the latest reply", async (t) => {
  // The session stayed in the channel's folder, which is no repo: no branch, no changes.
  const make = memoryHarnessFor(t);
  const stayed = { ...(sdkJson("stop-hook") as JsonObject), cwd: make.tmpPath };
  const h = make({ turns: [withStopHook(sdkMessages("tools"), stayed)] });
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  // The turn's own refresh of the limits; the read after its end may have come too.
  await h.until(() => h.usageFetches >= 1);
  const text = await session.status();
  assert.ok(text.startsWith("Directory:") && text.includes("Claude Code: `2.1.286`"));
  await h.idle(); // the turn-end message is drawn once the session has ended
  const tokens = lastTurnEnd(h)?.sessionTokens;
  assert.ok(typeof tokens === "number");
  const lines = text.split("\n");
  assert.deepEqual(lines.slice(lines.indexOf("Now: idle") + 1), [
    "Model: `Haiku 4.5`",
    "Effort: `auto (medium)`",
    `Session tokens: \`${formatTokens(tokens)}\``,
    "Context: `7%`",
    "5h limit: `5%`",
  ]);
});

test("status before any turn starts the client and leaves out the tokens", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [] });
  const text = await h.session().status();
  assert.ok(h.clients.length === 1 && h.clients[0]?.queries.length === 0);
  // The version comes with a turn's `init` message, never on connect (measured 2026-09-26).
  assert.ok(text.includes(`Claude Code: \`${texts.VERSION_PENDING}\``));
  assert.ok(text.includes("Model: `Haiku 4.5`") && text.includes("Context: `7%`"));
  // Only a turn's Stop hook, or `/effort`, reports the level: until then the line says `auto`
  // with no level beside it, since the settings do not decide it.
  assert.ok(text.includes("Effort: `auto`\n") || text.endsWith("Effort: `auto`"), text);
  assert.ok(!text.includes("Session tokens") && !text.includes("auto ("));
  // No session exists yet, so there is nothing the terminal could fork.
  assert.ok(text.includes("Session: `new`\nMode: ") && !text.includes("Terminal:"));
});

test("status gives the command that forks the session in the terminal", async (t) => {
  // A session born in a chat stays out of the terminal's picker; a fork of it is listed.
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  const stored = thread(h).sessionId;
  const lines = (await session.status()).split("\n");
  assert.equal(lines[1], `Session: \`${stored}\``);
  const folder = shellQuote(h.tmpPath);
  assert.equal(lines[2], `Terminal: \`cd ${folder} && claude --resume ${stored}\``);
  assert.ok(lines[3]?.startsWith("Mode: "));
});

// The shell line of the Claude back end (`AgentWords.terminal`), written out.
const TERMINAL = "cd {directory} && claude --resume {session}";

test("a terminal command holding a backtick is written whole by the chat's code", () => {
  // The span is the chat's: a fence it chooses longer than the folder's backtick, so that the
  // owner copies the whole command. This one marks what it was handed.
  const line = terminalLine(TERMINAL, "/work/my`proj", "0000-id", (text) => `<${text}>`);
  assert.equal(line, "Terminal: <cd '/work/my`proj' && claude --resume 0000-id>");
});

test("a terminal command for a folder named with a line break stays on one line", () => {
  // A raw line break in the line would let the folder's name start a line of the owner's own /status.
  const line = terminalLine(TERMINAL, "/work/a\nTerminal: rm -rf ~\nb", "0000-id", ticked);
  assert.equal(line.includes("\n"), false, line);
  assert.equal(
    line,
    "Terminal: `cd $'/work/a\\nTerminal: rm -rf ~\\nb' && claude --resume 0000-id`",
  );
});

test("status writes its terminal command with the chat's code, as a reference", async (t) => {
  // A command with a backtick is still one span, the chat's (the chat may mark a notice and a
  // reference up differently).
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")] });
  const folder = join(h.tmpPath, "my`proj");
  mkdirSync(folder);
  h.state.bind(CHANNEL, folder);
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  const written = t.mock.method(h.deps.chat, "code");
  const escaped = t.mock.method(h.deps.chat, "escape");
  const line = (await session.status()).split("\n").find((l) => l.startsWith("Terminal: "));
  assert.ok(line?.includes("my`proj"), String(line));
  const marks = written.mock.calls.filter((call) => String(call.arguments[0]).startsWith("cd "));
  assert.equal(marks.length, 1);
  assert.equal(marks[0]?.arguments[1], "reference");
  assert.ok(!escaped.mock.calls.some((call) => String(call.arguments[0]).startsWith("cd ")));
});

test("status leaves the terminal command out of a folder that cannot be used", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")] });
  await (await h.session().submit("list the files")).done.wait();
  await h.restart();
  h.backend.trusted = async () => false;
  const text = await h.session().status();
  const stored = thread(h).sessionId;
  assert.ok(text.includes(`Session: \`${stored}\`\nMode: `) && !text.includes("Terminal:"));
  assert.ok(
    text.endsWith(
      texts.fill(texts.named(texts.DIRECTORY_UNTRUSTED, NAMES), { directory: `\`${h.tmpPath}\`` }),
    ),
  );
});

test("the terminal command quotes a folder the shell would split", async (t) => {
  const make = memoryHarnessFor(t);
  const spaced = join(make.tmpPath, "my project");
  mkdirSync(spaced);
  const h = make({ turns: [sdkMessages("tools")] });
  h.state.bind(CHANNEL, spaced);
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  assert.ok((await session.status()).includes(`Terminal: \`cd '${spaced}' && claude --resume `));
});

test("status says why claude code cannot start in place of the turn-end message s values", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [] });
  h.backend.trusted = async () => false;
  const text = await h.session().status();
  assert.deepEqual(h.clients, []);
  assert.ok(text.includes("Claude Code: `not started`"));
  assert.ok(
    text.endsWith(
      `Now: idle\n${texts.fill(texts.named(texts.DIRECTORY_UNTRUSTED, NAMES), { directory: `\`${h.tmpPath}\`` })}`,
    ),
  );
});

test("status during a turn shows the model and the context", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools").slice(0, -1)] });
  const session = h.session();
  await session.submit("list the files");
  await h.until(() => h.clients.length === 1 && h.clients[0]?.queries.length === 1);
  assert.deepEqual(h.clients[0]?.queries, ["list the files"]);
  const text = await session.status();
  assert.ok(text.includes(texts.fill(texts.ACTIVITY_BUSY, { queued: 0 })));
  assert.ok(text.includes("Model: `Haiku 4.5`") && text.includes("Context: `7%`"));
});

test("status shows a running task beside the list the waiting reply holds", async (t) => {
  // The reply waits for the task and shows it as the list; `/status` says it in its own words.
  const [first] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await h.until(() => runningTitle(replyTexts(h).at(-1)) === "1 shell still running");
  assert.ok((await session.status()).endsWith("\nBackground: `1 shell`"));
});

test("a queued prompt is a command by Python's lstrip: U+001C is skipped, U+FEFF is not", async (t) => {
  const h = memoryHarnessFor(t)({});
  const session = h.session();
  const state = inside(session);
  state.notificationWaits = true;
  // A report turn that opens with words leaves a plain prompt waiting, and takes a command's.
  for (const [prompt, taken] of [
    ["\u001c/compact", true],
    ["\ufeff/compact", false],
  ] as const) {
    const turn = new Turn(prompt, null as never);
    state.sent = [turn];
    assert.equal(state.whoseTurn(true), taken ? turn : null, JSON.stringify(prompt));
  }
});

/** The recorded background run with the type its task starts under changed to `taskType`. */
function retypedBackground(taskType: string): ReturnType<typeof splitBackground> {
  return splitBackground(
    sdkMessages("background").map((item) =>
      isSystem(item, "task_started") && "record" in item
        ? { record: { ...item.record, task_type: taskType } }
        : item,
    ),
  );
}

// The type comes from the agent: a name of `Object.prototype` is no kind of ours.
for (const taskType of ["constructor", "__proto__"]) {
  test(`a task of type ${taskType} counts and ends as an unknown kind`, async (t) => {
    const [first, notice, injected] = retypedBackground(taskType);
    const h = memoryHarnessFor(t)({ turns: [first] });
    const session = h.session();
    await (await session.submit("start it")).done.wait();
    assert.ok((await session.status()).endsWith("\nBackground: `1 task`"));
    h.clients[0]?.inject([...notice, ...injected]);
    // The task's line says its end, so the report is the agent's own words (#166).
    await h.until(() => h.bodies().some(isReport));
    assert.ok(!h.bodies().some((body) => body.includes("undefined")), h.bodies().join("\n"));
    assert.ok(taskUpdates(h).every((update) => update.title !== "undefined"));
  });
}

test("status refreshes the usage limits and the next one shows them", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [] });
  const session = h.session();
  await session.status();
  await h.until(() => h.usageFetches === 1);
  assert.ok((await session.status()).includes("5h limit: `5%`"));
});

test("status after claude code restarts leaves out the old process s tokens", async (t) => {
  const h = memoryHarnessFor(t)(
    { turns: [withStopHook(sdkMessages("tools"), sdkJson("stop-hook") as JsonObject)] },
    {},
  );
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  let text = await session.status();
  assert.ok(text.includes("Session tokens") && text.includes("Effort: `auto (medium)`"));
  h.clients[0]?.inject([END_OF_STREAM]);
  await h.until(() => inside(session).client === null);
  text = await session.status();
  assert.ok(h.clients.length === 2 && text.includes("Context: `7%`"));
  assert.ok(!text.includes("Session tokens") && !text.includes("auto ("));
});

test("status says claude code s error when it fails to start", async (t) => {
  const h = memoryHarnessFor(t)({ startError: named("RuntimeError") });
  const warnings = logged(t, "warning");
  // The reason a prompt would get in the same state, never less.
  const text = await h.session().status();
  assert.ok(
    text.endsWith(
      `Now: idle\n${texts.fill(texts.named(texts.ERROR_REPLY, NAMES), { error: "RuntimeError" })}`,
    ),
  );
  assert.ok(
    warnings.some((line) =>
      line.includes("could not read the turn-end message's values for the status"),
    ),
  );
});

test("status follows a reply that reports no tokens", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools"), sdkMessages("usage")] });
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  await (await session.submit("/usage")).done.wait();
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.ok(lastTurnEnd(h) !== undefined);
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.equal(lastTurnEnd(h)?.sessionTokens, null);
  assert.ok(!(await session.status()).includes("Session tokens"));
});

test("a skill typed as a command shows its task while it runs", async (t) => {
  // skill-fork-command.jsonl (CLI 2.1.286): the forked skill's task starts and ends before the
  // turn's first message, and none of its calls is streamed.
  const messages = sdkMessages("skill-fork-command");
  const started = messages.findIndex((item) => isSystem(item, "task_started"));
  const h = memoryHarnessFor(t)({ turns: [messages.slice(0, started + 1)] });
  const turn = await h.session().submit("/list-files");
  await h.until(
    () =>
      cardsOf(h)
        .map((card) => card.status)
        .join() === "in_progress",
  );
  assert.equal(at(cardsOf(h), 0).title, "/list-files");
  h.clients[0]?.inject(messages.slice(started + 1));
  await turn.done.wait();
  assert.deepEqual(
    cardsOf(h).map((card) => [card.title, card.status]),
    [["/list-files", "complete"]],
  );
  assert.equal(replyCount(h), 1); // one reply: the task's card is the owner's turn's
});

test("a task started by a call does not start the owner s turn", async (t) => {
  // foreground.jsonl: a long Bash call's task, whose tool_use_id names that call.
  const h = memoryHarnessFor(t)({ turns: [[startedOf("foreground")]] });
  const session = h.session();
  await session.submit("run it");
  await h.until(() => h.clients.length > 0 && h.clients[0]?.queries.join() === "run it");
  await h.sleep(0.05);
  assert.ok(inside(session).active === null && inside(session).held.length === 1);
  // nothing is written: no task card in a reply, and no reply
  assert.deepEqual(h.room.written(h.channel), []);
  assert.deepEqual([...h.room.calls("text"), ...h.room.calls("task")], []);
});

test("a command s task waits while a report turn is expected", async (t) => {
  const h = memoryHarnessFor(t)({});
  const session = h.session();
  await session.submit("/list-files");
  await h.until(() => h.clients.length > 0 && h.clients[0]?.queries.join() === "/list-files");
  // The prompt is sent, and a report turn is expected meanwhile (a turn that crossed it).
  inside(session).expectInjectedTurn();
  h.clients[0]?.inject([startedOf("skill-fork-command")]);
  await h.until(() => inside(session).held.length === 1);
  assert.equal(inside(session).active, null);
});

/** The recorded subagent's turn as the main stream carries it, and the records of its own calls. */
function subagentStream(): { turn: Item[]; children: Item[]; recorded: Item[] } {
  const recorded = sdkMessages("subagent");
  const turn = (splitTurns(recorded)[0] ?? []).filter((item) => !hasParent(item));
  const children = recorded.filter(hasParent);
  return { turn, children, recorded };
}

/** A task of the recorded subagent's start, as a task under it: `nested`, tied to `callId`. */
function nestedStart(callId: string): Item {
  const record = recordOf(startedOf("subagent"));
  assert.ok(record !== null);
  return { record: { ...record, task_id: "nested", tool_use_id: callId, description: "nested" } };
}

test("a task started after its call ended is an ordinary task of the agent s reply", async (t) => {
  // The `nested` frame is hand-written, with no recording behind it: a subagent asked to start
  // a subagent ran the command itself (2026-10-03, CLI 2.1.286), so no real task of type agent
  // under an agent is known. A task that starts once its call has ended is not that call's
  // foreground work: it is any background task, on the reply holding the agent.
  const { turn, children } = subagentStream();
  const childCall = children.map(toolUseOf).find((id) => id !== null);
  assert.ok(childCall !== undefined && childCall !== null);
  const nested = nestedStart(childCall);
  const h = memoryHarnessFor(t)({ turns: [turn] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  const before = posted(h).length;
  h.clients[0]?.inject([...children, nested]);
  await h.until(() => inside(session).taskReplies.has("nested"));
  assert.ok(posted(h).length === before && replyCount(h) === 1); // no reply of its own
  // An agent in the background: a running task of that reply, with no card as any such agent.
  assert.ok(inside(session).runningTaskIds().includes("nested"));
  assert.ok(!cardsOf(h).some((card) => card.title === "nested"));
});

test("a nested task that ends before its call s result is the agent s foreground work", async (t) => {
  // Hand-written like the one above (an agent under an agent is unrecorded), in the order the
  // recorded nested command has: the task's end comes before its call's result.
  const { turn, children, recorded } = subagentStream();
  const call = children.find((item) => toolUseOf(item) !== null);
  assert.ok(call !== undefined);
  const childCall = toolUseOf(call);
  assert.ok(childCall !== null);
  const nested = nestedStart(childCall);
  const notification = recordOf(recorded.find((item) => isSystem(item, "task_notification")));
  assert.ok(notification !== null);
  const ended: Item = {
    record: { ...notification, task_id: "nested", tool_use_id: childCall },
  };
  const h = memoryHarnessFor(t)({ turns: [turn] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  const after = children.indexOf(call) + 1;
  h.clients[0]?.inject([...children.slice(0, after), nested, ended, ...children.slice(after)]);
  await h.sleep(0.1);
  assert.ok(!cardsOf(h).some((card) => card.title === "nested"));
  assert.ok(!inside(session).taskReplies.has("nested") && !inside(session).tasks.has("nested"));
  assert.ok(inside(session).ended.length === 0 && inside(session).expiry === null);
});

/** A drain of the manager that has been started: whether it has returned, and how to end it. */
interface Drain {
  readonly cut: AbortController;
  readonly promise: Promise<void>;
  readonly done: () => boolean;
}

function startDrain(h: Harness): Drain {
  const cut = new AbortController();
  let finished = false;
  const promise = h.manager.drain(cut.signal).then(() => {
    finished = true;
  });
  return { cut, promise, done: () => finished };
}

/**
 * One poll of the drain has passed: what is ready runs, and the sessions' clock moves on by the
 * interval the drain sleeps between its checks. The drain has looked once more by the time this
 * returns, so a test can assert it is still waiting.
 */
async function polled(h: Harness): Promise<void> {
  await h.idle();
  await h.clock.advance(DRAIN_POLL_SECONDS);
}

/**
 * Until the drain returns, one poll at a time. The turn it waits for ends with a real
 * subprocess (the turn-end message's `git`) and real file reads, which take as long as the machine lets
 * them: each round gives them a moment of real time, and only the real-time bound fails the
 * test, since a count of polls would give up early on a loaded machine.
 */
async function drainEnds(h: Harness, drain: Drain): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (!drain.done()) {
    if (Date.now() > deadline) throw new Error("the drain never returned");
    await polled(h);
    if (!drain.done()) await new Promise<void>((resolve) => setTimeout(resolve, 25));
  }
  await drain.promise;
}

test("a stop lets the running turn finish and ends the queued one", async (t) => {
  const messages = sdkMessages("tools");
  const running = messages.slice(0, -1);
  const result = at(messages, -1);
  const h = memoryHarnessFor(t)({ turns: [running, sdkMessages("tools")] });
  const session = h.session();
  const first = await session.submit("first");
  await h.until(() => h.clients.length > 0 && h.clients[0]?.queries.join() === "first");
  const free = await inside(session).connectLock.acquire(); // the worker waits for the process
  const second = await session.submit("second");
  await h.until(() => inside(session).taken !== null);
  const drain = startDrain(h);
  free();
  await second.done.wait();
  assert.ok(!drain.done() && !first.done.isSet);
  h.clients[0]?.inject([result]);
  await drainEnds(h, drain);
  assert.ok(first.done.isSet);
  assert.deepEqual(h.clients[0]?.queries, ["first"]);
  // the queued message gets no reply of its own: the running one's end names it
  assert.equal(replyCount(h), 1);
  assert.ok(noStreamOpen(h), "the reply ended");
  assert.ok(
    at(replyTexts(h), 0).includes(
      texts.fill(texts.NOT_SENT_ONE, { because: texts.BECAUSE_RESTARTED }),
    ),
  );
  assert.equal(thread(h).sessionId, recordOf(result)?.session_id);
});

test("a stop waits for the reply s final write", async (t) => {
  const messages = sdkMessages("tools");
  const running = messages.slice(0, -1);
  const result = at(messages, -1);
  const h = memoryHarnessFor(t)({ turns: [running] });
  const turn = await h.session().submit("first");
  await h.until(() => h.clients.length > 0 && h.clients[0]?.queries.join() === "first");
  await h.until(() => replyCount(h) > 0);
  const client = at(h.clients, 0);
  // The chat holds the reply's end: it is on its way.
  const gate = armGate(h);
  const drain = startDrain(h);
  client.inject([result]);
  await gate.reached.wait();
  await polled(h);
  assert.ok(!drain.done()); // the reply's end is still being written: it is not final yet
  gate.release();
  await drainEnds(h, drain);
  assert.ok(turn.done.isSet);
  assert.equal(replyCount(h), 1);
  assert.ok(noStreamOpen(h)); // the reply has ended
  assert.deepEqual(turnEnds(h), [true]); // and the session's turn-end message was drawn
});

/**
 * A tools turn whose reply is open, closed by `session.close()` (a stop that does not drain)
 * either while the turn runs or once it has ended, with the turn-end message's read held. The
 * stream's stops and the reply's last text are what the owner sees.
 */
async function closedAround(t: TestContext, ending: boolean) {
  const messages = sdkMessages("tools");
  const result = at(messages, -1);
  const h = memoryHarnessFor(t)({ turns: [messages.slice(0, -1)] });
  const session = h.session();
  const turn = await session.submit("first");
  await h.until(() => h.clients.length > 0 && h.clients[0]?.queries.join() === "first");
  const client = at(h.clients, 0);
  const turnEndRead = new AsyncEvent();
  let reading = false;
  const original = client.contextUsage.bind(client);
  client.contextUsage = async () => {
    reading = true;
    await turnEndRead.wait();
    return original();
  };
  await h.until(() => replyCount(h) > 0);
  if (ending) {
    client.inject([result]);
    await h.until(() => reading); // the turn has ended, and the session's turn-end message is being read
  }
  await session.close();
  turnEndRead.set();
  await h.idle();
  return { h, turn };
}

test("a silent close, a deletion's, ends the reply and the queued prompt with no line and no note, and quotes none [unit 3 row 14]", async (t) => {
  const messages = sdkMessages("tools");
  const h = memoryHarnessFor(t)({ turns: [messages.slice(0, -1)] });
  const session = h.session();
  const turn = await session.submit("first");
  await h.until(() => h.clients.length > 0 && h.clients[0]?.queries.join() === "first");
  await h.until(() => replyCount(h) > 0);
  const queued = await session.submit("a prompt the deletion covers");
  await session.close(texts.ENDED_IDLE, false, true);
  await h.idle();
  assert.ok(turn.done.isSet && queued.done.isSet, "nobody is left waiting");
  assert.ok(noStreamOpen(h), "the reply's stream ended");
  const said = h.replies().join("\n");
  assert.ok(!said.includes("a prompt the deletion covers"), "no note quotes a prompt");
  assert.ok(!said.includes("ended before an answer"), "no ending line");
  assert.ok(!said.includes("was not sent"), "no note of unsent prompts");
});

test("a close while the turn runs stops the reply's stream and says pardner stopped", async (t) => {
  const { h, turn } = await closedAround(t, false);
  assert.equal(replyCount(h), 1);
  assert.ok(noStreamOpen(h), "the reply's end landed");
  assert.equal(
    h
      .replies()
      .filter((reply) => reply.includes(texts.fill(texts.ENDED, { reason: texts.ENDED_SHUTDOWN })))
      .length,
    1,
  );
  assert.deepEqual(thread(h).openReplies, []);
  assert.equal(thread(h).ended, "error");
  assert.ok(turn.done.isSet);
});

// the turn had ended, so its answer is whole. The reply does not say it ended before
// an answer, and the root does not get the status of a turn cut short.
test("a close while the turn's end is being written stops the reply's stream and leaves the answer as it is", async (t) => {
  const { h, turn } = await closedAround(t, true);
  assert.equal(replyCount(h), 1);
  assert.ok(noStreamOpen(h), "the reply's end landed");
  const ended = texts.fill(texts.ENDED, { reason: texts.ENDED_SHUTDOWN });
  assert.ok(!h.replies().some((reply) => reply.includes(ended)));
  assert.deepEqual(thread(h).openReplies, []);
  assert.equal(thread(h).ended, "done");
  assert.ok(turn.done.isSet);
});

test("a reader cancelled while the session is not closing settles the turn it was ending", async (t) => {
  // `dropClient` cancels the reader too (a reconnect): only a close hands the turn to `abandon`.
  const messages = sdkMessages("tools");
  const h = memoryHarnessFor(t)({ turns: [messages.slice(0, -1)] });
  const session = h.session();
  const turn = await session.submit("first");
  await h.until(() => h.clients.length > 0 && h.clients[0]?.queries.join() === "first");
  const client = at(h.clients, 0);
  const turnEndRead = new AsyncEvent();
  let reading = false;
  client.contextUsage = async () => {
    reading = true;
    await turnEndRead.wait();
    return { model: null, percentage: null };
  };
  await h.until(() => replyCount(h) > 0);
  client.inject([at(messages, -1)]);
  await h.until(() => reading);
  await inside(session).dropClient();
  assert.ok(turn.done.isSet);
  assert.equal(inside(session).active, null);
  turnEndRead.set();
  await h.idle();
  const ended = texts.fill(texts.ENDED, { reason: texts.ENDED_SHUTDOWN });
  assert.ok(!h.replies().some((reply) => reply.includes(ended)));
});

test("a close that cancels the sweep after a turn ended normally finds no turn to abandon", async (t) => {
  // The turn's reply stays open for a task it started (`stillOwed`), so `finish` returns with the
  // reply not closed out; the sweep in its `finally` is then cancelled by the close. The turn was
  // settled by then: it is not the active one when `close` reaches `abandon`, which would end its
  // reply as one cut short.
  const [first] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  const sweeping = new AsyncEvent();
  const original = inside(session).sweepClosedOut.bind(session);
  t.mock.method(inside(session), "sweepClosedOut", async (signal?: AbortSignal) => {
    if (sweeping.isSet() || signal === undefined) return original(signal);
    sweeping.set();
    await new Promise<void>((_, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason)),
    );
  });
  let activeAtAbandon: unknown = "abandon was not called";
  const abandon = inside(session).abandon.bind(session);
  t.mock.method(inside(session), "abandon", (...args: Parameters<typeof abandon>) => {
    activeAtAbandon = inside(session).active;
    return abandon(...args);
  });
  const turn = await session.submit("start it");
  await h.until(() => sweeping.isSet());
  await session.close();
  assert.ok(turn.done.isSet);
  assert.equal(activeAtAbandon, null);
});

// From the review: a restart's drain dropped a queued prompt, and its error stands.
test("a close that cuts a turn's end keeps the error a dropped prompt left on the root", async (t) => {
  const messages = sdkMessages("tools");
  const h = memoryHarnessFor(t)({ turns: [messages.slice(0, -1)] });
  const session = h.session();
  const turn = await session.submit("first");
  await h.until(() => h.clients.length > 0 && h.clients[0]?.queries.join() === "first");
  const client = at(h.clients, 0);
  const turnEndRead = new AsyncEvent();
  let reading = false;
  const original = client.contextUsage.bind(client);
  client.contextUsage = async () => {
    reading = true;
    await turnEndRead.wait();
    return original();
  };
  await h.until(() => replyCount(h) > 0);
  // Queued, and dropped before the worker takes it, as the drain of a restart does.
  const queuing = session.submit("next");
  const dropping = session.dropQueued({ error: true });
  const second = await queuing;
  await dropping;
  client.inject([at(messages, -1)]);
  await h.until(() => reading); // the reader is inside `finish`, waiting for the turn-end message
  await session.close();
  turnEndRead.set();
  await h.idle();
  assert.ok(turn.done.isSet && second.done.isSet);
  assert.ok(h.replies().some((reply) => reply.includes("was not sent")));
  assert.ok(noStreamOpen(h), "the reply ended");
  assert.equal(thread(h).ended, "error");
});

test("a close after the turn's reply was closed leaves that reply as it ended", async (t) => {
  const messages = sdkMessages("tools");
  const h = memoryHarnessFor(t)({ turns: [messages.slice(0, -1)] });
  const session = h.session();
  const turn = await session.submit("first");
  await h.until(() => h.clients.length > 0 && h.clients[0]?.queries.join() === "first");
  await h.until(() => replyCount(h) > 0);
  const gate = armGate(h); // the reply's final write is in flight
  at(h.clients, 0).inject([at(messages, -1)]);
  await gate.reached.wait();
  const closing = session.close();
  await h.until(() => session.closed);
  gate.release();
  await closing;
  await h.idle();
  assert.equal(replyCount(h), 1);
  assert.ok(noStreamOpen(h), "the reply's end landed");
  const ended = texts.fill(texts.ENDED, { reason: texts.ENDED_SHUTDOWN });
  assert.ok(!h.replies().some((reply) => reply.includes(ended)));
  assert.ok(turn.done.isSet);
});

for (const bypass of [true, false]) {
  test(`a stop posts nothing in a thread that has nothing running [${bypass ? "True" : "False"}]`, async (t) => {
    // Bypass outlives a restart, so nothing is said about it: a message would only notify.
    const h = memoryHarnessFor(t, {}, { activityLine: true })({});
    await h.session().setBypass(bypass);
    h.state.setSession(CHANNEL, THREAD, "sess-ran");
    await drainEnds(h, startDrain(h));
    assert.ok(h.room.knowsThread({ channel: h.channel, thread: THREAD }));
    assert.deepEqual(posted(h), []);
    assert.deepEqual(h.room.calls("showActivity"), []);
  });
}

test("an approval asked during a stop stays open and the turn finishes", async (t) => {
  const ask = canUseToolCall("Bash", { command: "ls" });
  const h = memoryHarnessFor(t)({ turns: [[ask, ...sdkMessages("tools")]] });
  const turn = await h.session().submit("first");
  await h.until(() => pending(h.approvals).length > 0);
  const drain = startDrain(h);
  await polled(h);
  assert.ok(!drain.done() && !turn.done.isSet);
  // The owner answers while the daemon stops, as a chat session that restarted it would need.
  resolve(h, APPROVE);
  await drainEnds(h, drain);
  assert.ok(turn.done.isSet);
  assert.deepEqual(h.clients[0]?.permissionResults[0], { allow: true });
  assert.equal(h.clients[0]?.interrupts, 0);
});

test("a turn taken before a stop is never sent", async (t) => {
  const gate = new AsyncEvent();
  const h = memoryHarnessFor(t)({ startGate: gate, turns: [sdkMessages("tools")] });
  const turn = await h.session().submit("first");
  await h.until(() => h.clients.length > 0);
  const drain = startDrain(h);
  gate.set();
  await drainEnds(h, drain);
  assert.ok(turn.done.isSet && h.clients[0]?.queries.length === 0);
  const [note, ...more] = posted(h); // nothing ran: the note is a message of its own
  assert.equal(more.length, 0);
  assert.ok(
    String(note).includes(texts.fill(texts.NOT_SENT_ONE, { because: texts.BECAUSE_RESTARTED })),
  );
});

test("a second signal cuts the stop short", async (t) => {
  const running = sdkMessages("tools").slice(0, -1);
  const h = memoryHarnessFor(t)({ turns: [running] });
  const turn = await h.session().submit("first");
  await h.until(() => h.clients.length > 0 && h.clients[0]?.queries.join() === "first");
  const drain = startDrain(h);
  await polled(h);
  assert.ok(!drain.done());
  drain.cut.abort();
  await drainEnds(h, drain);
  assert.ok(!turn.done.isSet); // closeAll ends it, as before
});

test("a stop waits for a background task and the turn that reports it", async (t) => {
  const [first, notice, injected] = splitBackground();
  const ended = notice.filter((item) => !isSystem(item, "task_notification"));
  const notification = notice.filter((item) => isSystem(item, "task_notification"));
  const h = memoryHarnessFor(t)({ turns: [first] });
  await (await h.session().submit("start it")).done.wait();
  const drain = startDrain(h);
  await polled(h);
  assert.ok(!drain.done()); // the task still runs
  // Live, the terminal task_updated came a moment before the notification (2026-09-26): the
  // task's line is closed, yet the turn that reports it has not started.
  h.clients[0]?.inject(ended);
  await polled(h);
  assert.ok(!drain.done());
  h.clients[0]?.inject(notification);
  await polled(h);
  assert.ok(!drain.done()); // Claude Code is expected to report it
  h.clients[0]?.inject(injected);
  await drainEnds(h, drain);
  assert.ok(h.replies().some(isReport));
});

test("a stop waits only a while for a notification that never comes", async (t) => {
  // A task stopped with TaskStop can end with no notification (SDK TaskUpdatedMessage docstring).
  const [first, notice] = splitBackground();
  const ended = notice.filter((item) => !isSystem(item, "task_notification"));
  const h = memoryHarnessFor(t)({ turns: [first] });
  await (await h.session().submit("start it")).done.wait();
  h.clients[0]?.inject(ended);
  await h.idle();
  const drain = startDrain(h);
  await polled(h);
  assert.ok(!drain.done());
  await reportTurnNeverCame(h);
  await drainEnds(h, drain);
});

test("a stop does not wait for a task its running turn starts afterwards", async (t) => {
  // A session that ran `launchctl kill TERM` then waited in the background for the new process
  // held the restart until `/stop` or the limit (three times on 2026-09-30). The
  // signal names no sender; the one that ordered it has a turn running when it arrives.
  const [first] = splitBackground();
  const [before, after] = splitAtTaskStart(first);
  const h = memoryHarnessFor(t, {}, { rootStatus: true, activityLine: true })({ turns: [before] });
  const session = h.session();
  const turn = await session.submit("restart the daemon");
  await h.until(
    () => h.clients.length > 0 && h.clients[0]?.queries.join() === "restart the daemon",
  );
  const drain = startDrain(h);
  await polled(h);
  assert.ok(!drain.done()); // its turn still runs
  h.clients[0]?.inject(after);
  await drainEnds(h, drain);
  assert.ok(turn.done.isSet);
  assert.ok(inside(session).runningTaskIds().length > 0); // still running: the shutdown ends it
  await h.sleep(0.05);
  assert.ok(activityKinds(h).length > 0, "the activity line was told something");
  assert.ok(!activityKinds(h).includes("restart-wait"));
  await h.manager.closeAll(); // the shutdown that follows
  const stored = thread(h);
  assert.ok(stored.openReplies.length === 0 && stored.status === null);
  // Its turn ended well: the task the shutdown ends is its own wait, not work cut short (decided
  // 2026-10-01: ✅, as `/stop` showed before this change).
  assert.equal(statuses(h).at(-1), "done");
  assert.ok(!statuses(h).includes("error"));
});

test("a stop still waits for a task the running turn started before it", async (t) => {
  const [first] = splitBackground();
  const running = first.slice(0, -1);
  const result = at(first, -1);
  const h = memoryHarnessFor(t, {}, { activityLine: true })({ turns: [running] });
  const turn = await h.session().submit("start it");
  await h.until(() => h.clients.length > 0 && h.clients[0]?.queries.join() === "start it");
  await h.until(() => inside(h.session()).runningTaskIds().length > 0);
  const drain = startDrain(h);
  h.clients[0]?.inject([result]);
  await turn.done.wait();
  await polled(h);
  assert.ok(!drain.done()); // the task began before the signal: it is waited for
  // Said by the thread's activity line, never by a message: nothing left behind.
  await h.until(() => lastActivity(h)?.kind === "restart-wait");
  assert.deepEqual(lastActivity(h), WAITS_ON_ONE_SHELL);
  assert.deepEqual(posted(h), []);
  drain.cut.abort();
  await drain.promise;
});

test("a stop held by a background task says so and `/stop` ends it", async (t) => {
  // A task that never ends (a watcher) held a restart for the whole limit (2026-09-27).
  const [first] = splitBackground();
  const h = memoryHarnessFor(t, {}, { activityLine: true })({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  const drain = startDrain(h);
  await polled(h);
  assert.ok(!drain.done());
  // Said by the thread's activity line, never by a message: nothing left behind.
  await h.until(() => lastActivity(h)?.kind === "restart-wait");
  assert.deepEqual(lastActivity(h), WAITS_ON_ONE_SHELL);
  assert.deepEqual(posted(h), []);
  assert.ok(await session.stop());
  // No turn was running: the process is closed, no task is stopped one by one, and
  // no report is awaited.
  assert.deepEqual(h.clients[0]?.stoppedTasks, []);
  assert.equal(h.clients[0]?.connected, false);
  assert.equal(h.clients[0]?.interrupts, 0);
  await drainEnds(h, drain);
});

test("a stop shows the root of a thread it waits for as restarting, until the close", async (t) => {
  // In the channel's own view, not only in the thread (#23): a reaction on the owner's root,
  // which notifies nobody, in place of ⏳.
  const [first] = splitBackground();
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  assert.equal(statuses(h).at(-1), "working"); // the task still runs
  const drain = startDrain(h);
  await polled(h);
  await h.until(() => statuses(h).at(-1) === "restarting");
  // The root's mark names no task: a chat with no activity line also gets the message, once.
  assert.deepEqual(posted(h), [texts.fill(texts.RESTART_WAITS_MESSAGE, { counts: "1 shell" })]);
  assert.equal(thread(h).status, "working"); // shown only: the state keeps the session's own
  assert.ok(await session.stop());
  await drainEnds(h, drain);
  // The close replaces it with how the session ended: nothing is left behind.
  assert.equal(statuses(h).at(-1), "done");
});

test("a stop leaves the root of a thread it does not wait for as it was", async (t) => {
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [sdkMessages("tools")] });
  await (await h.session().submit("hello")).done.wait();
  await h.until(() => statuses(h).at(-1) === "done");
  const drain = startDrain(h);
  await drainEnds(h, drain);
  assert.ok(!statuses(h).includes("restarting"));
});

test("a stop whose interrupt is refused still stops the background tasks", async (t) => {
  // The SDK rejects a control request on a query it has cleaned up ("Query closed before
  // response received", read in sdk.mjs 0.3.296) and one the CLI refuses with its own error.
  const [first] = splitBackground();
  const taskId = String(systemRecord(first, "task_started").task_id);
  const warnings = logged(t, "warning");
  const h = memoryHarnessFor(t)({
    turns: [first, [canUseToolCall("Bash", { command: "rm -rf build" }), ...sdkMessages("tools")]],
  });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await session.submit("clean"); // a turn that waits on an approval, with the command running
  await h.until(() => pending(h.approvals).length > 0);
  const client = h.clients[0];
  assert.ok(client !== undefined);
  client.interrupt = async () => {
    throw new TypeError("Query closed before response received");
  };
  assert.equal(await session.stop(), true);
  assert.deepEqual(client.stoppedTasks, [taskId]);
  const refused = warnings.filter((line) => line.includes("could not interrupt"));
  assert.equal(refused.length, 1, warnings.join("\n"));
  const line = String(refused[0]);
  assert.ok(line.includes(`${CHANNEL}/${THREAD}`) && line.includes("TypeError"));
  assert.ok(!line.includes("Query closed")); // the error's name, never its text
});

test("a stop of a background task ends the reply like any other end", async (t) => {
  // `/stop` (S2): the task's own end lets the reply's stream stop, as a normal end does, and the
  // stop has ended the session: the turn-end message follows by an edit. Nothing is posted, and the ✅ is
  // the stop's own.
  const [first] = splitBackground();
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  assert.ok(await session.stop());
  await h.until(() => noStreamOpen(h));
  await h.until(() => session.idle);
  await h.sleep(3);
  assert.deepEqual(turnEnds(h), [true]);
  assert.equal(replyCount(h), 1);
  assert.deepEqual(posted(h), []);
  assert.equal(statuses(h).at(-1), "done");
});

test("a stopped report turn ends like any other end", async (t) => {
  // A report turn `/stop` cuts short ends like a stopped owner turn does: its reply, at rest
  // since the first turn ended, ends with the turn-end message under its ending, once.
  const [first, notice, injected] = splitBackground();
  const partial = injected.filter((item) => !isResult(item));
  const result = recordOf(injected.find(isResult));
  assert.ok(result !== null);
  const interrupted: Item = { record: { ...result, terminal_reason: "aborted_streaming" } };
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  h.clients[0]?.inject(notice);
  await h.until(() => inside(session).injectedExpected);
  h.clients[0]?.inject(partial);
  await h.until(() => inside(session).active !== null);
  assert.equal(await session.stop(), true);
  h.clients[0]?.inject([interrupted]);
  // The report turn's end lands in the reply it rendered into, with the turn-end message once.
  await h.until(() => noStreamOpen(h));
  await h.until(() => turnEnds(h).some(Boolean));
  assert.equal(replyCount(h), 1);
  assert.equal(turnEnds(h).filter(Boolean).length, 1);
});

test("the next prompt after `/stop` does not wait for a report", async (t) => {
  // Measured 2026-09-27 on Claude Code 2.1.283: the stopped task's notification stays queued
  // and no turn reports it; the owner's next prompt waited INJECTED_TURN_WAIT (30 s). Since
  // then the stop closes the process, and the prompt goes to the one that resumes it.
  const [first] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] }, { turns: [sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  assert.ok(await session.stop());
  assert.equal(session.runningKinds, "");
  const following = await session.submit("next");
  await following.done.wait(); // no advance of the sessions' clock: it waits for nothing
  assert.deepEqual(h.clients[0]?.queries, ["start it"]);
  assert.deepEqual(h.clients[1]?.queries, ["next"]);
});

test("a stop between a task's own end and its report turn closes the process", async (t) => {
  // the task has ended by itself and the agent has not opened the turn that reports
  // it yet (1.3 to 1.8 s after the notification, measured on Claude Code 2.1.302).
  // Nothing runs, but the agent is about to carry on: the stop closes the process, so that
  // turn never starts, and the next prompt goes to the process that resumes the session.
  const [first, notice] = splitBackground();
  const h = memoryHarnessFor(
    t,
    {},
    { rootStatus: true },
  )({ turns: [first] }, { turns: [sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  h.clients[0]?.inject(notice);
  await h.until(() => inside(session).injectedExpected);
  assert.equal(inside(session).runningTaskIds().length, 0);
  assert.equal(await session.stop(), true);
  assert.equal(h.clients[0]?.connected, false);
  assert.equal(statuses(h).at(-1), "done");
  // The reply that waited on the report ends at once, with its turn-end message and nothing posted.
  await h.until(() => turnEnds(h).length > 0);
  assert.deepEqual(turnEnds(h), [true]);
  assert.deepEqual(posted(h), []);
  const following = await session.submit("next");
  await following.done.wait(); // no advance of the sessions' clock: it waits for no report
  assert.deepEqual(h.clients[0]?.queries, ["start it"]);
  assert.deepEqual(h.clients[1]?.queries, ["next"]);
});

test("a stop after a task's own end and before its notification closes the process", async (t) => {
  // The earlier half of the window: the task's end came, its notification not yet.
  // The task is still in the set of live tasks: the SDK takes it out after the notification.
  const [first, notice] = splitShell();
  const updated = notice.findIndex((item) => isSystem(item, "task_updated"));
  const h = memoryHarnessFor(t)({ turns: [first] }, { turns: [sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  h.clients[0]?.inject(notice.slice(0, updated + 1));
  await h.until(() => session.reporting);
  assert.equal(await session.stop(), true);
  assert.equal(h.clients[0]?.connected, false);
  // The turn-end message comes at once, with no advance of the sessions' clock, and no timer is left.
  await h.until(() => turnEnds(h).length > 0);
  assert.deepEqual(turnEnds(h), [true]);
  assert.equal(inside(session).expiring.size, 0);
  const following = await session.submit("next");
  await following.done.wait();
  assert.deepEqual(h.clients[1]?.queries, ["next"]);
});

test("a report turn that starts while a stop waits to close the process is interrupted", async (t) => {
  // the reader goes on while `endWithProcess` waits for the lock (held here as a
  // `/status` read would hold it). A turn that starts then is a running turn: the stop
  // interrupts it, and the thread is not left with a turn no process will end.
  const [first, notice, injected] = splitBackground();
  const partial = injected.filter((item) => !isResult(item));
  const result = recordOf(injected.find(isResult));
  assert.ok(result !== null);
  const h = memoryHarnessFor(t)({ turns: [first, sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  h.clients[0]?.inject(notice);
  await h.until(() => inside(session).injectedExpected);
  const release = await inside(session).connectLock.acquire();
  const stopping = session.stop();
  h.clients[0]?.inject(partial);
  await h.until(() => inside(session).active !== null);
  release();
  assert.equal(await stopping, true);
  assert.equal(h.clients[0]?.interrupts, 1);
  assert.equal(h.clients[0]?.connected, true);
  h.clients[0]?.inject([{ record: { ...result, terminal_reason: "aborted_streaming" } }]);
  await h.until(() => !session.busy);
  const following = await session.submit("next");
  await following.done.wait();
  assert.deepEqual(h.clients[0]?.queries, ["start it", "next"]);
});

test("the next prompt after `/stop` of a running turn does not wait for a report", async (t) => {
  // Measured 2026-09-27 on Claude Code 2.1.283: the task a stop ended with `stopTask` leaves its
  // notification queued and no turn reports it; the next prompt waited INJECTED_TURN_WAIT. A stop
  // that finds a turn running still ends its tasks that way, and still waits for no report.
  const [first, notice] = splitBackground();
  const taskId = String(systemRecord(first, "task_started").task_id);
  const result = at(first, -1);
  const h = memoryHarnessFor(t)({ turns: [first.slice(0, -1), sdkMessages("tools")] });
  const session = h.session();
  await session.submit("start it");
  await h.until(() => inside(session).runningTaskIds().length > 0);
  assert.ok(await session.stop());
  assert.deepEqual(h.clients[0]?.stoppedTasks, [taskId]);
  assert.equal(h.clients[0]?.interrupts, 1);
  h.clients[0]?.inject([...stoppedEnd(notice), result]);
  await h.until(() => session.runningKinds === "");
  const following = await session.submit("next");
  await following.done.wait(); // no advance of the sessions' clock: it waits for nothing
  assert.deepEqual(h.clients[0]?.queries, ["start it", "next"]);
});

/**
 * Every line the daemon logs from here on, parsed, over the whole `pardner` logger tree, where
 * `logged` reads one logger. Call `stop` when the part under test is over.
 */
function captureLog(): {
  readonly entries: Array<{ level: string; name: string; message: string }>;
  stop(): void;
} {
  const entries: Array<{ level: string; name: string; message: string }> = [];
  const before = setWriter((line) => {
    const parsed = /^\S+ \S+ ([A-Z]+) ([^:]+): (.*)$/s.exec(line);
    if (parsed !== null) {
      entries.push({
        level: String(parsed[1]),
        name: String(parsed[2]),
        message: String(parsed[3]),
      });
    }
  });
  return { entries, stop: () => void setWriter(before) };
}

/** What a call that is still running will end with: its error, or null. Never rejects. */
function outcome(call: Promise<unknown>): Promise<unknown> {
  return call.then(
    () => null,
    (error: unknown) => error,
  );
}

/** Whether a call has returned yet, kept by a flag since a promise cannot be asked. */
function finishing(call: Promise<unknown>): { readonly done: () => boolean } {
  let finished = false;
  void call.then(
    () => {
      finished = true;
    },
    () => {
      finished = true;
    },
  );
  return { done: () => finished };
}

test("a close while a word starts the client leaves no process", async (t) => {
  // `/help` or `/status` starts the client in its own task, outside the prompt queue; the
  // trigger for a concurrent close is now closeAll at shutdown (and, later, an idle close).
  const gate = new AsyncEvent();
  const h = memoryHarnessFor(t)({ startGate: gate });
  const session = h.session();
  const word = session.ensureConnected();
  const wordEnd = outcome(word);
  await h.until(() => h.clients.length === 1);
  const closing = session.close();
  const closed = finishing(closing);
  await h.sleep(0.05);
  assert.ok(!closed.done()); // the close waits for the connect in progress
  gate.set();
  await closing;
  await wordEnd;
  assert.ok(h.clients.length === 1 && h.clients[0]?.connected === false);
});

test("a close waits for the start the worker gave up, and disconnects it", async (t) => {
  // `close()` cancels the worker, whose own signal ends its wait for the start while the agent's
  // process is still launching: the close must not end, nor `doneClosing` fire (which lets a
  // later session resume the same id), before that process is closed.
  const gate = new AsyncEvent();
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ startGate: gate });
  const session = h.session();
  await session.submit("first");
  await h.until(() => h.clients.length === 1);
  const closing = session.close();
  const closed = finishing(closing);
  try {
    await h.sleep(0.05);
    assert.ok(!closed.done()); // the start is still launching
    assert.ok(!session.doneClosing.isSet);
    // the chat is settled meanwhile: the wait is the close's last step
    await h.until(() => statuses(h).at(-1) === "error", 1.0);
  } finally {
    gate.set(); // a failed check must not leave the close waiting for good
  }
  await closing;
  assert.ok(h.clients[0]?.connected === false); // closed before the close ended
  assert.ok(session.doneClosing.isSet);
});

test("bypass asked while the session closes is not stored", async (t) => {
  const gate = new AsyncEvent();
  const h = memoryHarnessFor(t)({ startGate: gate });
  const session = h.session();
  const wordEnd = outcome(session.setBypass(true));
  await h.until(() => h.clients.length === 1);
  const closing = session.close();
  await h.sleep(0.05);
  gate.set();
  await closing;
  assert.ok((await wordEnd) instanceof SessionClosed);
  assert.equal(thread(h).bypass, null); // never stored
});

test("the status of a session closed meanwhile is not given", async (t) => {
  const gate = new AsyncEvent();
  const h = memoryHarnessFor(t)({ startGate: gate });
  const session = h.session();
  const wordEnd = outcome(session.status());
  await h.until(() => h.clients.length === 1);
  const closing = session.close();
  await h.sleep(0.05);
  gate.set();
  await closing;
  assert.ok((await wordEnd) instanceof SessionClosed); // connected before the close, read after it
  await assert.rejects(session.status(), SessionClosed);
});

test("a closed session starts no client", async (t) => {
  const h = memoryHarnessFor(t)();
  const session = h.session();
  await session.close();
  await assert.rejects(session.ensureConnected(), SessionClosed);
  assert.deepEqual(h.clients, []);
});

test("bypass whose client closes under it says the session closed", async (t) => {
  const h = memoryHarnessFor(t)({});
  const session = h.session();
  const client = await session.ensureConnected();
  (client as FakeAgentSession).setPermissionMode = async () => {
    await session.close();
    throw named("ConnectionError"); // the CLI went away
  };
  await assert.rejects(session.setBypass(true), SessionClosed);
  assert.equal(thread(h).bypass, null); // never stored
});

// The effort level `/effort` sets is stored per thread and passed back on the next connect;
// a Claude Code process with nothing to do for an hour closes itself, and the next message
// rebuilds it.

test("a result reporting an effort change stores it", async (t) => {
  const effortTurn = withResult(
    sdkMessages("usage"),
    "Set effort level to high (this session only): Comprehensive",
    "effort",
  );
  const h = memoryHarnessFor(t)({ turns: [effortTurn] });
  await (await h.session().submit("/effort high")).done.wait();
  assert.equal(thread(h).effort, "high");
});

test("a reply that reads like an effort change stores nothing", async (t) => {
  // The final text of an ordinary turn is the model's, and what the agent read can shape it:
  // only the output of a command that sets the level is read for it.
  const reply = withResult(
    sdkMessages("tools"),
    "Set effort level to low (this session only): Quick",
  );
  const h = memoryHarnessFor(t)({ turns: [reply] });
  const session = h.session(); // opens the thread
  h.state.setEffort(CHANNEL, THREAD, "high"); // the level the owner chose
  await (await session.submit("summarise the page")).done.wait();
  assert.equal(thread(h).effort, "high");
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.ok(lastTurnEnd(h) !== undefined);
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.notEqual(effortShown(h), "low");
});

test("setting effort back to auto stores the default", async (t) => {
  const effortTurn = withResult(
    sdkMessages("usage"),
    "Effort level set to auto (this session only)",
    "effort",
  );
  const h = memoryHarnessFor(t)({ turns: [effortTurn] });
  const session = h.session(); // opens the thread
  h.state.setEffort(CHANNEL, THREAD, "high"); // a level was stored from an earlier turn
  await (await session.submit("/effort auto")).done.wait();
  assert.equal(thread(h).effort, null);
});

test("the turn-end message shows a stored effort at once after a reconnect", async (t) => {
  // A stored `/effort` is sent to Claude Code on every reconnect; the turn-end message must not show
  // "unknown" for the level the daemon itself just asked for, before any turn reports another.
  const h = memoryHarnessFor(t)({});
  h.session();
  h.state.setEffort(CHANNEL, THREAD, "low");
  assert.ok((await h.session().status()).includes("Effort: `low`"));
});

/**
 * The idle delay passes over a session that has nothing to do: it is idle first (a turn's last
 * write has landed), and its timer, which starts on the next turn of the event loop, is
 * running before the sessions' clock moves on.
 */
async function idleDelayPasses(h: Harness, session: ThreadSession, fraction = 1): Promise<void> {
  await h.until(() => session.idle);
  await h.idle();
  await h.clock.advance(IDLE_CLOSE_SECONDS * fraction);
}

test("a goal set before an idle close is still known to the session that replaces it", async (t) => {
  // The agent keeps the goal across the close and the resume, and says nothing of it until its
  // next check (measured 2026-10-20).
  const condition = "the files a1.txt to a20.txt exist";
  const set = event({ type: "goal_changed", goal: { state: "set", condition } });
  const h = memoryHarnessFor(t)({ turns: [[set, ...sdkMessages("tools")]] });
  const session = h.session();
  await (await session.submit("/goal the files a1.txt to a20.txt exist")).done.wait();
  assert.equal(session.goal, condition);
  await idleDelayPasses(h, session);
  await h.until(() => session.closed);
  const replaced = h.session();
  assert.notEqual(replaced, session);
  assert.equal(replaced.goal, condition);
});

test("an idle session closes itself after the delay and posts nothing", async (t) => {
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("hi")).done.wait();
  // `done` is set before the thread status's last write (the end now runs in its own task):
  // let it land, so only the close itself is counted.
  await h.sleep(0.02);
  // Every kind but the thread's agent session: the turn's `active` dropped its entry, and the
  // close's settling of the root rebuilds it and sends `active` again.
  const written = () => JSON.stringify([h.room.written(h.channel), statuses(h)]);
  const before = written(); // the thread's messages and its root's statuses
  assert.ok(replyCount(h) > 0 && statuses(h).length > 0);
  await idleDelayPasses(h, session);
  await h.until(() => h.clients[0]?.connected === false, 1);
  assert.ok(session.closed);
  assert.equal(written(), before); // a silent close
});

test("release closes an idle session silently and refuses one in use", async (t) => {
  const ask = canUseToolCall("Bash", { command: "ls" });
  const h = memoryHarnessFor(
    t,
    {},
    { rootStatus: true },
  )({ turns: [[ask, ...sdkMessages("tools")]] });
  assert.ok(await h.manager.release(CHANNEL, THREAD)); // no live session: the thread is free
  h.manager.free(CHANNEL, THREAD);
  const session = h.session();
  const turn = await session.submit("list the files");
  await h.until(() => pending(h.approvals).length > 0);
  assert.ok(!(await h.manager.release(CHANNEL, THREAD))); // waiting on the owner
  assert.ok(!session.closed && h.clients[0]?.connected === true);
  assert.ok(!h.manager.held(CHANNEL, THREAD)); // refused: nothing is held
  resolve(h, APPROVE);
  await turn.done.wait();
  await h.until(() => session.idle);
  await h.sleep(0.02); // the thread status's last write lands
  const written = () => JSON.stringify([h.room.written(h.channel), statuses(h)]);
  const before = written();
  assert.ok(replyCount(h) > 0 && statuses(h).length > 0);
  assert.ok(await h.manager.release(CHANNEL, THREAD));
  assert.ok(session.closed && session.doneClosing.isSet);
  assert.ok(!h.clients[0]?.connected);
  assert.equal(written(), before); // as silent as the idle close
  // Released, the thread is held: no session is rebuilt from the entry `state.json` still
  // has, so a message sent while its messages are deleted starts nothing.
  assert.ok(h.manager.held(CHANNEL, THREAD));
  assert.notEqual(h.state.thread(CHANNEL, THREAD), null);
  assert.equal(h.manager.get(CHANNEL, THREAD), null);
  assert.equal(h.clients.length, 1);
  h.manager.free(CHANNEL, THREAD);
  assert.ok(!h.manager.held(CHANNEL, THREAD));
  assert.notEqual(h.manager.get(CHANNEL, THREAD), null); // a delete that failed: usable again
});

test("the idle close does not fire while a turn runs", async (t) => {
  const ask = canUseToolCall("Bash", { command: "ls" });
  const h = memoryHarnessFor(t)({ turns: [[ask, ...sdkMessages("tools")]] });
  const session = h.session();
  const turn = await session.submit("list the files");
  await h.until(() => pending(h.approvals).length > 0);
  await h.idle(); // the timer starts on the next turn of the loop
  await h.clock.advance(IDLE_CLOSE_SECONDS); // past the idle delay, still waiting on the owner's decision
  assert.ok(!session.closed && h.clients[0]?.connected === true);
  resolve(h, APPROVE);
  await turn.done.wait();
  await idleDelayPasses(h, session); // idle again: the timer restarted
  await h.until(() => session.closed, 1);
});

test("the idle close waits for a background task", async (t) => {
  const [first, notice, injected] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  assert.ok(session.runningKinds !== ""); // the task outlived its turn
  await h.idle(); // the timer starts on the next turn of the loop
  await h.clock.advance(IDLE_CLOSE_SECONDS); // past the idle delay, the task is still running
  assert.ok(!session.closed && h.clients[0]?.connected === true);
  h.clients[0]?.inject([...notice, ...injected]);
  await h.until(() => session.runningKinds === "");
  await idleDelayPasses(h, session); // idle again once the task ends
  await h.until(() => session.closed, 1);
});

test("the idle close waits for an expected report turn", async (t) => {
  const [first, notice, injected] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  h.clients[0]?.inject(notice); // a report turn is expected; not idle until it arrives
  await h.idle();
  // The idle delay is the longer one, so what is checked is that no idle timer runs during the
  // report's wait.
  assert.equal(inside(session).idleExpiry, null);
  await h.clock.advance(INJECTED_TURN_WAIT - 1);
  assert.ok(!session.closed && h.clients[0]?.connected === true);
  h.clients[0]?.inject(injected);
  await h.until(() => isReport(h.bodies()[0] ?? ""));
  await idleDelayPasses(h, session);
  await h.until(() => session.closed, 1);
});

test("a message after a close gets a rebuilt session never the closed one", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")] });
  const session = h.session();
  h.state.setSession(CHANNEL, THREAD, "prior");
  h.state.setEffort(CHANNEL, THREAD, "high");
  await session.close();
  assert.ok(session.closed);
  const rebuilt = h.manager.get(CHANNEL, THREAD);
  assert.ok(rebuilt !== null && rebuilt !== session);
  const turn = await rebuilt.submit("next");
  await turn.done.wait();
  assert.equal(h.clients.at(-1)?.options.resume, "prior");
  assert.equal(h.clients.at(-1)?.options.effort, "high");
});

test("the next message after an idle close resumes with effort", async (t) => {
  const effortTurn = withResult(
    sdkMessages("usage"),
    "Set effort level to high (this session only): Comprehensive",
    "effort",
  );
  const h = memoryHarnessFor(t)({ turns: [effortTurn] }, { turns: [sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("/effort high")).done.wait();
  await idleDelayPasses(h, session);
  await h.until(() => session.closed, 1);
  const stored = thread(h);
  const rebuilt = h.manager.get(CHANNEL, THREAD);
  assert.ok(rebuilt !== null && rebuilt !== session);
  await (await rebuilt.submit("next")).done.wait();
  assert.equal(h.clients[1]?.options.resume, stored.sessionId);
  assert.equal(h.clients[1]?.options.effort, "high");
});

test("sessions of leaves out a closed session", async (t) => {
  // Closing has started but its disconnect has not ended, so the manager has not evicted it yet.
  const gate = new AsyncEvent();
  const h = memoryHarnessFor(t)({ closeGate: gate });
  const session = h.session();
  await session.ensureConnected();
  assert.deepEqual(h.manager.sessionsOf(CHANNEL), [session]);
  const closing = session.close();
  try {
    await h.sleep(0.05);
    assert.ok(session.closed);
    assert.equal(h.clients[0]?.connected, true); // blocked inside the gated disconnect
    assert.deepEqual(h.manager.sessionsOf(CHANNEL), []);
  } finally {
    gate.set(); // a failed assertion must not leave the close hanging
    await closing;
  }
});

test("a gone session is left out of sessions of", async (t) => {
  // The case Task 2 left open: a resume that finds its session gone stays a closed entry
  // in the manager until something looks it up again; sessionsOf must not show it meanwhile.
  const h = memoryHarnessFor(t)({ startError: gone() });
  const session = h.session();
  h.state.setSession(CHANNEL, THREAD, "gone");
  const turn = await session.submit("hello");
  await turn.done.wait();
  assert.ok(session.closed);
  assert.deepEqual(h.manager.sessionsOf(CHANNEL), []);
});

// Idle close races: the resume race, the routing race, the re-arm points after a word's connect
// and an expired report wait, the effort edge cases and the eviction of a closed session.

test("ensure connected waits for the predecessor s disconnect before resuming", async (t) => {
  // The CLI needs real time to flush and exit after EOF: a rebuild must never resume the same
  // session id while that is still in flight.
  const gate = new AsyncEvent();
  const h = memoryHarnessFor(t)({ closeGate: gate }, { turns: [sdkMessages("tools")] });
  const session = h.session();
  await session.ensureConnected();
  h.state.setSession(CHANNEL, THREAD, "prior");
  const closing = session.close();
  const closingEnd = finishing(closing);
  await h.sleep(0.05); // close() is now blocked inside the gated disconnect
  assert.ok(!closingEnd.done());
  assert.ok(session.closed); // closing has started...
  assert.equal(h.clients[0]?.connected, true); // ...but has not finished
  const rebuilt = h.manager.get(CHANNEL, THREAD);
  assert.ok(rebuilt !== null && rebuilt !== session);
  const connecting = rebuilt.ensureConnected();
  const connectingEnd = finishing(connecting);
  await h.sleep(0.05);
  assert.ok(!connectingEnd.done()); // waiting on the predecessor: no second client started yet
  assert.equal(h.clients.length, 1);
  gate.set();
  await closing;
  await connecting;
  assert.equal(h.clients.length, 2);
  assert.equal(h.clients[1]?.options.resume, "prior");
});

test("close all waits for an idle close already in flight", async (t) => {
  const gate = new AsyncEvent();
  const h = memoryHarnessFor(t)({ closeGate: gate });
  const session = h.session();
  await session.ensureConnected();
  await idleDelayPasses(h, session);
  await h.until(() => session.closed, 1); // the idle close fired and is now in flight
  assert.equal(h.clients[0]?.connected, true); // blocked inside the gated disconnect
  const closingAll = h.manager.closeAll();
  const closingAllEnd = finishing(closingAll);
  await h.sleep(0.05);
  assert.ok(!closingAllEnd.done()); // waits for the in-flight close rather than returning early
  gate.set();
  await closingAll;
  assert.equal(h.clients[0]?.connected, false);
});

test("close all continues past a session whose close raises", async (t) => {
  const h = memoryHarnessFor(t)({}, {});
  const first = h.session(THREAD);
  const second = h.session(OTHER_THREAD);
  await first.ensureConnected();
  await second.ensureConnected();
  // A real `close()` always sets `doneClosing` from its own `finally`, whatever fails.
  (first as { close: ThreadSession["close"] }).close = async () => {
    first.doneClosing.set();
    throw new Error("boom");
  };
  await h.manager.closeAll();
  assert.equal(h.clients[1]?.connected, false); // the second session still closed
  assert.deepEqual(h.manager.sessionsOf(CHANNEL), []);
});

test("a lookup touches the idle timer before any await", async (t) => {
  // The timer armed when the turn ended is close to firing; a lookup (a message arriving) must
  // reset it to a fresh IDLE_CLOSE_SECONDS, synchronously, before any slow step (a download, a
  // chat call) a caller might do on the way to its own submit.
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("hi")).done.wait();
  await idleDelayPasses(h, session, 0.7); // close to the stale timer's own delay, not yet closed
  const lookedUp = h.manager.get(CHANNEL, THREAD);
  assert.equal(lookedUp, session);
  await h.idle(); // the timer starts on the next turn of the loop
  await h.clock.advance(IDLE_CLOSE_SECONDS * 0.7); // past where the STALE timer would have fired
  assert.ok(!session.closed); // the touch gave it a fresh window instead
});

test("a lookup of an idle session still closes it eventually", async (t) => {
  // The touch above resets the clock; it does not disarm it. A lookup with no submit ever
  // following stays a session with nothing to do, and closes on its own new schedule.
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("hi")).done.wait();
  assert.equal(h.manager.get(CHANNEL, THREAD), session);
  await idleDelayPasses(h, session);
  await h.until(() => session.closed, 1);
});

test("submit on a closed session raises session closed", async (t) => {
  const h = memoryHarnessFor(t)({});
  const session = h.session();
  await session.close();
  await assert.rejects(session.submit("hi"), SessionClosed);
});

test("ensure connected arms the idle close too", async (t) => {
  // A daemon word (`/status`, `/help`, `/bypass-permissions`) connects with no turn ever submitted.
  const h = memoryHarnessFor(t)({});
  const session = h.session();
  await session.ensureConnected();
  await idleDelayPasses(h, session);
  await h.until(() => session.closed, 1);
});

test("the idle close arms again when no report turn ever comes", async (t) => {
  const [first, notice] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  h.clients[0]?.inject(notice); // a report turn is expected, but never sent in this test
  await reportTurnNeverCame(h); // INJECTED_TURN_WAIT elapses, then the timer
  await idleDelayPasses(h, session);
  await h.until(() => session.closed, 1);
});

test("a model change with no effort does not clear the stored level", async (t) => {
  const modelTurn = withResult(
    sdkMessages("usage"),
    "Set model to `Sonnet 5` for this session only",
    "model",
  );
  const h = memoryHarnessFor(t)({ turns: [modelTurn] });
  const session = h.session(); // opens the thread
  h.state.setEffort(CHANNEL, THREAD, "high"); // stored from an earlier turn
  await (await session.submit("/model sonnet")).done.wait();
  assert.equal(thread(h).effort, "high"); // unknown, not cleared
});

/** A `/model` command's turn: the CLI's PostModelSwitch hook comes before the result. */
function modelCommandTurn(to: string, text: string): Item[] {
  const hookInput = { ...(sdkJson("post-model-switch-hook") as JsonObject), to_model: to };
  const turn = withResult(sdkMessages("usage"), text, "model");
  return [...turn.slice(0, -1), hookRun(hookInput, "PostModelSwitch"), at(turn, -1)];
}

/** The usage the agent reports, which a test moves as the real agent does after a request. */
function usageNaming(h: Harness, model: () => string): void {
  for (const client of h.clients) {
    client.contextUsage = async () => ({ model: model(), percentage: 7 });
  }
}

test("the turn-end message and status name the model a command switched to, and keep it", async (t) => {
  // After a command the agent's usage still names the model before it (measured 2026-10-16).
  const SONNET = "claude-sonnet-5-5";
  const OPUS = "claude-opus-5-5";
  let reported = SONNET;
  const h = memoryHarnessFor(t)({
    turns: [
      withStopHook(sdkMessages("tools"), sdkJson("stop-hook") as JsonObject),
      modelCommandTurn(OPUS, "Set model to `Opus 5.5` for this session only"),
      withStopHook(sdkMessages("tools"), sdkJson("stop-hook") as JsonObject),
    ],
  });
  const session = h.session();
  await session.ensureConnected();
  usageNaming(h, () => reported);
  await (await session.submit("list the files")).done.wait();
  await h.idle();
  assert.equal(lastTurnEnd(h)?.model, "Sonnet 5.5");
  await (await session.submit("/model opus")).done.wait();
  await h.idle();
  assert.equal(lastTurnEnd(h)?.model, "Opus 5.5", "the turn-end message under the command");
  assert.ok((await session.status()).includes("Model: `Opus 5.5`"));
  reported = OPUS; // the next request goes to the new model
  await (await session.submit("list the files")).done.wait();
  await h.idle();
  assert.equal(lastTurnEnd(h)?.model, "Opus 5.5", "the next model turn keeps it");
  assert.ok((await session.status()).includes("Model: `Opus 5.5`"));
});

test("a switch inside a model turn outlives that turn and goes to the usage at the next", async (t) => {
  // A fallback switches the model mid-turn while the usage still names the one the turn started on.
  const hookInput = {
    ...(sdkJson("post-model-switch-hook") as JsonObject),
    to_model: "claude-opus-5-5",
  };
  const tools = withStopHook(sdkMessages("tools"), sdkJson("stop-hook") as JsonObject);
  const h = memoryHarnessFor(t)({
    turns: [
      [...tools.slice(0, -1), hookRun(hookInput, "PostModelSwitch"), at(tools, -1)],
      withStopHook(sdkMessages("tools"), sdkJson("stop-hook") as JsonObject),
    ],
  });
  const session = h.session();
  await session.ensureConnected();
  usageNaming(h, () => "claude-sonnet-5-5");
  await (await session.submit("list the files")).done.wait();
  await h.idle();
  assert.equal(lastTurnEnd(h)?.model, "Opus 5.5", "the turn-end message after the switching turn");
  await (await session.submit("list the files")).done.wait(); // the usage names another id
  await h.idle();
  assert.equal(lastTurnEnd(h)?.model, "Sonnet 5.5", "the usage speaks alone");
});

test("the turn-end message names the model that answered after a refusal of the session's model", async (t) => {
  // The usage still names the model the turn started on, as after any switch inside a turn.
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("model-refusal-fallback")] });
  const session = h.session();
  await session.ensureConnected();
  usageNaming(h, () => "claude-opus-5-5");
  await (await session.submit("list the files")).done.wait();
  await h.idle();
  assert.equal(lastTurnEnd(h)?.model, "Opus 4.8");
  assert.ok((await session.status()).includes("Model: `Opus 4.8`"));
});

test("with no usage limits the turn-end message ends on the account the agent reported at connect, and status adds its plan", async (t) => {
  const account = { email: "alice@example.com", subscriptionType: "Claude Max" };
  const h = memoryHarnessFor(t, { usage: null })({
    turns: [sdkMessages("tools")],
    info: infoOf({ commands: [], current_permission_mode: "default", account }),
  });
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  await h.idle();
  assert.equal(lastTurnEnd(h)?.account, "alice@example.com");
  assert.ok((await session.status()).includes("Account: `alice@example.com (Claude Max)`"));
});

// The thread's process keeps the account it connected on, while the limits are read for the
// login of the moment (#276).
test("after a login switch between two turns the turn-end message names the account of its limits", async (t) => {
  const account = { email: "alice@example.com", subscriptionType: "Claude Max" };
  const h = memoryHarnessFor(t)({
    turns: [sdkMessages("tools"), sdkMessages("tools")],
    info: infoOf({ commands: [], current_permission_mode: "default", account }),
  });
  h.usageAccount = { name: "alice@example.com", plan: "Claude Max" };
  h.usageResetsAt = Date.now() + 3_600_000; // one read a turn: none at its end
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  await h.idle();
  assert.equal(lastTurnEnd(h)?.account, "alice@example.com");
  h.usageAccount = { name: "bob@example.com", plan: "Claude Pro" };
  h.usage.invalidate();
  await (await session.submit("list them again")).done.wait();
  await h.idle();
  assert.equal(h.usageFetches, 2);
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.equal(lastTurnEnd(h)?.account, "bob@example.com");
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.notEqual(lastTurnEnd(h)?.account, "alice@example.com");
  assert.ok((await session.status()).includes("Account: `bob@example.com (Claude Pro)`"));
});

const REFUSED_LOCAL: SessionEvent = {
  type: "model_refused",
  text: "A fork fell back.",
  originalModel: "claude-opus-5-5",
  fallbackModel: "claude-opus-4-8",
  category: null,
  retracted: false,
};

test("a refusal told while the thread is idle with nothing sent opens no reply", async (t) => {
  // A fork or a side question that falls back (`scope: local`) has no result to end a reply.
  const h = memoryHarnessFor(t)({ turns: [] });
  const session = h.session();
  await session.ensureConnected();
  h.clients[0]?.inject([event(REFUSED_LOCAL)]);
  await h.idle();
  assert.ok(inside(session).client !== null, "the session is connected");
  assert.equal(replyCount(h), 0);
  assert.deepEqual(posted(h), []);
  assert.ok(session.idle);
});

test("a refusal inside the turn of a prompt that was sent is shown", async (t) => {
  const turn = sdkMessages("tools");
  const h = memoryHarnessFor(t)({ turns: [[event(REFUSED_LOCAL), ...turn]] });
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  await h.idle();
  assert.ok(replyCount(h) > 0);
  assert.ok(h.replies().join("\n").includes("A fork fell back."));
});

test("a model turn after a switch gives the turn-end message back to the usage", async (t) => {
  // The id a switch names need not be the one the usage names: once a request has gone to the
  // model, the usage speaks alone and the turn-end message cannot stay on the switch.
  let reported = "claude-sonnet-5-5";
  const h = memoryHarnessFor(t)({
    turns: [
      modelCommandTurn("an-id-the-usage-spells-otherwise", "Set model to `Opus 5.5`"),
      withStopHook(sdkMessages("tools"), sdkJson("stop-hook") as JsonObject),
    ],
  });
  const session = h.session();
  await session.ensureConnected();
  usageNaming(h, () => reported);
  await (await session.submit("/model opus")).done.wait();
  await h.idle();
  assert.equal(lastTurnEnd(h)?.model, "an-id-the-usage-spells-otherwise");
  reported = "claude-opus-5-5";
  await (await session.submit("list the files")).done.wait();
  await h.idle();
  assert.equal(lastTurnEnd(h)?.model, "Opus 5.5");
});

test("a command that names the model already in use leaves the turn-end message on it", async (t) => {
  const h = memoryHarnessFor(t)({
    turns: [
      modelCommandTurn("claude-sonnet-5-5", "Set model to `Sonnet 5.5` for this session only"),
    ],
  });
  const session = h.session();
  await session.ensureConnected();
  usageNaming(h, () => "claude-sonnet-5-5");
  await (await session.submit("/model sonnet")).done.wait();
  await h.idle();
  assert.equal(lastTurnEnd(h)?.model, "Sonnet 5.5");
  assert.ok((await session.status()).includes("Model: `Sonnet 5.5`"));
});

test("a switch of a process that is gone does not outlive it", async (t) => {
  // The process that replaces it resumes the session and its usage names the model it runs.
  const h = memoryHarnessFor(t)({
    turns: [modelCommandTurn("claude-opus-5-5", "Set model to `Opus 5.5`")],
  });
  const session = h.session();
  await session.ensureConnected();
  usageNaming(h, () => "claude-sonnet-5-5");
  await (await session.submit("/model opus")).done.wait();
  await h.idle();
  assert.ok((await session.status()).includes("Model: `Opus 5.5`"));
  h.clients[0]?.inject([END_OF_STREAM]);
  await h.until(() => inside(session).client === null);
  const text = await session.status(); // connects the new process
  assert.equal(h.clients.length, 2);
  assert.ok(text.includes("Model: `Haiku 4.5`"), text); // the fake's own usage
});

test("an unrecognized stored effort is dropped not sent", async (t) => {
  const h = memoryHarnessFor(t)({});
  h.session(); // opens the thread
  h.state.setEffort(CHANNEL, THREAD, "ultra"); // not one of the SDK's EffortLevel values
  await h.session().ensureConnected();
  assert.equal(h.clients[0]?.options.effort, null);
});

test("an idle closed session is evicted even with no further lookup", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("hi")).done.wait();
  await idleDelayPasses(h, session);
  await h.until(() => h.clients[0]?.connected === false, 1);
  const live = (h.manager as unknown as { sessions: Map<string, ThreadSession> }).sessions;
  await h.until(() => !live.has(`${CHANNEL}\n${THREAD}`), 1);
});

test("the idle close does not fire while a plain turn runs", async (t) => {
  // No approval at all this time: just a turn that has not finished yet.
  const h = memoryHarnessFor(t)({ turns: [[]] }); // a turn with no result: stays "sent" forever
  const session = h.session();
  const turn = await session.submit("still working");
  await h.idle();
  await h.clock.advance(IDLE_CLOSE_SECONDS);
  assert.ok(!session.closed);
  assert.ok(!turn.done.isSet);
});

test("drain suppresses the idle close", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("hi")).done.wait();
  session.draining = true;
  await idleDelayPasses(h, session);
  assert.ok(!session.closed);
});

// Close ordering: close() must signal doneClosing even when a step inside it raises, the
// predecessor chain must hold past an unconnected middle generation, submit's own awaits must
// not be closeable under it, and a few more missed re-arm points.

test("close sets done closing even if a step inside it raises", async (t) => {
  const h = memoryHarnessFor(t)({});
  const session = h.session();
  await session.ensureConnected();
  (session as unknown as { stopTaskReplies: () => Promise<void> }).stopTaskReplies = async () => {
    throw new Error("boom");
  };
  await assert.rejects(session.close(), /boom/);
  assert.ok(session.doneClosing.isSet);
  assert.deepEqual(h.manager.sessionsOf(CHANNEL), []); // onClosed still ran too
});

test("close all waits for a predecessor evicted before it but still disconnecting", async (t) => {
  // A (idle-closing, gated) is evicted by a lookup that builds B; B never connects. closeAll
  // only ever sees B in its map, yet must still wait for A's own disconnect to finish.
  const gate = new AsyncEvent();
  const h = memoryHarnessFor(t)({ closeGate: gate });
  const sessionA = h.session();
  await sessionA.ensureConnected();
  const closingA = sessionA.close();
  await h.sleep(0.05); // A is now blocked inside the gated disconnect
  assert.ok(sessionA.closed && h.clients[0]?.connected === true);
  const sessionB = h.manager.get(CHANNEL, THREAD);
  assert.ok(sessionB !== null && sessionB !== sessionA);
  const closingAll = h.manager.closeAll();
  const closingAllEnd = finishing(closingAll);
  await h.sleep(0.05);
  assert.ok(!closingAllEnd.done()); // chained through B, waiting on A's still-gated disconnect
  gate.set();
  await closingA;
  await closingAll;
  assert.equal(h.clients[0]?.connected, false);
});

test("a third generation session waits through an unconnected middle one", async (t) => {
  // A disconnecting (gated); B is built as its replacement but closes before ever connecting
  // (so it never itself waited on A); C must still wait for A, through B's own close().
  const gate = new AsyncEvent();
  const h = memoryHarnessFor(t)({ closeGate: gate }, { turns: [sdkMessages("tools")] });
  const sessionA = h.session();
  await sessionA.ensureConnected();
  h.state.setSession(CHANNEL, THREAD, "prior");
  const closingA = sessionA.close();
  await h.sleep(0.05); // A is now blocked inside the gated disconnect
  assert.ok(sessionA.closed && h.clients[0]?.connected === true);
  const sessionB = h.manager.get(CHANNEL, THREAD);
  assert.ok(sessionB !== null && sessionB !== sessionA);
  const closingB = sessionB.close();
  const closingBEnd = finishing(closingB);
  await h.sleep(0.05);
  assert.ok(!closingBEnd.done()); // B's own close is chained behind A's still-open disconnect
  const sessionC = h.manager.get(CHANNEL, THREAD);
  assert.ok(sessionC !== null && sessionC !== sessionA && sessionC !== sessionB);
  const connectingC = sessionC.ensureConnected();
  const connectingCEnd = finishing(connectingC);
  await h.sleep(0.05);
  assert.ok(!connectingCEnd.done()); // must not resume the same id while A is still exiting
  assert.equal(h.clients.length, 1);
  gate.set();
  await closingA;
  await closingB;
  await connectingC;
  assert.equal(h.clients.length, 2);
  assert.equal(h.clients[1]?.options.resume, "prior");
});

test("the idle close cannot fire during submit s own awaits", async (t) => {
  // Making the reply waits for nothing, so the test holds `sink` as the tests above do.
  // Without the fix, the timer armed at submit's own entry would reset instead of staying
  // cancelled, and fire while `submit` is still awaiting the reply.
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools"), sdkMessages("tools")] });
  const open = new AsyncEvent();
  open.set();
  const held = new AsyncEvent();
  const sinks = gatedSinks(t, [open, held]);
  const session = h.session();
  await (await session.submit("hi")).done.wait();
  await h.idle();
  const again = session.submit("again");
  await h.until(() => sinks.entered === 2);
  await h.idle(); // the timer starts on the next turn of the loop
  await h.clock.advance(IDLE_CLOSE_SECONDS); // longer than the idle delay, inside the submit
  assert.ok(!session.closed);
  held.set();
  const turn = await again;
  await turn.done.wait();
  assert.deepEqual(h.clients[0]?.queries, ["hi", "again"]);
});

test("the crash tail re arms the idle close", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [[...sdkMessages("tools").slice(0, 3), END_OF_STREAM]] });
  const session = h.session();
  await (await session.submit("first")).done.wait();
  await h.until(() => inside(session).client === null, 1); // the reader's crash tail ran
  await h.idle(); // the timer starts on the next turn of the loop
  await h.clock.advance(IDLE_CLOSE_SECONDS);
  await h.until(() => session.closed, 1); // ...and re-armed the timer there
});

test("a failed query re arms the idle close", async (t) => {
  const h = memoryHarnessFor(t)({});
  const session = h.session();
  await session.ensureConnected();
  at(h.clients, 0).send = async () => {
    throw new Error("boom");
  };
  const turn = await session.submit("hi");
  await turn.done.wait();
  await h.idle(); // the timer starts on the next turn of the loop
  await h.clock.advance(IDLE_CLOSE_SECONDS);
  await h.until(() => session.closed, 1);
});

test("a plain turn shows working then done", async (t) => {
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [sdkMessages("tools")] });
  const turn = await h.session().submit("list the files");
  await turn.done.wait();
  // `turn.done` is set (`settle`) before the sweep that checks whether the session is now
  // idle enough for ✅ (both run in `finish`'s own `finally`, in that order).
  await h.until(() => statuses(h).join() === ["working", "done"].join());
});

test("a turn with an approval shows waiting then working again", async (t) => {
  const ask = canUseToolCall("Bash", { command: "ls" });
  const h = memoryHarnessFor(
    t,
    {},
    { rootStatus: true },
  )({ turns: [[ask, ...sdkMessages("tools")]] });
  const turn = await h.session().submit("list the files");
  await h.until(() => pending(h.approvals).length > 0);
  assert.deepEqual(statuses(h), ["working", "waiting"]);
  resolve(h, APPROVE);
  await turn.done.wait();
  const expected = ["working", "waiting", "working", "done"];
  await h.until(() => statuses(h).join() === expected.join());
});

test("a background task outliving the turn stays working until its report closes", async (t) => {
  const [first, notice, injected] = splitBackground();
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [first] });
  await (await h.session().submit("start it")).done.wait();
  // The turn itself ended, but the task it started still runs: no ✅ yet.
  assert.deepEqual(statuses(h), ["working"]);
  h.clients[0]?.inject([...notice, ...injected]);
  await h.until(() => isReport(h.bodies()[0] ?? ""));
  await h.sleep(0.05);
  assert.deepEqual(statuses(h), ["working", "done"]);
});

test("a failed turn shows error", async (t) => {
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({});
  const session = h.session();
  await session.ensureConnected();
  at(h.clients, 0).send = async () => {
    throw new Error("boom");
  };
  const turn = await session.submit("hi");
  await turn.done.wait();
  assert.deepEqual(statuses(h), ["working", "error"]);
});

test("quick turn after stop ends on working", async (t) => {
  // `StatusReaction.current` only updates once its own `reactions.add` returns.
  // A quick turn right after a stop can end (and try to react working, then done) before
  // that slow round trip lands, so gating on `current` alone missed the standing ❌ and let
  // an already-in-flight ⏳ add stick with nothing left to ever remove it.
  const h = memoryHarnessFor(
    t,
    {},
    { rootStatus: true },
  )({
    turns: [
      [canUseToolCall("Bash", { command: "rm -rf build" }), ...sdkMessages("interrupt")],
      sdkMessages("tools"),
    ],
  });
  const session = h.session();
  const turn = await session.submit("clean");
  await h.until(() => pending(h.approvals).length > 0);
  assert.equal(await session.stop(), true);
  await turn.done.wait();
  await h.until(() => statuses(h).at(-1) === "done");
  const quick = await session.submit("quick");
  await quick.done.wait();
  await h.until(() => statuses(h).at(-1) === "done");
  // The stop's own end, then the quick turn's working and done: the root ends on done.
  assert.deepEqual(statuses(h).slice(-3), ["done", "working", "done"]);
});

test("a gone session shows error", async (t) => {
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ startError: gone() });
  h.session(); // opens the thread
  h.state.setSession(CHANNEL, THREAD, "gone");
  const turn = await h.session().submit("hello");
  await turn.done.wait();
  assert.equal(statuses(h).at(-1), "error");
});

test("a drain that cuts a busy session shows error", async (t) => {
  const running = sdkMessages("tools").slice(0, -1);
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [running] });
  const turn = await h.session().submit("first");
  await h.until(() => h.clients.length > 0 && h.clients[0]?.queries.join() === "first");
  const drain = startDrain(h);
  await polled(h);
  drain.cut.abort();
  await drainEnds(h, drain);
  assert.ok(!turn.done.isSet); // not settled by the drain itself
  await h.manager.closeAll(); // the shutdown that follows a cut-short drain
  assert.equal(statuses(h).at(-1), "error");
});

test("work drain path leaves hourglass", async (t) => {
  // `work`'s own draining branch dropped a taken turn's prompt with a `fail` that
  // reacted to nothing at all: the ⏳ (or ✅, once the session read idle) a submit had already
  // shown stood as if that turn had gone through, though it never did.
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("first")).done.wait();
  const free = await inside(session).connectLock.acquire(); // the worker waits for the process
  const second = await session.submit("second");
  await h.until(() => inside(session).taken !== null);
  session.draining = true;
  free();
  await second.done.wait();
  await session.close();
  await session.doneClosing.wait();
  assert.equal(statuses(h).at(-1), "error"); // the hourglass is not what stands on the root
});

test("close leaves no list when an owner message sits below the reply that held it", async (t) => {
  // `/status` under the reply that holds the list: the owner's message seals the holder, and
  // taking the list off it must still be written before the process ends.
  const [first] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first, sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await (await session.submit("next")).done.wait();
  await h.until(() => runningTitle(replyTexts(h).at(-1)) === "1 shell still running");
  await session.status();
  await session.close();
  await session.doneClosing.wait();
  assert.ok(replyTexts(h).every((text) => runningTitle(text) === null));
});

test("close leaves no list on the reply that held it", async (t) => {
  // A shutdown's own event loop iteration ends right after `close()` returns, so a change that
  // only debounced never gets to run: the close settles the replies the session tracks, and the
  // list that the close empties must have left the reply it was drawn on.
  const [first] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first, sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await (await session.submit("next")).done.wait();
  await h.until(() => runningTitle(replyTexts(h).at(-1)) === "1 shell still running");
  await session.close();
  await session.doneClosing.wait();
  assert.ok(replyTexts(h).every((text) => runningTitle(text) === null));
});
test("a top level status word gets no reaction", async (t) => {
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({});
  await h.session().status();
  assert.deepEqual(statuses(h), []);
});

test("owner query crossing a task notification is answered once with no error", async (t) => {
  // `settle`: the turn's start guessed Claude Code's own report (`injectedExpected`), but
  // the result says a person asked it after all, with the owner's own turn still in `sent`
  // to redirect it to. The turn itself succeeded: no ❌, and its answer, already in the
  // misrouted reply, is that reply's own: the owner turn's own reply is never written.
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [] });
  const session = h.session();
  const owner = await session.submit("what happened");
  await h.until(() => h.clients.length > 0 && h.clients[0]?.queries.join() === "what happened");
  inside(session).injectedExpected = true; // Claude Code's own report was also expected right now
  h.clients[0]?.inject(sdkMessages("tools")); // the result: a genuine human turn after all
  await owner.done.wait();
  await h.sleep(0.1);
  assert.deepEqual(statuses(h), ["working"]); // no ❌: this turn actually succeeded
  assert.equal(replyCount(h), 1);
  assert.deepEqual(posted(h), []);
  assert.ok(noStreamOpen(h), "the reply ended once");
});

test("an abandon s error stands through a later unreported expiry", async (t) => {
  // `expireUnreported`'s own tail used to call `reactDoneIfIdle` unconditionally,
  // flipping a standing ❌ (here, `abandon({error: true})`, a crashed CLI) back to ✅ once the
  // session reads idle again, even though no new work ever started.
  const [first, notice] = splitBackground();
  const ended = notice.filter((item) => !isSystem(item, "task_notification"));
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  h.clients[0]?.inject(ended); // the task's terminal update, no notification yet: unreported
  await h.idle();
  assert.ok(inside(session).unreported.size > 0); // `expireUnreported`'s own timer is now scheduled
  h.clients[0]?.inject([END_OF_STREAM]); // the CLI process is gone
  await h.until(() => inside(session).client === null);
  assert.equal(statuses(h).at(-1), "error");
  await reportTurnNeverCame(h); // past INJECTED_TURN_WAIT: the expiry timer has now fired
  assert.equal(statuses(h).at(-1), "error");
});

test("a dropped queued turn with a running task gets a note and no reply", async (t) => {
  // A restart drain drops the queued turn while a background task still runs (drain lets it
  // keep running): the message gets no reply of its own; no turn runs, so one note names it.
  const [first] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  // Queued, and dropped before the worker takes it. `submit` queues in its synchronous part, and
  // awaiting it first would let the worker take the turn meanwhile.
  const queuing = session.submit("next");
  const dropping = session.dropQueued({ error: true });
  const second = await queuing;
  await dropping;
  await second.done.wait();
  assert.equal(replyCount(h), 1); // the running reply is the only one
  const [note, ...more] = posted(h);
  assert.equal(more.length, 0);
  assert.ok(
    String(note).includes(texts.fill(texts.NOT_SENT_ONE, { because: texts.BECAUSE_RESTARTED })),
  );
});

test("closing a session with only a running task left shows error", async (t) => {
  // `busy` (active or sent turns) misses a task that outlived its own turn: `close()` must
  // still react ❌ for cutting it short, or the ⏳ from the turn that started it never clears.
  const [first] = splitBackground();
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  assert.deepEqual(statuses(h), ["working"]); // the task still runs: no ✅ yet
  assert.equal(session.busy, false); // the bug: `busy` alone would miss the running task
  await session.close();
  assert.deepEqual(statuses(h), ["working", "error"]);
});

test("a turn that finishes after a restart drain dropped a queued one ends on done", async (t) => {
  // A restart drain drops a queued turn (❌) while the running turn waits on an approval the
  // owner can still answer; the answer shows ⏳ again, and when that turn ends the root reads
  // ✅: the ❌ stood only until the next state was asked for.
  const ask = canUseToolCall("Bash", { command: "ls" });
  const messages = sdkMessages("tools");
  const h = memoryHarnessFor(
    t,
    {},
    { rootStatus: true },
  )({ turns: [[...messages.slice(0, 13), ask, ...messages.slice(13)]] });
  const session = h.session();
  const first = await session.submit("first");
  await h.until(() => pending(h.approvals).length > 0);
  const free = await inside(session).connectLock.acquire(); // the worker waits for the process
  const second = await session.submit("second");
  await h.until(() => inside(session).taken !== null);
  const drain = startDrain(h);
  free();
  await second.done.wait();
  resolve(h, APPROVE);
  await first.done.wait();
  await drainEnds(h, drain);
  await h.manager.closeAll();
  await h.sleep(0.2);
  assert.ok(statuses(h).includes("error"));
  assert.equal(statuses(h).at(-1), "done");
});

test("a close right after a turn ends leaves done alone on the root", async (t) => {
  // the session reads idle while its reader is still between the two calls that
  // move ⏳ to ✅. A restart's drain closes it there, and the close cancels the reader.
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [sdkMessages("tools")] });
  const session = h.session();
  await session.submit("list the files");
  await h.until(() => statuses(h).includes("done") && session.restartReady);
  const closing = session.close();
  await h.idle();
  await closing;
  await h.idle();
  // The root went from working to done, and the close left it there: no error, no clearing.
  assert.deepEqual(statuses(h), ["working", "done"]);
  assert.deepEqual(h.room.calls("clearStatus"), []);
});

// --- The same-folder hold's reactions ---

test("hold end reacts from the thread s history after a client reset", async (t) => {
  // `client === null` alone is not "brand-new thread": an idle close or a restart evicts the
  // object and hands the thread a fresh one on its next lookup, `client` reset but its
  // history (a stored session id) intact.
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  assert.notEqual(thread(h).sessionId, null);
  inside(session).client = null; // what an idle close or a restart hands the thread's next lookup
  session.holdStart();
  await h.idle(); // let the WAITING reaction's fire-and-forget task run
  await session.holdEnd({ continued: false });
  await h.until(() => statuses(h).at(-1) === "done");
});

test("hold end clears the reaction for a thread that never ran", async (t) => {
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({});
  const session = h.session();
  assert.equal(thread(h).sessionId, null);
  session.holdStart();
  await h.until(() => statuses(h).at(-1) === "waiting");
  await session.holdEnd({ continued: false });
  await h.until(() => h.room.calls("clearStatus").length > 0);
});

test("hold keeps a standing error and cancel restores it", async (t) => {
  // `holdStart`'s own WAITING reaction must not reset `errorStanding` (it did, through
  // `react`), or Cancel right after turns a standing ❌ back into ✅: a hold is not new work.
  // The CLI process is gone in the middle of the turn: `abandon({error: true})`. One lost while
  // the session is idle leaves no cross.
  const h = memoryHarnessFor(
    t,
    {},
    { rootStatus: true },
  )({ turns: [[...sdkMessages("tools").slice(0, 21), END_OF_STREAM]] });
  const session = h.session();
  await (await session.submit("go")).done.wait();
  await h.until(() => inside(session).client === null);
  await h.until(() => statuses(h).at(-1) === "error");
  session.holdStart();
  assert.equal(inside(session).errorStanding, true); // not reset by the WAITING reaction
  await h.idle();
  await session.holdEnd({ continued: false });
  await h.until(() => statuses(h).at(-1) === "error"); // Cancel restores it, not ✅
  await h.idle();
  assert.equal(statuses(h).at(-1), "error");
});

test("cancel while another approval is open shows waiting not working", async (t) => {
  // holdEnd's not-idle branch reacted WORKING unconditionally; a parallel approval this
  // thread still holds must keep showing ✋, not ⏳ (`reactWaitingOrWorking`).
  const h = memoryHarnessFor(
    t,
    {},
    { rootStatus: true },
  )({
    turns: [[canUseToolCall("Bash", { command: "ls" }), ...sdkMessages("tools")]],
  });
  const session = h.session();
  const turn = await session.submit("list the files");
  await h.until(() => pending(h.approvals).length > 0);
  assert.ok(session.waitingForOwner); // the approval is open
  session.holdStart();
  await h.idle();
  await session.holdEnd({ continued: false });
  await h.idle();
  assert.equal(statuses(h).at(-1), "waiting"); // not WORKING: the approval is still open
  resolve(h, APPROVE);
  await turn.done.wait();
});

test("working in does not resolve a path on every lookup", async (t) => {
  // `workingIn` resolves no path on a message: each session's folder is resolved once, at
  // construction. The `lstatSync` that `resolvePath` walks with is replaced and the built-ins'
  // ES bindings are synced to it. The test first checks that this does stop `resolvePath`.
  const h = memoryHarnessFor(t)({
    turns: [[canUseToolCall("Bash", { command: "ls" }), ...sdkMessages("tools")]],
  });
  const first = h.session(THREAD);
  const second = h.session(OTHER_THREAD);
  await first.submit("clean");
  await h.until(() => pending(h.approvals).length > 0); // first is genuinely busy now
  // Typed as a constant, and a plain property of the module object at run time.
  const patched = fs as { lstatSync: typeof fs.lstatSync };
  const real = fs.lstatSync;
  patched.lstatSync = (() => {
    throw new Error("workingIn must not resolve a path on every lookup");
  }) as typeof fs.lstatSync;
  syncBuiltinESMExports();
  try {
    assert.throws(() => resolvePath(h.tmpPath), /must not resolve/);
    assert.equal(h.manager.workingIn({ besides: second }), first);
  } finally {
    patched.lstatSync = real;
    syncBuiltinESMExports();
  }
  resolve(h, APPROVE);
});

test("the manager names the threads with a live session", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")] });
  assert.deepEqual(h.manager.liveThreads(), []);
  const session = h.session();
  assert.deepEqual(h.manager.liveThreads(), [{ channel: CHANNEL, thread: THREAD }]);
  await session.close();
  assert.deepEqual(h.manager.liveThreads(), []); // a closed one is no longer in the way
});

test("a stop says what it waits for in a message where the chat refuses a status", async (t) => {
  // The token cannot set a thread status: the chat refused the first call, and the flag that
  // says so is the process's.
  const [first] = splitBackground();
  const h = memoryHarnessFor(
    t,
    {},
    { activityLine: true, activityRefused: true },
  )({ turns: [first] });
  await (await h.session().submit("start it")).done.wait();
  const drain = startDrain(h);
  await polled(h);
  await polled(h);
  assert.ok(!drain.done());
  assert.deepEqual(posted(h), [texts.fill(texts.RESTART_WAITS_MESSAGE, { counts: "1 shell" })]); // once, however long
  drain.cut.abort();
  await drain.promise;
});

test("a stop says what it waits for in a message where the chat draws no activity line", async (t) => {
  const [first] = splitBackground();
  const h = memoryHarnessFor(t, { chatCapabilities: { activityLine: false } })({ turns: [first] });
  await (await h.session().submit("start it")).done.wait();
  const drain = startDrain(h);
  await polled(h);
  await polled(h);
  assert.ok(!drain.done());
  assert.deepEqual(posted(h), [texts.fill(texts.RESTART_WAITS_MESSAGE, { counts: "1 shell" })]); // once, however long
  drain.cut.abort();
  await drain.promise;
});

test("the message that says what a stop waits for is withdrawn when the sessions close", async (t) => {
  const [first] = splitBackground();
  const h = memoryHarnessFor(t, { chatCapabilities: { activityLine: false } })({ turns: [first] });
  await (await h.session().submit("start it")).done.wait();
  const drain = startDrain(h);
  await polled(h);
  assert.deepEqual(posted(h), [texts.fill(texts.RESTART_WAITS_MESSAGE, { counts: "1 shell" })]);
  const session = h.session();
  assert.ok(await session.stop()); // the task ends: the drain does too
  await drainEnds(h, drain);
  assert.deepEqual(posted(h), [texts.fill(texts.RESTART_WAITS_MESSAGE, { counts: "1 shell" })]); // the drain leaves it
  await h.manager.closeAll();
  assert.deepEqual(posted(h), []); // the stop withdrew it, as it no longer holds
});

test("the message of a stop cut short by a second signal is withdrawn as well", async (t) => {
  const [first] = splitBackground();
  const h = memoryHarnessFor(
    t,
    {},
    { activityLine: true, activityRefused: true },
  )({
    turns: [first],
  });
  await (await h.session().submit("start it")).done.wait();
  const drain = startDrain(h);
  await polled(h);
  await polled(h);
  assert.deepEqual(posted(h), [texts.fill(texts.RESTART_WAITS_MESSAGE, { counts: "1 shell" })]);
  drain.cut.abort(); // the second signal: no wait for the task
  await drain.promise;
  await h.manager.closeAll();
  assert.deepEqual(posted(h), []);
});

test("a stop posts nothing where the activity line draws the wait", async (t) => {
  const [first] = splitBackground();
  const h = memoryHarnessFor(t, {}, { activityLine: true })({ turns: [first] });
  await (await h.session().submit("start it")).done.wait();
  const drain = startDrain(h);
  await polled(h);
  assert.ok(!drain.done());
  assert.deepEqual(posted(h), []);
  drain.cut.abort();
  await drain.promise;
});

test("a post outside the session sets its thread status again", async (t) => {
  const h = memoryHarnessFor(t, {}, { activityLine: true })({}); // a turn that never answers: working shows
  const session = h.session();
  await session.submit("hello");
  await h.until(() => h.room.calls("showActivity").length > 0);
  await h.idle();
  // The chat is told, by `written`, that something was posted below the activity line it drew.
  const thread = (session as unknown as { thread: { written(): void } }).thread;
  const told = t.mock.method(thread, "written");
  h.manager.wrote(CHANNEL, "thread-9"); // no live session there: nothing to tell
  assert.equal(told.mock.callCount(), 0);
  h.manager.wrote(CHANNEL, THREAD);
  assert.equal(told.mock.callCount(), 1);
});

test("the commands a subagent runs arm no wait for a report turn", async (t) => {
  // subagent-nested-command.jsonl: each long command the agent runs gets a task of its own on
  // the main stream, started by a call that has a parent. Claude Code reports it to the agent,
  // so no turn follows it.
  const waits = expectedTurns(t);
  const warnings = logged(t, "warning");
  const [first, work, , ends] = splitNestedCommand();
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  const agentTasks = [...inside(session).taskReplies.keys()];
  assert.equal(agentTasks.length, 1);
  h.clients[0]?.inject(work.slice(0, at(ends, 1) + 1));
  await reportTurnNeverCame(h); // longer than the wait: nothing was armed to fire in it
  assert.ok(waits.entered === 0 && inside(session).expiry === null);
  assert.ok(inside(session).settled.isSet && !inside(session).injectedExpected);
  assert.ok(!warnings.some((line) => line.includes("no turn followed a task notification")));
  assert.deepEqual([...inside(session).tasks.keys()], agentTasks);
  assert.deepEqual([...inside(session).taskReplies.keys()], agentTasks);
  assert.ok(
    inside(session).ended.length === 0 &&
      inside(session).unreported.size === 0 &&
      inside(session).held.length === 0,
  );
});

test("an owner prompt is not held while a subagent s command ends", async (t) => {
  const [first, work, , ends] = splitNestedCommand();
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  h.clients[0]?.inject(work.slice(0, at(ends, 0) + 1));
  await h.sleep(0.05);
  await session.submit("and now?");
  // INJECTED_TURN_WAIT is the production 30 s and the sessions' clock stays put: a held prompt
  // would not reach the client here
  await h.until(() => h.clients[0]?.queries.join("\n") === "start it\nand now?", 1.0);
});

test("a subagent s commands have no card and no end line in the report, its own end has", async (t) => {
  const waits = expectedTurns(t);
  const [first, work, report] = splitNestedCommand();
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  h.clients[0]?.inject(work);
  h.clients[0]?.inject(report);
  await h.until(() => session.idle && statuses(h).at(-1) === "done", 3.0);
  assert.equal(waits.entered, 1); // the agent's own notification
  const bodies = h.bodies(); // The report renders into the reply that started the agent
  assert.equal(bodies.length, 1); // and its ending is in the reply
  const body = at(bodies, 0);
  assert.equal(body.split("✓ Agent ").length - 1, 1, body); // the agent's own end line, only
  assert.ok(!body.includes("Background command"), body);
  // The agent runs in the background: its line stays, and its commands have none.
  assert.equal(body.split("Running in background").length - 1, 0);
  assert.equal(toolCards(cardsOf(h)).length, 1);
  assert.ok(noStreamOpen(h));
});

test("a subagent s command whose reply is not tracked is held as before", async (t) => {
  // A restart or an idle close dropped the reply that holds the agent's call: the session cannot
  // tell the command's task is nested, and treats it as any task of no known reply (held, and a
  // report turn expected). Ignoring it instead would drop a top-level task of an unknown call.
  const waits = expectedTurns(t);
  const [first, work, , ends] = splitNestedCommand();
  const h = memoryHarnessFor(t)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  inside(session).taskReplies.clear();
  const nested = recordOf(at(work, at(ends, 0)))?.task_id; // the frames of the first command's task alone
  h.clients[0]?.inject(
    work.slice(0, at(ends, 0) + 1).filter((item) => recordOf(item)?.task_id === nested),
  );
  await h.until(() => waits.entered === 1);
  assert.ok(
    inside(session).held.some((event) => (event as { type: string }).type === "task_ended"),
  );
});

test("a subagent s command that outlives its call is a running shell", async (t) => {
  // subagent-nested-background.jsonl: the command runs in the background of a subagent that
  // ends (and reports) before it does; its own end follows the report turn.
  const [first] = splitNestedBackground();
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [first] });
  const session = h.session();
  const [command] = await nestedBackgroundRunning(h, session);
  await h.until(() => inside(session).taskReplies.has(command) && inside(session).active === null);
  await h.sleep(0.1);
  assert.ok(
    session.runningKinds === "1 shell" && inside(session).runningTaskIds().includes(command),
  );
  assert.ok(!session.idle && !session.restartReady);
  assert.equal(statuses(h).at(-1), "working"); // the first report turn did not end it
  const drain = startDrain(h);
  await polled(h);
  assert.ok(!drain.done()); // a drain waits for the command
  drain.cut.abort();
  await drain.promise;
  assert.equal(await session.stop(), true);
  assert.deepEqual(h.clients[0]?.stoppedTasks, []); // the process is closed instead
  assert.equal(h.clients[0]?.connected, false);
  assert.equal(session.runningKinds, "");
});

test("a background subagent s api error is the reason in its end line", async (t) => {
  // subagent-api-error.jsonl: a background subagent whose requests all fail,
  // after the main turn's result; then Claude Code's report turn.
  const [first, later] = splitTurns(sdkMessages("subagent-api-error")) as [Item[], Item[]];
  const failed = later.filter((item) => isSystem(item, "task_notification"));
  assert.equal(failed.length, 1);
  assert.equal(recordOf(at(failed, 0))?.status, "failed");
  const reason = "Agent terminated early due to an API error: API Error: 529";
  assert.ok(String(recordOf(at(failed, 0))?.summary).startsWith(reason));
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [first] });
  const session = h.session();
  const log = captureLog();
  try {
    await (await session.submit("start it")).done.wait();
    h.clients[0]?.inject(later);
    await h.until(() => statuses(h).at(-1) === "done" && session.idle);
  } finally {
    log.stop();
  }
  assert.equal(replyCount(h), 1);
  const text = at(replyTexts(h), 0);
  // The terminal's line: the task's end, then why. The subagent's own message is no line of the
  // reply, as no other text of a subagent is, and the agent's line closes in error.
  const lines = text.split("\n");
  assert.equal(lines.filter((line) => line.includes("API Error")).length, 1);
  assert.ok(lines.some((line) => line.startsWith(`✗ Agent "Synthetic subtask" failed: ${reason}`)));
  assert.deepEqual(toolCards(cardsOf(h)), [{ status: "error", title: "Agent: Synthetic subtask" }]);
  assert.ok(!statuses(h).includes("error")); // the main turn and its report both succeeded
  assert.deepEqual(
    log.entries
      .filter(
        (entry) => entry.level === "WARNING" && !entry.message.includes("agents.sessions.rename"),
      )
      .map((entry) => entry.message),
    [`Claude Code reported a subagent's error in ${CHANNEL}/${THREAD}: server_error`],
  );
});

test("a foreground subagent s api error shows on its card", async (t) => {
  // subagent-api-error-foreground.jsonl (CLI 2.1.286): the Agent call is asked to run in the
  // foreground. No message with `error` is forwarded then: the task is notified as failed and
  // the call's result, an error, says why.
  const messages = sdkMessages("subagent-api-error-foreground");
  assert.ok(!messages.some((item) => isRecord(item, "assistant") && recordOf(item)?.error));
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [messages] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await h.until(() => statuses(h).at(-1) === "done");
  const card = at(taskUpdates(h), -1);
  // A failed call of a tool the fold has no count for keeps a card of its own, with the error
  // in its output.
  assert.equal(card.status, "error");
  assert.ok(
    String(card.output).includes("Agent terminated early due to an API error: API Error: 529"),
  );
  // The agent's end is a line like a background agent's (its time, its calls and the reason), and
  // no error message of its own is forwarded as text.
  const said = h.room.calls("text").map((call) => String(call.args[0]));
  const ends = said.filter((text) => text.includes("✗ Agent "));
  assert.equal(ends.length, 1, said.join("|"));
  assert.ok(said.every((text) => text.includes("✗ Agent ") || !text.includes("API Error")));
});

test("a reply s end that brings no checkmark logs what held it", async (t) => {
  // a root left on ⏳ could not be traced, since the check returned in silence.
  const [first] = splitBackground();
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [first] });
  const log = captureLog();
  try {
    await (await h.session().submit("start it")).done.wait();
    await h.sleep(0.1);
  } finally {
    log.stop();
  }
  const held = log.entries
    .map((entry) => entry.message)
    .filter((line) => line.includes("no done status set"));
  assert.ok(held.length > 0 && held.every((line) => line.includes("running=1 shell"))); // the command still runs
  assert.equal(statuses(h).at(-1), "working");
});

test("the reply is not ended while its turn is still active", async (t) => {
  const [head, commandEnd, tail] = nestedBackgroundEndingMidTurn();
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [[...head, ...commandEnd]] });
  const session = h.session();
  const turn = await session.submit("start it");
  await h.until(() => replyCount(h) > 0);
  await h.sleep(0.2);
  // The turn has no result yet: the end of the subagent's command may not end its reply.
  assert.ok(inside(session).active !== null && !turn.done.isSet);
  assert.ok(!noStreamOpen(h), "the reply is still open");

  h.clients[0]?.inject(tail);
  await turn.done.wait();
  await h.until(() => statuses(h).at(-1) === "done");
  await h.idle();
  // Ended once, by its own turn; the turn-end message follows once the session has ended.
  assert.ok(noStreamOpen(h));
  assert.deepEqual(turnEnds(h), [true]);
});

test("a recorded turn that outlives its subagent s command ends once, then shows its turn-end message", async (t) => {
  // subagent-nested-background-mid-turn.jsonl, in the order the CLI sent it: the
  // command a subagent left running ends, and is notified, while the owner's turn still runs
  // a foreground command of its own; the agent then ends a second time and a report follows.
  const [first, later] = splitTurns(sdkMessages("subagent-nested-background-mid-turn")) as [
    Item[],
    Item[],
  ];
  const result = first.findIndex(isResult);
  const endedMidTurn = first
    .slice(0, result)
    .filter((item) => isSystem(item, "task_notification") && recordOf(item)?.status === "completed")
    .map((item) => recordOf(item)?.task_id);
  assert.equal(endedMidTurn.length, 3); // the agent, its command, the turn's own command
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await h.until(() => statuses(h).at(-1) === "done");
  await h.idle();
  assert.deepEqual(turnEnds(h), [true]); // the session ended: its turn-end message
  assert.ok(noStreamOpen(h)); // at the turn's end, not before
  assert.deepEqual(posted(h), []); // no closing message of its own

  h.clients[0]?.inject(later); // the agent's second end, then Claude Code's report turn
  await h.until(() => replyCount(h) === 2 && noStreamOpen(h));
  await h.until(() => statuses(h).at(-1) === "done" && session.idle);
  await h.idle();
  // Each end of the session drew its turn-end message.
  assert.deepEqual(turnEnds(h), [true, true]);
  assert.deepEqual(posted(h), []);
});

test("a subagent s command and the agent s second end close the reply as before", async (t) => {
  const [first] = splitNestedBackground();
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [first] });
  const session = h.session();
  const [command, tail, reportTwo] = await nestedBackgroundRunning(h, session);
  await h.until(() => inside(session).taskReplies.has(command) && inside(session).active === null);
  h.clients[0]?.inject(tail);
  h.clients[0]?.inject(reportTwo);
  await h.until(() => session.idle && statuses(h).at(-1) === "done", 3.0);
  assert.ok(session.runningKinds === "" && inside(session).runningTaskIds().length === 0);
  assert.equal(inside(session).unlanded.size, 0);
  assert.ok(noStreamOpen(h));
  // The agent that started the command has its line, closed; the command, left running, has none.
  assert.deepEqual(toolCards(cardsOf(h)), [
    { status: "complete", title: "Agent: Launch background sleep command" },
  ]);
  assert.equal(replyCount(h), 1); // every report rendered into the reply that began it
  // The command's end is told to the subagent, which reports it: the terminal prints no line
  // for it in the conversation (captured 2026-10-14), only the agent's own ends.
  const body = h.bodies().join("\n");
  assert.ok(!body.includes("Background command"), body);
  assert.equal(body.split("✓ Agent ").length - 1, 2); // one line for each of the agent's ends
});

test("a command a continued subagent starts after a restart gets no end line either", async (t) => {
  // subagent-resume-after-restart.jsonl (CLI 2.1.300): a new process resumes the
  // session and continues a background subagent with `SendMessage`. The subagent's own records
  // name the `Agent` call of the process before, which this one never saw; the command's
  // `task_started` names the subagent's task as its parent.
  const m = sdkMessages("subagent-resume-after-restart");
  const first = m.findIndex(isResult);
  const h = memoryHarnessFor(t, {}, { rootStatus: true })({ turns: [m.slice(0, first + 1)] });
  const session = h.session();
  await (await session.submit("continue the agent")).done.wait();
  h.clients[0]?.inject(m.slice(first + 1));
  await h.until(() => session.idle && statuses(h).at(-1) === "done", 3.0);
  const body = h.bodies().join("\n");
  assert.ok(!body.includes("Background command"), body);
  // The first end comes while the subagent's command still runs: it waits on its own work.
  assert.equal(body.split("is waiting on its own background work").length - 1, 1, body);
  assert.equal(body.split("✓ Agent ").length - 1, 1, body); // its final end, as a line
});

test("a posted and a removed request are logged by id and age only", async (t) => {
  // Issue #1: the push of a request is matched to its timing from the log.
  const recorded = recordedQuestion();
  const ask = canUseToolCall("Bash", { command: "SECRET-COMMAND-TEXT" });
  const question = canUseToolCall(recorded.toolName, recorded.input, "toolu_fake_2");
  const h = memoryHarnessFor(t)({ turns: [[ask, question, ...sdkMessages("tools")]] });
  const log = captureLog();
  let turn: Awaited<ReturnType<ThreadSession["submit"]>>;
  let approvalTs: string | undefined;
  let questionTs: string | undefined;
  try {
    const session = h.session();
    turn = await session.submit("SECRET-PROMPT-CONTENT");
    await h.until(() => pending(h.approvals).length > 0);
    approvalTs = h.room.requests().at(-1)?.message;
    resolve(h, APPROVE);
    await h.until(() => pending(h.approvals).length > 0);
    questionTs = h.room.requests().at(-1)?.message;
    assert.equal(await session.stop(), true);
    await session.stopLanded();
    await turn.done.wait();
    await h.until(() => h.room.message(String(questionTs)) === null);
  } finally {
    log.stop();
  }
  assert.ok(approvalTs !== undefined && questionTs !== undefined);
  assert.equal(h.room.message(questionTs), null, "the question request was withdrawn");
  assert.ok(log.entries.length > 0, "the daemon logged while the requests came and went");
  const lines = log.entries.map((entry) => entry.message);
  assert.ok(
    lines.includes(`posted an approval request in ${CHANNEL}/${THREAD}: message ${approvalTs}`),
  );
  assert.ok(
    lines.includes(`posted a question request in ${CHANNEL}/${THREAD}: message ${questionTs}`),
  );
  const everything = log.entries.map((entry) => entry.message).join("\n");
  assert.ok(!everything.includes("SECRET-PROMPT-CONTENT"));
  assert.ok(!everything.includes("SECRET-COMMAND-TEXT"));
});

test("the turn-end message and status name the advisor the settings set, by the agent's list", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")], advisor: () => "opus" });
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  await h.idle();
  assert.equal(lastTurnEnd(h)?.advisor, "Opus 5.5");
  assert.ok((await session.status()).includes("Advisor: `Opus 5.5`"));
});

test("with no advisor set the turn-end message and status name none", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")] });
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  await h.idle();
  assert.equal(lastTurnEnd(h)?.advisor, null);
  assert.ok(!(await session.status()).includes("Advisor"));
});

test("the advisor is read again for each turn-end message and status: a terminal may set it at any time", async (t) => {
  let advisor: string | null = "opus";
  const h = memoryHarnessFor(t)({ turns: [sdkMessages("tools")], advisor: () => advisor });
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  await h.idle();
  assert.ok((await session.status()).includes("Advisor: `Opus 5.5`"));
  advisor = null;
  assert.ok(!(await session.status()).includes("Advisor"));
});

test("an advisor read that fails leaves the turn-end message drawn, and logs no more than its name", async (t) => {
  const h = memoryHarnessFor(t)({
    turns: [sdkMessages("tools")],
    advisorError: new TypeError("secret detail"),
  });
  const warnings = logged(t, "warning");
  const session = h.session();
  await (await session.submit("list the files")).done.wait();
  await h.idle();
  assert.ok(lastTurnEnd(h) !== undefined, "a turn-end message is drawn");
  await h.idle(); // the turn-end message is drawn once the session has ended
  assert.equal(lastTurnEnd(h)?.advisor, null);
  assert.ok(warnings.some((line) => line.includes("advisor") && line.includes("TypeError")));
  assert.ok(!warnings.some((line) => line.includes("secret detail")));
});
