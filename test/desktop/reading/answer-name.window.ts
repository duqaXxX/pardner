/**
 * The answer name in a real page of the app (plan 2.2): Web Crypto's `digest` on the `app:` scheme, which is registered secure, gives
 * every answer-name vector of the protocol as it does in Node.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { fixture } from "./fixtures.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.load("reading-digest.html", {});
  await page.until("document.documentElement.dataset.ready === 'true'");
});
after(() => page.close());

test("the page is a secure context, which Web Crypto needs", async () => {
  assert.equal(await page.eval("secure"), true);
});

test("every answer-name vector of the protocol comes in the page", async () => {
  const cases = fixture<{ op: string; name: string; input: string; id: string; output: string }>(
    "vectors",
    "deletion",
  ).filter((c) => c.op === "answer-name");
  assert.ok(cases.length >= 2);
  for (const c of cases)
    assert.equal(
      await page.eval(`answer(${literal({ device: c.input, name: c.id })})`),
      c.output,
      c.name,
    );
});
