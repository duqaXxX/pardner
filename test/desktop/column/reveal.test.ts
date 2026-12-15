/** The request to bring a row to the top of a list (`shared/column/reveal.ts`): who takes it, and how its asker takes it back. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createReveal } from "../../../desktop/pages/shared/column/reveal.ts";

const ONE = "01".repeat(32);
const TWO = "02".repeat(32);

test("a list takes the request of its channel and a list of another channel does not", () => {
  const reveal = createReveal();
  const request = { channel: ONE, root: "row" };
  reveal.to(request);
  assert.equal(reveal.take(TWO), undefined);
  assert.equal(
    reveal.take(ONE),
    request,
    "the request itself, which tells its asker when the row has landed",
  );
  assert.equal(reveal.take(ONE), undefined, "a request is taken once");
});

test("a list just drawn lets a request of another channel go", () => {
  const reveal = createReveal();
  reveal.to({ channel: ONE, root: "row" });
  assert.equal(reveal.take(TWO, true), undefined);
  assert.equal(reveal.take(ONE), undefined);
});

test("a request taken back is not found by a list drawn later, and another asker's request stays", () => {
  const reveal = createReveal();
  const mine = { channel: ONE, root: "mine" };
  reveal.to(mine);
  reveal.cancel(mine);
  assert.equal(reveal.take(ONE), undefined, "U4 cr1: a reveal pending for a channel is dropped");
  const other = { channel: ONE, root: "other" };
  reveal.to(other);
  reveal.cancel(mine);
  assert.equal(
    reveal.take(ONE),
    other,
    "the cancel of an older request takes nothing of a newer one",
  );
});

test("a request is told to the lists that listen", () => {
  const reveal = createReveal();
  let heard = 0;
  const stop = reveal.subscribe(() => heard++);
  reveal.to({ channel: ONE, root: "row" });
  stop();
  reveal.to({ channel: ONE, root: "row" });
  assert.equal(heard, 1);
});
