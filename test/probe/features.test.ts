import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CLAIMS } from "../../probe/claims.ts";
import { byHand, FEATURES, features, testModuleExists } from "../../probe/features.ts";
import { tempDirSync } from "../support/temp.ts";

/** A function of a features page: its heading and the list of its four fields. */
function fn(
  name: string,
  fields: { tests?: string; probe?: string; rests?: string; byHand?: string } = {},
): string {
  const { tests = "`test/a.test.ts`", probe = "P1", rests = "", byHand = "none" } = fields;
  const line = (label: string, value: string) => `- ${label}:${value === "" ? "" : ` ${value}`}`;
  return [
    `## ${name}`,
    "",
    line("Test suite", tests),
    line("Probe", probe),
    line("Rests on", rests),
    line("By hand", byHand),
    "",
  ].join("\n");
}

/** A features index in a scratch folder that links one page per text, in order; returns its path. */
function pagesAt(...pages: string[]): string {
  const dir = tempDirSync("pardner-test-probe-test-");
  mkdirSync(join(dir, "features"));
  const links = pages.map((_, i) => `- [Page ${i + 1}](features/page-${i + 1}.md)`);
  writeFileSync(join(dir, "features.md"), `# Features\n\n## Pages\n\n${links.join("\n")}\n`);
  pages.forEach((text, i) => {
    writeFileSync(join(dir, "features", `page-${i + 1}.md`), `# Page ${i + 1}\n\n${text}`);
  });
  return join(dir, "features.md");
}

test("every claim a row names exists, and every claim that is not a limit's is named", () => {
  const known = new Set(CLAIMS.map((c) => c.id));
  const mapped = new Set(features().flatMap((f) => [...f.claims]));
  for (const id of mapped) assert.ok(known.has(id), `${id} is not in CLAIMS`);
  // The claims `L1` and on check a row of docs/limits.md, which maps them; a feature row may
  // name one too.
  for (const subject of CLAIMS.filter((c) => c.kind !== "limit")) {
    assert.ok(mapped.has(subject.id), `${subject.id} is named by no row of docs/features.md`);
  }
});

for (const feature of features()) {
  test(`every row names test modules that exist [${feature.name.slice(0, 40)}]`, () => {
    assert.ok(
      feature.tests.length > 0,
      "a feature no test covers still names where its checks live",
    );
    for (const module of feature.tests) assert.ok(testModuleExists(module), module);
  });
}

test("a by hand Probe cell is read and listed in the checklist with its reason", () => {
  const path = pagesAt(
    `${fn("A", { probe: "by hand: needs the extension", rests: "`/chrome`" })}${fn("B")}`,
  );
  assert.deepEqual(
    features(path).map((f) => [f.claims, f.notApplicable, f.probeByHand]),
    [
      [[], null, "needs the extension"],
      [["P1"], null, null],
    ],
  );
  const text = byHand(path);
  assert.ok(text.includes("  [ ] A") && text.includes("needs the extension"));
  assert.ok(!text.includes("  [ ] B"));
});

test("the checklist lists only what is left by hand", () => {
  const path = pagesAt(
    `${fn("A", { probe: "P1, L2" })}${fn("B", { probe: "n/a: chat only", byHand: "Look at it" })}`,
  );
  assert.deepEqual(
    features(path).map((f) => [f.claims, f.notApplicable]),
    [
      [["P1", "L2"], null],
      [[], "chat only"],
    ],
  );
  const text = byHand(path);
  assert.ok(text.includes("B") && text.includes("Look at it") && !text.includes("  [ ] A"));
});

test("the checklist prints a function as the table's row was printed", () => {
  const path = pagesAt(
    fn("A thing", { probe: "by hand: needs a phone", rests: "`/chrome`", byHand: "Tap it" }),
  );
  assert.equal(
    byHand(path),
    [
      "Checked by nothing automatic (docs/features.md), when the feature or the chat changes:",
      "",
      "  [ ] A thing",
      "      the probe cannot see it: needs a phone",
      "      how: Tap it",
    ].join("\n"),
  );
});

