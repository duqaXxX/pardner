/**
 * `ChatInbound.removed` (#771): what the removal of a sender stops in the core, on the plain agent over the memory
 * chat. The Mac and the phone are two senders the chat names (`originOf`); the phone is the one removed. The relay's
 * side is `test/chat/relay/removal-stop.test.ts`.
 */
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { ScheduledJob, SessionEvent } from "../../../src/agent/seam.ts";
import type { ThreadRef } from "../../../src/chat/seam.ts";
import { askOwner } from "../../../src/core/flows/ask-owner.ts";
import { Talk } from "../../../src/core/flows/talk.ts";
import { STOP_TAIL_WAIT } from "../../../src/core/sessions/constants.ts";
import { SenderRemoved } from "../../../src/core/sessions/errors.ts";
import type { Mutex } from "../../../src/core/sessions/tasks.ts";
import { OWNER, workEnds } from "../../support/memory-chat.ts";
import {
  fail,
  hold,
  PLAIN_CAPABILITIES,
  PlainAgent,
  type PlainStep,
  say,
  scheduledJobs,
} from "../../support/plain-agent.ts";
import { until, untilSoon } from "../../support/settle.ts";
import { MessagesWorld, type WorldOptions } from "./messages-world.ts";

const LIMIT = { timeout: 20000 };
const MAC = "mac";
const PHONE = "phone";

/** Takes prompts into a running turn, runs background tasks and lists its jobs, as the product's agent does. */
class Working extends PlainAgent {
  override readonly capabilities = {
    ...PLAIN_CAPABILITIES,
    promptDuringTurn: true,
    backgroundTasks: true,
    scheduledJobs: true,
  };
}

/** As `Working`, and says which tasks live (`tasks_live`). */
class Declaring extends PlainAgent {
  override readonly capabilities = {
    ...PLAIN_CAPABILITIES,
    backgroundTasks: true,
    declaredTasks: true,
    scheduledJobs: true,
  };
}

/** Runs background tasks and takes no prompt into a running turn: the next one waits in the core's queue. */
class Queued extends PlainAgent {
  override readonly capabilities = { ...PLAIN_CAPABILITIES, backgroundTasks: true };
}

/** Runs commands and background tasks, and takes prompts into a running turn. */
class Shelled extends PlainAgent {
  override readonly capabilities = {
    ...PLAIN_CAPABILITIES,
    shellCommands: true,
    promptDuringTurn: true,
    backgroundTasks: true,
  };

  constructor() {
    super({ shell: {} });
  }
}

const JOB: ScheduledJob = {
  id: "job-1",
  schedule: "*/10 * * * *",
  recurring: true,
  prompt: "deploy",
};
const NO_JOBS = scheduledJobs([]);

const task = (taskId: string, parentTaskId: string | null = null): SessionEvent => ({
  type: "task_started",
  taskId,
  kind: "other",
  taskType: null,
  description: "long job",
  callId: null,
  agentType: null,
  effort: null,
  background: true,
  parentTaskId,
});

const ended = (taskId: string): SessionEvent => ({
  type: "task_ended",
  taskId,
  status: "completed",
  summary: "",
  durationMs: null,
  calls: null,
  callId: null,
  report: null,
  reportSent: false,
  foldNamed: false,
});

/** A world with one thread of the Mac's, its first turn (the plain `ok`, or `first`) over. */
async function threaded(
  t: TestContext,
  agent: PlainAgent,
  options: WorldOptions & { readonly first?: readonly PlainStep[] } = {},
) {
  const world = await MessagesWorld.make(t, { agent, resumes: true, ...options });
  const ref = { channel: world.channel, thread: "root" };
  world.chat.adopt(ref);
  let sequence = 0;
  /** `sender` writes `text` in `thread`; resolves when the core is done handing it on. */
  const write = (sender: string, text: string, thread: ThreadRef = ref, topLevel = false) => {
    sequence += 1;
    const id = `${sender}-${sequence}`;
    world.chat.origins.set(id, sender);
    return world.send({ ref: thread, id, text, topLevel });
  };
  agent.next(...(options.first ?? [say("Ready."), NO_JOBS]));
  await write(MAC, "hello", ref, true);
  await world.settle();
  const session = () => world.agentSession(0);
  /** A turn of `sender`'s that does `during` while it holds, then `after`. */
  const turn = async (
    sender: string,
    during: readonly SessionEvent[] = [],
    after: readonly PlainStep[] = [NO_JOBS],
  ) => {
    agent.next(say("Working."), hold(), ...after);
    await write(sender, "work");
    await until("the turn holds", () => session().holding);
    for (const event of during) session().emit(event);
    await world.settle();
    session().release();
    await world.settle();
  };
  /** Removes the phone, and waits until what it stops has stopped. */
  const remove = async () => {
    const reached = world.inbound.removed?.(new Set([PHONE])) ?? [];
    await Promise.all(reached.map((entry) => entry.done));
    await world.settle();
    return reached.map(({ ref: { thread }, closes }) => ({ thread, closes }));
  };
  const STOPPED = [{ thread: ref.thread, closes: true }];
  const DROPPED = [{ thread: ref.thread, closes: false }];
  const sent = () => world.prompts();
  return { world, ref, write, turn, remove, session, sent, STOPPED, DROPPED };
}

