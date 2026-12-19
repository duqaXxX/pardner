/**
 * Downloads (design 4.1, layer 5): a page starts three of them, one of each kind it can start, and
 * every one is cancelled before it writes (measured, 14). A control run takes the app's refusal
 * off and saves them, to show the suite sees a file written.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDirSync } from "../../support/temp.ts";
import { testPages } from "./pages.ts";
import { runScenario } from "./run.ts";

async function download(saveDownloads: boolean) {
  const downloads = join(tempDirSync("pardner-test-downloads-"), "files");
  mkdirSync(downloads);
  const outcome = await runScenario({
    name: "page",
    options: { pages: testPages() },
    params: { page: "download.html", downloads, saveDownloads },
  });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  return {
    ...(outcome.result as {
      downloadEvents: { prevented: boolean }[];
      downloaded: string[];
      profileMarked: string[];
    }),
    downloads,
  };
}

test("each of the three downloads a page starts is cancelled and writes nothing", async () => {
  const run = await download(false);
  assert.deepEqual(run.downloadEvents, [
    { prevented: true },
    { prevented: true },
    { prevented: true },
  ]);
  assert.deepEqual(run.downloaded, []);
  assert.deepEqual(run.profileMarked, [], "no file of the profile holds a download's body");
});

test("control: with the refusal taken off the same page's downloads are written", async () => {
  const run = await download(true);
  assert.equal(run.downloadEvents.length, 3);
  assert.ok(run.downloaded.length >= 2, run.downloaded.join());
  assert.ok(run.downloaded.some((file) => readFileSync(file, "utf8").includes("mkmark")));
});
