/**
 * The Rename form in a real window (P3, unit S4): a channel's name
 * and this Mac's, when Save is on, what it asks and what each answer does. The last case loads the app's own
 * built page, as the form window does.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Content } from "../../../app/host-interface.ts";
import { problems } from "../window/components.ts";
import { openPage, type Page } from "../window/page-driver.ts";
import { hostileTexts } from "../window/pages/hostile-texts.ts";
import { testPages } from "../window/pages.ts";
import { frames } from "../window/shell.ts";
import {
  asked,
  CHANNEL,
  called,
  DEVICES,
  type Form,
  holds,
  names,
  OTHER,
  off,
  on,
  open,
  PREFS,
  paste,
  says,
  text,
  value,
} from "./form-page.ts";

const channel: Form = { is: "rename", what: "channel", target: CHANNEL, current: "docs" };
const device: Form = { is: "rename", what: "device", current: "Mac one" };
const queued = { setName: { is: "queued", name: "01".repeat(16) } } as const;
const DEVICE_RULE = "Use up to 64 characters, with no hidden characters.";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

const words = async () => [
  await text(page, "h1"),
  await text(page, "label"),
  await page.eval("document.querySelector('input').ariaLabel"),
  await text(page, ".pd-field-hint"),
  await page.eval("document.title"),
  await page.eval(
    "[...document.querySelectorAll('button')].map((b) => [b.textContent, b.ariaLabel])",
  ),
];
const save = [["Save", "Save the name"]];

test("a channel's form opens filled with its name, with its words and no Cancel", async () => {
  await open(page, channel);
  assert.equal(await value(page), "docs");
  assert.deepEqual(await words(), [
    "Channel name",
    "Name",
    "Channel name",
    "Lowercase letters, digits, - and _. A space becomes a -.",
    "Rename Channel",
    save,
  ]);
  assert.deepEqual(await problems(page), []);
});

test("this Mac's form has its own words, and asks the link for no names", async () => {
  await open(page, device);
  assert.equal(await value(page), "Mac one");
  assert.deepEqual(await words(), [
    "This Mac's name",
    "Name",
    "This Mac's name",
    "The name your other devices show for this Mac.",
    "Rename This Mac",
    save,
  ]);
  assert.deepEqual(await asked(page, "sync"), []);
});

test("the field opens with the whole name selected, so what is typed replaces it", async () => {
  const selected = () =>
    page.eval(
      "[document.querySelector('input').selectionStart, document.querySelector('input').selectionEnd]",
    );
  for (const [form, current] of [
    [channel, "docs"],
    [device, "Mac one"],
  ] as const) {
    await open(page, form);
    assert.deepEqual(await selected(), [0, current.length]);
    // More than one key: the selection is made once, not again at each render.
    await page.type("web");
    await holds(page, "web");
  }
});

test("a name never set opens empty", async () => {
  await open(page, { is: "rename", what: "device" });
  assert.equal(await value(page), "");
  assert.equal(await off(page), true);
  await page.type("Mac");
  await on(page);
});

test("Save is on only for a name that differs from the one shown, once the log is read", async () => {
  await open(page, device, queued, false);
  await paste(page, "Mac two");
  assert.equal(await off(page), true, "the log is not read yet");
  await page.emit("link:devices", DEVICES);
  await on(page);
  for (const same of ["Mac one", " Mac one ", "", "  "]) {
    await paste(page, same);
    await page.until("document.querySelector('button[type=submit]').disabled");
    await page.type("\r");
    await paste(page, "Mac two");
    await on(page);
  }
  assert.deepEqual(await asked(page, "setName"), []);
});

test("a channel's name follows the rule and is asked for its channel", async () => {
  await open(page, channel, queued);
  await paste(page, " Web Site!");
  await holds(page, "-web-site");
  await says(page, ".pd-name-note", "Only a to z, 0 to 9, - and _ are allowed in a channel name.");
  await on(page);
  await page.type("\r");
  await called(page, "closeWindow");
  assert.deepEqual(await asked(page, "setName"), [
    { what: "channel", target: CHANNEL, text: "-web-site" },
  ]);
});

test("this Mac's name is what was typed, with its ends trimmed", async () => {
  await open(page, device, queued);
  await paste(page, "  Mac Two! \u{2003}");
  assert.equal(await value(page), "  Mac Two! \u{2003}", "no rule while typing");
  assert.equal(await text(page, ".pd-name-note"), null);
  await on(page);
  await page.click("button[type=submit]");
  await called(page, "closeWindow");
  assert.deepEqual(await asked(page, "setName"), [
    { what: "device", target: undefined, text: "Mac Two!" },
  ]);
});

test("this Mac's name has at most 64 characters, counted as code points", async () => {
  await open(page, device, queued);
  await paste(page, "\u{1F600}".repeat(65));
  await on(page);
  await page.type("\r");
  await says(page, ".pd-form-problem", DEVICE_RULE);
  assert.deepEqual(await asked(page, "setName"), [], "the host would refuse the shape");
  await paste(page, "\u{1F600}".repeat(64));
  await says(page, ".pd-form-problem", null);
  await page.type("\r");
  await called(page, "closeWindow");
  assert.deepEqual(await asked(page, "setName"), [
    { what: "device", target: undefined, text: "\u{1F600}".repeat(64) },
  ]);
});

test("a refusal is said for its target and the window stays", async () => {
  const bad = { setName: { is: "refused", why: "bad-input" } } as const;
  for (const [form, sentence] of [
    [channel, "Use only lowercase letters, digits, - and _, up to 80 characters."],
    [device, DEVICE_RULE],
  ] as const) {
    await open(page, form, bad);
    await paste(page, "other");
    await on(page);
    await page.type("\r");
    await says(page, ".pd-form-problem", sentence);
    await on(page);
    await page.set({ setName: { is: "refused", why: "not-member" } });
    await page.type("\r");
    await says(page, ".pd-form-problem", "This Mac is not a member of this channel.");
    assert.deepEqual(await asked(page, "closeWindow"), []);
  }
});

test("a channel is warned about another's name, never its own", async () => {
  await open(page, channel);
  await called(page, "sync");
  await names(page, { [CHANNEL]: "docs", [OTHER]: "web" });
  await paste(page, "web");
  await says(page, ".pd-name-warning", "Another of your channels is already called web.");
  await paste(page, "docs");
  await says(page, ".pd-name-warning", null);
});

test("this Mac's name is warned about nothing", async () => {
  await open(page, device);
  await names(page, { [OTHER]: "web" });
  await paste(page, "web");
  await holds(page, "web");
  assert.equal(await text(page, ".pd-name-warning"), null);
});

test("a hostile name now shown is the field's text alone", async () => {
  // A device name the contract takes: 64 code points at most.
  const hostile = hostileTexts("1").filter((t) => [...t].length <= 64 && !/[\r\n]/.test(t));
  assert.ok(hostile.length > 10);
  for (const current of hostile.slice(0, 5)) {
    await open(page, { is: "rename", what: "device", current });
    assert.equal(await value(page), current);
    assert.equal(
      await page.eval("document.querySelectorAll('img, a, iframe, style, svg').length"),
      0,
    );
  }
  assert.deepEqual(await page.eval("__hits"), []);
  assert.deepEqual(await problems(page), []);
});

test("the window keeps the height the person gave it: a form that only grows wider asks for none", async () => {
  await open(page, device);
  await called(page, "fitWindow");
  // A name one past the most: its sentence makes the form taller.
  await paste(page, "a".repeat(65));
  await on(page);
  await page.type("\r");
  await says(page, ".pd-form-problem", DEVICE_RULE);
  await called(page, "fitWindow", 2);
  const heights = await asked(page, "fitWindow");
  const size = () =>
    page.eval<[number, number]>(
      "(({ width, height }) => [width, height])(document.querySelector('form').getBoundingClientRect())",
    );
  const [width, height] = await size();
  await page.eval(`void (document.querySelector('form').style.width = '${width + 200}px')`);
  await frames(page);
  assert.deepEqual(await size(), [width + 200, height], "wider, and no taller");
  assert.deepEqual(await asked(page, "fitWindow"), heights);
});

test("a form drawn as a screen leaves by the screen's door once its act is done", async () => {
  await page.load(
    "form-screen.html",
    { ...queued, fitWindow: undefined, sync: undefined, closeWindow: undefined },
    { kind: "form", content: { kind: "form", form: device } },
  );
  await page.until("document.activeElement?.tagName === 'INPUT'");
  await page.emit("link:devices", DEVICES);
  await paste(page, "Mac two");
  await on(page);
  await page.type("\r");
  await page.until("document.body.dataset.left === 'screen'");
  assert.deepEqual(await asked(page, "closeWindow"), [], "not the window's own host");
  assert.deepEqual(await asked(page, "fitWindow"), [], "a screen has its own size");
});

test("the app's own build serves the form's page to the form window", async () => {
  const app = await openPage();
  try {
    const content: Content = { kind: "form", form: channel };
    await app.load(
      "index.html",
      { windowContent: content, fitWindow: undefined, sync: undefined, prefs: PREFS },
      { kind: "form", content },
    );
    await app.until("document.querySelector('h1')?.textContent === 'Channel name'");
    assert.equal(await app.eval("location.href"), "app://form/index.html");
    assert.equal(await app.style("input", "padding-left"), "10px", "its stylesheet is there");
    assert.equal(await app.style("body", "font-size"), "14px");
  } finally {
    await app.close();
  }
});
