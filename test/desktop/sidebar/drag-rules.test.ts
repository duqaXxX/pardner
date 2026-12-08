/** Where a drop lands: the act each dragged item and hovered place make, from the shown order alone (Swift's `SidebarDragTests`). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { REQUESTS } from "../../../desktop/host-interface.ts";
import {
  type Band,
  dropAct,
  edgeOf,
  type Item,
  type Place,
  placeOf,
  type Zone,
} from "../../../desktop/pages/sidebar/model/drag-rules.ts";
import { type Tree, treeOf } from "../../../desktop/pages/sidebar/model/tree.ts";
import { channel, held, layout, section } from "./given.ts";

const [a, b, c, d] = [1, 2, 3, 4].map(channel) as [string, string, string, string];
const [s1, s2, s3, s1a, s1b, gone] = [0x11, 0x22, 0x33, 0x1a, 0x1b, 0x99].map(section) as [
  string,
  string,
  string,
  string,
  string,
  string,
];

const item = (id: string): Item =>
  id.length === 64 ? { is: "channel", channel: id } : { is: "section", section: id };
const header = (id: string, band: Band): Place => ({ is: "header", section: id, band });
const row = (id: string, below: boolean): Place => ({ is: "row", channel: id, below });
const CHANNELS: Place = { is: "channels" };
const empty = (id: string): Place => ({ is: "empty", section: id });

const toChannel = (of: string, into?: string, before?: string) => ({
  is: "move-channel",
  channel: of,
  ...(into !== undefined && { section: into }),
  ...(before !== undefined && { before }),
});
const toSection = (of: string, parent?: string, before?: string) => ({
  is: "move",
  section: of,
  ...(parent !== undefined && { parent }),
  ...(before !== undefined && { before }),
});

/** s1 holds a, b; s2 holds c; "Channels" holds d. */
const flat = treeOf(held(1, 2, 3, 4), layout([0x11, "One", [1, 2]], [0x22, "Two", [3]]));

/** The act of dropping `of` on `place`, which the router takes when there is one. */
function act(of: string, place: Place, tree: Tree = flat, current = true) {
  const made = dropAct(item(of), place, tree, current);
  if (made) assert.equal(REQUESTS["sections:arrange"].arg.is({ act: made }), true);
  return made;
}

test("a channel on a header goes last in the section", () => {
  assert.deepEqual(act(d, header(s1, "before")), toChannel(d, s1));
  assert.deepEqual(act(a, header(s1, "after")), toChannel(a, s1));
  assert.equal(act(b, header(s1, "inside")), undefined, "already last");
});

test("a channel between rows lands before the row below", () => {
  assert.deepEqual(act(c, row(a, false)), toChannel(c, s1, a));
  assert.deepEqual(act(c, row(a, true)), toChannel(c, s1, b));
  assert.deepEqual(act(c, row(b, true)), toChannel(c, s1), "below the last row");
  assert.deepEqual(act(b, row(a, false)), toChannel(b, s1, a));
});

test("a channel where it already is does nothing", () => {
  assert.equal(act(a, row(a, false)), undefined);
  assert.equal(act(a, row(a, true)), undefined);
  assert.equal(act(a, row(b, false)), undefined, "directly above b already");
  assert.equal(act(b, row(b, true)), undefined);
  assert.equal(act(d, CHANNELS), undefined, "already under Channels");
});

test("a channel leaves its section on Channels and enters one from there", () => {
  assert.deepEqual(act(a, CHANNELS), toChannel(a));
  assert.deepEqual(act(d, row(c, false)), toChannel(d, s2, c));
});

test("a row outside every section gives no act", () => {
  assert.equal(act(a, row(d, false)), undefined);
});

test("sections reorder on headers", () => {
  assert.deepEqual(act(s2, header(s1, "before")), toSection(s2, undefined, s1));
  assert.deepEqual(act(s1, header(s2, "after")), toSection(s1));
  assert.deepEqual(act(s1, CHANNELS), toSection(s1));
  assert.equal(act(s2, CHANNELS), undefined, "already last");
});

test("a section on itself, where it is, or on a row does nothing", () => {
  for (const band of ["before", "inside", "after"] as const)
    assert.equal(act(s1, header(s1, band)), undefined);
  assert.equal(act(s1, header(s2, "before")), undefined, "directly above s2 already");
  assert.equal(act(s1, row(c, false)), undefined);
});

test("nothing while not current, for an unknown item or onto an unknown section", () => {
  assert.equal(act(d, header(s1, "inside"), flat, false), undefined);
  assert.equal(act(s2, header(s1, "before"), flat, false), undefined);
  assert.equal(act(channel(9), CHANNELS), undefined);
  assert.equal(act(gone, CHANNELS), undefined);
  assert.equal(act(d, header(gone, "inside")), undefined);
  assert.equal(act(d, empty(gone)), undefined);
  assert.equal(act(s1, header(gone, "inside")), undefined);
});

const ZONE_ROW: Zone = { is: "row", channel: a };

test("a row's halves pick before it or before the row below", () => {
  assert.deepEqual(placeOf(ZONE_ROW, item(c), 5, 30), row(a, false));
  assert.deepEqual(placeOf(ZONE_ROW, item(c), 15, 30), row(a, false), "the middle is upper");
  assert.deepEqual(placeOf(ZONE_ROW, item(c), 25, 30), row(a, true));
  assert.deepEqual(act(c, placeOf(ZONE_ROW, item(c), 25, 30)), toChannel(c, s1, b));
  assert.deepEqual(act(c, placeOf({ is: "row", channel: b }, item(c), 25, 30)), toChannel(c, s1));
});

