/**
 * Deterministic checks over every markdown file in the repository.
 *
 * Reads whole files, so it can skip headings, fenced blocks and backtick spans. The changelog is
 * exempt from the prose checks: it quotes history by design.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { test } from "node:test";
import { CLAIMS } from "../probe/claims.ts";
import { pagesOf, sectionOf, type Table, tablesOf } from "../probe/doc-pages.ts";
import { features } from "../probe/features.ts";
import { readLimits } from "../probe/limits.ts";
import { WORDS } from "../src/agent/claude/backend.ts";
import { WORD } from "../src/core/commands.ts";
import { REQUIRED, SELECTORS } from "../src/core/config.ts";
import { REGISTRY } from "../src/registry.ts";
import { excerpt, isNotEnglish, markdownParagraphs } from "./support/english.ts";
import { sdkJson } from "./support/fixtures.ts";
import { blank } from "./support/source-scan.ts";

const ROOT = join(import.meta.dirname, "..");
const SRC = join(ROOT, "src");
const README = join(ROOT, "README.md");
const SETUP = join(ROOT, "docs", "setup.md");
const LIMITS = join(ROOT, "docs", "limits.md");
// A feature's name is a heading to scan: what it does in full is in docs/setup.md or under Details.
// Raise this when a name cannot be said in fewer characters.
const FEATURE_NAME_LIMIT = 300;
// The README is the landing page: a feature's detail goes in docs/setup.md. The limit sits a
// quarter above the page's length when it was set (677 words, as `str.split` counts them). It is
// a prompt to ask where new text belongs: raise it when the page needs the words.
const README_WORD_LIMIT = 1120;

const LINK = /\[[^\]]*\]\(([^)\s]+)\)/g;
const LINE_POINTER = /\b[\w./-]+\.(?:ts|py|md|sh|ya?ml|json|toml):\d+/;
const REPO_PATH = /`((?:src|test|tests|docs|probe|\.github)\/[\w./-]+)`/g;
const BACKTICKS = /`[^`]*`/g;
// A code span that is nothing but a dotted name: `texts.GUIDE_INTRO`, `ClaudeSession.query`.
const SYMBOL = /`([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+)`/g;
// `state.json` and `config.ts` are files, not attributes of the modules of the same name.
const FILE_SUFFIXES = new Set([
  "ts",
  "js",
  "mjs",
  "py",
  "md",
  "json",
  "jsonl",
  "toml",
  "sh",
  "yml",
  "yaml",
  "txt",
  "plist",
  "log",
  "lock",
  "sock",
]);
// Dotted names that start like a module or a class of ours and belong to a library or to the
// daemon's own files: `files/read.ts` exports `files.read.readOpenable`, while `files` is also the
// protocol package's module of file blobs.
const NOT_OURS = new Set(["files.read.readOpenable"]);
// A label of the decision log, which no file in this repository defines.
const DECISION_LABEL = /\bD\d{1,2}\b/;

/** Every markdown file of the repository, hidden folders and installed packages left out. */
function markdownFiles(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    // `build` holds the copy of npm/README.md that `npm run build:npm` assembles.
    if (
      entry.name.startsWith(".") ||
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === "build"
    ) {
      continue;
    }
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...markdownFiles(path));
    else if (entry.name.endsWith(".md")) found.push(path);
  }
  return found.sort();
}

const DOCS = markdownFiles(ROOT);
const PROSE_DOCS = DOCS.filter((doc) => basename(doc) !== "CHANGELOG.md");
function read(path: string): string {
  return readFileSync(path, "utf8");
}

function docId(path: string): string {
  return relative(ROOT, path);
}

/** Lines outside fenced blocks and headings, with backtick spans removed. */
function proseLines(text: string): [number, string][] {
  const out: [number, string][] = [];
  let fenced = false;
  text.split(/\r?\n/).forEach((line, index) => {
    if (line.trimStart().startsWith("```") || line.trimStart().startsWith("~~~")) {
      fenced = !fenced;
      return;
    }
    if (fenced || line.startsWith("#")) return;
    out.push([index + 1, line.replace(BACKTICKS, "")]);
  });
  return out;
}

