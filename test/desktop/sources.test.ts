/**
 * What the desktop app's sources may not contain, read off the files as text, as
 * `test/imports.test.ts` does for the layers. Three rules of the design
 * (`actions/plans/2026-12-06-electron-transition-design.md`):
 *
 * - 3.4: a page imports and names nothing of Electron or Node, and uses none of the three features
 *   that WebKit lacks before Safari 27 or 26.2, so that the pages keep running in a `WKWebView`;
 * - 4.1, layer 1: no code in `desktop/` or `app/` makes HTML from a string;
 * - 4.3: a page keeps nothing in the engine's storage;
 * - B4 (`actions/plans/2026-12-07-electron-base-b4-shared-pages-plan.md`, 4): `cursor` is set in
 *   one stylesheet and a colour is written in one, so that the pointing hand and the themes have
 *   one place each.
 *
 * And #698's: the declarations every page shares are written in `shared/base.css`, and the drawings in
 * `shared/icons.tsx`, but for the places each rule names.
 *
 * And one of the iPhone app design (M1, M2): what the phone's JavaScriptCore contexts run names no
 * global they lack. The type check of `app/tsconfig.phone.json`, which has the language alone, refuses
 * every name but the two the language's own types keep, and those are refused here.
 *
 * Each rule has a function from a source text to what it refuses, tried on fixtures that break it
 * and on fixtures that do not, then run over the tree. Comments are blanked first: a comment may
 * name what the code must not use.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import {
  closure,
  codeOf,
  engineNeutral,
  found,
  isNodeOrElectron,
  MODULE_SPECIFIER,
  pageStorage,
  type Rule,
  withoutComments,
} from "../support/source-rules.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const DESKTOP = join(ROOT, "desktop");
/** What the desktop app shares with the iPhone app (iPhone app design, M1). */
const APP = join(ROOT, "app");
const PAGES = join(APP, "pages");

/** The folders no rule reads: the build's output (it holds React's own source) and the native code. */
const SKIPPED = new Set(["out", "native", "node_modules"]);
const WEB_SOURCE = /\.(?:tsx?|jsx?|mjs|cjs|html|css)$/;

function files(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return SKIPPED.has(entry.name) ? [] : files(path);
    return WEB_SOURCE.test(entry.name) ? [path] : [];
  });
}

/**
 * #696: `HostApi` holds every method of the contract, so a part typed with it may call what its window may not: it is named
 * only to pick from it, or indexed.
 */
