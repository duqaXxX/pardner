/**
 * The tasks and agents of a session alone (`TaskBook`): what is kept of each task from its start to
 * its end, and the order of what is recorded and dropped, which no agent makes on demand. The rest
 * of what tasks do in a session is in the tests of the sessions.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Capabilities, SessionEvent } from "../../../src/agent/seam.ts";
import { Previews } from "../../../src/core/reply/previews.ts";
import type { TaskStarted, TurnRenderer } from "../../../src/core/reply/renderer.ts";
import { TASKS_KEPT } from "../../../src/core/sessions/constants.ts";
import type { Place } from "../../../src/core/sessions/place.ts";
import { TaskBook } from "../../../src/core/sessions/task-book.ts";
import * as texts from "../../../src/core/texts.ts";
import { PLAIN_CAPABILITIES, PLAIN_TOOLS } from "../../support/plain-agent.ts";
import { taskEnded, taskStarted } from "../../support/task-events.ts";

type TaskEnded = Extract<SessionEvent, { type: "task_ended" }>;
type Fields<E> = Partial<E>;

const agentStarted = (taskId: string, extra: Fields<TaskStarted> = {}) =>
  taskStarted(taskId, { kind: "subagent", callId: `call-${taskId}`, ...extra });
const updated = (taskId: string, terminal = true, status: "completed" | "failed" = "completed") =>
  ({ type: "task_updated", taskId, status, terminal }) as const;
const progress = (taskId: string) =>
  ({ type: "task_progress", taskId, description: "", callId: null }) as const;
const called = (parentCallId: string | null, summary: string, run?: string) =>
  ({
    type: "call_started",
    callId: `call-${summary}`,
    toolName: "run",
    input: { summary },
    parentCallId,
    ...(run !== undefined && { run }),
  }) as const;
const noTitle = () => null;

/** A book of a session the test stands for. */
function bookOf(
  options: {
    readonly kept?: number;
    readonly capabilities?: Partial<Capabilities>;
    /** False: a chat that draws no list of what still runs. */
    readonly list?: boolean;
  } = {},
) {
  const clock = { now: 0 };
  const place = {
    deps: {
      agent: {
        capabilities: {
          ...PLAIN_CAPABILITIES,
          backgroundTasks: true,
          subagents: true,
          ...options.capabilities,
        },
      },
      clock: { time: () => clock.now },
      ...(options.kept !== undefined && { tasksKept: options.kept }),
    },
    thread: options.list === false ? {} : { showRunning: () => {} },
    previews: new Previews(PLAIN_TOOLS),
  } as unknown as Place;
  return { book: new TaskBook(place), clock };
}

/** The tasks as the list is handed them: each with the reply that keeps its line. */
const shown = (...taskIds: string[]) =>
  new Map(
    taskIds.map((taskId) => [
      taskId,
      { taskTitle: () => `the call of ${taskId}` } as unknown as TurnRenderer,
    ]),
  );

/** The card ids of a subagent's end with a report. */
const cardOf = (book: TaskBook, event: TaskEnded) => book.endedLine(event, noTitle).card?.id;

test("a task is held from its start to its end; a subagent waiting on its own work stays", () => {
  const { book } = bookOf();
  book.start(agentStarted("a"));
  book.start(taskStarted("cmd", { kind: "command" }));
  assert.deepEqual(
    ["a", "cmd", "none"].map((id) => [book.knows(id), book.isAgent(id), book.owned(id)]),
    [
      [true, true, false],
      [true, false, false],
      [false, false, false],
    ],
  );
  book.ended(taskEnded("cmd"), false);
  book.ended(taskEnded("a"), true);
  assert.deepEqual([book.knows("cmd"), book.knows("a")], [false, true]);
  book.ended(taskEnded("a"), false);
  assert.equal(book.knows("a"), false);
});

test("a task started by a subagent the book holds is that subagent's, until it ends", () => {
  const { book } = bookOf();
  book.start(taskStarted("orphan", { parentTaskId: "never seen" }));
  book.start(agentStarted("a"));
  book.start(taskStarted("child", { parentTaskId: "a" }));
  book.promoted(taskStarted("nested"));
  assert.deepEqual(
    ["orphan", "a", "child", "nested"].map((id) => book.owned(id)),
    [false, false, true, true],
  );
  book.ended(taskEnded("child"), false);
  assert.equal(book.owned("child"), false);
});

test("the parent is asked for before the task is recorded, which may drop it", () => {
  const { book } = bookOf({ kept: 1 });
  book.start(agentStarted("a"));
  book.start(taskStarted("child", { parentTaskId: "a" }));
  assert.deepEqual([book.knows("a"), book.owned("child")], [false, true]);
});