test("a running turn of the removed sender stops and closes the session", LIMIT, async (t) => {
  const agent = new Working();
  const { write, remove, session, STOPPED } = await threaded(t, agent);
  agent.next(say("Working."), hold());
  await write(PHONE, "do it");
  await until("the turn holds", () => session().holding);
  assert.deepEqual(await remove(), STOPPED);
  assert.equal(session().closed, true);
});

test(
  "a session where another's agents work is untouched by one answered prompt of the removed sender",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { turn, remove, session } = await threaded(t, agent);
    await turn(MAC, [task("task-1")]);
    await turn(PHONE);
    assert.deepEqual(await remove(), []);
    assert.equal(session().closed, false);
  },
);

test(
  "a background task of the removed sender stops the session, another's beside it",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { turn, remove, session, STOPPED } = await threaded(t, agent);
    await turn(PHONE, [task("task-1")]);
    await turn(MAC, [task("task-2")]);
    assert.deepEqual(await remove(), STOPPED);
    assert.equal(session().closed, true);
  },
);

test("a task another's turn starts again keeps the senders it had", LIMIT, async (t) => {
  const agent = new Working();
  const { turn, remove, STOPPED } = await threaded(t, agent);
  await turn(PHONE, [task("task-1")]);
  await turn(MAC, [task("task-1")]);
  assert.deepEqual(await remove(), STOPPED);
});

test("a task whose report is over keeps no sender, though its id comes again", LIMIT, async (t) => {
  const agent = new Working();
  const { turn, remove } = await threaded(t, agent);
  await turn(PHONE, [task("task-1"), ended("task-1")]);
  await turn(MAC, [task("task-1")]);
  assert.deepEqual(await remove(), []);
});

test(
  "a subagent's task started in another's turn stops the session with its parent",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { turn, remove, STOPPED } = await threaded(t, agent);
    await turn(PHONE, [task("parent")]);
    await turn(MAC, [
      task("child", "parent"),
      ended("parent"),
      { type: "tasks_live", taskIds: ["child"] },
    ]);
    assert.deepEqual(await remove(), STOPPED);
  },
);

test("a task never seen starting is every writer's", LIMIT, async (t) => {
  const agent = new Declaring();
  const { turn, remove, STOPPED } = await threaded(t, agent);
  await turn(PHONE);
  await turn(MAC, [{ type: "tasks_live", taskIds: ["ghost"] }]);
  assert.deepEqual(await remove(), STOPPED);
});

test("a task never seen starting is not a sender's who wrote nothing", LIMIT, async (t) => {
  const agent = new Declaring();
  const { turn, remove } = await threaded(t, agent);
  await turn(MAC, [{ type: "tasks_live", taskIds: ["ghost"] }]);
  assert.deepEqual(await remove(), []);
});

test(
  "a prompt of the removed sender folded into another's turn stops the session",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { world, write, remove, session, STOPPED } = await threaded(t, agent);
    agent.next(say("Working."), hold(), say("Both."), hold());
    await write(MAC, "do it");
    await until("the turn holds", () => session().holding);
    await write(PHONE, "and this");
    await world.settle();
    session().release();
    await until("the turn holds again", () => session().holding);
    assert.deepEqual(await remove(), STOPPED);
  },
);

