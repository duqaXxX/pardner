/** What a writer keeps of its own items (`OwnNewest`): the newest of an epoch and the newest there of the run, held against every item, in any order. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { OwnNewest } from "../../../src/chat/relay/own-newest.ts";
import { bytesEqual } from "../../../src/protocol/bytes.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";
import { seeded } from "../../protocol/plain-closure.ts";
import { fill } from "../../relay/world.ts";

test("the newest of each epoch and of the run there are those of the whole list, and no more than two are kept for each", () => {
  const run = fill(1, 16);
  for (let seed = 1; seed <= 200; seed++) {
    const rand = seeded(seed);
    const own = new OwnNewest<number>(run);
    let all: { channel: Bytes; epoch: Bytes; run: Bytes; position: number; value: number }[] = [];
    for (let i = 0; i < 40; i++) {
      if (rand.chance(0.03)) {
        own.clear();
        all = [];
      }
      const item = {
        channel: fill(10 + rand.int(2)),
        epoch: fill(20 + rand.int(3)),
        run: fill(1 + rand.int(3), 16),
        position: rand.int(1000),
        value: i,
      };
      if (all.some((o) => o.position === item.position)) continue; // a position is one item
      all.push(item);
      own.take(item, item.position, item.value);
      const { channel, epoch } = item;
      const newest = (list: typeof all) =>
        list.toSorted((a, b) => a.position - b.position).at(-1)?.value;
      const here = all.filter((o) => bytesEqual(o.channel, channel) && bytesEqual(o.epoch, epoch));
      assert.deepEqual(
        own.of(channel, epoch),
        { any: newest(here), ofRun: newest(here.filter((o) => bytesEqual(o.run, run))) },
        `seed ${seed}, item ${i}`,
      );
    }
    assert.ok(own.size() <= 2 * 2 * 3);
    assert.deepEqual(own.of(fill(99), fill(20)), { any: undefined, ofRun: undefined });
  }
});
