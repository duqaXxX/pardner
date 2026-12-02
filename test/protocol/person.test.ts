/**
 * The person profile (kind 15, person profile design 2.2 to 2.4): the vectors of person.json,
 * written apart from the package by a generator of their own, on Node, and the checks only Node
 * can make. The joined script and JavaScriptCore run the same file (joined.test.ts, jsc.test.ts).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import {
  encodeName,
  encodePersonProfile,
  Names,
  readName,
  readPersonProfile,
} from "../../src/protocol/profile.ts";
import { runVectors } from "../../src/protocol/vectors.ts";

const file = JSON.parse(readFileSync(join(import.meta.dirname, "vectors", "person.json"), "utf8"));
const first = `{"base":null,"name":"Ada","icon":null}`;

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

test("the largest content within the limits is 95,979 bytes, under the cap of 98,304", () => {
  const largest = file.cases.find((c: { name: string }) =>
    c.name.startsWith("the largest content within the limits:"),
  );
  assert.equal(Buffer.byteLength(largest.text), 95_979);
  assert.ok(readPersonProfile(largest.text).ok);
});

test("an unknown field named __proto__ is an own field of a prototype-less rest", () => {
  const content = `{"base":null,"name":"Ada","icon":null,"__proto__":{"x":1}}`;
  const r = readPersonProfile(content);
  assert.ok(r.ok);
  assert.equal(Object.getPrototypeOf(r.value.rest), null);
  assert.deepEqual(Object.keys(r.value.rest), ["__proto__"]);
  assert.equal(encodePersonProfile(r.value), content);
});

test("a read that reaches a limit of the engine is a refusal, never a throw", () => {
  for (const depth of [33, 49_000]) {
    const r = readPersonProfile(
      `{"base":null,"name":"Ada","icon":null,"d":${"[".repeat(depth)}${"]".repeat(depth)}}`,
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

test("the base is rebuilt as sender and name: a field of a later version inside it is dropped", () => {
  const sender = "a".repeat(64);
  const name = "b".repeat(32);
  const r = readPersonProfile(
    `{"base":{"sender":"${sender}","name":"${name}","x":1},"name":"Ada","icon":null}`,
  );
  assert.ok(r.ok);
  assert.deepEqual(r.value.base, { sender, name });
  assert.deepEqual(Object.keys(r.value.base as object), ["sender", "name"]);
});

const SPACE = new Uint8Array(32).fill(0x21);
const ADA = new Uint8Array(32).fill(0xa1);
const msg = (n: number, over: Partial<{ channel: Uint8Array; sender: Uint8Array }> = {}) => ({
  kind: 15,
  channel: SPACE,
  sender: ADA,
  name: new Uint8Array(16).fill(n),
  blobs: [] as Uint8Array[],
  ...over,
});
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const profile = (name: string, base: { sender: Uint8Array; name: Uint8Array } | null = null) =>
  `{"base":${base ? `{"sender":"${hex(base.sender)}","name":"${hex(base.name)}"}` : "null"},"name":"${name}","icon":null}`;

test("Names: kind 15 stands by the walk, from the first copy's body alone, and a body that failed under a held key takes no part", () => {
  const names = new Names();
  names.take(1, msg(1), undefined); // opened under a key the device holds and failed
  names.take(2, msg(2), profile("Second"));
  names.take(5, msg(1), profile("Late")); // a later copy of the failed message: it does not stand in
  const w = names.profile(SPACE);
  assert.deepEqual(
    w.steps.map((s) => s.status),
    ["none", "stands"],
    "the failed body is none, not passed: it holds nothing",
  );
  assert.equal(names.person(SPACE)?.name, "Second");
});

test("Names: a profile built over the standing one stands, over anything else takes no part; a name-only content and a body with files take no part", () => {
  const names = new Names();
  names.take(1, msg(1), profile("First"));
  names.take(2, msg(2), profile("Over", { sender: ADA, name: new Uint8Array(16).fill(1) }));
  names.take(3, msg(3), profile("Stale", { sender: ADA, name: new Uint8Array(16).fill(1) }));
  names.take(4, msg(4), `{"name":"Old"}`);
  names.take(5, { ...msg(5), blobs: [new Uint8Array(32)] }, profile("Files"));
  assert.deepEqual(
    names.profile(SPACE).steps.map((s) => s.status),
    ["stands", "stands", "none", "none", "none"],
  );
  assert.equal(names.person(SPACE)?.name, "Over");
});

test("Names: a kind 15 in another channel is not walked, and does not hold the gate", () => {
  const names = new Names();
  names.see(1, msg(1, { channel: new Uint8Array(32).fill(0x22) })); // a spare whose key never comes
  names.take(2, msg(2), profile("Space"));
  assert.deepEqual(
    names.profile(SPACE).steps.map((s) => s.status),
    ["stands"],
  );
});

test("readName and encodeName take kinds 14 and 16 only: kind 15 carries a profile", () => {
  assert.ok(!readName(15, `{"name":"Ada"}`).ok);
  assert.ok(readName(16, `{"name":"Mac"}`).ok);
  assert.throws(() => encodeName(15, "Ada"), RangeError);
  assert.equal(encodeName(16, "Mac"), `{"name":"Mac"}`);
});
