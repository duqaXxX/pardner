/**
 * Every folder a test creates starts with `pardner-test-`, so that what a killed run leaves in a
 * temp folder is known to be this suite's and can be swept: the product's own folders do not match.
 * The one other prefix is `/tmp/pt-`, the short folder of a test with a Unix socket, whose path has
 * a limit (src/core/lock.ts). The prefix is written as a literal in the call, where it can be read.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { test } from "node:test";
import { blank } from "./support/source-scan.ts";

const TESTS = import.meta.dirname;

// `support/temp.ts` passes its caller's prefix on, and this file holds the planted examples.
const EXEMPT = ["support/temp.ts", "temp-prefixes.test.ts"];

// A call that creates a folder, in the code or in the text of a script a test writes.
const CALL = /\b(?:mkdtemp|tempDir)(?:Disposable)?(?:Sync)?\(/g;
// What may follow it: the literal prefix, alone or joined to a folder.
const ALLOWED = /^\s*(?:join\(\s*(?:tmpdir\(\)|\w+),\s*)?["'`](?:pardner-test-|\/tmp\/pt-)/;

/** The calls of `source` that create a folder under another prefix, as `line: call`. */
function foreignPrefixes(source: string): string[] {
  const text = blank(source, { keepText: true });
  return [...text.matchAll(CALL)]
    .filter((call) => !ALLOWED.test(text.slice(call.index + call[0].length)))
    .map((call) => `${text.slice(0, call.index).split("\n").length}: ${call[0]}`);
}

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(?:[cm]?[jt]s|[jt]sx)$/.test(entry.name) ? [path] : [];
  });
}

test("the scan refuses another prefix and one it cannot read, and takes the two it knows", () => {
  for (const planted of [
    'mkdtempSync(join(tmpdir(), "awd-x-"))',
    'await mkdtemp(join(tmpdir(), "pardner-x-"))',
    'tempDirSync("pardner-x-")',
    'await tempDir("keyfile-")',
    'mkdtempSync("/tmp/awd-")',
    'mkdtempSync(join(folder, "image-"))',
    "tempDirSync(prefix)",
    "fs.mkdtempSync(join(tmpdir(), name))",
    'const script = `mkdtempSync(join(tmpdir(), "leaked-"));`;',
  ]) {
    assert.equal(foreignPrefixes(planted).length, 1, planted);
  }
  assert.deepEqual(foreignPrefixes('a();\ntempDirSync("x-");'), ["2: tempDirSync("]);
  for (const allowed of [
    'mkdtempSync(join(tmpdir(), "pardner-test-x-"))',
    'mkdtempSync(\n  join(tmp, "pardner-test-image-"),\n)',
    "tempDirSync(`pardner-test-$" + "{name}`)",
    'mkdtempSync("/tmp/pt-")',
    '// tempDirSync("awd-")',
    'import { mkdtempSync } from "node:fs";',
  ]) {
    assert.deepEqual(foreignPrefixes(allowed), [], allowed);
  }
});

test("every folder a test creates starts with pardner-test- or is /tmp/pt-", () => {
  const found = sources(TESTS).flatMap((path) => {
    const file = relative(TESTS, path).split(sep).join("/");
    if (EXEMPT.includes(file)) return [];
    return foreignPrefixes(readFileSync(path, "utf8")).map((call) => `test/${file}:${call}`);
  });
  assert.deepEqual(found, []);
});
