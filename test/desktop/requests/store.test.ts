/**
 * The answer store (`requests/cards/store.ts`) over the real reading of `rig.ts`, with a host whose calls the test ends and a link it moves.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Sent } from "../../../app/host-interface.ts";
import { NEW_ENTRY, withChoice } from "../../../app/pages/requests/cards/entry.ts";
import { cardState } from "../../../app/pages/requests/cards/state.ts";
import { createAnswers } from "../../../app/pages/requests/cards/store.ts";
import { hexOf } from "../reading/fixtures.ts";
import { ALICE_ID, BOT_ID, bash, CHANNEL_ID, item, REQUEST, ROOT, session } from "./rig.ts";

const ALLOW = { type: "permission", allow: true } as const;

function rig() {
  const card = session(bash({ command: "ls" }));
  const calls: { message: unknown; end(sent: Sent): void; fail(): void; inFlight: boolean }[] = [];
  let told = () => {};
  const answers = createAnswers({
    host: {
      send: ({ message }) =>
        new Promise<Sent>((end, fail) => {
          // What the store holds as the call is made: the entry is marked before it.
          const inFlight = answers.entry(card.request).send?.is === "calling";
          calls.push({ message, end, fail: () => fail(new Error("no")), inFlight });
        }),
    },
    reading: {
      subscribe: () => () => {},
      snapshot: () => ({ reading: card.reading }) as never,
    },
    link: {
      get: () => ({ devices: card.devices, channels: card.channels }),
      subscribe: (listener) => {
        told = listener;
        return () => {};
      },
    },
  });
  let changes = 0;
  answers.subscribe(() => changes++);
  return {
    card,
    answers,
    calls,
    changes: () => changes,
    /** The link tells the outbox. */
    outbox(...items: Parameters<typeof card.outbox>) {
      card.outbox(...items);
      told();
    },
    state: () => cardState(answers.world(card.request)),
  };
}

const notes = (state: ReturnType<typeof cardState>) => {
  assert.ok(state.is === "open");
  return state.notes;
};
const ticks = () => new Promise((resolve) => setImmediate(resolve));
const queued = (name: number): Sent => ({ is: "queued", name: hexOf(name, 16) });

test("a press marks the entry before the call, sends the reply once and a second press does nothing", () => {
  const r = rig();
  r.answers.press(r.card.request, ALLOW);
  r.answers.press(r.card.request, ALLOW);
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0]?.inFlight, true);
  assert.deepEqual(r.calls[0]?.message, {
    is: "reply",
    channel: CHANNEL_ID,
    request: REQUEST,
    thread: { device: hexOf(1, 32), name: hexOf(1, 16) },
    answer: ALLOW,
  });
  assert.equal(r.state().is, "sending");
  assert.ok(r.changes() > 0);
});

// Advisory vvg6, F35: a listener of the store that throws must keep neither the others nor the answer from going out.
test("a listener that throws keeps neither the other listeners nor the answer from going out", () => {
  const r = rig();
  r.answers.subscribe(() => {
    throw new Error("a broken listener");
  });
  let heard = 0;
  r.answers.subscribe(() => heard++);
  assert.throws(() => r.answers.press(r.card.request, ALLOW), /a broken listener/);
  assert.equal(r.calls.length, 1, "the answer is sent");
  assert.equal(heard, 1, "the listener after the broken one is told");
  assert.equal(r.state().is, "sending");
});

test("a press with no answer sends nothing and holds nothing", () => {
  const r = rig();
  r.answers.press(r.card.request, undefined);
  assert.equal(r.calls.length, 0);
  assert.equal(r.answers.entry(r.card.request), NEW_ENTRY);
});

test("a call that throws and one that queues nothing give their words, and the next press sends again", async () => {
  const r = rig();
  r.answers.press(r.card.request, ALLOW);
  r.calls[0]?.fail();
  await ticks();
  assert.deepEqual(notes(r.state()), [
    "Not sent.",
    "Pardner could not send the message: an unexpected error. Try again.",
  ]);
  r.answers.press(r.card.request, ALLOW);
  r.calls[1]?.end({ is: "ended" });
  await ticks();
  assert.deepEqual(notes(r.state()), [
    "Not sent.",
    "Pardner is not connected. Try again in a moment.",
  ]);
  assert.equal(r.calls.length, 2);
});

