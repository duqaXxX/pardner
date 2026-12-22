/**
 * A thread's field messages (thread fields design, sections 4 and 6): the name of each slot, the header that marks a field message, the
 * contents of the slots and the draft both writers build. The vectors of `field.json` are written apart from the package by a
 * generator of their own; the contents of `thread-field-content.json` are the shared file the bot's and the app's tests read too.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { bytesEqual } from "../../src/protocol/bytes.ts";
import {
  FIELD_SLOTS,
  type FieldSlot,
  type FieldValue,
  fieldDraft,
  fieldName,
  fieldSlot,
  readField,
} from "../../src/protocol/fields.ts";
import {
  decodeMessage,
  fits,
  type MessageHeader,
  sealMessage,
} from "../../src/protocol/messages.ts";
import { queue } from "../../src/protocol/outbox.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { runVectors } from "../../src/protocol/vectors.ts";

const platform = createNodePlatform();
const fill = (n: number, length = 32): Bytes => new Uint8Array(length).fill(n);
const bot = fill(3);
const root = { device: fill(4), name: fill(9, 16) };
const elsewhere = { device: fill(4), name: fill(10, 16) };

test("every case of field.json passes on the sources", () => {
  const file = JSON.parse(readFileSync(join(import.meta.dirname, "vectors", "field.json"), "utf8"));
  assert.ok(file.cases.length > 0);
  assert.deepEqual(runVectors(platform, file), []);
});

test("a changed expectation of field.json is named", () => {
  const file = JSON.parse(readFileSync(join(import.meta.dirname, "vectors", "field.json"), "utf8"));
  file.cases[0].output = "00".repeat(16);
  assert.deepEqual(runVectors(platform, file), [file.cases[0].name]);
});

test("the five slots have five names, each its root's and its slot's alone", () => {
  const names = FIELD_SLOTS.map((s) => fieldName(platform, root, s));
  assert.equal(new Set(names.map((n) => Buffer.from(n).toString("hex"))).size, 5);
  for (const n of names) assert.equal(n.length, 16);
  assert.ok(!bytesEqual(fieldName(platform, elsewhere, "title"), names[0] as Bytes));
  assert.throws(() => fieldName(platform, root, "summary" as FieldSlot));
});

/** The header of a message of `bot` in `root`'s thread, with `over` applied. */
const header = (
  over: Partial<MessageHeader>,
): Pick<MessageHeader, "kind" | "sender" | "re" | "thread"> => ({
  kind: 11,
  sender: bot,
  thread: root,
  ...over,
});

test("a field message is a kind 11 whose `re` names its own sender and the field name of its `thread`, opened or not", () => {
  for (const slot of FIELD_SLOTS)
    assert.equal(
      fieldSlot(platform, header({ re: { device: bot, name: fieldName(platform, root, slot) } })),
      slot,
    );
  const named = { device: bot, name: fieldName(platform, root, "title") };
  assert.equal(
    fieldSlot(platform, header({ kind: 1, re: named })),
    undefined,
    "a text that names it",
  );
  assert.equal(
    fieldSlot(platform, header({ re: named, thread: undefined })),
    undefined,
    "no thread",
  );
  assert.equal(
    fieldSlot(platform, header({ re: named, thread: elsewhere })),
    undefined,
    "a field name of another root",
  );
  assert.equal(
    fieldSlot(platform, header({ re: { device: fill(5), name: named.name } })),
    undefined,
    "a `re` of another device",
  );
  assert.equal(
    fieldSlot(platform, header({ re: { device: bot, name: fill(8, 16) } })),
    undefined,
    "an ordinary edit: the bot's request it closes",
  );
  assert.equal(fieldSlot(platform, header({})), undefined, "no `re`");
});

interface ContentCase {
  name: string;
  slot: FieldSlot;
  content?: unknown;
  raw?: string;
  read: Record<string, unknown> | null;
}
const contents = JSON.parse(
  readFileSync(join(import.meta.dirname, "content-vectors", "thread-field-content.json"), "utf8"),
) as { cases: ContentCase[] };

/** A value without its slot: what the content holds. */
const held = (v: FieldValue) => {
  const { slot: _slot, ...rest } = v;
  return rest;
};

