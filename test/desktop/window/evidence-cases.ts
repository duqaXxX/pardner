/**
 * Tests made to fail on purpose, one for each way the evidence of a failure is taken. `evidence.window.ts` runs them in a `node --test`
 * of their own, with `PARDNER_TEST_FAILURES` set, and reads what they left. No suite runs this file: its name is neither `.test.ts`
 * nor `.window.ts`.
 */
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { openApp } from "../link/app-driver.ts";
import { phase } from "../link/page-side.ts";
import { openPage } from "./page-driver.ts";
import { pagesOfEveryKind, testPages } from "./pages.ts";
import { runScenario } from "./run.ts";

const FIXTURES = { appInfo: { version: "x", computerName: "Mac", userName: "Ana" } };

/** A page of the sample, closed by `t.after`: the evidence is taken before it. */
async function open(
  t: Parameters<typeof openApp>[0],
  options: { commandMs?: number } = {},
): ReturnType<typeof openPage> {
  const page = await openPage({ pages: testPages(), ...options });
  t.after(() => page.close());
  await page.load("sample.html", FIXTURES);
  return page;
}

test("a page test that passes", async (t) => {
  await open(t);
});

test('a: b/c "quoted" page test', async (t) => {
  const page = await open(t);
  assert.equal(await page.text("h1"), "never", "the page case's own error");
});

test("an eval that never answers", async (t) => {
  const page = await open(t, { commandMs: 10_000 });
  await page.eval("new Promise(() => {})");
});

test("a page whose thread is taken", async (t) => {
  const page = await open(t, { commandMs: 10_000 });
  // Taken for longer than the limit and the capture's steps together, then free again for `close`.
  await page.eval(
    "(setTimeout(() => { const end = Date.now() + 30_000; while (Date.now() < end); }, 0), 1)",
  );
  await page.eval("1");
});

test("a link test", async (t) => {
  const app = openApp(t);
  await app.until("the unpaired screen", phase("unpaired"));
  assert.fail("the link case's own error");
});

test("a scenario that ends well and a test that fails on its value", async () => {
  const outcome = await runScenario({
    name: "windows-restore",
    params: { step: "one" },
    options: { pages: pagesOfEveryKind() },
  });
  assert.equal(outcome.result, "never", "the scenario case's own error");
});

test("a scenario that throws", async () => {
  const outcome = await runScenario({ name: "throws" });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
});

test("a scenario that hangs", async () => {
  const outcome = await runScenario({ name: "hold", limitMs: 60_000 });
  assert.equal(outcome.exit.timedOut, false, "the hanging case's own error");
});

let refuse = false;
// Such a hook looks at a page its file holds open for all its tests: a test's own is closed by then. It stays open
// until the file ends, and every later failure would capture it too, so this case is the last.
let shared: Awaited<ReturnType<typeof openPage>> | undefined;
after(() => shared?.close());
afterEach(() => {
  if (!refuse) return;
  refuse = false;
  assert.fail("the file's own afterEach's error");
});

test("a page test its file's own afterEach fails", async () => {
  shared = await openPage({ pages: testPages() });
  await shared.load("sample.html", FIXTURES);
  refuse = true;
});
