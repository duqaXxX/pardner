/**
 * What a failed window test leaves in the folder `PARDNER_TEST_FAILURES` names (CI design, sections 4 and 5): the tests of
 * `evidence-cases.ts` are run to their failures, in a `node --test` of their own.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import { setFailuresFolder } from "../../support/failures.ts";
import { tempDirSync } from "../../support/temp.ts";
import { type Exit, finish, launch, runScenario } from "./run.ts";

const folder = tempDirSync("pardner-test-evidence-");
let exit: Exit;

before(async () => {
  const cases = join(import.meta.dirname, "evidence-cases.ts");
  const child = launch(
    process.execPath,
    ["--test", "--test-isolation=none", "--test-reporter=spec", cases],
    // With `NODE_TEST_CONTEXT`, which this run's `node --test` sets, a nested one runs no tests.
    { PARDNER_TEST_FAILURES: folder, NODE_TEST_CONTEXT: undefined },
  );
  exit = await finish(child, 600_000);
});

/** The lines of the log under `title`, each as the file name it gives and the rest of the line. */
function logged(title: string): { name: string; rest: string }[] {
  return readFileSync(join(folder, "log.txt"), "utf8")
    .split("\n")
    .filter((line) => line.startsWith(`${title} | `))
    .map((line) => {
      const [name = "", ...rest] = line.slice(title.length + 3).split(" | ");
      return { name, rest: rest.join(" | ") };
    });
}

/** The pages captured under `title`, by URL: each has its image and, unless `html` is false, its HTML. */
function pages(title: string, { html = true } = {}): string[] {
  const files = readdirSync(folder);
  return logged(title).map(({ name, rest }) => {
    assert.ok(files.includes(`${name}.png`), `no image: ${title} | ${name} | ${rest}`);
    const image = readFileSync(join(folder, `${name}.png`));
    assert.deepEqual([...image.subarray(1, 4)], [...Buffer.from("PNG")], name);
    assert.equal(files.includes(`${name}.html`), html, `${title} | ${name} | ${rest}`);
    if (html) {
      const source = readFileSync(join(folder, `${name}.html`), "utf8");
      assert.ok(source.startsWith(`<!-- ${title} -->\n<html`), source.slice(0, 200));
    }
    return rest.split(" | ")[0] ?? "";
  });
}

test("each case fails with its own error, and the one that passes leaves nothing", () => {
  const output = `${exit.stdout}${exit.stderr}`;
  assert.equal(exit.timedOut, false, output);
  assert.equal(exit.code, 1, output);
  assert.match(output, /ℹ pass 1\n/);
  assert.match(output, /ℹ fail 8\n/);
  for (const error of [
    /the page case's own error/,
    /the file's own afterEach's error/,
    /eval: no answer in 10000 ms/,
    /the link case's own error/,
    /the scenario case's own error/,
    /the throwing scenario's own error/,
    /the hanging case's own error/,
  ])
    assert.match(output, error);
  // Two cases end on it: the eval that never answers, and the one on a page whose thread is taken.
  assert.ok((output.match(/eval: no answer in 10000 ms/g)?.length ?? 0) >= 2, output);
  assert.deepEqual(logged("a page test that passes"), []);
  // A driver's run is captured by its test's side alone, not again as it ends.
  const log = readFileSync(join(folder, "log.txt"), "utf8");
  assert.doesNotMatch(log, /^(page-driver|link-drive)\b/m);
});

test("every name in the folder is one the pinned upload takes", () => {
  for (const file of readdirSync(folder)) assert.match(file, /^[A-Za-z0-9._-]+$/);
});

test("a page test made to fail leaves the image and the HTML of its page, closed only afterwards", () => {
  assert.deepEqual(pages('a: b/c "quoted" page test'), ["app://main/sample.html"]);
});

test("a test that only its file's own afterEach fails leaves its page", () => {
  assert.deepEqual(pages("a page test its file's own afterEach fails"), ["app://main/sample.html"]);
});

test("a command that never answers fails at its limit, and its page is captured", () => {
  assert.deepEqual(pages("an eval that never answers"), ["app://main/sample.html"]);
});

test("a page whose thread is taken leaves its image, and one line about its HTML", () => {
  assert.deepEqual(pages("a page whose thread is taken", { html: false }), [
    "app://main/sample.html",
  ]);
  assert.match(
    logged("a page whose thread is taken")[0]?.rest ?? "",
    /no HTML: the HTML: no answer in 5000 ms$/,
  );
});

test("a link test made to fail leaves the app's pages", () => {
  assert.ok(pages("a link test").includes("app://main/"));
});

test("a scenario that ends well leaves its pages, a thread window's tabs included", () => {
  const urls = pages('windows-restore {"step":"one"}');
  assert.ok(
    urls.some((url) => url.startsWith("app://thread/")),
    urls.join(),
  );
});

test("a scenario that throws leaves its pages", () => {
  assert.ok(pages("throws").includes("app://main/"));
});

test("a scenario that hangs is captured before its limit", () => {
  assert.ok(pages("hold").includes("app://main/"));
});

test("the driver, imported in the app by a scenario's data, adds no listener to its process", async (t) => {
  setFailuresFolder(t, tempDirSync("pardner-test-evidence-"));
  const { result } = await runScenario({ name: "driver-import" });
  const { before, after } = result as Record<"before" | "after", Record<string, number>>;
  assert.ok((before.uncaughtException ?? 0) > 0, "Electron's own listener is counted");
  assert.deepEqual(after, before);
});
