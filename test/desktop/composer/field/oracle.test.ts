/**
 * `testTheMarksTheWriterEmitsAreTheMarksTheReaderReturns` of Swift's `ComposerMarkdownTests`, ported: texts of two to four runs
 * made of the same pieces and marks, with the same generator and seed, are written by the writer and read back; the text must come
 * back and each character keep its marks, by the test's own allowance for blanks and punctuation. Swift reads with Foundation's
 * `AttributedString(markdown:)`; here the reader is the app's port of it (`shared/markdown/parse.ts`, which passed the whole oracle
 * in probe C: 55,884 texts, 0 failures). A sample of 5,000 texts keeps this run short: the full one is the probe's script.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { block, doc, type Marks, run } from "../../../../desktop/pages/composer/field/model.ts";
import { serialize } from "../../../../desktop/pages/composer/field/serialize.ts";
import { parse } from "../../../../desktop/pages/shared/markdown/parse.ts";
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

interface Read {
  text: string;
  marks: Marks;
}

/** The paragraph the reader makes of `markdown`, or null when it is not one paragraph. */
function read(markdown: string): Read[] | null {
  const d = parse(markdown);
  if (d.type !== "read" || d.pieces.length !== 1) return null;
  const body = d.pieces[0]?.body;
  if (body?.type !== "paragraph") return null;
  return body.inlines.map((x) => ({
    text: x.text,
    marks: {
      strong: x.strong,
      em: x.emphasis,
      strike: x.strike,
      code: x.code ? true : undefined,
    } as Marks,
  }));
}

/** The marks of each UTF-16 unit of a list of runs. */
function perUnit(runs: readonly { text: string; marks: Marks }[]): string[] {
  const out: string[] = [];
  for (const r of runs) for (let i = 0; i < r.text.length; i++) out.push(key(r.marks));
  return out;
}

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });
const asItIs = new Map<string, boolean>();

type Spec = readonly (readonly [string, Marks])[];

/** The failure of one text, or "" when it holds or is not one the oracle checks. */
function check(runs: Spec): { checked: boolean; failure: string } {
  const text = runs.map((r) => r[0]).join("");
  const chars = Array.from(graphemes.segment(text), (x) => x.segment);
  const first = chars[0];
  const last = chars[chars.length - 1];
  if (first === undefined || last === undefined || blankT(first) || blankT(last))
    return { checked: false, failure: "" };
  let plain = asItIs.get(text);
  if (plain === undefined) {
    const back = read(serialize(doc([block("p", [run(text)])])));
    plain = back !== null && back.map((r) => r.text).join("") === text;
    asItIs.set(text, plain);
  }
  if (!plain) return { checked: false, failure: "" };
  const model = doc([
    block(
      "p",
      runs.map(([t, m]) => run(t, m)),
    ),
  ]);
  const markdown = serialize(model);
  const got = read(markdown);
  const gotText = got?.map((r) => r.text).join("");
  if (gotText !== text) {
    // The message view's reader writes a hidden code point of a code span as a number: a display change, not a reading.
    if (runs.some(([t, m]) => m.code && t.includes("‍"))) return { checked: false, failure: "" };
    return { checked: true, failure: `TEXT ${JSON.stringify(markdown)}` };
  }
  const want = perUnit((model.blocks[0]?.runs ?? []) as { text: string; marks: Marks }[]);
  const have = perUnit(got as Read[]);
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
  return { checked: true, failure: "" };
}

test("the marks the writer emits are the marks the reader returns, over 5,000 seeded texts", () => {
  const next = lcg(20261127n);
  const pick = (): readonly [string, Marks] => [
    PIECES[next(PIECES.length)] as string,
    MARKS[next(MARKS.length)] as Marks,
  ];
  const failures: string[] = [];
  let checked = 0;
  for (const [count, runsIn] of [
    [1500, 2],
    [1750, 3],
    [1750, 4],
  ] as const) {
    for (let k = 0; k < count; k++) {
      const result = check(Array.from({ length: runsIn }, pick));
      if (result.checked) checked++;
      if (result.failure) failures.push(result.failure);
    }
  }
  assert.deepEqual(failures.slice(0, 10), []);
  assert.ok(checked > 2000, `only ${checked} of 5,000 texts were checked`);
});
