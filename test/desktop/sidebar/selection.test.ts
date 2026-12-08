/** The channel on screen and where the choice goes when it leaves (Swift's `DeletionModelTests`, the selection's groups). */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  above,
  afterDeletion,
  leavesHidden,
  shownChannel,
} from "../../../desktop/pages/sidebar/model/selection.ts";
import { channel, held } from "./given.ts";

const [a, b, c, other] = [1, 2, 3, 9].map(channel) as [string, string, string, string];
const none = new Set<string>();
const gone = (...ids: string[]) => new Set(ids);

test("the channel shown is the chosen one while held, else the one with the lowest id", () => {
  assert.equal(shownChannel(b, held(1, 2, 3)), b);
  assert.equal(shownChannel(undefined, held(3, 2)), b, "not the first row drawn: the lowest id");
  assert.equal(shownChannel(other, held(2, 3)), b);
  assert.equal(shownChannel(a, []), undefined);
  assert.equal(shownChannel(undefined, []), undefined);
});

test("the choice moves for a deletion only, and also when none was chosen", () => {
  const move = (change: Partial<Parameters<typeof afterDeletion>[0]>) =>
    afterDeletion({ chosen: b, before: [a, b, c], after: [a, c], erased: none, ...change });
  assert.equal(move({ erased: gone(b) }), a);
  assert.equal(move({}), undefined, "a reset or a reconnection: the choice stays");
  assert.equal(move({ after: [] }), undefined, "the whole order emptied by a reset");
  assert.equal(move({ erased: gone(c) }), undefined, "another channel was deleted");
  assert.equal(move({ chosen: undefined, before: [b, c], after: [c], erased: gone(b) }), c);
  assert.equal(move({ chosen: other, before: [b, c], after: [c], erased: gone(b) }), c);
  // With none chosen the window shows the lowest id, which a section may draw below another.
  assert.equal(move({ chosen: undefined, before: [c, a], after: [c], erased: gone(a) }), c);
  assert.equal(move({ chosen: undefined, before: [], after: [], erased: gone(a) }), undefined);
});

test("the choice moves when the chosen channel becomes the Panels channel", () => {
  const move = (hidden?: string) =>
    afterDeletion({ chosen: b, before: [a, b, c], after: [a, c], erased: none, hidden });
  assert.equal(move(b), a);
  assert.equal(move(c), undefined);
  assert.equal(move(), undefined);
});

test("the choice clears when the Panels channel was the last one", () => {
  assert.equal(leavesHidden(a, a, []), true);
  assert.equal(leavesHidden(a, a, [b]), false);
  assert.equal(leavesHidden(b, a, []), false);
  assert.equal(leavesHidden(undefined, a, []), false);
  assert.equal(leavesHidden(a, undefined, []), false);
  assert.equal(leavesHidden(undefined, undefined, []), false, "nothing chosen, no Panels channel");
});

test("the choice moves to the channel above the one that left", () => {
  assert.equal(above(b, [a, b, c], [a, c]), a);
  assert.equal(above(a, [a, b, c], [b, c]), b, "the top one: the first left");
  assert.equal(above(c, [a, b, c], [a, b]), b);
  assert.equal(above(b, [a, b, c], [a, b, c]), undefined, "the chosen one stays");
  assert.equal(above(undefined, [a, b], [a]), undefined);
  assert.equal(above(other, [a, b], [a]), undefined, "it was never in the list");
  assert.equal(above(b, [a, b, c], [c]), c, "the one above went too");
  assert.equal(above(a, [a], []), undefined);
});
