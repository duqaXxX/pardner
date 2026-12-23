/**
 * `blank` of `source-scan.ts`, which the checks of the sources read through: a comment, a string and a regular expression are blanked,
 * and the code stays as written. The slash is the hard part: it is a division, a regular expression or JSX, and the scan has no parser to
 * tell them, so each reading it takes is pinned here with a comment after it that must still be blanked, and code that must still show.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { blank } from "./source-scan.ts";

/** `source` followed by a comment and a line of code: the comment must be blanked and the line must show, whatever came before. */
function scanned(source: string): string {
  const out = blank(`${source}\n// NOTE\nconst after = 1;\n`);
  assert.doesNotMatch(out, /NOTE/, `the comment after ${JSON.stringify(source)} is blanked`);
  assert.match(out, /const after = 1;/, `the code after ${JSON.stringify(source)} shows`);
  return out;
}

test("a closing tag after a brace, and a self-closing tag after a brace, are JSX: the code and the comments after them are read as such", () => {
  scanned("const a = <p>{x}</p>;");
  scanned("const a = <Foo a={1}/>;");
  scanned("const a = <Foo a={1} />;");
  scanned("const a = <Foo>{() => 1}</Foo>;");
});

test("a regular expression that starts with a `>` is a regular expression, not a self-closing tag", () => {
  const out = scanned("function f() {\n  return />/;\n}");
  assert.match(out, /return \/ \/;/, "its inside is blanked");
});

test("a regular expression after a `>` or an arrow is a regular expression: its inside is blanked, and the line goes on", () => {
  assert.match(scanned("const m = a > /process/.exec(b);"), /a > \/ {7}\/\.exec\(b\);/);
  assert.match(scanned("const f = (x) => /require/;"), /=> \/ {7}\/;/);
});

test("a division is a division: a slash after a name or a number, with a `>` between two of them", () => {
  assert.match(scanned("const q = a / b > c / d;"), /a \/ b > c \/ d;/);
  assert.match(scanned("const q = 10 / 2 > 1 / 3;"), /10 \/ 2 > 1 \/ 3;/);
});

test("a string that holds a closing tag is blanked whole, and a template's expression is code", () => {
  assert.match(scanned('const s = "</p>";'), /const s = " {4}";/);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the source under test holds a template
  assert.match(scanned("const t = `</p>${a / b}`;"), /`\s*\$\{a \/ b\}`/);
});

// A known limit, not a wanted reading: a `<` before a slash is taken for the start of a tag, so `a < /x/.test(b)` (a comparison with
// a regular expression, which no source of this project writes) is read as code and the regular expression is not blanked.
test("a regular expression right after a `<` is read as code (known limit)", () => {
  const out = scanned("const t = a < /process/.test(b);");
  assert.match(out, /a < \/process\/\.test\(b\);/);
});
