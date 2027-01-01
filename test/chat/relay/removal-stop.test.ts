/**
 * A removed device's authority (design 2026-12-22, M2 and M3; advisory GHSA-6w55-5m3h-wwr7): what the bot does when it reads
 * that the log removed the device a prompt came from, with the real core behind `Inbound`. One test for each row of the design's
 * table "Why no prompt escapes", then the cases of the review: a removal read again, a message of an active device during the stop,
 * a reset that drops two devices of one thread, a panel request.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { refKey } from "../../../src/protocol/device-reader.ts";
import { head, rowOf } from "../../../src/protocol/items.ts";
import { ModeAgent } from "../../core/flows/mode-agent.ts";
import { hex } from "../../protocol/bot.ts";
import { OWNER } from "../../support/memory-chat.ts";
import {
  hold,
  PLAIN_CAPABILITIES,
  PlainAgent,
  say,
  scheduledJobs,
} from "../../support/plain-agent.ts";
import { settledTurn } from "../../support/settle.ts";
import { E1, inc, wait } from "./inbound-rig.ts";
import { removalRig } from "./removal-rig.ts";

const LIMIT = { timeout: 20000 };

class Background extends PlainAgent {
  override readonly capabilities = {
    ...PLAIN_CAPABILITIES,
    promptDuringTurn: true,
    backgroundTasks: true,
    scheduledJobs: true,
  };
}

type Rig = Awaited<ReturnType<typeof removalRig>>;
const agentOf = (r: Rig) => r.world.agent as PlainAgent;
const rows = (r: Rig) => r.queued.map((q) => rowOf(q.draft));
/** The prompt read, its start written and read back, and what follows from it. */
async function through(r: Rig) {
  await r.feed();
  await r.echo();
  await r.world.settle();
}
async function until(what: string, check: () => boolean): Promise<void> {
  for (let round = 0; round < 200 && !check(); round += 1) await settledTurn();
  assert.ok(check(), what);
}
const sentToAgent = (r: Rig) =>
  agentOf(r).sessions.flatMap((s) => s.prompts.map((p) => JSON.stringify(p.content)));

test(
  "pending: a prompt whose start is not read back is said not read, and its start runs nothing",
  LIMIT,
  async (t) => {
    const r = await removalRig(t);
    const thread = r.promptFrom(r.app, { text: "do it" });
    await r.feed(r.bot.place, false);
    r.removed(r.app);
    assert.deepEqual(rows(r), [], "nothing is written before the reading ends");
    await r.feed();
    assert.deepEqual(rows(r), ["not-run"]);
    const key = refKey({
      device: r.app.id,
      name: (r.seq.items[0] as { header: { name: Uint8Array } }).header.name,
    });
    assert.equal(r.decisions.get(key), "removed", "decided for good, and stored");
    await r.echo();
    await r.world.settle();
    assert.deepEqual(sentToAgent(r), []);
    assert.deepEqual(r.stops, [], "nothing was handed on: nothing to stop");
    assert.ok(!r.world.shown(r.ref(thread)).length);
  },
);

test(
  "blob wait: the removal read behind a prompt that waits for its file is taken right after the prompt is read again",
  LIMIT,
  async (t) => {
    const r = await removalRig(t);
    const png = { bytes: Uint8Array.of(1), type: "image/png", name: "1.png" };
    const item = r.prompt({ text: "see" }, r.bot.id, [png]);
    await r.feed();
    assert.equal(r.fetching.asked.length, 1);
    r.removed(r.app); // behind the waiting message
    assert.deepEqual(rows(r), [], "nothing decided meanwhile");
    const asked = r.fetching.asked[0];
    const file = (item as unknown as { files: { id: Uint8Array; blob: Uint8Array }[] }).files.find(
      (f) => hex(f.id) === hex(asked?.blob as Uint8Array),
    );
    asked?.answer(file?.blob);
    await wait();
    assert.deepEqual(rows(r), [], "the removal is read: nothing before the rest");
    r.inbound.take({ do: "rest", first: false });
    await wait();
    assert.deepEqual(rows(r), ["not-run"], "said not read, never started");
    await r.echo();
    await r.world.settle();
    assert.deepEqual(sentToAgent(r), []);
  },
);

