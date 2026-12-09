/**
 * `testTheMarksTheWriterEmitsAreTheMarksTheReaderReturns` of Swift's `ComposerMarkdownTests` through the field's own reader:
 * texts of two to four runs, from the same pieces and marks and the same generator and seed, are written by the writer, read by
 * `parse` and written again. The text must come back, each character must keep its marks (by the test's allowance for blanks and
 * punctuation), and a model that comes back whole writes the same Markdown. U5a ran the sample against the message view's reader
 * alone; this one runs the converter on top of it. Every two-run text, then 20,000 of three and 20,000 of four.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  block,
  doc,
  type Marks,
  run,
  textOf,
} from "../../../../desktop/pages/composer/field/model.ts";
import { parse } from "../../../../desktop/pages/composer/field/parse.ts";
import { serialize } from "../../../../desktop/pages/composer/field/serialize.ts";
import { lcg } from "./rig.ts";

const PIECES = [
  "a",
  "ab",
  "7",
  ".",
  "(",
  "!",
  "$",
  "+",
  "«",
  "—",
  "。",
  "€",
  "→",
  "©",
  "😀",
  "👨‍👩‍👧",
  " ",
  "\t",
  " ",
  "　",
  " ",
];
const MARKS: Marks[] = [{}, { strong: true }, { em: true }, { strike: true }, { code: true }];

const key = (m: Marks): string =>
  [
    m.strong ? "strong" : "",
    m.em ? "emphasis" : "",
    m.code ? "code" : "",
    m.strike ? "strike" : "",
  ].join(",");

// The test's own classes: a blank (space, tab, Zs), a letter (alphanumerics, a symbol outside ASCII, U+2028).
const blankT = (s: string): boolean =>
  [...s].every((c) => c === " " || c === "\t" || /\p{Zs}/u.test(c));
const letterT = (cp: number): boolean => {
  const c = String.fromCodePoint(cp);
  return /[\p{L}\p{M}\p{N}]/u.test(c) || (cp > 127 && /\p{S}/u.test(c)) || cp === 0x2028;
};
const whitespace = (cp: number): boolean => cp === 9 || /\p{Zs}/u.test(String.fromCodePoint(cp));

const perUnit = (runs: readonly { text: string; marks: Marks }[]): string[] =>
  runs.flatMap((r) => Array.from({ length: r.text.length }, () => key(r.marks)));

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });
type Spec = readonly (readonly [string, Marks])[];

const one = (runs: Spec) =>
  doc([
    block(
      "p",
      runs.map(([t, m]) => run(t, m)),
    ),
  ]);

/** The failure of one text, "" when it holds, and whether the text is one the oracle checks. */
function check(runs: Spec): { checked: boolean; failure: string } {
  const text = runs.map((r) => r[0]).join("");
  const chars = Array.from(graphemes.segment(text), (x) => x.segment);
  const first = chars[0];
  const last = chars[chars.length - 1];
  if (first === undefined || last === undefined || blankT(first) || blankT(last))
    return { checked: false, failure: "" };
  // Only a text that reads back as it was, plain, is one the oracle checks (Swift's own guard).
  const typed = parse(serialize(one([[text, {}]])));
  if (typed.blocks.length !== 1 || textOf(typed.blocks[0] as never) !== text)
    return { checked: false, failure: "" };
  const model = one(runs);
  const markdown = serialize(model);
  const got = parse(markdown);
  const read = got.blocks[0];
  const gotText = got.blocks.map(textOf).join("\n");
  if (gotText !== text || got.blocks.length !== 1 || read === undefined) {
    // The message view's reader writes a hidden code point of a code span as a number: a display change, not a reading.
    if (runs.some(([t, m]) => m.code && t.includes("‍"))) return { checked: false, failure: "" };
    return { checked: true, failure: `TEXT ${JSON.stringify(markdown)}` };
  }
  const want = perUnit(model.blocks[0]?.runs ?? []);
  const have = perUnit(read.runs);
  const scalars = [...text].map((c) => c.codePointAt(0) as number);
  let unit = 0;
  for (let i = 0; i < scalars.length; i++) {
    const s = scalars[i] as number;
    const u = unit;
    unit += s > 0xffff ? 2 : 1;
    if (have[u] === want[u] || whitespace(s)) continue;
    const beside =
      (i > 0 && letterT(scalars[i - 1] as number)) ||
      (i + 1 < scalars.length && letterT(scalars[i + 1] as number));
    if (letterT(s) || !beside) {
      return {
        checked: true,
        failure: `MARKS ${JSON.stringify(markdown)} for ${JSON.stringify(runs)}`,
      };
    }
  }
  // A model that came back whole writes the same Markdown again.
  if (have.every((k, u) => k === want[u]) && serialize(got) !== markdown)
    return { checked: true, failure: `AGAIN ${JSON.stringify(markdown)}` };
  return { checked: true, failure: "" };
}

test("the marks the writer emits are the marks the field's reader returns, over 51,000 seeded texts", () => {
  const failures: string[] = [];
  let checked = 0;
  const note = (runs: Spec): void => {
    const result = check(runs);
    if (result.checked) checked++;
    if (result.failure) failures.push(result.failure);
  };
  // Every text of two runs.
  const all: (readonly [string, Marks])[] = PIECES.flatMap((p) =>
    MARKS.map((m) => [p, m] as const),
  );
  for (const a of all) for (const b of all) note([a, b]);
  const next = lcg(20261127n);
  const pick = (): readonly [string, Marks] => [
    PIECES[next(PIECES.length)] as string,
    MARKS[next(MARKS.length)] as Marks,
  ];
  for (const runsIn of [3, 4])
    for (let k = 0; k < 20000; k++) note(Array.from({ length: runsIn }, pick));
  assert.deepEqual(failures.slice(0, 10), []);
  assert.ok(checked > 25000, `only ${checked} of 51,025 texts were checked`);
});
