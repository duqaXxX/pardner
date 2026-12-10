/**
 * The name a viewed file is previewed and saved under (`desktop/viewer-name.ts`, the Swift app's
 * `ViewerFile.fileName`), and the names Quick Look is given.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isQuickLookName, viewerName } from "../../desktop/viewer-name.ts";

const size = (text: string) => Buffer.byteLength(text);

test("a name is its last path part, and file when nothing is left", () => {
  for (const [given, expected] of [
    ["report.pdf", "report.pdf"],
    ["a/b/c.txt", "c.txt"],
    ["/etc/passwd", "passwd"],
    ["../../x", "x"],
    ["a/.", "a"],
    ["a/", "a"],
    ["a/..", "file"],
    ["..", "file"],
    [".", "file"],
    ["/", "file"],
    ["", "file"],
    ["x\0y", "x_y"],
    ["...a", "...a"],
    [".bashrc", ".bashrc"],
    ["ünï cödé 1.final.txt", "ünï cödé 1.final.txt"],
  ] as const)
    assert.equal(viewerName(given), expected, JSON.stringify(given));
});

test("a name is cut to 255 UTF-8 bytes, keeping its extension and each character whole", () => {
  assert.equal(viewerName("a".repeat(255)), "a".repeat(255));
  assert.equal(viewerName("a".repeat(256)), "a".repeat(255));
  assert.equal(viewerName(`${"a".repeat(300)}.pdf`), `${"a".repeat(251)}.pdf`);
  // A character of two bytes, or a family of four people joined in one, is not cut in two.
  assert.equal(viewerName(`${"é".repeat(200)}.pdf`), `${"é".repeat(125)}.pdf`);
  const family = "\u{1F469}‍\u{1F469}‍\u{1F467}‍\u{1F466}";
  assert.equal(viewerName(`${family.repeat(20)}.png`), `${family.repeat(10)}.png`);
  // An extension that leaves no room is dropped.
  assert.equal(viewerName(`a.${"x".repeat(300)}`), `a.${"x".repeat(253)}`);
  // A name no cut leaves anything of, or leaves a dot name of, is `file`.
  assert.equal(viewerName(`a${"́".repeat(200)}`), "file");
  assert.equal(viewerName(`..a${"́".repeat(200)}`), "file");
  for (const name of [`${"€".repeat(500)}.txt`, `.${"b".repeat(500)}`, "\ud800".repeat(100)])
    assert.ok(size(viewerName(name)) <= 255, String(size(viewerName(name))));
});

const LISTED =
  "pdf doc docx xls xlsx ppt pptx pages numbers key zip png jpg jpeg gif webp bmp tif tiff heic heif mp3 m4a aac wav aif aiff mp4 m4v mov".split(
    " ",
  );

test("Quick Look is given a name with a listed extension, in either case", () => {
  assert.equal(LISTED.length, 30);
  for (const ext of LISTED)
    for (const name of [`a.${ext}`, `a.${ext.toUpperCase()}`, `Ü b.c.${ext}`, `a.webloc.${ext}`])
      assert.equal(isQuickLookName(name), true, name);
  assert.equal(isQuickLookName("a.PdF"), true);
});

test("Quick Look is given no other name: no extension, another type or an odd name", () => {
  // The word alone is no extension, nor is a name that is only a dot and the word.
  for (const ext of LISTED) {
    assert.equal(isQuickLookName(ext), false, ext);
    assert.equal(isQuickLookName(`.${ext}`), false, ext);
    assert.equal(isQuickLookName(`a.${ext}_`), false, ext);
  }
  const others =
    "webloc inetloc fileloc html htm shtml shtm xhtml xhtm xht svg svgz webarchive mhtml eml xml txt md rtf odt csv json gz tar app command terminal dmg pkg".split(
      " ",
    );
  for (const ext of others)
    for (const name of [`a.${ext}`, `a.${ext.toUpperCase()}`, `a.pdf.${ext}`])
      assert.equal(isQuickLookName(name), false, name);
  for (const name of [
    "",
    "file",
    ".",
    "a.",
    "a.pdf.",
    "a.pdf ",
    "a. pdf",
    "a.p df",
    "a.pdf\n",
    "a_pdf",
    // A letter of another alphabet that folds to a Latin one is not that letter.
    "a.number\u017f",
    "a.\u212aey",
    "a.\uff50\uff44\uff46",
  ])
    assert.equal(isQuickLookName(name), false, JSON.stringify(name));
});
