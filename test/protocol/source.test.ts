/**
 * What the protocol package's sources may not contain (protocol-package design, 2.4). The compiler
 * settings of `src/protocol/tsconfig.json` keep out the globals of Node and of a browser; this
 * reads what the language's own library has and the rules forbid.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { blank } from "../support/source-scan.ts";

const PACKAGE = join(import.meta.dirname, "..", "..", "src", "protocol");
const COMPOSITION = join(PACKAGE, "..", "platform-js");

const FORBIDDEN: readonly [RegExp, string][] = [
  [/\brequire\s*\(/, "require("],
  [/\bimport\s*\(/, "a dynamic import("],
  [/\beval\b/, "eval"],
  [/\bFunction\b/, "Function"],
  [/\bMath\s*\.\s*random\b/, "Math.random"],
  [/\bDate\b/, "Date"],
  [/\binstanceof\b/, "instanceof"],
  [/\bglobalThis\b/, "globalThis"],
  [/\b(?:async|await|Promise)\b/, "async, await or Promise"],
];

// A static import or re-export; the dynamic forms are in FORBIDDEN.
const IMPORT = /\b(?:import|export)\s+(?:type\s+)?(?:[^'"`;]*?\sfrom\s+)?["']([^"']+)["']/g;

/** The earlier product's name, built from parts so that the repository never spells it. */
const OLD_NAME = ["alla", "board"].join("");
const NAMES = new RegExp(`${OLD_NAME}|pardner`, "i");

/** Whether a string or an identifier of `source` holds the product's name, old or new. */
function naming(source: string): boolean {
  return NAMES.test(blank(source, { keepText: true }));
}

/** What `source`, a file of the package, contains that the rules forbid. */
export function violations(source: string): string[] {
  const found: string[] = [];
  const code = blank(source);
  for (const [pattern, name] of FORBIDDEN) if (pattern.test(code)) found.push(name);
  for (const match of blank(source, { keepText: true }).matchAll(IMPORT)) {
    const specifier = match[1] as string;
    if (!/^\.\/[\w-]+\.ts$/.test(specifier)) found.push(`the import of ${specifier}`);
  }
  if (NAMES.test(blank(source, { keepText: true }))) found.push("the product's name");
  return found;
}

test("the scan finds each thing the package may not contain", () => {
  const names = [
    'import { a } from "node:crypto";',
    'import { b } from "../core/state.ts";',
    'const c = require("./x.ts");',
    'const d = await import("./x.ts");',
    'const e = eval("1");',
    "const f = new Function();",
    "const g = Math.random();",
    "const h = Date.now();",
    "const i = x instanceof Y;",
    "const j = globalThis;",
    "async function k() {}",
    "const l = Promise.resolve();",
    `const m = "${OLD_NAME.toUpperCase()}";`,
    "const pardnerKey = 1;",
  ];
  for (const line of names) assert.notDeepEqual(violations(line), [], line);
  assert.deepEqual(
    violations(
      'import type { A } from "./platform.ts";\n// Date, async and pardner in a comment\n',
    ),
    [],
  );
});

// What a JSContext has none of (iPhone app design, section 2), and `process`, which is Node's. The
// composition asks a host's primitives for what these would give, the clock included.
const HOSTLESS: readonly string[] = [
  "Buffer",
  "TextEncoder",
  "TextDecoder",
  "performance",
  "structuredClone",
  "setTimeout",
  "setInterval",
  "queueMicrotask",
  "URL",
  "crypto",
  "atob",
  "btoa",
  "AbortController",
  "SharedArrayBuffer",
  "process",
];

/**
 * What `source`, a file of the platform's composition, contains that the rules forbid: the package's
 * list without `instanceof`, which tells its two error classes, the globals above, and an import of
 * anything but its own files and the package.
 */
export function compositionViolations(source: string): string[] {
  const found: string[] = [];
  const code = blank(source);
  for (const [pattern, name] of FORBIDDEN) {
    if (name !== "instanceof" && pattern.test(code)) found.push(name);
  }
  for (const name of HOSTLESS) if (new RegExp(`\\b${name}\\b`).test(code)) found.push(name);
  for (const match of blank(source, { keepText: true }).matchAll(IMPORT)) {
    const specifier = match[1] as string;
    if (!/^(\.|\.\.\/protocol)\/[\w-]+\.ts$/.test(specifier))
      found.push(`the import of ${specifier}`);
  }
  if (naming(source)) found.push("the product's name");
  return found;
}

test("the scan finds each thing the composition may not contain", () => {
  const lines = [
    'import { a } from "node:crypto";',
    'import { b } from "../platform-node/aead.ts";',
    "const c = Math.random();",
    "const d = Date.now();",
    "const e = globalThis;",
    ...HOSTLESS.map((name) => `const f = ${name};`),
  ];
  for (const line of lines) assert.notDeepEqual(compositionViolations(line), [], line);
  assert.deepEqual(
    compositionViolations(
      'import { a } from "./hpke.ts";\nimport { b } from "../protocol/bytes.ts";\nconst c = d instanceof E;\nconst f = new ArrayBuffer(1);\n// Buffer and crypto in a comment\n',
    ),
    [],
  );
});

test("every file of the platform's composition keeps the rules", () => {
  const files = readdirSync(COMPOSITION).filter((name) => name.endsWith(".ts"));
  assert.ok(files.length > 0);
  const broken = files.flatMap((name) =>
    compositionViolations(readFileSync(join(COMPOSITION, name), "utf8")).map(
      (why) => `${name}: ${why}`,
    ),
  );
  assert.deepEqual(broken, []);
});