function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\s-]/gu, "")
    .replace(/\s/g, "-"); // GitHub turns each space into its own hyphen: a run is not collapsed
}

function anchors(path: string): Set<string> {
  return new Set([...read(path).matchAll(/^#+\s+(.*)$/gm)].map((m) => slug(m[1] ?? "")));
}

function targetsOf(text: string): string[] {
  return [...text.matchAll(LINK)].map((m) => m[1] ?? "");
}

for (const doc of DOCS) {
  test(`relative links resolve [${docId(doc)}]`, () => {
    for (const target of targetsOf(read(doc))) {
      if (/^[a-z]+:/.test(target)) continue;
      const [filePart = "", ...rest] = target.split("#");
      const anchor = rest.join("#");
      const dest = filePart ? resolve(dirname(doc), filePart) : doc;
      assert.ok(existsSync(dest), `${basename(doc)}: broken link ${target}`);
      if (anchor && dest.endsWith(".md")) {
        assert.ok(anchors(dest).has(anchor), `${basename(doc)}: missing anchor ${target}`);
      }
    }
  });
}

// The changelog names files that a later change removed: it quotes history by design.
for (const doc of PROSE_DOCS) {
  test(`repo paths exist [${docId(doc)}]`, () => {
    for (const [, path = ""] of read(doc).matchAll(REPO_PATH)) {
      assert.ok(
        existsSync(join(ROOT, path.replace(/\/+$/, ""))),
        `${basename(doc)}: ${path} does not exist`,
      );
    }
  });
}

for (const doc of DOCS) {
  test(`no line number pointers [${docId(doc)}]`, () => {
    const hits = proseLines(read(doc))
      .filter(([, line]) => LINE_POINTER.test(line))
      .map(([number]) => number);
    assert.deepEqual(
      hits,
      [],
      `${basename(doc)}: line-number pointer on lines ${hits}; name the symbol`,
    );
  });
}

for (const doc of PROSE_DOCS) {
  test(`no em dash in prose [${docId(doc)}]`, () => {
    const hits = proseLines(read(doc))
      .filter(([, line]) => line.includes("—"))
      .map(([number]) => number);
    assert.deepEqual(hits, [], `${basename(doc)}: em dash in prose on lines ${hits}`);
  });
}

/** Every `.md` file under a folder, at any depth. */
function docsUnder(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return docsUnder(path);
    return entry.name.endsWith(".md") ? [path] : [];
  });
}

test("no orphan doc", () => {
  const linked = new Set<string>();
  for (const doc of DOCS) {
    for (const target of targetsOf(read(doc))) {
      const filePart = target.split("#")[0] ?? "";
      if (filePart && !/^[a-z]+:/.test(filePart)) linked.add(resolve(dirname(doc), filePart));
    }
  }
  // The pages of a split document (`docs/limits/*.md`) are docs too: each one is linked from its index.
  const orphans = docsUnder(join(ROOT, "docs"))
    .filter((path) => !linked.has(path))
    .map((path) => relative(join(ROOT, "docs"), path));
  assert.deepEqual(orphans, [], `docs nobody links to: ${orphans}`);
});

// A split document is an index `docs/<name>.md` and the pages of `docs/<name>/`, which the readers
// (`probe/`, the tests) find by the index's links alone. A page the index does not link is read by
// no reader and by no check, and the orphan test above accepts a link from any doc: this one holds
// each folder to its index.
// `limits` is held to its sections below.
const SPLIT_DOCS = ["architecture", "features", "sdk-surface", "setup"];

/** The pages (`.md` files) of `docs/<name>/`, absolute, sorted. */
function pagesOfFolder(name: string): string[] {
  return readdirSync(join(ROOT, "docs", name))
    .filter((file) => file.endsWith(".md"))
    .map((file) => join(ROOT, "docs", name, file))
    .toSorted();
}

for (const name of SPLIT_DOCS) {
  test(`the pages of docs/${name}/ are the pages docs/${name}.md links`, () => {
    const index = join(ROOT, "docs", `${name}.md`);
    const linked = pagesOf(index, read(index)).toSorted();
    assert.deepEqual(
      linked.map((page) => docId(page)),
      pagesOfFolder(name).map((page) => docId(page)),
      `docs/${name}.md must link every page of docs/${name}/, and only those`,
    );
  });
}

// A document is read in one piece (Claude Code's Read returns 25,000 tokens a call), and a table cell
// a person can read at a glance: the changelog quotes history and is exempt from both.
const SIZE_LIMIT = 40_000;
const CELL_LIMIT = 400;
const SIZED = PROSE_DOCS.filter((doc) => {
  const id = docId(doc).split(sep).join("/");
  return id.startsWith("docs/") || id === "README.md" || id === "CONTRIBUTING.md";
});

/** The cells of the table rows of a text, split at every `|` that is not escaped (as GitHub does). */
function tableCells(text: string): string[] {
  const cells: string[] = [];
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.trimStart().startsWith("```") || line.trimStart().startsWith("~~~")) fenced = !fenced;
    if (fenced || !line.trimStart().startsWith("|")) continue;
    cells.push(
      ...line
        .trimStart()
        .split(/(?<!\\)\|/)
        .map((cell) => cell.trim()),
    );
  }
  return cells;
}