test(
  "what a turn started takes the sender of a prompt folded into it, after it too",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { world, write, remove, session, STOPPED } = await threaded(t, agent);
    agent.next(say("Working."), hold(), say("Both."), NO_JOBS);
    await write(MAC, "do it");
    await until("the turn holds", () => session().holding);
    session().emit(task("task-1"));
    await write(PHONE, "and this");
    await world.settle();
    session().release();
    await world.settle();
    assert.deepEqual(await remove(), STOPPED);
  },
);

test(
  "a prompt of the removed sender handed to the agent and not begun stops the session",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { world, write, remove, session, STOPPED } = await threaded(t, agent);
    agent.next(say("Working."), hold());
    await write(MAC, "do it");
    await until("the turn holds", () => session().holding);
    await write(PHONE, "and this");
    await world.settle();
    assert.equal(session().prompts.length, 3, "the agent has it, its turn has not taken it");
    assert.deepEqual(await remove(), STOPPED);
  },
);

test(
  "a prompt of the removed sender waiting in the queue is dropped, and the running turn goes on",
  LIMIT,
  async (t) => {
    const agent = new Queued();
    const { world, ref, write, remove, session, sent } = await threaded(t, agent);
    agent.next(say("Working."), hold(), say("Done."));
    await write(MAC, "do it");
    await until("the turn holds", () => session().holding);
    await write(PHONE, "and this");
    await write(MAC, "and that");
    await world.settle();
    assert.deepEqual(await remove(), [], "nothing that ran was stopped");
    assert.equal(session().closed, false);
    assert.equal(session().holding, true, "not interrupted");
    session().release();
    await world.settle();
    const prompts = await sent();
    assert.ok(!prompts.some((p) => p.includes("and this")), "never sent");
    assert.ok(
      prompts.some((p) => p.includes("and that")),
      "the Mac's prompt behind it runs",
    );
    assert.ok(
      world.shown(ref).some((line) => line.includes("was not sent because a device was removed")),
      "the thread says why",
    );
  },
);

test(
  "a prompt of the removed sender still waiting for its files is cancelled; the session goes on",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { world, ref, turn, remove, session, sent } = await threaded(t, agent);
    await turn(MAC, [task("task-1")]);
    let arrive!: (content: string) => void;
    const files = new Promise<string>((resolve) => {
      arrive = resolve;
    });
    world.chat.origins.set("phone-files", PHONE);
    const sending = world.send({ ref, id: "phone-files", text: "see", content: () => files });
    await world.settle();
    assert.deepEqual(await remove(), []);
    arrive("see");
    await sending;
    assert.ok(!(await sent()).includes("see"), "never sent");
    assert.equal(session().closed, false);
  },
);

test(
  "a prompt of the removed sender that opens a thread is cancelled on its way",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { world, remove, sent } = await threaded(t, agent);
    let arrive!: (content: string) => void;
    const files = new Promise<string>((resolve) => {
      arrive = resolve;
    });
    const thread = { channel: world.channel, thread: "new" };
    world.chat.adopt(thread);
    world.chat.origins.set("phone-new", PHONE);
    const sending = world.send({
      ref: thread,
      id: "phone-new",
      text: "see",
      topLevel: true,
      content: () => files,
    });
    await world.settle();
    assert.deepEqual(await remove(), []);
    arrive("see");
    await sending;
    assert.ok(!(await sent()).includes("see"), "never sent");
  },
);

test(
  "a message of the removed sender held for the folder is cancelled, the other threads untouched",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { world, ref, write, remove, session, sent } = await threaded(t, agent);
    const busy = { channel: world.channel, thread: "busy" };
    world.chat.adopt(busy);
    agent.next(say("Working."), hold());
    const other = write(MAC, "busy elsewhere", busy, true);
    await until(
      "asked for the folder",
      () => world.chat.requests().length === 1 || agent.sessions[1]?.holding === true,
    );
    await other;
    await until("it runs", () => agent.sessions[1]?.holding === true);
    const held = write(PHONE, "held");
    await world.asked("hold", ref);
    assert.deepEqual(await remove(), []);
    await held;
    assert.deepEqual(world.chat.requests(), [], "the question is gone");
    assert.ok(!(await sent()).includes("held"), "never sent");
    assert.equal(session().closed, false);
    assert.equal(agent.sessions[1]?.closed, false);
  },
);

