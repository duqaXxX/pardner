/**
 * The fuse flips (`desktop/build/fuses.ts`), on a file of the test's own that holds a fuse wire as
 * Electron's page "Electron Fuses" ("The hard way") describes it. The packed app's wire is read in
 * `window/pack.window.ts`.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { RELEASE_FUSES, readFuses, setFuses } from "../../desktop/build/fuses.ts";
import { tempDirSync } from "../support/temp.ts";

const SENTINEL = "dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX";
/** Electron 45's wire as it ships: runAsNode on, cookieEncryption off, ... */
const SHIPPED = "101100011";

function binary(wire: string, version = 1, length = wire.length): string {
  const file = join(tempDirSync("pardner-test-fuses-"), "framework");
  writeFileSync(
    file,
    Buffer.concat([
      Buffer.from("junk"),
      Buffer.from(SENTINEL),
      Buffer.from([version, length]),
      Buffer.from(wire, "latin1"),
      Buffer.from("tail"),
    ]),
  );
  return file;
}

test("the shipped wire reads as the documented defaults", () => {
  assert.deepEqual(readFuses(binary(SHIPPED)), {
    runAsNode: "on",
    cookieEncryption: "off",
    nodeOptions: "on",
    nodeCliInspect: "on",
    embeddedAsarIntegrityValidation: "off",
    onlyLoadAppFromAsar: "off",
    loadBrowserProcessSpecificV8Snapshot: "off",
    grantFileProtocolExtraPrivileges: "on",
    wasmTrapHandlers: "on",
  });
});

test("the release flips turn four fuses off and leave the other five as they were", () => {
  const file = binary(SHIPPED);
  setFuses(file, RELEASE_FUSES);
  const state = readFuses(file);
  assert.equal(state.runAsNode, "off");
  assert.equal(state.nodeOptions, "off");
  assert.equal(state.nodeCliInspect, "off");
  assert.equal(state.grantFileProtocolExtraPrivileges, "off");
  assert.equal(state.wasmTrapHandlers, "on");
  assert.equal(state.cookieEncryption, "off");
  const bytes = readFileSync(file);
  assert.ok(
    bytes.includes(Buffer.from("junk")) && bytes.includes(Buffer.from("tail")),
    "the rest is intact",
  );
  // The wire on disk, not the function's own answer: '0' for off, '1' for on.
  assert.ok(bytes.includes(Buffer.from([1, 9, ...Buffer.from("000000001", "latin1")])));
});

test("a second flip changes nothing, and a fuse can be turned back on", () => {
  const file = binary(SHIPPED);
  setFuses(file, RELEASE_FUSES);
  const once = readFileSync(file);
  setFuses(file, RELEASE_FUSES);
  assert.deepEqual(readFileSync(file), once);
  setFuses(file, { runAsNode: true });
  assert.equal(readFuses(file).runAsNode, "on");
});

test("a binary with no sentinel, an unknown schema or a short wire is refused untouched", () => {
  const none = join(tempDirSync("pardner-test-fuses-"), "framework");
  writeFileSync(none, "no wire here");
  assert.throws(() => setFuses(none, RELEASE_FUSES), /no fuse sentinel/);
  assert.equal(readFileSync(none, "utf8"), "no wire here");
  const version2 = binary(SHIPPED, 2);
  const before = readFileSync(version2);
  assert.throws(() => setFuses(version2, RELEASE_FUSES), /schema version 2/);
  assert.deepEqual(readFileSync(version2), before);
  assert.throws(() => setFuses(binary("1011"), RELEASE_FUSES), /shorter than the schema/);
});

test("a fuse removed from the build cannot be flipped, and an unknown name is refused", () => {
  const removed = binary("r01100011");
  assert.throws(() => setFuses(removed, { runAsNode: false }), /runAsNode was removed/);
  assert.throws(() => setFuses(binary(SHIPPED), { nope: true } as never), /no fuse is named nope/);
});

test("a byte that is no state is an error when read", () => {
  assert.throws(() => readFuses(binary("x01100011")), /runAsNode holds "x"/);
});

test("every sentinel in the file is flipped", () => {
  const file = join(tempDirSync("pardner-test-fuses-"), "framework");
  const one = Buffer.concat([Buffer.from(SENTINEL), Buffer.from([1, 9]), Buffer.from(SHIPPED)]);
  writeFileSync(file, Buffer.concat([one, Buffer.from("mid"), one]));
  setFuses(file, RELEASE_FUSES);
  const bytes = readFileSync(file).toString("latin1");
  assert.equal(bytes.split("000000001").length - 1, 2, "both wires are flipped");
  assert.equal(bytes.includes("101100011"), false);
});

/** A file of two wires, one after the other. */
function twoWires(first: string, second: string): string {
  const file = join(tempDirSync("pardner-test-fuses-"), "framework");
  const wire = (text: string) =>
    Buffer.concat([Buffer.from(SENTINEL), Buffer.from([1, text.length]), Buffer.from(text)]);
  writeFileSync(file, Buffer.concat([wire(first), Buffer.from("mid"), wire(second)]));
  return file;
}

test("two wires that say different things are an error, when read and after a flip", () => {
  // They differ in a fuse the release flips do not touch, so the flip cannot make them agree.
  const file = twoWires(SHIPPED, "101100010");
  assert.throws(() => readFuses(file), /wires of the file differ/);
  assert.throws(() => setFuses(file, RELEASE_FUSES), /wires of the file differ/);
});

test("two wires that differ only in what the flip sets agree after it", () => {
  const file = twoWires(SHIPPED, "001100011");
  assert.throws(() => readFuses(file), /wires of the file differ/);
  setFuses(file, RELEASE_FUSES);
  assert.equal(readFuses(file).runAsNode, "off");
});