test(
  "in the chain: a prompt decided started and waiting for its turn in the chain is refused at the hand-on",
  LIMIT,
  async (t) => {
    const r = await removalRig(t);
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const change = r.store.change.bind(r.store);
    r.store.change = async (edit) => {
      await gate;
      return change(edit);
    };
    r.promptFrom(r.app, { text: "do it" });
    await r.feed();
    await r.echo(); // its start is read back: the hand-on waits in the chain for the store
    r.removed(r.app);
    open();
    await r.world.settle();
    await wait();
    assert.deepEqual(sentToAgent(r), [], "never run");
    assert.ok(rows(r).includes("ended"), "its turn is ended");
    assert.deepEqual(r.stops, []);
    assert.equal([...r.decisions.values()].at(-1), "removed");
  },
);

test(
  "waiting on #closing: a prompt of the removed device that waits for a thread's close is refused when it goes on",
  LIMIT,
  async (t) => {
    const r = await removalRig(t);
    const agent = agentOf(r);
    agent.next(say("Working."), hold());
    const thread = r.promptFrom(r.other, { text: "first" }); // the other device's turn, running
    await through(r);
    await until("it runs", () => agent.sessions[0]?.holding === true);
    let open!: () => void;
    r.stopping.gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    r.removed(r.other); // its thread is being stopped and closed: `#closing`
    r.promptFrom(r.app, { text: "second" }, thread); // the app's prompt into that thread waits for the close
    await through(r);
    r.removed(r.app); // and the app is removed while it waits
    open();
    await until("the stop ended", () => r.told.length >= 1);
    await r.world.settle();
    await wait();
    assert.ok(!sentToAgent(r).some((p) => p.includes("second")), "the app's prompt never ran");
    assert.ok(rows(r).includes("ended"), "its turn is ended");
  },
);

test(
  "in the core's queue: what the removed device queued behind its own running turn is never sent, and every turn of it is cut",
  LIMIT,
  async (t) => {
    const r = await removalRig(t);
    const agent = agentOf(r);
    agent.next(say("Working."), hold());
    const thread = r.promptFrom(r.app, { text: "first" });
    await through(r);
    await until("it runs", () => agent.sessions[0]?.holding === true);
    r.promptFrom(r.app, { text: "queued behind it" }, thread);
    await through(r);
    r.queued.length = 0;
    r.removed(r.app);
    await until("the stop ended", () => r.told.length === 1);
    await r.world.settle();
    assert.ok(!sentToAgent(r).some((p) => p.includes("queued behind it")));
    assert.equal(agent.sessions[0]?.closed, true, "its process is closed");
    assert.deepEqual(rows(r), ["ended", "ended"], "each of its turns is cut");
    assert.deepEqual(r.stops, [{ thread, closes: true }]);
    assert.deepEqual(r.told, [thread], "one line for the thread");
  },
);

test(
  "a same-folder hold: a message held for another session's work in its folder is cancelled by the stop",
  LIMIT,
  async (t) => {
    const r = await removalRig(t);
    const agent = agentOf(r);
    agent.next(say("Working."), hold());
    r.promptFrom(r.other, { text: "busy elsewhere" }); // another thread, busy in the same folder
    await through(r);
    await until("it runs", () => agent.sessions[0]?.holding === true);
    const thread = r.promptFrom(r.app, { text: "held" });
    await through(r);
    assert.equal(r.world.chat.requests().length, 1, "the owner is asked: send anyway?");
    r.removed(r.app);
    await until("the question is gone", () => r.world.chat.requests().length === 0);
    await r.world.settle();
    await wait();
    assert.ok(!sentToAgent(r).some((p) => p.includes("held")), "never sent");
    assert.deepEqual(r.stops, [], "nothing that ran was stopped");
    assert.deepEqual(r.told, [], `no line in ${thread}`);
    assert.equal(agent.sessions[0]?.closed, false, "the other device's thread is not touched");
  },
);

test(
  "a shell confirmation: a command the removed device sent and nobody confirmed is cancelled by the stop",
  LIMIT,
  async (t) => {
    const agent = new PlainAgent({ shell: {} });
    const r = await removalRig(t, { agent });
    agent.next(say("Ready."));
    const thread = r.promptFrom(r.app, { text: "start" });
    await through(r);
    r.promptFrom(r.app, { text: "!echo hi" }, thread);
    await through(r);
    await r.world.asked("shell", r.ref(thread)); // the owner is asked to confirm the command
    r.removed(r.app);
    const asked = () => r.world.chat.requests().filter((open) => open.request.type === "shell");
    await until("the question is gone", () => asked().length === 0);
    await r.world.settle();
    await wait();
    assert.ok(!sentToAgent(r).some((p) => p.includes("ran echo")), "the command did not run");
    assert.deepEqual(r.stops, [], "nothing that ran was stopped");
    assert.deepEqual(r.told, [], `no line in ${thread}`);
  },
);

