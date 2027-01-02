/**
 * The copy's folder on disk (local copy design 5 and 9): files written and read by name in a folder taken as the link's is,
 * the iPhone's class on each, and an erasure that takes the key first. What the files hold is the protocol's alone.
 */
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CopyStore } from "../../../app/link/copy-store.ts";
import type { Disk, WriteOptions } from "../../../app/link/host.ts";
import { StoreBusy, StoreError } from "../../../app/link/store-disk.ts";
import { openStores } from "../../../app/link/stores.ts";
import { testHost } from "../../support/link-host.ts";
import { tempDirSync } from "../../support/temp.ts";

const KEY = "key";
const THREAD = "ab".repeat(32);
const bytes = (n: number, length = 8) => new Uint8Array(length).fill(n);

// A data folder as a Mac names it: a space, and letters past ASCII.
const dataFolder = () => join(tempDirSync("pardner-test-copy-"), "Ålice's data");
const folder = () => join(dataFolder(), "copy");

/** The host, its disk with `over` in place of what it names. */
function hostWith(over: (disk: Disk) => Partial<Disk>) {
  const host = testHost();
  return { ...host, disk: { ...host.disk, ...over(host.disk) } };
}
const open = (place: string, host = testHost(), exclude: (path: string) => void = () => {}) =>
  new CopyStore(host, place, exclude);

test("the folder is taken as the link's: private, out of backups before a file is in it, held by one process", (t) => {
  const place = folder();
  const excluded: [string, string[]][] = [];
  const store = open(place, testHost(), (path) => excluded.push([path, readdirSync(path)]));
  t.after(() => store.close());
  assert.deepEqual(excluded, [[place, []]]);
  assert.equal(statSync(place).mode & 0o777, 0o700);
  assert.throws(() => open(place), StoreBusy);
  assert.throws(() => CopyStore.erase(testHost(), place, () => {}), StoreBusy);
  store.close();
  store.close();
  open(place).close();
});

test("a file is read as it was written, whole and private, and one that is not there is none", (t) => {
  const place = folder();
  const store = open(place);
  t.after(() => store.close());
  assert.deepEqual(store.list(), []);
  assert.equal(store.read(KEY), undefined);
  store.write(KEY, bytes(1));
  store.write(THREAD, bytes(0, 0));
  store.write("state", bytes(2, 100_000));
  store.write("state", bytes(3));
  assert.deepEqual(store.list().sort(), [THREAD, KEY, "state"]);
  assert.deepEqual(store.read(KEY), bytes(1));
  assert.deepEqual(store.read(THREAD), bytes(0, 0));
  assert.deepEqual(store.read("state"), bytes(3));
  assert.equal(statSync(join(place, "state")).mode & 0o777, 0o600);
  store.remove(THREAD);
  store.remove(THREAD);
  assert.equal(store.read(THREAD), undefined);
  // What a write that never ended leaves is listed: the caller removes what `state` does not name.
  writeFileSync(join(place, "state.tmp"), "cut");
  assert.deepEqual(store.list().sort(), [KEY, "state", "state.tmp"]);
});

test("every file is written in the class the iPhone cannot read while it is locked; a thread's is not flushed", (t) => {
  const asked: (WriteOptions | undefined)[] = [];
  const host = hostWith((disk) => ({
    writeAtomic: (path, data, options) => {
      asked.push(options);
      return disk.writeAtomic(path, data, options);
    },
  }));
  const store = open(folder(), host);
  t.after(() => store.close());
  store.write(KEY, bytes(1));
  store.write(THREAD, bytes(2));
  store.write("state", bytes(3));
  assert.deepEqual(asked, [
    { protection: "complete" },
    { protection: "complete", durable: false, refetchable: true },
    { protection: "complete" },
  ]);
});

test("a write that fails leaves the file as it was and says it cannot now", (t) => {
  let full = false;
  const host = hostWith((disk) => ({
    writeAtomic: (path, data) =>
      full ? { is: "failed", code: "ENOSPC" } : disk.writeAtomic(path, data),
  }));
  const store = open(folder(), host);
  t.after(() => store.close());
  store.write(KEY, bytes(1));
  full = true;
  assert.throws(() => store.write(KEY, bytes(2)), /\(ENOSPC\)/);
  assert.deepEqual(store.read(KEY), bytes(1));
});

test("a write whose folder is not flushed took effect, and is no failure", (t) => {
  let unflushed = false;
  const host = hostWith((disk) => ({
    writeAtomic: (path, data, options) => {
      const wrote = disk.writeAtomic(path, data, options);
      return unflushed && wrote.is === "ok" ? { is: "not-flushed" } : wrote;
    },
  }));
  const store = open(folder(), host);
  t.after(() => store.close());
  store.write(KEY, bytes(1));
  unflushed = true;
  store.write(KEY, bytes(2));
  assert.deepEqual(store.read(KEY), bytes(2));
});

