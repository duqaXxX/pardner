/**
 * What the field's own files (`desktop/pages/composer/field/`) may not contain, read off the text as `test/desktop/sources.test.ts`
 * does for the whole tree (4.1, layer 1): no HTML made from a string, no way to write a `style` (the content policy has
 * `style-src 'self'`; the look is classes of `field.css`), and no `execCommand` (the model is the source of truth, plan 12.6). The
 * tree's rule names `innerHTML`, `outerHTML`, `insertAdjacentHTML` and `document.write`; the field's adds `insertHTML`, the
 * parsers and the style writers. Comments are blanked first: a comment may name what the code must not use.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { blank } from "../../../support/source-scan.ts";

const FIELD = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "..",
  "desktop",
  "pages",
  "composer",
  "field",
);

const FORBIDDEN: readonly RegExp[] = [
  /innerHTML/i,
  /outerHTML/i,
  /insertAdjacentHTML/i,
  /insertHTML/i,
  /document\s*\.\s*write(?:ln)?\b/,
  /\bexecCommand\b/,
  /\bDOMParser\b/,
  /createContextualFragment/,
  /setHTML(?:Unsafe)?\b/,
  /srcdoc/i,
  /\.style\b/,
  /\bcssText\b/,
  /setProperty\s*\(/,
  /setAttribute\s*\(\s*["'`]style["'`]/i,
  /\beval\b/,
  /\bFunction\s*\(/,
  // A computed name reaches any of the above.
  /\[\s*["'`](?:inner|outer)["'`]\s*\+/,
];

/** What the text of `source` uses that the field may not, one entry for each pattern found. */
function refused(path: string, source: string): string[] {
  const text = path.endsWith(".css")
    ? source.replace(/\/\*[\s\S]*?\*\//g, " ")
    : blank(source, { keepText: true });
  const found = FORBIDDEN.filter((word) => word.test(text)).map(String);
  // A style written in a stylesheet is the point; a `style` attribute or a `style` property in a script is not.
  if (/\.(?:tsx?|jsx?)$/.test(path) && /\bstyle\s*[:=]/.test(blank(source)))
    found.push("a style key");
  return found;
}

const files = readdirSync(FIELD).filter((name) => /\.(?:ts|tsx|css)$/.test(name));

test("the folder holds the files this unit makes, so the scan below reads something", () => {
  for (const name of ["model.ts", "parse.ts", "render.ts", "selection.ts", "field.css"])
    assert.ok(files.includes(name), name);
});

test("what makes HTML from a string, writes a style or runs a command of the engine is refused", () => {
  for (const source of [
    "el.innerHTML = text;",
    "el.outerHTML = text;",
    'el.insertAdjacentHTML("beforeend", text);',
    'document.execCommand("insertHTML", false, text);',
    "document.write(text);",
    "new DOMParser().parseFromString(text, 'text/html');",
    "range.createContextualFragment(text);",
    "el.setHTMLUnsafe(text);",
    "el.style.color = 'red';",
    'el.setAttribute("style", "color: red");',
    "el.style.setProperty('color', 'red');",
    "el.cssText = 'color: red';",
    "const el = { style: 1 };",
    'el["inner" + "HTML"] = text;',
  ])
    assert.ok(refused("a.ts", source).length > 0, source);
});

test("what the renderer does is not refused", () => {
  const source = [
    "// innerHTML is never used: this comment names it",
    'const el = document.createElement("div");',
    'el.setAttribute("href", address);',
    "el.append(document.createTextNode(text));",
    'el.classList.toggle("unmarked", on);',
    'const label = "a style of its own";',
  ].join("\n");
  assert.deepEqual(refused("a.ts", source), []);
  assert.deepEqual(refused("a.css", "/* style */ .pd-field li.unmarked { list-style: none; }"), []);
});

test("no file of the field makes HTML from a string, writes a style or runs a command of the engine", () => {
  const found = files.flatMap((name) =>
    refused(name, readFileSync(join(FIELD, name), "utf8")).map((what) => `${name}: ${what}`),
  );
  assert.deepEqual(found, []);
});
