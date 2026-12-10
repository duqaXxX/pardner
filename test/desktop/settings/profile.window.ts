/**
 * The Profile pane in a real window (P9 design 4.5; `ProfilePane` and the triggers of `SettingsModel`):
 * what it shows of the link's profile, what commits the name, and the picture chosen, dropped and
 * removed. Its rules without a window are in `profile-model.test.ts`.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Events, Json } from "../../../desktop/host-interface.ts";
import type { Fixtures } from "../fake-host.ts";
import { png } from "../panels/png.ts";
import { problems } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { asked, called, open, press, shows, texts } from "./settings-page.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

const PERSON = "cd".repeat(32);
const NAME = "input[aria-label='Your name']";
const CHOOSE = "button[aria-label='Choose a picture']";
const REMOVE = "button[aria-label='Remove your picture']";
const FIELDS: Fixtures = {
  setProfile: { is: "queued", name: "01".repeat(16) },
  handoff: { relayAddress: "relay.example:8443", relayKey: "04", person: PERSON },
  personNameFits: true,
  writeClipboard: undefined,
};

const reading = (event: Events["link:reading"]) => page.emit("link:reading", event);
const write = (more: Record<string, Json> = {}) =>
  reading({
    is: "profile-write",
    value: {
      do: "profile-write",
      current: true,
      behind: false,
      base: true,
      notApplied: false,
      ...more,
    },
  });
const named = (name: string) =>
  reading({
    is: "names",
    value: {
      do: "names",
      names: [{ kind: 15, target: new Uint8Array(32).fill(1), name }],
    } as unknown as Json,
  });

const says = (selector: string, words: string | null) =>
  page.until(
    `(document.querySelector(${literal(selector)})?.textContent ?? null) === ${literal(words)}`,
  );
const holds = (value: string) =>
  page.until(`document.querySelector(${literal(NAME)}).value === ${literal(value)}`);
const off = (selector: string) =>
  page.eval<boolean>(`document.querySelector(${literal(selector)}).disabled`);
const calls = async () =>
  (await asked(page, "setProfile")) as { name?: string; picture?: unknown }[];

/** The pane on a current profile named `name`. */
async function current(name = "Ada", fixtures: Fixtures = {}): Promise<void> {
  await open(page, "Profile", { ...FIELDS, ...fixtures });
  await write();
  await named(name);
  await holds(name);
}

/** The whole name replaced, with the field focused as a person leaves it. */
const type = async (name: string) => {
  await page.click(NAME);
  await page.eval(
    `(() => { const input = document.querySelector(${literal(NAME)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${literal(name)});
      input.dispatchEvent(new InputEvent("input", { bubbles: true })); })()`,
  );
  await holds(name);
};

/** A drop of a file of `bytes` (or of `size` zero bytes) on the picture's row. */
const drop = (bytes: Uint8Array | number) =>
  page.eval(
    `(() => { const data = new DataTransfer();
      const content = new Uint8Array(${typeof bytes === "number" ? bytes : literal([...bytes])});
      data.items.add(new File([content], "picture.png"));
      const row = document.querySelector(${literal(CHOOSE)});
      for (const kind of ["dragover", "drop"])
        row.dispatchEvent(new DragEvent(kind, { dataTransfer: data, bubbles: true, cancelable: true })); })()`,
  );

test("before the profile is read the field and the picture are off, with the line why", async () => {
  await open(page, "Profile", FIELDS);
  await says(".pd-settings-note", "Reading your profile…");
  assert.equal(await off(NAME), true);
  assert.equal(await off(CHOOSE), true);
  assert.equal(
    await page.eval(`document.querySelector(${literal(NAME)}).placeholder`),
    "Set your name",
  );
  assert.equal(await page.eval(`document.querySelector(${literal(REMOVE)})`), null);
  await write({ current: false, behind: true });
  await says(".pd-settings-note", "Your profile from your other devices is still being read.");
  await write({ base: false });
  await page.until("!document.querySelector('.pd-settings-note')");
  assert.deepEqual(await texts(page, ".pd-picture-title, .pd-pane h3"), [
    "Picture",
    "Name",
    "Your id",
  ]);
  assert.deepEqual(await texts(page, ".pd-picture-hint, .pd-settings-hint"), [
    "A square picture, 256 pixels at most. Click it to choose one, or drop an image on it.",
    "The name your other devices show for you. Your profile needs one before it can be saved.",
    "Your person id on this relay. A new device is given it, with the relay's address and key, when it is paired.",
  ]);
  await write();
  await says(".pd-settings-hint", "The name your other devices show for you.");
  await write({ notApplied: true });
  await says(
    ".pd-settings-note",
    "Your last change to your profile was not applied. Make it again if you still want it.",
  );
  assert.deepEqual(await problems(page), []);
});