test("a header's bands count for a section only", () => {
  const open: Zone = { is: "header", section: s1, folded: false };
  const folded: Zone = { is: "header", section: s1, folded: true };
  assert.deepEqual(
    [5, 14, 16, 25].map((y) => placeOf(open, item(s2), y, 30)),
    [header(s1, "before"), header(s1, "before"), header(s1, "inside"), header(s1, "inside")],
  );
  assert.deepEqual(
    [5, 9, 11, 19, 21, 29].map((y) => placeOf(folded, item(s2), y, 30)),
    (["before", "before", "inside", "inside", "after", "after"] as const).map((band) =>
      header(s1, band),
    ),
  );
  for (const zone of [open, folded])
    assert.deepEqual(placeOf(zone, item(c), 25, 30), header(s1, "inside"));
  assert.deepEqual(placeOf({ is: "channels" }, item(a), 25, 30), CHANNELS);
  assert.deepEqual(
    [
      header(s1, "before"),
      header(s1, "after"),
      header(s1, "inside"),
      row(a, true),
      row(a, false),
      CHANNELS,
      empty(s1),
    ].map(edgeOf),
    ["top", "bottom", undefined, "bottom", "top", undefined, undefined],
  );
});

/** s1 (a) holds s1a (b) and s1b (); then s2 (c) and s3 (); "Channels" holds d. */
const nested = treeOf(
  held(1, 2, 3, 4),
  layout(
    [0x11, "One", [1]],
    [0x1a, "One A", [2], 0x11],
    [0x1b, "One B", [], 0x11],
    [0x22, "Two", [3]],
    [0x33, "Three", []],
  ),
);

test("a section dropped inside another is its last subsection", () => {
  assert.deepEqual(act(s2, header(s1, "inside"), nested), toSection(s2, s1));
  assert.deepEqual(act(s2, header(s3, "inside"), nested), toSection(s2, s3));
  assert.deepEqual(act(s1a, header(s1, "inside"), nested), toSection(s1a, s1));
  assert.equal(act(s1b, header(s1, "inside"), nested), undefined, "already last in s1");
});

test("a section dropped before or after a nested one takes its parent", () => {
  assert.deepEqual(act(s2, header(s1b, "before"), nested), toSection(s2, s1, s1b));
  assert.deepEqual(act(s2, header(s1a, "after"), nested), toSection(s2, s1, s1b));
  assert.deepEqual(act(s2, header(s1b, "after"), nested), toSection(s2, s1));
  assert.deepEqual(act(s1b, header(s1a, "before"), nested), toSection(s1b, s1, s1a));
  assert.equal(act(s1a, header(s1b, "before"), nested), undefined);
  assert.equal(act(s1b, header(s1a, "after"), nested), undefined);
});

test("a section dropped beside a top-level one leaves its parent", () => {
  assert.deepEqual(act(s1b, header(s2, "before"), nested), toSection(s1b, undefined, s2));
  assert.deepEqual(act(s1a, header(s3, "after"), nested), toSection(s1a));
  assert.deepEqual(act(s3, header(s1, "after"), nested), toSection(s3, undefined, s2));
  assert.deepEqual(act(s1a, CHANNELS, nested), toSection(s1a), "Channels is the top level, last");
  assert.equal(act(s3, CHANNELS, nested), undefined);
});

test("a section on itself or a descendant is no drop", () => {
  for (const band of ["before", "inside", "after"] as const)
    for (const target of [s1, s1a, s1b])
      assert.equal(act(s1, header(target, band), nested), undefined, `${target} ${band}`);
  assert.equal(act(s1a, header(s1a, "inside"), nested), undefined);
  assert.notEqual(act(s1a, header(s1, "before"), nested), undefined);
  assert.notEqual(act(s1a, header(s1b, "inside"), nested), undefined);
});

test("a channel on a nested header goes into that section", () => {
  assert.deepEqual(act(d, header(s1b, "before"), nested), toChannel(d, s1b));
  assert.deepEqual(act(a, header(s1a, "inside"), nested), toChannel(a, s1a));
  assert.deepEqual(act(d, row(b, false), nested), toChannel(d, s1a, b));
});

test("an empty section's row takes a channel and a section", () => {
  const tree = treeOf(held(1, 4), layout([0x11, "One", [1]], [0x33, "Empty", []]));
  const zone: Zone = { is: "empty", section: s3 };
  assert.deepEqual(placeOf(zone, item(d), 25, 30), empty(s3));
  assert.deepEqual(act(d, placeOf(zone, item(d), 5, 30), tree), toChannel(d, s3));
  assert.deepEqual(act(a, empty(s3), tree), toChannel(a, s3));
  assert.deepEqual(act(s1, placeOf(zone, item(s1), 5, 30), tree), toSection(s1, s3));
  assert.equal(act(d, empty(s3), tree, false), undefined);
  assert.equal(act(s1, empty(s3), tree, false), undefined);
});

test("a section on its own or a descendant's empty row is no drop", () => {
  assert.equal(act(s3, empty(s3), nested), undefined);
  assert.equal(act(s1, empty(s1a), nested), undefined);
  assert.equal(act(s1, empty(gone), nested), undefined);
  assert.deepEqual(act(s1a, empty(s3), nested), toSection(s1a, s3));
});
