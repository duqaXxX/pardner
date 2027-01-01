/** `Latest` for a reader in the sequence's order: it shows what the one that keeps every value shows, and holds one value a sender. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { head } from "../../src/protocol/items.ts";
import { Latest } from "../../src/protocol/latest.ts";
import { fill } from "../relay/world.ts";
import { stillHeld } from "../support/heap.ts";
import { seeded } from "./plain-closure.ts";

const ROW = "usage";
const read = (content: string) => (content === "bad" ? undefined : content);

test("in order, the value shown is the one of a reader that keeps them all: names that come again, contents that do not read, files", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const rand = seeded(seed);
    const all = new Latest(ROW, read);
    const ordered = new Latest(ROW, read, { inOrder: true });
    let position = 0;
    let last: Parameters<typeof all.take> | undefined;
    for (let i = 0; i < 40; i++) {
      const again = last !== undefined && rand.chance(0.1); // the same place is taken again
      if (!again) {
        position += 1 + rand.int(3);
        last = [
          position,
          {
            ...head(rand.chance(0.9) ? ROW : "profile"),
            sender: fill(1 + rand.int(2)),
            name: fill(10 + rand.int(8), 16),
            blobs: rand.chance(0.1) ? [fill(5)] : [],
          },
          rand.chance(0.2) ? "bad" : `value ${i}`,
        ];
      }
      const taken = last as Parameters<typeof all.take>;
      all.take(...taken);
      ordered.take(...taken);
      for (const sender of [fill(1), fill(2)])
        assert.equal(ordered.of(sender), all.of(sender), `seed ${seed}, step ${i}`);
    }
  }
});

test("in order, a value goes once a newer one reads (#722)", async () => {
  const held: Record<string, WeakRef<object>> = {};
  const latest = new Latest(
    ROW,
    (content) => {
      const value = { content };
      held[content] = new WeakRef(value);
      return value;
    },
    { inOrder: true },
  );
  for (const [i, content] of ["first", "second", "third"].entries())
    latest.take(i, { ...head(ROW), sender: fill(1), name: fill(10 + i, 16), blobs: [] }, content);
  assert.deepEqual(await stillHeld(held), ["third"]);
  assert.equal(latest.of(fill(1))?.content, "third");
});
