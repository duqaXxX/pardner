/**
 * The files of Quick Look (`desktop/main/previews.ts`) on a scratch folder and a fake of the
 * system's panel: one file for a window, removed by the next, by the page's close and by the
 * window's end, also while it is written, and no file of an unlisted type ever written.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { createPreviews } from "../../desktop/main/previews.ts";
import { Refusal } from "../../desktop/main/router.ts";
import { tempDirSync } from "../support/temp.ts";

const bytes = new Uint8Array([1, 2, 3]);

/** The previews of a scratch root, with what the panel was asked, in order. */
function harness() {
  const root = join(tempDirSync("pardner-test-previews-"), "id-viewer");
  const asked: (["preview", number, string, string] | ["close", number])[] = [];
  const previews = createPreviews(root, {
    previewFile: (id, path, name) => void asked.push(["preview", id, path, name]),
    closePreview: (id) => void asked.push(["close", id]),
  });
  /** Every file under the root, as its path from it. */
  const files = () =>
    existsSync(root)
      ? readdirSync(root, { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry) => join(entry.parentPath, entry.name))
      : [];
  const folders = () => (existsSync(root) ? readdirSync(root).length : 0);
  /** The path of the last preview asked. */
  const shown = () => {
    const last = asked.findLast((one) => one[0] === "preview");
    assert.ok(last?.[0] === "preview");
    return last[2];
  };
  return { root, asked, previews, files, folders, shown };
}

const mode = (path: string) => statSync(path).mode & 0o777;

test("a file is written under a folder of its own, private, and shown by its name", async () => {
  const h = harness();
  await h.previews.show(7, "a b/ü report.pdf", bytes);
  const path = h.shown();
  assert.equal(basename(path), "ü report.pdf");
  assert.equal(dirname(dirname(path)), h.root);
  assert.deepEqual(new Uint8Array(readFileSync(path)), bytes);
  assert.deepEqual([mode(h.root), mode(dirname(path)), mode(path)], [0o700, 0o700, 0o600]);
  // The panel's title is the name, never the path of the temporary file.
  assert.deepEqual(h.asked, [["preview", 7, path, "ü report.pdf"]]);
});

test("a root that others could read is closed to them again", async () => {
  const h = harness();
  mkdirSync(h.root, { recursive: true });
  chmodSync(h.root, 0o755);
  await h.previews.show(1, "a.pdf", bytes);
  assert.equal(mode(h.root), 0o700);
});

test("a window keeps one file: its next preview removes it, and the open panel is closed before the new one", async () => {
  const h = harness();
  await h.previews.show(7, "a.pdf", bytes);
  const first = h.shown();
  h.asked.length = 0;
  await h.previews.show(7, "a.pdf", new Uint8Array([9]));
  const second = h.shown();
  assert.notEqual(second, first);
  assert.equal(existsSync(dirname(first)), false);
  assert.deepEqual(h.files(), [second]);
  assert.deepEqual(h.asked, [
    ["close", 7],
    ["preview", 7, second, "a.pdf"],
  ]);
});

test("the one panel of the app is closed by the window that opened it before another window's preview", async () => {
  const h = harness();
  await h.previews.show(7, "a.pdf", bytes);
  const first = h.shown();
  h.asked.length = 0;
  await h.previews.show(8, "b.pdf", bytes);
  const second = h.shown();
  assert.deepEqual(h.asked, [
    ["close", 7],
    ["preview", 8, second, "b.pdf"],
  ]);
  // The first window's file stays until that window closes.
  assert.deepEqual(h.files().sort(), [first, second].sort());
  h.asked.length = 0;
  h.previews.close(7);
  assert.deepEqual(h.asked, [], "the panel the other window opened stays");
  assert.deepEqual(h.files(), [second]);
  h.asked.length = 0;
  await h.previews.show(8, "c.pdf", bytes);
  assert.deepEqual(h.asked[0], ["close", 8]);
});

test("a close removes the window's file and closes the panel, once", async () => {
  const h = harness();
  await h.previews.show(7, "a.pdf", bytes);
  h.asked.length = 0;
  h.previews.close(7);
  h.previews.close(7);
  h.previews.close(99);
  assert.deepEqual(h.asked, [["close", 7]]);
  assert.equal(h.folders(), 0);
});

