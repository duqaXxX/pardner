// The channel's filter on its threads' states (thread state design 7): what it shows at a launch, its ticks, the filter button's words and which
// threads it leaves out.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  filterWords,
  hiddenByState,
  shownStates,
  toggled,
} from "../../../app/pages/conversation/state-filter.ts";
import type { WorkState } from "../../../src/protocol/words.ts";
import { ALICE, bash, Deck, keyOf, ONE, ONE_ID, type Ref } from "../requests/deck.ts";

test("a channel shows Active, To verify and To publish until it is changed", () => {
  assert.deepEqual(shownStates(undefined, ONE_ID), ["active", "verify", "publish"]);
  assert.deepEqual(shownStates({ [ONE_ID]: ["done"] }, ONE_ID), ["done"]);
});

test("a tick is put on and taken off in the states' order, and the last one stays", () => {
  assert.deepEqual(toggled(["active", "verify", "publish"], "done"), [
    "active",
    "verify",
    "publish",
    "done",
  ]);
  assert.deepEqual(toggled(["active", "done"], "publish"), ["active", "publish", "done"]);
  assert.deepEqual(toggled(["active", "verify"], "active"), ["verify"]);
  assert.deepEqual(toggled(["verify"], "verify"), ["verify"]);
});

test("the button names the statuses shown, and All for the four", () => {
  assert.equal(
    filterWords(["active", "verify", "publish"]),
    "Status: Active, To verify, To publish",
  );
  assert.equal(filterWords(["done"]), "Status: Done");
  assert.equal(filterWords(["active", "verify", "publish", "done"]), "Status: All");
  assert.equal(filterWords(["active", "verify", "done"]), "Status: Active, To verify, Done");
});

test("a session at rest whose state is not ticked is hidden; one that waits or runs, and what is no session, never is", () => {
  const deck = new Deck();
  const closed = deck.ended("closed", ONE, 0, 10);
  deck.state(closed, ONE, "done", 11);
  const open = deck.ended("open", ONE, 20, 30);
  const waits = deck.waiting("waits", bash("x"), ONE, 40, 41);
  deck.state(waits, ONE, "done", 42);
  const runs = deck.prompt("runs", ONE, 50);
  deck.start(runs, ONE, 51);
  deck.state(runs, ONE, "done", 52);
  const published = deck.ended("ready", ONE, 70, 71);
  deck.state(published, ONE, "publish", 72);
  const text = deck.send("text", ONE, ALICE, { markdown: "hello" }, 80);
  const channel = deck.reading.channels.get(ONE_ID);
  assert.ok(channel);
  const hidden = (ref: Ref, shown: readonly WorkState[] = ["active", "verify"]) =>
    hiddenByState(channel.threads.get(keyOf(ref)), channel, shown, undefined);
  assert.ok(channel.threads.get(keyOf(published)), "the thread is held");
  assert.equal(hidden(closed), true);
  assert.equal(
    hidden(published, shownStates(undefined, ONE_ID)),
    false,
    "To publish is shown by default",
  );
  assert.equal(hidden(published), true, "and hidden when it is not ticked");
  assert.equal(hidden(open), false);
  assert.equal(hidden(waits), false);
  assert.equal(hidden(runs), false);
  assert.equal(hidden(text), false);
  assert.equal(hiddenByState(channel.threads.get(keyOf(open)), channel, ["done"], undefined), true);
});