test(
  "a command of the removed sender nobody confirmed is cancelled; the session goes on",
  LIMIT,
  async (t) => {
    const agent = new PlainAgent({ shell: {} });
    const { world, ref, write, remove, session } = await threaded(t, agent);
    const sending = write(PHONE, "!echo hi");
    await world.asked("shell", ref);
    assert.deepEqual(await remove(), []);
    await sending;
    assert.deepEqual(world.chat.requests(), [], "the question is gone");
    assert.equal(session().prompts.length, 1, "nothing was told to the agent");
    assert.equal(session().closed, false);
  },
);

test(
  "a command of the removed sender that runs is stopped; the session goes on",
  LIMIT,
  async (t) => {
    const agent = new PlainAgent({ shell: {} });
    const { world, ref, write, remove, session, DROPPED } = await threaded(t, agent);
    await confirmed(world, ref, write, PHONE);
    await started(world);
    assert.deepEqual(await remove(), DROPPED);
    assert.ok(
      world.shown(ref).some((line) => line.includes("sleep 30")),
      "the thread shows the command that ended",
    );
    assert.equal(session().prompts.length, 1, "nothing was told to the agent");
    assert.equal(session().closed, false);
  },
);

const listed = scheduledJobs([JOB]);

test("the removed sender's loop stops the session, also after another wrote", LIMIT, async (t) => {
  const agent = new Working();
  const { turn, remove, session, STOPPED } = await threaded(t, agent);
  await turn(PHONE, [], [listed]);
  await turn(MAC, [], [listed]);
  assert.deepEqual(await remove(), STOPPED);
  assert.equal(session().closed, true);
});

test("the removed sender's loop stops the process that replaced the first", LIMIT, async (t) => {
  const agent = new Working();
  const { world, turn, write, remove, session, STOPPED } = await threaded(t, agent);
  await turn(PHONE, [], [listed]);
  session().kill();
  await world.settle();
  agent.next(say("Again."), listed);
  await write(MAC, "go on");
  await world.settle();
  assert.equal(agent.sessions.length, 2, "a second process");
  assert.deepEqual(await remove(), STOPPED);
  assert.equal(world.agentSession(1).closed, true);
});

test(
  "the removed sender's loop stops the session, its first turn stopped before the list",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { world, write, turn, remove, session, STOPPED } = await threaded(t, agent);
    agent.next(say("Scheduling."), hold(), listed);
    await write(PHONE, "/loop 10m deploy");
    await until("the turn holds", () => session().holding);
    await write(MAC, "/stop");
    await world.settle();
    await turn(MAC, [], [listed]);
    assert.deepEqual(await remove(), STOPPED);
  },
);

test(
  "a turn of the removed sender stopped before any list counts as the job list's",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { world, write, remove, session, STOPPED } = await threaded(t, agent);
    agent.next(say("Scheduling."), hold(), listed);
    await write(PHONE, "/loop 10m deploy");
    await until("the turn holds", () => session().holding);
    await write(MAC, "/stop");
    await world.settle();
    assert.deepEqual(await remove(), STOPPED);
  },
);

test(
  "another's loop goes on when the removed sender wrote beside it and added no job",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { turn, remove, session } = await threaded(t, agent);
    await turn(MAC, [], [listed]);
    await turn(PHONE, [], [listed]);
    await turn(MAC, [], [listed]);
    assert.deepEqual(await remove(), []);
    assert.equal(session().closed, false);
  },
);

test("an empty list of jobs clears the senders of the jobs", LIMIT, async (t) => {
  const agent = new Working();
  const { turn, remove } = await threaded(t, agent);
  await turn(PHONE, [], [listed]);
  await turn(MAC);
  assert.deepEqual(await remove(), []);
});

test(
  "after a restart, the sender whose work was taken up again still stops the session",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { world, write, session } = await threaded(t, agent);
    agent.next(say("Working."), hold());
    await write(PHONE, "publish");
    await until("the turn holds", () => session().holding);
    world.sessions.markCut();
    await world.sessions.closeAll();
    agent.next(say("Going on."), hold());
    const next = await MessagesWorld.make(t, { agent, resumes: true, restartOf: world });
    await next.inbound.caughtUp?.();
    await until("the work is taken up", () => agent.sessions[1]?.holding === true);
    const reached = next.inbound.removed?.(new Set([PHONE])) ?? [];
    await Promise.all(reached.map((entry) => entry.done));
    assert.deepEqual(
      reached.map(({ closes }) => closes),
      [true],
    );
    assert.equal(agent.sessions[1]?.closed, true);
  },
);