test("the size test reads the pages of docs/ and the two files at the root", () => {
  const ids = SIZED.map((doc) => docId(doc).split(sep).join("/"));
  assert.ok(ids.includes("README.md") && ids.includes("CONTRIBUTING.md"));
  assert.ok(ids.includes("docs/limits.md") && ids.includes("docs/limits/relay-chat-app.md"));
  assert.ok(!ids.includes("docs/CHANGELOG.md") && !ids.includes("SECURITY.md"));
});

test("a table cell over the limit is found, and an escaped bar does not split one", () => {
  const long = "x".repeat(CELL_LIMIT + 1);
  assert.deepEqual(
    tableCells(`| a | ${long} |\n|---|---|\n| \`a \\| b\` | c |\n`)
      .filter((cell) => cell.length > CELL_LIMIT)
      .map((cell) => cell.length),
    [CELL_LIMIT + 1],
  );
  assert.ok(tableCells("| \\| a | b |").includes("\\| a"));
  assert.deepEqual(tableCells("```\n| a | b |\n```\n"), []);
});

test("a table indented inside a list item is read, and an indented fenced one is not", () => {
  const long = "x".repeat(CELL_LIMIT + 1);
  assert.deepEqual(
    tableCells(`- Step:\n\n  | a | ${long} |\n  |---|---|\n`).filter(
      (cell) => cell.length > CELL_LIMIT,
    ),
    [long],
  );
  assert.deepEqual(tableCells("- Step:\n\n  ```\n  | a | b |\n  ```\n"), []);
});

for (const doc of SIZED) {
  test(`a document stays under ${SIZE_LIMIT} bytes [${docId(doc)}]`, () => {
    const bytes = Buffer.byteLength(read(doc), "utf8");
    assert.ok(bytes <= SIZE_LIMIT, `${docId(doc)}: ${bytes} bytes, over ${SIZE_LIMIT}: split it`);
  });

  test(`a table cell stays under ${CELL_LIMIT} characters [${docId(doc)}]`, () => {
    const long = tableCells(read(doc))
      .filter((cell) => cell.length > CELL_LIMIT)
      .map((cell) => `${cell.length}: ${cell.slice(0, 50)}`);
    assert.deepEqual(long, [], `${docId(doc)}: cells over ${CELL_LIMIT} characters`);
  });
}

