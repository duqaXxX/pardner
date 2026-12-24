// biome-ignore-all lint/suspicious/noTemplateCurlyInString: the sites and samples are the text of source lines, which hold `${`
/**
 * Two guards on the code spans of the core's texts. A backtick span draws what stands in it as
 * typed, so a value a stranger can write (a folder, a file name, a branch, text the owner typed)
 * must reach the chat through `ChatProvider.code`, which writes a span nothing in it can end, and
 * never stand between backticks a template or a caller wrote. Only a value the daemon makes
 * (a closed word, a count, a version) may.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import * as texts from "../../src/core/texts.ts";

const CORE = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "core");

/** The text between each pair of backtick runs of one length, as CommonMark pairs them. */
function spansOf(text: string): string[] {
  const spans: string[] = [];
  const runs = [...text.matchAll(/`+/g)];
  let index = 0;
  while (index < runs.length) {
    const open = runs[index] as RegExpMatchArray;
    const close = runs.findIndex((run, later) => later > index && run[0].length === open[0].length);
    if (close < 0) {
      index += 1;
      continue;
    }
    const end = runs[close] as RegExpMatchArray;
    spans.push(text.slice((open.index as number) + open[0].length, end.index as number));
    index = close + 1;
  }
  return spans;
}

/** Every template string an export of `texts.ts` holds, by export name. */
function templatesOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value instanceof texts.Named) return [value.template];
  if (Array.isArray(value)) return value.flatMap(templatesOf);
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(templatesOf);
  return [];
}

/**
 * The fields the daemon makes: a field of another name may not stand in a span, so a new one is
 * reviewed into this list or, if a stranger can write it, filled with `chat.code` and left out of
 * the template's backticks.
 */
const OWN_FIELDS = new Set([
  "clear",
  "cli",
  "command",
  "counts",
  "error",
  "installed",
  "login",
  "logout",
  "mode",
  "name",
  "repair",
  "root",
  "session",
  "thread",
  "thread_ts",
  "version",
  "word",
]);

/** The `template: field` of each field that stands inside a code span and is not a daemon-made name. */
function fieldsInSpans(): string[] {
  const found: string[] = [];
  for (const [name, value] of Object.entries(texts)) {
    for (const template of templatesOf(value)) {
      for (const span of spansOf(template)) {
        for (const match of span.matchAll(/\{([a-z_]+)\}/g)) {
          const field = match[1] as string;
          if (!OWN_FIELDS.has(field)) found.push(`${name}: {${field}} stands in \`${span}\``);
        }
      }
    }
  }
  return found;
}

test("only a daemon-made field stands inside a code span of a template", () => {
  assert.deepEqual(fieldsInSpans(), []);
});

test("the span guard flags a field it has not been told is the daemon's", () => {
  assert.deepEqual(
    spansOf("Switched to `{branch}`, then `{word}`.").filter((span) => span === "{branch}"),
    ["{branch}"],
  );
  assert.deepEqual(spansOf("a `` ` `` b `c`"), [" ` ", "c"]);
  assert.deepEqual(spansOf("an unpaired ` backtick"), []);
});

/** Source files under `src/core`, as paths relative to it. */
function coreFiles(directory = CORE): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return coreFiles(path);
    return entry.name.endsWith(".ts") ? [relative(CORE, path)] : [];
  });
}

/** `source` with every comment line blanked, so that a comment's backticks and `${` are not code. */
function withoutComments(source: string): string {
  return source
    .split("\n")
    .map((line) => (/^\s*(\/\/|\/\*|\*)/.test(line) ? "" : line))
    .join("\n");
}

// A backtick written by hand into a string or a template: an escaped one (`\\``), or a quoted string literal that holds one. Any such
// line may be a value written between backticks by `+`, `${}` or `join`, so each is reviewed into the list below. A comment line is not
// code, and `texts.ts` is read by the first guard and by its own below.
const ESCAPED_BACKTICK = /\\`/;
const STRING_LITERAL = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g;

/** The trimmed text of each code line of `source` where a backtick is written by hand. */
function linesWithBacktickByValue(source: string): string[] {
  const lines = new Set<string>();
  for (const line of withoutComments(source).split("\n")) {
    const quoted = [...line.matchAll(STRING_LITERAL)].some((literal) => literal[0].includes("`"));
    if (ESCAPED_BACKTICK.test(line) || quoted) lines.add(line.trim());
  }
  return [...lines];
}

/**
 * The sites that write backticks around a value by hand, all of a value the daemon makes (an
 * agent's word, a command word, an instance name of a closed charset, a flag), by file and the
 * text of the line. A new site is reviewed into this list; one a stranger can write is written
 * with `chat.code` instead.
 */
