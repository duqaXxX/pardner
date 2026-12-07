/**
 * `parse` against the Swift app: for each case of `fixtures/pieces.json` (how it was made is in the file) the
 * decision of the real `MarkdownBlocks.parse` is the expected tree: the pieces with their depth, bars, marker,
 * and body, the runs of every paragraph, heading and cell, and the addresses of the links. The tests read the
 * fixture and never run Swift.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { isKept } from "../../../desktop/pages/shared/markdown/links.ts";
import { parse } from "../../../desktop/pages/shared/markdown/parse.ts";
import type { Decision, Inline } from "../../../desktop/pages/shared/markdown/tree.ts";

interface Case {
  source: string;
  input?: string;
  parts?: [string, number][];
  decision: Decision;
}

const { produced, cases, gaps } = JSON.parse(
  readFileSync(new URL("fixtures/pieces.json", import.meta.url), "utf8"),
) as { produced: string; cases: Case[]; gaps: Case[] };

const textOf = (one: Case): string =>
  one.input ?? (one.parts ?? []).map(([text, times]) => text.repeat(times)).join("");

/** Every run of every paragraph, heading and cell of `decision`. */
function runs(decision: Decision): Inline[] {
  if (decision.type === "refused") return [];
  return decision.pieces.flatMap((piece) =>
    piece.body.type === "table"
      ? piece.body.table.rows.flat(2)
      : "inlines" in piece.body
        ? piece.body.inlines
        : [],
  );
}

test("the fixture holds over 1,000 whole texts from every source, and says where it comes from", () => {
  assert.ok(cases.length >= 1_000, `${cases.length} cases`);
  assert.match(produced, /macOS 27\.2\.1/);
  assert.match(produced, /Swift 6\.4\.2/);
  assert.match(produced, /2026-12-07/);
  assert.match(produced, /REAL file app\/Sources\/Screens\/MarkdownBlocks\.swift/);
  const sources = new Set(cases.map((one) => one.source));
  for (const source of ["hand", "found", "blocks", "depth", "blockfix", "inlinefix"])
    assert.ok(sources.has(source), source);
});

test("the fixture covers every kind of piece, every cap and every style", () => {
  const read = cases.flatMap((one) => (one.decision.type === "read" ? one.decision.pieces : []));
  for (const kind of ["paragraph", "heading", "code", "table", "rule"])
    assert.ok(
      read.some((piece) => piece.body.type === kind),
      kind,
    );
  assert.ok(read.some((piece) => piece.marker?.endsWith(".")));
  assert.ok(read.some((piece) => piece.marker === "•"));
  assert.ok(read.some((piece) => piece.bars > 1));
  assert.ok(read.some((piece) => piece.depth === 8 && piece.bars === 8));
  assert.ok(
    read.some((piece) => "inlines" in piece.body && piece.body.inlines[0]?.text.startsWith("…")),
    "an ellipsis",
  );
  assert.ok(read.some((piece) => piece.body.type === "table" && piece.body.table.columns >= 20));
  const all = cases.flatMap((one) => runs(one.decision));
  for (const key of ["emphasis", "strong", "strike", "link"] as const)
    assert.ok(all.filter((run) => run[key] !== undefined).length >= 30, key);
  assert.ok(all.some((run) => run.code === "ground"));
  assert.ok(all.some((run) => run.code === "muted"));
  assert.ok(cases.some((one) => one.decision.type === "read" && one.decision.links.length > 1));
  // The refusals: the size cap, a wide delimiter row, a thousand pieces and a table's cells.
  const refused = cases.filter((one) => one.decision.type === "refused");
  assert.ok(refused.length >= 15, `${refused.length} refusals`);
  assert.ok(refused.some((one) => textOf(one).length > 15_000));
  assert.ok(refused.some((one) => textOf(one).length < 2_000));
  assert.ok(
    cases.some((one) => one.decision.type === "read" && one.decision.pieces.length === 1_000),
  );
  assert.ok(
    cases.some((one) => one.decision.type === "read" && one.decision.pieces.length === 0),
    "a text read as no piece",
  );
});

test("every whole text is read as the Swift app reads it", () => {
  const failures: string[] = [];
  for (const one of cases) {
    const got = parse(textOf(one));
    try {
      assert.deepStrictEqual(got, one.decision);
    } catch {
      failures.push(
        `${JSON.stringify(textOf(one).slice(0, 200))}\n  got      ${JSON.stringify(got).slice(0, 600)}\n  expected ${JSON.stringify(one.decision).slice(0, 600)}`,
      );
    }
  }
  assert.deepEqual(failures.slice(0, 5), []);
  assert.equal(failures.length, 0);
});

test("the gaps are still gaps: what the port reads differently from Foundation is held, so that closing one is noticed", () => {
  assert.ok(gaps.length >= 15);
  for (const one of gaps) assert.notDeepEqual(parse(textOf(one)), one.decision, textOf(one));
});

test("every link of the fixture is an index into a list of addresses that pass isKept, and a link is never an address", () => {
  let offered = 0;
  for (const one of [...cases, ...gaps]) {
    const got = parse(textOf(one));
    if (got.type === "refused") continue;
    assert.equal(new Set(got.links).size, got.links.length, "one entry for each address");
    for (const address of got.links) assert.ok(isKept(address), address);
    for (const run of runs(got)) {
      if (run.link === undefined) continue;
      offered++;
      assert.ok(Number.isInteger(run.link) && run.link >= 0 && run.link < got.links.length);
    }
    // Every entry of the list is offered by some run: nothing is listed that the page cannot reach, and nothing is a link that is not listed.
    const used = new Set(runs(got).flatMap((run) => (run.link === undefined ? [] : [run.link])));
    assert.equal(used.size, got.links.length, JSON.stringify(textOf(one).slice(0, 100)));
  }
  assert.ok(offered > 100, `${offered} links`);
});
