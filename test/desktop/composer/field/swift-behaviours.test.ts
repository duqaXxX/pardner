/**
 * What the macOS text field of the app's design does where only the platform decides, measured on macOS 27 on 2026-12-09 and kept as data:
 *   - `fixtures/appkit-word-deletes.json`: NSTextView's `deleteWordBackward` and `deleteWordForward` on 41 texts, at every
 *     grapheme boundary: [text, [[caret, "B" or "F", deleted from, deleted to]]]. A text view in a scratch program.
 *   - `fixtures/foundation-link-addresses.json`: what `ComposerFormat.address` (the removed app's lines, compiled alone) gives for
 *     87 typed addresses, the absolute string of the URL or null.
 *   - `fixtures/foundation-paragraph-separators.json`: what `paragraphRange`, the removed app's paragraph split and a paste into NSTextView
 *     do with eight line separators; `fixtures/foundation-link-absolute-strings.json`: `URL(string:)?.absoluteString` of raw addresses.
 *   - `fixtures/swift-writer.json`: the removed app's writer (its own lines, compiled alone, run on
 *     an attributed string built from each model) for 6 named models and 140 generated ones: [name, paragraphs, Markdown].
 * The two-kind joins and the marks on line ends are read from that app's source,
 * with NSTextView's attributes for a line end and for a join measured in the same scratch program.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  type Block,
  block,
  doc,
  type Marks,
  nextWord,
  prevWord,
  run,
} from "../../../../app/pages/composer/field/model.ts";
import * as ops from "../../../../app/pages/composer/field/ops.ts";
import { serialize } from "../../../../app/pages/composer/field/serialize.ts";
import { parse } from "../../../../app/pages/shared/markdown/parse.ts";
import { emptyState, field, md, range, STRONG, state, string } from "./rig.ts";

const fixture = <T>(name: string): T =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")) as T;

// ---- word boundaries

/** The cases where NSTextView and `Intl.Segmenter` part: backwards over a smiley takes the word before it, and a caret inside a CJK word or a number. */
const WORDS_APPKIT_DIFFERS = new Set([
  '["日本語のテスト です",1,"F"]',
  '["x 😀 y",4,"B"]',
  '["x 😀 y",5,"B"]',
  '["3.14 pi 1,000 x",2,"B"]',
  '["x😀😀y z",3,"B"]',
  '["x😀😀y z",5,"B"]',
  '["a 😀",4,"B"]',
  '["a😀",3,"B"]',
  '["😀😀",4,"B"]',
  '["a 😀 b",4,"B"]',
  '["a 😀 b",5,"B"]',
  '["ab 😀",5,"B"]',
  '["a 😀😀",4,"B"]',
  '["a 😀😀",6,"B"]',
  '["😀 😀",5,"B"]',
]);

test("the fallback word delete takes the range NSTextView takes, but for the cases kept in a list", () => {
  const data = fixture<[string, [number, "B" | "F", number, number][]][]>(
    "appkit-word-deletes.json",
  );
  let cases = 0;
  const parted: string[] = [];
  for (const [text, rows] of data) {
    for (const [at, dir, from, to] of rows) {
      cases++;
      const got = dir === "B" ? [prevWord(text, at), at] : [at, nextWord(text, at)];
      if (got[0] !== from || got[1] !== to) parted.push(JSON.stringify([text, at, dir]));
    }
  }
  assert.ok(cases > 500, `${cases} cases`);
  assert.deepEqual(new Set(parted), WORDS_APPKIT_DIFFERS);
});

test("a delete by word through the field uses the same boundaries: a symbol is a word, punctuation is skipped", () => {
  const st = (text: string, at: number) => range(state(field([[null, [[text]]]])), at);
  assert.equal(string(ops.deleteBackward(st("hello, world", 7), "word")), "world");
  assert.equal(string(ops.deleteBackward(st("a €5 b", 3), "word")), "a 5 b");
  assert.equal(string(ops.deleteForward(st("a  b", 1), "word")), "a");
  assert.equal(string(ops.deleteForward(st("x 😀 y", 1), "word")), "x y");
});

// ---- two-kind joins

/** The paragraph's block is the one on its first character (`block(in:at:)`), its line end when empty: a join keeps each character's own. */
test("a line end deleted between two kinds of line gives the joined line the kind of its first character", () => {
  const join = (a: Block["type"], aText: string, b: Block["type"], bText: string, more = true) => {
    const blocks = [[a, [[aText]]], [b, [[bText]]], ...(more ? [[null, [["tail"]]]] : [])] as never;
    const st = range(state(field(blocks)), aText.length);
    return ops.deleteForward(st).doc.blocks.map((x) => x.type);
  };
  assert.deepEqual(join("bullet", "a", "h1", "b"), ["bullet", "p"]);
  assert.deepEqual(join("bullet", "", "h1", "bc"), ["h1", "p"]);
  assert.deepEqual(join("bullet", "a", "h1", ""), ["bullet", "p"]);
  assert.deepEqual(join("bullet", "", "h1", ""), ["h1", "p"]);
  assert.deepEqual(join("bullet", "", "h1", "", false), ["bullet"]);
  assert.deepEqual(join("quote", "ab", "code", "cd", false), ["quote"]);
});

