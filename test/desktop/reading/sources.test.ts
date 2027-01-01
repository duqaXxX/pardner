/**
 * The page's memory rule (plan 3): what the reading model may name and load, since it holds decrypted text, which is kept and logged
 * nowhere. Its own files write no `console` line, keep no global, ask the host for the five requests of the reading alone, and import
 * a value only from each other and from the files listed here (the engine's storage: `test/desktop/sources.test.ts`). A listed file,
 * and every file it imports by value, runs on any engine, writes no line, touches no storage and keeps nothing at module level.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { closure, engineNeutral, pageStorage } from "../../support/source-rules.ts";
import { blank } from "../../support/source-scan.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const FOLDER = join(ROOT, "app", "pages", "shared", "reading");
const HOST_CALLS = new Set(["onReading", "onDevices", "page", "floor", "drop"]);

/** Every file outside the folder that the model may import a value from. */
const DIRECT: readonly string[] = [
  "app/pages/shared/store.ts",
  "app/shown-names.ts",
  "src/notification/ids.ts",
  "src/notification/marks.ts",
  "src/notification/owner-request.ts",
  "src/protocol/bot-state.ts",
  "src/protocol/bytes.ts",
  "src/protocol/fields.ts",
  "src/protocol/image-list.ts",
  "src/protocol/items.ts",
  "src/protocol/kinds.ts",
  "src/protocol/line-parts.ts",
  "src/protocol/notify-toggles.ts",
  "src/protocol/words.ts",
  "src/text.ts",
  "src/values.ts",
];
/** The files those import by value, followed to the end. */
const REACHED: readonly string[] = [
  "src/notification/subject.ts",
  "src/protocol/files.ts",
  "src/protocol/labels.ts",
  "src/protocol/name-rule.ts",
  "src/protocol/profile-rules.ts",
  "src/protocol/push.ts",
  "src/protocol/result.ts",
  "src/protocol/shape.ts",
  "src/protocol/table.ts",
  "src/protocol/work-git.ts",
];
/** The one package, and the one file of the model that may import it. */
const PACKAGE = { name: "react", file: "use-reading.ts" };

const sources = () =>
  readdirSync(FOLDER)
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => ({ name, text: readFileSync(join(FOLDER, name), "utf8") }));

/** What no file of the model, and no file it loads, may name: `names` is the code with comments and strings blanked. */
const forbidden = (names: string): string[] => {
  const found: string[] = [];
  if (/\bconsole\b/.test(names)) found.push("console");
  if (/\b(?:window|globalThis|self)\s*(?:\.\s*\w+|\[[^\]]*\])\s*=[^=]/.test(names))
    found.push("a global assigned");
  if (/\bimport\s*\(/.test(names)) found.push("dynamic import");
  return found;
};

/** Whether the file `name` of the model may import a value by `specifier`: it is resolved against the file before it is compared. */
const allowed = (name: string, specifier: string): boolean => {
  if (!specifier.startsWith(".")) return name === PACKAGE.file && specifier === PACKAGE.name;
  const target = join(FOLDER, specifier);
  // A file of the folder itself is held to these rules; one of a folder below is not read, so it is outside.
  return (
    (dirname(target) === FOLDER && /\.tsx?$/.test(target)) ||
    DIRECT.includes(relative(ROOT, target))
  );
};

/**
 * `source` without the block comments that open a line, so that what follows one on its line stands at column 0, where an import and a
 * statement are looked for: blanked, the comment would leave it indented. A line of a template that looks like a comment stays.
 */
const withoutLeadingComments = (source: string): string => {
  const texts = blank(source, { keepText: true });
  return source.replace(/^(?:\/\*[\s\S]*?\*\/[ \t]*)+/gm, (comment, at) =>
    texts[at] === "/" ? comment : "",
  );
};

