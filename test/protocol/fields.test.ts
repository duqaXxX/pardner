/**
 * A thread's field messages (thread fields design, sections 4 and 6; messages design 14): the header that marks a field message,
 * the contents of the slots and the draft both writers build. The contents of `thread-field-content.json` are the shared file
 * the bot's and the app's tests read too.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import {
  type FieldSlot,
  type FieldValue,
  fieldDraft,
  fieldSlot,
  isFieldSlot,
} from "../../src/protocol/fields.ts";
import { head, readItem } from "../../src/protocol/items.ts";
import { decodeMessage, sealMessage } from "../../src/protocol/messages.ts";
import { queue } from "../../src/protocol/outbox.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { type RowName, TABLE } from "../../src/protocol/table.ts";

const platform = createNodePlatform();
const fill = (n: number, length = 32): Bytes => new Uint8Array(length).fill(n);
const app = fill(3);
const root = { device: fill(4), name: fill(9, 16) };
const slots = (Object.keys(TABLE) as RowName[]).filter(isFieldSlot);

test("a field message is an item of a slot's row with a `thread`, told from its header alone", () => {
  assert.deepEqual(slots, ["title", "settings", "work", "next", "note", "state"]);
  for (const slot of slots) assert.equal(fieldSlot({ ...head(slot), thread: root }), slot);
  assert.equal(fieldSlot(head("title")), undefined, "no thread");
  assert.equal(fieldSlot({ ...head("text"), thread: root }), undefined, "a text of the thread");
  assert.equal(fieldSlot({ ...head("change"), thread: root }), undefined, "an edit of the thread");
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

/** A slot's content as an app reads it: the value of the field table's row (`table.ts`) beside its slot, or not. */
const readField = (slot: FieldSlot, content: string) => {
  const read = readItem(slot, content, "app");
  return read.is === "read"
    ? ({ ok: true, value: { slot, ...read.value } as FieldValue } as const)
    : ({ ok: false } as const);
};

/** A value without its slot: what the content holds. */
const held = (v: FieldValue) => {
  const { slot: _slot, ...rest } = v;
  return rest;
};

test("each content of thread-field-content.json reads as its case says, and a value read is written back to the same content", () => {
  assert.ok(contents.cases.length > 0);
  for (const slot of slots)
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
    if (c.slot === "state" && !("state" in c.read)) continue; // nothing to write back
    const draft = fieldDraft(root, read.value);
    assert.ok(draft.ok, c.name);
    assert.deepEqual(JSON.parse(draft.value.content), c.read, `${c.name}: written back`);
  }
});

test("a content read under another slot does not read", () => {
  assert.equal(readField("note", JSON.stringify({ title: "Fix the login" })).ok, false);
  assert.equal(readField("title", JSON.stringify({ note: "why" })).ok, false);
});

test("a field draft is an item of its slot's row in the root's thread, which the outbox takes", () => {
  const draft = fieldDraft(root, { slot: "title", title: "Fix the login" });
  assert.ok(draft.ok);
  const { content, ...header } = draft.value;
  assert.deepEqual(header, { ...head("title"), thread: root }, "no `to` and no `re`");
  assert.deepEqual(JSON.parse(content), { title: "Fix the login" });
  assert.equal(fieldSlot(draft.value), "title");
  const queued = queue(platform, [], draft.value, {
    sender: root.device,
    by: "bot",
    space: false,
  });
  assert.ok(queued.ok, "the outbox takes it, with a name of its own");
  assert.equal(queued.value[0]?.name.length, 16);
});

test("a field draft whose content would not read is refused: a note over 500 characters, a negative cost, and a slot there is not", () => {
  assert.deepEqual(fieldDraft(root, { slot: "note", note: "a".repeat(501) }), {
    ok: false,
    error: "bad-input",
  });
  assert.equal(fieldDraft(root, { slot: "work", usage: { at: 1, cost: -1 } }).ok, false);
  assert.equal(fieldDraft(root, { slot: "summary" as FieldSlot } as FieldValue).ok, false);
  assert.ok(fieldDraft(root, { slot: "note", note: "" }).ok, "an empty note removes it");
});

test("the four states are written with spaces to 32 bytes and seal to one length, so the relay reads no state from a size", () => {
  const sealed = (["active", "verify", "publish", "done"] as const).map((state) => {
    const draft = fieldDraft(root, { slot: "state", state });
    assert.ok(draft.ok, state);
    const { content, thread } = draft.value;
    assert.equal(Buffer.byteLength(content), 32, state);
    assert.deepEqual(readField("state", content), { ok: true, value: { slot: "state", state } });
    const bytes = sealMessage(
      platform,
      fill(7),
      {
        channel: fill(1),
        counter: 1,
        epoch: fill(2),
        sender: app,
        run: fill(3, 16),
        incarnation: fill(5, 16),
        time: 1,
        ...head("state"),
        name: fill(6, 16),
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

test("a state a reader does not know is skipped, and none is written (design 7)", () => {
  const content = JSON.stringify({ state: "blocked" });
  assert.deepEqual(readItem("state", content, "app"), { is: "read", value: {} });
  const made = fieldDraft(root, { slot: "state", state: "blocked" as "done" });
  assert.deepEqual(made, { ok: false, error: "bad-input" });
});