test("a selection across two kinds leaves the kind of the first character that is left", () => {
  const start = state(
    field([
      ["bullet", [["ab"]]],
      ["h1", [["cd"]]],
      [null, [["ef"]]],
    ]),
  );
  const types = (st: { doc: { blocks: readonly Block[] } }) => st.doc.blocks.map((x) => x.type);
  // From inside the first line to inside the second: text of the first is left.
  assert.deepEqual(types(ops.deleteBackward(range(start, 1, 3))), ["bullet", "p"]);
  // From the first line's start: only the second line's text is left.
  assert.deepEqual(types(ops.deleteBackward(range(start, 0, 4))), ["h1", "p"]);
  // Through the second line's end: the line end that stays is the second's.
  assert.deepEqual(types(ops.deleteBackward(range(start, 0, 5))), ["h1", "p"]);
  // Through all the text of the last line, the document's end: no character is left, and the first kind stays.
  const tail = range(
    state(
      field([
        ["bullet", [["ab"]]],
        ["h1", [["cd"]]],
      ]),
    ),
    0,
    5,
  );
  assert.deepEqual(types(ops.deleteBackward(tail)), ["bullet"]);
});

test("what joins two kinds is written by the kind of the joined line, however it was joined", () => {
  const st = ops.deleteBackward(
    range(
      state(
        field([
          ["bullet", [["a"]]],
          ["h1", [["b"]]],
        ]),
      ),
      2,
    ),
  );
  assert.equal(md(st), "- ab");
});

// ---- marks on line ends

/**
 * The toggle asks about all of the selection's range, which holds the line ends between its lines, and a line end carries
 * the typing attributes of the moment it was typed or pasted. Typed straight through, a line end has the marks of the text before
 * it, which the model's characters alone give; a line end typed with a mark toggled off just before is the case the model does not
 * keep (see the report of U5a).
 */
test("a mark typed through a line end is on both lines, and one tool takes it off both", () => {
  let st = ops.toggleMark(emptyState(), "strong");
  st = ops.insertText(st, "one");
  st = ops.insertText(ops.newline(st), "two");
  assert.equal(md(st), "**one**\n**two**");
  const off = ops.toggleMark(ops.selectAll(st), "strong");
  assert.equal(md(off), "one\ntwo");
  assert.equal(md(ops.toggleMark(ops.selectAll(off), "strong")), "**one**\n**two**");
});

test("a mark on one line of a selection that crosses two makes the tool add it to both", () => {
  const st = ops.selectAll(
    state(
      field([
        [null, [["one", STRONG]]],
        [null, [["two"]]],
      ]),
    ),
  );
  assert.equal(md(ops.toggleMark(st, "strong")), "**one**\n**two**");
});

test("the line end between two lines is no character of the model: the empty line between bold lines has no mark of its own", () => {
  const st = ops.selectAll(
    state(
      field([
        [null, [["a", STRONG]]],
        [null, []],
        [null, [["b", STRONG]]],
      ]),
    ),
  );
  assert.equal(md(ops.toggleMark(st, "strong")), "a\n\nb");
});

// ---- the writer against the recorded one

interface FixtureRun {
  text: string;
  strong?: boolean;
  em?: boolean;
  strike?: boolean;
  code?: boolean;
  link?: string;
  /** Swift's fixture still says which runs were its chips: the page has none, so the run is plain text (a U+FFFC is a character like another). */
  atom?: boolean;
}

function modelOf(paragraphs: { type: Block["type"]; runs: FixtureRun[] }[]) {
  return doc(
    paragraphs.map((p) =>
      block(
        p.type,
        p.runs.map((r) => {
          const marks: Marks = {
            ...(r.strong && { strong: true as const }),
            ...(r.em && { em: true as const }),
            ...(r.strike && { strike: true as const }),
            ...(r.code && { code: true as const }),
            ...(r.link && { link: r.link }),
          };
          return run(r.text, marks);
        }),
      ),
    ),
  );
}

const WRITER =
  fixture<[string | null, { type: Block["type"]; runs: FixtureRun[] }[], string][]>(
    "swift-writer.json",
  );

