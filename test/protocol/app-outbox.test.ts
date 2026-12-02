/**
 * The app outbox as the store hands it back (new channel design 4): whatever the file holds, it loads without
 * a throw, a wrong item, entry or channel is dropped, and a null optional field is an absent one.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type AppOutbox, Boxes } from "../../src/protocol/app-outbox.ts";
import { encodeDeletion } from "../../src/protocol/deletion.ts";
import { KIND_DELETION } from "../../src/protocol/outbox.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { fill, keyed, message, signedBy } from "../relay/world.ts";

const channel = fill(9);
const item = { name: fill(1, 16), kind: 2, to: fill(2), content: "{}", files: [] };
const load = (stored: unknown, c: Bytes = channel) => new Boxes(stored as AppOutbox).items(c);
const holding = (items: unknown[]) => ({
  pending: null,
  channels: [{ channel, items }],
  faults: [],
});

test("a stored outbox of any shape loads without a throw, and keeps only what is sound", () => {
  const shapes: [string, unknown, number][] = [
    ["null item", holding([null, item]), 1],
    ["re null", holding([{ ...item, re: null }]), 1],
    ["built null", holding([{ ...item, built: null }]), 1],
    ["to null", holding([{ ...item, kind: 3, to: null }]), 0],
    [
      "a null channel entry",
      { pending: null, channels: [null, { channel, items: [item] }], faults: [] },
      1,
    ],
    ["channels not an array", { pending: null, channels: { channel }, faults: [] }, 0],
    ["items not an array", { pending: null, channels: [{ channel, items: 5 }], faults: [] }, 0],
    ["faults not an array", { pending: null, channels: [], faults: 5 }, 0],
    ["pending a string", { pending: "x", channels: [], faults: [] }, 0],
    ["re a number", holding([{ ...item, re: 5 }]), 0],
    ["built a number", holding([{ ...item, built: 5 }]), 1],
    ["no stored value", undefined, 0],
  ];
  for (const [label, stored, kept] of shapes) assert.equal(load(stored).length, kept, label);
});

test("a null optional field is an absent one: the item is kept, without it", () => {
  const [kept] = load(
    holding([{ ...item, to: null, kind: 1, incarnation: null, re: null, built: null }]),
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
  const mine = { name: fill(1, 16), kind: 1, content: "{}", files: [] };
  const made = (name: Bytes) =>
    message(sender, channel, { id: fill(3), key: fill(4) }, { name, kind: 1 });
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

test("sections 3: a kind 17 entry is kept when its content reads and it has no channel and is no setup name, and dropped otherwise", () => {
  const section = { id: "a1".repeat(16), name: "Work", channels: [] };
  const entry = (content: string, over = {}) => ({
    kind: 17,
    name: fill(5, 16),
    content,
    setup: false,
    ...over,
  });
  const reads = JSON.stringify({ base: null, sections: [section] });
  const kept = (e: unknown) =>
    new Boxes({ pending: null, channels: [], faults: [], names: [e] } as AppOutbox).names;
  assert.deepEqual(
    kept(entry(reads)).map((n) => n.kind),
    [17],
  );
  assert.deepEqual(
    kept(entry(reads, { channel: null })).map((n) => n.kind),
    [17],
  );
  assert.deepEqual(kept(entry(reads, { channel: fill(9) })), [], "a kind 17 has no channel field");
  assert.deepEqual(kept(entry(JSON.stringify({ base: null }))), [], "a content that does not read");
  assert.deepEqual(kept(entry(reads, { setup: undefined })), [], "no setup flag");
  assert.deepEqual(kept(entry(reads, { setup: true })), [], "never a setup name");
});

test("person profile 2.3: a kind 15 entry is kept when its content is a profile, setup name or not, and the old name-only content is dropped", () => {
  const entry = (content: string, over = {}) => ({
    kind: 15,
    name: fill(5, 16),
    content,
    setup: false,
    ...over,
  });
  const kept = (e: unknown) =>
    new Boxes({ pending: null, channels: [], faults: [], names: [e] } as AppOutbox).names;
  const profile = JSON.stringify({ base: null, name: "Ada", icon: null });
  assert.deepEqual(
    kept(entry(profile)).map((n) => [n.kind, n.setup]),
    [[15, false]],
  );
  assert.deepEqual(
    kept(entry(profile, { setup: true })).map((n) => [n.kind, n.setup]),
    [[15, true]],
    "a setup name is a profile over no base",
  );
  assert.deepEqual(kept(entry(JSON.stringify({ name: "Ada" }))), [], "a name-only content");
  assert.deepEqual(kept(entry(JSON.stringify({ base: null, name: "Ada" }))), [], "no icon");
  assert.deepEqual(
    kept(entry(profile, { channel: fill(9) })),
    [],
    "a kind 15 has no channel field",
  );
});

test("deletion 3.1: an item of a deletion is kept with its built bytes, which decode as a deletion of its name, and dropped otherwise", () => {
  const sender = keyed();
  const name = fill(1, 16);
  const made = (n: Bytes, of: Bytes = channel) =>
    signedBy(
      sender,
      encodeDeletion({
        channel: of,
        signerPerson: fill(2),
        signer: sender.id,
        name: n,
        scope: "messages",
        targets: [{ device: sender.id, name: fill(3, 16) }],
      }),
    );
  const ok = made(name);
  const item = { name, kind: KIND_DELETION, content: "", files: [] };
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
      assert.equal(loaded.kind, KIND_DELETION, label);
      assert.equal(loaded.content, "", label);
      assert.equal(loaded.to, undefined, label);
      assert.equal(loaded.re, undefined, label);
    }
  }
});