test(
  "a command of the removed device that runs is stopped and the thread told, its session kept",
  LIMIT,
  async (t) => {
    const agent = new PlainAgent({ shell: {} });
    const r = await removalRig(t, { agent });
    agent.next(say("Ready."));
    const thread = r.promptFrom(r.app, { text: "start" });
    await through(r);
    r.promptFrom(r.app, { text: "!touch started && sleep 30" }, thread);
    await through(r);
    const asked = await r.world.asked("shell", r.ref(thread));
    await r.world.chat.as(OWNER).answers(asked.requestId, { type: "shell", run: true });
    // Real time, and no settle while the command runs: it goes on until something stops it.
    const marker = join(r.world.folder, "started");
    for (let round = 0; round < 1000 && !existsSync(marker); round += 1) await sleep(10);
    assert.ok(existsSync(marker), "the command runs");
    r.removed(r.app);
    await until("the stop ended", () => r.told.length === 1);
    await r.world.settle();
    assert.deepEqual(r.stops, [{ thread, closes: false }]);
    assert.deepEqual(r.told, [thread]);
    assert.equal(agent.sessions[0]?.closed, false);
  },
);

test(
  "running: a turn of the removed device is stopped, its process closed, the turn cut and the thread told",
  LIMIT,
  async (t) => {
    const r = await removalRig(t);
    const agent = agentOf(r);
    agent.next(say("Working."), hold());
    const thread = r.promptFrom(r.app, { text: "do it" });
    await through(r);
    await until("it runs", () => agent.sessions[0]?.holding === true);
    r.queued.length = 0;
    r.removed(r.app);
    await until("the stop ended", () => r.told.length === 1);
    assert.equal(agent.sessions[0]?.closed, true);
    assert.deepEqual(rows(r), ["ended"]);
    assert.deepEqual(r.told, [thread]);
    assert.ok(
      !r.world.shown(r.ref(thread)).some((l) => l === "Nothing is running in this session."),
      "the core says nothing of its own",
    );
  },
);

test(
  "finished with a background task: the thread is stopped and closed after its turn ended",
  LIMIT,
  async (t) => {
    const agent = new Background();
    const r = await removalRig(t, { agent });
    agent.next(say("Started."), hold());
    const thread = r.promptFrom(r.app, { text: "start a long job" });
    await through(r);
    await until("it runs", () => agent.sessions[0]?.holding === true);
    agent.sessions[0]?.emit({
      type: "task_started",
      taskId: "task-1",
      kind: "other",
      taskType: null,
      description: "long job",
      callId: null,
      agentType: null,
      effort: null,
      background: true,
      parentTaskId: null,
    });
    await settledTurn();
    agent.sessions[0]?.release();
    await r.world.settle();
    await r.echo(); // the answer is queued: the prompt is done
    r.queued.length = 0;
    r.removed(r.app);
    await until("the stop ended", () => r.told.length === 1);
    assert.equal(agent.sessions[0]?.closed, true, "the process that ran the task is closed");
    assert.deepEqual(rows(r), [], "its turn was answered: nothing to cut");
    assert.deepEqual(
      r.stops.map((s) => s.thread),
      [thread],
    );
  },
);

test(
  "another device's session with a background agent is untouched by one answered prompt of the removed device",
  LIMIT,
  async (t) => {
    const agent = new Background();
    const r = await removalRig(t, { agent });
    // Each turn that ends lists the jobs, as the agent's Stop hook does.
    agent.next(say("Started."), hold(), scheduledJobs([]));
    const thread = r.promptFrom(r.other, { text: "start the agents" });
    await through(r);
    await until("it runs", () => agent.sessions[0]?.holding === true);
    agent.sessions[0]?.emit({
      type: "task_started",
      taskId: "task-1",
      kind: "other",
      taskType: null,
      description: "long job",
      callId: null,
      agentType: null,
      effort: null,
      background: true,
      parentTaskId: null,
    });
    await settledTurn();
    agent.sessions[0]?.release();
    await r.world.settle();
    await r.echo();
    agent.next(say("Answered."), scheduledJobs([]));
    r.promptFrom(r.app, { text: "one question" }, thread);
    await through(r);
    await r.echo();
    r.queued.length = 0;
    r.removed(r.app);
    await r.world.settle();
    await wait();
    assert.equal(agent.sessions[0]?.closed, false, "the agents go on");
    assert.deepEqual(r.stops, []);
    assert.deepEqual(r.told, [], "no line in the thread");
    assert.deepEqual(rows(r), []);
  },
);

