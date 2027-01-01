/**
 * The requests to the owner alone (`OwnerRequests`), over a session the test stands for: the order
 * of what a request does from the agent's call to its answer, which no agent makes on demand. Then
 * over a real session and the memory chat, for the two orders that are the session's to keep. The
 * rest of what requests do in a session is in the tests of the flows.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  PermissionAnswer,
  PermissionRequest,
  QuestionRequest,
  SessionEvent,
} from "../../../src/agent/seam.ts";
import { Previews } from "../../../src/core/reply/previews.ts";
import type { TurnRenderer } from "../../../src/core/reply/renderer.ts";
import {
  APPROVE,
  Approvals,
  DENY,
  type Decision,
  type Outcome,
} from "../../../src/core/requests.ts";
import { IDLE_CLOSE_SECONDS } from "../../../src/core/sessions/constants.ts";
import { OwnerRequests } from "../../../src/core/sessions/owner-requests.ts";
import type { Place } from "../../../src/core/sessions/place.ts";
import { Event } from "../../../src/core/sessions/tasks.ts";
import * as texts from "../../../src/core/texts.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { call, hold, PlainAgent, say } from "../../support/plain-agent.ts";
import { settledTurn, until } from "../../support/settle.ts";
import { AskingWorld } from "../flows/asking-world.ts";

const PLAN: PermissionRequest = {
  type: "permission",
  callId: "call-1",
  toolName: "propose",
  input: { steps: "1. look" },
  title: "Go on with the plan?",
  description: null,
};
const RUN: PermissionRequest = {
  ...PLAN,
  toolName: "run",
  input: { line: "ls" },
  title: "Run ls",
};
const QUESTION: QuestionRequest = {
  type: "question",
  callId: "call-1",
  toolName: "ask",
  title: "Which one?",
  questions: [{ header: "", text: "Which one?", multiSelect: false, options: [] }],
};
const ANSWER: Outcome = { kind: "answer", answers: { "Which one?": "this" }, notes: {} };

const started = (callId: string) => ({ type: "call_started", callId }) as SessionEvent;
const ended = (callId: string) => ({ type: "call_ended", callId }) as SessionEvent;

/** The requests of one thread, over a session, a chat and a reply the test stands for. */
function requestsOf() {
  const approvals = new Approvals();
  const session = {
    closed: false,
    cut: null as Event | null,
    interrupting: false,
    planning: false,
    waits: false,
    renderer: undefined as TurnRenderer | undefined,
  };
  /** What the requests told the session, the chat and the reply, in order. */
  const log: string[] = [];
  const cards: { readonly id: string; readonly title: string }[] = [];
  /** The request messages `state.json` holds. */
  const stored: string[] = [];
  /** What the next card and the next withdrawal wait for. */
  const gates: { ask: AsyncEvent | null; withdraw: AsyncEvent | null } = {
    ask: null,
    withdraw: null,
  };
  /** Whether the reply has a line of its own for an answered question. */
  const reply = { takes: false };
  const books = () =>
    `open=${requests.open} plan=${requests.planOpen} asked=${requests.asked("call-1")}`;
  const agent = new PlainAgent();
  const place = {
    deps: {
      approvals,
      agent,
      state: {
        addRequest: (_channel: string, _thread: string, id: string) => stored.push(id),
        removeRequest: (_channel: string, _thread: string, id: string) => {
          stored.splice(0, stored.length, ...stored.filter((kept) => kept !== id));
        },
      },
    },
    channelId: "chan-1",
    threadId: "msg-1",
    where: "chan-1/msg-1",
    names: { agent: "Plain", chat: "Memory" },
    previews: new Previews(agent.tools),
    thread: {
      ask: async (id: string, _request: unknown, title: string) => {
        const gate = gates.ask;
        gates.ask = null;
        cards.push({ id, title });
        const message = `m-${cards.length}`;
        log.push(`card ${message}`);
        await gate?.wait();
        return message;
      },
      withdraw: async (id: string) => {
        log.push(`withdraw ${id} stored=${stored.includes(id)} ${books()}`);
        await gates.withdraw?.wait();
      },
      keepAnswers: async (id: string) => {
        log.push(`rewrite ${id} ${books()}`);
      },
    },
  } as unknown as Place;
  const renderer = {
    hold: async (id: string) => {
      log.push(`hold ${id}`);
    },
    release: async (id: string) => {
      log.push(`release ${id}`);
    },
    deny: (id: string) => {
      log.push(`deny ${id}`);
    },
    answered: () => {
      log.push("answered");
      return reply.takes;
    },
  } as unknown as TurnRenderer;
  const requests: OwnerRequests = new OwnerRequests(place, {
    closedFlag: () => session.closed,
    cutProcessEnded: () => session.cut,
    interrupting: () => session.interrupting,
    activeRenderer: () => session.renderer,
    planning: () => session.planning,
    bypassAfterPlan: () => session.waits,
    chosenPlan: () => 0,
    planAnswer: async (decision: Decision): Promise<Decision> => {
      log.push(`plan answer ${books()}`);
      return { ...decision, mode: "after-plan" } as PermissionAnswer;
    },
    react: (state) => log.push(`react ${state} ${books()}`),
    reactWaitingOrWorking: () => log.push(`react after ${books()}`),
    idleTimerCheck: () => log.push(`idle check ${books()}`),
  });
  const signal = new AbortController();
  /** The agent asks, the call of the request read already unless `unread`. */
  const ask = (request: PermissionRequest | QuestionRequest, options = { unread: false }) => {
    // With the call not read, no reply holds its line yet.
    if (!options.unread) {
      if (request.callId !== null) requests.noteCall(started(request.callId));
      session.renderer = renderer;
    }
    return requests.answering(request, signal.signal);
  };
  /** The owner answers the card `at`, the first one by default. */
  const answer = (outcome: Outcome, at = 0) => {
    const card = cards[at];
    assert.ok(card, "no card to answer");
    assert.ok(approvals.resolve(card.id, "chan-1", "msg-1", outcome), "the card is not open");
  };
  const posted = async (count = 1) => {
    await until(`card ${count} is posted`, () => cards.length === count);
    await settledTurn();
  };
  return {
    requests,
    session,
    renderer,
    log,
    cards,
    stored,
    gates,
    reply,
    signal,
    ask,
    answer,
    posted,
  };
}

