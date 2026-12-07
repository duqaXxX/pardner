/**
 * The inline parser against Foundation: for each input of `fixtures/inline-structure.json` (how it was made is
 * in the file), the blocks of the block parser are read as the Swift view reads them (a paragraph, a heading, a
 * table cell through `Reader.inline`) and the runs must be the ones Foundation gave: text, emphasis, strong,
 * strike, code and link, and the addresses kept. The tests read the fixture and never run Swift.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { drawn, type Piece } from "./drawn.ts";

interface Case {
  input: string;
  source: string;
  pieces: Piece[];
  links: string[];
}

const { cases } = JSON.parse(
  readFileSync(new URL("fixtures/inline-structure.json", import.meta.url), "utf8"),
) as { cases: Case[] };

test("the fixture holds over 2,000 inputs from every source, with every style", () => {
  assert.ok(cases.length >= 2_000, `${cases.length} cases`);
  const sources = new Set(cases.map((one) => one.source));
  for (const source of ["hand", "emph", "link", "html", "auto", "ent", "table", "uni", "mix"])
    assert.ok(sources.has(source), source);
  const runs = cases.flatMap((one) =>
    one.pieces.flatMap((piece) =>
      piece.kind === "table" ? piece.rows.flat(2) : "runs" in piece ? piece.runs : [],
    ),
  );
  for (const key of ["emphasis", "strong", "strike", "code", "link"] as const)
    assert.ok(runs.filter((run) => run[key] !== undefined).length >= 30, key);
  assert.ok(runs.some((run) => run.code === "muted"));
  assert.ok(cases.some((one) => one.links.length > 1));
  assert.ok(runs.some((run) => run.text.includes("￼")) === false);
});

test("every input is read as Foundation reads it", () => {
  const failures: string[] = [];
  for (const one of cases) {
    const got = drawn(one.input);
    if (JSON.stringify(got) !== JSON.stringify({ pieces: one.pieces, links: one.links }))
      failures.push(
        `${JSON.stringify(one.input)}\n  got      ${JSON.stringify(got)}\n  expected ${JSON.stringify({ pieces: one.pieces, links: one.links })}`,
      );
  }
  assert.deepEqual(failures.slice(0, 5), []);
  assert.equal(failures.length, 0);
});
