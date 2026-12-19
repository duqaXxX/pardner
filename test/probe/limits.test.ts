import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readLimits } from "../../probe/limits.ts";
import { LIMITS_HEADING } from "../../src/agent/claude/module.ts";
import { tempDirSync } from "../support/temp.ts";

function pageAt(text: string): string {
  const path = join(tempDirSync("pardner-test-probe-test-"), "limits.md");
  writeFileSync(path, text);
  return path;
}

const HEAD =
  "| What differs | In the terminal | From the chat | Checked by | Looked into |\n|---|---|---|---|---|\n";

test("every table of the Agent SDK section is read, subsections included", () => {
  const path = pageAt(
    `# Limits\n\n## ${LIMITS_HEADING}\n\nText.\n\n` +
      `${HEAD}| A | x | Not offered | \`P23\` | none |\n| B | y | Stopped | \`L1\`, \`L2\` | none |\n\n` +
      `### More\n\n${HEAD}| C | z | Hidden | by hand: the chat draws it | none |\n\n` +
      `## Limits of a chat\n\n${HEAD}| D | w | not read | \`L9\` | none |\n`,
  );
  assert.deepEqual(readLimits(path), [
    {
      name: "A",
      text: "Not offered",
      checkedBy: ["P23"],
      byHand: null,
      restsOn: [],
      restsOnError: null,
    },
    {
      name: "B",
      text: "Stopped",
      checkedBy: ["L1", "L2"],
      byHand: null,
      restsOn: [],
      restsOnError: null,
    },
    {
      name: "C",
      text: "Hidden",
      checkedBy: [],
      byHand: "the chat draws it",
      restsOn: [],
      restsOnError: null,
    },
  ]);
});

test("a Rests on column is read, and an unreadable cell is an error", () => {
  const head =
    "| What differs | In the terminal | From the chat | Checked by | Looked into | Rests on |\n|---|---|---|---|---|---|\n";
  const page = (row: string) => pageAt(`# Limits\n\n## ${LIMITS_HEADING}\n\n${head}${row}\n`);
  assert.deepEqual(
    readLimits(page("| A | x | y | `L1` | none | `Query.stopTask`, `/rewind` |")).map(
      (l) => l.restsOn,
    ),
    [["Query.stopTask", "/rewind"]],
  );
  assert.deepEqual(
    readLimits(page("| A | x | y | `L1` | none |  |")).map((l) => l.restsOn),
    [[]],
  );
  const unreadable = readLimits(page("| A | x | y | `L1` | none | Query.stopTask |"));
  assert.deepEqual(unreadable[0]?.restsOn, []);
  assert.match(unreadable[0]?.restsOnError ?? "", /Rests on/);
});

const BAD: [string, string][] = [
  ["a cell that names nothing", "| A | x | y | none | none |"],
  ["an empty cell", "| A | x | y |  | none |"],
  ["a claim id in no backticks", "| A | x | y | L1 | none |"],
  ["a claim id with words around it", "| A | x | y | `L1` and more | none |"],
  ["a hand check with no reason", "| A | x | y | by hand: | none |"],
  ["a row with a cell short", "| A | x | y | `L1` |"],
];

for (const [name, row] of BAD) {
  test(`a Checked by cell that cannot be read is an error [${name}]`, () => {
    const path = pageAt(`## ${LIMITS_HEADING}\n\n${HEAD}${row}\n`);
    assert.throws(() => readLimits(path));
  });
}

test("a page with no section, no row or no Checked by column is an error", () => {
  assert.throws(() =>
    readLimits(pageAt(`## Limits of a chat\n\n${HEAD}| A | x | y | \`L1\` | none |\n`)),
  );
  assert.throws(() => readLimits(pageAt(`## ${LIMITS_HEADING}\n\nNo table.\n`)));
  assert.throws(() =>
    readLimits(
      pageAt(
        `## ${LIMITS_HEADING}\n\n| What differs | In the terminal | From the chat | Looked into |\n|---|---|---|---|\n| A | x | y | none |\n`,
      ),
    ),
  );
});