/** Whether `promise` has settled by now. */
async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  promise.then(
    () => {
      done = true;
    },
    () => {
      done = true;
    },
  );
  await settledTurn();
  return done;
}

test("a request is on the books, holds the session and shows waiting before anything waits", async () => {
  const rig = requestsOf();
  const decision = rig.ask(PLAN, { unread: true });
  // (sync) All of it has happened by the time the agent's call returns.
  assert.deepEqual(rig.log, [
    "idle check open=1 plan=true asked=false",
    "react waiting open=1 plan=true asked=false",
  ]);
  assert.equal(rig.requests.asked("call-1"), true, "a line drawn from now on reads pending");
  assert.equal(rig.requests.waitingForOwner, true);
  rig.requests.noteCall(started("call-1"));
  await rig.posted();
  rig.answer(APPROVE);
  await decision;
});

test("a request is posted below its call's line, which is marked waiting first", async () => {
  const rig = requestsOf();
  const decision = rig.ask(RUN, { unread: true });
  await settledTurn();
  assert.equal(rig.cards.length, 0, "no card before its call's line");
  // The reply that holds the line is the one running once the call's start is read.
  rig.session.renderer = rig.renderer;
  rig.requests.noteCall(started("call-1"));
  await rig.posted();
  assert.deepEqual(rig.log.slice(2), ["hold call-1", "card m-1"]);
  rig.answer(APPROVE);
  await decision;
});

test("a call that starts and ends as soon as its request arrives is still found", async () => {
  const rig = requestsOf();
  const decision = rig.ask(RUN, { unread: true });
  // Both in the stretch of the call: a look at the calls in flight made any later would miss it.
  rig.requests.noteCall(started("call-1"));
  rig.requests.noteCall(ended("call-1"));
  await rig.posted();
  rig.answer(APPROVE);
  await decision;
});

