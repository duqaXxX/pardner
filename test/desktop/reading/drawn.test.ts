/** What of a channel's timeline is drawn (`drawn.ts`): what the pages reached and, below that, what still waits or runs. Synthetic content. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { drawnPositions } from "../../../desktop/pages/shared/reading/drawn.ts";
import { Talk } from "../conversation/data.ts";
import { keyOf } from "../rows/session.ts";

test("a channel draws what stands at its floor or above, and all of it once the first message is held or with no floor", () => {
  // The talk opens with a running thread; then an idle message and a newer one.
  const talk = new Talk();
  const idle = talk.said("an old one");
  const newer = talk.said("a newer one");
  const [running, old, recent] = [talk.prompt, idle, newer].map(
    (ref) => talk.message(ref).position,
  ) as [number, number, number];
  const drawn = (floor: number | undefined, done = false, keeps?: (key: string) => boolean) =>
    drawnPositions(talk.channel, { floor, done }, keeps);
  assert.deepEqual(drawn(recent), [running, recent], "below the floor, a running thread alone");
  assert.deepEqual(
    drawn(recent, false, (key) => key === keyOf(idle)),
    [running, old, recent],
    "and what the screen keeps",
  );
  assert.deepEqual(drawn(old), [running, old, recent]);
  assert.deepEqual(drawn(recent, true), [running, old, recent]);
  assert.deepEqual(drawn(undefined), [running, old, recent]);
});
