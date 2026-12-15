/** The search's match (design 4.2): a fold by code point that ignores case and accents, and the ranges and snippet it gives for a row on screen. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fold,
  highlights,
  matches,
  snippetAround,
} from "../../../desktop/pages/shell/search/match.ts";

const finds = (text: string, query: string): boolean => matches(fold(text), fold(query));

test("the match ignores case and accents, in either direction", () => {
  assert.equal(finds("La CITTÀ vecchia", "citta"), true);
  assert.equal(finds("la città", "CITTÀ"), true);
  assert.equal(finds("la citta", "città"), true);
  assert.equal(finds("Ünïcödé", "unicode"), true);
  assert.equal(finds("niente", "citta"), false);
});

test("an accent written as a base letter and a combining mark folds like the one-piece letter", () => {
  assert.equal(finds("città", "citta"), true);
  assert.equal(finds("la città", "città"), true);
});

test("a ß stays a ß: it finds itself and is not found by ss (accepted, C27's family)", () => {
  assert.equal(finds("Straße", "straße"), true);
  assert.equal(finds("Straße", "strasse"), false);
  assert.equal(finds("STRASSE", "straße"), false);
});

test("a dotted capital İ folds to an i, though its lowercase is two code points", () => {
  assert.equal("İ".toLowerCase().length, 2, "the premise: JavaScript's own lowercase lengthens it");
  assert.equal(fold("İstanbul"), "istanbul");
  assert.equal(finds("İstanbul", "istanbul"), true);
  assert.equal(finds("istanbul", "İSTANBUL"), true);
});

test("a Japanese text matches by its characters, and a kana with a mark folds to the plain kana (accepted, C27)", () => {
  assert.equal(finds("今日は東京に行きます", "東京"), true);
  assert.equal(finds("今日は東京に行きます", "大阪"), false);
  assert.equal(finds("ガイド", "かいと"), false, "a katakana is not a hiragana");
  assert.equal(finds("がいど", "かいと"), true, "the dakuten is a mark and goes");
});

test("an emoji is one code point of two units and is found whole", () => {
  assert.equal(finds("ok 👍 done", "👍"), true);
  assert.equal(finds("ok 👎 done", "👍"), false, "another emoji sharing the high unit is no match");
  assert.equal(finds("heart ❤️ here", "❤"), true, "the variation selector is a mark");
});

test("an empty query matches nothing, so that an empty field never lists every message", () => {
  assert.equal(matches(fold("anything"), fold("")), false);
});

test("the ranges of a match are in the original text, past the marks and letters the fold changed", () => {
  const text = "Una Città, la citta, İstanbul 👍";
  const ranges = highlights(text, "citta");
  assert.deepEqual(
    ranges.map(([from, to]) => text.slice(from, to)),
    ["Città", "citta"],
  );
  assert.deepEqual(
    highlights(text, "istanbul").map(([from, to]) => text.slice(from, to)),
    ["İstanbul"],
    "the lengthening capital is one letter of the original",
  );
  assert.deepEqual(
    highlights(text, "👍").map(([from, to]) => text.slice(from, to)),
    ["👍"],
  );
});

test("a mark after the last letter of a match is in its range, and an emoji's selector too", () => {
  const split = "città x";
  assert.deepEqual(
    highlights(split, "citta").map(([from, to]) => split.slice(from, to)),
    ["città"],
  );
  const heart = "a ❤️ b";
  assert.deepEqual(
    highlights(heart, "❤").map(([from, to]) => heart.slice(from, to)),
    ["❤️"],
  );
});

test("a partial Hangul syllable matches and its range takes the whole syllable (accepted, C27)", () => {
  assert.equal(finds("한국", "하"), true);
  assert.deepEqual(highlights("한국", "하"), [[0, 1]]);
});

test("every match is marked once, they do not overlap, and a text with none has no range", () => {
  assert.deepEqual(highlights("aaaa", "aa"), [
    [0, 2],
    [2, 4],
  ]);
  assert.deepEqual(highlights("nothing here", "zzz"), []);
  assert.deepEqual(highlights("anything", ""), []);
});

test("the snippet is a short line around the first match, cut with an ellipsis where the text goes on", () => {
  const long = `${"word ".repeat(80)}the NEEDLE here\nand a second line ${"tail ".repeat(80)}`;
  const snippet = snippetAround(long, "needle");
  assert.ok(snippet.startsWith("…") && snippet.endsWith("…"));
  assert.ok(snippet.length < 210, `${snippet.length}`);
  assert.ok(!snippet.includes("\n"));
  const [mark] = highlights(snippet, "needle");
  assert.ok(mark);
  assert.equal(snippet.slice(...mark), "NEEDLE");
  assert.equal(snippetAround("short needle", "needle"), "short needle");
});

test("a snippet never cuts an emoji in two, at its start or at its end", () => {
  const cut = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
  const bare = (snippet: string) => snippet.replace(/^…/, "").replace(/…$/, "");
  // The start would fall on the emoji's second unit.
  const text = `${"a".repeat(5)}👍${"x".repeat(39)}needle${"b".repeat(300)}`;
  const start = snippetAround(text, "needle");
  assert.ok(start.startsWith("…👍"), start.slice(0, 6));
  assert.ok(!cut.test(bare(start)));
  // The end would fall on the emoji's second unit.
  const wide = `${"a".repeat(40)}needle${"b".repeat(113)}👍${"c".repeat(50)}`;
  const end = snippetAround(wide, "needle");
  assert.ok(end.includes("👍"), "the emoji is whole");
  assert.ok(!cut.test(bare(end)));
});

test("a match at the very start or end of the text adds no ellipsis on that side", () => {
  assert.equal(snippetAround("needle and more", "needle"), "needle and more");
  assert.equal(snippetAround("more and needle", "needle"), "more and needle");
});

test("a long match is kept whole in its snippet", () => {
  const query = "x".repeat(300);
  const text = `before ${query} after`;
  const snippet = snippetAround(text, query);
  assert.ok(snippet.includes(query));
});