/** `sender` sends a command, one that runs until something stops it by default, and confirms it. */
async function confirmed(
  world: MessagesWorld,
  ref: ThreadRef,
  write: (sender: string, text: string) => Promise<void>,
  sender: string,
  command = "touch started && sleep 30",
) {
  const sending = write(sender, `!${command}`);
  const asked = await world.asked("shell", ref);
  await world.chat.as(OWNER).answers(asked.requestId, { type: "shell", run: true });
  await sending;
}

/** The confirmed command runs. No `settle` while it does: it goes on for as long as nobody stops it. */
const started = (world: MessagesWorld) =>
  untilSoon("the command runs", () => existsSync(join(world.folder, "started")));

test(
  "a turn of the removed sender that ended well with no list of jobs is not the job list's",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { turn, write, remove, session } = await threaded(t, agent);
    await turn(PHONE, [], []); // as `/context` and `/compact`, which run no Stop hook
    agent.next(say("Working."), hold(), NO_JOBS);
    await write(MAC, "do it");
    await until("the turn holds", () => session().holding);
    assert.deepEqual(await remove(), []);
    assert.equal(session().closed, false);
  },
);

test(
  "a turn of the removed sender that failed before any list counts as the job list's",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { turn, remove, STOPPED } = await threaded(t, agent);
    await turn(PHONE, [], [fail("boom")]);
    assert.deepEqual(await remove(), STOPPED);
  },
);

test(
  "a turn of the removed sender whose process was lost before any list counts as the job list's",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { world, write, remove, session, STOPPED } = await threaded(t, agent);
    agent.next(say("Scheduling."), hold());
    await write(PHONE, "/loop 10m deploy");
    await until("the turn holds", () => session().holding);
    session().kill();
    await world.settle();
    agent.next(say("Again."), listed);
    await write(MAC, "go on");
    await world.settle();
    assert.deepEqual(await remove(), STOPPED);
  },
);

test(
  "a job with the words of one already listed is new: it takes the sender of its turn",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { turn, remove, STOPPED } = await threaded(t, agent);
    const both = scheduledJobs([JOB, { ...JOB, id: "job-2" }]);
    await turn(MAC, [], [listed]);
    await turn(PHONE, [], [both]);
    await turn(MAC, [], [both]);
    assert.deepEqual(await remove(), STOPPED);
  },
);

test("a job listed in a turn takes the sender of a prompt folded in after it", LIMIT, async (t) => {
  const agent = new Working();
  const { world, write, remove, session, STOPPED } = await threaded(t, agent);
  agent.next(say("Scheduling."), hold(), say("Both."));
  await write(MAC, "/loop 10m deploy");
  await until("the turn holds", () => session().holding);
  session().emit({ type: "scheduled_jobs", jobs: [JOB] });
  await world.settle();
  await write(PHONE, "and tell me");
  await world.settle();
  session().release();
  await world.settle();
  assert.deepEqual(await remove(), STOPPED);
});

test("the tasks of a process that was lost are nobody's any more", LIMIT, async (t) => {
  const agent = new Declaring();
  const { world, turn, remove, session } = await threaded(t, agent);
  await turn(PHONE);
  await turn(MAC, [task("task-1"), { type: "tasks_live", taskIds: ["task-1"] }]);
  session().kill();
  await world.settle();
  assert.deepEqual(await remove(), []);
});

test("the tasks a /stop ended with their process are nobody's any more", LIMIT, async (t) => {
  const agent = new Declaring();
  const { world, turn, write, remove } = await threaded(t, agent);
  await turn(PHONE, [task("task-1"), { type: "tasks_live", taskIds: ["task-1"] }]);
  await write(MAC, "/stop");
  await world.settle();
  assert.deepEqual(await remove(), []);
});

