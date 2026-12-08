/**
 * The rules of the files a page draws (P4 U4): which bytes are an image, which name is an image's, which messages
 * draw files, how a call's one image is named, and a size in words. The ported cases are `MessageFilesTests` and
 * `ImageFileRowTests` of the Swift app; the sizes and the extensions are what Foundation gave on 2026-12-08
 * (`ByteCountFormatter` `.file`, `NSString.pathExtension`, macOS 27.2).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  byteSize,
  imageType,
  isImageName,
  showsFiles,
  titledImages,
} from "../../../desktop/pages/shared/files/rules.ts";
import type { FileInfo } from "../../../desktop/pages/shared/reading/message.ts";

const bytes = (...of: Array<number | string>): Uint8Array =>
  Uint8Array.from(
    of.flatMap((part) =>
      typeof part === "number" ? [part] : [...part].map((c) => c.charCodeAt(0)),
    ),
  );

test("PNG, JPEG, GIF and WebP are known by their first bytes", () => {
  assert.equal(imageType(bytes(0x89, "PNG\r\n", 0x1a, "\n", "rest")), "image/png");
  assert.equal(imageType(bytes(0xff, 0xd8, 0xff, 0xe0)), "image/jpeg");
  assert.equal(imageType(bytes("GIF87a")), "image/gif");
  assert.equal(imageType(bytes("GIF89a")), "image/gif");
  assert.equal(imageType(bytes("RIFF", 1, 2, 3, 4, "WEBPVP8 ")), "image/webp");
});

test("any other bytes are no image: SVG, HTML, a PDF, a RIFF of another kind, a cut signature, nothing", () => {
  for (const other of [
    bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    bytes('<?xml version="1.0"?><svg/>'),
    bytes("<!doctype html><script>1</script>"),
    bytes("%PDF-1.7"),
    bytes("RIFF", 1, 2, 3, 4, "WAVEfmt "),
    bytes("RIFF", 1, 2, 3, 4, "WEB"),
    bytes(0x89, "PNG"),
    bytes(0xff, 0xd8),
    bytes("GIF88a"),
    bytes("BM", 0, 0),
    bytes(),
  ])
    assert.equal(imageType(other), undefined, String(other));
});

test("a name is an image's by its extension, read as the system reads one", () => {
  for (const name of ["a.png", "a.PNG", "a.b.jpeg", "x.jpg", "x.gif", " .png", "é.webp", "a.png/"])
    assert.equal(isImageName(name), true, JSON.stringify(name));
  for (const name of [
    "",
    "png",
    ".png",
    "..png",
    "x/.gif",
    "a.",
    "a. png",
    "a.png ",
    "dir.png/x",
    "/",
    "a.svg",
    "a.heic",
    "a.bin",
    "a.png.exe",
  ])
    assert.equal(isImageName(name), false, JSON.stringify(name));
});

const info = (name: string, type = "image/png", blob = "12".repeat(32)): FileInfo => ({
  blob,
  size: 113,
  type,
  name,
});

test("a person's prompt and text draw their files, and a bot's text does not", () => {
  const files = [info("shot.png")];
  assert.equal(showsFiles({ is: "prompt", text: "x" }, files, false), true);
  assert.equal(showsFiles({ is: "text", markdown: "x" }, files, false), true);
  assert.equal(showsFiles({ is: "text", markdown: "x" }, files, true), false);
  assert.equal(showsFiles({ is: "prompt", text: "x" }, [], false), false);
  assert.equal(showsFiles({ is: "text", markdown: "x", say: "notice" }, files, false), false);
  assert.equal(showsFiles({ is: "answer", markdown: "x" }, files, false), false);
  assert.equal(showsFiles({ is: "file", title: "x" }, files, false), false);
});

test("a read image is titled with its path's last part", () => {
  const image = info("image-1.png");
  assert.deepEqual(titledImages([image], "/work/assets/Logo.PNG"), [
    { ...image, name: "Logo.PNG" },
  ]);
  assert.equal(titledImages([image], "Logo.png")[0]?.name, "Logo.png");
});

test("a title needs one image and a path ending in an image type", () => {
  const one = info("image-1.png");
  const two = info("image-2.png", "image/png", "34".repeat(32));
  const names = (files: readonly FileInfo[], path?: string) =>
    titledImages(files, path).map((file) => file.name);
  assert.deepEqual(names([one], "/work/analysis.ipynb"), ["image-1.png"], "a notebook's image");
  assert.deepEqual(names([one]), ["image-1.png"], "a screenshot has no path");
  assert.deepEqual(names([one, two], "/work/a.png"), ["image-1.png", "image-2.png"]);
  assert.deepEqual(names([one], "/work/"), ["image-1.png"], "a folder");
  assert.deepEqual(names([one], "/"), ["image-1.png"]);
  assert.deepEqual(names([one], ""), ["image-1.png"]);
  assert.deepEqual(names([one], "/work/report‮gnp.exe.png"), ["image-1.png"], "an override");
  assert.deepEqual(names([one], "/work/re​port.png"), ["image-1.png"], "a zero width space");
  assert.deepEqual(names([], "/work/a.png"), []);
});

test("a size reads as the system writes a file's size, with the region's decimal mark", () => {
  const cases: Array<[number, string]> = [
    [0, "Zero KB"],
    [1, "1 byte"],
    [2, "2 bytes"],
    [999, "999 bytes"],
    [1000, "1 KB"],
    [1499, "1 KB"],
    [1500, "2 KB"],
    [2500, "3 KB"],
    [999_499, "999 KB"],
    [999_500, "1 MB"],
    [1_049_999, "1 MB"],
    [1_050_000, "1.1 MB"],
    [2_000_000, "2 MB"],
    [99_950_000, "100 MB"],
    [104_857_600, "104.9 MB"],
    [999_949_999, "999.9 MB"],
    [999_950_000, "1 GB"],
    [1_234_567_890, "1.23 GB"],
    [1_000_000_000_000, "1 TB"],
    [Number.MAX_SAFE_INTEGER, "9.01 PB"],
  ];
  for (const [size, words] of cases) assert.equal(byteSize(size, "en-US"), words, String(size));
  assert.equal(byteSize(1_500_000, "it-IT"), "1,5 MB");
});
