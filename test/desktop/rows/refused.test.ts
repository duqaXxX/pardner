/** What a screen says of an item the relay refused for good (messages design 10). Synthetic content. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { OutboxItem } from "../../../app/host-interface.ts";
import { notDeleted, refusedItems } from "../../../app/pages/shared/refused.ts";
import { head } from "../../../src/protocol/items.ts";
import type { RowName } from "../../../src/protocol/table.ts";

const CHANNEL = "11".repeat(32);
const OTHER = "22".repeat(32);
const DEVICE = "02".repeat(32);
const ref = (n: number) => ({ device: DEVICE, name: n.toString(16).padStart(2, "0").repeat(16) });

const refused = (name: string, row: RowName, code?: number): OutboxItem => ({
  name,
  ...head(row),
  content: "",
  state: "refused",
  files: [],
  ...(code !== undefined && { code }),
});

/** A deletion the relay refused: of `targets`, or of the whole channel with none. */
const deletion = (name: string, targets: OutboxItem["targets"], code?: number): OutboxItem => ({
  name,
  type: 0,
  topic: 0,
  closes: false,
  content: "",
  state: "refused",
  files: [],
  targets,
  ...(code !== undefined && { code }),
});

test("a refused name or setting of the screen's rows is said as not saved, with the reason, under its channel", () => {
  const undelivered = {
    [CHANNEL]: [refused("a", "channel-name", 1), refused("b", "text", 1)],
    [OTHER]: [refused("c", "sidebar", 8), refused("d", "person"), refused("e", "device", 5)],
  };
  assert.deepEqual(refusedItems(undelivered, ["channel-name", "sidebar"]), [
    { channel: CHANNEL, name: "a", sentence: "Not saved. The relay refused it." },
    { channel: OTHER, name: "c", sentence: "Not saved. It is too large." },
  ]);
  assert.deepEqual(refusedItems(undelivered, ["person", "device"]), [
    { channel: OTHER, name: "d", sentence: "Not saved." },
    { channel: OTHER, name: "e", sentence: "Not saved. This Mac is no longer in the channel." },
  ]);
  assert.deepEqual(refusedItems(undefined, ["person"]), []);
});

test("a channel's refused deletion is said as not deleted, where it is asked for, and a message's is not", () => {
  const undelivered = { [CHANNEL]: [deletion("a", [], 1), deletion("b", [ref(1)], 1)] };
  assert.deepEqual(refusedItems(undelivered, ["channel-name", "channel-deletion"]), [
    { channel: CHANNEL, name: "a", sentence: "Not deleted. The relay refused it." },
  ]);
  assert.deepEqual(refusedItems(undelivered, ["channel-name"]), []);
});

test("each message a refused deletion named is said as not deleted, with the reason", () => {
  const undelivered = {
    [CHANNEL]: [deletion("a", [ref(1), ref(2)], 1), deletion("b", [], 1), refused("c", "text", 1)],
    [OTHER]: [deletion("d", [ref(3)])],
  };
  assert.deepEqual(
    [...notDeleted(undelivered)],
    [
      [DEVICE + ref(1).name, "Not deleted. The relay refused it."],
      [DEVICE + ref(2).name, "Not deleted. The relay refused it."],
      [DEVICE + ref(3).name, "Not deleted."],
    ],
  );
  assert.equal(notDeleted(undefined).size, 0);
});

test("the map of what was not deleted is the same one until what it says differs", () => {
  const undelivered = { [CHANNEL]: [deletion("a", [ref(1)], 1)] };
  const first = notDeleted(undelivered);
  assert.equal(notDeleted(structuredClone(undelivered), undefined, first), first);
  const more = { [CHANNEL]: [deletion("a", [ref(1), ref(2)], 1)] };
  assert.equal(notDeleted(more, undefined, first).size, 2);
  assert.notEqual(notDeleted({ [CHANNEL]: [deletion("a", [ref(1)], 8)] }, undefined, first), first);
  assert.equal(notDeleted({}, undefined, first).size, 0);
});
