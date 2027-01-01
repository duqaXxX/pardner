/**
 * The app outbox as the store hands it back (new channel design 4): whatever the file holds, it loads without
 * a throw, a wrong item, entry or channel is dropped, and a null optional field is an absent one.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type AppOutbox, Boxes, Outbox } from "../../src/protocol/app-outbox.ts";
import { head } from "../../src/protocol/items.ts";
import { DELETION_TYPE } from "../../src/protocol/outbox.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { fill, keyed, message, signedDeletion } from "../relay/world.ts";

const channel = fill(9);
const item = { name: fill(1, 16), ...head("prompt"), to: fill(2), content: "{}", files: [] };
/** This device, an app: what the loader judges a stored item's writer by. */
const self = fill(3);
const load = (stored: unknown, c: Bytes = channel) => new Boxes(stored as AppOutbox, self).items(c);
const holding = (items: unknown[]) => ({
  pending: null,
  channels: [{ channel, items }],
});

test("a stored outbox of any shape loads without a throw, and keeps only what is sound", () => {
  const shapes: [string, unknown, number][] = [
    ["null item", holding([null, item]), 1],
    ["re null", holding([{ ...item, re: null }]), 1],
    ["built null", holding([{ ...item, built: null }]), 1],
    ["to null", holding([{ ...item, ...head("piece"), to: null }]), 0],
    ["a null channel entry", { pending: null, channels: [null, { channel, items: [item] }] }, 1],
    ["channels not an array", { pending: null, channels: { channel } }, 0],
    ["items not an array", { pending: null, channels: [{ channel, items: 5 }] }, 0],
    ["pending a string", { pending: "x", channels: [] }, 0],
    ["re a number", holding([{ ...item, re: 5 }]), 0],
    ["built a number", holding([{ ...item, built: 5 }]), 1],
    ["no stored value", undefined, 0],
  ];
  for (const [label, stored, kept] of shapes) assert.equal(load(stored).length, kept, label);
});

test("a null optional field is an absent one: the item is kept, without it", () => {
  const [kept] = load(
    holding([{ ...item, to: null, ...head("text"), incarnation: null, re: null, built: null }]),
  );
  assert.ok(kept);
  assert.equal(kept.to, undefined);
  assert.equal(kept.incarnation, undefined);
  assert.equal(kept.re, undefined);
  assert.equal(kept.built, undefined);
  const [withTo] = load(holding([{ ...item, incarnation: null }]));
  assert.deepEqual(withTo?.to, item.to);
});

test("damaged built bytes leave the item unbuilt, and bytes that are its own are kept", () => {
  const sender = keyed();
  const mine = { name: fill(1, 16), ...head("text"), content: "{}", files: [] };
  const made = (name: Bytes) =>
    message(sender, channel, { id: fill(3), key: fill(4) }, { name, ...head("text") });
  const ok = made(mine.name);
  const other = made(fill(7, 16));
  const built = (b: { signed: Bytes; sig: Bytes }, sig = b.sig) => ({
    signed: b.signed,
    signature: sig,
  });
  const cases: [string, unknown, boolean][] = [
    ["its own", built(ok), true],
    ["undecodable", { signed: fill(1, 10), signature: ok.sig }, false],
    ["another name", built(other), false],
    ["a short signature", built(ok, ok.sig.slice(0, 63)), false],
  ];
  for (const [label, b, kept] of cases) {
    const [item] = load(holding([{ ...mine, built: b }]));
    assert.ok(item, `${label}: the item stays`);
    assert.equal(item.built !== undefined, kept, label);
  }
  // No name, or a null one, beside bytes that would otherwise be its own: no throw, the item dropped.
  for (const name of [undefined, null]) {
    const { name: _, ...nameless } = mine;
    assert.equal(
      load(holding([{ ...nameless, name, built: built(ok) }])).length,
      0,
      `name ${name}`,
    );
  }
});

test("a stored item its device may not write is dropped at load: a bot's row, an app's text that names something (messages design 8)", () => {
  const own = { device: self, name: fill(5, 16) };
  const text = { name: fill(1, 16), ...head("text"), content: "{}", files: [] };
  assert.equal(load(holding([text])).length, 1, "control");
  assert.equal(load(holding([{ ...text, re: own }])).length, 0);
  assert.equal(load(holding([{ ...text, ...head("piece"), re: own }])).length, 0);
  assert.equal(load(holding([{ ...text, type: 1, topic: 99 }])).length, 0, "a row no table holds");
});

test("sections 3: a `sidebar` item entry is kept when its content reads and it has no channel and is no setup name, and dropped otherwise", () => {
  const section = { id: "a1".repeat(16), name: "Work", channels: [] };
  const entry = (content: string, over = {}) => ({
    row: "sidebar",
    name: fill(5, 16),
    content,
    setup: false,
    ...over,
  });
  const reads = JSON.stringify({ base: null, sections: [section] });
  const kept = (e: unknown) =>
    new Boxes({ pending: null, channels: [], names: [e] } as AppOutbox, self).names;
  assert.deepEqual(
    kept(entry(reads)).map((n) => n.row),
    ["sidebar"],
  );
  assert.deepEqual(
    kept(entry(reads, { channel: null })).map((n) => n.row),
    ["sidebar"],
  );
  assert.deepEqual(
    kept(entry(reads, { channel: fill(9) })),
    [],
    "a `sidebar` item has no channel field",
  );
  assert.deepEqual(kept(entry(JSON.stringify({ base: null }))), [], "a content that does not read");
  assert.deepEqual(kept(entry(reads, { setup: undefined })), [], "no setup flag");
  assert.deepEqual(kept(entry(reads, { setup: true })), [], "never a setup name");
});