const refusals = (name: string, text: string): string[] => {
  const names = blank(text);
  const found = forbidden(names);
  // The host is read through its five members: a use of it whole (destructured, copied, passed, indexed) is refused, an import of the name is not a use.
  const uses = names.replace(/^import\b[^;]*?\bfrom\b[^;\n]*/gm, "");
  for (const [, member] of uses.matchAll(
    /(?:(?<=\?\s*)host\b|(?<![\w$])(?<!(?<!\.\.)\.)host\b(?!\s*\??:))(?:\s*\??\.\s*(\w+))?/g,
  ))
    if (member === undefined) found.push("host used whole");
    else if (!HOST_CALLS.has(member)) found.push(`host.${member}`);
  // A value from outside, through an import, a re-export or a bare import.
  const doors = [
    /^(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s*["']([^"']+)["']/gm,
    /^import\s*["']([^"']+)["']/gm,
  ];
  for (const door of doors)
    for (const [, specifier] of withoutLeadingComments(text).matchAll(door))
      if (!allowed(name, specifier as string)) found.push(`value import ${specifier}`);
  return found.map((what) => `${name}: ${what}`);
};

/**
 * The module-level statements of `code`, comments and strings blanked. Biome formats every file, so one starts at a line of column 0,
 * and a line that opens with a closing bracket or ends a template goes on with the one before.
 */
const statements = (code: string): string[] => {
  const out: string[] = [];
  for (const line of code.split("\n"))
    if (out.length === 0 || /^[^\s)\]}`]/.test(line)) out.push(line);
    else out[out.length - 1] += `\n${line}`;
  return out.map((statement) => statement.trim()).filter((statement) => statement !== "");
};

/**
 * `text` with what stands inside brackets blanked, so that a search finds depth 0 alone. With `angles`, what stands between `<` and
 * `>` outside every bracket too: a type's arguments (inside brackets a `<` may be a comparison, which closes nothing).
 */
const top = (text: string, angles = false): string => {
  let depth = 0;
  let generic = 0;
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    const typed = angles && depth === 0;
    if (")]}".includes(ch)) depth--;
    if (typed && ch === ">" && text.charAt(i - 1) !== "=") generic--;
    out += ch === "\n" || (depth <= 0 && generic <= 0) ? ch : " ";
    if ("([{".includes(ch)) depth++;
    if (typed && ch === "<") generic++;
  }
  return out;
};

/** A function: what its body makes is its own, unless it is called at once. */
const isFunction = (flat: string): boolean =>
  /^(?:async\s+)?function\b.*\}$/s.test(flat) ||
  /^(?:async\s+)?[\w$]+\s*=>/.test(flat) ||
  /^(?:async\s*)?(?:<\s*>\s*)?\(\s*\)\s*(?::[^=]*)?=>/.test(flat);

/** Whether a declared type is read-only throughout and of built-in names alone: a name of the file's own may be a mutable type. */
const readOnly = (type: string): boolean => {
  const names = type.match(/[A-Za-z_$][\w$]*/g) ?? [];
  const builtin =
    /^(?:readonly|Readonly|ReadonlyArray|Record|string|number|boolean|bigint|unknown)$/;
  if (!names.every((name) => builtin.test(name))) return false;
  const count = (pattern: RegExp) => type.match(pattern)?.length ?? 0;
  // Each list or tuple has a `readonly` before it, and each object or `Record` a `Readonly<` around it.
  return (
    count(/\]/g) <= count(/\breadonly\b/g) &&
    count(/\{|\bRecord</g) <= count(/\bReadonly</g) &&
    count(/\]|\{|\bRecord<|\bReadonlyArray</g) > 0
  );
};

/** What a module-level `const` may be, by its declared type and its value. */
const harmless = (type: string, value: string): boolean => {
  const flat = top(value, true);
  if (isFunction(flat)) return true;
  // A tagged template is a call without brackets: its backtick follows the name of what is called.
  if (/[\w$)\]]\s*`/.test(value)) return false;
  return (
    /^(?:string|number|boolean|bigint|RegExp)$/.test(type) ||
    // A plain literal or a regular expression, a template, a constant of `Number`.
    /^(?:true|false|null)$/.test(value) ||
    /^(?:["'/]|-?[\d.]+)[^([{]*$/.test(value) ||
    /^`[^`]*`$/.test(flat) ||
    /^Number\.[A-Z_]+$/.test(value) ||
    // An object of `Intl` or a regular expression keeps no text.
    /^new\s+(?:Intl\.\w+|RegExp)\(\s*\)$/.test(flat) ||
    /^Object\.freeze\(\s*\{\s*\}\s*\)$/.test(value) ||
    // A list or an object of literals alone, read-only by `as const` or by its declared type.
    (/^[[{]/.test(value) &&
      !/\(|<|=>|\bnew\b|\bas\b(?!\s+const$)/.test(value) &&
      (/\bas\s+const$/.test(value) || readOnly(type)))
  );
};

/** What the statement of one `const` declares; `undefined` for any other statement, and for one with a second declarator. */
const declaration = (statement: string): { type: string; value: string } | undefined => {
  const declared = /^(?:export\s+)?const\s+(?:[\w$]+|[[{][^=]*[\]}])/.exec(statement);
  if (!declared) return undefined;
  const rest = statement.slice(declared[0].length);
  const at = top(rest, true).search(/=(?![=>])/);
  const type = rest.slice(0, at).replace(/^\s*:/, "").trim();
  const value = rest
    .slice(at + 1)
    .replace(/;\s*$/, "")
    .trim();
  // A second name after a comma would be judged by the first one's type and value.
  if (/,\s*(?:[\w$]+|\[\s*\]|\{\s*\})\s*(?::(?:[^=]|=>)*)?=(?![=>])/.test(top(value)))
    return undefined;
  return { type, value };
};

/** Whether the statement of a `const` may stand at module level; false for any other statement. */
const harmlessConst = (statement: string): boolean => {
  const found = declaration(statement);
  return found !== undefined && harmless(found.type, found.value);
};

/**
 * What the module level of a source keeps: every statement that is not on the list of what may stand there. An import, an export of
 * names or a type holds nothing, nor does a function or a class with no static field (a static method is fine). A list of what is
 * forbidden would miss the next form of keeping text, so the list is of what is allowed.
 */
const kept = (source: string, built: (statement: string) => boolean = () => false): string[] =>
  statements(blank(withoutLeadingComments(source))).flatMap((statement) => {
    const head = statement.split("\n")[0] as string;
    if (
      /^(?:import\b|export\s*(?:[{*]|type\b|interface\b)|type\s+[\w$]|interface\s+[\w$])/.test(
        statement,
      ) ||
      /^(?:export\s+)?(?:async\s+)?function\b/.test(statement)
    )
      return [];
    if (/^(?:export\s+)?(?:abstract\s+)?class\b/.test(statement)) {
      // What a class extends runs as the module loads, and the class holds what it gives.
      if (/^[^{]*\bextends\b[^{]*[(`]/.test(top(statement, true)))
        return [`a class of a call: ${head}`];
      return /\bstatic\b(?!\s+(?:async\s+)?[\w$#]+\s*[(<])/.test(statement)
        ? [`a static field: ${head}`]
        : [];
    }
    return harmlessConst(statement) || built(statement) ? [] : [`kept at module level: ${head}`];
  });

