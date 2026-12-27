/**
 * The bot's own `work` field read back (code host design of 2026-12-24, 5.4): the newest of each thread is what the provider
 * compares what a thread did with, once the run's first rest says the read-back is whole.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { idOf, toHex } from "../../../src/chat/relay/hex.ts";
import type { Inbound } from "../../../src/chat/relay/inbound.ts";
import type { Outbox } from "../../../src/chat/relay/outbox.ts";
import { RelayProvider } from "../../../src/chat/relay/provider.ts";
import type { ChatInbound, ThreadGit } from "../../../src/chat/seam.ts";
import type { ItemState, Place } from "../../../src/code-host/seam.ts";
import { type FieldSlot, fieldName, fieldSlot } from "../../../src/protocol/fields.ts";
import type { Draft } from "../../../src/protocol/outbox.ts";
import { BASE, World } from "../../core/work/world.ts";
import { channel, fill } from "../../protocol/sequence.ts";
import { platform } from "../../relay/support.ts";
import { PLAIN_PATH } from "../../support/plain-host.ts";
import { E1, inc, rig, wait } from "./inbound-rig.ts";
import { inertOrder } from "./inert-order.ts";
import { turnEnd } from "./turn-end-fields.ts";

const root = { device: fill(9, 32), name: fill(8, 16) };
const ref = { channel: toHex(channel), thread: idOf(root) };

const did = (commits: number) => ({ commits, items: 0, issues: 0, repositories: [] });

/** A field message of the bot's own in `root`'s thread, read back from the journal. */
async function wrote(r: ReturnType<typeof rig>, slot: FieldSlot, content: object) {
  r.bot.say({
    kind: 11,
    thread: root,
    re: { device: r.bot.id, name: fieldName(platform, root, slot) },
    content: JSON.stringify(content),
  });
  r.bot.flush(r.seq, E1, inc);
  await r.feed();
}

/** A provider over `inbound`, whose outbox records what it queues; `works` are the work fields of `ref`'s thread. */
function provider(inbound: Inbound, self: Uint8Array) {
  const queued: Draft[] = [];
  const outbox = {
    queue: async (_: unknown, draft: Draft) => {
      queued.push(draft);
      return true;
    },
    holds: () => true,
  } as unknown as Outbox;
  const chat = new RelayProvider(self, outbox, inbound, platform, inertOrder(self));
  const works = () =>
    queued
      .filter((draft) => fieldSlot(platform, { ...draft, sender: self }) === "work")
      .filter((draft) => draft.thread && idOf(draft.thread) === ref.thread)
      .map((draft) => JSON.parse(draft.content));
  return { chat, works };
}

test("the newest work field of a thread read back is held whole, and the read-back ends at the first rest", async () => {
  const r = rig();
  assert.equal(r.inbound.workRead(ref), undefined);
  await wrote(r, "work", { session: "opus", git: did(1) });
  await wrote(r, "work", { session: "sonnet", usage: { at: 5, cost: 1 }, git: did(2) });
  // Neither another slot nor one that does not read changes it.
  await wrote(r, "title", { title: "A title" });
  await wrote(r, "work", { git: { commits: "many" } });
  assert.deepEqual(r.inbound.workRead(ref), {
    slot: "work",
    session: "sonnet",
    usage: { at: 5, cost: 1 },
    git: did(2),
  });
  assert.equal(
    r.inbound.workRead({ ...ref, thread: idOf({ ...root, name: fill(7, 16) }) }),
    undefined,
  );
  assert.equal(r.inbound.readBack, false);
  r.inbound.take({ do: "rest", first: true });
  await wait();
  assert.equal(r.inbound.readBack, true);
  // What is read after the first rest is read back too.
  await wrote(r, "work", { git: did(3) });
  assert.deepEqual(r.inbound.workRead(ref), { slot: "work", git: did(3) });
});

test("a changed incarnation drops what was read back, which is whole again at the next first rest", async () => {
  const r = rig();
  await wrote(r, "work", { session: "opus" });
  r.inbound.take({ do: "rest", first: true });
  assert.equal(r.inbound.workBefore(ref), undefined);
  r.inbound.take({ do: "incarnation", incarnation: fill(5, 16), first: false, changed: true });
  assert.equal(r.inbound.workRead(ref), undefined);
  assert.equal(r.inbound.readBack, false);
  assert.deepEqual(r.inbound.workBefore(ref), { slot: "work", session: "opus" });
  // Another one before the new read-back is whole leaves the last whole one.
  r.inbound.take({ do: "incarnation", incarnation: fill(6, 16), first: false, changed: true });
  assert.deepEqual(r.inbound.workBefore(ref), { slot: "work", session: "opus" });
  r.inbound.take({ do: "rest", first: true });
  await wait();
  assert.equal(r.inbound.readBack, true);
  assert.equal(r.inbound.workBefore(ref), undefined);
});

