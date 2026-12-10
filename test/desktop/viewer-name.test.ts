/**
 * The name a viewed file is previewed and saved under (`desktop/viewer-name.ts`, the Swift app's
 * `ViewerFile.fileName`), and the web types Quick Look is never given.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isWebName, viewerName } from "../../desktop/viewer-name.ts";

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

test("the ten web extensions are web names, in either case, and no other name is", () => {
  const web = "html htm shtml shtm xhtml xhtm xht svg svgz webarchive".split(" ");
  assert.equal(web.length, 10);
  for (const ext of web) {
    for (const name of [`a.${ext}`, `a.${ext.toUpperCase()}`, `A b.c.${ext}`, `.${ext}`])
      assert.equal(isWebName(name), true, name);
    // The word alone is no extension, and an extension of another type after it is the type.
    assert.equal(isWebName(ext), false, ext);
    assert.equal(isWebName(`a.${ext}.pdf`), false, ext);
    assert.equal(isWebName(`a.${ext}x`), false, ext);
  }
  // A letter a case-insensitive volume reads as another is read so here too.
  assert.equal(isWebName("a.ſvg"), true);
  for (const name of ["a.pdf", "a.docx", "file", "a.", "html.", "a.mhtml", "a.xml"])
    assert.equal(isWebName(name), false, name);
});