test(
  "a scheduled loop the removed device started: the process that holds the job is closed",
  LIMIT,
  async (t) => {
    const agent = new PlainAgent({ scheduledJobs: true });
    const r = await removalRig(t, { agent });
    // The list comes after the turn's text, as the agent's Stop hook does.
    agent.next(
      say("Scheduled."),
      scheduledJobs([{ id: "job-1", schedule: "*/10 * * * *", recurring: true, prompt: "deploy" }]),
    );
    r.promptFrom(r.app, { text: "/loop 10m deploy" });
    await through(r);
    await r.echo();
    r.removed(r.app);
    await until("the stop ended", () => r.stops.length === 1);
    await r.world.settle();
    assert.equal(agent.sessions[0]?.closed, true);
  },
);

test(
  "a reply of the removed device read before its removal and still in the chain is not handed on",
  LIMIT,
  async (t) => {
    const r = await removalRig(t);
    const root = { device: r.other.id, name: new Uint8Array(16).fill(9) };
    const asked = r.bot.say({
      ...head("request"),
      re: { device: r.bot.id, name: new Uint8Array(16).fill(60) },
      name: new Uint8Array(16).fill(1),
      thread: root,
      content: JSON.stringify({ request: { type: "permission" }, title: "x" }),
    });
    r.bot.flush(r.seq, E1, inc);
    r.inbound.expect(asked.name, {
      requestId: "id1",
      ref: { channel: "c", thread: "t" },
      type: "permission",
    });
    await r.feed();
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const change = r.store.change.bind(r.store);
    r.store.change = async (edit) => {
      await gate;
      return change(edit);
    };
    r.app.say({
      ...head("decision"),
      to: r.bot.id,
      thread: root,
      re: { device: r.bot.id, name: asked.name },
      content: JSON.stringify({ answer: { type: "permission", allow: true } }),
    });
    r.app.flush(r.seq, E1, inc);
    await r.feed();
    await r.echo();
    r.removed(r.app);
    open();
    await wait();
    await r.world.settle();
    assert.deepEqual(r.answers, [], "the answer never reached the core");
    assert.deepEqual(rows(r), [], "a decision has no turn, so nothing is said of it");
  },
);

test(
  "S1: a removal read again after a new incarnation stops nothing, and another device's turn keeps running",
  LIMIT,
  async (t) => {
    const r = await removalRig(t);
    const agent = agentOf(r);
    agent.next(say("Working."), hold());
    const thread = r.promptFrom(r.app, { text: "from the app" });
    await through(r);
    await until("it runs", () => agent.sessions[0]?.holding === true);
    r.removed(r.app);
    await until("the stop ended", () => r.told.length === 1);
    agent.next(say("Working."), hold());
    r.promptFrom(r.other, { text: "from the other" }, thread);
    await through(r);
    await until("the other's turn runs", () => agent.sessions[1]?.holding === true);
    // the relay started again: the reading starts from position 0 and says the removal again
    r.inbound.take({ do: "incarnation", incarnation: inc, first: false, changed: true });
    r.removed(r.app);
    await r.world.settle();
    assert.equal(r.stops.length, 1, "not stopped again");
    assert.deepEqual(r.told, [thread], "no new line");
    assert.equal(agent.sessions[1]?.closed, false, "the other device's turn still runs");
  },
);

