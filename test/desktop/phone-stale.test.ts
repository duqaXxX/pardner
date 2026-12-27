/**
 * The stale notifications the iPhone's page takes away (iPhone push design 10), over the real reading store and a stand-in for
 * the two calls of the host: which change of the reading has it judge, and which notifications stay.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { followStale } from "../../app/pages/phone/stale.ts";
import { startReading } from "../../app/pages/shared/reading/store.ts";
import { tick } from "../support/tick.ts";
import { fakeLink, taken } from "./reading/fake-link.ts";
import { filled, hexOf } from "./reading/fixtures.ts";
import { ALICE, BOT, bash, Deck, keyOf, ONE, ONE_ID, type Ref, TWO } from "./requests/deck.ts";

const named = (channel: number, root: Ref, request: Ref) =>
  `${hexOf(channel, 32)}/${keyOf(root)}/${keyOf(request)}`;
const done = `done/${ONE_ID}/${keyOf([ALICE, 0x90])}/1`;

function rig() {
  const link = fakeLink();
  const reading = startReading(link.host, { messages: true });
  const deck = new Deck();
  let fed = 0;
  const centre = {
    delivered: [] as string[],
    removed: [] as string[],
    reads: 0,
    /** Whether a read stays unanswered until `answers` gives it: what it lists is what was shown as it was asked. */
    held: false,
    answers: [] as { give(): void; fail(): void }[],
  };
  const returned = followStale(
    {
      deliveredNotifications: () => {
        centre.reads++;
        const shown = [...centre.delivered];
        if (!centre.held) return Promise.resolve(shown);
        return new Promise<string[]>((resolve, reject) =>
          centre.answers.push({
            give: () => resolve(shown),
            fail: () => reject(new Error("the link is gone")),
          }),
        );
      },
      removeNotifications: async ({ ids }) => {
        centre.removed.push(...ids);
        return undefined;
      },
    },
    reading,
  );

  async function deliver(views: unknown[]): Promise<void> {
    await taken(link, reading, { is: "delivered", views: views as never });
    await tick();
  }
  /** The messages of the deck not yet delivered, as one delivery. */
  async function feed(): Promise<void> {
    const views = deck.views.slice(fed);
    fed = deck.views.length;
    await deliver(views);
  }
  /** A session that waits on a request, delivered. */
  async function waiting(seconds: number, channel = ONE) {
    const root = deck.prompt("deploy", channel, seconds);
    deck.start(root, channel, seconds + 1);
    const request = deck.request(bash("ls"), root, channel, seconds + 2);
    await feed();
    return { root, request, id: named(channel, root, request) };
  }
  /** The deletion of the messages `covered`, or of the whole channel with none. */
  const deletion = (channel: number, covered?: Ref[]) =>
    deliver([
      {
        do: "deletion",
        channel: filled(channel, 32),
        scope: covered ? "messages" : "channel",
        covered: (covered ?? []).map(([device, name]) => ({
          device: filled(device, 32),
          name: filled(name, 16),
        })),
      },
    ]);
  return { deck, centre, returned, feed, waiting, deletion };
}

test("a request closed in the reading takes its notification away; one held open, or not held, stays", async () => {
  const r = rig();
  const kept = await r.waiting(0);
  const answered = await r.waiting(10);
  r.centre.delivered = [
    kept.id,
    answered.id,
    done,
    // Raised since what the reading holds: its channel, its thread or itself is not there.
    named(0x99, kept.root, kept.request),
    named(ONE, [ALICE, 0x90], [BOT, 0x91]),
    named(ONE, kept.root, [BOT, 0x92]),
    "something else",
  ];
  r.deck.send(11, ONE, BOT, { withdrawn: true }, 20, {
    re: answered.request,
    thread: answered.root,
  });
  await r.feed();
  assert.deepEqual(r.centre.removed, [answered.id]);
});