// Both scans read the files at the top of their folder alone.
test("the package and the platform's composition hold no subfolder", () => {
  for (const folder of [PACKAGE, COMPOSITION]) {
    const folders = readdirSync(folder, { withFileTypes: true }).filter((e) => e.isDirectory());
    assert.deepEqual(folders, [], folder);
  }
});

test("every file of the package keeps the rules", () => {
  const files = readdirSync(PACKAGE).filter((name) => name.endsWith(".ts"));
  assert.ok(files.length > 0);
  const broken = files.flatMap((name) =>
    violations(readFileSync(join(PACKAGE, name), "utf8")).map((why) => `${name}: ${why}`),
  );
  assert.deepEqual(broken, []);
});

test("the platform on Node names no product either", () => {
  const folder = join(PACKAGE, "..", "platform-node");
  const files = readdirSync(folder).filter((name) => name.endsWith(".ts"));
  assert.ok(files.length > 0);
  const named = files.filter((name) => naming(readFileSync(join(folder, name), "utf8")));
  assert.deepEqual(named, []);
  assert.equal(naming('const m = "Pardner";'), true);
  assert.equal(naming("// pardner in a comment"), false);
});

test("the joined script exports no builder of an add or a remove: entries are signed through AppLink (design 4.2)", () => {
  const entry = blank(readFileSync(join(PACKAGE, "index.ts"), "utf8"));
  const exported = [...entry.matchAll(/export\s*\{([^}]*)\}\s*from/g)].flatMap((m) =>
    (m[1] ?? "").split(","),
  );
  assert.ok(exported.some((n) => n.trim() === "buildGenesis"));
  for (const name of ["buildAdd", "buildRemove"])
    assert.ok(!exported.some((n) => n.trim() === name), name);
});

/** The calls of `reading.headers` in `source`, and the body of the method `#heads` when it has one. */
export function headerCalls(source: string): { calls: number; door: string } {
  const code = blank(source);
  const door = /#heads\(channel: Bytes\)[^{]*\{([^}]*)\}/.exec(code)?.[1] ?? "";
  return { calls: [...code.matchAll(/\.headers\s*\(/g)].length, door };
}

test("a channel's stubs are reached through `#heads` alone, the one caller of `reading.headers` (unreadable-channel design)", () => {
  const files = readdirSync(PACKAGE).filter((name) => name.endsWith(".ts"));
  const found = files.map(
    (name) => [name, headerCalls(readFileSync(join(PACKAGE, name), "utf8"))] as const,
  );
  assert.deepEqual(
    found.filter(([, { calls }]) => calls > 0).map(([name, { calls }]) => [name, calls]),
    [["index.ts", 1]],
    "a second call goes around the guard of the channel's analysis",
  );
  const index = found.find(([name]) => name === "index.ts")?.[1];
  assert.match(index?.door ?? "", /\.headers\(/, "and the one call is in `#heads`");
  const around = "class A { #heads(channel: Bytes) { return []; } x() { return r.headers(c); } }";
  assert.equal(headerCalls(around).calls, 1);
  assert.equal(
    headerCalls(around).door.includes(".headers("),
    false,
    "a call beside the door is told apart",
  );
  assert.equal(headerCalls("// r.headers(c) in a comment\n").calls, 0);
});

/**
 * What `source` does with a header list of `Reading` (`#heads`) beside adding to it, and beside making and dropping the lists: each
 * such use is a list that could change in place, which the threads kept for it (`threadsOf`) would not see.
 */
export function headerListChanges(source: string): string[] {
  const lines = blank(source).split("\n");
  const taken =
    /\b(?:const (\w+) =|return) this\.#heads\.get\((?:[^()]|\([^()]*\))*\)(?: \?\? \[\])?;/;
  const allowed = [/#heads = new Map\b/, /this\.#heads\.(?:set|clear)\(/, taken];
  const names = lines.flatMap((line) => taken.exec(line)?.[1] ?? []);
  return lines.filter((line) => {
    // An allowed form excuses itself, not its line: what is left once it is out is checked too.
    let rest = allowed.reduce((left, form) => left.replace(form, ""), line);
    for (const name of names)
      rest = rest.replace(new RegExp(`if \\(${name}\\)|\\b${name}\\.push\\(`, "g"), "");
    return (
      rest.includes("#heads") ||
      names.some((name) => new RegExp(`(?<![.\\w])${name}\\b`).test(rest))
    );
  });
}

test("a header list of `Reading` is only added to or dropped whole, which the kept threads rest on", () => {
  assert.deepEqual(headerListChanges(readFileSync(join(PACKAGE, "reading.ts"), "utf8")), []);
  const taken = "const list = this.#heads.get(k);\n";
  for (const changes of [
    "this.#heads.get(k)?.splice(0, 1);",
    "return this.#heads.get(k)?.reverse();",
    "for (const list of this.#heads.values()) list.pop();",
    `${taken}list.splice(0, 1);`,
    `${taken}list[0] = stub;`,
    `${taken}list.length = 0;`,
    `${taken}sortByPosition(list);`,
    `${taken}if (list) this.#heads.set(k, list.sort(byPosition));`,
    `${taken}this.#heads.set(k, list.reverse());`,
    "this.#heads.set(k, this.#heads.get(k)!.sort(byPosition));",
  ])
    assert.equal(headerListChanges(changes).length, 1, changes);
  assert.deepEqual(headerListChanges(`${taken}if (list) list.push(stub);`), []);
});
