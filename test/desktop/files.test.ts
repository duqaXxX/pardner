/** The files the main process writes and reads for a page (`desktop/main/files.ts`). */
import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { MAX_FILE } from "../../desktop/host-interface.ts";
import { offerChosen, readChosen, readChosenAll, writeAtomic } from "../../desktop/main/files.ts";
import { Refusal } from "../../desktop/main/router.ts";
import { tempDirSync } from "../support/temp.ts";

test("a file is written whole beside its place and renamed into it, with no mode of the old file", async () => {
  const folder = tempDirSync("pardner-test-files-");
  const file = join(folder, "ünï cödé.bin");
  writeFileSync(file, "old");
  chmodSync(file, 0o755);
  await writeAtomic(file, new Uint8Array([1, 2, 3]));
  assert.deepEqual([...readFileSync(file)], [1, 2, 3]);
  assert.equal(
    statSync(file).mode & 0o111,
    0,
    "the executable bit of the replaced file is not kept",
  );
  assert.deepEqual(readdirSync(folder), ["ünï cödé.bin"]);
  await writeAtomic(join(folder, "a", "b", "c.txt"), "text");
  assert.equal(readFileSync(join(folder, "a", "b", "c.txt"), "utf8"), "text");
});

test("a write that fails leaves the old file and no temporary one", async () => {
  const folder = tempDirSync("pardner-test-files-");
  const file = join(folder, "target");
  mkdirSync(file); // a folder where the file goes: the rename fails
  await assert.rejects(writeAtomic(file, "x"));
  assert.deepEqual(readdirSync(folder), ["target"]);
});

test("a chosen file comes with its name, its type by extension and its bytes", async () => {
  const folder = tempDirSync("pardner-test-files-");
  for (const [name, type] of [
    ["photo.PNG", "image/png"],
    ["a.jpeg", "image/jpeg"],
    ["notes.md", "text/markdown"],
    ["no extension", "application/octet-stream"],
    ["archive.tar.gz", "application/gzip"],
    ["scan.BMP", "image/bmp"],
    ["IMG_0001.heic", "image/heic"],
    ["data.csv", "text/csv"],
    [".hidden", "application/octet-stream"],
  ] as const) {
    writeFileSync(join(folder, name), "abc");
    const chosen = await readChosen(join(folder, name));
    assert.deepEqual({ ...chosen, bytes: [...chosen.bytes] }, { name, type, bytes: [97, 98, 99] });
  }
  writeFileSync(join(folder, "empty.txt"), "");
  assert.equal((await readChosen(join(folder, "empty.txt"))).bytes.byteLength, 0);
});

test("a folder, a missing file and a link to a folder are refused or fail, and the answer names no path", async () => {
  const folder = tempDirSync("pardner-test-files-");
  mkdirSync(join(folder, "dir"));
  symlinkSync(join(folder, "dir"), join(folder, "link"));
  for (const name of ["dir", "link"]) {
    await assert.rejects(readChosen(join(folder, name)), (error: Error) => {
      assert.ok(error instanceof Refusal);
      assert.equal(error.message, "refused: dialog:open (not a regular file)");
      return true;
    });
  }
  // A file that is missing or cannot be read: the refusal names the cause in words and no path.
  const hidden = join(folder, "unreadable-folder");
  mkdirSync(hidden);
  writeFileSync(join(hidden, "secret.txt"), "x");
  chmodSync(join(hidden, "secret.txt"), 0o000);
  for (const path of [join(folder, "missing"), join(hidden, "secret.txt")])
    await assert.rejects(readChosen(path), (error: Error) => {
      assert.ok(error instanceof Refusal);
      assert.equal(error.message, "refused: dialog:open (not read)");
      return true;
    });
});

test("a file that grew past the limit after its size was read is refused by what was read", async () => {
  const folder = tempDirSync("pardner-test-files-");
  const file = join(folder, "growing.bin");
  writeFileSync(file, "small");
  const grown = async () => new Uint8Array(MAX_FILE + 1);
  await assert.rejects(readChosen(file, grown), /refused: dialog:open \(file too large\)/);
  const exact = async () => new Uint8Array(MAX_FILE);
  assert.equal((await readChosen(file, exact)).bytes.byteLength, MAX_FILE);
});

