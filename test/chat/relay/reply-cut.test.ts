// What a deletion or a removal takes from a reply at work, and what it leaves.
import assert from "node:assert/strict";
import { test } from "node:test";
import { referenceOf } from "../../../src/chat/relay/hex.ts";
import { RelayProvider } from "../../../src/chat/relay/provider.ts";
import { rowOf } from "../../../src/protocol/items.ts";
import { hold, PLAIN_CAPABILITIES, PlainAgent, say } from "../../support/plain-agent.ts";
import { settledTurn } from "../../support/settle.ts";
import { rig, wait } from "./inbound-rig.ts";
import { inertOrder } from "./inert-order.ts";
import { removalRig } from "./removal-rig.ts";

const line = (id: string) =>
  ({
    id,
    title: "Bash(rm x)",
    status: "in_progress",
    details: null,
    output: null,
    name: "Bash",
    task: false,
    message: false,
    agent: null,
    calls: 0,
    preview: null,
    startedAt: null,
  }) as any;
const hex = (b: any) => b && Buffer.from(b).toString("hex");
const items = (r: any) =>
  r.queued.map(({ draft }: any) => ({
    row: rowOf(draft),
    re: hex(draft.re?.name),
    name: hex(draft.name),
    content: JSON.parse(draft.content),
  }));
const chatOf = (r: any) =>
  new RelayProvider(r.bot.id, r.outbox, r.inbound, r.bot.platform, inertOrder(r.bot.id));

class Background extends PlainAgent {
  override readonly capabilities = {
    ...PLAIN_CAPABILITIES,
    promptDuringTurn: true,
    backgroundTasks: true,
    scheduledJobs: true,
  };
}

test("1: the turn of a device that stays keeps the text it had when another device's removal closes the session", {
  timeout: 20000,
}, async (t) => {
  const agent: any = new Background();
  const r: any = await removalRig(t, { agent });
  const chat = chatOf(r);
  // The real core writes its replies through the relay provider.
  const channel = hex(r.covering.channel);
  const thread0 = r.world.deps.chat.thread.bind(r.world.deps.chat);
  r.world.deps.chat.thread = (ref: any) => {
    const memory = thread0(ref);
    const relay = chat.thread({ channel, thread: ref.thread });
    return new Proxy(memory, {
      get: (of: any, key) =>
        key === "openReply"
          ? relay.openReply
          : typeof of[key] === "function"
            ? of[key].bind(of)
            : of[key],
    });
  };
  const through = async () => {
    await r.feed();
    await r.echo();
    await r.world.settle();
  };
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 300 && !check(); i++) await settledTurn();
    assert.ok(check());
  };
  agent.next(say("Started."), hold());
  const thread = r.promptFrom(r.app, { text: "start a long job" });
  await through();
  await until(() => agent.sessions[0]?.holding === true);
  agent.sessions[0].emit({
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
  agent.sessions[0].release();
  await r.world.settle();
  await r.echo();
  agent.next(say("The answer so far, not written yet."), hold());
  r.promptFrom(r.other, { text: "a question of the other device" }, thread);
  await through();
  await until(() => agent.sessions[0].holding === true);
  r.queued.length = 0;
  r.removed(r.app);
  await until(() => r.told.length === 1);
  await r.world.settle();
  await wait();
  const said = JSON.stringify(items(r));
  assert.ok(said.includes("The answer so far"), "the text of the other device's turn is written");
});

async function answered() {
  const r: any = rig();
  r.prompt({ text: "go" });
  await r.feed();
  await r.echo();
  const message = r.messages.at(-1);
  const chat = chatOf(r);
  const reply = chat.thread(message.ref).openReply(() => {}, message.id);
  await reply.text("answer");
  await reply.finish([]);
  await reply.closeOut();
  message.handled(true);
  await wait();
  r.queued.splice(0);
  return { r, message, thread: chat.thread(message.ref) };
}