/** The README's text under one `##` heading, up to the next one. */
function readmeSection(title: string): string {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`^## ${escaped}\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, "m").exec(
    read(README),
  );
  assert.ok(match, `README.md has no '## ${title}' section`);
  return match[1] ?? "";
}

// A table row of a word: `/word` (the word in group 1), or the shell's `!<command>` (group 2: `!`).
const COMMAND_ROW = /^\| `(?:\/([\w-]+)|(!)<command>)/gm;

test("the readme lists every word of the daemon and no other", () => {
  // A word added, renamed or removed without its row in the README's table fails here.
  const words = Object.values(WORD).sort();
  const rows = [
    ...new Set([...readmeSection("Commands").matchAll(COMMAND_ROW)].map((m) => m[1] ?? m[2] ?? "")),
  ].sort();
  assert.deepEqual(rows, words);
});

test("the readme names the node the package declares and no version of its own", () => {
  const manifest = JSON.parse(read(join(ROOT, "package.json"))) as {
    engines: { node: string };
  };
  const text = read(README);
  // The version lives in package.json and on npm: a version in the README goes stale at the next release.
  // Any dotted number but the Node's: `0.15.0`, `v0.15.0` and `pardner 1.0` all fail.
  assert.doesNotMatch(text, /(?<![\w.])(?<!Node )v?\d+\.\d+(?:\.\d+)?(?!\.?\w)/);
  // `>=22.18.0` is written `Node 22.18 or later`: a patch of 0 is left out.
  const node = manifest.engines.node.replace(/^>=/, "");
  assert.ok(
    text.includes(`Node ${node}`) || text.includes(`Node ${node.replace(/\.0$/, "")}`),
    `README.md does not name Node ${node}`,
  );
});

/** Whether `path` is one of the `files` entries of package.json or lies under a listed folder. */
function shipped(path: string, files: string[]): boolean {
  // Forward slashes on every system: `files` is written with them.
  const rel = relative(ROOT, path).split(sep).join("/");
  return (
    rel === "package.json" || files.some((entry) => rel === entry || rel.startsWith(`${entry}/`))
  );
}

test("a document the package ships links only to files the package ships", () => {
  const { files } = JSON.parse(read(join(ROOT, "package.json"))) as { files: string[] };
  const broken: string[] = [];
  for (const doc of DOCS.filter((doc) => shipped(doc, files))) {
    for (const target of targetsOf(read(doc))) {
      if (/^[a-z]+:/.test(target)) continue;
      const filePart = target.split("#")[0] ?? "";
      if (filePart && !shipped(resolve(dirname(doc), filePart), files)) {
        broken.push(`${docId(doc)} -> ${target}`);
      }
    }
  }
  assert.deepEqual(broken, [], "links to files that `files` in package.json leaves out");
});

test("the build emits no source map", () => {
  // The archive ships `dist` and not `src`, so a map would point at files that are not there.
  const compilerOptions = (name: string) =>
    JSON.parse(read(join(ROOT, name))).compilerOptions as Record<string, unknown>;
  const effective = {
    ...compilerOptions("tsconfig.json"),
    ...compilerOptions("tsconfig.build.json"),
  };
  for (const option of ["sourceMap", "inlineSourceMap", "declarationMap"]) {
    assert.notEqual(effective[option], true, `tsconfig.build.json emits ${option}`);
  }
});

// ---- the source scan behind the dotted-name check ------------------------------------------
//
// The compiler API is not a dependency, so the sources are read as text. `blank` turns comments,
// the insides of strings and of regular expressions into spaces, which leaves the code's own
// shape: Biome formats every file, so a top-level declaration starts at column 0, ends at the
// next line that starts with `}`, and a member of a class, an interface or an object sits on a
// line indented by two spaces.

/** What an export holds that can be named after a dot: null when it has no such members. */
interface Declared {
  members: Set<string> | null;
}

const MEMBER =
  /^ {2}(?:(?:public|private|protected|readonly|static|abstract|override|declare|async|get|set|accessor)\s+)*\*?\s*(#?[A-Za-z_$][\w$]*)\s*[?!]?\s*(?=[(:=<;,])/gm;
const EXPORT_DECLARATION =
  /^export\s+(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(function|class|interface|type|const|let|var|enum)\s*\*?\s*([A-Za-z_$][\w$]*)/gm;

function membersOf(blanked: string, at: number): Set<string> | null {
  const lineEnd = blanked.indexOf("\n", at);
  const first = blanked.slice(at, lineEnd < 0 ? blanked.length : lineEnd).trimEnd();
  if (first.endsWith("}")) return new Set();
  if (!first.endsWith("{")) return null;
  const close = blanked.indexOf("\n}", at);
  const body = blanked.slice(lineEnd, close < 0 ? blanked.length : close);
  return new Set([...body.matchAll(MEMBER)].map((m) => m[1] ?? ""));
}

/** The names a module's text exports, and for a class, an interface or an object, its members. */
export function exportsOf(source: string): Map<string, Declared> {
  const blanked = blank(source);
  const found = new Map<string, Declared>();
  for (const match of blanked.matchAll(EXPORT_DECLARATION)) {
    const name = match[2] ?? "";
    const kind = match[1];
    const members = kind === "function" ? null : membersOf(blanked, match.index);
    found.set(name, { members });
  }
  for (const match of blanked.matchAll(/^export\s+(?:type\s+)?\{([^}]*)\}/gm)) {
    for (const item of (match[1] ?? "").split(",")) {
      const name =
        item
          .trim()
          .replace(/^type\s+/, "")
          .split(/\s+as\s+/)
          .pop() ?? "";
      if (name) found.set(name, { members: null });
    }
  }
  for (const match of blanked.matchAll(/^export\s+\*\s+as\s+([A-Za-z_$][\w$]*)/gm)) {
    found.set(match[1] ?? "", { members: null });
  }
  return found;
}

function sourceFiles(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...sourceFiles(path));
    else if (entry.name.endsWith(".ts")) found.push(path);
  }
  return found.sort();
}

