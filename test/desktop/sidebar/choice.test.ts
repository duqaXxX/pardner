/** The channel on screen at launch (issue #498): the one the person last had, when this pairing still holds it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { advance, type Held, type Inputs } from "../../../desktop/pages/shell/choice.ts";
import { channel, held } from "./given.ts";

const [a, b, c] = [1, 2, 3].map(channel) as [string, string, string];

/** The hook's state before anything happened, and the inputs of a render: three channels held, nothing else. */
const start: Held = { order: [], target: undefined, closed: false };
const inputs = (change: Partial<Inputs> = {}): Inputs => ({
  order: [a, b, c],
  target: undefined,
  channels: held(1, 2, 3),
  erased: new Set(),
  hidden: undefined,
  stored: undefined,
  closed: false,
  ...change,
});

test("with a stored channel held, the choice at start is it", () => {
  assert.equal(advance(start, inputs({ stored: b })).chosen, b);
});

test("a stored channel the pairing does not hold leaves no choice: the lowest id shows, as before", () => {
  assert.equal(advance(start, inputs({ stored: channel(9) })).chosen, undefined);
  assert.equal(advance(start, inputs({ stored: b, channels: held(1, 3) })).chosen, undefined);
  assert.equal(advance(start, inputs({ stored: undefined })).chosen, undefined);
});

test("the stored channel is taken when the channels arrive after the settings, and not after the cover has lifted", () => {
  const early = advance(start, inputs({ stored: b, channels: [], order: [] }));
  assert.equal(early.chosen, undefined);
  const arrived = advance(early, inputs({ stored: b }));
  assert.equal(arrived.chosen, b, "the condition is tested at every render");
  // The settings arrive last, after the cover went: no jump is ever seen.
  const covered = advance(start, inputs({ closed: true }));
  assert.equal(advance(covered, inputs({ stored: b, closed: true })).chosen, undefined);
  assert.equal(
    advance(advance(start, inputs()), inputs({ stored: b, closed: true })).chosen,
    undefined,
  );
});

test("a cover that lifted stays lifted for the page's life", () => {
  const closed = advance(start, inputs({ closed: true }));
  assert.equal(closed.closed, true);
  assert.equal(advance(closed, inputs({ closed: false, stored: b })).chosen, undefined);
});

test("a window opened with a target shows the target, not the stored channel", () => {
  const target = { channel: c };
  const opened = advance(start, inputs({ stored: b, target }));
  assert.equal(opened.chosen, c);
  // The target arriving after the seed replaces it.
  const seeded = advance(start, inputs({ stored: b }));
  assert.equal(seeded.chosen, b);
  assert.equal(advance(seeded, inputs({ stored: b, target })).chosen, c);
});

test("a choice made before the settings arrive is kept: the seed never overwrites one", () => {
  const picked: Held = { ...start, chosen: c, order: [a, b, c] };
  assert.equal(advance(picked, inputs({ stored: b })).chosen, c);
});

test("a deletion of the shown channel moves the choice as before, a seeded one included", () => {
  const seeded = advance(start, inputs({ stored: b }));
  const after = advance(
    seeded,
    inputs({ stored: b, order: [a, c], channels: held(1, 3), erased: new Set([b]) }),
  );
  assert.equal(after.chosen, a, "the one above it");
  // The stored value is still b, which is gone: the seed does not bring it back.
  const again = advance(after, inputs({ stored: b, order: [a, c], channels: held(1, 3) }));
  assert.equal(again.chosen, a);
});

test("the Panels channel taking the choice moves it, and the seed never picks a channel the sidebar hides", () => {
  const seeded = advance(start, inputs({ stored: b }));
  const hidden = advance(
    seeded,
    inputs({ stored: b, order: [a, c], channels: held(1, 3), hidden: b }),
  );
  assert.equal(hidden.chosen, a);
  assert.equal(
    advance(start, inputs({ stored: b, channels: held(1, 3), order: [a, c], hidden: b })).chosen,
    undefined,
  );
});

test("a render that changes nothing answers the same object", () => {
  const now = advance(start, inputs({ stored: b }));
  assert.equal(advance(now, inputs({ stored: b, order: now.order })), now);
});