test("the person's id is shown whole, to select and to copy", async () => {
  await current();
  await says("[data-value=person]", PERSON);
  assert.equal(await page.style("[data-value=person]", "user-select"), "text");
  await press(page, "Copy");
  await called(page, "writeClipboard");
  assert.deepEqual(await asked(page, "writeClipboard"), [{ text: PERSON }]);
});

test("the field shows the shown name, and Return sends the typed one", async () => {
  await current();
  await type("Grace");
  await page.press("Enter");
  await called(page, "setProfile");
  assert.deepEqual(await calls(), [{ name: "Grace" }]);
});

test("a click on the pane's empty area takes the focus and sends the name", async () => {
  await current();
  await type("Grace");
  const at = await page.eval<{ x: number; y: number }>(
    `(() => { const r = document.querySelector(".pd-pane-body").getBoundingClientRect();
      return { x: Math.round(r.right - 30), y: Math.round(r.bottom - 30) }; })()`,
  );
  await page.mouse("down", at.x, at.y);
  await page.mouse("up", at.x, at.y);
  await called(page, "setProfile");
  assert.deepEqual(await calls(), [{ name: "Grace" }]);
});

test("the window losing focus and the page going each send the name", async () => {
  for (const event of ["blur", "beforeunload"]) {
    await current();
    await type("Grace");
    await page.eval(`(() => { window.dispatchEvent(new Event(${literal(event)})); })()`);
    await called(page, "setProfile");
    assert.deepEqual(await calls(), [{ name: "Grace" }], event);
  }
});

test("another pane sends the name, and the pane keeps the edit until the profile shows it", async () => {
  await current("Ada", { setProfile: { is: "ended" } });
  await type("Grace");
  await page.click("nav button:nth-of-type(1)");
  await shows(page, "General");
  await called(page, "setProfile");
  await page.click("nav button:nth-of-type(2)");
  await shows(page, "Profile");
  await holds("Grace");
  await says(".pd-profile-problem", "Pardner is not connected. Try again in a moment.");
});

test("a picture chosen in the panel is made, sent and shown, and Remove picture removes it", async () => {
  await current("Ada", {
    openPanel: [{ name: "me.png", type: "image/png", bytes: png(300, 200) }],
  });
  await page.click(CHOOSE);
  await called(page, "setProfile");
  const [sent] = await calls();
  assert.deepEqual(await asked(page, "openPanel"), [{ purpose: "picture" }]);
  const picture = sent?.picture as Uint8Array;
  assert.deepEqual([...picture.slice(1, 4)], [80, 78, 71], "a PNG");
  await page.until("document.querySelector('.pd-picture .pd-avatar img:not([hidden])')");
  assert.equal(
    await page.eval("document.querySelector('.pd-picture .pd-avatar img').naturalWidth"),
    200,
  );
  await press(page, "Remove picture");
  await page.until(`document.querySelector(${literal(REMOVE)}) === null`);
  assert.equal(await page.eval("document.querySelector('.pd-picture .pd-avatar img')"), null);
});

test("a dropped file is taken as the panel's is, and not while the profile is off", async () => {
  await open(page, "Profile", FIELDS);
  await drop(png(64, 64));
  await write();
  await named("Ada");
  await holds("Ada");
  await drop(png(64, 64));
  await called(page, "setProfile");
  assert.equal((await calls()).length, 1);
});

test("a file that is no picture and one over 32 MB each say why under the row", async () => {
  await current("Ada", { convertPicture: { is: "refused", why: "unreadable" } });
  await drop(new TextEncoder().encode("not a picture"));
  await says(".pd-picture-problem", "Pardner cannot read this file as an image.");
  assert.equal((await asked(page, "convertPicture")).length, 1);
  await drop(32_000_001);
  await says(".pd-picture-problem", "The image is larger than 32 MB.");
  assert.equal((await asked(page, "convertPicture")).length, 1, "refused before it is read");
  await current("Ada");
  // No fixture: the panel fails, as it does for a file it cannot read.
  await page.click(CHOOSE);
  await says(".pd-picture-problem", "Pardner cannot read this file as an image.");
  assert.deepEqual(await calls(), []);
});
