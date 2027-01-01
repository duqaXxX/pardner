/**
 * The give-back of design 3.12, decided on the head alone. The cases are those of the model's
 * "5.10, 5.11: a give-back is the head alone..." and "5.11: a head of the relay's own key that its
 * sequence does not hold fails it closed..." (`model.test.mjs`), as sequences of real items.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Code } from "../../src/protocol/codes.ts";
import type { RelayHead } from "../../src/protocol/proofs.ts";
import { relayKeys } from "../../src/relay/directory.ts";
import { giveBack } from "../../src/relay/giveback.ts";
import { enrolled, fill, keyed } from "./world.ts";

/** A relay with three items placed (a genesis and two devices added), and what marks heads as it does. */
async function grown() {
  const r = await enrolled();
  r.join(keyed());
  r.join(keyed());
  const placed = r.journal.placed;
  assert.equal(placed.length, 3);
  const headAt = (
    n: number,
    chain = n === 0 ? fill(0) : (placed.at(n - 1)?.chain as Uint8Array),
  ) => {
    const head: RelayHead = { relay: r.relay, n, chain };
    return { head, mark: r.keys.mark(head) };
  };
  const give = (given: { head: RelayHead; mark: Uint8Array }) =>
    giveBack(r.keys, r.journal.placed, given.head, given.mark);
  return { r, placed, headAt, give };
}

test("a head of the relay's own sequence is accepted, at its length, below it and at zero; nothing is taken (model 5.10)", async () => {
  const { r, headAt, give } = await grown();
  for (const n of [3, 2, 1, 0])
    assert.deepEqual(give(headAt(n)), { verdict: "accepted" }, `n ${n}`);
  assert.equal(r.journal.placed.length, 3);
});

test("a mark the relay never made, another relay's mark and another relay's id are refused and stop nothing (model keys 6)", async () => {
  const { r, headAt, give } = await grown();
  const { head, mark } = headAt(2, fill(7));
  assert.deepEqual(
    give({ head, mark: fill(9, 32) }),
    { verdict: "refused" },
    "a mark made up over a running hash that is not the relay's",
  );
  const other = relayKeys(fill(8, 32));
  assert.deepEqual(give({ head, mark: other.mark(head) }), { verdict: "refused" }, "another key");
  const theirs = { ...head, relay: other.id };
  assert.deepEqual(give({ head: theirs, mark: other.mark(theirs) }), { verdict: "refused" });
  assert.deepEqual(give({ head: theirs, mark }), { verdict: "refused" }, "another relay's id");
  assert.deepEqual(
    give({ head: theirs, mark: r.keys.mark(theirs) }),
    { verdict: "refused" },
    "a mark of this relay over another relay's id",
  );
  assert.deepEqual(give({ head, mark: mark.subarray(1) }), { verdict: "refused" }, "a short mark");
  assert.equal(r.journal.placed.length, 3);
});

test("a head of its own key that the sequence does not hold fails it closed: another running hash at n (model 5.11)", async () => {
  const { headAt, give } = await grown();
  assert.deepEqual(give(headAt(2, fill(7))), { verdict: "closed", first: 2 });
  assert.deepEqual(
    give(headAt(0, fill(7))),
    { verdict: "closed", first: 0 },
    "n 0 has the zero hash",
  );
});

test("a sequence shorter than n fails it closed (model 5.11)", async () => {
  const { r, headAt, placed } = await grown();
  const given = headAt(3);
  const shorter = { length: 1, chainOver: (count: number) => placed.chainOver(Math.min(count, 1)) };
  assert.deepEqual(giveBack(r.keys, shorter, given.head, given.mark), {
    verdict: "closed",
    first: 1,
  });
});

test("a head longer than the sequence whose hash is the one the relay holds at its end fails it closed (model 5.11)", async () => {
  const { headAt, give, placed } = await grown();
  assert.deepEqual(give(headAt(4, placed.at(2)?.chain)), { verdict: "closed", first: 3 });
});

test("the code the uploader is answered when the relay fails closed is design 6.7's 11", () => {
  assert.equal(Code.putBack, 11);
});