test("2: a scheduled run deleted before its reply writes brings no new turn", async () => {
  const { r, thread } = await answered();
  const stopped: any[] = [];
  r.inbound.start({ ...r.target, deleted: async (gone: any) => void stopped.push(...gone.stop) });
  assert.ok(thread.scheduledRun);
  await thread.scheduledRun(1_700_000_000_000);
  const [turn] = r.inbound.reports.list();
  const reply = thread.openReply(() => {}); // the run's turn starts; the model thinks
  reply.turnStarts?.();
  r.outbox.covers = (_: any, held: any) => hex(held.name) === hex(turn.start.name);
  const before = r.queued.length;
  r.inbound.take({
    do: "deletion",
    channel: r.covering.channel,
    deletion: { scope: "thread", targets: [turn.start] },
    position: 99,
  });
  await wait();
  assert.deepEqual(stopped, []);
  await reply.text("what the deleted run found", { ending: true });
  await reply.finish([]);
  await wait();
  assert.deepEqual(
    items(r)
      .slice(before)
      .map((i: any) => [i.row, i.content.markdown ?? i.content.texts]),
    [],
  );
});

test("3: an approval a deleted report asks for is not filed under a message that waits", async () => {
  const { r, thread, message } = await answered();
  const stopped: any[] = [];
  r.inbound.start({ ...r.target, deleted: async (gone: any) => void stopped.push(...gone.stop) });
  const reply = thread.openReply(() => {});
  reply.turnStarts?.();
  await reply.text("half", { ending: true });
  const [turn] = r.inbound.reports.list();
  r.prompt({ text: "and then?", thread: message.ref.thread });
  await r.feed();
  await r.echo();
  const waiting = r.messages.at(-1);
  const own = hex(r.inbound.turnOf(referenceOf(waiting.id)).start.name);
  r.outbox.covers = (_: any, held: any) => hex(held.name) === hex(turn.start.name);
  r.inbound.take({
    do: "deletion",
    channel: r.covering.channel,
    deletion: { scope: "thread", targets: [turn.start] },
    position: 99,
  });
  await wait();
  assert.deepEqual(stopped, []);
  await reply.task({
    id: "t1",
    title: "Bash(rm x)",
    status: "in_progress",
    details: null,
    output: null,
    name: "Bash",
    task: false,
    message: false,
    agent: null,
    calls: 0,
    preview: null,
    startedAt: null,
  } as any);
  await thread.ask(
    "p1",
    { type: "hold", requestId: "p1", other: { channel: "c", thread: "t" }, link: "l" } as any,
    "Allow?",
  );
  const asked = items(r).find((i: any) => i.row === "request");
  assert.notEqual(asked.re, own, "the request names the waiting message's turn");
});

test("an approval of a deleted scheduled run is not filed under a message that waits", async () => {
  const r: any = rig();
  r.prompt({ text: "go" });
  await r.feed();
  await r.echo();
  const message = r.messages.at(-1);
  message.handled(true);
  await wait();
  const thread = new RelayProvider(
    r.bot.id,
    r.outbox,
    r.inbound,
    r.bot.platform,
    inertOrder(r.bot.id),
  ).thread(message.ref);
  const stopped: any[] = [];
  r.inbound.start({ ...r.target, deleted: async (gone: any) => void stopped.push(...gone.stop) });
  assert.ok(thread.scheduledRun);
  await thread.scheduledRun(1_700_000_000_000);
  const [turn] = r.inbound.reports.list();
  const reply = thread.openReply(() => {});
  reply.turnStarts?.();
  r.prompt({ text: "and then?", thread: message.ref.thread });
  await r.feed();
  await r.echo();
  const own = hex(r.inbound.turnOf(referenceOf(r.messages.at(-1).id)).start.name);
  r.outbox.covers = (_: any, held: any) => hex(held.name) === hex(turn.start.name);
  r.inbound.take({
    do: "deletion",
    channel: r.covering.channel,
    deletion: { scope: "thread", targets: [turn.start] },
    position: 99,
  });
  await wait();
  assert.deepEqual(stopped, [], "the session goes on");
  await reply.task(line("t1"));
  await thread.ask(
    "p1",
    { type: "hold", requestId: "p1", other: { channel: "c", thread: "t" }, link: "l" } as any,
    "Allow?",
  );
  const asked = r.queued.map((q: any) => q.draft).find((d: any) => rowOf(d) === "request");
  assert.notEqual(hex(asked.re.name), own, "the request names the waiting message's turn");
});