test("each content of thread-field-content.json reads as its case says, and a value read is written back to the same content", () => {
  assert.ok(contents.cases.length > 0);
  for (const slot of FIELD_SLOTS)
    assert.ok(
      contents.cases.some((c) => c.slot === slot && c.read !== null),
      `a readable case of ${slot}`,
    );
  for (const c of contents.cases) {
    const read = readField(c.slot, c.raw ?? JSON.stringify(c.content));
    if (c.read === null) {
      assert.equal(read.ok, false, c.name);
      continue;
    }
    assert.ok(read.ok, c.name);
    assert.equal(read.value.slot, c.slot, c.name);
    assert.deepEqual(held(read.value), c.read, c.name);
    const draft = fieldDraft(platform, bot, root, read.value);
    assert.ok(draft.ok, c.name);
    assert.deepEqual(JSON.parse(draft.value.content), c.read, `${c.name}: written back`);
  }
});

test("a content read under another slot does not read", () => {
  assert.equal(readField("note", JSON.stringify({ title: "Fix the login" })).ok, false);
  assert.equal(readField("title", JSON.stringify({ note: "why" })).ok, false);
  assert.equal(readField("summary" as FieldSlot, JSON.stringify({ title: "x" })).ok, false);
});

test("a field draft is a kind 11 in the root's thread whose `re` is its sender and the slot's name, which the outbox takes", () => {
  const draft = fieldDraft(platform, bot, root, { slot: "title", title: "Fix the login" });
  assert.ok(draft.ok);
  const { kind, thread, re, content, to } = draft.value;
  assert.equal(kind, 11);
  assert.equal(to, undefined);
  assert.deepEqual(thread, root);
  assert.deepEqual(re, { device: bot, name: fieldName(platform, root, "title") });
  assert.deepEqual(JSON.parse(content), { title: "Fix the login" });
  assert.ok(fits(draft.value));
  assert.equal(fieldSlot(platform, { kind, sender: bot, re, thread }), "title");
  const queued = queue(platform, [], draft.value);
  assert.ok(queued.ok, "the outbox takes it, with a name of its own");
  assert.equal(queued.value[0]?.name.length, 16);
});

test("a field draft whose content would not read is refused: a note over 500 characters, a negative cost", () => {
  assert.deepEqual(fieldDraft(platform, bot, root, { slot: "note", note: "a".repeat(501) }), {
    ok: false,
    error: "bad-input",
  });
  assert.equal(
    fieldDraft(platform, bot, root, { slot: "work", usage: { at: 1, cost: -1 } }).ok,
    false,
  );
  assert.ok(
    fieldDraft(platform, bot, root, { slot: "note", note: "" }).ok,
    "an empty note removes it",
  );
});

test("the four states are written with spaces to 32 bytes and seal to one length, so the relay reads no state from a size", () => {
  const sealed = (["active", "verify", "publish", "done"] as const).map((state) => {
    const draft = fieldDraft(platform, bot, root, { slot: "state", state });
    assert.ok(draft.ok, state);
    const { content, re, thread } = draft.value;
    assert.equal(Buffer.byteLength(content), 32, state);
    assert.deepEqual(readField("state", content), { ok: true, value: { slot: "state", state } });
    const bytes = sealMessage(
      platform,
      fill(7),
      {
        channel: fill(1),
        counter: 1,
        epoch: fill(2),
        sender: bot,
        run: fill(3, 16),
        incarnation: fill(5, 16),
        time: 1,
        kind: 11,
        name: fill(6, 16),
        re,
        thread,
      },
      { files: [], content },
    );
    const message = decodeMessage(bytes);
    assert.ok(message.ok, state);
    return message.value.ciphertext.length;
  });
  assert.deepEqual(sealed, [56, 56, 56, 56]);
});

test("a state a reader does not know is no state, and none is written", () => {
  assert.equal(readField("state", JSON.stringify({ state: "blocked" })).ok, false);
  const made = fieldDraft(platform, bot, root, { slot: "state", state: "blocked" as "done" });
  assert.deepEqual(made, { ok: false, error: "bad-input" });
});
