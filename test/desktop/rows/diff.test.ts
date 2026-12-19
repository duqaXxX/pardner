/** The lines of a diff's body. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { diffLine, diffLines, numberedLine } from "../../../desktop/pages/shared/rows/diff.ts";

const tint = (line: string) => diffLine(line).tint;

test("an added line and a removed line are tinted by their first character", () => {
  assert.equal(tint("+🟩 1 new"), "added");
  assert.equal(tint("-🟥 1 old"), "removed");
  assert.equal(tint(" 3 same"), "plain");
  assert.equal(tint("..."), "plain");
  assert.equal(tint(""), "plain");
});

test("a diff line loses its square and keeps its number and its text", () => {
  const line = (tint: string, sign: string, number: string, text: string) => ({
    tint,
    sign,
    number,
    text,
  });
  assert.deepEqual(diffLine("+🟩  7 new text"), line("added", "+", " 7", "new text"));
  assert.deepEqual(diffLine("-🟥 12 old"), line("removed", "-", "12", "old"));
  assert.deepEqual(
    diffLine("    5   indented 7"),
    line("plain", " ", "5", "  indented 7"),
    "a context line has two spaces where the square goes",
  );
  assert.deepEqual(diffLine("+🟩 6 "), line("added", "+", "6", ""), "an added empty line");
  assert.equal(diffLine("+🟩 7 7").text, "7", "the text's own digits stay the text");
});

test("a line of another shape keeps all its words and no sign", () => {
  const rows = ["...", "… +3 lines", "+a", "-b", "+🟩 no number", "", "+", "+🟩", "+🟩 7"];
  for (const row of [...rows, "+🟩7 x", "+🟩   x", "+🟩 \u0667 x", "x🟩 1 y"]) {
    const { sign, number, text } = diffLine(row);
    assert.deepEqual([sign, number, text], ["", "", row], row);
  }
  assert.equal(tint("+a"), "added", "it is still tinted by its first character");
});

test("a row's lines are cut at the line feed alone, so that a carriage return keeps each line tinted", () => {
  assert.deepEqual(
    diffLines("+a\r\n-b\r\n c").map((line) => line.tint),
    ["added", "removed", "plain"],
  );
  assert.equal(diffLines("+🟩 1 a\r")[0]?.text, "a\r", "the return stays the text's");
  assert.equal(diffLines("+🟩 1 a\u2028b").length, 1);
});

test("a created file's line is its number as the core padded it, then its text", () => {
  assert.deepEqual(numberedLine(" 7 const a = 1;"), { number: " 7", text: "const a = 1;" });
  assert.deepEqual(numberedLine("12   indented"), { number: "12", text: "  indented" });
  assert.deepEqual(numberedLine("3 "), { number: "3", text: "" }, "an empty line");
  assert.deepEqual(
    numberedLine("9 7 8"),
    { number: "9", text: "7 8" },
    "the text's own digits stay the text",
  );
  assert.equal(numberedLine("1 a\r").text, "a\r", "a return stays the text's");
  assert.equal(numberedLine("1 a\u2028b").text, "a\u2028b");
});

test("a line of another shape keeps all its words and no number", () => {
  for (const line of ["… +3 lines", "", "7", "7x", "x 7 a", "\u0667 x", " ", "no number"])
    assert.deepEqual(numberedLine(line), { number: "", text: line }, line);
});