test("the mark of cut work keeps the senders of the job list", LIMIT, async (t) => {
  const agent = new Working();
  const { world, ref, turn, write, session } = await threaded(t, agent);
  await turn(PHONE, [], [listed]);
  agent.next(say("Working."), hold(), listed);
  await write(MAC, "go on");
  await until("the turn holds", () => session().holding);
  world.sessions.markCut();
  const origins = world.state.thread(ref.channel, ref.thread)?.restart?.origins;
  assert.deepEqual([...(origins ?? [])].sort(), [MAC, PHONE]);
});

test("a removed sender is in no mark of later work", LIMIT, async (t) => {
  const agent = new Declaring();
  const { world, ref, turn, write, remove, session } = await threaded(t, agent);
  await turn(PHONE);
  assert.deepEqual(await remove(), []);
  agent.next(say("Working."), hold(), NO_JOBS);
  await write(MAC, "do it");
  await until("the turn holds", () => session().holding);
  session().emit({ type: "tasks_live", taskIds: ["ghost"] });
  await world.settle();
  world.sessions.markCut();
  assert.deepEqual(world.state.thread(ref.channel, ref.thread)?.restart?.origins, [MAC]);
});

test(
  "a removed sender's loop that comes back with the session marks nothing as theirs",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { world, ref, turn, write, remove, STOPPED } = await threaded(t, agent);
    await turn(PHONE, [], [listed]);
    assert.deepEqual(await remove(), STOPPED);
    agent.next(say("Working."), hold(), listed);
    await write(MAC, "go on");
    await until("the turn holds", () => agent.sessions[1]?.holding === true);
    agent.sessions[1]?.emit(task("task-1"));
    await world.settle();
    agent.sessions[1]?.release();
    await world.settle();
    // The Mac's task ends: the agent opens the turn that reports it.
    agent.sessions[1]?.emit(ended("task-1"));
    await world.settle();
    agent.sessions[1]?.emit({ type: "text_delta", text: "Report." });
    await world.settle();
    world.sessions.markCut();
    assert.deepEqual(world.state.thread(ref.channel, ref.thread)?.restart?.origins, [MAC]);
  },
);

test(
  "a prompt handed to the agent and not begun is listed as not sent by a removal's close",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { world, ref, turn, write, remove, session, STOPPED } = await threaded(t, agent);
    await turn(PHONE, [task("task-1")]);
    let open = () => {};
    session().playGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    agent.next(say("Working."));
    const sent = session().prompts.length;
    await write(MAC, "do it");
    await until("the agent has the prompt", () => session().prompts.length === sent + 1);
    const removing = remove();
    // The stop waits for the turn it cut to end, which the gate holds: that wait runs out.
    await world.settle();
    await world.clock.advance(STOP_TAIL_WAIT);
    // The agent's close waits for the held turn in its turn.
    await until("the session is closing", () => session().closed);
    open();
    assert.deepEqual(await removing, STOPPED);
    const shown = world.shown(ref).join("\n");
    assert.match(shown, /1 message was not sent because a device was removed/);
    assert.equal(shown.match(/was not sent/g)?.length, 1);
    assert.match(shown, /- "do it"/);
  },
);

test(
  "the prompts queued in a session a removal closes are listed as not sent because of it",
  LIMIT,
  async (t) => {
    const agent = new Queued();
    const { world, ref, turn, write, remove, session, STOPPED } = await threaded(t, agent);
    await turn(PHONE, [task("task-1")]);
    agent.next(say("Working."), hold());
    await write(MAC, "do it");
    await until("the turn holds", () => session().holding);
    await write(MAC, "and that");
    await world.settle();
    assert.deepEqual(await remove(), STOPPED);
    const shown = world.shown(ref).join("\n");
    assert.match(shown, /1 message was not sent because a device was removed/);
    assert.doesNotMatch(shown, /because you stopped it/);
  },
);

test(
  "a prompt waiting behind another's command in a session a removal closes says why too",
  LIMIT,
  async (t) => {
    const agent = new PlainAgent({ shell: {}, scheduledJobs: true });
    const { world, ref, write, remove, STOPPED } = await threaded(t, agent, {
      first: [say("Ready."), NO_JOBS],
    });
    agent.next(say("Scheduled."), listed);
    await write(PHONE, "/loop 10m deploy");
    await world.settle();
    await confirmed(world, ref, write, MAC);
    await started(world);
    await write(MAC, "and that");
    assert.deepEqual(await remove(), STOPPED);
    const shown = world.shown(ref).join("\n");
    assert.match(shown, /1 message was not sent because a device was removed/);
    assert.doesNotMatch(shown, /because you stopped it/);
  },
);