test("what cannot be done now throws, and a file that cannot be read is not said to be absent", (t) => {
  const place = folder();
  let locked = false;
  const host = hostWith((disk) => ({
    read: (path, upTo) => (locked ? { is: "protected" } : disk.read(path, upTo)),
    list: (path) => (locked ? { is: "failed", code: "EIO" } : disk.list(path)),
    remove: (path) => (locked ? { is: "failed", code: "EACCES" } : disk.remove(path)),
  }));
  const store = open(place, host);
  t.after(() => store.close());
  store.write(KEY, bytes(1));
  locked = true;
  assert.throws(() => store.read(KEY), StoreError);
  assert.throws(() => store.list(), StoreError);
  assert.throws(() => store.remove(KEY), StoreError);
  locked = false;
  symlinkSync(join(place, KEY), join(place, THREAD));
  assert.throws(() => store.read(THREAD), StoreError);
  // A folder taken away under the store holds nothing.
  rmSync(place, { recursive: true });
  assert.deepEqual(store.list(), []);
});

test("a closed store reads, lists, writes and removes nothing", () => {
  const place = folder();
  const store = open(place);
  store.write(KEY, bytes(1));
  store.close();
  for (const act of [
    () => store.list(),
    () => store.read(KEY),
    () => store.write(KEY, bytes(2)),
    () => store.remove(KEY),
  ])
    assert.throws(act, StoreError);
  assert.deepEqual(readdirSync(place), [KEY]);
});

/** A folder with the key, `state`, a thread's file, and what a write of each that never ended leaves. */
function filled(): string {
  const place = folder();
  mkdirSync(place, { recursive: true, mode: 0o700 });
  for (const name of ["state", THREAD, KEY]) {
    writeFileSync(join(place, name), name);
    writeFileSync(join(place, `${name}.tmp`), name);
  }
  return place;
}

/** A host that notes each removal and each flush of the folder, in order, and fails the removal of `stuck`. */
function recording(did: string[], stuck?: string) {
  return hostWith((disk) => ({
    remove: (path) => {
      const name = path.slice(path.lastIndexOf("/") + 1);
      if (name === stuck) return { is: "failed", code: "EIO" };
      did.push(name);
      return disk.remove(path);
    },
    takeFolder: (path) => {
      const taken = disk.takeFolder(path);
      if (taken.is !== "ok") return taken;
      const sync = () => {
        did.push("flush");
        return taken.folder.sync();
      };
      return { is: "ok", folder: { sync, release: () => taken.folder.release() } };
    },
  }));
}

test("an erasure removes the key first, on the disk before the rest, and every file with it", () => {
  const place = filled();
  const did: string[] = [];
  CopyStore.erase(recording(did), place, () => {});
  assert.deepEqual(did.slice(0, 3), [KEY, `${KEY}.tmp`, "flush"]);
  assert.deepEqual(
    did.slice(3, -1).sort(),
    [THREAD, `${THREAD}.tmp`, "state", "state.tmp"],
    "the rest",
  );
  assert.equal(did.at(-1), "flush");
  assert.deepEqual(readdirSync(place), []);
  open(place).close();
});

test("an erasure that cannot finish has removed the key, and one of no folder leaves an empty one", () => {
  const place = filled();
  assert.throws(() => CopyStore.erase(recording([], "state"), place, () => {}), StoreError);
  assert.equal(existsSync(join(place, KEY)), false);
  assert.equal(existsSync(join(place, `${KEY}.tmp`)), false);
  open(place).close();

  const none = folder();
  CopyStore.erase(testHost(), none, () => {});
  assert.deepEqual(readdirSync(none), []);
});

test("an open store erases its own files, the key first and on the disk before the rest", (t) => {
  const place = filled();
  const did: string[] = [];
  const store = open(place, recording(did));
  t.after(() => store.close());
  did.length = 0;
  store.erase();
  assert.deepEqual(did.slice(0, 3), [KEY, `${KEY}.tmp`, "flush"]);
  assert.equal(did.at(-1), "flush");
  assert.deepEqual(readdirSync(place), []);
  store.write(KEY, bytes(2));
  assert.deepEqual(store.read(KEY), bytes(2), "the store goes on");
});

test("a store's erasure that cannot remove the key says so and takes no other file, and a closed store erases none", (t) => {
  const place = filled();
  const store = open(place, recording([], KEY));
  t.after(() => store.close());
  const before = readdirSync(place).sort();
  assert.throws(() => store.erase(), StoreError);
  assert.deepEqual(readdirSync(place).sort(), before);
  store.close();
  assert.throws(() => store.erase(), /the store is closed/);
  assert.deepEqual(readdirSync(place).sort(), before);
});

test("the stores hold the copy under `copy`, and erasing the link erases it", (t) => {
  const data = dataFolder();
  const stores = openStores(data, testHost());
  t.after(() => stores.close());
  const write = () => {
    const copy = stores.openCopy();
    copy.write(KEY, bytes(1));
    copy.close();
  };
  write();
  assert.deepEqual(readdirSync(join(data, "copy")), [KEY]);
  stores.eraseCopy();
  assert.deepEqual(readdirSync(join(data, "copy")), []);
  write();
  stores.eraseLink();
  assert.deepEqual(readdirSync(join(data, "copy")), []);
  assert.deepEqual(readdirSync(join(data, "link")), []);
});