test("a completed end is no end while the subagent's own work runs", () => {
  const { book } = bookOf();
  book.follow(agentStarted("a", { run: "run-a" }));
  book.start(agentStarted("a", { run: "run-a" }));
  const child = taskStarted("child", { parentTaskId: "a" });
  book.follow(child);
  book.start(child);
  assert.deepEqual(
    [
      book.endsWaiting(taskEnded("a")),
      book.endsWaiting(updated("a")),
      book.endsWaiting(updated("a", false)),
      book.endsWaiting(taskEnded("a", { status: "failed" })),
      book.endsWaiting(progress("a")),
      book.endsWaiting(taskEnded("child")),
    ],
    [true, true, false, false, false, false],
  );
  // Its run goes on, and its line says so.
  book.follow(taskEnded("a"));
  assert.equal(book.agentRuns.isLive("run-a"), true);
  assert.equal(
    book.endedLine(taskEnded("a"), noTitle).text,
    `Agent "a work" ${texts.AGENT_WAITING}`,
  );
  // A terminal update of the child is its end, whether or not a notification follows.
  book.follow(updated("child"));
  assert.equal(book.endsWaiting(taskEnded("a")), false);
  book.follow(taskEnded("a", { report: "done" }));
  assert.deepEqual(book.agentRuns.end("run-a"), { outcome: "completed", report: "done" });
});

test("a run said over ends with no report once the wait for one is given up", () => {
  const { book } = bookOf();
  book.follow(agentStarted("a", { run: "run-a" }));
  book.follow(updated("a", true, "failed"));
  assert.equal(book.agentRuns.isLive("run-a"), true);
  book.expired("a");
  assert.deepEqual(book.agentRuns.end("run-a"), { outcome: "failed", report: null });
});

test("a report that showed on a waiting subagent's line is not shown again at its end", () => {
  const { book } = bookOf();
  book.start(agentStarted("a"));
  const child = taskStarted("child", { parentTaskId: "a" });
  book.follow(child);
  book.start(child);
  const end = taskEnded("a", { report: "sent", reportSent: true });
  // The line is said before the report is noted as shown: it is on that line.
  assert.equal(cardOf(book, end), "message-1");
  book.ended(end, true);
  book.follow(taskEnded("child"));
  assert.equal(cardOf(book, end), undefined);
  book.ended(end, false);
});

test("what a line showed is noted before the task's record goes", () => {
  const { book } = bookOf();
  book.start(agentStarted("a"));
  const child = taskStarted("child", { parentTaskId: "a" });
  book.follow(child);
  book.start(child);
  // A failed end is an end, so the record goes; the child still runs, so what was shown is kept.
  const end = taskEnded("a", { status: "failed", report: "sent", reportSent: true });
  assert.equal(cardOf(book, end), "message-1");
  book.ended(end, false);
  book.start(agentStarted("a"));
  assert.equal(cardOf(book, end), undefined);
});

test("a task with no description is titled as its reply shows it, asked only then", () => {
  const { book } = bookOf();
  book.start(taskStarted("a", { kind: "other", description: "" }));
  book.start(taskStarted("b", { kind: "other" }));
  let asked = 0;
  const title = () => {
    asked += 1;
    return "the call";
  };
  assert.equal(book.endedLine(taskEnded("b"), title).text, '✓ Task "b work" finished');
  assert.equal(asked, 0);
  assert.equal(book.endedLine(taskEnded("a"), title).text, '✓ Task "the call" finished');
  assert.equal(book.endedLine(taskEnded("a"), noTitle).text, '✓ Task "a" finished');
});

test("past its cap the book drops the oldest task, with the steps of its calls", () => {
  const { book } = bookOf({ kept: 2 });
  book.start(agentStarted("a"));
  book.start(agentStarted("b"));
  assert.equal(book.step(called("call-a", "one")), "a");
  book.start(agentStarted("c"));
  assert.deepEqual(
    ["a", "b", "c"].map((id) => [book.knows(id), book.startedAgent(id) !== null]),
    [
      [false, false],
      [true, true],
      [true, true],
    ],
  );
  assert.equal(book.step(called("call-a", "two")), null);
  assert.equal(book.step(called("call-b", "three")), "b");
});

test("the book keeps as many tasks as the session's limit", () => {
  const { book } = bookOf();
  for (let task = 0; task <= TASKS_KEPT; task += 1) book.start(taskStarted(`task-${task}`));
  assert.deepEqual([book.knows("task-0"), book.knows("task-1")], [false, true]);
});

test("a task that starts again is the newest of the starts, its count one more", () => {
  const { book } = bookOf({ kept: 2 });
  book.start(agentStarted("a", { agentType: "explorer" }));
  book.ended(taskEnded("a"), false);
  assert.deepEqual([book.resumed("a"), book.endedBefore("a")], [false, true]);
  book.start(taskStarted("b"));
  book.start(agentStarted("a", { agentType: "explorer" }));
  assert.deepEqual([book.resumed("a"), book.endedBefore("a")], [true, false]);
  // Past the cap the start of `b` goes, not that of `a`, which started again after it.
  book.start(taskStarted("c"));
  assert.deepEqual([book.resumed("a"), book.startedAgent("a")], [true, ["explorer", "a work"]]);
  assert.equal(book.startedAgent("c"), null);
});

