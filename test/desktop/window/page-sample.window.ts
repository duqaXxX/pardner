/**
 * The sample page test (design 6): a page of the test build, on the fake host, in a real window
 * driven with real input events. It shows what a page test looks like and what the driver costs;
 * B4's component tests and every later part's are written the same way.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Prefs } from "../../../desktop/host-interface.ts";
import { openPage, type Page } from "./page-driver.ts";
import { testPages } from "./pages.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

const prefs: Prefs = {
  appearance: "Dark",
  githubPanel: false,
  menuBarItem: true,
  notifications: true,
  notifyWaiting: true,
  notifyDone: false,
  notifyUpdates: true,
  askBeside: true,
  columns: {},
};

test("the page draws what the fixture answers, and asks the host for it once", async () => {
  await page.load("sample.html", {
    appInfo: { name: "Fake Pardner", version: "1", computerName: "Mac", userName: "Ana" },
  });
  await page.until("document.getElementById('title').textContent !== ''");
  assert.equal(await page.text("#title"), "Fake Pardner");
  assert.deepEqual(await page.calls(), [{ method: "appInfo", argument: undefined }]);
});

test("a real click is a trusted event, and the page's call reaches the host with its argument", async () => {
  await page.load("sample.html", {
    appInfo: { name: "x", version: "1", computerName: "Mac", userName: "Ana" },
    setPrefs: undefined,
  });
  await page.click("#more");
  await page.until("document.getElementById('count').textContent === '1'");
  assert.equal(await page.eval("document.getElementById('more').dataset.trusted"), "true");
  await page.click("#more");
  await page.until("document.getElementById('count').textContent === '2'");
  assert.deepEqual((await page.calls()).slice(1), [
    { method: "setPrefs", argument: { notifyDone: true } },
    { method: "setPrefs", argument: { notifyDone: false } },
  ]);
});

test("typed text and a key reach a focused field as real key events", async () => {
  await page.load("sample.html", {
    appInfo: { name: "x", version: "1", computerName: "Mac", userName: "Ana" },
  });
  await page.click("#name");
  await page.type("hi");
  await page.until("document.getElementById('echo').textContent === 'hi'");
  await page.press("Enter");
  await page.until("document.getElementById('name').dataset.keys?.endsWith('Enter;')");
  assert.equal(await page.eval("document.getElementById('name').dataset.keys"), "h;i;Enter;");
});

test("a computed style and an event the host emits are read from the page", async () => {
  await page.load("sample.html", {
    appInfo: { name: "x", version: "1", computerName: "Mac", userName: "Ana" },
  });
  assert.equal(await page.style("#more", "color"), "rgb(10, 20, 30)");
  await page.emit("prefs:changed", prefs);
  await page.until("document.body.dataset.appearance === 'Dark'");
});

test("a call the fixtures do not answer shows in the page, and a load starts clean", async () => {
  await page.load("sample.html", {});
  await page.until("document.getElementById('title').textContent.startsWith('error')");
  assert.match(await page.text("#title"), /no fixture for appInfo/);
  await page.load("sample.html", {
    appInfo: { name: "again", version: "1", computerName: "Mac", userName: "Ana" },
  });
  await page.until("document.getElementById('title').textContent === 'again'");
  assert.equal((await page.calls()).length, 1, "the calls of the page before are gone");
});