test(
  "S2: a message of an active device that arrives during the stop reaches the next session",
  LIMIT,
  async (t) => {
    const r = await removalRig(t);
    const agent = agentOf(r);
    agent.next(say("Working."), hold());
    const thread = r.promptFrom(r.app, { text: "from the app" });
    await through(r);
    await until("it runs", () => agent.sessions[0]?.holding === true);
    let open!: () => void;
    r.stopping.gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    r.removed(r.app);
    agent.next(say("For the other."));
    r.promptFrom(r.other, { text: "from the other" }, thread);
    await through(r); // read, its start read back: the hand-on waits on the thread's close
    assert.ok(!sentToAgent(r).some((p) => p.includes("from the other")), "not yet");
    open();
    await until("the other's prompt reached the agent", () =>
      sentToAgent(r).some((p) => p.includes("from the other")),
    );
    assert.equal(agent.sessions[0]?.closed, true);
    assert.equal(agent.sessions.length, 2, "in a second process");
  },
);

test(
  "a reset that drops two devices which shared a thread stops it once and writes one line",
  LIMIT,
  async (t) => {
    const r = await removalRig(t);
    const agent = agentOf(r);
    agent.next(say("Working."), hold());
    const thread = r.promptFrom(r.app, { text: "from the app" });
    await through(r);
    await until("it runs", () => agent.sessions[0]?.holding === true);
    r.promptFrom(r.other, { text: "from the other" }, thread);
    await through(r);
    r.removed(r.app, r.other);
    await until("the stop ended", () => r.told.length >= 1);
    await r.world.settle();
    assert.deepEqual(
      r.stops.map((s) => s.thread),
      [thread],
      "stopped once",
    );
    assert.deepEqual(r.told, [thread], "one line");
  },
);

test(
  "a control of the removed device in flight is ended, stops no session, and its late answer writes nothing",
  LIMIT,
  async (t) => {
    const r = await removalRig(t);
    let finish!: (answer: unknown) => void;
    r.panels.run = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    r.control({ panel: "usage" });
    await through(r);
    r.queued.length = 0;
    r.removed(r.app);
    await r.world.settle();
    assert.deepEqual(r.stops, [], "no session to stop");
    assert.deepEqual(
      rows(r),
      ["control-answer"],
      "a control is ended with its device (messages design 5)",
    );
    finish({ refusal: "no" });
    await wait();
    assert.deepEqual(rows(r), ["control-answer"]);
  },
);

test(
  "a set pending at the removal of its device changes nothing, and its control is ended",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({ models: true, words: { model: "model" } });
    const r = await removalRig(t, { agent });
    agent.next(say("Working."), hold());
    const thread = r.promptFrom(r.other, { text: "from the other" });
    await through(r);
    await until("it runs", () => agent.sessions[0]?.holding === true);
    r.control({ do: "set", model: "big", thread });
    await through(r);
    r.queued.length = 0;
    r.removed(r.app);
    await r.world.settle();
    assert.deepEqual(rows(r), ["control-answer"]);
    agent.sessions[0]?.release();
    await r.world.settle(60);
    assert.deepEqual(agent.recorded[0]?.models, [], "nothing applied after the removal");
    assert.deepEqual(rows(r).filter((row) => row === "control-answer").length, 1);
  },
);

test(
  "a message of an active device in a thread the removed device never wrote in is not touched",
  LIMIT,
  async (t) => {
    const r = await removalRig(t);
    const agent = agentOf(r);
    agent.next(say("Working."), hold());
    r.promptFrom(r.other, { text: "from the other" });
    await through(r);
    await until("it runs", () => agent.sessions[0]?.holding === true);
    r.removed(r.app);
    await r.world.settle();
    assert.deepEqual(r.stops, []);
    assert.equal(agent.sessions[0]?.closed, false);
  },
);

test(
  "why: a prompt not run and a turn ended because of a removal carry the reason",
  LIMIT,
  async (t) => {
    const r = await removalRig(t);
    r.promptFrom(r.app, { text: "do it" });
    await r.feed(r.bot.place, false);
    r.removed(r.app);
    await r.feed();
    assert.deepEqual(
      r.notices("not-run").map((d) => d.content),
      [JSON.stringify({ why: "removed" })],
    );

    const running = await removalRig(t);
    const agent = agentOf(running);
    agent.next(say("Working."), hold());
    running.promptFrom(running.app, { text: "first" });
    await through(running);
    await until("it runs", () => agent.sessions[0]?.holding === true);
    running.queued.length = 0;
    running.removed(running.app);
    await until("the stop ended", () => running.told.length === 1);
    assert.deepEqual(
      running.notices("ended").map((d) => d.content),
      [JSON.stringify({ ended: "removed" })],
    );
  },
);