const HAND_WRITTEN_SPANS: Readonly<Record<string, readonly string[]>> = {
  "guide.ts": [
    "const [first, ...others] = names.newSession.map((name) => `\\`${COMMAND_PREFIX}${name}\\``);",
    "offered.modelWord === null ? null : `\\`${COMMAND_PREFIX}${offered.modelWord} <name>\\``,",
    "offered.effortWord === null ? null : `\\`${COMMAND_PREFIX}${offered.effortWord} <level>\\``,",
    "offered.advisorWord === null ? null : `\\`${COMMAND_PREFIX}${offered.advisorWord} <name>|off\\``,",
    "offered.bypass ? `\\`${COMMAND_PREFIX}${WORD.bypass} on|off\\`` : null,",
    "offered.plan ? `\\`${COMMAND_PREFIX}${WORD.plan} on|off\\`` : null,",
  ],
  "flows/defaults.ts": [".map((word) => `\\`${COMMAND_PREFIX}${word}\\``);"],
  "updates.ts": ["name === null ? texts.UPDATE_DEFAULT_INSTANCE : `\\`${name}\\``,"],
  "commands.ts": [
    "if (word === WORD.shell) return line.startsWith(`\\`${SHELL_PREFIX}`);",
    "const open = `\\`${COMMAND_PREFIX}${word}`;",
    "return line.startsWith(`${open} `) || line.startsWith(`${open}\\``);",
  ],
  // A fence is always longer than any run of backticks in its text.
  "github/issue-body.ts": ['const fence = "`".repeat(longest + 1);'],
  "reply/words.ts": ['const fence = "`".repeat(Math.max(3, longest + 1));'],
  "shell.ts": ['const fence = "`".repeat(Math.max(3, longest + 1));'],
  "wizard.ts": [
    // The terminal wizard picks the quote mark that the value does not hold.
    'const quote = [\'"\', "\'", "`"].find((mark) => !value.includes(mark));',
    "const later = `Start it with \\`pardner${instanceFlag(instance)}\\`.\\n`;",
    "`Not installed. \\`pardner service install${instanceFlag(instance)}\\` does it later.\\n`,",
  ],
};

test("no template or concatenation of the core writes backticks around a value by hand", () => {
  const flagged: string[] = [];
  for (const file of coreFiles().filter((name) => name !== "texts.ts")) {
    const allowed = HAND_WRITTEN_SPANS[file] ?? [];
    for (const line of linesWithBacktickByValue(readFileSync(join(CORE, file), "utf8"))) {
      if (!allowed.includes(line)) flagged.push(`${file}: ${line}`);
    }
  }
  assert.deepEqual(flagged, []);
});

// `texts.ts` holds the templates, whose quoted strings carry backticks by design (the first guard reads them), and a few functions
// beside them. The templates' form, a string with a backtick in it, is no flag there: a lone backtick in a literal, or an escaped one, is.
test("no function of texts.ts writes backticks around a value by hand", () => {
  const lone = /"`"|'`'/;
  const flagged = withoutComments(readFileSync(join(CORE, "texts.ts"), "utf8"))
    .split("\n")
    .filter((line) => ESCAPED_BACKTICK.test(line) || lone.test(line));
  assert.deepEqual(flagged, []);
});

test("every site of the hand-written allowlist is still in its file", () => {
  for (const [file, allowed] of Object.entries(HAND_WRITTEN_SPANS)) {
    const found = linesWithBacktickByValue(readFileSync(join(CORE, file), "utf8"));
    for (const line of allowed) assert.ok(found.includes(line), `${file} no longer has: ${line}`);
  }
});

test("the hand-written guard sees a backtick written by hand in each form", () => {
  for (const source of [
    "const a = `\\`${value}\\``;",
    "const b = `Start \\`x${value}\\`.`;",
    'const c = "`" + value + "`";',
    "const d = `${open}\\``;",
    'const e = "The folder `" + folder + "` is gone.";',
    "const f = `\\`` + folder + `\\``;",
    'const g = ["`", folder, "`"].join("");',
    'const h = "\\`" + folder + "\\`";',
    "const i = '`' + folder + '`';",
  ]) {
    assert.ok(linesWithBacktickByValue(source).length > 0, source);
  }
  for (const source of [
    "// `${NAME}` in a comment",
    " * the `${NAME}` form",
    "const f = `${value} x`;",
  ]) {
    assert.deepEqual(linesWithBacktickByValue(source), [], source);
  }
});
