/**
 * The sidebar's dot with `Update` in the app's own window, driven through the whole shell (`shell/app.tsx`): the app's update is the main
 * process's and reaches this window only as `versions:changed`, which the main kind must hear. A unit test of `anyUpdate` hands it a
 * state the window never receives; this one is told the event as the main process delivers it. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AppUpdate } from "../../../desktop/host-interface.ts";
import { openPage, type Page } from "../window/page-driver.ts";
import { open, paired } from "../window/shell.ts";

let page: Page;
before(async () => {
  page = await openPage();
  await page.resize(1400, 900);
});
after(() => page.close());

const OWN: AppUpdate = { keys: ["1a2b3c4d"], working: false };
const dot = () => page.eval<boolean>(`document.querySelector(".pd-side-update") !== null`);

test("the dot shows when a signed release is offered to the app, and goes while it installs or when nothing is offered", async () => {
  await open(page);
  await paired(page);
  assert.equal(await dot(), false, "no update known, no dot");

  await page.emit("versions:changed", {
    bots: [],
    appUpdate: { ...OWN, offer: { version: "0.19.0" } },
  });
  await page.until(`document.querySelector(".pd-side-update") !== null`);

  await page.emit("versions:changed", {
    bots: [],
    appUpdate: { ...OWN, offer: { version: "0.19.0" }, working: true },
  });
  await page.until(`document.querySelector(".pd-side-update") === null`);

  await page.emit("versions:changed", { bots: [], appUpdate: OWN });
  assert.equal(await dot(), false, "a state with no offer lights nothing");
});