/** The refusals of a file the model loads from outside its folder. */
const listedRefusals = (
  path: string,
  source: string,
  built?: (statement: string) => boolean,
): string[] => [
  ...forbidden(blank(source)),
  ...engineNeutral(path, source),
  ...pageStorage(path, source),
  ...kept(source, built),
];

/**
 * The field table builds its shapes as it loads, by calls of the constructors of `shape.ts` and of the helpers of
 * `table.ts` over constants: they describe the contents and hold none. In these three files alone, a `const` may therefore
 * be one such call, the calls inside it being of those too, or one of the literals the file needs, by its name. Any other
 * `const` stays refused, which is how a text would be kept.
 */
const TABLE_FILES = ["src/protocol/items.ts", "src/protocol/shape.ts", "src/protocol/table.ts"];
const CONSTRUCTORS: ReadonlySet<string> = new Set([
  // `shape.ts`
  ..."shape text codePoints visibleCodePoints int num hex bytes word only checked fromReader".split(
    " ",
  ),
  ..."searchable needed maybe skipped list record union object fields carrying".split(" "),
  // `table.ts`
  ..."row orNull asked".split(" "),
]);
const LITERALS: Readonly<Record<string, readonly string[]>> = {
  // A symbol, which holds nothing.
  "src/protocol/shape.ts": ["BAD"],
  "src/protocol/table.ts": ["COST", "LINE", "TABLE", "root", "sections", "startMode"],
};
/** The calls of the platform the table's constants make inside a constructor's: each gives a value of its arguments and keeps nothing. */
const PLATFORM: ReadonlySet<string> = new Set([
  ".repeat",
  "Object.fromEntries",
  "NOTIFY_TOGGLES.map",
]);