test("person profile 2.3: a `person` item entry is kept when its content is a profile, setup name or not, and the old name-only content is dropped", () => {
  const entry = (content: string, over = {}) => ({
    row: "person",
    name: fill(5, 16),
    content,
    setup: false,
    ...over,
  });
  const kept = (e: unknown) =>
    new Boxes({ pending: null, channels: [], names: [e] } as AppOutbox, self).names;
  const profile = JSON.stringify({ base: null, name: "Ada", icon: null });
  assert.deepEqual(
    kept(entry(profile)).map((n) => [n.row, n.setup]),
    [["person", false]],
  );
  assert.deepEqual(
    kept(entry(profile, { setup: true })).map((n) => [n.row, n.setup]),
    [["person", true]],
    "a setup name is a profile over no base",
  );
  assert.deepEqual(kept(entry(JSON.stringify({ name: "Ada" }))), [], "a name-only content");
  assert.deepEqual(kept(entry(JSON.stringify({ base: null, name: "Ada" }))), [], "no icon");
  assert.deepEqual(
    kept(entry(profile, { channel: fill(9) })),
    [],
    "a `person` item has no channel field",
  );
});

test("deletion 3.1: an item of a deletion is kept with its built bytes, which decode as a deletion of its name, and dropped otherwise", () => {
  const sender = keyed();
  const name = fill(1, 16);
  const made = (n: Bytes, of: Bytes = channel) =>
    signedDeletion(sender, {
      channel: of,
      signerPerson: fill(2),
      name: n,
      targets: [{ device: sender.id, name: fill(3, 16) }],
    });
  const ok = made(name);
  const item = { name, type: DELETION_TYPE, topic: 0, closes: false, content: "", files: [] };
  const built = (b: { signed: Bytes; sig: Bytes }, sig = b.sig) => ({
    signed: b.signed,
    signature: sig,
  });
  const cases: [string, unknown, boolean][] = [
    ["its own", { ...item, built: built(ok) }, true],
    [
      "a message's bytes",
      { ...item, built: built(message(sender, channel, { id: fill(3), key: fill(4) }, { name })) },
      false,
    ],
    ["another name", { ...item, built: built(made(fill(7, 16))) }, false],
    [
      "another channel's deletion [unit 4 row 9]",
      { ...item, built: built(made(name, fill(8))) },
      false,
    ],
    ["a short signature", { ...item, built: built(ok, ok.sig.slice(0, 63)) }, false],
    ["no built bytes", item, false],
    ["a null one", { ...item, built: null }, false],
    [
      "an extra body, to and re are not kept",
      {
        ...item,
        content: "{}",
        to: fill(2),
        re: { device: fill(2), name: fill(3, 16) },
        built: built(ok),
      },
      true,
    ],
  ];
  for (const [label, stored, kept] of cases) {
    const [loaded, ...more] = load(holding([stored]));
    assert.equal(loaded !== undefined, kept, label);
    assert.equal(more.length, 0);
    if (loaded) {
      assert.equal(loaded.type, DELETION_TYPE, label);
      assert.equal(loaded.content, "", label);
      assert.equal(loaded.to, undefined, label);
      assert.equal(loaded.re, undefined, label);
    }
  }
});

test("Outbox.write asks what blocks it only when a change waits, so that nothing is gone over at each call", () => {
  const boxes = new Boxes(undefined, self);
  const outbox = new Outbox({
    self: fill(2),
    reading: { deleted: { covers: () => false, release: () => {} } },
    boxes,
  });
  const unasked = () => assert.fail("asked with nothing to write");
  assert.deepEqual(outbox.write(unasked), [], "nothing changed");
  outbox.setEntry("pending", null);
  assert.deepEqual(
    outbox.write(() => true),
    [],
    "blocked",
  );
  assert.equal(outbox.write(() => false)[0]?.do, "write", "the change still waits");
  outbox.setEntry("pending", null);
  assert.deepEqual(outbox.write(unasked), [], "a write is unanswered");
  outbox.written(false);
  assert.deepEqual(outbox.write(unasked), [], "a write failed");
});

/** An `Outbox` over an empty store, with nothing waiting for a write. */
const empty = () =>
  new Outbox({
    self: fill(2),
    reading: { deleted: { covers: () => false, release: () => {} } },
    boxes: new Boxes(undefined, self),
  });

test("a channel's pending names are dropped and stored, and no write follows when it has none", () => {
  const outbox = empty();
  const name = (n: number, of?: Bytes) => ({
    row: "channel-name" as const,
    channel: of,
    name: fill(n, 16),
    content: "{}",
    setup: false,
  });
  outbox.setNames([name(1, channel), name(2, fill(8)), name(3)]);
  outbox.write(() => false);
  outbox.written(true);
  outbox.dropNames(fill(7));
  assert.deepEqual(
    outbox.write(() => false),
    [],
    "nothing changed",
  );
  outbox.dropNames(channel);
  assert.deepEqual(outbox.boxes.names, [name(2, fill(8)), name(3)]);
  assert.equal(outbox.write(() => false)[0]?.do, "write");
});
