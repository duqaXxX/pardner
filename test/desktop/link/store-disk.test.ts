/**
 * The folder checks of the link's stores (design 2.2, 2.3),
 * over scratch folders only.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { prepareStore, StoreBusy, StoreError } from "../../../app/link/store-disk.ts";
import { nodeDisk } from "../../../desktop/link-node/disk.ts";

const roots: string[] = [];
const scratch = () => {
  const root = mkdtempSync(join(tmpdir(), "pardner-test-store-"));
  roots.push(root);
  return root;
};
afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      chmodSync(join(root, "keys"), 0o700);
    } catch {}
    rmSync(root, { recursive: true, force: true });
  }
});
/** `prepareStore` refuses `folder` with `error`, and never asked for its exclusion (a throw in `exclude` would read as a refusal). */
function refuses(folder: string, error: typeof StoreError, owner?: number) {
  let excluded = 0;
  assert.throws(() => prepareStore(nodeDisk(owner), folder, () => excluded++), error, folder);
  assert.equal(excluded, 0, "the exclusion was asked for a folder that was refused");
}

test("a folder that is absent is made with mode 0700, its parent too, and excluded before anything is in it", () => {
  const folder = join(scratch(), "a", "keys");
  const seen: string[][] = [];
  const store = prepareStore(nodeDisk(), folder, () => seen.push(readdirSync(folder)));
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  assert.deepEqual(seen, [[]], "the exclusion ran once, on an empty folder");
  store.release();
});

test("the parent that is made for the folder is 0700 too, whatever the umask", () => {
  const root = scratch();
  const folder = join(root, "a", "b", "keys");
  const before = process.umask(0o022);
  try {
    prepareStore(nodeDisk(), folder, () => {}).release();
  } finally {
    process.umask(before);
  }
  for (const made of [join(root, "a"), join(root, "a", "b"), folder]) {
    assert.equal(statSync(made).mode & 0o777, 0o700, made);
  }
});

test("a folder that exists with mode 0700 is taken as it is, files and all", () => {
  const folder = join(scratch(), "keys");
  mkdirSync(folder, { mode: 0o700 });
  writeFileSync(join(folder, "x"), "x");
  const store = prepareStore(nodeDisk(), folder, () => {});
  assert.deepEqual(readdirSync(folder), ["x"]);
  store.release();
});

test("a symbolic link, a file, other permissions and another owner are refused, and not excluded", () => {
  const root = scratch();
  const real = join(root, "real");
  mkdirSync(real, { mode: 0o700 });
  const link = join(root, "link");
  symlinkSync(real, link);
  const file = join(root, "file");
  writeFileSync(file, "x");
  const open = join(root, "open");
  mkdirSync(open);
  chmodSync(open, 0o755);
  const tight = join(root, "tight");
  mkdirSync(tight);
  chmodSync(tight, 0o500);
  for (const folder of [link, file, open, tight]) refuses(folder, StoreError);
  refuses(real, StoreError, (process.getuid?.() ?? 0) + 1);
  chmodSync(tight, 0o700);
  // None of them held the lock after the refusal.
  prepareStore(nodeDisk(), real, () => {}).release();
  prepareStore(nodeDisk(), tight, () => {}).release();
});

test("a dangling link is refused and leaves nothing made behind it", () => {
  const root = scratch();
  symlinkSync(join(root, "nowhere"), join(root, "keys"));
  refuses(join(root, "keys"), StoreError);
  assert.deepEqual(readdirSync(root), ["keys"]);
});

test("a second store over the folder is refused as busy, and the first keeps it", () => {
  const folder = join(scratch(), "keys");
  const first = prepareStore(nodeDisk(), folder, () => {});
  refuses(folder, StoreBusy);
  first.sync();
  first.release();
  prepareStore(nodeDisk(), folder, () => {}).release(); // the lock goes with the release
});

test("a folder is not synced after its release: the descriptor's number may be another file's", () => {
  const store = prepareStore(nodeDisk(), join(scratch(), "keys"), () => {});
  store.sync();
  store.release();
  assert.throws(() => store.sync(), StoreError);
});

test("a release twice closes nothing else", () => {
  const folder = join(scratch(), "keys");
  const store = prepareStore(nodeDisk(), folder, () => {});
  store.release();
  const next = prepareStore(nodeDisk(), folder, () => {});
  store.release(); // a second close would have closed `next`'s descriptor
  next.sync();
  next.release();
});

test("a failed exclusion refuses the setup and releases the lock: never a skip", () => {
  const folder = join(scratch(), "keys");
  assert.throws(
    () =>
      prepareStore(nodeDisk(), folder, () => {
        throw new Error("a secret path /nowhere/at/all");
      }),
    (error: Error) => error instanceof StoreError && !error.message.includes("/nowhere"),
  );
  prepareStore(nodeDisk(), folder, () => {}).release(); // not held after the refusal
});

test("a message names no path", () => {
  const root = scratch();
  const file = join(root, "file");
  writeFileSync(file, "x");
  for (const folder of [file, join(file, "inside")]) {
    assert.throws(
      () => prepareStore(nodeDisk(), folder, () => {}),
      (error: Error) => error instanceof StoreError && !error.message.includes(root),
    );
  }
});
