/** `writeAll` (`src/platform-node/write-all.ts`): `writeSync` may write less than it was asked. */
import assert from "node:assert/strict";
import fs, { closeSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { writeAll } from "../../src/platform-node/write-all.ts";
import { tempDirSync } from "../support/temp.ts";

/** A file holding `held`, open for writing. */
function file(t: TestContext, held = "") {
  const path = join(tempDirSync("pardner-test-write-all-"), "file");
  writeFileSync(path, held);
  const fd = openSync(path, "r+");
  t.after(() => closeSync(fd));
  return { fd, read: () => readFileSync(path, "utf8") };
}

/** `writeSync` takes at most `most` bytes of each call until the test ends. */
function short(t: TestContext, most: number) {
  const real = fs.writeSync;
  const mocked = t.mock.method(fs, "writeSync", ((
    fd: number,
    bytes: Uint8Array,
    offset: number,
    length: number,
    position: number | null,
  ) => (most === 0 ? 0 : real(fd, bytes, offset, Math.min(length, most), position))) as never);
  syncBuiltinESMExports();
  t.after(() => {
    mocked.mock.restore();
    syncBuiltinESMExports();
  });
  return mocked;
}

test("short writes are carried on until the bytes are whole, at the file's own position", (t) => {
  const { fd, read } = file(t);
  const mocked = short(t, 2);
  writeAll(fd, Buffer.from("abcde"));
  writeAll(fd, Buffer.from("fg"));
  assert.equal(read(), "abcdefg");
  assert.equal(mocked.mock.callCount(), 4);
});

test("at a position the bytes go there, short writes included", (t) => {
  const { fd, read } = file(t, "0123456789");
  short(t, 2);
  writeAll(fd, Buffer.from("abcde"), 3);
  assert.equal(read(), "012abcde89");
});

test("no bytes are no write, and a write that makes no progress throws", (t) => {
  const { fd, read } = file(t, "old");
  const mocked = short(t, 0);
  writeAll(fd, new Uint8Array(0));
  assert.equal(mocked.mock.callCount(), 0);
  assert.throws(() => writeAll(fd, Buffer.from("new")), /made no progress/);
  assert.equal(read(), "old");
});