/** Whether the arrow at `at` is an argument of a call of `PLATFORM`, which calls it as the module loads. */
const calledAsItLoads = (code: string, at: number): boolean => {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    const ch = code.charAt(i);
    if (")]}".includes(ch)) depth++;
    else if ("([{".includes(ch) && depth-- === 0)
      return ch === "(" && PLATFORM.has(/[\w$.]*$/.exec(code.slice(0, i))?.[0] ?? "");
  }
  return false;
};

/** `code` without the bodies of its arrows, which run when an arrow is called and not as the module loads, but for a callback of `PLATFORM`'s, which does. */
const withoutArrowBodies = (code: string): string => {
  let out = "";
  let from = 0;
  for (let at = code.indexOf("=>"); at >= 0; at = code.indexOf("=>", from)) {
    out += code.slice(from, at + 2);
    if (calledAsItLoads(code, at)) {
      from = at + 2;
      continue;
    }
    // A body ends at the bracket that closes it, or before the comma or the closing bracket after it.
    const block = /^\s*\{/.test(code.slice(at + 2));
    let depth = 0;
    for (from = at + 2; from < code.length; from++) {
      const ch = code.charAt(from);
      if (depth === 0 && !block && ",;)]}".includes(ch)) break;
      if ("([{".includes(ch)) depth++;
      else if (")]}".includes(ch) && --depth === 0 && block) {
        from++;
        break;
      }
    }
  }
  return out + code.slice(from);
};

/** Whether every call `value` makes as the module loads is of a constructor or of `PLATFORM` by its name, none of a function called at once. */
const constructorsAlone = (value: string): boolean => {
  const loads = withoutArrowBodies(value);
  const calls = loads.matchAll(/([\w$.]+)\s*(?:<(?:[^<>()]|<[^<>]*>)*>\s*)?\(/g);
  return (
    !/[)\]}]\s*\(/.test(loads) &&
    [...calls].every(([, name = ""]) => CONSTRUCTORS.has(name) || PLATFORM.has(name))
  );
};

const builtByTheTable = (path: string, statement: string): boolean => {
  const found = declaration(statement);
  if (!found) return false;
  const name = /\bconst\s+([\w$]*)/.exec(statement)?.[1] ?? "";
  // A function inside a literal may make a collection of its own, which goes with the call.
  if (LITERALS[path]?.includes(name)) return true;
  // One call and nothing after it (what is read off a call may be a thing that keeps), given no collection.
  const called = /^([\w$]+)(?:<\s*>)?\(\s*\)$/.exec(top(found.value, true))?.[1];
  return (
    called !== undefined &&
    CONSTRUCTORS.has(called) &&
    constructorsAlone(found.value) &&
    !/\bnew\s+(?:Weak)?(?:Map|Set|Ref|Array)\b/.test(statement)
  );
};
const tableRefusals = (path: string, source: string): string[] =>
  listedRefusals(path, source, (statement) => builtByTheTable(path, statement));