test("a read-back that was never whole stands in for nothing after a changed incarnation", async () => {
  const r = rig();
  await wrote(r, "work", { session: "opus" });
  r.inbound.take({ do: "incarnation", incarnation: fill(5, 16), first: false, changed: true });
  assert.equal(r.inbound.workBefore(ref), undefined);
});

test("while a changed incarnation is read again, an older session line is not written as the newest", async () => {
  const r = rig();
  const { chat, works } = provider(r.inbound, r.bot.id);
  await wrote(r, "work", { session: "old line", git: did(1) });
  await wrote(r, "work", { session: "new line", git: did(1) });
  r.inbound.take({ do: "rest", first: true });
  await wait();
  // The relay's store went back: everything is read again from the start.
  r.inbound.take({ do: "incarnation", incarnation: fill(5, 16), first: false, changed: true });
  await wrote(r, "work", { session: "old line", git: did(1) });
  // A host's answer, between the two fields.
  await chat.threadWork.tell(ref, did(2), false);
  assert.deepEqual(works(), []);
  await wrote(r, "work", { session: "new line", git: did(1) });
  r.inbound.take({ do: "rest", first: true });
  await wait();
  assert.deepEqual(works(), [{ session: "new line", git: did(2) }]);
});

/** A provider whose thread was last told `git`, read back whole, and whose relay then restarted. */
async function rereading(git: ThreadGit) {
  const r = rig();
  const { chat, works } = provider(r.inbound, r.bot.id);
  await wrote(r, "work", { session: "new line", git });
  r.inbound.take({ do: "rest", first: true });
  await wait();
  r.inbound.take({ do: "incarnation", incarnation: fill(5, 16), first: false, changed: true });
  const endTurn = (folder: string | null) =>
    chat
      .thread(ref)
      .openReply(() => {})
      .showTurnEnd(turnEnd({ folder }));
  /** The relay's store holds `work` as the thread's newest field, and the read-back ends. */
  const rest = async (work: object) => {
    await wrote(r, "work", work);
    r.inbound.take({ do: "rest", first: true });
    await wait();
  };
  return { works, endTurn, rest };
}

test("a turn ending while a changed incarnation is read again keeps what a thread not told in this run did", async () => {
  const { works, endTurn } = await rereading(did(1));
  assert.equal(await endTurn("/work/app"), true);
  assert.deepEqual(works(), [{ session: "work/app", git: did(1) }]);
});

for (const [what, held, written] of [
  ["nothing over the same account", { session: "new line", git: did(2) }, []],
  [
    "it over the older account of a store gone back",
    { session: "old line", git: did(1) },
    [{ session: "old line", git: did(2) }],
  ],
] as const) {
  test(`a turn with no line and no cost ending meanwhile writes nothing then, and at the first rest ${what}`, async () => {
    const { works, endTurn, rest } = await rereading(did(2));
    assert.equal(await endTurn(null), true);
    assert.deepEqual(works(), []);
    await rest(held);
    assert.deepEqual(works(), written);
  });
}

const PLACE: Place = { host: "plain.example", path: PLAIN_PATH };
/** Of a request merged by a squash and collected by git since: only the field told before holds its subject. */
const GONE = "a".repeat(40);
const url = "https://plain.example/x";
const open6: ItemState = {
  place: PLACE,
  kind: "change",
  number: 6,
  title: "Title 6",
  url,
  state: "open",
};

/** What the thread was told to have done by the run before: more than git and a host that refuses still give. */
const before: ThreadGit = {
  commits: 1,
  items: 2,
  issues: 0,
  repositories: [
    {
      name: PLAIN_PATH,
      domain: "plain.example",
      host: { name: "Plain", change: "change request", sign: "!" },
      panel: true,
      commits: [
        {
          sha: GONE,
          subject: "The subject",
          branch: "topic",
          time: (BASE - 50) * 1000,
          pushed: true,
          change: 5,
        },
      ],
      items: [
        { kind: "change", number: 6, did: ["opened"], state: "open", title: "Title 6", url },
        { kind: "change", number: 5, did: ["merged"], state: "merged", title: "Title 5", url },
      ],
    },
  ],
};

/**
 * A bot that started again over a real recorder and provider: the thread's register on disk, its field of the run before
 * still to be read back whole, and the core's `caughtUp`, which tells every thread again.
 */
