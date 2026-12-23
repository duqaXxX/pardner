/**
 * The page's memory rule (plan 3): what the reading model's files may name. No `console` line, no global kept, no request of the host
 * beyond the five of the reading, no value imported from `src/` (its types only, and the one reader of a message's `images`), no engine storage.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { blank } from "../../support/source-scan.ts";

const FOLDER = join(import.meta.dirname, "..", "..", "..", "app", "pages", "shared", "reading");
const HOST_CALLS = new Set(["onReading", "onDevices", "page", "floor", "drop"]);
// The one value the model may take from `src/`: the reader of a message's `images` (#585), which the bot reads by too. It is a pure function of its
// argument, with no state, no console and no storage, so the rule's reason holds: decrypted text is kept and logged nowhere.
const ALLOWED_SRC = /(?:^|\/)src\/protocol\/image-list\.ts$/;

const sources = () =>
  readdirSync(FOLDER)
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => ({ name, text: readFileSync(join(FOLDER, name), "utf8") }));

/** What a source's code names: comments and the insides of its strings blanked. */
const code = (text: string) => blank(text);

const refusals = (name: string, text: string): string[] => {
  const found: string[] = [];
  const names = code(text);
  if (/\bconsole\b/.test(names)) found.push("console");
  if (/\b(?:window|globalThis|self)\s*(?:\.\s*\w+|\[[^\]]*\])\s*=[^=]/.test(names))
    found.push("a global assigned");
  // The host is read through its five members: a use of it whole (destructured, copied, passed, indexed) is refused, an import of the name is not a use.
  const uses = names.replace(/^import\b[^;]*?\bfrom\b[^;\n]*/gm, "");
  for (const [, member] of uses.matchAll(
    /(?:(?<=\?\s*)host\b|(?<![\w$])(?<!(?<!\.\.)\.)host\b(?!\s*\??:))(?:\s*\??\.\s*(\w+))?/g,
  ))
    if (member === undefined) found.push("host used whole");
    else if (!HOST_CALLS.has(member)) found.push(`host.${member}`);
  // A value from `src/`, through an import, a re-export or a bare import; a dynamic import is refused whatever it names.
  const doors = [
    /^(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s*["']([^"']+)["']/gm,
    /^import\s*["']([^"']+)["']/gm,
  ];
  for (const door of doors)
    for (const [, specifier] of text.matchAll(door))
      if (/(?:^|\/)src\//.test(specifier as string) && !ALLOWED_SRC.test(specifier as string))
        found.push(`value import ${specifier}`);
  if (/\bimport\s*\(/.test(names)) found.push("dynamic import");
  return found.map((what) => `${name}: ${what}`);
};

test("the rules refuse what they name", () => {
  assert.deepEqual(refusals("a.ts", 'console.log("x");'), ["a.ts: console"]);
  assert.deepEqual(refusals("a.ts", "window.reading = 1;"), ["a.ts: a global assigned"]);
  assert.deepEqual(refusals("a.ts", "globalThis.reading = 1;"), ["a.ts: a global assigned"]);
  assert.deepEqual(refusals("a.ts", 'globalThis["x"] = 1;'), ["a.ts: a global assigned"]);
  assert.deepEqual(refusals("a.ts", "host.setPrefs({});"), ["a.ts: host.setPrefs"]);
  assert.deepEqual(refusals("a.ts", 'import { toHex } from "../../../../src/protocol/bytes.ts";'), [
    "a.ts: value import ../../../../src/protocol/bytes.ts",
  ]);
  // The reader of `images` is the one value allowed from `src/`; any other file of the protocol is still refused.
  const reader = "../../../../src/protocol/image-list.ts";
  assert.deepEqual(refusals("a.ts", `import { readImageList } from "${reader}";`), []);
  for (const other of [
    "../../../../src/protocol/image-list-more.ts",
    "../../../../src/protocol/sub/image-list.ts",
    "../../../../src/protocol/image-list.ts.js",
    "../../../../src/chat/image-list.ts",
    "../../../../src/protocol/bytes.ts",
  ])
    assert.deepEqual(refusals("a.ts", `import { x } from "${other}";`), [
      `a.ts: value import ${other}`,
    ]);
  assert.deepEqual(
    refusals("a.ts", 'import type { MessageView } from "../../../../src/protocol/index.ts";'),
    [],
  );
  assert.deepEqual(
    refusals(
      "a.ts",
      "host.page({}); host.floor({}); host.drop(); host.onReading(f); host.onDevices(f);",
    ),
    [],
  );
  assert.deepEqual(
    refusals("a.ts", '// console.log("x") and host.setPrefs\nconst s = "console";'),
    [],
  );
  // A value from `src/` through every other door.
  const src = "../../../../src/protocol/bytes.ts";
  const via = (line: string) => refusals("a.ts", line);
  assert.deepEqual(via(`export { toHex } from "${src}";`), [`a.ts: value import ${src}`]);
  assert.deepEqual(via(`export * from "${src}";`), [`a.ts: value import ${src}`]);
  assert.deepEqual(via(`export * as bytes from "${src}";`), [`a.ts: value import ${src}`]);
  assert.deepEqual(via(`export {\n  toHex,\n} from '${src}';`), [`a.ts: value import ${src}`]);
  assert.deepEqual(via(`import "${src}";`), [`a.ts: value import ${src}`]);
  assert.deepEqual(via(`import '${src}'`), [`a.ts: value import ${src}`]);
  assert.deepEqual(via(`const m = await import("${src}");`), ["a.ts: dynamic import"]);
  assert.deepEqual(via("const m = import(path);"), ["a.ts: dynamic import"]);
  assert.deepEqual(via(`export type { Ref } from "${src}";`), []);
  assert.deepEqual(via(`export { toHex } from "./ids.ts";`), []);
  assert.deepEqual(via('import "./ids.ts";'), []);
  assert.deepEqual(via("const where = import.meta.url;"), []);
  // The host only through the five members, never whole.
  assert.deepEqual(via("const { setPrefs } = host;"), ["a.ts: host used whole"]);
  assert.deepEqual(via("({ setPrefs } = host);"), ["a.ts: host used whole"]);
  assert.deepEqual(via("const h = host;"), ["a.ts: host used whole"]);
  assert.deepEqual(via('host["setPrefs"]({});'), ["a.ts: host used whole"]);
  assert.deepEqual(via("use(host);"), ["a.ts: host used whole"]);
  assert.deepEqual(via("const all = { ...host };"), ["a.ts: host used whole"]);
  assert.deepEqual(via("host?.setPrefs({});"), ["a.ts: host.setPrefs"]);
  // A branch of `?:` or `??` is a use, never a key or a typed parameter.
  assert.deepEqual(via("const h = c ? host : other;"), ["a.ts: host used whole"]);
  assert.deepEqual(via("const h = c ? x : host;"), ["a.ts: host used whole"]);
  assert.deepEqual(via("const h = c ?host: other;"), ["a.ts: host used whole"]);
  assert.deepEqual(via("const h = x ?? host;"), ["a.ts: host used whole"]);
  assert.deepEqual(via("c ? host.page({}) : 0;"), []);
  assert.deepEqual(via("const o = { a: 1, host: 2 }; function g(host?: Host) {}"), []);
  assert.deepEqual(via("host?.page({});"), []);
  assert.deepEqual(via("function f(host: Host) { return host.page({}); }"), []);
  assert.deepEqual(via('import { host } from "./the-host.ts";\nhost.page({});'), []);
  assert.deepEqual(via("const ghost = 1; const hostname = ghost; a.host.setPrefs();"), []);
  assert.deepEqual(refusals("a.ts", "const same = window === self;"), []);
});

test("the files of the reading model keep to the rules", () => {
  const files = sources();
  assert.ok(files.length > 0, "the folder holds files");
  assert.deepEqual(
    files.flatMap(({ name, text }) => refusals(name, text)),
    [],
  );
});
