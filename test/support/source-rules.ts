/**
 * What two tests of the sources share: the desktop app's (`test/desktop/sources.test.ts`) and the reading model's
 * (`test/desktop/reading/sources.test.ts`). The rules of a file that runs on any engine and keeps nothing in it, and the follower of
 * the imports that run.
 */
import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, relative } from "node:path";
import { blank } from "./source-scan.ts";

const ROOT = join(import.meta.dirname, "..", "..");

/** A source text without its comments, with strings, templates and markup as written. */
export function withoutComments(path: string, source: string): string {
  if (path.endsWith(".css")) return source.replace(/\/\*[\s\S]*?\*\//g, " ");
  if (path.endsWith(".html")) return source.replace(/<!--[\s\S]*?-->/g, " ");
  return blank(source, { keepText: true });
}

/** A source text without its comments and the insides of its strings: what the code names. */
export function codeOf(path: string, source: string): string {
  return /\.(?:tsx?|jsx?|mjs|cjs)$/.test(path) ? blank(source) : withoutComments(path, source);
}

export type Rule = (path: string, source: string) => string[];

/** The words of `words` that appear in the comment-free text, each as the one place it is found. */
export function found(text: string, words: readonly RegExp[]): string[] {
  return words.flatMap((word) => (word.test(text) ? [String(word)] : []));
}

export const MODULE_SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g;

export function isNodeOrElectron(specifier: string): boolean {
  const first = specifier.split("/")[0] ?? "";
  return (
    specifier.startsWith("node:") ||
    first === "electron" ||
    (!specifier.startsWith(".") && builtinModules.includes(first))
  );
}

/** 3.4: no import of Electron or Node, no free use of `electron`, `process` or `require`. */
export const engineNeutral: Rule = (path, source) => {
  const text = withoutComments(path, source);
  const imports = [...text.matchAll(MODULE_SPECIFIER)]
    .map((match) => match[1] as string)
    .filter(isNodeOrElectron)
    .map((specifier) => `imports ${specifier}`);
  const names = found(codeOf(path, source), [
    // Not a property name (`{ process: 1 }`), not a member (`item.process`).
    /(?<![\w$.])(?:process|require|electron)\b(?!\s*:)/i,
    /\b(?:window|globalThis|self)\s*\.\s*(?:process|require|electron)\b/i,
  ]);
  return [...imports, ...names];
};

/** 4.3: nothing in the engine's storage. */
export const pageStorage: Rule = (path, source) =>
  found(withoutComments(path, source), [
    /localStorage/,
    /sessionStorage/,
    /indexedDB/i,
    /\bcaches\b/,
    /document\s*\.\s*cookie\b/,
  ]);

// An import or a re-export that runs: not `import type` nor `export type`. Under `verbatimModuleSyntax` one whose every name is a
// `type` runs its file too.
const RUNTIME_IMPORT =
  /(?:^|\n)\s*(?:import|export)\s+(?!type\s)(?:[^;'"]*?\bfrom\s+)?["']([^"']+)["']/g;

/** The files a script holds: `entry` and every file its imports run, each once; a package is named. */
export function closure(entry: string): { files: string[]; packages: string[] } {
  const seen = new Set<string>();
  const packages: string[] = [];
  const queue = [entry];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    const text = blank(readFileSync(file, "utf8"), { keepText: true });
    for (const [, specifier = ""] of text.matchAll(RUNTIME_IMPORT)) {
      if (specifier.startsWith(".")) queue.push(join(dirname(file), specifier));
      else packages.push(`${relative(ROOT, file)} imports ${specifier}`);
    }
  }
  return { files: [...seen], packages };
}
