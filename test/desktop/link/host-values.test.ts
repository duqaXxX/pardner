/**
 * The values of the requests on the sections, the search and the profile as the package takes them,
 * and a search's candidates as a page does (P1 design 2.7), and the shapes
 * of a section's act and a profile's patch.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ArgOf, REQUESTS } from "../../../app/host-interface.ts";
import {
  arrangeAct,
  hostCandidate,
  profilePatch,
  searchFilters,
  searchScope,
} from "../../../app/link/host-values.ts";
import { applyAct } from "../../../src/protocol/arrangement-act.ts";

const bytes = (n: number, length = 32) => new Uint8Array(length).fill(n);
const hex = (n: number, length = 32) => Buffer.from(bytes(n, length)).toString("hex");
const channel = hex(1);
const section = hex(2, 16);
const other = hex(3, 16);
const root = { device: hex(4), name: hex(5, 16) };

test("each act on the sections takes the link's word, with null for last, none and top level", () => {
  type Act = ArgOf<"sections:arrange">["act"];
  const cases: [Act, object][] = [
    [
      { is: "new", name: "Work" },
      { type: "section-new", name: "Work" },
    ],
    [
      { is: "new", name: "Work", channel, parent: section },
      { type: "section-new", name: "Work", channel, parent: section },
    ],
    [
      { is: "rename", section, name: "Play" },
      { type: "section-rename", section, name: "Play" },
    ],
    [
      { is: "move", section },
      { type: "section-move", section, parent: null, before: null },
    ],
    [
      { is: "move", section, parent: other, before: other },
      { type: "section-move", section, parent: other, before: other },
    ],
    [
      { is: "remove", section },
      { type: "section-remove", section },
    ],
    [
      { is: "move-channel", channel },
      { type: "channel-move", channel, section: null, before: null },
    ],
    [
      { is: "move-channel", channel, section, before: hex(6) },
      { type: "channel-move", channel, section, before: hex(6) },
    ],
    [
      { is: "panels", channel },
      { type: "panels", channel },
    ],
    [
      { is: "ask-beside", ask: false },
      { type: "ask-beside", ask: false },
    ],
    [
      { is: "notify", on: false, done: true },
      { type: "notify", on: false, done: true },
    ],
    [
      { is: "notify", waiting: false, onlyAbsent: true },
      { type: "notify", waiting: false, onlyAbsent: true },
    ],
    [
      { is: "notify", done: false, checks: false, onlyAbsent: true },
      { type: "notify", done: false, checks: false, onlyAbsent: true },
    ],
  ];
  for (const [act, expected] of cases) {
    assert.ok(REQUESTS["sections:arrange"].arg.is({ act }), "not an act of the contract");
    assert.deepEqual(arrangeAct(act), expected);
  }
});

test("the package takes an act as it is made: a new section from a channel, then a move of it", () => {
  const made = applyAct(
    { base: null, sections: [], carried: {} },
    arrangeAct({ is: "new", name: "Work", channel }),
    new Set([channel]),
    () => section,
  );
  assert.ok(typeof made === "object");
  const moved = applyAct(
    made,
    arrangeAct({ is: "move", section }),
    new Set([channel]),
    () => other,
  );
  assert.ok(typeof moved === "object");
});

test("a scope with neither field is everywhere; a thread's has its channel and its root", () => {
  assert.deepEqual(searchScope({ is: "everywhere" }), {});
  assert.deepEqual(searchScope({ is: "channel", channel }), { channel: bytes(1) });
  assert.deepEqual(searchScope({ is: "thread", channel, root }), {
    channel: bytes(1),
    root: { device: bytes(4), name: bytes(5, 16) },
  });
});

test("filters name only what they keep: no sender and no time is anyone, any date", () => {
  assert.deepEqual(searchFilters([]), {});
  assert.deepEqual(searchFilters([hex(4)], 1_700_000_000_500), {
    from: [bytes(4)],
    since: 1_700_000_000_500,
  });
  assert.deepEqual(searchFilters([], 0), { since: 0 }, "zero is a time");
});

test("a candidate crosses with its ids in hex, with its thread only when it has one", () => {
  const candidate = {
    position: 7,
    channel: bytes(1),
    sender: bytes(4),
    time: 1_700_000_000_000,
    kind: 2,
    name: bytes(5, 16),
  };
  const expected = {
    position: 7,
    channel,
    sender: hex(4),
    time: 1_700_000_000_000,
    kind: 2,
    name: hex(5, 16),
  };
  assert.deepEqual(hostCandidate(candidate), expected);
  assert.deepEqual(
    hostCandidate({ ...candidate, thread: { device: bytes(4), name: bytes(5, 16) } }),
    { ...expected, thread: root },
  );
  assert.deepEqual(
    hostCandidate({
      ...candidate,
      thread: { device: bytes(4), name: bytes(5, 16) },
      root: 4,
    }),
    { ...expected, thread: root, root: 4 },
  );
  assert.equal(
    hostCandidate({ ...candidate, thread: { device: bytes(4), name: bytes(5, 16) }, root: 0 }).root,
    0,
    "a root at position 0 still crosses",
  );
  const many = Array.from({ length: 25_000 }, (_, i) =>
    hostCandidate({ ...candidate, position: i }),
  );
  assert.equal(structuredClone(many).at(-1)?.position, 24_999);
});

test("a profile's patch holds the edited fields alone", () => {
  // `setProfile` reads which fields are there, so an absent one is no key at all.
  assert.deepEqual(Object.keys(profilePatch({})), []);
  assert.deepEqual(profilePatch({ name: "" }), { name: "" });
  assert.deepEqual(profilePatch({ picture: "remove" }), { icon: null });
  assert.deepEqual(profilePatch({ name: "Alice", picture: bytes(9, 4) }), {
    name: "Alice",
    icon: bytes(9, 4),
  });
});