test("a Rests on cell is read as names, and a cell of anything else is an error", () => {
  const path = pagesAt(fn("A", { rests: "`Query.setModel`, `/chrome`" }));
  assert.deepEqual(features(path)[0]?.restsOn, ["Query.setModel", "/chrome"]);
  const bad = pagesAt(fn("A", { rests: "Query.setModel" }));
  assert.match(features(bad)[0]?.restsOnError ?? "", /Rests on/);
});

test("the pages are read in the order the index links them", () => {
  const path = pagesAt(fn("First"), fn("Second") + fn("Third"));
  assert.deepEqual(
    features(path).map((f) => f.name),
    ["First", "Second", "Third"],
  );
});

test("a fenced block under a function is skipped, both of its fences too", () => {
  const path = pagesAt(
    `${fn("A").trimEnd()}\n\n\`\`\`sh\n- Probe: not a field\nnpm test\n\`\`\`\n\n~~~\nmore\n~~~\n\n${fn("B")}`,
  );
  assert.deepEqual(
    features(path).map((f) => f.name),
    ["A", "B"],
  );
});

test("the text under a function's Details heading is not read as fields", () => {
  const path = pagesAt(
    `${fn("A").trimEnd()}\n\n### Details\n\n- Probe: not a field\n- Two text blocks.\n\n${fn("B")}`,
  );
  assert.deepEqual(
    features(path).map((f) => f.name),
    ["A", "B"],
  );
});

test("an empty field is written with no trailing space and reads as empty", () => {
  const path = pagesAt(fn("A", { tests: "", byHand: "" }));
  assert.match(readFileSync(join(path, "..", "features", "page-1.md"), "utf8"), /^- Rests on:$/m);
  assert.deepEqual(features(path)[0]?.tests, []);
});

test("an index that links no page is an error not an empty map", () => {
  const dir = tempDirSync("pardner-test-probe-test-");
  writeFileSync(join(dir, "features.md"), "# Features\n\nNo pages.\n");
  assert.throws(() => features(join(dir, "features.md")), /no page/);
  assert.equal(FEATURES.endsWith("features.md"), true);
});

const CELLS: [string, string][] = [
  ["none", "none"],
  ["empty", ""],
  ["a mix of ids and n/a", "P1, n/a: chat only"],
  ["n/a with no reason", "n/a:"],
  ["a lowercase id", "p1"],
  ["a claim id with text", "P1 and more"],
  ["a reason that names a claim", "n/a: chat only, P1"],
  ["a repeated id", "P1, P1"],
  ["by hand with no reason", "by hand:"],
  ["a by hand reason that names a claim", "by hand: see L2"],
];

for (const [name, cell] of CELLS) {
  test(`a Probe cell that is neither claim ids nor n/a with a reason is an error [${name}]`, () => {
    assert.throws(() => features(pagesAt(fn("Row A", { probe: cell }))), /Row A/);
  });
}

const BROKEN: [string, string][] = [
  ["a field missing", "## Row A\n\n- Test suite: `test/a.test.ts`\n- Probe: P1\n- By hand: none\n"],
  ["a field twice", `${fn("Row A").trimEnd()}\n- Probe: P2\n`],
  ["an unknown field", `${fn("Row A").trimEnd()}\n- Notes: x\n`],
  ["a line that is not a field", `${fn("Row A").trimEnd()}\nSome words.\n`],
  ["a field with no label", `${fn("Row A").trimEnd()}\n- no colon here\n`],
  ["a function with no list", "## Row A\n"],
];

for (const [name, text] of BROKEN) {
  test(`a function that is not its four fields is an error [${name}]`, () => {
    // A function dropped in silence would leave both the checks and the checklist.
    assert.throws(() => features(pagesAt(text)), /Row A/);
  });
}