/** A limits index in a scratch folder, with the pages it links in the Agent SDK section, in order. */
function indexWithPages(pages: string[], own = "", elsewhere = ""): string {
  const dir = tempDirSync("pardner-test-probe-test-");
  mkdirSync(join(dir, "limits"));
  pages.forEach((text, i) => {
    writeFileSync(
      join(dir, "limits", `page-${i + 1}.md`),
      `# Page ${i + 1}\n\n## The rows\n\n${text}`,
    );
  });
  const links = pages.map((_, i) => `- [Page ${i + 1}](limits/page-${i + 1}.md)`).join("\n");
  const path = join(dir, "limits.md");
  writeFileSync(
    path,
    `# Limits\n\n## ${LIMITS_HEADING}\n\nText.\n\n${links}\n\n${own}## Limits of a chat\n\n${elsewhere}`,
  );
  return path;
}

test("the pages the section links are read in the order of its links, then the section's own tables", () => {
  const path = indexWithPages(
    [`${HEAD}| B | y | two | \`L2\` | none |\n`, `${HEAD}| C | z | three | \`L3\` | none |\n`],
    `${HEAD}| A | x | own | \`L1\` | none |\n\n`,
  );
  assert.deepEqual(
    readLimits(path).map((l) => [l.name, l.text]),
    [
      ["B", "two"],
      ["C", "three"],
      ["A", "own"],
    ],
  );
});

test("a long cell's link to its whole text is cut from the text", () => {
  const path = indexWithPages([
    `${HEAD}| A | x | The first sentence. [More](#a) | \`L1\` | none |\n| B | y | Plain [text](#b). | \`L2\` | none |\n\n### A\n\nThe first sentence. And the rest.\n`,
  ]);
  assert.deepEqual(
    readLimits(path).map((l) => l.text),
    ["The first sentence.", "Plain [text](#b)."],
  );
});

// A page no section links is not read here: `test/docs.test.ts` fails on it, so that it is never left out in silence.
test("a page another section links is not read as one of the Agent SDK section", () => {
  const dir = tempDirSync("pardner-test-probe-test-");
  mkdirSync(join(dir, "limits"));
  writeFileSync(join(dir, "limits", "chat.md"), `# Chat\n\n${HEAD}| X | x | y | none | none |\n`);
  writeFileSync(
    join(dir, "limits.md"),
    `## ${LIMITS_HEADING}\n\n${HEAD}| A | x | y | \`L1\` | none |\n\n## Limits of a chat\n\n- [Chat](limits/chat.md)\n`,
  );
  assert.deepEqual(
    readLimits(join(dir, "limits.md")).map((l) => l.name),
    ["A"],
  );
});

test("a table of a page that cannot be read is an error naming limits.md", () => {
  const noColumn = indexWithPages([
    "| What differs | In the terminal | From the chat | Looked into |\n|---|---|---|---|\n| A | x | y | none |\n",
  ]);
  assert.throws(() => readLimits(noColumn), /limits\.md.*lacks/);
  const badCell = indexWithPages([`${HEAD}| A | x | y | none | none |\n`]);
  assert.throws(() => readLimits(badCell), /limits\.md.*neither claim ids/);
  const empty = indexWithPages([`${HEAD}`]);
  assert.throws(() => readLimits(empty), /limits\.md.*hold no row/);
});

test("a cell with an escaped bar is one cell", () => {
  const path = indexWithPages([`${HEAD}| A | \`a \\| b\` | y | \`L1\` | none |\n`]);
  assert.deepEqual(
    readLimits(path).map((l) => l.name),
    ["A"],
  );
});

test("a row with no closing bar keeps its last cell, and a page linked twice is read once", () => {
  const path = indexWithPages([`${HEAD}| A | x | y | \`L1\` | none\n`]);
  writeFileSync(path, `${readFileSync(path, "utf8")}\n- [Again](limits/page-1.md#the-rows)\n`);
  assert.deepEqual(
    readLimits(path).map((l) => [l.name, l.checkedBy]),
    [["A", ["L1"]]],
  );
});

test("a page the section links but that is missing is an error", () => {
  const path = indexWithPages([`${HEAD}| A | x | y | \`L1\` | none |\n`]);
  writeFileSync(path, `${readFileSync(path, "utf8").replace("page-1.md", "gone.md")}`);
  assert.throws(() => readLimits(path), /ENOENT/);
});