export const wholeHost: Rule = (path, source) =>
  found(codeOf(path, source).replace(/^import\b[^;]*;/gm, " "), [
    /(?<!\bPick<\s*)\bHostApi\b(?!\s*\[)/,
  ]);

/** 3.4: what WebKit lacks before Safari 27 or 26.2, in CSS, in a style object or as an event. */
export const webkitGaps: Rule = (path, source) =>
  found(withoutComments(path, source), [
    /overflow-anchor|overflowAnchor/,
    /scrollend|onScrollEnd/i,
    /field-sizing|fieldSizing/,
  ]);

/** 4.1, layer 1: no HTML made from a string, and no code made from one. */
export const htmlSinks: Rule = (path, source) =>
  found(withoutComments(path, source), [
    /innerHTML/i, // also `dangerouslySetInnerHTML`
    /outerHTML/i,
    /insertAdjacentHTML/i,
    /document\s*\.\s*write(?:ln)?\b/,
    /srcdoc/i, // also React's `srcDoc`
    /\beval\b/,
    /\bFunction\s*\(/,
  ]);

/** The stylesheet that sets `cursor` (the pointing hand rule). */
const BASE_CSS = join(PAGES, "shared", "base.css");
/** The stylesheet that holds every colour, written by `desktop/build/tokens-css.ts`. */
const TOKENS_CSS = join(PAGES, "shared", "tokens.css");

/** The CSS in a page: its `<style>` blocks, and its `style` attributes as declarations. */
function htmlCss(html: string): string[] {
  const blocks = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1] ?? "");
  const attributes = [...html.matchAll(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map(
    (m) => `${m[1] ?? m[2] ?? ""};`,
  );
  return [...blocks, ...attributes];
}

// `cursor` as a CSS property: not `.cursor:hover`, `--cursor:` or `my-cursor:`.
const CSS_CURSOR = /(?<![\w$.#-])cursor\s*:/;
const SCRIPT_CURSORS = [
  // The key of a style object (one level of `${}` or braces inside it is read through); a `cursor`
  // key of any other object (`{ cursor: next }`) or type (`cursor: string`) is not a style.
  /(?<![</])\b(?:style|CSSProperties)\b[^;]*?\{(?:[^{}]|\{[^{}]*\})*?(?<![\w$.-])["']?cursor["']?\s*:/,
  /\.style\s*(?:\.cursor\b|\[\s*["']cursor["']\s*\])/, // `style.cursor = ...`, `style["cursor"]`
  /setProperty\(\s*["']cursor["']/,
  /(?:cssText\s*\+?=|setAttribute\(\s*["']style["']\s*,)\s*["'`][^"'`]*\bcursor\s*:/,
];

/**
 * B4: `cursor` is set in `shared/base.css` and nowhere else: not in a stylesheet, a `<style>` block, a
 * style attribute or a style object. Read as CSS where it is CSS; in a script, only where it sets a style.
 */
export const cursorOutsideBase: Rule = (path, source) => {
  if (path === BASE_CSS) return [];
  const text = withoutComments(path, source);
  const css = path.endsWith(".css") ? [text] : htmlCss(text);
  return [
    ...css.filter((block) => CSS_CURSOR.test(block)).map(() => "cursor in CSS"),
    ...(/\.(?:css|html)$/.test(path) ? [] : found(text, SCRIPT_CURSORS)),
  ];
};

// A value that makes a box scroll.
const SCROLLS = "(?:auto|scroll|overlay)";
const CSS_SCROLL = new RegExp(
  String.raw`(?<![\w$.#-])overflow(?:-[xy])?\s*:[^;}]*\b${SCROLLS}\b|(?<![\w$.#-])scrollbar-(?:width|color|gutter)\s*:|::-webkit-scrollbar`,
  "i",
);
const SCRIPT_SCROLLS = [
  // The key of a style object, as `SCRIPT_CURSORS` reads it.
  new RegExp(
    String.raw`(?<![</])\b(?:style|CSSProperties)\b[^;]*?\{(?:[^{}]|\{[^{}]*\})*?(?<![\w$.-])["']?(?:overflow(?:X|Y)?["']?\s*:\s*["'\x60][^"'\x60]*\b${SCROLLS}\b|scrollbar(?:Width|Color|Gutter)["']?\s*:)`,
  ),
  new RegExp(
    String.raw`\.style\s*(?:\.\s*overflow(?:X|Y)?\s*=\s*["'\x60][^"'\x60]*\b${SCROLLS}\b|\.\s*scrollbar(?:Width|Color|Gutter)\b|\[\s*["']scrollbar)`,
  ),
  new RegExp(
    String.raw`setProperty\(\s*["'](?:overflow(?:-[xy])?["']\s*,\s*["'\x60][^"'\x60]*\b${SCROLLS}\b|scrollbar-)`,
  ),
];

/**
 * B4b (#397): a box scrolls, and its bar looks, by the shared sheet alone: `overflow: auto|scroll|overlay`
 * and every `scrollbar-*` property or `::-webkit-scrollbar` rule are written in `shared/base.css` and
 * nowhere else (a view that scrolls takes its `.scroll` class). Read where it is CSS and in style objects.
 */
export const scrollOutsideBase: Rule = (path, source) => {
  if (path === BASE_CSS) return [];
  const text = withoutComments(path, source);
  const css = path.endsWith(".css") ? [text] : htmlCss(text);
  return [
    ...css.filter((block) => CSS_SCROLL.test(block)).map(() => "scroll in CSS"),
    ...(/\.(?:css|html)$/.test(path) ? [] : found(text, SCRIPT_SCROLLS)),
  ];
};

// The lengths of a hex colour: #rgb, #rgba, #rrggbb, #rrggbbaa.
const HEX = "(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})";
const HEX_COLOR = new RegExp(`#${HEX}\\b`, "gi");
const COLOR_FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/gi;

/** The values of the declarations in a stylesheet's text: `red` of `color: red;`, also the last one before a `}`. */
function cssValues(css: string): string[] {
  return [...css.matchAll(/[\w-]+\s*:\s*([^;{}]+)(?=[;}])/g)].map((match) => match[1] as string);
}

/** A reference or a string is no colour: `url(#fade)` points at an element, `"#add"` is text. */
function cssColors(value: string): string[] {
  const bare = value.replace(/url\([^)]*\)|"[^"]*"|'[^']*'/gi, " ");
  return [...(bare.match(HEX_COLOR) ?? []), ...(bare.match(COLOR_FUNCTION) ?? [])];
}

/** A script's text with only the insides of its strings and templates left, the rest as spaces. */
function stringsOf(text: string, code: string): string {
  return [...text].map((ch, i) => (code[i] === ch ? (ch === "\n" ? ch : " ") : ch)).join("");
}

/** The words after which a 3 or 4 digit number is an issue's or a pull request's: `"Issue #397"`, `"fixes #12"`. */
const ISSUE_TALK = /\b(?:issues?|pr|pull request|fix(?:es)?|close[sd]?|bug|see|refs?) $/i;

/** What a script's strings hold of hex: after a space, a quote or `:`, never `href="#..."` or `url(#...)`. */
function scriptHex(path: string, source: string): string[] {
  const text = withoutComments(path, source);
  const strings = stringsOf(text, codeOf(path, source));
  const hex = /(?<=[\s:,])#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b/gi;
  const whole = /(?<=["'`])#\d{3,4}(?=["'`])/g;
  const fragment = /(?:\bhref\s*=\s*\{?|url\()\s*["'`]?$/i;
  return [...strings.matchAll(hex)]
    .filter((match) => !fragment.test(text.slice(Math.max(0, match.index - 30), match.index)))
    .filter(
      (match) =>
        !/^#\d{3,4}$/.test(match[0]) ||
        !ISSUE_TALK.test(text.slice(Math.max(0, match.index - 15), match.index)),
    )
    .map((match) => match[0])
    .concat(text.match(whole) ?? []);
}

/**
 * B4: no colour written as a literal (hex, `rgb()`, `hsl()` and the other colour functions) outside
 * `shared/tokens.css`: a stylesheet and a `<style>` or style attribute are read by declaration, a
 * script for the hex in its strings and templates and for a colour function. Named colours are not read.
 * A 3 or 4 digit hex without a letter is an issue number only right after a word of issue talk
 * (`"Issue #397"`, `"fixes #12"`; `ISSUE_TALK`): `"1px solid #333"` and `"color:#000"` are colours.
 * A string that is that hex alone is a colour.
 */
export const colorLiterals: Rule = (path, source) => {
  if (path === TOKENS_CSS) return [];
  const text = withoutComments(path, source);
  let literals: string[];
  if (path.endsWith(".css")) {
    literals = cssValues(text).flatMap(cssColors);
  } else if (path.endsWith(".html")) {
    literals = htmlCss(text).flatMap((css) => cssValues(css).flatMap(cssColors));
  } else {
    literals = [...scriptHex(path, source), ...(text.match(COLOR_FUNCTION) ?? [])];
  }
  return literals.map((literal) => `colour ${literal}`);
};

/** The refusals of `rule` over every file of `folder`, as `path: refusal`. */
function refused(rule: Rule, folder: string): string[] {
  return files(folder).flatMap((path) =>
    rule(path, readFileSync(path, "utf8")).map((what) => `${relative(ROOT, path)}: ${what}`),
  );
}

function assertRefuses(rule: Rule, path: string, source: string, count = 1): void {
  assert.equal(rule(path, source).length, count, `${path}: ${source}`);
}

test("the rules read the tree: pages and the other folders have files", () => {
  assert.ok(files(PAGES).some((path) => path.endsWith("index.html")));
  assert.ok(files(PAGES).some((path) => path.endsWith(".tsx")));
  assert.ok(files(APP).some((path) => path.includes(`${join("app", "link")}/`)));
  assert.ok(files(APP).some((path) => path.includes(`${join("app", "main")}/`)));
  assert.ok(files(DESKTOP).some((path) => path.includes(`${join("desktop", "build")}/`)));
  assert.ok(files(DESKTOP).every((path) => !path.includes(`${join("desktop", "out")}/`)));
});

// 3.4

test("a page that imports or names Electron or Node is refused", () => {
  assertRefuses(engineNeutral, "a.tsx", 'import { ipcRenderer } from "electron";');
  assertRefuses(engineNeutral, "a.tsx", 'import { app } from "electron/main";');
  assertRefuses(engineNeutral, "a.ts", 'import fs from "node:fs";');
  assertRefuses(engineNeutral, "a.ts", 'import { join } from "path";');
  assertRefuses(engineNeutral, "a.ts", 'import { join } from "fs/promises";');
  assertRefuses(engineNeutral, "a.ts", 'const fs = await import("node:fs");');
  assertRefuses(engineNeutral, "a.ts", 'const lib = require("zod");');
  assertRefuses(engineNeutral, "a.ts", "const home = process.env.HOME;");
  assertRefuses(engineNeutral, "a.ts", "if (typeof process !== 'undefined') {}");
  assertRefuses(engineNeutral, "a.ts", "window.process.exit();");
  assertRefuses(engineNeutral, "a.ts", "const { ipcRenderer } = window.electron;");
});

test("a page that imports React, its own files and web APIs is not refused", () => {
  const source = [
    'import { createRoot } from "react-dom/client";',
    'import { Greeting } from "./shared/greeting.ts";',
    'const label = "the process ended, require a retry";',
    "// the main process (Electron, Node) is out of reach: process, require",
    "const item = { process: 1 }.process;",
    "export const x = fetch;",
  ].join("\n");
  assert.deepEqual(engineNeutral("a.ts", source), []);
});

test("a page that uses what WebKit lacks is refused", () => {
  assertRefuses(webkitGaps, "a.css", ".list { overflow-anchor: none; }");
  assertRefuses(webkitGaps, "a.tsx", "const style = { overflowAnchor: 'none' };");
  assertRefuses(webkitGaps, "a.ts", 'list.addEventListener("scrollend", done);');
  assertRefuses(webkitGaps, "a.tsx", "<div onScrollEnd={done} />");
  assertRefuses(webkitGaps, "a.css", "textarea { field-sizing: content; }");
  assertRefuses(webkitGaps, "a.ts", "box.style.fieldSizing = 'content';");
  assert.deepEqual(
    webkitGaps("a.css", "/* overflow-anchor is ours to do */ a { color: red; }"),
    [],
  );
  assert.deepEqual(webkitGaps("a.ts", "// scrollend\nconst a = 1;"), []);
});

test("no page imports or names Electron or Node, or uses what WebKit lacks", () => {
  assert.deepEqual(refused(engineNeutral, PAGES), []);
  assert.deepEqual(refused(webkitGaps, PAGES), []);
});

// 4.1, layer 1

test("code that makes HTML or code from a string is refused", () => {
  assertRefuses(htmlSinks, "a.ts", "el.innerHTML = text;");
  assertRefuses(htmlSinks, "a.ts", "el.outerHTML = text;");
  assertRefuses(htmlSinks, "a.ts", 'el.insertAdjacentHTML("beforeend", text);');
  assertRefuses(htmlSinks, "a.tsx", "<div dangerouslySetInnerHTML={{ __html: text }} />");
  assertRefuses(htmlSinks, "a.ts", "document.write(text);");
  assertRefuses(htmlSinks, "a.ts", "document . writeln(text);");
  assertRefuses(htmlSinks, "a.tsx", "<iframe srcDoc={text} />");
  assertRefuses(htmlSinks, "a.html", '<iframe srcdoc="<b>x</b>"></iframe>');
  assertRefuses(htmlSinks, "a.ts", "eval(text);");
  assertRefuses(htmlSinks, "a.ts", "const f = new Function(text);");
  assertRefuses(htmlSinks, "a.ts", 'el["inner" + "HTML"]; el["innerHTML"] = text;');
  assert.deepEqual(htmlSinks("a.ts", "// el.innerHTML is never set\nconst a = evaluate(1);"), []);
  assert.deepEqual(htmlSinks("a.ts", "const a = Functional(1); const b = text.write(1);"), []);
});

test("no file of desktop/ or app/ makes HTML or code from a string", () => {
  assert.deepEqual(refused(htmlSinks, DESKTOP), []);
  assert.deepEqual(refused(htmlSinks, APP), []);
});

// 4.3

test("a page that keeps something in the engine's storage is refused", () => {
  assertRefuses(pageStorage, "a.ts", "localStorage.setItem(key, value);");
  assertRefuses(pageStorage, "a.ts", "sessionStorage.clear();");
  assertRefuses(pageStorage, "a.ts", "const db = indexedDB.open(name);");
  assertRefuses(pageStorage, "a.ts", "const cache = await caches.open(name);");
  assertRefuses(pageStorage, "a.ts", "document.cookie = 'a=b';");
  assertRefuses(pageStorage, "a.ts", 'const s = window["localStorage"];');
  assert.deepEqual(pageStorage("a.ts", "// no localStorage here\nconst cachesize = 1;"), []);
});

test("no page keeps anything in the engine's storage", () => {
  assert.deepEqual(refused(pageStorage, PAGES), []);
});

// #696

test("the whole contract as the type of a host is refused", () => {
  assertRefuses(wholeHost, "a.ts", "declare const window: { host: HostApi };");
  assertRefuses(wholeHost, "a.ts", "export function start(host: HostApi) {}");
  assertRefuses(wholeHost, "a.tsx", "function Head(props: { host: HostApi }) {}");
  assertRefuses(wholeHost, "a.ts", "export type TextHost = HostApi;");
  assertRefuses(wholeHost, "a.ts", "const host: Partial<HostApi> = {};");
  assertRefuses(wholeHost, "a.ts", "type Host = Pick<Other, keyof HostApi>;");
  assert.deepEqual(
    wholeHost(
      "a.ts",
      'import type { HostApi } from "h";\n' +
        'type A = Pick<HostApi, "openLink"> & Partial<\n  Pick<HostApi, "drop">\n>;\n' +
        'type B = Parameters<HostApi["setPrefs"]>[0];\n' +
        "// a whole HostApi",
    ),
    [],
  );
});

test("a page types its host by what it calls, or by its window's kind", () => {
  assert.deepEqual(refused(wholeHost, PAGES), []);
});

// B4

test("a `cursor` set outside the base stylesheet is refused", () => {
  assertRefuses(cursorOutsideBase, "a.css", "a { cursor: pointer; }");
  assertRefuses(cursorOutsideBase, "a.css", "a{cursor:pointer}");
  assertRefuses(cursorOutsideBase, "shared/tokens.css", ":root { cursor : help; }");
  assertRefuses(cursorOutsideBase, "a.html", '<div style="cursor: wait">x</div>');
  assertRefuses(cursorOutsideBase, "a.tsx", '<div style={{ cursor: "pointer" }} />');
  assertRefuses(cursorOutsideBase, "a.tsx", "<div style={{ 'cursor': 'pointer' }} />");
  assertRefuses(cursorOutsideBase, "a.ts", 'el.style.cursor = "pointer";');
  assertRefuses(cursorOutsideBase, "a.ts", 'el.style["cursor"] = "pointer";');
  assertRefuses(cursorOutsideBase, "a.ts", 'el.style.setProperty("cursor", "pointer");');
  // The divider's `col-resize` is no exception: it goes through base.css as well.
  assertRefuses(cursorOutsideBase, "split.css", ".divider { cursor: col-resize; }");
  assertRefuses(cursorOutsideBase, "a.tsx", '<div style={{ cursor: "grab" }} />');
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a source text, not a template
  assertRefuses(cursorOutsideBase, "a.tsx", "<div style={{ top: `${y}px`, cursor: 'grab' }} />");
  assertRefuses(cursorOutsideBase, "a.ts", 'const style = { cursor: "grab" };');
  assertRefuses(cursorOutsideBase, "a.ts", 'const s: CSSProperties = { cursor: "grab" };');
  assertRefuses(cursorOutsideBase, "a.ts", 'el.style.cursor = "grab";');
  assertRefuses(cursorOutsideBase, "a.tsx", '<div style="cursor:grab">x</div>');
  assertRefuses(cursorOutsideBase, "a.html", '<div style="cursor:grab">x</div>');
  assertRefuses(cursorOutsideBase, "a.html", "<style>a { cursor: grab }</style>");
  assertRefuses(cursorOutsideBase, "a.tsx", "<style>{`a { cursor: grab }`}</style>");
  assertRefuses(cursorOutsideBase, "a.ts", 'el.setAttribute("style", "cursor: grab");');
  // The exemption is the one file, not any file of that name.
  assertRefuses(
    cursorOutsideBase,
    join(DESKTOP, "other", "shared", "base.css"),
    "a { cursor: grab }",
  );
  assertRefuses(cursorOutsideBase, join(PAGES, "shared", "base.css.ts"), 'el.style.cursor = "x";');
});

test("a TypeScript `cursor` that is no style is not refused", () => {
  assert.deepEqual(
    cursorOutsideBase("a.ts", "interface Page { cursor: string; next?: string }"),
    [],
  );
  assert.deepEqual(cursorOutsideBase("a.ts", "const page = { cursor, size };"), []);
  assert.deepEqual(cursorOutsideBase("a.ts", "const page = { cursor: nextCursor, size: 5 };"), []);
  assert.deepEqual(
    cursorOutsideBase("a.ts", "class Pager { cursor = 0; next() { this.cursor = 3; } }"),
    [],
  );
  assert.deepEqual(
    cursorOutsideBase("a.ts", "const a = { top: 1 }; const b = { cursor: 'x' };"),
    [],
  );
  assert.deepEqual(
    cursorOutsideBase("a.css", ".cursor:hover { color: var(--c); } --cursor: 1;"),
    [],
  );
  assert.deepEqual(cursorOutsideBase("a.html", '<p id="cursor">cursor: none</p>'), []);
});

test("`cursor` in the base stylesheet, and the word elsewhere, are not refused", () => {
  const rule = "button { cursor: pointer; }";
  assert.deepEqual(cursorOutsideBase(BASE_CSS, rule), []);
  assert.deepEqual(
    cursorOutsideBase("a.css", "/* cursor: pointer is base.css's */ a { color: red; }"),
    [],
  );
  assert.deepEqual(cursorOutsideBase("a.tsx", 'const label = "move the cursor";'), []);
  assert.deepEqual(cursorOutsideBase("a.ts", "const cursorPosition = 3; // cursor: none"), []);
});

test("a colour written as a literal outside tokens.css is refused", () => {
  assertRefuses(colorLiterals, "a.css", "a { color: #fff; }");
  assertRefuses(colorLiterals, "a.css", "a { background: #D8DCE3 }");
  assertRefuses(colorLiterals, "a.css", "a { color:#ffffff80 }");
  assertRefuses(colorLiterals, "a.css", "a { border: 1px solid rgb(0 0 0); }");
  assertRefuses(colorLiterals, "a.css", "a { color: rgba(0,0,0,.5); }");
  assertRefuses(colorLiterals, "a.css", "a { color: hsl(10deg 20% 30%); }");
  assertRefuses(colorLiterals, "a.css", "a { color: oklch(50% 0.1 20); }");
  assertRefuses(colorLiterals, "a.css", ":root { --brand: #2A56A6; }");
  assertRefuses(colorLiterals, "a.css", "a { box-shadow: 0 0 1px var(--x), 0 0 2px #000; }");
  assertRefuses(colorLiterals, "a.html", '<p style="color: #fff">x</p>');
  assertRefuses(colorLiterals, "a.html", "<style>p { color: rgb(1, 2, 3); }</style>");
  assertRefuses(colorLiterals, "a.tsx", 'const style = { color: "#fff" };');
  assertRefuses(colorLiterals, "a.tsx", "const style = { color: 'rgba(0,0,0,.5)' };");
  assertRefuses(colorLiterals, "a.ts", 'el.style.color = "#12345678";');
  assertRefuses(colorLiterals, "a.ts", 'const border = "1px solid #fff";');
  assertRefuses(colorLiterals, "a.ts", "const border = `1px solid #D8DCE3`;");
  assertRefuses(colorLiterals, "a.tsx", "<style>{`a { color:#fff }`}</style>");
  assertRefuses(colorLiterals, "a.tsx", 'const shadow = "0 0 2px #00000080";');
  // An all-numeric 3 or 4 digit hex is a colour unless a word of issue talk comes right before it.
  assertRefuses(colorLiterals, "a.ts", 'const border = "1px solid #333";');
  assertRefuses(colorLiterals, "a.ts", 'const css = "color:#000";');
  assertRefuses(colorLiterals, "a.ts", 'const css = "background: #1234";');
  assertRefuses(colorLiterals, "a.ts", 'const css = "prefix #333";');
  assertRefuses(colorLiterals, "a.ts", 'const css = "see #fff";');
});

test("a colour taken from the tokens, and text that looks like one, is not refused", () => {
  const tokens = ":root { --color-bg: #D8DCE3; }";
  assert.deepEqual(colorLiterals(TOKENS_CSS, tokens), []);
  assertRefuses(colorLiterals, join(DESKTOP, "other", "shared", "tokens.css"), tokens);
  assert.deepEqual(
    colorLiterals("a.css", "a { color: var(--color-text); background: transparent; }"),
    [],
  );
  assert.deepEqual(
    colorLiterals("a.css", "/* #fff, rgb(0,0,0) */ #add:hover { color: currentColor; }"),
    [],
  );
  assert.deepEqual(
    colorLiterals("a.css", "a { background: url(#frag); border-color: var(--c) }"),
    [],
  );
  assert.deepEqual(
    colorLiterals("a.css", "a { color: color-mix(in srgb, var(--a), var(--b)); }"),
    [],
  );
  assert.deepEqual(colorLiterals("a.tsx", 'const issue = "Issue #397"; const id = "#root";'), []);
  for (const word of [
    "issue",
    "Issues",
    "PR",
    "pull request",
    "fix",
    "Fixes",
    "close",
    "closes",
    "bug",
    "See",
    "ref",
    "refs",
  ])
    assert.deepEqual(colorLiterals("a.ts", `const note = "${word} #397";`), [], word);
  assert.deepEqual(colorLiterals("a.ts", 'const note = "fixes #12, closes #1234";'), []);
  // An anchor or a reference to a fragment may look like hex: `#fade`, `#add`.
  assert.deepEqual(
    colorLiterals("a.css", "a { mask: url(#fade); filter: url( '#add' ); content: \"#bad\"; }"),
    [],
  );
  assert.deepEqual(colorLiterals("a.css", 'a[href="#add"]:hover { color: var(--c); }'), []);
  assert.deepEqual(colorLiterals("a.tsx", '<a href="#fade">x</a>; const u = "url(#fade)";'), []);
  assert.deepEqual(
    colorLiterals("a.ts", 'const a = "<a href=\\"#add\\">"; class C { #bad = 1; }'),
    [],
  );
  // A length no colour has: 5 and 7 digits.
  assert.deepEqual(colorLiterals("a.css", "a { margin: 0 #12345 #1234567; }"), []);
  assert.deepEqual(colorLiterals("a.tsx", "<p>Fixed in #123</p>"), []);
  assert.deepEqual(colorLiterals("a.html", '<div id="root" style="margin: 0"></div>'), []);
});

test("no page sets `cursor` outside base.css, or writes a colour outside tokens.css", () => {
  assert.deepEqual(refused(cursorOutsideBase, PAGES), []);
  assert.deepEqual(refused(colorLiterals, PAGES), []);
});

test("a box that scrolls, or a bar styled, outside the base stylesheet is refused", () => {
  assertRefuses(scrollOutsideBase, "a.css", ".list { overflow: auto; }");
  assertRefuses(scrollOutsideBase, "a.css", ".list{overflow-y:scroll}");
  assertRefuses(scrollOutsideBase, "a.css", ".list { overflow: hidden auto; }");
  assertRefuses(scrollOutsideBase, "a.css", ".list { overflow-x: overlay; }");
  assertRefuses(scrollOutsideBase, "a.css", ".list { scrollbar-width: thin; }");
  assertRefuses(scrollOutsideBase, "a.css", ".list { scrollbar-color: red blue; }");
  assertRefuses(scrollOutsideBase, "a.css", ".list { scrollbar-gutter: stable; }");
  assertRefuses(scrollOutsideBase, "a.css", ".list::-webkit-scrollbar { width: 4px; }");
  assertRefuses(scrollOutsideBase, "shared/tokens.css", ":root { overflow: scroll; }");
  assertRefuses(scrollOutsideBase, "a.html", '<div style="overflow: auto">x</div>');
  assertRefuses(scrollOutsideBase, "a.html", "<style>a { scrollbar-width: none }</style>");
  assertRefuses(scrollOutsideBase, "a.tsx", '<div style={{ overflow: "auto" }} />');
  assertRefuses(scrollOutsideBase, "a.tsx", '<div style={{ overflowY: "scroll" }} />');
  assertRefuses(scrollOutsideBase, "a.tsx", "<div style={{ scrollbarWidth: 'none' }} />");
  assertRefuses(scrollOutsideBase, "a.ts", 'const style = { top: 0, overflow: "auto" };');
  assertRefuses(scrollOutsideBase, "a.ts", 'el.style.overflowY = "scroll";');
  assertRefuses(scrollOutsideBase, "a.ts", 'el.style.scrollbarWidth = "none";');
  assertRefuses(scrollOutsideBase, "a.ts", 'el.style.setProperty("scrollbar-color", c);');
  assertRefuses(scrollOutsideBase, "a.ts", 'el.style.setProperty("overflow", "auto");');
});

test("`overflow` that hides, and the word elsewhere, is not refused", () => {
  const rule = ".scroll { overflow: auto; scrollbar-color: var(--c) transparent; }";
  assert.deepEqual(scrollOutsideBase(BASE_CSS, rule), []);
  assert.deepEqual(
    scrollOutsideBase("a.css", ".a { overflow: hidden; overflow-wrap: anywhere; }"),
    [],
  );
  assert.deepEqual(
    scrollOutsideBase("a.css", ".a { text-overflow: ellipsis; overflow: clip; }"),
    [],
  );
  assert.deepEqual(
    scrollOutsideBase("a.css", "/* overflow: auto is base.css's */ a { color: red }"),
    [],
  );
  assert.deepEqual(scrollOutsideBase("a.tsx", '<div style={{ overflow: "hidden" }} />'), []);
  assert.deepEqual(scrollOutsideBase("a.ts", 'el.style.overflow = "hidden";'), []);
  assert.deepEqual(
    scrollOutsideBase("a.ts", "const state = { overflow: auto, scrollbar: 1 };"),
    [],
  );
  assert.deepEqual(scrollOutsideBase("a.tsx", '<div className="scroll" />'), []);
  assert.deepEqual(scrollOutsideBase("a.ts", 'const label = "the list may overflow: auto";'), []);
});

test("base.css sets no `scrollbar-width`, `scrollbar-gutter` or `::-webkit-scrollbar`: each makes a classic bar that takes room", () => {
  const base = withoutComments(BASE_CSS, readFileSync(BASE_CSS, "utf8"));
  assert.doesNotMatch(base, /scrollbar-(?:width|gutter)|::-webkit-scrollbar/);
  assert.match(base, /scrollbar-color:/);
});

test("no page makes a box scroll or styles a bar outside base.css", () => {
  assert.deepEqual(refused(scrollOutsideBase, PAGES), []);
});

test("the pages' types are their own: no ambient `vite/client`, a stylesheet import declared locally", () => {
  const config = JSON.parse(readFileSync(join(PAGES, "tsconfig.json"), "utf8")) as {
    compilerOptions: { types?: string[] };
  };
  // `vite/client` would add `?raw`, `import.meta.glob` and `import.meta.env` to every page.
  assert.deepEqual(config.compilerOptions.types, []);
  assert.match(readFileSync(join(PAGES, "css.d.ts"), "utf8"), /^declare module "\*\.css";$/m);
});

// iPhone app design, M1 and M2: the contexts' code

// What the language's types declare and a `JSContext` does not give; every other name it lacks, and
// `import.meta`'s members, are no type at all to `app/tsconfig.phone.json`.
const HOST_GLOBALS = [/(?<![.#\w$])SharedArrayBuffer\b/, /\bglobalThis\b/];

/** No global a phone's context lacks, and no import of Node or Electron. */
export const hostNeutral: Rule = (path, source) => [
  ...found(codeOf(path, source), HOST_GLOBALS),
  ...[...withoutComments(path, source).matchAll(MODULE_SPECIFIER)]
    .map((match) => match[1] as string)
    .filter(isNodeOrElectron)
    .map((specifier) => `imports ${specifier}`),
];

test("the phone's scripts are type-checked with the language alone, and `typecheck` runs it", () => {
  const config = JSON.parse(readFileSync(join(APP, "tsconfig.phone.json"), "utf8")) as {
    compilerOptions: { types?: string[]; lib?: string[] };
    include: string[];
  };
  // No `@types/node` and no DOM: a name the phone lacks does not compile.
  assert.deepEqual(config.compilerOptions.types, []);
  assert.deepEqual(config.compilerOptions.lib, ["es2023"]);
  assert.deepEqual(config.include, ["link", "main", "push"]);
  const { scripts } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    scripts: { typecheck: string };
  };
  assert.match(scripts.typecheck, /tsc -p app\/tsconfig\.phone\.json --noEmit/);
});

// `types: []` does not stop an imported package's `/// <reference types="node" />`.
test("no package's types reach the phone's type check", () => {
  const tsc = join(ROOT, "node_modules", "typescript", "bin", "tsc");
  const project = join(APP, "tsconfig.phone.json");
  const files = execFileSync(process.execPath, [tsc, "-p", project, "--listFilesOnly"], {
    encoding: "utf8",
    timeout: 60_000,
  });
  assert.match(files, /app\/link\/main\.ts/);
  assert.doesNotMatch(files, /node_modules\/@types\//);
});

test("a source that names a global the types allow and the phone lacks is refused", () => {
  for (const source of ["new SharedArrayBuffer(1);", 'import fs from "node:fs";'])
    assertRefuses(hostNeutral, "a.ts", source);
  assertRefuses(hostNeutral, "a.ts", "globalThis.setTimeout(f);", 1);
  for (const source of ["host.timer(1, f);", "const s = 'globalThis'; // SharedArrayBuffer"])
    assertRefuses(hostNeutral, "a.ts", source, 0);
});

test("the link, the main half and the extension's script name no such global", () => {
  assert.deepEqual(refused(hostNeutral, join(APP, "link")), []);
  assert.deepEqual(refused(hostNeutral, join(APP, "main")), []);
  assert.deepEqual(refused(hostNeutral, join(APP, "push")), []);
});

test("nor does any file the phone's three scripts hold, and they hold no package", () => {
  for (const [half, held] of [
    [
      "link",
      [
        "app/codec.ts",
        "app/link/connection.ts",
        "src/protocol/link.ts",
        "src/platform-js/platform.ts",
      ],
    ],
    [
      "main",
      ["app/codec.ts", "app/main/composer-drafts.ts", "app/pages/composer/model/outgoing.ts"],
    ],
    [
      "push",
      ["app/codec.ts", "app/push/open.ts", "src/protocol/push.ts", "src/notification/notes.ts"],
    ],
  ] as const) {
    const script = closure(join(APP, half, "phone-script.ts"));
    assert.deepEqual(script.packages, []);
    for (const file of held) assert.ok(script.files.includes(join(ROOT, file)), `${half}: ${file}`);
    assert.deepEqual(
      script.files.flatMap((path) =>
        hostNeutral(path, readFileSync(path, "utf8")).map(
          (what) => `${relative(ROOT, path)}: ${what}`,
        ),
      ),
      [],
      half,
    );
  }
});

// A message on the Mac is copied by Electron's structured clone alone: writing it as text would hold
// an attachment or a recovery key once more, in a string that cannot be erased.
test("no script of the desktop holds the codec of the phone's two contexts", () => {
  for (const [entry, held] of [
    ["desktop/link-node/main.ts", "app/link/main.ts"],
    ["desktop/main/index.ts", "app/main/link-client.ts"],
    ["desktop/preload/index.ts", "app/window-host.ts"],
  ] as const) {
    const { files } = closure(join(ROOT, entry));
    assert.ok(files.includes(join(ROOT, held)), `${entry}: ${held}`);
    assert.ok(!files.includes(join(ROOT, "app", "codec.ts")), entry);
  }
});

// #698

/** The drawings' file. */
const ICONS = join(PAGES, "shared", "icons.tsx");

const declares = (body: string, property: string, value: string) =>
  new RegExp(String.raw`(?<![\w-])${property}\s*:\s*(?:${value})\s*(?:!important\s*)?;`).test(body);

/**
 * The declarations `shared/base.css` writes once: a button's three resets together, a cut line's three together, and the
 * focus ring. One entry for each rule of a stylesheet that writes them again.
 */
export const sharedDeclarations: Rule = (path, source) => {
  if (path === BASE_CSS || !path.endsWith(".css")) return [];
  const rules = withoutComments(path, source).matchAll(/([^{};]+)\{([^{}]*)\}/g);
  return [...rules].flatMap(([, selector = "", declarations = ""]) => {
    const body = `;${declarations};`;
    const name = selector.trim().replace(/\s+/g, " ");
    return [
      ...(declares(body, "padding", "0") &&
      declares(body, "border", "0|none") &&
      declares(body, "background", "none|transparent")
        ? [`${name}: reset`]
        : []),
      ...(declares(body, "overflow", "hidden") &&
      declares(body, "text-overflow", "ellipsis") &&
      declares(body, "white-space", "nowrap")
        ? [`${name}: cut`]
        : []),
      ...(/(?<![\w-])outline\s*:\s*2px\s+solid/.test(body) ? [`${name}: ring`] : []),
    ];
  });
};

/** A drawing written outside the drawings' file: once for each file that writes one. */
export const svgOutsideIcons: Rule = (path, source) =>
  path === ICONS || !/\.(?:tsx?|jsx?|html)$/.test(path)
    ? []
    : found(withoutComments(path, source), [/<svg\b/]).map(() => "svg");

/** The rules that still write a shared declaration, as `<stylesheet under app/pages> <selector>: <which>`. */
const STILL_WRITTEN = [
  // The field's own label and its generated words: a pseudo-element takes no class, and the label is the iPhone's too, which takes the
  // cut off again (`phone.css`, #618).
  "composer/field/chips.css .pd-field.blank::before: cut",
  "composer/field/chips.css .pd-label: cut",
  "panels/files/files.css .pd-files-field input: reset",
  "panels/github/card-frame.css .pd-github-card-line > *: cut",
  "phone/phone.css .phone-screen .pd-card[data-quiet]: reset",
  "phone/phone.css .phone-sheet: reset",
  "requests/cards/card.css .pd-card:focus: ring",
  "requests/setup/setup.css .pd-setup-modes input:focus-visible + span: ring",
  "settings/settings.css .pd-choice label:has(input:focus-visible): ring",
  "shared/markdown/view.css .pd-md-table-open:focus-visible::after: ring",
  "shell/bar/search-field.css .pd-search-field input: reset",
];

/** The files that still hold a drawing of their own, under `app/pages`. */
const OWN_DRAWINGS = ["shared/files/files.tsx", "shared/logo.tsx", "shared/usage/boxes.tsx"];

test("a shared declaration written again, or a drawing outside the icons' file, is refused", () => {
  const reset = "padding: 0; border: 0; background: none;";
  assertRefuses(sharedDeclarations, "a.css", `.a { ${reset} }`);
  assertRefuses(sharedDeclarations, "a.css", ".a{padding:0;border:none;background:transparent}");
  assertRefuses(
    sharedDeclarations,
    "a.css",
    "@media (width > 1px) {\n  .a,\n  .b {\n    overflow: hidden;\n    text-overflow: ellipsis;\n    white-space: nowrap;\n  }\n}",
  );
  assertRefuses(sharedDeclarations, "a.css", ".a:focus-visible { outline: 2px solid var(--x); }");
  assertRefuses(sharedDeclarations, "a.css", `.a { ${reset} outline: 2px solid red }`, 2);
  for (const other of [
    ".a { padding: 0 8px; border: 0; background: none; }",
    ".a { padding: 0; border: 0; }",
    ".a { overflow: hidden; text-overflow: ellipsis; white-space: pre; }",
    ".a { outline: none; outline-offset: 2px; }",
    `/* .a { ${reset} } */`,
  ])
    assert.deepEqual(sharedDeclarations("a.css", other), [], other);
  assert.deepEqual(sharedDeclarations(BASE_CSS, `.a { ${reset} }`), []);
  assertRefuses(svgOutsideIcons, "a.tsx", 'const Mark = () => <svg viewBox="0 0 1 1" />;');
  assertRefuses(svgOutsideIcons, "a.html", "<svg></svg>");
  assert.deepEqual(svgOutsideIcons(ICONS, "<svg />"), []);
  assert.deepEqual(svgOutsideIcons("a.ts", "// no <svg> here"), []);
});

/** What `rule` refuses in the pages, each as its file under `app/pages` and what it found. */
const inPages = (rule: Rule) =>
  refused(rule, PAGES)
    .map((entry) => entry.replace(`${relative(ROOT, PAGES)}/`, "").replace(": ", " "))
    .sort();

test("the pages write the shared declarations and their drawings only where named", () => {
  assert.deepEqual(inPages(sharedDeclarations), [...STILL_WRITTEN].sort());
  assert.deepEqual(inPages(svgOutsideIcons), [...OWN_DRAWINGS.map((path) => `${path} svg`)].sort());
});

// #699

/** What one file of the pages owns, written nowhere else: a store's listeners, the page's root and its `window.host`. */
const OWNED = [
  {
    what: "a set of listeners",
    written: /\bSet<\(\) => void>/,
    owners: ["shared/store.ts", "shared/reading/store.ts", "panels/exchange/exchange.ts"],
  },
  {
    what: "the page's root",
    written: /getElementById\(\s*["'`]root["'`]/,
    owners: ["shared/page.ts"],
  },
  {
    what: "the window's host",
    written: /\bdeclare\s+(?:const|let|var)\s+window\b/,
    owners: ["shared/host.ts"],
  },
] as const;

/** A store, an entry or a host of a page's own, beside the shared one. */
export const ownedElsewhere: Rule = (path, source) =>
  OWNED.flatMap(({ what, written, owners }) =>
    owners.some((owner) => path === join(PAGES, owner)) ||
    !written.test(withoutComments(path, source))
      ? []
      : [what],
  );

test("a store, an entry or a host of a page's own is refused", () => {
  assertRefuses(ownedElsewhere, "a.ts", "const listeners = new Set<() => void>();");
  assertRefuses(ownedElsewhere, "a.ts", "let heard: Set<() => void>;");
  assertRefuses(ownedElsewhere, "a.tsx", 'createRoot(document.getElementById("root"));');
  assertRefuses(ownedElsewhere, "a.ts", 'declare const window: { host: HostOf<"main"> };');
  assertRefuses(ownedElsewhere, join(DESKTOP, "shared", "store.ts"), "new Set<() => void>()");
  assert.deepEqual(ownedElsewhere("a.ts", "new Set<Hex>(); // a Set<() => void>"), []);
  assert.deepEqual(refused(ownedElsewhere, PAGES), []);
});
