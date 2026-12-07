/** The texts of the Markdown fixtures (`fixtures/*.json`), for the tests of the view, which draw what the parser's tests read. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const FOLDER = join(import.meta.dirname, "fixtures");
// The three fixtures whose cases are whole texts; `inline-urls.json` holds addresses.
const FILES = ["block-structure", "inline-structure", "pieces"];

interface Case {
  input?: string;
  /** A text written as each string `n` times in turn, so that a text over the cap is not 16,000 characters of fixture. */
  parts?: [string, number][];
}

/** Every text the fixtures hold, the ones made of `parts` included, each once and in file order. */
export function fixtureTexts(): string[] {
  const texts = new Set<string>();
  for (const file of FILES) {
    const { cases } = JSON.parse(readFileSync(join(FOLDER, `${file}.json`), "utf8")) as {
      cases: Case[];
    };
    for (const { input, parts } of cases) {
      if (input !== undefined) texts.add(input);
      else if (parts) texts.add(parts.map(([part, times]) => part.repeat(times)).join(""));
    }
  }
  return [...texts];
}

/** The texts that carry what an attacker would send: a script, a handler, an element, a scheme a page must not follow. */
export const hostileFixtureTexts = (): string[] =>
  fixtureTexts().filter((text) =>
    /javascript:|<script|onerror|onload|<img|data:text|file:|<iframe|<svg|<a |<style|\bon\w+=/i.test(
      text,
    ),
  );
