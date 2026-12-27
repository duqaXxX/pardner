/**
 * Whether a thread reads running in the app for as long as its bot works on it, end to end: the
 * recorded SDK streams through the Claude back end's events and the engine, the bot's kind 8 over
 * a real relay process, and the app's own reading of what the relay holds. The clock of the bot's
 * state writers is never advanced, so nothing here waits for an interval.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { emptyReading, setOwn, takeViews } from "../../../../app/pages/shared/reading/reading.ts";
import { threadState } from "../../../../app/pages/shared/reading/thread.ts";
import { botStateSource } from "../../../../src/core/bot-state.ts";
import { hex, stepClock } from "../../../chat/relay/relay-rig.ts";
import { DARWIN } from "../../../relay/process-support.ts";
import { HOSTS } from "../../../support/github-host.ts";
import {
  harnessFor,
  type Item,
  isRecord,
  isResult,
  isSystem,
  sdkMessages,
} from "../../../support/sessions.ts";
import { renamedShell, splitShell, withResult } from "../sessions/helpers.ts";
import { relayWorld } from "./relay-session.ts";

type World = Awaited<ReturnType<typeof relayWorld>>;

async function started(t: TestContext, ...scripts: Item[][][]) {
  const step = stepClock();
  const w = await relayWorld(t, { botState: true, stateClock: step.clock });
  try {
    const h = harnessFor(t, {}, w.setup)(...scripts.map((turns) => ({ turns })));
    w.b.botState?.source(
      botStateSource({
        state: h.state,
        sessions: h.manager,
        agent: h.backend,
        hosts: HOSTS,
        usage: () => null,
      }),
    );
    await w.attach(h);
    await w.connect();
    // The channel's first state: every later one is a change within the same minute.
    await w.b.until(async () => (await working(w)).length === 1);
    return { w, h };
  } catch (error) {
    await w.cleanUp();
    throw error;
  }
}

/** The threads each kind 8 the relay holds names as working, in the relay's order. */
async function working(w: World): Promise<string[][]> {
  const held = await w.r.held();
  return held.messages
    .filter((m) => m.kind === 8)
    .map((m) =>
      (w.r.body(m) as { working: { sender: string; name: string }[] }).working.map(
        (root) => root.sender + root.name,
      ),
    );
}

/** Waits until the newest kind 8 names exactly `threads`. */
const names = (w: World, ...threads: string[]) =>
  w.b.until(async () => {
    const newest = (await working(w)).at(-1);
    return newest?.length === threads.length && threads.every((id) => newest.includes(id));
  });

const turnEnds = (w: World, count: number) =>
  w.b.until(
    async () =>
      // The lines under the replies: the mark of a work's end is a turn-end with none.
      (await w.read()).texts.filter((x) => x.body.say === "turn-end" && x.body.markdown !== "")
        .length === count,
  );

/** What the app shows of `thread` after each message the relay holds. */
async function shown(w: World, thread: string): Promise<string[]> {
  const held = await w.r.held();
  let reading = setOwn(
    emptyReading(),
    new Set([hex(w.r.alice.first.id)]),
    new Set([hex(w.r.botId)]),
  );
  const states: string[] = [];
  held.messages.forEach((m, index) => {
    const { thread: _sealed, ...body } = w.r.body(m) as Record<string, unknown>;
    reading = takeViews(reading, [
      {
        do: "message",
        position: index + 1,
        channel: m.channel,
        sender: m.sender,
        name: m.name,
        epoch: m.epoch,
        time: 1_700_000_000_000 + index,
        kind: m.kind,
        blobs: [],
        again: false,
        ...(m.to && { to: m.to }),
        ...(m.re && { re: m.re }),
        ...(m.thread && { thread: m.thread }),
        text: JSON.stringify(body),
      } as never,
    ]);
    const read = reading.channels.get(w.channel)?.threads.get(thread);
    if (read) states.push(threadState(read));
  });
  return states;
}

/** From the first message the app reads as work to the last, it never read anything else. */
async function ranWithoutAGap(w: World, thread = w.thread): Promise<void> {
  const states = await shown(w, thread);
  const span = states.slice(states.indexOf("running"), states.lastIndexOf("running") + 1);
  assert.deepEqual([...new Set(span)], ["running"], states.join(" "));
  assert.equal(states.at(-1), "idle", states.join(" "));
}

const isEndOfTask = (item: Item) =>
  isSystem(item, "task_updated") ||
  isSystem(item, "task_notification") ||
  isSystem(item, "background_tasks_changed");

test(
  "a task that ends by itself: running until the end of the turn that reports it, then idle",
  DARWIN,
  async (t) => {
    const [first, notice, injected] = splitShell();
    const { w, h } = await started(t, [first]);
    await w.begin("start it");
    await names(w, w.thread);
    await w.until((read) => read.answers.length === 1);
    h.clients[0]?.inject([...notice, ...withResult(injected, "Reported.")]);
    await turnEnds(w, 1);
    await names(w);
    await ranWithoutAGap(w);
  },
);