test("a change that moves no request asks the system nothing, and each return to the app judges again", async () => {
  const r = rig();
  const kept = await r.waiting(0);
  const reads = r.centre.reads;
  r.deck.line({ id: "t1", title: "Read", status: "done" }, kept.root, ONE, 30);
  await r.feed();
  assert.equal(r.centre.reads, reads);
  // It came while the app was away, of a request already closed.
  r.deck.send(11, ONE, BOT, { withdrawn: true }, 40, { re: kept.request, thread: kept.root });
  await r.feed();
  r.centre.delivered = [kept.id];
  r.returned();
  await tick();
  assert.deepEqual(r.centre.removed, [kept.id]);
});

test("a deleted thread's notification goes, also of a thread the reading never held", async () => {
  const r = rig();
  const gone = await r.waiting(0);
  const other = await r.waiting(10);
  const unheld = named(ONE, [ALICE, 0x90], [BOT, 0x91]);
  r.centre.delivered = [gone.id, other.id, unheld];
  await r.deletion(ONE, [gone.root, gone.request, [ALICE, 0x90]]);
  // The system still lists all three: the removals are asked again at each judgement.
  assert.deepEqual([...new Set(r.centre.removed)].sort(), [gone.id, unheld].sort());
});

test("a deleted channel's notifications go, and no other channel's", async () => {
  const r = rig();
  const one = await r.waiting(0);
  const two = await r.waiting(10, TWO);
  r.centre.delivered = [one.id, two.id, named(ONE, [ALICE, 0x90], [BOT, 0x91])];
  await r.deletion(ONE);
  assert.deepEqual([...new Set(r.centre.removed)].sort(), [one.id, r.centre.delivered[2]].sort());
});

test("a request a reply is sent to keeps its notification, which goes once the bot has taken the answer", async () => {
  const r = rig();
  const asked = await r.waiting(0);
  r.centre.delivered = [asked.id];
  const reply = () =>
    r.deck.send(10, ONE, ALICE, { answer: { type: "permission", allow: true } }, 20, {
      re: asked.request,
      thread: asked.root,
      to: BOT,
    });
  const refused = reply();
  await r.feed();
  assert.deepEqual(r.centre.removed, []);
  // The bot does not take it: the request waits again, under the notification it has.
  r.deck.send(6, ONE, BOT, {}, 21, { re: refused, thread: asked.root });
  await r.feed();
  assert.deepEqual(r.centre.removed, []);
  reply();
  await r.feed();
  r.deck.send(11, ONE, BOT, { answered: true }, 30, { re: asked.request, thread: asked.root });
  await r.feed();
  assert.deepEqual(r.centre.removed, [asked.id]);
});

test("one judgement is under way at a time, and one more follows it for what changed meanwhile", async () => {
  const r = rig();
  r.centre.held = true;
  const first = await r.waiting(0);
  const reads = r.centre.reads;
  assert.equal(reads, 1);
  // Answered while the first read is on its way, with a notification that read does not list.
  r.centre.delivered = [first.id];
  r.deck.send(11, ONE, BOT, { withdrawn: true }, 20, { re: first.request, thread: first.root });
  await r.feed();
  await r.waiting(30);
  r.returned();
  await tick();
  assert.equal(r.centre.reads, 1, "nothing else is asked while one is");
  r.centre.answers[0]?.give();
  await tick();
  assert.equal(r.centre.reads, 2, "one more, for all that changed");
  r.centre.answers[1]?.give();
  await tick();
  assert.deepEqual(r.centre.removed, [first.id]);
  assert.equal(r.centre.reads, 2);
});

test("a read that fails holds back none after it", async () => {
  const r = rig();
  r.centre.held = true;
  await r.waiting(0);
  r.returned();
  r.centre.answers[0]?.fail();
  await tick();
  assert.equal(r.centre.reads, 2, "the return asked while it was on its way");
  r.centre.answers[1]?.fail();
  await tick();
  r.returned();
  assert.equal(r.centre.reads, 3);
});