test("the chosen files are read one after another, in order, and the first failure stops the rest", async () => {
  const folder = tempDirSync("pardner-test-files-");
  const paths = ["a.txt", "b.txt", "c.txt"].map((name) => join(folder, name));
  for (const path of paths) writeFileSync(path, "x");
  let inFlight = 0;
  let most = 0;
  const reads: string[] = [];
  const slow = async (path: string) => {
    reads.push(path);
    most = Math.max(most, ++inFlight);
    await new Promise((resolve) => setTimeout(resolve, 10));
    inFlight--;
    return new Uint8Array([1]);
  };
  const all = await readChosenAll(paths, slow);
  assert.deepEqual(
    all.map((file) => file.name),
    ["a.txt", "b.txt", "c.txt"],
  );
  assert.equal(most, 1, "one file in memory at a time");
  reads.length = 0;
  await assert.rejects(
    readChosenAll([paths[0] ?? "", join(folder, "missing"), paths[2] ?? ""], slow),
  );
  assert.deepEqual(reads, [paths[0]], "the file after the failed one was not read");
});

test("a file over the relay's limit is refused before it is read", async () => {
  const folder = tempDirSync("pardner-test-files-");
  const file = join(folder, "big.bin");
  writeFileSync(file, "");
  // A sparse file: its size is the limit and one, with no bytes on disk.
  truncateSync(file, MAX_FILE + 1);
  await assert.rejects(readChosen(file), /refused: dialog:open \(file too large\)/);
  truncateSync(file, 10);
  assert.equal((await readChosen(file)).bytes.byteLength, 10);
});

/** What a pick does with the offers: each one read when it comes, as `pick` of the store does. */
async function readEach(paths: string[], read?: (path: string) => Promise<Uint8Array>) {
  const answer = [];
  for (const one of await offerChosen(paths, read))
    answer.push(one.is === "offered" ? await one.read() : one);
  return answer;
}

test("each chosen file is offered or refused by name, and read only when asked: a refusal stops no other file, and its words name the file and no folder", async () => {
  const folder = tempDirSync("pardner-test-files-");
  mkdirSync(join(folder, "dir"));
  writeFileSync(join(folder, "a.txt"), "aa");
  writeFileSync(join(folder, "big.bin"), "");
  truncateSync(join(folder, "big.bin"), MAX_FILE + 1);
  writeFileSync(join(folder, "b.png"), "png");
  const paths = ["a.txt", "dir", "missing.txt", "big.bin", "b.png"].map((name) =>
    join(folder, name),
  );
  const reads: string[] = [];
  const counted = async (path: string) => {
    reads.push(path);
    return readFileSync(path);
  };
  const offers = await offerChosen(paths, counted);
  assert.deepEqual(reads, [], "looking at the files reads none of them");
  assert.deepEqual(
    offers.map((one) => (one.is === "offered" ? [one.is, one.name, one.type, one.size] : one)),
    [
      ["offered", "a.txt", "text/plain", 2],
      { is: "refused", name: "dir", line: "Pardner could not read \u201Cdir\u201D." },
      {
        is: "refused",
        name: "missing.txt",
        line: "Pardner could not read \u201Cmissing.txt\u201D.",
      },
      {
        is: "refused",
        name: "big.bin",
        line: "\u201Cbig.bin\u201D is over 100 MiB, the most one file can be.",
      },
      ["offered", "b.png", "image/png", 3],
    ],
  );
  const all = await readEach(paths, counted);
  assert.deepEqual(reads, [paths[0], paths[4]], "the refused files were never read");
  assert.deepEqual(
    all.map((one) =>
      one.is === "read" ? [one.is, one.name, one.type, one.bytes.byteLength] : one.is,
    ),
    [
      ["read", "a.txt", "text/plain", 2],
      "refused",
      "refused",
      "refused",
      ["read", "b.png", "image/png", 3],
    ],
  );
  assert.equal(
    JSON.stringify([offers.map((one) => one.is === "refused" && one), all]).includes(folder),
    false,
    "no path in the answer",
  );
  assert.deepEqual(await offerChosen([]), []);
});

test("an offered file is read when asked, one after another by the pick, and a file that grew is refused by what was read", async () => {
  const folder = tempDirSync("pardner-test-files-");
  const paths = ["a.txt", "b.txt"].map((name) => join(folder, name));
  for (const path of paths) writeFileSync(path, "x");
  let inFlight = 0;
  let most = 0;
  const slow = async (path: string) => {
    most = Math.max(most, ++inFlight);
    await new Promise((resolve) => setTimeout(resolve, 10));
    inFlight--;
    return path === paths[1] ? new Uint8Array(MAX_FILE + 1) : new Uint8Array([1]);
  };
  const all = await readEach(paths, slow);
  assert.deepEqual(
    all.map((one) => one.is),
    ["read", "refused"],
  );
  assert.equal(most, 1);
  const [, grown] = all;
  assert.equal(
    grown?.is === "refused" && grown.line,
    "\u201Cb.txt\u201D is over 100 MiB, the most one file can be.",
  );
});