test(
  "another's work is told ended though a removed sender's prompt behind it is dropped",
  LIMIT,
  async (t) => {
    const agent = new Queued();
    const { world, write, remove, session } = await threaded(t, agent);
    const before = workEnds(world.chat).length;
    agent.next(say("Working."), hold());
    await write(MAC, "do it");
    await until("the turn holds", () => session().holding);
    await write(PHONE, "and this");
    await world.settle();
    assert.deepEqual(await remove(), []);
    session().release();
    await world.settle();
    assert.equal(workEnds(world.chat).length, before + 1);
  },
);

test(
  "another's finished work is told ended though the removed sender's command behind it is stopped",
  LIMIT,
  async (t) => {
    const agent = new PlainAgent({ shell: {} });
    const { world, ref, write, remove, session, DROPPED } = await threaded(t, agent);
    const before = workEnds(world.chat).length;
    agent.next(say("Working."), hold());
    await write(MAC, "do it");
    await until("the turn holds", () => session().holding);
    await confirmed(world, ref, write, PHONE);
    session().release();
    await started(world);
    assert.equal(workEnds(world.chat).length, before, "the command behind holds the end");
    assert.deepEqual(await remove(), DROPPED);
    await world.settle();
    assert.equal(workEnds(world.chat).length, before + 1);
  },
);

// The flows ask one question at a time in a thread (the arrival lock): the two are asked directly.
test(
  "a removed sender's question is cancelled alone, another's in the thread stands",
  LIMIT,
  async (t) => {
    const agent = new PlainAgent({ shell: {} });
    const { world, ref } = await threaded(t, agent);
    const session = world.sessions.get(ref.channel, ref.thread);
    assert.ok(session !== null);
    const ask = (signal?: AbortSignal) =>
      askOwner(world.deps, new Talk(world.deps), ref, session, {
        kind: "shell",
        title: "Run it?",
        signal,
        request: (requestId) => ({ type: "shell", requestId, command: "echo", folder: "" }),
      });
    const other = ask();
    await until("the first asks", () => world.chat.requests().length === 1);
    const [first] = world.chat.requests();
    assert.ok(first !== undefined);
    const sender = new AbortController();
    const removedOne = ask(sender.signal);
    await until("both ask", () => world.chat.requests().length === 2);
    sender.abort(new SenderRemoved());
    assert.equal(await removedOne, null);
    assert.equal(world.chat.requests().length, 1, "the other question stands");
    await world.chat.as(OWNER).answers(first.requestId, { type: "shell", run: false });
    await other;
  },
);

test(
  "another's command not yet run is listed when a removal closes its session",
  LIMIT,
  async (t) => {
    const agent = new Shelled();
    const { world, ref, turn, write, remove, session, STOPPED } = await threaded(t, agent, {
      first: [say("Ready.")],
    });
    await turn(PHONE, [task("task-1")], []);
    agent.next(say("Working."), hold());
    await write(MAC, "do it");
    await until("the turn holds", () => session().holding);
    agent.next(say("Second."), hold());
    await write(MAC, "and that");
    await world.settle();
    await confirmed(world, ref, write, MAC, "echo hi");
    await world.settle();
    assert.deepEqual(await remove(), STOPPED);
    assert.match(
      world.shown(ref).join("\n"),
      /not sent because a device was removed: send it again\.\n- "!echo hi"/,
    );
  },
);

test(
  "a queued prompt is still listed when the agent never ends the turn a removal interrupts",
  LIMIT,
  async (t) => {
    const agent = new Queued();
    const { world, ref, turn, write, session } = await threaded(t, agent);
    await turn(PHONE, [task("task-1")]);
    agent.next(say("Working."), hold());
    await write(MAC, "do it");
    await until("the turn holds", () => session().holding);
    await write(MAC, "and that");
    await world.settle();
    agent.beforeInterrupt = () => false;
    const [entry] = world.inbound.removed?.(new Set([PHONE])) ?? [];
    await world.settle();
    await world.clock.advance(16);
    await entry?.done;
    await world.settle();
    assert.match(
      world.shown(ref).join("\n"),
      /not sent because a device was removed: send it again\.\n- "and that"/,
    );
  },
);