test("a call that ended is not one a request can be posted below", async () => {
  const rig = requestsOf();
  rig.requests.noteCall(started("call-1"));
  rig.requests.noteCall(ended("call-1"));
  const decision = rig.ask(RUN, { unread: true });
  await settledTurn();
  assert.equal(rig.cards.length, 0);
  rig.requests.noteCall(started("call-1"));
  await rig.posted();
  rig.answer(APPROVE);
  await decision;
});

test("the mode of an approved plan is asked last, once its line runs and no card is open", async () => {
  const rig = requestsOf();
  const decision = rig.ask(PLAN);
  await rig.posted();
  rig.log.length = 0;
  rig.answer(APPROVE);
  assert.deepEqual(await decision, { allow: true, mode: "after-plan" });
  assert.deepEqual(rig.log, [
    "release call-1",
    // The request is still on the books and the agent has nothing yet; no word meets an open card.
    "plan answer open=1 plan=false asked=true",
    "idle check open=0 plan=false asked=false",
    "react after open=0 plan=false asked=false",
  ]);
});

test("only a request to approve a plan waits as a plan and asks for the mode", async () => {
  const rig = requestsOf();
  const decision = rig.ask(RUN);
  assert.equal(rig.requests.planOpen, false);
  await rig.posted();
  rig.answer(APPROVE);
  assert.deepEqual(await decision, { allow: true });
  assert.equal(
    rig.log.some((line) => line.startsWith("plan answer")),
    false,
  );
});

test("the card of a plan says bypass follows only while the session plans with bypass waiting", async () => {
  const cases = [
    { request: PLAN, planning: true, waits: true, says: true },
    { request: PLAN, planning: false, waits: true, says: false },
    { request: PLAN, planning: true, waits: false, says: false },
    { request: RUN, planning: true, waits: true, says: false },
    // The words are the bot's alone: a title the agent ends with them loses them.
    {
      request: { ...RUN, title: `Run ls${texts.PLAN_THEN_BYPASS}` },
      planning: false,
      waits: false,
      says: false,
    },
  ];
  for (const { request, planning, waits, says } of cases) {
    const rig = requestsOf();
    Object.assign(rig.session, { planning, waits });
    const decision = rig.ask(request);
    await rig.posted();
    const bare = request.toolName === "propose" ? "Go on with the plan?" : "Run ls";
    assert.equal(rig.cards[0]?.title, says ? `${bare}${texts.PLAN_THEN_BYPASS}` : bare);
    rig.answer(DENY);
    await decision;
  }
});

test("a request answered while the session interrupts leaves the status alone", async () => {
  const rig = requestsOf();
  const decision = rig.ask(RUN);
  await rig.posted();
  // Read as the request ends, not as it began.
  rig.session.interrupting = true;
  rig.log.length = 0;
  rig.answer(DENY);
  await decision;
  assert.deepEqual(rig.log, ["deny call-1", "idle check open=0 plan=false asked=false"]);
});

test("a request the agent gives up is withdrawn once it is off the books", async () => {
  const rig = requestsOf();
  const decision = rig.ask(RUN);
  await rig.posted();
  assert.deepEqual(rig.stored, ["m-1"], "a posted request is kept for the crash repair");
  rig.gates.withdraw = new AsyncEvent();
  rig.signal.abort();
  await settledTurn();
  assert.equal(rig.log.at(-1), "withdraw m-1 stored=true open=0 plan=false asked=false");
  // The root is free while the chat still answers.
  assert.equal(rig.log.at(-2), "react after open=0 plan=false asked=false");
  rig.gates.withdraw.set();
  await decision;
  assert.deepEqual(rig.stored, [], "it leaves the list once the chat has taken it back");
});

test("a request given up while its card is posted is withdrawn once", async () => {
  const rig = requestsOf();
  const posting = new AsyncEvent();
  rig.gates.ask = posting;
  const decision = rig.ask(RUN);
  await settledTurn();
  rig.signal.abort();
  posting.set();
  await decision;
  assert.equal(rig.log.filter((line) => line.startsWith("withdraw ")).length, 1);
  assert.deepEqual(rig.stored, [], "a message withdrawn at once is not kept");
});

