/**
 * The person profile (`person`, person profile design 2.2 to 2.4): the vectors of person.json,
 * written apart from the package by a generator of their own, on Node, and the checks only Node
 * can make. The joined script runs the same file (joined.test.ts).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { head } from "../../src/protocol/items.ts";
import {
  encodeName,
  encodePersonProfile,
  Names,
  readName,
  readPersonProfile,
} from "../../src/protocol/profile.ts";
import { runVectors } from "../../src/protocol/vectors.ts";

const file = JSON.parse(readFileSync(join(import.meta.dirname, "vectors", "person.json"), "utf8"));
const first = `{"name":"Ada","icon":null}`;

test("the vectors of person.json pass, and a changed expectation is named", () => {
  const platform = createNodePlatform();
  assert.deepEqual(runVectors(platform, file), []);
  for (const op of ["person-read", "person-encode", "person-shown"])
    assert.ok(
      file.cases.some((c: { op: string }) => c.op === op),
      `a case of ${op}`,
    );
  const changed = structuredClone(file);
  const encode = changed.cases.findIndex((c: { op: string }) => c.op === "person-encode");
  changed.cases[0].output = "{}";
  changed.cases[encode].output = "other";
  assert.deepEqual(runVectors(platform, changed), [
    changed.cases[0].name,
    changed.cases[encode].name,
  ]);
});

test("the largest content within the limits is 95,852 bytes, under the cap of 98,304", () => {
  const largest = file.cases.find((c: { name: string }) =>
    c.name.startsWith("the largest content within the limits:"),
  );
  assert.equal(Buffer.byteLength(largest.text), 95_852);
  assert.ok(readPersonProfile(largest.text).ok);
});

test("an unknown field named __proto__ is an own field, and is written back", () => {
  const content = `{"name":"Ada","icon":null,"__proto__":{"x":1}}`;
  const r = readPersonProfile(content);
  assert.ok(r.ok);
  assert.deepEqual(Object.keys(r.value), ["name", "icon", "__proto__"]);
  assert.equal(encodePersonProfile(r.value), content);
});

test("a read that reaches a limit of the engine is a refusal, never a throw", () => {
  for (const depth of [33, 49_000]) {
    const r = readPersonProfile(
      `{"name":"Ada","icon":null,"d":${"[".repeat(depth)}${"]".repeat(depth)}}`,
    );
    assert.deepEqual(r, { ok: false, error: "bad-input" }, `${depth} levels`);
  }
  assert.deepEqual(readPersonProfile(undefined as unknown as string), {
    ok: false,
    error: "bad-input",
  });
});

test("encodePersonProfile gives the bytes readPersonProfile reads back", () => {
  const r = readPersonProfile(first);
  assert.ok(r.ok);
  assert.deepEqual(r.value.icon, null);
  assert.equal(encodePersonProfile(r.value), first);
});

const SPACE = new Uint8Array(32).fill(0x21);
const ADA = new Uint8Array(32).fill(0xa1);
const msg = (n: number, over: Partial<{ channel: Uint8Array; sender: Uint8Array }> = {}) => ({
  ...head("person"),
  channel: SPACE,
  sender: ADA,
  name: new Uint8Array(16).fill(n),
  blobs: [] as Uint8Array[],
  ...over,
});
const profile = (name: string) => `{"name":"${name}","icon":null}`;

test("Names: `person` is the last that reads, by the first copy's body alone, and a body that failed under a held key takes no part", () => {
  const names = new Names();
  names.take(1, msg(1), undefined); // opened under a key the device holds and failed
  names.take(2, msg(2), profile("Second"));
  names.take(5, msg(1), profile("Late")); // a later copy of the failed message: it does not stand in
  assert.equal(names.profile(SPACE).waiting, false, "the failed body is not waited for");
  assert.equal(names.person(SPACE)?.name, "Second");
});

test("Names: of two profiles the one placed last stands, whoever made it; a name-only content and a body with files take no part", () => {
  const names = new Names();
  names.take(2, msg(2), profile("Over"));
  names.take(1, msg(1), profile("First"));
  names.take(3, msg(3, { sender: new Uint8Array(32).fill(0xb1) }), profile("Last"));
  names.take(4, msg(4), `{"name":"Old"}`);
  names.take(5, { ...msg(5), blobs: [new Uint8Array(32)] }, profile("Files"));
  assert.equal(names.person(SPACE)?.name, "Last");
});

test("Names: a `person` item in another channel is not counted, and does not hold the gate", () => {
  const names = new Names();
  names.see(1, msg(1, { channel: new Uint8Array(32).fill(0x22) })); // a spare whose key never comes
  names.take(2, msg(2), profile("Space"));
  assert.equal(names.profile(SPACE).waiting, false);
  assert.equal(names.person(SPACE)?.name, "Space");
});

test("readName and encodeName take `channel-name` and `device` only: `person` carries a profile", () => {
  assert.ok(!readName("person", `{"name":"Ada"}`).ok);
  assert.ok(readName("device", `{"name":"Mac"}`).ok);
  assert.throws(() => encodeName("person", "Ada"), RangeError);
  assert.equal(encodeName("device", "Mac"), `{"name":"Mac"}`);
});