/**
 * `sender`'s command ran and waits to be sent: the connect lock the worker takes next is held.
 * The call returned lets it go.
 */
async function ranAndWaits(
  world: MessagesWorld,
  ref: ThreadRef,
  write: (sender: string, text: string) => Promise<void>,
  sender: string,
): Promise<() => void> {
  const session = world.sessions.get(ref.channel, ref.thread) as unknown as {
    shellStop: unknown;
    connectLock: Mutex;
  };
  const release = join(world.folder, "release");
  const command = `while [ ! -f ${release} ]; do sleep 0.02; done; echo $((6*7))`;
  await confirmed(world, ref, write, sender, command);
  await untilSoon("the command runs", () => session.shellStop !== null);
  const free = await session.connectLock.acquire();
  writeFileSync(release, "");
  await untilSoon("the command ended", () => session.shellStop === null);
  return free;
}

test(
  "a removed sender's command that ran says the removal kept it from the agent",
  LIMIT,
  async (t) => {
    const agent = new PlainAgent({ shell: {} });
    const { world, ref, write, remove, sent } = await threaded(t, agent);
    const free = await ranAndWaits(world, ref, write, PHONE);
    assert.deepEqual(await remove(), []);
    free();
    await world.settle();
    const shown = world.shown(ref).join("\n");
    assert.match(shown, /^42$/m);
    assert.match(shown, /Not told to the agent: a device was removed\./);
    assert.doesNotMatch(shown, /you stopped/);
    assert.equal((await sent()).length, 1, "the first prompt alone");
  },
);

test(
  "another's command that ran keeps its output when a removal closes the session",
  LIMIT,
  async (t) => {
    const agent = new PlainAgent({ shell: {}, scheduledJobs: true });
    const { world, ref, write } = await threaded(t, agent);
    agent.next(say("Scheduled."), listed);
    await write(PHONE, "/loop 10m deploy");
    await world.settle();
    const free = await ranAndWaits(world, ref, write, MAC);
    const reached = world.inbound.removed?.(new Set([PHONE])) ?? [];
    assert.deepEqual(
      reached.map((entry) => entry.closes),
      [true],
    );
    await world.settle();
    free();
    await Promise.all(reached.map((entry) => entry.done));
    await world.settle();
    const shown = world.shown(ref).join("\n");
    assert.match(shown, /^42$/m);
    assert.match(shown, /Not told to the agent: a device was removed\./);
    assert.doesNotMatch(shown, /you stopped/);
  },
);

test(
  "another's command still running says it was stopped when a removal closes the session",
  LIMIT,
  async (t) => {
    const agent = new PlainAgent({ shell: {}, scheduledJobs: true });
    const { world, ref, write } = await threaded(t, agent);
    agent.next(say("Scheduled."), listed);
    await write(PHONE, "/loop 10m deploy");
    await world.settle();
    await confirmed(world, ref, write, MAC, "echo part; touch started && sleep 30");
    await started(world);
    const reached = world.inbound.removed?.(new Set([PHONE])) ?? [];
    await Promise.all(reached.map((entry) => entry.done));
    await world.settle();
    const shown = world.shown(ref).join("\n");
    assert.match(shown, /Stopped after/);
    assert.match(shown, /^part$/m);
    assert.match(shown, /Not told to the agent: a device was removed\./);
  },
);

test(
  "a prompt a removal's stop cuts as its turn begins is listed as not sent because of it",
  LIMIT,
  async (t) => {
    const agent = new Working();
    const { world, ref, turn, write } = await threaded(t, agent);
    await turn(PHONE, [task("task-1")]);
    const [process] = agent.sessions;
    assert.ok(process !== undefined);
    let open = () => {};
    process.playGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    await write(MAC, "and that");
    await until("sent", () => process.prompts.length === 3);
    const reached = world.inbound.removed?.(new Set([PHONE])) ?? [];
    await world.settle();
    open();
    await Promise.all(reached.map((entry) => entry.done));
    await world.settle();
    const shown = world.shown(ref).join("\n");
    assert.match(shown, /not sent because a device was removed: send it again\.\n- "and that"/);
    assert.doesNotMatch(shown, /because you stopped it/);
  },
);