function mergeDeclared(into: Map<string, Declared>, name: string, declared: Declared): void {
  const there = into.get(name);
  if (!there) {
    into.set(name, { members: declared.members ? new Set(declared.members) : null });
  } else if (declared.members) {
    there.members = new Set([...(there.members ?? []), ...declared.members]);
  }
}

interface Owners {
  /** By the base name of a file under `src/`: several files may share one. */
  modules: Map<string, Map<string, Declared>>;
  /** By the name of an exported class or interface, wherever it is declared. */
  classes: Map<string, Set<string>>;
}

let owners: Owners | undefined;

/** What a dotted name can start with, and the names found there. */
function ownersOfSource(): Owners {
  if (owners) return owners;
  const modules = new Map<string, Map<string, Declared>>();
  const classes = new Map<string, Set<string>>();
  for (const file of sourceFiles(SRC)) {
    const text = read(file);
    const declared = exportsOf(text);
    const stem = basename(file, ".ts");
    const module = modules.get(stem) ?? new Map<string, Declared>();
    modules.set(stem, module);
    const kinds = new Map<string, string>();
    for (const match of blank(text).matchAll(EXPORT_DECLARATION)) {
      kinds.set(match[2] ?? "", match[1] ?? "");
    }
    for (const [name, one] of declared) {
      mergeDeclared(module, name, one);
      if ((kinds.get(name) === "class" || kinds.get(name) === "interface") && one.members) {
        classes.set(name, new Set([...(classes.get(name) ?? []), ...one.members]));
      }
    }
  }
  owners = { modules, classes };
  return owners;
}

/** True for a dotted name that starts in this package and names something it does not hold. */
function unresolved(span: string): boolean {
  const parts = span.split(".");
  const [first = "", second = "", third] = parts;
  if (FILE_SUFFIXES.has(parts.at(-1) ?? "") || NOT_OURS.has(span)) return false;
  const { modules, classes } = ownersOfSource();
  const exported = modules.get(first);
  const members = classes.get(first);
  if (!exported && !members) return false;
  const declared = exported?.get(second);
  if (declared) {
    return third !== undefined && declared.members !== null && !declared.members.has(third);
  }
  return !members?.has(second);
}

for (const doc of PROSE_DOCS) {
  test(`every symbol a doc names exists in the source [${docId(doc)}]`, () => {
    // A function, class or constant renamed in the source and not in the doc fails here.
    const missing = [...new Set([...read(doc).matchAll(SYMBOL)].map((m) => m[1] ?? ""))]
      .filter(unresolved)
      .sort();
    assert.deepEqual(missing, [], `${basename(doc)} names what the source does not define`);
  });
}