/** The files `entries` of `root` import by value, to the end, beyond themselves, and the packages any of them imports. */
const beyond = (root: string, entries: readonly string[]) => {
  const held = entries.map((entry) => closure(join(root, entry)));
  const files = held.flatMap((each) => each.files.map((file) => relative(root, file)));
  return {
    files: [...new Set(files)].filter((file) => !entries.includes(file)).sort(),
    packages: held.flatMap((each) => each.packages),
  };
};

test("the field table's files may build constants at module level, and nothing that keeps a text", () => {
  const table = "src/protocol/table.ts";
  assert.deepEqual(tableRefusals(table, "const long = text(MANY);\n"), []);
  for (const line of [
    "let last = 1;",
    "const seen = new Map();",
    "const held: string[] = [];",
    'const held = { last: "" };',
    "const held: { last?: string } = {};",
    "const seen = Object.create(null);",
    "const held = cache();",
    'const held = [""];',
    "const [seen] = [new Map()];",
    "const held = fields({ seen: new Map() });",
    "const held = text(1).keep;",
    'const none = text(1),\n  held = { last: "" };',
    // A call inside a constructor's runs as the module loads too, and may keep what it is given.
    "const held = skipped(memo(readImageList));",
    "const held = fields(Object.fromEntries(NOTIFY_TOGGLES.map((t) => [t, skipped(memo(cache()))])));",
    "const held = fromReader(memo(readImageList), []);",
    "const held = fields(Object.create(null));",
    "const held = skipped(cache());",
    "const held = checked((() => {\n  let last;\n  return (v) => {\n    last = v;\n    return true;\n  };\n})(), 1);",
    "const held = checked(function () {\n  return (v) => true;\n}(), 1);",
  ])
    assert.deepEqual(
      tableRefusals(table, `${line}\n`),
      [`kept at module level: ${line.split("\n")[0]}`],
      line,
    );
  // What the body of an arrow calls runs when the arrow does.
  for (const line of [
    'const held = checked((v): v is string => nameFits("device", v), 1);',
    "const held = checked((v) => {\n  return memo(v);\n}, list(text(1)));",
    "const held = union(fromReader<WorkGit>(read, { a: 1 }), only(null));",
  ])
    assert.deepEqual(tableRefusals(table, `${line}\n`), [], line);
  // An object literal is one of those the file is known to need, by its name and in its file alone.
  assert.deepEqual(tableRefusals(table, "const TABLE = { prompt: row() };\n"), []);
  assert.deepEqual(tableRefusals("src/protocol/shape.ts", "const TABLE = { last: held() };\n"), [
    "kept at module level: const TABLE = { last: held() };",
  ]);
});