test(
  "Stop: idle with the bot's next state, and a new task right after it is told at once",
  DARWIN,
  async (t) => {
    const [first] = splitShell();
    const [second, notice, injected] = renamedShell();
    const { w, h } = await started(t, [first], [second]);
    await w.begin("start it");
    await names(w, w.thread);
    await w.until((read) => read.answers.length === 1);
    await w.prompt("/stop");
    await names(w);
    await turnEnds(w, 1);
    // The turn's end line comes before the answer to /stop, and the thread runs until that answer.
    await w.until((read) => read.answers.length === 2);
    assert.equal((await shown(w, w.thread)).at(-1), "idle");
    await w.prompt("start the other");
    await names(w, w.thread);
    await w.until((read) => read.answers.length >= 3);
    h.clients.at(-1)?.inject([...notice, ...withResult(injected, "Reported again.")]);
    await turnEnds(w, 2);
    await names(w);
    assert.equal((await shown(w, w.thread)).at(-1), "idle");
  },
);

test(
  "two threads of one channel that work at once are each named for as long as each works",
  DARWIN,
  async (t) => {
    const [first, notice, injected] = splitShell();
    const [second, notice2, injected2] = renamedShell();
    const { w, h } = await started(t, [first], [second]);
    const one = w.thread;
    await w.begin("start it");
    await names(w, one);
    await w.until((read) => read.answers.length === 1);
    const two = one.slice(0, 64) + (await w.prompt("in another thread", null));
    // Both threads use one folder, so the bot asks before it sends the second.
    await w.until((read) => read.requests.length === 1);
    const [ask] = (await w.read()).requests;
    assert.ok(ask);
    await w.answer(ask.name, { type: "hold", send: true });
    await names(w, one, two);
    h.clients[0]?.inject([...notice, ...withResult(injected, "Report one.")]);
    await names(w, two);
    await turnEnds(w, 1);
    h.clients[1]?.inject([...notice2, ...withResult(injected2, "Report two.")]);
    await names(w);
    await turnEnds(w, 2);
    assert.equal((await shown(w, one)).at(-1), "idle");
    assert.equal((await shown(w, two)).at(-1), "idle");
  },
);

test(
  "a task that ends inside its prompt's turn and is reported after it: running to the report's end",
  DARWIN,
  async (t) => {
    const [first, notice, injected] = splitShell();
    const end = first.findIndex(isResult);
    const { w, h } = await started(t, [first.slice(0, end)]);
    await w.begin("start it");
    await names(w, w.thread);
    h.clients[0]?.inject(notice.filter(isEndOfTask));
    await names(w);
    h.clients[0]?.inject(first.slice(end));
    await names(w, w.thread);
    h.clients[0]?.inject(withResult(injected, "Reported."));
    await turnEnds(w, 1);
    await names(w);
    await ranWithoutAGap(w);
  },
);

/** The recorded turn of a notification that said nothing (the report had been handed back). */
function emptyTurn(): Item[] {
  const all = sdkMessages("subagent-handback");
  const at = all.findIndex(
    (item) => isResult(item) && (item as { record: { num_turns?: number } }).record.num_turns === 0,
  );
  const init = all.slice(0, at).findLastIndex((item) => isSystem(item, "init"));
  return all.slice(init, at + 1);
}

/** The set of live tasks as the SDK says it, for two tasks no one recording holds together. */
function liveSet(...taskIds: string[]): Item {
  return {
    record: {
      type: "system",
      subtype: "background_tasks_changed",
      tasks: taskIds.map((task_id) => ({ task_id, task_type: "local_bash", description: "wait" })),
    },
  };
}

test(
  "two tasks that end inside one turn, the first one's report turn empty: running to the second report's end",
  DARWIN,
  async (t) => {
    const [first, notice, injected] = splitShell();
    const [second, notice2] = renamedShell();
    const end = first.findIndex(isResult);
    const secondCall = second.filter(
      (item) =>
        isSystem(item, "task_started") ||
        ((isRecord(item, "assistant") || isRecord(item, "user")) &&
          JSON.stringify(item).includes("toolu_01OTHER")),
    );
    const edges = (items: Item[]) =>
      items.filter((item) => isSystem(item, "task_updated") || isSystem(item, "task_notification"));
    const { w, h } = await started(t, [first.slice(0, end)]);
    await w.begin("start both");
    await names(w, w.thread);
    h.clients[0]?.inject([
      ...secondCall,
      liveSet("barbmqsk1", "bc41other"),
      ...edges(notice),
      liveSet("bc41other"),
      ...edges(notice2),
      liveSet(),
    ]);
    await names(w);
    h.clients[0]?.inject(first.slice(end));
    await names(w, w.thread);
    h.clients[0]?.inject([...emptyTurn(), ...withResult(injected, "Reported.")]);
    await turnEnds(w, 1);
    await names(w);
    await ranWithoutAGap(w);
  },
);