test("the scan of the sources reads comments, strings and templates as the compiler does", () => {
  const source = [
    "// export const COMMENTED = 1;",
    "export const TEXT = `a $" + "{ `{` + '}' } b`; // }",
    'export const PATTERN = /["}]/g;',
    "export class Box {",
    "  readonly size: number;",
    "  private static count = 0;",
    "  open(): void {",
    '    const inner = "}";',
    "  }",
    "}",
    "export interface Shape {",
    "  readonly kind: string;",
    "  area?(): number;",
    "}",
    "export const TABLE = {",
    "  first: 1,",
    "  second() {},",
    "} as const;",
    "export { a, type B, c as d } from './x.ts';",
    "export function run(): void {}",
  ].join("\n");
  const found = exportsOf(source);
  assert.deepEqual([...found.keys()].sort(), [
    "B",
    "Box",
    "PATTERN",
    "Shape",
    "TABLE",
    "TEXT",
    "a",
    "d",
    "run",
  ]);
  assert.deepEqual([...(found.get("Box")?.members ?? [])].sort(), ["count", "open", "size"]);
  assert.deepEqual([...(found.get("Shape")?.members ?? [])].sort(), ["area", "kind"]);
  assert.deepEqual([...(found.get("TABLE")?.members ?? [])].sort(), ["first", "second"]);
  assert.equal(found.get("run")?.members, null);
});

test("a dotted name is checked against the module, then the export's members", () => {
  assert.equal(unresolved("texts.GUIDE_INTRO"), false);
  assert.equal(unresolved("texts.NO_SUCH_TEXT"), true);
  assert.equal(unresolved("commands.WORD.help"), false);
  assert.equal(unresolved("commands.WORD.nothing"), true);
  assert.equal(unresolved("ConfigError.constructor"), false);
  assert.equal(unresolved("ConfigError.nothing"), true);
  assert.equal(unresolved("process.env"), false);
  assert.equal(unresolved("state.json"), false);
});

test("every source file's braces balance once comments and strings are blanked", () => {
  for (const file of sourceFiles(SRC)) {
    const text = blank(read(file));
    const open = (text.match(/\{/g) ?? []).length;
    const close = (text.match(/\}/g) ?? []).length;
    assert.equal(open, close, `${docId(file)}: ${open} opening and ${close} closing braces`);
  }
});

for (const doc of PROSE_DOCS) {
  test(`no label of the decision log in prose [${docId(doc)}]`, () => {
    const hits = proseLines(read(doc))
      .filter(([, line]) => DECISION_LABEL.test(line))
      .map(([number]) => number);
    assert.deepEqual(
      hits,
      [],
      `${basename(doc)}: decision label on lines ${hits}; name the behaviour`,
    );
  });
}

test("the setup guide names every variable scope and word", () => {
  // The guide is `setup.md` and the pages it links, in the order of its list.
  const text = [SETUP, ...pagesOf(SETUP, read(SETUP))].map(read).join("\n");
  const read_ = [
    ...read(join(SRC, "core", "config.ts")).matchAll(/\bvalues(?:\.([A-Z_]+)|\["([A-Z_]+)"\])/g),
  ].map((m) => m[1] ?? m[2] ?? "");
  // Every variable the daemon reads: the core's, and those each module of the registry names.
  const modules = [...Object.values(REGISTRY.agents), REGISTRY.chat];
  const variables = modules.flatMap((entry) => [...entry.required, ...entry.optional]);
  const names = new Set([...REQUIRED, ...SELECTORS, ...variables, ...read_]);
  for (const name of names) {
    assert.ok(text.includes(`\`${name}\``), `docs/setup.md does not name ${name}`);
  }
  const rows = new Set(
    [...(text.split("### Commands")[1] ?? "").matchAll(COMMAND_ROW)].map((m) => m[1] ?? m[2] ?? ""),
  );
  const missing = Object.values(WORD).filter((word) => !rows.has(word));
  assert.deepEqual(missing, [], `docs/setup.md has no row for ${missing}`);
});