test("the rules refuse what they name", () => {
  assert.deepEqual(refusals("a.ts", 'console.log("x");'), ["a.ts: console"]);
  assert.deepEqual(refusals("a.ts", "window.reading = 1;"), ["a.ts: a global assigned"]);
  assert.deepEqual(refusals("a.ts", "globalThis.reading = 1;"), ["a.ts: a global assigned"]);
  assert.deepEqual(refusals("a.ts", 'globalThis["x"] = 1;'), ["a.ts: a global assigned"]);
  assert.deepEqual(refusals("a.ts", "host.setPrefs({});"), ["a.ts: host.setPrefs"]);
  assert.deepEqual(
    refusals("a.ts", 'import { AppLink } from "../../../../src/protocol/index.ts";'),
    ["a.ts: value import ../../../../src/protocol/index.ts"],
  );
  // A listed file is allowed by the path it resolves to; one that only ends alike is refused.
  const reader = "../../../../src/protocol/image-list.ts";
  assert.deepEqual(refusals("a.ts", `import { readImageList } from "${reader}";`), []);
  assert.deepEqual(
    refusals("a.ts", 'import { marks } from "../../../../src/notification/marks.ts";'),
    [],
  );
  for (const other of [
    "../../../../src/protocol/image-list-more.ts",
    "../../../../src/protocol/sub/image-list.ts",
    "../../../../src/protocol/image-list.ts.js",
    "../../../../src/chat/image-list.ts",
    "../../../../src/protocol/index.ts",
    // A file of the app that is not listed could hand on any value of `src/`.
    "../../../utf8.ts",
    "../markdown/blocks.ts",
    "./sub/ids.ts",
    "./ids.css",
    "react",
    "react-dom",
    "node:fs",
    "/etc/x.ts",
  ])
    assert.deepEqual(refusals("a.ts", `import { x } from "${other}";`), [
      `a.ts: value import ${other}`,
    ]);
  // React is the hook's alone.
  assert.deepEqual(refusals("use-reading.ts", 'import { useMemo } from "react";'), []);
  assert.deepEqual(refusals("use-reading.ts", 'import { x } from "react-dom";'), [
    "use-reading.ts: value import react-dom",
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
  const src = "../../../../src/protocol/index.ts";
  const via = (line: string) => refusals("a.ts", line);
  assert.deepEqual(via(`export { toHex } from "${src}";`), [`a.ts: value import ${src}`]);
  assert.deepEqual(via(`export * from "${src}";`), [`a.ts: value import ${src}`]);
  assert.deepEqual(via(`export * as bytes from "${src}";`), [`a.ts: value import ${src}`]);
  assert.deepEqual(via(`export {\n  toHex,\n} from '${src}';`), [`a.ts: value import ${src}`]);
  assert.deepEqual(via(`import "${src}";`), [`a.ts: value import ${src}`]);
  assert.deepEqual(via(`import '${src}'`), [`a.ts: value import ${src}`]);
  // A comment on the same line hides no door.
  assert.deepEqual(via(`/* a */ import { toHex } from "${src}";`), [`a.ts: value import ${src}`]);
  assert.deepEqual(via(`/**\n * a\n */ import "${src}";`), [`a.ts: value import ${src}`]);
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

test("a listed file that names a console, a global, a dynamic import, Node or a storage is refused", () => {
  for (const source of [
    "export const f = (c: string) => console.log(c);",
    "export const f = (c: string) => {\n  globalThis.last = c;\n};\n",
    'export const f = () => import("./x.ts");',
    'import { readFileSync } from "node:fs";',
    "export const f = () => process.env.HOME;",
    "export const f = (c: string) => localStorage.setItem(c, c);",
    "export const f = (c: string) => {\n  document.cookie = c;\n};\n",
  ])
    assert.notDeepEqual(listedRefusals("a.ts", source), [], source);
});

/** Each way a file could keep text from one call to the next: one source for each refusal of the module level. */
const KEEPS: Readonly<Record<string, string>> = {
  "a list":
    "const seen: string[] = [];\nexport const read = (c: string) => {\n  seen.push(c);\n};\n",
  "a record":
    "const last: Record<string, string> = {};\nexport const read = (c: string) => {\n  last.content = c;\n};\n",
  "a static field of a class":
    'export class R {\n  static last = "";\n  static read(c: string) {\n    R.last = c;\n  }\n}\n',
  "a property of a function":
    'export function read(c: string) {\n  read.last = c;\n}\nread.last = "";\n',
  "a Map inside a table":
    "const T = {\n  seen: new Map<string, string>(),\n};\nexport const read = (c: string) => {\n  T.seen.set(c, c);\n};\n",
  "a helper that memoises":
    "function memo(read: (c: string) => number): (c: string) => number {\n  const seen = new Map<string, number>();\n  return (c) => {\n    const held = seen.get(c) ?? read(c);\n    seen.set(c, held);\n    return held;\n  };\n}\nexport const lengthOf = memo((c) => [...c].length);\n",
  "a static readonly Map":
    "export class R {\n  static readonly seen = new Map<string, string>();\n  read(c: string) {\n    R.seen.set(c, c);\n  }\n}\n",
  "a static readonly list":
    "export class R {\n  static readonly seen: string[] = [];\n  read(c: string) {\n    R.seen.push(c);\n  }\n}\n",
  "a list made by a call":
    "const seen = Array.from<string>([]);\nexport const read = (c: string) => {\n  seen.push(c);\n};\n",
  "a table made by a call":
    "const seen: Record<string, string> = Object.create(null);\nexport const read = (c: string) => {\n  seen[c] = c;\n};\n",
  "a list inside a frozen table":
    "const T = Object.freeze({ seen: [] as string[] });\nexport const read = (c: string) => {\n  T.seen.push(c);\n};\n",
  "an object inside a frozen table":
    'const T = Object.freeze({ last: { content: "" } });\nexport const read = (c: string) => {\n  T.last.content = c;\n};\n',
  "a cast list inside an as const":
    "const T = { seen: [] as string[] } as const;\nexport const read = (c: string) => {\n  T.seen.push(c);\n};\n",
  "a closure called at once":
    'export const read = (() => {\n  let last = "";\n  return (c: string) => {\n    const before = last;\n    last = c;\n    return before;\n  };\n})();\n',
  "a read-only list of a named mutable type":
    'type Row = { text: string };\nconst ROWS: readonly Row[] = [{ text: "" }];\nexport const read = (c: string) => {\n  for (const row of ROWS) row.text = c;\n};\n',
  "a function expression called at once":
    'export const read = function () {\n  let last = "";\n  return (c: string) => {\n    last = c;\n  };\n}();\n',
  "a call with a function type": "export const read = memo<(c: string) => void>(write);\n",
  "a second declarator": 'const none = "",\n  seen: string[] = [];\n',
  "a list made of a template": 'const seen = `a,b`.split(",");\n',
  "a list made of a regular expression": 'const seen = new RegExp(",").source.split(",");\n',
  "a variable": 'let last = "";\n',
  "a statement": "seen.push(1);\n",
  "a name that starts as a keyword does": 'typed.last = "";\n',
  "a class that is a value": "export const R = class {\n  static seen: string[] = [];\n};\n",
  "a static block": "export class R {\n  static {\n    globals.push(R);\n  }\n}\n",
  "a list after a comment on its line":
    "export function f(): void {}\n/* the last contents */ const seen: string[] = [];\n",
  "a statement after a comment of several lines":
    "export function f(): void {}\n/**\n * Once.\n */ start();\n",
  "a statement after two comments": "export function f(): void {}\n/* a */ /* b */ start();\n",
  "a list made by a tagged template": 'const seen = "a,b".split`,`;\n',
  "a tagged template inside a literal table": 'const T = { seen: "".split`,` } as const;\n',
  "a class that extends a call": "export class R extends remember(new Map<string, string>()) {}\n",
  "a generic class that extends a call":
    "export class R<T extends { id: string }> extends remember(new Map<string, T>()) {}\n",
  "a list after a template that opens a comment":
    "const G = `\n/* x\n`;\nconst seen: string[] = [];\n/** doc */\nexport const B = 1;\n",
};

test("the module level of a listed file is held to the list of what may stand there", () => {
  for (const [what, source] of Object.entries(KEEPS)) assert.notDeepEqual(kept(source), [], what);
});

test("what may stand at module level is not refused", () => {
  const source = [
    'import { a } from "./a.ts";',
    'export * from "./b.ts";',
    'export type { C } from "./c.ts";',
    "export interface D {\n  e: string;\n}",
    "type F =\n  | { g: string }\n  | { h: number };",
    "export function i<T>(\n  j: T,\n): T {\n  const seen = new Map<string, T>();\n  return j;\n}",
    "async function k() {}",
    "export class L extends M<N> {\n  #chunks: string[] = [];\n  static read(c: string): string {\n    return c;\n  }\n  static async of<T>(c: T) {\n    return c;\n  }\n}",
    'export const n = (o: unknown): o is string => typeof o === "string";',
    "const p = <T,>(q: T): T => q;",
    "export const r = async (s: number) => {\n  if (s < 1) return [];\n  return [s];\n};",
    "const t = function (u: number): boolean {\n  return u < 1;\n};",
    "const v = w => w;",
    'const PREFIX = "blind-relay/1 ";',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a source under test
    "export const LABEL = `EXPORTER-${PREFIX}binding`;",
    "const LIMIT = 1_000_000_000;",
    "const NEGATIVE = -1;",
    "const YES = true;",
    "const SENDER = /^[0-9a-f]{64}$/;",
    "const MAX = Number.MAX_SAFE_INTEGER;",
    'const NAMES = new Intl.Collator("en", { numeric: true });',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a source under test
    'const PATTERN = new RegExp(`[${SPACE}]+`, "u");',
    'export const SPACE: string = RANGES.map((x) => x).join("");',
    "const REFUSED = Object.freeze({});",
    "const SIZE: number = measure();",
    'export const SLOTS = ["title", "settings"] as const;',
    'const TEXT = {\n  "device-id": "hashed: a device\'s id (with its keys)",\n} as const;',
    'const MODES: readonly unknown[] = ["normal", "plan"];',
    "const RANGES: readonly (readonly [number, number])[] = [\n  [0x09, 0x0d],\n];",
    'const ANSI: Readonly<Record<string, string>> = {\n  "\\n": "\\\\n",\n};',
    'const WORDS: ReadonlyArray<string> = ["a"];',
    "/* a comment on its line */ const AFTER = 1;",
    "/**\n * A comment of several lines.\n */ export function after(): void {}",
    "const QUOTED = [`a`, `b`] as const;",
    "export class Refused extends Error {\n  readonly why = String(1);\n}",
  ].join("\n");
  assert.deepEqual(kept(source), []);
});

test("the files of the reading model keep to the rules", () => {
  const files = sources();
  assert.ok(files.length > 0, "the folder holds files");
  assert.deepEqual(
    files.flatMap(({ name, text }) => refusals(name, text)),
    [],
  );
});

test("the imports of a listed file are followed to the end, and each package is named", () => {
  const folder = mkdtempSync(join(tmpdir(), "pardner-test-guard-"));
  try {
    writeFileSync(
      join(folder, "a.ts"),
      'import { b } from "./b.ts";\nimport type { C } from "./c.ts";\nexport type { G } from "./g.ts";\n',
    );
    writeFileSync(join(folder, "b.ts"), 'export * from "./d.ts";\nimport fs from "node:fs";\n');
    // Under `verbatimModuleSyntax` a file whose every name is a type still runs: `import type` alone does not.
    writeFileSync(
      join(folder, "d.ts"),
      'import { z } from "zod";\nimport { type E } from "./e.ts";\nexport { type F } from "./f.ts";\n',
    );
    writeFileSync(join(folder, "e.ts"), "");
    writeFileSync(join(folder, "f.ts"), "");
    const held = beyond(folder, ["a.ts"]);
    assert.deepEqual(held.files, ["b.ts", "d.ts", "e.ts", "f.ts"]);
    assert.deepEqual(held.packages.map((line) => line.replace(/^.*\//, "")).sort(), [
      "b.ts imports node:fs",
      "d.ts imports zod",
    ]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("the listed files reach the declared files and no package, and keep to their rules", () => {
  assert.deepEqual(beyond(ROOT, DIRECT), { files: REACHED, packages: [] });
  assert.deepEqual(
    [...DIRECT, ...REACHED].flatMap((path) =>
      (TABLE_FILES.includes(path) ? tableRefusals : listedRefusals)(
        path,
        readFileSync(join(ROOT, path), "utf8"),
      ).map((what) => `${path}: ${what}`),
    ),
    [],
  );
});
