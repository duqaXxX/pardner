/**
 * The link's log (P1 design 2.4): words of a closed list, and no other way out of the process from
 * the link's folder, so that no line can carry an argument, a payload, a key, a name or a path.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { writeLog } from "../../../desktop/link-node/log.ts";
import { blank } from "../../support/source-scan.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const OUTPUT = /\bconsole\b|\bprocess\s*\.\s*(?:stdout|stderr|emitWarning)\b/;

test("a word is one line of standard error", (t) => {
  const lines: unknown[][] = [];
  t.mock.method(console, "error", (...line: unknown[]) => lines.push(line));
  writeLog("store-write-failed");
  assert.deepEqual(lines, [["pardner link: store-write-failed"]]);
});

test("nothing in the link's folders writes out but this Mac's log.ts", () => {
  assert.ok(OUTPUT.test("console.log(1)") && OUTPUT.test("process.stdout.write(x)"));
  const writing = (folder: string) => {
    const files = readdirSync(join(ROOT, folder), { recursive: true, encoding: "utf8" }).filter(
      (name) => name.endsWith(".ts"),
    );
    assert.ok(files.includes("log.ts") && files.length > 3, folder);
    return files.filter((name) =>
      OUTPUT.test(blank(readFileSync(join(ROOT, folder, name), "utf8"), { keepText: true })),
    );
  };
  assert.deepEqual(writing("app/link"), []);
  assert.deepEqual(writing("desktop/link-node"), ["log.ts"]);
});

test("the iPhone's Swift shell writes the same words", () => {
  const code = (file: string) => blank(readFileSync(join(ROOT, file), "utf8"), { keepText: true });
  const quoted = (text: string) => [...text.matchAll(/"([^"]*)"/g)].map((one) => one[1]);
  const union = (file: string, type: string) =>
    quoted(code(file).split(`export type ${type} =`)[1]?.split(";")[0] ?? "");
  const swift = code("ios/Shell/LinkLog.swift").split("static let words: Set<String> = [")[1];
  const words = [
    ...union("app/link/link-store.ts", "LinkStoreNote"),
    ...union("app/link/log.ts", "LogWord"),
  ];
  assert.ok(words.length > 10);
  assert.deepEqual(quoted(swift?.split("]")[0] ?? "").sort(), words.sort());
});
