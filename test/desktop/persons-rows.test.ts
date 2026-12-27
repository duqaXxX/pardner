/** What the persons' menu of a page reads of the rows it is told (`app/pages/persons/model.ts`). */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { PersonRow } from "../../app/host-interface.ts";
import {
  hasOther,
  removable,
  startPersons,
  waitingForOthers,
} from "../../app/pages/persons/model.ts";

const SAM: PersonRow = { person: "1", name: "Sam", current: true };
const TEST: PersonRow = { person: "2", name: "Test", waiting: 2 };
const GONE: PersonRow = { person: "3", mark: "not-removed" };

test("what waits for the persons not in use is summed, zero for none", () => {
  assert.equal(waitingForOthers([]), 0);
  assert.equal(waitingForOthers([SAM, GONE]), 0);
  assert.equal(waitingForOthers([SAM, TEST, { person: "4", waiting: 5 }]), 7);
});

test("there is another person when one beside the one in use can be switched to", () => {
  assert.equal(hasOther([]), false);
  assert.equal(hasOther([SAM]), false);
  assert.equal(hasOther([SAM, GONE]), false);
  assert.equal(hasOther([SAM, TEST]), true);
});

test("a row can be removed with two persons or more, and again when its removal did not end", () => {
  assert.equal(removable(SAM, [SAM]), false);
  assert.equal(removable(SAM, [SAM, TEST]), true);
  assert.equal(removable(TEST, [SAM, TEST]), true);
  assert.equal(removable(SAM, [SAM, GONE]), false, "no other person to switch to");
  assert.equal(removable(GONE, [SAM, GONE]), true);
});

test("the rows told are held, and a picture that did not change stays the same bytes, so that it is not decoded anew", () => {
  let tell: (rows: PersonRow[]) => void = () => {};
  const persons = startPersons({
    onPersons: (listener) => {
      tell = listener;
      return () => {};
    },
  });
  assert.deepEqual(persons.get(), []);
  let told = 0;
  persons.subscribe(() => told++);
  const picture = new Uint8Array([1, 2, 3]);
  tell([{ ...SAM, picture }, TEST]);
  const [sam, other] = persons.get();
  tell([
    { ...SAM, picture: picture.slice() },
    { ...TEST, waiting: 3 },
  ]);
  assert.equal(told, 2);
  assert.equal(persons.get()[0], sam, "a row that did not change is the one held");
  assert.notEqual(persons.get()[1], other);
  assert.equal(persons.get()[1]?.waiting, 3);
  tell([{ person: "1", name: "Sam", picture: picture.slice() }]);
  assert.equal(persons.get()[0]?.picture, picture, "the row changed and its picture did not");
  tell([{ person: "1", name: "Sam", picture: new Uint8Array([9]) }]);
  assert.deepEqual(persons.get()[0]?.picture, new Uint8Array([9]));
});
