/**
 * The rules of the files a page draws (P4 U4): which bytes are an image, which name is an image's, which messages
 * draw files, how a call's one image is named, and a size in words.
 * The sizes and the extensions are what Foundation gave on 2026-12-08
 * (`ByteCountFormatter` `.file`, `NSString.pathExtension`, macOS 27.2).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_BOT_AVATAR, MAX_PICTURE } from "../../../app/host-interface.ts";
import {
  avatarType,
  byteSize,
  firstLines,
  imageType,
  isImageName,
  isTextName,
  PREVIEW_COLUMNS,
  PREVIEW_MOST,
  showsFiles,
  titledImages,
} from "../../../app/pages/shared/files/rules.ts";
import type { FileInfo } from "../../../app/pages/shared/reading/message.ts";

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

// MARK: a text file's first lines

const utf8 = (text: string) => new TextEncoder().encode(text);

test("a name that ends in .txt, .md or .csv, in any case, is a text file's, and no other", () => {
  for (const name of ["a.txt", "A.TXT", "notes.md", "t.Csv", "dir/x.txt", "x.txt/", "a b.é.md"])
    assert.equal(isTextName(name), true, name);
  for (const name of [".txt", "..txt", "txt", "a.txt.pdf", "a.markdown", "page.html", "a.docx", ""])
    assert.equal(isTextName(name), false, name);
});

test("a long text of CRLF, CR alone or LF lines gives twelve lines", () => {
  const rows = Array.from({ length: 110_000 }, (_, i) => `row ${i}`);
  for (const separator of ["\r\n", "\r", "\n"])
    assert.deepEqual(firstLines(utf8(rows.join(separator))), rows.slice(0, 12), separator);
});

test("every line end the system reads splits, and the empty lines at the end are left out", () => {
  assert.deepEqual(firstLines(utf8("a\vb\fc\u0085d\u2028e\u2029f")), [
    "a",
    "b",
    "c",
    "d",
    "e",
    "f",
  ]);
  assert.deepEqual(firstLines(utf8("  one\n\ntwo\n\n\n")), ["  one", "", "two"]);
});

test("a line is cut to the card's columns, in Characters", () => {
  assert.deepEqual(firstLines(utf8("x".repeat(5000))), ["x".repeat(PREVIEW_COLUMNS)]);
  // A pair of surrogates and a letter with its mark are each one Character, never cut in two.
  assert.deepEqual(firstLines(utf8("\u{1F600}e\u0301".repeat(100))), [
    "\u{1F600}e\u0301".repeat(100).slice(0, (PREVIEW_COLUMNS >> 1) * 4 + 2),
  ]);
});

test("the text's first 4096 bytes alone are read, cut at a whole character", () => {
  // Two bytes each after one of one byte: the cut falls inside a character, which is left out.
  const [line, ...rest] = firstLines(utf8(`a\n${"\u00e9".repeat(5000)}`)) ?? [];
  assert.equal(line, "a");
  assert.deepEqual(rest, ["\u00e9".repeat(PREVIEW_COLUMNS)]);
  const past = `${"\n".repeat(4095)}\u00e9tail`;
  assert.equal(firstLines(utf8(past)), undefined, "nothing but line ends within the prefix");
});

test("bytes that are no UTF-8 text, hold a NUL or say nothing give no lines", () => {
  for (const other of [
    bytes("caf", 0xe9, "\n"),
    bytes("a", 0, "b\n"),
    bytes(),
    utf8(" \n\n\t"),
    // Bad past the prefix: the whole file is what must be text.
    bytes("a".repeat(5000), 0xff),
  ])
    assert.equal(firstLines(other), undefined);
  assert.deepEqual(firstLines(utf8("caf\u00e9\n")), ["caf\u00e9"]);
});

test("a file over 20 MiB gives no lines, and one of 20 MiB does", () => {
  assert.equal(PREVIEW_MOST, 20 << 20);
  assert.equal(firstLines(new Uint8Array(PREVIEW_MOST + 1).fill(0x61)), undefined);
  assert.deepEqual(firstLines(new Uint8Array(PREVIEW_MOST).fill(0x61)), [
    "a".repeat(PREVIEW_COLUMNS),
  ]);
});

/** A sender's picture as `shared/avatar.tsx` read it, before the mark and the file window shared one rule (#699). */
function pictureType(of: Uint8Array, bot: boolean): string | undefined {
  const signatures = {
    "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    "image/jpeg": [0xff, 0xd8, 0xff],
  };
  return of.length > (bot ? MAX_BOT_AVATAR : MAX_PICTURE)
    ? undefined
    : Object.entries(signatures).find(([, start]) => start.every((b, i) => of[i] === b))?.[0];
}

test("a sender's picture is a PNG or a JPEG within its bytes, as the mark read it", () => {
  const starts = [
    [],
    [0x89, "PNG\r\n", 0x1a, "\n"],
    [0x89, "PNG\r\n", 0x1a],
    [0xff, 0xd8, 0xff],
    [0xff, 0xd8],
    ["GIF89a"],
    ["RIFF", 0, 0, 0, 0, "WEBP"],
    ["<svg"],
  ].map((start) => bytes(...start));
  for (const bot of [false, true]) {
    const most = bot ? MAX_BOT_AVATAR : MAX_PICTURE;
    for (const start of starts) {
      for (const size of [start.length, most, most + 1]) {
        const picture = new Uint8Array(size);
        picture.set(start.subarray(0, size));
        assert.equal(
          avatarType(picture, bot),
          pictureType(picture, bot),
          `${bot} ${size} ${start}`,
        );
      }
    }
  }
  assert.equal(avatarType(bytes(0xff, 0xd8, 0xff), true), "image/jpeg");
  assert.equal(avatarType(bytes("GIF89a"), true), undefined, "an image a mark does not draw");
});