test("an answered question keeps its answers once it is off the books", async () => {
  for (const takes of [true, false]) {
    const rig = requestsOf();
    rig.reply.takes = takes;
    const decision = rig.ask(QUESTION);
    await rig.posted();
    rig.log.length = 0;
    rig.answer(ANSWER);
    await decision;
    const books = "open=0 plan=false asked=false";
    assert.deepEqual(rig.log, [
      `idle check ${books}`,
      `react after ${books}`,
      "answered",
      takes ? `withdraw m-1 stored=true ${books}` : `rewrite m-1 ${books}`,
    ]);
    assert.deepEqual(rig.stored, []);
  }
});

test("a session that closes answers a new request once the process it cut is gone", async () => {
  const rig = requestsOf();
  rig.session.closed = true;
  rig.session.cut = new Event();
  const decision = rig.ask(RUN);
  assert.equal(await settled(decision), false, "the process is not gone yet");
  rig.session.cut.set();
  assert.equal(((await decision) as PermissionAnswer).allow, false);
  assert.deepEqual(rig.log, [], "nothing is shown or counted");
  assert.equal(rig.requests.open, 0);
});

test("a stop's denial waits on nothing with no request open, and on no handler with one", async () => {
  const rig = requestsOf();
  assert.deepEqual(rig.requests.denyAll(), []);
  rig.requests.hold();
  assert.deepEqual(rig.requests.denyAll(), [], "the hold is no request");
  rig.requests.release();

  rig.gates.ask = new AsyncEvent();
  const posting = rig.gates.ask;
  const decision = rig.ask(RUN);
  await settledTurn();
  assert.deepEqual(rig.requests.denyAll(), [null], "one is open, its card not posted");
  assert.equal(await settled(decision), false, "its card is still on the way");
  posting.set();
  assert.equal(((await decision) as PermissionAnswer).allow, false);

  const next = requestsOf();
  const shown = next.ask(RUN);
  await next.posted();
  for (const messageId of next.requests.denyAll()) await next.requests.deleteRequest(messageId);
  assert.ok(next.log.some((line) => line.startsWith("withdraw m-1 ")));
  await shown;
});

test("a close waits for every handler, then withdraws the messages it read before", async () => {
  const rig = requestsOf();
  const first = rig.ask(RUN);
  await rig.posted();
  rig.gates.ask = new AsyncEvent();
  const posting = rig.gates.ask;
  const second = rig.ask(RUN);
  await rig.posted(2);
  const messages = rig.requests.requestMessages();
  assert.deepEqual(messages, ["m-1", null]);

  const closing = rig.requests.settleRequests(messages);
  assert.equal(await settled(closing), false, "a handler is still posting its card");
  assert.equal(
    rig.log.some((line) => line.startsWith("withdraw ")),
    false,
    "no message goes while a handler runs",
  );
  posting.set();
  await closing;
  await first;
  await second;
  // The second one's own message by its handler, then the first one's, though its handler is done.
  assert.deepEqual(
    rig.log.filter((line) => line.startsWith("withdraw ")).map((line) => line.split(" ")[1]),
    ["m-2", "m-1"],
  );
});

test("the hold waits on the owner beside the requests, and is none of the agent's", async () => {
  const rig = requestsOf();
  rig.requests.hold();
  assert.equal(rig.requests.waitingForOwner, true);
  assert.equal(rig.requests.open, 1);
  assert.equal(rig.requests.openBesidesHold, false);
  assert.equal(rig.requests.planOpen, false);
  const decision = rig.ask(RUN);
  assert.equal(rig.requests.open, 2);
  assert.equal(rig.requests.openBesidesHold, true);
  await rig.posted();
  rig.answer(DENY);
  await decision;
  assert.equal(rig.requests.openBesidesHold, false);
  rig.requests.release();
  assert.equal(rig.requests.waitingForOwner, false);
});

