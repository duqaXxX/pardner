/** Strings as Python treated them: its whitespace and its order, where JavaScript's differ. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import {
  blank,
  compareCodePoints,
  compareNames,
  cutLines,
  isSpace,
  PY_SPACE,
  shellQuote,
  sizeOver,
  sizeText,
  strip,
} from "../src/text.ts";

// Every character `str.isspace()` holds true for (CPython 3.12), and no other.
const PYTHON_SPACES = [
  0x9, 0xa, 0xb, 0xc, 0xd, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002,
  0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f,
  0x3000,
];

test("a text is cut of the white space at its ends as Python cuts it", () => {
  assert.equal(strip("  ok \n\t"), "ok");
  assert.equal(strip("a  b"), "a  b");
  assert.equal(strip(""), "");
  assert.equal(strip(" \n "), "");
  for (const code of PYTHON_SPACES) {
    const space = String.fromCodePoint(code);
    assert.equal(strip(`${space}ok${space}`), "ok", code.toString(16));
  }
  // White space to JavaScript's `trim` and not to Python.
  assert.equal(strip("﻿ok﻿"), "﻿ok﻿");
  // White space to neither.
  assert.equal(strip("​ok​"), "​ok​");
});

test("a text of white space alone is blank", () => {
  for (const text of ["", " ", "\n\t ", "\x1c\x85 　"]) assert.equal(blank(text), true);
  for (const text of ["a", " a ", "﻿", "​"]) assert.equal(blank(text), false);
});

test("the pattern and the test by code hold the same whitespace", () => {
  // One set, two readings of it: a pattern for the callers that split, a test for `strip`.
  const pattern = new RegExp(`^[${PY_SPACE}]$`);
  const spaces = new Set(PYTHON_SPACES);
  for (let code = 0; code <= 0xffff; code += 1) {
    assert.equal(isSpace(code), spaces.has(code), code.toString(16));
    assert.equal(pattern.test(String.fromCharCode(code)), spaces.has(code), code.toString(16));
  }
});

test("strings sort by code point where an array sort goes by UTF-16 unit", () => {
  const astral = "\u{1F600}"; // two units starting at D83D, before U+FFFD in UTF-16
  const bmp = "�";
  assert.ok(astral < bmp); // UTF-16 order puts the astral character first...
  assert.ok(compareCodePoints(astral, bmp) > 0); // ...and code point order puts it last
  assert.deepEqual([astral, bmp, "a", "B"].toSorted(compareCodePoints), ["B", "a", bmp, astral]);
  assert.equal(compareCodePoints("a", "ab"), -1);
  assert.equal(compareCodePoints("ab", "ab"), 0);
});

test("a word with a control character or a line break is quoted on one line and a shell reads it back whole", () => {
  for (const word of [
    "a\nb",
    "a\r\nb",
    "tab\there",
    "bell\x07x",
    "it's\nhere",
    "back\\slash\nx",
    "esc\x1b[31mx",
    "nel\u0085x",
    "sep\u2028x",
    "sep\u2029x",
  ]) {
    const quoted = shellQuote(word);
    assert.doesNotMatch(quoted, /[\p{Cc}\u2028\u2029]/u, JSON.stringify(word));
    const read = execFileSync("bash", ["-c", `printf %s ${quoted}`], { timeout: 10_000 });
    assert.equal(read.toString("utf8"), word, JSON.stringify(word));
  }
});

test("a word with no control character is quoted as before", () => {
  assert.equal(shellQuote("/work/project"), "/work/project");
  assert.equal(shellQuote("a b"), "'a b'");
  assert.equal(shellQuote("it's"), `'it'"'"'s'`);
  assert.equal(shellQuote(""), "''");
});

const numbered = (count: number) => Array.from({ length: count }, (_, i) => `line ${i}`);

test("a text within its room and its lines is not touched", () => {
  assert.equal(cutLines("", 10), "");
  assert.equal(cutLines("a\nb\n", 10, { lines: 3 }), "a\nb\n");
  assert.equal(cutLines("x".repeat(4000), 4000), "x".repeat(4000));
  assert.equal(cutLines(numbered(30).join("\n"), 4000, { lines: 30 }), numbered(30).join("\n"));
});

test("a text past its lines or its room keeps its first whole lines and says how many went", () => {
  const rows = numbered(31);
  assert.equal(
    cutLines(rows.join("\n"), 4000, { lines: 30 }),
    `${rows.slice(0, 30).join("\n")}\n… +1 line`,
  );
  const three = ["a", "b", "c"].map((char) => char.repeat(10)).join("\n");
  assert.equal(cutLines(three, 25), `${"a".repeat(10)}\n… +2 lines`);
});

test("a first line past the room is cut with …, and counts only the whole lines left out", () => {
  assert.equal(cutLines("x".repeat(4001), 4000), `${"x".repeat(3999)}…`);
  const cut = cutLines(`${"a".repeat(100)}\nb\nc`, 40);
  assert.match(cut, /^a+…\n… \+2 lines$/);
  assert.equal(cut.length, 40);
});

test("keeping the end, a long text keeps its first line, the count and its last lines", () => {
  const rows = ["Exit code 1", ...numbered(60), "error: the last line"];
  const kept = cutLines(rows.join("\n"), 4000, { lines: 30, keepEnd: true }).split("\n");
  assert.deepEqual(kept, ["Exit code 1", "… +32 lines", ...rows.slice(-29)]);
  const narrow = cutLines(rows.join("\n"), 60, { keepEnd: true });
  assert.ok(narrow.length <= 60, narrow);
  assert.match(narrow, /^Exit code 1\n… \+\d+ lines\n[\s\S]*error: the last line$/);
});

test("keeping the end, a last line past the room keeps its end", () => {
  const cut = cutLines(`Exit code 1\nmiddle\n${"z".repeat(200)} FAILED`, 60, { keepEnd: true });
  assert.ok(cut.length <= 60, cut);
  assert.match(cut, /^Exit code 1\n… \+1 line\n…z+ FAILED$/);
  const two = cutLines(`Exit code 1\n${"z".repeat(200)} FAILED`, 60, { keepEnd: true });
  assert.ok(two.length <= 60, two);
  assert.match(two, /^Exit code 1\n…z+ FAILED$/, "no whole line is left out: no count");
});

test("keeping the end, two long lines share the room, and a single line keeps its head", () => {
  const cut = cutLines(`${"h".repeat(200)}\n${"t".repeat(200)}`, 60, { keepEnd: true });
  assert.ok(cut.length <= 60, cut);
  assert.match(cut, /^h+…\n…t+$/);
  assert.equal(cutLines("x".repeat(100), 10, { keepEnd: true }), `${"x".repeat(9)}…`);
});

test("keeping the end, a long first line leaves half the room to the end and takes what that leaves", () => {
  const first = "h".repeat(200);
  const rest = ["one", "two", "three", "four", "five", "six", "boom"];
  const cut = cutLines([first, ...rest].join("\n"), 60, { keepEnd: true });
  assert.equal(cut, `${"h".repeat(29)}…\n… +3 lines\nfour\nfive\nsix\nboom`);
  // What follows fits whole once the first line is cut: no line goes.
  assert.equal(
    cutLines(`${first}\nmid\nboom`, 60, { keepEnd: true }),
    `${"h".repeat(50)}…\nmid\nboom`,
  );
  const rows = [`Exit code 1 ${"h".repeat(3900)}`, ...numbered(40), "error: the last line"];
  const kept = cutLines(rows.join("\n"), 4000, { lines: 30, keepEnd: true }).split("\n");
  assert.deepEqual(kept.slice(1), ["… +12 lines", ...rows.slice(-29)]);
  assert.ok(kept.join("\n").length <= 4000);
});

test("a cut between characters never splits a pair, from either end", () => {
  for (let room = 5; room < 40; room += 1) {
    const head = cutLines("😀".repeat(50), room);
    const ends = cutLines(`a\n${"😀".repeat(50)}`, room, { keepEnd: true });
    for (const cut of [head, ends]) assert.ok(cut.isWellFormed(), `${room}: ${cut}`);
  }
});

test("a text of a million lines is cut inside a second, from its head and keeping its end", () => {
  const big = numbered(1_000_000).join("\n");
  const started = performance.now();
  cutLines(big, 4000, { lines: 30 });
  cutLines(big, 4000, { lines: 30, keepEnd: true });
  cutLines("y".repeat(5_000_000), 4000, { keepEnd: true });
  assert.ok(performance.now() - started < 3000);
});

test("cutLines keeping the end gives the first line the room the last lines leave", () => {
  const two = cutLines(`${"x".repeat(3990)}\nerror: a short end`, 4000, { keepEnd: true });
  assert.ok(two.length > 3900 && two.length <= 4000);
  assert.ok(two.endsWith("\nerror: a short end"));
  const many = ["x".repeat(2500), ...Array.from({ length: 40 }, (_, i) => `l${i}`)].join("\n");
  assert.ok(cutLines(many, 4000, { lines: 30, keepEnd: true }).startsWith(`${"x".repeat(2500)}\n`));
});

test("names are in order with their numbers as numbers", () => {
  const names = ["mac10", "beta", "mac2", "Alpha", "mac", "mac1", "", "\u00e9t\u00e9"];
  assert.deepEqual(names.sort(compareNames), [
    "",
    "Alpha",
    "beta",
    "\u00e9t\u00e9",
    "mac",
    "mac1",
    "mac2",
    "mac10",
  ]);
  // A leading zero is no difference, nor is the decomposed form of a letter: a list breaks the tie by its own id.
  assert.equal(compareNames("mac02", "mac2"), 0);
  assert.equal(compareNames("\u00e9", "e\u0301"), 0);
});

test("a size reads in megabytes of 1,048,576 bytes with at most one decimal, in bytes under one", () => {
  assert.equal(sizeText(300), "300 bytes");
  assert.equal(sizeText(1_048_575), "1,048,575 bytes");
  assert.equal(sizeText(1_048_576), "1 MB");
  assert.equal(sizeText(7_500_000), "7.2 MB");
  assert.equal(sizeText(31_457_280), "30 MB");
  assert.equal(sizeText(104_857_584), "100 MB");
});

test("a size over its limit never reads as the limit does: equal words give both in bytes", () => {
  assert.deepEqual(sizeOver(8_000_000, 7_500_000), { size: "7.6 MB", limit: "7.2 MB" });
  assert.deepEqual(sizeOver(104_857_601, 104_857_600), {
    size: "104,857,601 bytes",
    limit: "104,857,600 bytes",
  });
});