test("a close during the write leaves no file and shows nothing", async () => {
  const h = harness();
  const showing = h.previews.show(7, "a.pdf", new Uint8Array(1 << 20));
  h.previews.close(7);
  await showing;
  assert.equal(h.folders(), 0);
  assert.deepEqual(
    h.asked.filter(([kind]) => kind === "preview"),
    [],
  );
});

/** `turns` turns of the event loop, to land a call at every point of a write under way. */
async function turns(count: number) {
  for (let i = 0; i < count; i++) await new Promise((resolve) => setImmediate(resolve));
}

test("a close or a newer preview at any point of the write never fails, and leaves no file", async () => {
  // The removal can meet the file the write creates under it (ENOTEMPTY): a few percent of the runs.
  for (let run = 0; run < 1200; run++) {
    const h = harness();
    const showing = h.previews.show(1, "a.pdf", bytes);
    await turns(run % 12);
    if (run % 2 === 0) h.previews.close(1);
    else await h.previews.show(1, "b.pdf", bytes);
    await showing;
    h.previews.close(1);
    assert.deepEqual(h.files(), []);
  }
});

test("a newer preview during the write is the one shown, and the older removes its own file", async () => {
  const h = harness();
  const older = h.previews.show(7, "old.pdf", new Uint8Array(1 << 20));
  const newer = h.previews.show(7, "new.pdf", bytes);
  await Promise.all([older, newer]);
  assert.deepEqual(
    h.asked.filter(([kind]) => kind === "preview").map((one) => one[3]),
    ["new.pdf"],
  );
  assert.deepEqual(h.files(), [h.shown()]);
  assert.equal(h.folders(), 1);
});

test("a listed type is shown under its name, in either case", async () => {
  const h = harness();
  for (const name of ["a.pdf", "B.DOCX", "c.Zip", "d.HEIC", "e.mov"]) {
    await h.previews.show(1, name, bytes);
    assert.equal(basename(h.shown()), name);
  }
});

test("any other name is refused here too, on the name the file would have, and writes nothing", async () => {
  const h = harness();
  await h.previews.show(7, "kept.pdf", bytes);
  h.asked.length = 0;
  const others = "webloc inetloc fileloc html svg webarchive eml txt".split(" ");
  const names = others.flatMap((ext) => [`a.${ext}`, `A.${ext.toUpperCase()}`]);
  // The last path part is what is written, and what is judged.
  for (const name of [
    ...names,
    "",
    "a",
    "pdf",
    ".pdf",
    "a.pdf.",
    "a.pdf.webloc",
    "a.pdf/page.html",
    "page.html/.",
    `${"x".repeat(300)}.html`,
    `a.${"x".repeat(300)}`,
  ])
    await assert.rejects(
      h.previews.show(7, name, bytes),
      (error) =>
        error instanceof Refusal && error.message === "refused: file:preview (not allowed)",
      name,
    );
  assert.deepEqual(h.asked, [], "the preview that was open stays");
  assert.equal(h.files().length, 1);
});

test("a file that cannot be written is refused with no path in the words", async () => {
  // A root under a plain file: no folder can be made there.
  const plain = join(tempDirSync("pardner-test-previews-"), "plain");
  writeFileSync(plain, "");
  const previews = createPreviews(join(plain, "id-viewer"), {
    previewFile: () => assert.fail("nothing to show"),
    closePreview: () => {},
  });
  await assert.rejects(
    previews.show(1, "a.pdf", bytes),
    (error) => error instanceof Refusal && error.message === "refused: file:preview (not shown)",
  );
});

test("the sweep removes every preview, also one of an earlier run, and nothing beside the root", async () => {
  const h = harness();
  mkdirSync(join(h.root, "p-left", "sub"), { recursive: true });
  await h.previews.show(7, "a.pdf", bytes);
  await h.previews.show(8, "b.pdf", bytes);
  h.previews.sweep();
  assert.equal(existsSync(h.root), false);
  assert.equal(existsSync(dirname(h.root)), true);
  h.previews.sweep(); // a root that is not there
  // A swept window's close finds nothing to remove.
  h.asked.length = 0;
  h.previews.close(7);
  assert.deepEqual(h.asked, []);
});