test("a new reader forgets the calls in flight and keeps the requests waiting for one", async () => {
  const rig = requestsOf();
  rig.requests.noteCall(started("call-1"));
  rig.requests.readerStarted();
  const decision = rig.ask(RUN, { unread: true });
  await settledTurn();
  assert.equal(rig.cards.length, 0, "the earlier process's call is not in flight");
  rig.requests.readerStarted();
  rig.requests.noteCall(started("call-1"));
  await rig.posted();
  rig.answer(APPROVE);
  await decision;
});

test("a reader that ended forgets the calls in flight and the waits for one", async () => {
  const rig = requestsOf();
  rig.requests.noteCall(started("call-1"));
  rig.requests.readerEnded();
  const decision = rig.ask(RUN, { unread: true });
  await settledTurn();
  assert.equal(rig.cards.length, 0, "the call of the process that ended is not in flight");
  rig.requests.readerEnded();
  rig.requests.noteCall(started("call-1"));
  await settledTurn();
  assert.equal(rig.cards.length, 0, "no start wakes a wait of the process that ended");
  // The close's denial is what ends such a request.
  await rig.requests.settleRequests([]);
  assert.equal(((await decision) as PermissionAnswer).allow, false);
});

const JOB = () => call("run", { line: "ls" }, { permission: true });

test("a card waits until its call's start is dispatched, so it comes below the line", async (t) => {
  const agent = new PlainAgent();
  const gate = new AsyncEvent();
  // Before the world's own cleanup, which waits for the reader the gate holds.
  t.after(() => gate.set());
  const world = await AskingWorld.make(t, { agent });
  const { ref, session } = world.thread();
  const inner = session as unknown as {
    dispatch: (event: SessionEvent, signal?: AbortSignal) => Promise<void>;
  };
  const dispatch = inner.dispatch.bind(session);
  let reached = false;
  t.mock.method(inner, "dispatch", async (event: SessionEvent, signal?: AbortSignal) => {
    if (event.type === "call_started") {
      reached = true;
      await gate.wait();
    }
    await dispatch(event, signal);
  });
  agent.next(JOB());
  await session.submit("go");
  await until("the call's start is being dispatched", () => reached);
  await settledTurn();
  assert.equal(world.open(ref).length, 0, "no card before the line");
  gate.set();
  await world.asked(ref, "permission");
  await session.stop();
});

test("a stop takes a request's card back before it interrupts the agent", async (t) => {
  const agent = new PlainAgent();
  const world = await AskingWorld.make(t, { agent });
  const { ref, session } = world.thread();
  let atInterrupt: number | null = null;
  agent.beforeInterrupt = () => {
    atInterrupt ??= world.open(ref).length;
  };
  agent.next(JOB());
  await session.submit("go");
  // Kept for the crash repair once the session knows the card's message.
  await until(
    "the card is up",
    () => world.state.thread(ref.channel, ref.thread)?.requests.length === 1,
  );
  await session.stop();
  assert.equal(atInterrupt, 0);
});

test("a hold is on the books as the thread's status is drawn", async (t) => {
  const agent = new PlainAgent();
  const world = await AskingWorld.make(t, { agent, activityLine: true });
  const { session } = world.thread();
  agent.next(say("Working."), hold());
  await session.submit("go");
  await until("the turn holds", () => agent.sessions[0]?.holding === true);
  await settledTurn();
  const activity = () => world.chat.calls("showActivity").at(-1)?.args[0];
  assert.deepEqual(activity(), { kind: "working" });
  session.holdStart();
  assert.equal(activity(), null, "no line says working while the owner is asked");
  await session.holdEnd({ continued: true });
  await session.stop();
});

test("a hold is off the books as the idle close is armed again", async (t) => {
  const agent = new PlainAgent();
  const world = await AskingWorld.make(t, { agent });
  const { session } = world.thread();
  agent.next(say("Ready."));
  await session.submit("go");
  await until("the turn ended", () => agent.sessions[0]?.prompts.length === 1 && session.idle);
  session.holdStart();
  assert.equal(session.inUse, true);
  assert.equal(session.inUseBesidesHold, false, "the hold alone is no work of the thread's");
  await session.holdEnd({ continued: false });
  await settledTurn();
  await world.clock.advance(IDLE_CLOSE_SECONDS + 1);
  await until("closed for being idle", () => session.closed);
});