test("the writer gives the Markdown of Swift's writer for the named models and 140 generated ones", () => {
  assert.ok(WRITER.length >= 140, `${WRITER.length} models`);
  for (const [name, paragraphs, markdown] of WRITER) {
    assert.equal(serialize(modelOf(paragraphs)), markdown, name ?? JSON.stringify(paragraphs));
  }
});

/**
 * Probe C found 65 of 100,000 fuzz steps whose Markdown the reader reads with other marks (a strike or bold around a code span or a
 * chip, next to a symbol) and could not tell whether the recorded writer writes them too. It does: the named models above are
 * written by its lines as the port writes them, and the reader loses the mark. Such a
 * draft comes back as typed text; the writer is the same and nothing is to change in it.
 */
test("a struck code span after an emoji is written as Swift writes it, and the reader does not read the strike", () => {
  const named = WRITER.filter(([name]) => name !== null);
  const [, paragraphs, markdown] = named[0] as (typeof WRITER)[number];
  assert.equal(serialize(modelOf(paragraphs)), "x😀~~`helloa`~~");
  assert.equal(markdown, "x😀~~`helloa`~~");
  const read = parse(markdown);
  const inlines =
    read.type === "read" && read.pieces[0]?.body.type === "paragraph"
      ? read.pieces[0].body.inlines
      : [];
  assert.equal(
    inlines.some((x) => x.strike),
    false,
  );
});

test("a U+FFFC run, bold or struck, beside a symbol is written as Swift wrote it, with its own text", () => {
  for (const [name, expected] of [
    ["a chip, then a struck bold chip", "￼~~**￼**~~"],
    ["a bold chip between two symbols", "€**￼**€"],
  ] as const) {
    const row = WRITER.find(([n]) => n === name) as (typeof WRITER)[number];
    assert.equal(serialize(modelOf(row[1])), expected, name);
    assert.equal(row[2], expected, name);
  }
});

// ---- link addresses

test("a link address is what Foundation's `URL(string:)` gives for it, for the 85 typed addresses measured", () => {
  const rows = fixture<[string, string | null][]>("foundation-link-addresses.json");
  assert.ok(rows.length >= 80);
  for (const [typed, expected] of rows)
    assert.equal(ops.linkAddress(typed), expected, JSON.stringify(typed));
});

test("two addresses Swift takes and the field does not: a port past 65535, and a zero-width space it keeps out", () => {
  assert.equal(ops.linkAddress("http://a.com:99999"), null);
  assert.equal(ops.linkAddress("https://a.com/​"), "https://a.com/%E2%80%8B");
});

// ---- paragraph separators in typed or pasted text

test("typed or pasted text starts a block on the separators Swift's paragraphs split on, and keeps the others in the block", () => {
  const f = fixture<{ rows: [string, number, number, string][] }>(
    "foundation-paragraph-separators.json",
  );
  const sep: Record<string, string> = {
    LF: "\n",
    CR: "\r",
    CRLF: "\r\n",
    VT: "\u000B",
    FF: "\u000C",
    NEL: "\u0085",
    LS: "\u2028",
    PS: "\u2029",
  };
  assert.equal(f.rows.length, 8);
  for (const [name, , swiftParagraphs, stored] of f.rows) {
    const text = `a${sep[name]}b`;
    // NSTextView keeps what is pasted as it is, so the count of paragraphs is the one of the text.
    assert.equal(
      stored,
      [...text]
        .map((c) => (c.codePointAt(0) as number).toString(16).toUpperCase().padStart(4, "0"))
        .join(" "),
      name,
    );
    const blocks = ops.insertText(emptyState(), text).doc.blocks;
    // A carriage return cannot stay in a run of the model; Markdown reads it as a line end, so it starts a block (CR alone: the recorded writer keeps it in one).
    const expected = name === "CR" ? 2 : swiftParagraphs;
    assert.equal(blocks.length, expected, name);
    if (expected === 1) assert.equal(string(ops.insertText(emptyState(), text)), text, name);
  }
});

// ---- link addresses written by the writer

test("a link's address is written as Swift's `absoluteString` writes it, and what is already encoded stays", () => {
  const f = fixture<{ rows: [string, string][] }>("foundation-link-absolute-strings.json");
  for (const [raw, expected] of f.rows) {
    const written = serialize(field([[null, [["x", { link: raw }]]]]));
    assert.equal(written, `[x](${expected.replaceAll(")", "%29")})`, JSON.stringify(raw));
  }
  for (const [, out] of fixture<[string, string | null][]>("foundation-link-addresses.json")) {
    if (out === null) continue;
    assert.equal(
      serialize(field([[null, [["x", { link: out }]]]])),
      `[x](${out.replaceAll(")", "%29")})`,
      out,
    );
  }
});
