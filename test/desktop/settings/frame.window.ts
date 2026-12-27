/**
 * The Settings window's frame in a real window (P9 design 4.5):
 * its list of seven panes, the pane it is opened and opened again on, the keys that close it and the
 * appearance. The last case loads the app's own built page, as the Settings window does.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Content } from "../../../app/host-interface.ts";
import { problems } from "../window/components.ts";
import { openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { asked, called, open, type PaneName, PREFS, shows, texts } from "./settings-page.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

const PANES: [PaneName, string][] = [
  ["General", "How Pardner looks, what its panels show and when it asks before sending."],
  ["Profile", "How you appear on every device of yours."],
  ["Devices", "Every device that holds your keys."],
  ["Relay", "The relay this Mac talks to."],
  ["Bots", "Every bot that holds your keys."],
  [
    "Notifications",
    "What Pardner tells you while you are in another app. All but Updates apply to all your devices.",
  ],
  ["About", "The versions of Pardner on this Mac, your bots and their relays."],
];

const chosen = () => texts(page, "nav button[aria-current=page] > span:not(.pd-settings-mark)");
const header = async () => [
  ...(await texts(page, ".pd-pane h2")),
  ...(await texts(page, ".pd-pane header p")),
];
/** Presses Escape and says how often the page asked to close, once it has had the key. */
const pressEscape = async () => {
  await page.press("Escape");
  return (await asked(page, "closeWindow")).length;
};

test("the window is headed Settings and lists seven panes in order, the opened one chosen", async () => {
  await open(page);
  assert.deepEqual(await texts(page, "nav h1"), ["Settings"]);
  assert.deepEqual(
    await texts(page, "nav button > span:not(.pd-settings-mark)"),
    PANES.map(([name]) => name),
  );
  assert.deepEqual(await chosen(), ["General"]);
  assert.equal(await page.eval("document.title"), "Settings");
  assert.deepEqual(await problems(page), []);
});

test("each pane has its title and the line under it, from the list and from what opened it", async () => {
  await open(page);
  for (const [name, subtitle] of PANES) {
    await page.click(`nav button:nth-of-type(${PANES.findIndex(([n]) => n === name) + 1})`);
    await shows(page, name);
    assert.deepEqual(await header(), [name, subtitle]);
    assert.deepEqual(await chosen(), [name]);
  }
  for (const [name, subtitle] of PANES) {
    await open(page, name);
    assert.deepEqual(await header(), [name, subtitle]);
    assert.deepEqual(await chosen(), [name]);
  }
  assert.deepEqual(await problems(page), []);
});

test("the page asks the link, once, to say again what a window opened late has not heard", async () => {
  await open(page);
  await called(page, "sync");
  await page.click("nav button:nth-of-type(4)");
  await shows(page, "Relay");
  assert.equal((await asked(page, "sync")).length, 1);
});

test("an open window asked for again shows the pane it is told", async () => {
  await open(page, "Relay");
  for (const [content, title] of [
    [{ kind: "settings", pane: "Bots" }, "Bots"],
    [{ kind: "settings" }, "General"],
  ] as const) {
    await page.set({ windowContent: content satisfies Content });
    await page.emit("window:content-changed", undefined);
    await shows(page, title);
    assert.deepEqual(await chosen(), [title]);
  }
});

test("Escape closes the window, on every pane", async () => {
  for (const [name] of PANES) {
    await open(page, name);
    assert.equal(await pressEscape(), 1, name);
  }
});

test("an Escape that ends a composition, or one a pane took, does not close the window", async () => {
  await open(page, "Devices");
  await page.eval(`(() => { document.body.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true })); })()`);
  assert.deepEqual(await asked(page, "closeWindow"), []);
  // A page with its own use of Escape takes it on the document, before the window hears it.
  await page.eval(`(() => { globalThis.take = (e) => { if (e.key === "Escape") e.preventDefault(); };
    document.addEventListener("keydown", globalThis.take); })()`);
  assert.equal(await pressEscape(), 0);
  await page.eval("(() => { document.removeEventListener('keydown', globalThis.take); })()");
  assert.equal(await pressEscape(), 1);
});

test("the appearance is the one the settings say, and follows a change", async () => {
  const theme = () => page.eval("document.documentElement.dataset.theme");
  const ground = () => page.style("body", "background-color");
  await open(page, "General", { prefs: { ...PREFS, appearance: "Dark" } });
  await page.until("document.documentElement.dataset.theme === 'dark'");
  const dark = await ground();
  await page.emit("prefs:changed", PREFS);
  await page.until("document.documentElement.dataset.theme === 'light'");
  assert.notEqual(await ground(), dark);
  assert.equal(await theme(), "light");
});

test("the app's own build serves the Settings page to the Settings window", async (t) => {
  const app = await openPage();
  t.after(() => app.close());
  const content: Content = { kind: "settings" };
  await app.load(
    "index.html",
    {
      windowContent: content,
      prefs: PREFS,
      loginItem: "not-registered",
      sync: undefined,
      closeWindow: undefined,
    },
    { kind: "settings", content },
  );
  await shows(app, "General");
  assert.equal(await app.eval("location.href"), "app://settings/index.html");
  assert.equal(await app.style("nav", "width"), "210px", "its stylesheet is there");
  assert.equal(await app.style("body", "font-size"), "14px");
});