test("the names of the features can be scanned", () => {
  const long = Object.fromEntries(
    features()
      .filter((f) => f.name.length > FEATURE_NAME_LIMIT)
      .map((f) => [f.name.slice(0, 40), f.name.length]),
  );
  assert.deepEqual(long, {}, `docs/features/: feature names over ${FEATURE_NAME_LIMIT} characters`);
});

test("the readme stays a landing page", () => {
  const words = read(README).split(/\s+/).filter(Boolean).length;
  assert.ok(
    words <= README_WORD_LIMIT,
    `README.md has ${words} words, over ${README_WORD_LIMIT}: detail belongs in docs/setup.md`,
  );
});

// One `## Limits of ...` section per agent module and per chat module, its heading declared by
// the module's entry (`AgentEntry.limitsHeading`, `ChatEntry.limitsHeading`): a test reads the
// headings from the registry, so a module added there has a section to write before the checks
// below pass.
const MODULE_LIMITS = [...Object.values(REGISTRY.agents), REGISTRY.chat].map(
  (entry) => entry.limitsHeading,
);
// Claude's section is the one the probe checks, with the recorded server info and its words.
const CLAUDE_LIMITS = REGISTRY.agents.claude?.limitsHeading ?? "";

/**
 * The tables of the section `heading` of docs/limits.md: those of the pages the section links, in
 * the order of its links, then the section's own.
 */
function limitsTables(heading: string): Table[] {
  const section = sectionOf(read(LIMITS), heading) ?? "";
  return [
    ...pagesOf(LIMITS, section).flatMap((page) => tablesOf(read(page))),
    ...tablesOf(section),
  ];
}

/** The cells of each row of every table of the section `heading` of docs/limits.md. */
function limitsRows(heading: string): string[][] {
  return limitsTables(heading).flatMap((table) => table.rows.map((row) => [...row]));
}

// The probe reads the limits of a module from the pages its `## Limits of ...` section links, so
// the pages are the sections' alone, each page in one of them.
test("every page of docs/limits/ is linked by exactly one Limits of section", () => {
  const text = read(LIMITS);
  const bySection = MODULE_LIMITS.map((heading) => ({
    heading,
    pages: pagesOf(LIMITS, sectionOf(text, heading) ?? ""),
  }));
  const counts = new Map<string, string[]>();
  for (const { heading, pages } of bySection) {
    for (const page of pages) counts.set(page, [...(counts.get(page) ?? []), heading]);
  }
  const twice = [...counts].filter(([, headings]) => headings.length > 1).map(([page]) => page);
  assert.deepEqual(
    twice.map((page) => docId(page)),
    [],
    "a page linked by two Limits of sections",
  );
  assert.deepEqual(
    [...counts.keys()].toSorted().map((page) => docId(page)),
    pagesOfFolder("limits").map((page) => docId(page)),
    "docs/limits.md: the Limits of sections must link every page of docs/limits/, and only those",
  );
});

// The page of a chat module is `docs/<registry name>-provider.md`, and architecture.md links to it:
// the core's account stays neutral, so the provider's own calls and measurements need that page.
// A link is resolved from the folder of the file that holds it (a page of architecture.md is in
// `docs/architecture/`).
test("each chat module has its provider page, and architecture.md links to it", () => {
  const architecture = join(ROOT, "docs", "architecture.md");
  const linked = new Set(
    [architecture, ...pagesOf(architecture, read(architecture))].flatMap((doc) =>
      targetsOf(read(doc)).map((target) => resolve(dirname(doc), target.split("#")[0] ?? "")),
    ),
  );
  const { name } = REGISTRY.chat;
  const page = join(ROOT, "docs", `${name}-provider.md`);
  assert.ok(existsSync(page), `${name}: docs/${name}-provider.md is missing`);
  assert.ok(linked.has(page), `${name}: architecture.md does not link to docs/${name}-provider.md`);
});

test("the commands the daemon answers as not offered are the ones the page lists so", () => {
  // `/name` for one of them is answered by the daemon, so the two lists are one.
  const listed = [CLAUDE_LIMITS, "Choices of pardner"].flatMap((heading) =>
    limitsRows(heading)
      .filter((row) => (row[2] ?? "").startsWith("Not offered"))
      .flatMap((row) => [...(row[1] ?? "").matchAll(/`\/([a-z-]+)`/g)].map((m) => m[1] ?? "")),
  );
  assert.deepEqual(listed.toSorted(), Object.keys(WORDS.notOffered).toSorted());
});

