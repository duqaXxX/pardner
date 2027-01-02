/** The record check of case (e) on synthetic records (crash images design 4.1): the sync of another blob's data must be in progress at the rename, in the round of the journal sync. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CASES } from "./cases.ts";
import type { Image } from "./images.ts";
import type { Recording } from "./segments.ts";

const e = CASES.find((c) => c.name.startsWith("(e)"));
const sync = (phase: string, id: number, path: string) => ({ op: "sync", phase, id, path });
const rename = { op: "rename", from: "relay/blobs/tmp-1", to: "relay/blobs/ab" };
const write = { op: "write", path: "relay/journal" };
const create = { op: "create", path: "relay/blobs/tmp-1" };
const other = "relay/blobs/tmp-2";
// Everything else the check asks for, so that each record below differs from a met one by that sync alone.
const names = [sync("start", 9, "relay/blobs"), sync("done", 9, "relay/blobs")];
const check = (records: object[]) =>
  e?.check({ records: () => records, answers: [] } as unknown as Recording);

test("(e) is not met when no sync of another blob's data is in progress at the rename", () => {
  const data = (id: number) => [sync("start", id, other), sync("done", id, other)];
  // One such sync is over before the rename, and the next starts after it.
  const result = check([
    create,
    ...data(1),
    rename,
    write,
    ...data(3),
    sync("start", 4, "relay/journal"),
    sync("done", 4, "relay/journal"),
    ...names,
  ]);
  assert.equal(typeof result, "string");
});

test("(e) is not met when the journal sync is of an earlier round than that sync", () => {
  const result = check([
    create,
    write,
    sync("start", 1, "relay/journal"),
    sync("start", 2, other),
    rename,
    sync("done", 1, "relay/journal"),
    sync("done", 2, other),
    write,
    ...names,
  ]);
  assert.equal(typeof result, "string");
});

test("(e) is met by a sync of another blob's data in progress at the rename and the journal sync after it", () => {
  const result = check([
    create,
    sync("start", 1, other),
    rename,
    write,
    sync("done", 1, other),
    sync("start", 2, "relay/journal"),
    sync("done", 2, "relay/journal"),
    ...names,
  ]);
  assert.equal(typeof result, "object");
});

test("(e) takes the renamed blob's own temporary file, not that of a second put made before the rename", () => {
  const result = check([
    create,
    { op: "create", path: other },
    sync("start", 1, other),
    rename,
    write,
    sync("done", 1, other),
    sync("start", 2, "relay/journal"),
    sync("done", 2, "relay/journal"),
    ...names,
  ]);
  assert.ok(typeof result === "object");
  // Records 0 and 1 made the two temporary files, 3 renamed the first, 4 wrote the message.
  const dropped = (link: number) =>
    result.state({ applied: ["write@4"], dropped: ["mv@3", `link@${link}`] } as unknown as Image);
  assert.deepEqual([dropped(0), dropped(1)], [true, false]);
});