async function restarted(field: object = { session: "opus", git: before }) {
  const world = new World("files");
  const repo = world.repo("app", { hosted: true });
  world.state.bind(ref.channel, repo);
  world.state.openThread(ref.channel, ref.thread);
  world.state.setRegisters([
    [
      ref.channel,
      ref.thread,
      {
        repositories: [
          {
            folder: repo,
            place: PLACE,
            commits: [
              {
                hash: GONE,
                branch: "topic",
                time: BASE - 50,
                pushed: true,
                held: true,
                change: 5,
              },
            ],
            items: [
              {
                kind: "change",
                number: 5,
                did: ["merged"],
                open: false,
                merged: true,
                touched: BASE - 40,
              },
              {
                kind: "change",
                number: 6,
                did: ["opened"],
                open: true,
                touched: BASE - 30,
                eventAt: BASE - 30,
              },
            ],
          },
        ],
        total: 1,
        itemsTotal: 2,
      },
    ],
  ]);
  const r = rig();
  const { chat, works } = provider(r.inbound, r.bot.id);
  world.chat = chat;
  await world.restart();
  r.inbound.start({
    caughtUp: async () => world.recorder.tellAll(),
  } as unknown as ChatInbound);
  await wrote(r, "work", field);
  /** The read-back ends, and what follows it runs; then what the thread is last told to have done. */
  const rest = async (whileTelling = () => {}) => {
    r.inbound.take({ do: "rest", first: true });
    await wait();
    whileTelling();
    await world.recorder.settled();
    const told: ThreadGit = works().at(-1)?.git ?? before;
    const [repository] = told.repositories;
    return {
      subject: repository?.commits[0]?.subject,
      title: repository?.items.find((item) => item.number === 5)?.title,
      panel: repository?.panel,
    };
  };
  return { world, chat, works, rest, r };
}

const KEPT = { subject: "The subject", title: "Title 5", panel: true };

for (const [what, found] of [
  ["a host's refusal", { failed: "timed-out", sentence: "no network" }],
  [
    "a host's answer",
    { ok: [open6, { ...open6, number: 5, title: "Title 5", state: "merged" as const }] },
  ],
] as const) {
  test(`after a restart, what was told before stays when ${what} follows a telling made before the first rest`, {
    timeout: 60_000,
  }, async () => {
    const { world, chat, works, rest } = await restarted();
    // The relay is slow: a minute passes and the timer reads request 6, open and fresh.
    world.host.found = { ok: [open6] };
    world.clock.advance(61);
    await wait();
    await world.recorder.settled();
    assert.ok(chat.threadWork.told(ref), "nothing was told before the first rest");
    assert.deepEqual(works(), []);
    world.host.found = found;
    assert.deepEqual(await rest(), KEPT);
  });
}

test("after a restart, a telling still composed when the first rest comes does not write over what was told before", {
  timeout: 60_000,
}, async () => {
  const { world, rest } = await restarted();
  let release = () => {};
  world.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const asked = new Promise<void>((resolve) => {
    world.onLookup = () => resolve();
  });
  // A check of the channel's repositories tells the thread: the walk of its folder is still under way at the rest.
  world.recorder.repositoriesChanged(ref.channel, false);
  await asked;
  assert.deepEqual(
    await rest(() => {
      world.gate = null;
      release();
    }),
    KEPT,
  );
});

// The development bot wrote the key as `done` before it was `git`, which nothing reads: what it holds counts as never told.
test("after a restart, a thread whose field holds the old key `done` is told again under `git`, beside its line and cost", {
  timeout: 60_000,
}, async () => {
  const usage = { at: 5, cost: 1 };
  const { works, rest } = await restarted({ session: "opus", usage, done: before });
  await rest();
  const written = works().at(-1);
  assert.deepEqual(
    [written?.session, written?.usage, written?.git?.items, written && "done" in written],
    ["opus", usage, 2, false],
  );
});

for (const [when, behind] of [
  ["is composed", false],
  ["waits behind another thread's", true],
] as const) {
  test(`what was told before stays when the relay restarts while a thread's telling after the first rest ${when}`, {
    timeout: 60_000,
  }, async () => {
    const { world, rest, r } = await restarted();
    world.host.found = { failed: "timed-out", sentence: "no network" };
    let release = () => {};
    world.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const asked = new Promise<void>((resolve) => {
      world.onLookup = () => resolve();
    });
    if (behind) {
      // Another thread, told first for its register, holds the queue.
      const register = world.state.thread(ref.channel, ref.thread)?.register;
      assert.ok(register);
      const other = idOf({ ...root, name: fill(1, 16) });
      world.state.openThread(ref.channel, other);
      world.state.setRegisters([[ref.channel, other, register]]);
    }
    r.inbound.take({ do: "rest", first: true });
    await asked;
    await wait();
    r.inbound.take({ do: "incarnation", incarnation: fill(5, 16), first: false, changed: true });
    world.gate = null;
    release();
    await wait();
    await world.recorder.settled();
    // Everything is read again from the start.
    await wrote(r, "work", { session: "opus", git: before });
    assert.deepEqual(await rest(), KEPT);
  });
}
