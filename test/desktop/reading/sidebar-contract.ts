/**
 * The contract of a `SidebarSource` (plan 2.6), one file that both sides run: R's real source over a store (R3) and P3's stand-in (S1)
 * pass the same cases. A harness gives the source and `apply`, which turns an abstract change into whatever the side feeds its source
 * with: link events on a real store, a direct call on a stand-in. `apply` may answer a promise (a store folds in a queue); every case
 * waits for it. The cases that need a real window (rows that render) are `sidebar-contract.window.ts`, over the same changes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Change, channelId, fill, type Harness, LARGE } from "./sidebar-changes.ts";

export type { Change, Harness };
export { channelId, fill, LARGE };

/** Registers the cases of the contract for the harness `make` builds anew for each. */
export function sidebarContract(label: string, make: () => Harness): void {
  const run = async (harness: Harness, changes: readonly Change[]) => {
    for (const change of changes) await harness.apply(change);
  };
  const [a, b, c] = [channelId(1), channelId(2), channelId(3)];
  const small = (): Change[] => [
    { is: "add", channel: c },
    { is: "add", channel: a },
    { is: "add", channel: b },
    { is: "name", channel: a, name: "alpha" },
    { is: "waiting", channel: b, count: 2 },
    { is: "section", id: "work", name: "Work", channels: [a, b] },
  ];

  test(`${label}: the channels are held by id, with the count of each`, async () => {
    const harness = make();
    await run(harness, small());
    const { channels } = harness.source.get();
    assert.deepEqual(channels, [
      { id: a, waiting: 0 },
      { id: b, waiting: 2 },
      { id: c, waiting: 0 },
    ]);
    await harness.apply({ is: "remove", channel: b });
    assert.deepEqual(
      harness.source.get().channels.map((entry) => entry.id),
      [a, c],
    );
    await harness.apply({ is: "add", channel: b });
    assert.deepEqual(
      harness.source.get().channels.map((entry) => entry.id),
      [a, b, c],
      "back in its place by id",
    );
  });

  test(`${label}: a delivery that changes nothing leaves every object the same`, async () => {
    const harness = make();
    await run(harness, small());
    const before = harness.source.get();
    for (let i = 0; i < 5; i++) await harness.apply({ is: "nothing" });
    const after = harness.source.get();
    assert.equal(after, before, "get()");
    assert.equal(after.channels, before.channels, "channels");
    for (const [index, entry] of before.channels.entries())
      assert.equal(after.channels[index], entry, `entry ${index}`);
    assert.equal(after.names, before.names, "names");
    assert.equal(after.arrangement, before.arrangement, "arrangement");
  });

  test(`${label}: one count changes one entry and keeps the others`, async () => {
    const harness = make();
    await run(harness, small());
    const before = harness.source.get();
    await harness.apply({ is: "waiting", channel: c, count: 1 });
    const after = harness.source.get();
    assert.notEqual(after.channels, before.channels, "a new list");
    assert.deepEqual(
      after.channels.map((entry) => entry.waiting),
      [0, 2, 1],
    );
    assert.equal(after.channels[0], before.channels[0], "the first keeps its object");
    assert.equal(after.channels[1], before.channels[1], "the second keeps its object");
    assert.notEqual(after.channels[2], before.channels[2], "the third is a new object");
    assert.equal(after.names, before.names, "names");
    assert.equal(after.arrangement, before.arrangement, "arrangement");
    await harness.apply({ is: "waiting", channel: c, count: 0 });
    assert.deepEqual(
      harness.source.get().channels.map((entry) => entry.waiting),
      [0, 2, 0],
      "back to none",
    );
  });

  test(`${label}: a name changes the names and nothing else, and a section changes the arrangement and nothing else`, async () => {
    const harness = make();
    await run(harness, small());
    const before = harness.source.get();
    await harness.apply({ is: "name", channel: b, name: "beta" });
    const named = harness.source.get();
    assert.equal(named.names.channels.get(b), "beta");
    assert.equal(named.names.channels.get(a), "alpha");
    assert.notEqual(named.names, before.names);
    assert.equal(named.channels, before.channels, "channels");
    assert.equal(named.arrangement, before.arrangement, "arrangement");
    await harness.apply({ is: "section", id: "home", name: "Home", channels: [c] });
    const arranged = harness.source.get();
    assert.deepEqual(arranged.arrangement.sections?.map((section) => section.id).sort(), [
      "home",
      "work",
    ]);
    assert.equal(
      arranged.arrangement.sections?.find((section) => section.id === "home")?.name,
      "Home",
    );
    assert.notEqual(arranged.arrangement, named.arrangement);
    assert.equal(arranged.names, named.names, "names");
    assert.equal(arranged.channels, named.channels, "channels");
  });

  test(`${label}: a deleted channel leaves the list and joins erased, and nothing else changes`, async () => {
    const harness = make();
    await run(harness, small());
    const before = harness.source.get();
    await harness.apply({ is: "erase", channel: b });
    const after = harness.source.get();
    assert.deepEqual(
      after.channels.map((entry) => entry.id),
      [a, c],
    );
    assert.deepEqual([...after.erased], [b]);
    assert.equal(after.channels[0], before.channels[0], "the first keeps its object");
    assert.equal(after.channels[1], before.channels[2], "the last keeps its object");
    assert.equal(after.names, before.names, "names");
    assert.equal(after.arrangement, before.arrangement, "arrangement");
    const once = after;
    await harness.apply({ is: "erase", channel: b });
    assert.equal(harness.source.get(), once, "a second deletion changes nothing");
  });

  test(`${label}: the Panels channel is left out of the list, and only the arrangement says it`, async () => {
    const harness = make();
    await run(harness, small());
    const before = harness.source.get();
    await harness.apply({ is: "panels", channel: b });
    const after = harness.source.get();
    assert.equal(after.arrangement.panels, b);
    assert.deepEqual(
      after.channels.map((entry) => entry.id),
      [a, c],
      "held, and not listed",
    );
    assert.equal(after.channels[0], before.channels[0], "the first keeps its object");
    assert.equal(after.channels[1], before.channels[2], "the last keeps its object");
    assert.equal(after.names, before.names, "names");
    assert.equal(after.erased, before.erased, "erased");
    assert.deepEqual(
      after.arrangement.sections,
      before.arrangement.sections,
      "the sections stay with it",
    );
    await harness.apply({ is: "add", channel: channelId(4) });
    assert.deepEqual(
      harness.source.get().channels.map((entry) => entry.id),
      [a, c, channelId(4)],
      "a later channel is listed, the Panels channel is not",
    );
  });

  test(`${label}: the end of the start changes it alone`, async () => {
    const harness = make();
    await run(harness, small());
    const before = harness.source.get();
    assert.equal(before.startEnded, false);
    await harness.apply({ is: "startEnded" });
    const after = harness.source.get();
    assert.equal(after.startEnded, true);
    assert.equal(after.channels, before.channels, "channels");
    assert.equal(after.names, before.names, "names");
    assert.equal(after.arrangement, before.arrangement, "arrangement");
    assert.equal(after.erased, before.erased, "erased");
    await harness.apply({ is: "startEnded" });
    assert.equal(harness.source.get(), after, "told again, nothing changes");
  });

  test(`${label}: a reset empties the names, the arrangement, the channels, the erased and the end of the start, and counts itself`, async () => {
    const harness = make();
    await run(harness, small());
    await harness.apply({ is: "panels", channel: channelId(4) });
    await harness.apply({ is: "erase", channel: c });
    await harness.apply({ is: "startEnded" });
    const before = harness.source.get();
    assert.ok(before.names.channels.size > 0 && before.channels.length > 0);
    assert.ok(before.erased.size > 0 && before.startEnded);
    assert.ok(before.arrangement.current && before.arrangement.panels);
    await harness.apply({ is: "reset" });
    const after = harness.source.get();
    assert.deepEqual(after.channels, []);
    assert.equal(after.names.channels.size, 0);
    assert.equal(after.erased.size, 0, "erased");
    assert.equal(after.startEnded, false, "startEnded");
    assert.deepEqual(
      after.arrangement,
      { askBeside: true, current: false, behind: false, notApplied: false },
      "the whole arrangement",
    );
    assert.equal(after.generation, before.generation + 1);
    await harness.apply({ is: "add", channel: a });
    assert.deepEqual(
      harness.source.get().channels,
      [{ id: a, waiting: 0 }],
      "it reads again after",
    );
  });

  test(`${label}: a listener sees the change it is told of, and one that stopped hears no more`, async () => {
    const harness = make();
    const first: number[] = [];
    const second: number[] = [];
    const count = () => harness.source.get().channels.length;
    const stop = harness.source.subscribe(() => first.push(count()));
    harness.source.subscribe(() => second.push(count()));
    await harness.apply({ is: "add", channel: a });
    assert.equal(first.at(-1), 1, "the first reads the new snapshot when told");
    assert.equal(second.at(-1), 1, "the second reads the new snapshot when told");
    stop();
    const [heardFirst, heardSecond] = [first.length, second.length];
    await harness.apply({ is: "add", channel: b });
    await harness.apply({ is: "waiting", channel: b, count: 3 });
    assert.equal(first.length, heardFirst, "nothing after stop");
    assert.ok(second.length > heardSecond, "the other still hears");
    assert.equal(second.at(-1), 2, "and reads the new snapshot");
    stop();
  });

  test(`${label}: ${LARGE.channels} channels and ${LARGE.sections} sections, and 200 deliveries that change no count give the same list`, async () => {
    const harness = make();
    await run(harness, fill(LARGE.channels, LARGE.sections));
    const before = harness.source.get();
    assert.equal(before.channels.length, LARGE.channels);
    assert.equal(before.arrangement.sections?.length, LARGE.sections);
    for (let i = 0; i < 200; i++) await harness.apply({ is: "nothing" });
    const after = harness.source.get();
    assert.equal(after.channels, before.channels);
    assert.equal(after, before);
    await harness.apply({ is: "waiting", channel: channelId(500), count: 4 });
    const changed = harness.source.get().channels;
    assert.equal(
      changed.filter((entry, index) => entry !== before.channels[index]).length,
      1,
      "one entry is new",
    );
    assert.equal(changed.find((entry) => entry.id === channelId(500))?.waiting, 4);
  });
}