test("a command listed as not offered is not in the recorded commands", () => {
  // `server-info.json` is what the SDK's server info returned when the fixtures were recorded:
  // recorded again on a release that offers one of these commands, it makes this fail, and
  // the page loses the row.
  const info = sdkJson("server-info") as { commands: { name: string }[] };
  const offered = new Set(info.commands.map((c) => c.name));
  const named = limitsRows(CLAUDE_LIMITS).flatMap((row) =>
    [...(row[1] ?? "").matchAll(/`\/([a-z-]+)`/g)].map((m) => m[1] ?? ""),
  );
  assert.ok(named.length >= 17, `${named}`);
  assert.deepEqual(
    named.filter((name) => offered.has(name)),
    [],
  );
});

test("the page holds one Limits of section for each agent and chat module, with at least one row", () => {
  const headings = [...read(LIMITS).matchAll(/^## (.+)$/gm)].map((m) => m[1] ?? "");
  assert.ok(MODULE_LIMITS.length > 0);
  assert.equal(new Set(MODULE_LIMITS).size, MODULE_LIMITS.length, "two modules share a heading");
  for (const heading of MODULE_LIMITS) {
    assert.ok(heading.startsWith("Limits of "), `${heading}: not a Limits of heading`);
    assert.equal(headings.filter((found) => found === heading).length, 1, `${heading}: sections`);
    assert.ok(limitsRows(heading).length > 0, `${heading}: no row`);
  }
});

test("every limit says whether an issue looks into it", () => {
  const headings = [...read(LIMITS).matchAll(/^## (.+)$/gm)].map((m) => m[1] ?? "");
  const tables = headings.filter((heading) => heading !== "Not checked");
  for (const heading of MODULE_LIMITS) assert.ok(tables.includes(heading), heading);
  assert.ok(tables.length >= 4, `${headings}`);
  const issue = /^\[#(\d+)\]\(https:\/\/github\.com\/duqaXxX\/pardner\/issues\/\1\)$/;
  for (const heading of tables) {
    // Every table of the section, on its pages or in it: the column is found by its header, since
    // a table may carry others beside it.
    for (const table of limitsTables(heading)) {
      const column = table.header.indexOf("Looked into");
      assert.ok(column >= 0, `${heading}: no Looked into column`);
      for (const row of table.rows) {
        const cell = row[column] ?? "";
        assert.ok(cell === "none" || issue.test(cell), `${heading}: ${row[0]}: ${cell}`);
      }
    }
  }
});

test("every limit of the Agent SDK names the claims that check it, or why a person must", () => {
  // `readLimits` throws on a cell that is neither backticked claim ids nor `by hand: <why>`.
  const limits = readLimits();
  assert.equal(limits.length, limitsRows(CLAUDE_LIMITS).length);
  const known = new Map(CLAIMS.map((claim) => [claim.id, claim.kind]));
  for (const limit of limits) {
    for (const id of limit.checkedBy) {
      assert.equal(known.get(id), "limit", `${limit.name}: ${id} is not a limit claim`);
    }
    assert.ok(limit.checkedBy.length > 0 || (limit.byHand ?? "").length > 0, limit.name);
  }
});

test("every limit claim checks a row of the Agent SDK section", () => {
  const named = new Set(readLimits().flatMap((limit) => limit.checkedBy));
  const missing = CLAIMS.filter((claim) => claim.kind === "limit" && !named.has(claim.id));
  assert.deepEqual(
    missing.map((claim) => claim.id),
    [],
  );
});

test("every markdown file is written in English", () => {
  const found = DOCS.flatMap((doc) =>
    markdownParagraphs(read(doc))
      .filter(isNotEnglish)
      .map((paragraph) => `${relative(ROOT, doc)}: ${excerpt(paragraph)}`),
  );
  assert.deepEqual(found, []);
});