test("a process gone takes its tasks and runs; the starts, the cards and the stop's stay", () => {
  const { book } = bookOf();
  book.orderedRestart(true);
  const first = agentStarted("a", { run: "run-a" });
  book.follow(first);
  book.start(first);
  assert.equal(cardOf(book, taskEnded("a", { report: "one", reportSent: true })), "message-1");
  book.start(taskStarted("child", { parentTaskId: "a" }));
  book.follow(taskStarted("child", { parentTaskId: "a" }));
  book.clear();
  assert.deepEqual(
    [book.knows("a"), book.knows("child"), book.owned("child"), book.endsWaiting(taskEnded("a"))],
    [false, false, false, false],
  );
  assert.deepEqual(book.agentRuns.end("run-a"), { outcome: "stopped", report: null });
  assert.deepEqual(book.awaited(["a", "child", "later"]), ["later"]);
  assert.equal(book.endedBefore("a"), true);
  book.start(agentStarted("a"));
  assert.equal(book.resumed("a"), true);
  assert.equal(cardOf(book, taskEnded("a", { report: "one", reportSent: true })), "message-2");
});

test("a process gone leaves no word noted and no capability refused", () => {
  const { book } = bookOf({ capabilities: { subagents: false } });
  book.refused(agentStarted("refused"));
  book.start(agentStarted("a"));
  const child = taskStarted("child", { parentTaskId: "a" });
  book.follow(child);
  book.start(child);
  const end = taskEnded("a", { report: "sent", reportSent: true });
  book.ended(end, true);
  book.clear();
  assert.equal(book.refused(progress("refused")), null);
  book.start(agentStarted("a"));
  assert.notEqual(cardOf(book, end), undefined, "the next process's words are shown");
});

test("a task started before a stop that the turn may have ordered is awaited", () => {
  const { book } = bookOf();
  book.start(taskStarted("before"));
  book.orderedRestart(true);
  book.start(taskStarted("after"));
  assert.deepEqual(book.awaited(["before", "after"]), ["before"]);
});

test("a task of a capability the agent does not declare is ignored to its end", () => {
  const { book } = bookOf({ capabilities: { backgroundTasks: false, subagents: false } });
  for (const [start, needs] of [
    [taskStarted("cmd", { kind: "command" }), "backgroundTasks"],
    [agentStarted("a"), "subagents"],
  ] as const) {
    const id = start.taskId;
    assert.deepEqual(
      [start, progress(id), updated(id), taskEnded(id), progress(id)].map((event) =>
        book.refused(event),
      ),
      [needs, needs, needs, needs, null],
    );
  }
  assert.equal(bookOf().book.refused(taskStarted("taken")), null);
});

test("a subagent's step counts the calls of its own call, timed from its latest start", () => {
  const { book, clock } = bookOf();
  clock.now = 10;
  book.start(agentStarted("a"));
  assert.equal(book.step(called(null, "its own")), null);
  assert.equal(book.step(called("call-nested", "nested deeper")), null);
  assert.equal(book.step(called("call-a", "one")), "a");
  assert.equal(book.step(called("call-a", "two")), "a");
  assert.deepEqual(book.runningList(shown("a"))?.lines[0]?.agent, {
    since: 10,
    calls: 2,
    step: "two",
  });
  clock.now = 20;
  book.start(agentStarted("a"));
  assert.equal(book.runningList(shown("a"))?.lines[0]?.agent, null);
});

test("a run is told of its step also where no list is drawn", () => {
  const { book } = bookOf({ list: false });
  book.follow(agentStarted("a", { run: "run-a" }));
  book.start(agentStarted("a", { run: "run-a" }));
  let told = 0;
  book.agentRuns.watch("run-a", () => {
    told += 1;
  });
  assert.equal(book.step(called("call-a", "one", "run-a")), null);
  assert.equal(told, 1);
});

test("the list counts the tasks in the order they are shown and lists them as they started", () => {
  const { book } = bookOf();
  assert.equal(book.runningList(shown()), null);
  book.start(agentStarted("a"));
  book.start(taskStarted("cmd", { kind: "command" }));
  const list = book.runningList(shown("unknown", "cmd", "a"));
  assert.equal(list?.title, "1 task · 1 shell · 1 agent still running");
  assert.deepEqual(
    list?.lines.map((line) => line.text),
    ["Agent: a work", "cmd work", "the call of unknown"],
  );
  assert.equal(book.kindsOf(["a", "a", "cmd"]), "2 agents · 1 shell");
});
