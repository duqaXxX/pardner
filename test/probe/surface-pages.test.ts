import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { loadSurface } from "../../probe/surface.ts";
import { tempDirSync } from "../support/temp.ts";

const HEAD =
  "| Owner | Member | Kind | Used in | Source | Checked by |\n|---|---|---|---|---|---|\n";
const row = (owner: string, member: string) =>
  `| \`${owner}\` | \`${member}\` | field | a.ts: x | measured | none |\n`;

/** An index in a scratch folder, with a page for each text, linked in order; returns its path. */
function indexAt(index: string, ...pages: string[]): string {
  const dir = tempDirSync("pardner-test-probe-test-");
  mkdirSync(join(dir, "sdk-surface"));
  const links = pages.map((_, i) => `- [Page ${i + 1}](sdk-surface/page-${i + 1}.md)`).join("\n");
  pages.forEach((text, i) => {
    writeFileSync(join(dir, "sdk-surface", `page-${i + 1}.md`), `# Page ${i + 1}\n\n${text}`);
  });
  const path = join(dir, "sdk-surface.md");
  writeFileSync(path, `# Surface\n\n## The table\n\n${links}\n\n${index}`);
  return path;
}

test("the surface is the tables of the pages the index links, in the order of its links", () => {
  const path = indexAt("", `${HEAD}${row("A", "b")}${row("C", "d")}`, `${HEAD}${row("E", "f")}`);
  assert.deepEqual(
    loadSurface(path).map((r) => `${r.owner}.${r.member}`),
    ["A.b", "C.d", "E.f"],
  );
});

test("a row listed on two pages is a row listed twice", () => {
  const path = indexAt("", `${HEAD}${row("A", "b")}`, `${HEAD}${row("A", "b")}`);
  assert.throws(() => loadSurface(path), /sdk-surface\.md: a row is listed twice/);
});

test("a linked page with no table is an error", () => {
  assert.throws(
    () => loadSurface(indexAt("", `${HEAD}${row("A", "b")}`, "No table here.\n")),
    /no table/,
  );
});

test("an index that links no page is read as the table it holds itself", () => {
  const dir = tempDirSync("pardner-test-probe-test-");
  writeFileSync(join(dir, "sdk-surface.md"), `# Surface\n\n${HEAD}${row("A", "b")}`);
  assert.deepEqual(
    loadSurface(join(dir, "sdk-surface.md")).map((r) => r.member),
    ["b"],
  );
});