test("the outbox that listed the name ends the flight for good, with no card to draw it", async () => {
  const r = rig();
  r.answers.press(r.card.request, ALLOW);
  r.calls[0]?.end(queued(7));
  await ticks();
  assert.equal(r.state().is, "sending");
  r.outbox([item(7)]);
  assert.deepEqual(r.answers.entry(r.card.request).send, {
    is: "queued",
    name: hexOf(7, 16),
    listed: true,
  });
  // A connection that ends empties the outbox: the buttons come back (an accepted case of the plan).
  r.outbox([]);
  assert.equal(r.state().is, "open");
});

// Advisory vvg6, F35 (the class of the listener above): a pass over the held entries that stops at the first one that throws leaves the rest unnoted.
test("a held entry whose change makes a listener throw does not keep the other held entries from hearing the outbox", async () => {
  const r = rig();
  r.card.deliver(
    9,
    2,
    { thread: ALICE_ID + ROOT.name, request: bash({ command: "ls" }), title: "Allow Bash?" },
    6,
    { re: [1, 1] },
  );
  const second = r.card.reading.channels
    .get(CHANNEL_ID)
    ?.messages.find((m) => m.key === BOT_ID + hexOf(6, 16));
  assert.ok(second, "the second request is read");
  r.answers.press(r.card.request, ALLOW);
  r.answers.press(second, ALLOW);
  r.calls[0]?.end(queued(7));
  r.calls[1]?.end(queued(8));
  await ticks();
  r.answers.subscribe(() => {
    throw new Error("a broken listener");
  });
  assert.throws(
    () => r.outbox([item(7), { ...item(8), re: { device: BOT_ID, name: second.name } }]),
    /a broken listener/,
  );
  for (const [request, name] of [
    [r.card.request, 7],
    [second, 8],
  ] as const)
    assert.deepEqual(r.answers.entry(request).send, {
      is: "queued",
      name: hexOf(name, 16),
      listed: true,
    });
});

test("a name the outbox listed before the call answered counts too", async () => {
  const r = rig();
  r.answers.press(r.card.request, ALLOW);
  r.outbox([item(7)]);
  r.calls[0]?.end(queued(7));
  await ticks();
  r.outbox([]);
  assert.equal(r.state().is, "open");
});

test("a listener that throws when the call ends does not keep the outbox's earlier listing from being noted", async (t) => {
  // The throw comes out of the call's end as a rejection nobody holds: this test holds it.
  const runners = process.listeners("unhandledRejection");
  const rejected: unknown[] = [];
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", (error) => rejected.push(error));
  t.after(() => {
    process.removeAllListeners("unhandledRejection");
    for (const listener of runners) process.on("unhandledRejection", listener);
  });
  const r = rig();
  r.answers.press(r.card.request, ALLOW);
  r.outbox([item(7)]);
  r.answers.subscribe(() => {
    throw new Error("a thread that cannot be judged");
  });
  r.calls[0]?.end(queued(7));
  await ticks();
  r.outbox([]);
  assert.equal(r.state().is, "open");
  assert.equal(rejected.length, 1, "the first error is still thrown, after the second step ran");
});

test("a change of the owner's choices is held and told", () => {
  const r = rig();
  r.answers.change(r.card.request, (entry) => withChoice(entry, 0, { picked: ["a"], other: "" }));
  assert.deepEqual(r.answers.entry(r.card.request).choices.get(0), { picked: ["a"], other: "" });
  assert.equal(r.changes(), 1);
  r.answers.change(r.card.request, (entry) => entry);
  assert.equal(r.changes(), 1, "nothing changed, nothing told");
});

test("a dropped store forgets, and a call that was out writes nothing into what comes after", async () => {
  const r = rig();
  r.answers.press(r.card.request, ALLOW);
  r.answers.drop();
  assert.equal(r.answers.entry(r.card.request), NEW_ENTRY);
  r.calls[0]?.end({ is: "ended" });
  await ticks();
  assert.equal(r.answers.entry(r.card.request), NEW_ENTRY);
  r.answers.press(r.card.request, ALLOW);
  r.answers.drop();
  r.answers.press(r.card.request, ALLOW);
  r.calls[1]?.end({ is: "ended" });
  await ticks();
  assert.equal(r.answers.entry(r.card.request).send?.is, "calling", "the new press is still out");
});
