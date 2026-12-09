/**
 * The answer store (`requests/cards/store.ts`) over the real reading of `rig.ts`, with a host whose calls the test ends and a link it moves.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Sent } from "../../../desktop/host-interface.ts";
import { NEW_ENTRY, withChoice } from "../../../desktop/pages/requests/cards/entry.ts";
import { cardState } from "../../../desktop/pages/requests/cards/state.ts";
import { createAnswers } from "../../../desktop/pages/requests/cards/store.ts";
import { hexOf } from "../reading/fixtures.ts";
import { bash, CHANNEL_ID, item, REQUEST, session } from "./rig.ts";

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

test("a name the outbox listed before the call answered counts too", async () => {
  const r = rig();
  r.answers.press(r.card.request, ALLOW);
  r.outbox([item(7)]);
  r.calls[0]?.end(queued(7));
  await ticks();
  r.outbox([]);
  assert.equal(r.state().is, "open");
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
