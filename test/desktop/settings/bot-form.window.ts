/**
 * The `Edit bot` form in a real window: what it is filled with, what commits its
 * fields, and its picture. Its rules without a window are in `bot-model.test.ts`.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type {
  BotVersion,
  Content,
  DeviceRow,
  DevicesState,
  Json,
} from "../../../app/host-interface.ts";
import { noise, png } from "../../support/png.ts";
import type { Fixtures } from "../fake-host.ts";
import { DEVICES, PREFS } from "../form/form-page.ts";
import { problems } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { asked, called, press, texts } from "./settings-page.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

const BOT = "02".repeat(32);
const NAME = "input[aria-label='Display name']";
const DESCRIPTION = "input[aria-label='Description']";
const CHOOSE = "button[aria-label='Choose a picture']";

const devices = (more: Partial<DevicesState> = {}): DevicesState => ({
  ...DEVICES,
  rows: [
    ...DEVICES.rows,
    { ...(DEVICES.rows[0] as DeviceRow), id: BOT, kind: "bot", isThisMac: false },
  ],
  ...more,
});

/** The form's window, with the bot's handle told (`seen` false: none, the history loaded), then the device list `list`. */
async function open(
  list: DevicesState = devices(),
  fixtures: Fixtures = {},
  seen = true,
): Promise<void> {
  const content: Content = { kind: "form", form: { is: "edit-bot", bot: BOT } };
  await page.load(
    "form.html",
    {
      windowContent: content,
      closeWindow: undefined,
      fitWindow: undefined,
      sync: undefined,
      prefs: PREFS,
      setBotNote: "saved",
      ...fixtures,
    },
    { kind: "form", content },
  );
  await page.until("document.querySelector('h1')");
  await page.emit(
    "link:reading",
    seen
      ? {
          is: "profile",
          value: {
            do: "profile",
            bot: new Uint8Array(Buffer.from(BOT, "hex")),
            profile: { name: "mini", models: [] },
          } as unknown as Json,
        }
      : // With no profile to read, the fields are filled once the history is loaded.
        { is: "loaded" },
  );
  await page.emit("link:devices", list);
}

const field = (selector: string) => `document.querySelector(${literal(selector)})`;
const filled = () => page.until(field(NAME));
const type = async (selector: string, text: string) => {
  await page.click(selector);
  await page.eval(
    `(() => { const input = ${field(selector)};
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${literal(text)});
      input.dispatchEvent(new InputEvent("input", { bubbles: true })); })()`,
  );
};
const says = (selector: string, words: string | null) =>
  page.until(`(${field(selector)}?.textContent ?? null) === ${literal(words)}`);
const notes = () => asked(page, "setBotNote");
const set = { notes: { [BOT]: { name: "Study", description: "In the study" } } };

test("the form is filled with what was set, with its words, and the name has the focus", async () => {
  await open(devices(set));
  await filled();
  await page.until(`document.activeElement === ${field(NAME)}`);
  assert.equal(await page.eval("document.title"), "Edit Bot");
  assert.deepEqual(await texts(page, "h1"), ["Edit bot"]);
  assert.deepEqual(await texts(page, ".pd-picture-title, .pd-field-title"), [
    "Picture",
    "Name",
    "Description",
  ]);
  assert.deepEqual(await texts(page, ".pd-picture-hint, .pd-field-hint"), [
    "Shown on this Mac only. Click it to choose one, or drop an image on it. With none, the bot's icon or initial shows.",
    "Leave it empty to show the bot's handle.",
    "One line under the name. Leave it empty for none.",
  ]);
  assert.equal(await page.eval(`${field(NAME)}.value`), "Study");
  assert.equal(await page.eval(`${field(DESCRIPTION)}.value`), "In the study");
  await page.until(`${field(NAME)}.placeholder === "mini"`);
  const buttons = await page.eval<number>("document.querySelectorAll('button').length");
  assert.equal(buttons, 1, "the picture alone: no Save, nothing to remove");
  assert.equal(await page.text(".pd-avatar"), "S");
  await page.until("window.host !== undefined");
  assert.deepEqual(await problems(page), []);
});

test("the mark of a bot known by its pairing label takes the label's initial, until a name is typed", async () => {
  const rows = devices().rows.map((row) => (row.id === BOT ? { ...row, label: "Zed" } : row));
  await open(devices({ rows }), {}, false);
  await filled();
  await says(".pd-avatar", "Z");
  await type(NAME, "Den");
  await says(".pd-avatar", "D");
});

test("Return and a field losing focus keep a changed field, once", async () => {
  await open(devices(set));
  await filled();
  await type(NAME, "Den");
  await page.press("Enter");
  await called(page, "setBotNote");
  await type(DESCRIPTION, "By the door");
  await page.click("h1");
  await called(page, "setBotNote", 2);
  await page.click(NAME);
  await page.click("h1");
  assert.deepEqual(await notes(), [
    { bot: BOT, name: "Den", description: "In the study" },
    { bot: BOT, name: "Den", description: "By the door" },
  ]);
});

test("the window losing focus and the page going each keep the fields, and Escape closes", async () => {
  for (const event of ["blur", "beforeunload"]) {
    await open();
    await filled();
    await type(NAME, "Den");
    await page.eval(`(() => { window.dispatchEvent(new Event(${literal(event)})); })()`);
    await called(page, "setBotNote");
    assert.deepEqual(await notes(), [{ bot: BOT, name: "Den" }], event);
  }
  await page.press("Escape");
  await called(page, "closeWindow");
});

test("a field that breaks its rule says so in place of its hint, and nothing is written", async () => {
  await open();
  await filled();
  await type(NAME, "Claude Code");
  await says(".pd-field-error", "A bot's name may not hold “Claude Code”.");
  assert.equal(await page.eval(`${field(NAME)}.getAttribute("aria-invalid")`), "true");
  await page.press("Enter");
  await type(DESCRIPTION, "x".repeat(121));
  await page.until("document.querySelectorAll('.pd-field-error').length === 2");
  await page.press("Enter");
  assert.deepEqual(await notes(), []);
});

test("a chosen picture is saved at once and Remove picture takes it back", async () => {
  await open(devices(), {
    openPanel: [{ name: "b.png", type: "image/png", bytes: png(400, 300) }],
  });
  await filled();
  await page.click(CHOOSE);
  await called(page, "setBotNote");
  const [sent] = (await notes()) as { bot: string; avatar: Uint8Array }[];
  assert.equal(sent?.bot, BOT);
  assert.ok(sent);
  assert.deepEqual([...sent.avatar.slice(1, 4)], [80, 78, 71]);
  await page.until("document.querySelector('.pd-avatar img:not([hidden])')");
  assert.equal(await page.eval("document.querySelector('.pd-avatar img').naturalWidth"), 256);
  await press(page, "Remove picture");
  await called(page, "setBotNote", 2);
  assert.deepEqual((await notes())[1], { bot: BOT, avatar: "remove" });
  await page.until("!document.querySelector('.pd-avatar img')");
});

test("the avatar and the icon a bot has show, and an answer that fails says why", async () => {
  await open(devices({ avatars: { [BOT]: png(40, 40) } }), { setBotNote: "not-saved" });
  await filled();
  await page.until("document.querySelector('.pd-avatar img')?.naturalWidth === 40");
  await press(page, "Remove picture");
  await says(".pd-form-problem", "Pardner could not save the changes. Try again.");
  await page.until("document.querySelector('.pd-avatar img')?.naturalWidth === 40");
});

test("once the bot's profile says it takes a card, the fields and a picture go to the bot, and nothing says this Mac alone", async () => {
  await open(devices(), {
    openPanel: [{ name: "n.png", type: "image/png", bytes: noise(256) }],
    setBotCard: "saved",
  });
  await filled();
  const hint = () => page.eval<string>("document.querySelector('.pd-picture-hint').textContent");
  assert.match(await hint(), /^Shown on this Mac only\. /);
  await page.emit("link:reading", {
    is: "profile",
    value: {
      do: "profile",
      bot: new Uint8Array(Buffer.from(BOT, "hex")),
      profile: { name: "mini", models: [], card: true },
    } as unknown as Json,
  });
  await page.until("!document.querySelector('.pd-picture-hint').textContent.includes('this Mac')");
  assert.match(await hint(), /^Click it to choose one/);
  await type(NAME, "Den");
  await page.press("Enter");
  await called(page, "setBotCard");
  await page.click(CHOOSE);
  await called(page, "setBotCard", 2);
  const [typed, chosen] = (await asked(page, "setBotCard")) as { picture?: Uint8Array }[];
  assert.deepEqual(typed, { bot: BOT, name: "Den" });
  // Grain of 256 pixels is over a profile's picture as a bot's avatar keeps it: it is made to fit.
  assert.ok(chosen?.picture && chosen.picture.length <= 65_536, `${chosen?.picture?.length}`);
  assert.deepEqual(await notes(), []);
});

test("a bot put back to an older version keeps taking edits as pending while this Mac holds one", async () => {
  await open(devices({ cards: { [BOT]: { name: "Unsent" } } }), { setBotCard: "saved" });
  await filled();
  assert.equal(await page.eval(`${field(NAME)}.value`), "Unsent");
  await type(NAME, "Newer");
  await page.press("Enter");
  await called(page, "setBotCard");
  assert.deepEqual(await asked(page, "setBotCard"), [{ bot: BOT, name: "Newer" }]);
  assert.deepEqual(await notes(), []);
});

test("a bot that is no longer in the devices gets no fields", async () => {
  await open(DEVICES);
  await says(".pd-form-problem", "This bot is no longer in your devices.");
  assert.equal(await page.eval(field(NAME)), null);
});

const versions = (bot: Partial<BotVersion> = {}) => ({
  app: "0.9.0",
  bots: [
    {
      bot: BOT,
      served: true,
      version: "0.17.0",
      phase: { kind: "idle" as const },
      relays: [],
      old: false,
      asking: false,
      ...bot,
    },
  ],
});
const details = () => texts(page, ".pd-form-details h2, .pd-form-details p");

test("the Details heading holds the bot's version, identifier, adder with its position and read time", async () => {
  const seen = Date.UTC(2026, 11, 1, 10, 30);
  const bot: DeviceRow = {
    ...(DEVICES.rows[0] as DeviceRow),
    id: BOT,
    kind: "bot",
    isThisMac: false,
    shortForm: "aaaa-bbbb-cccc-dddd",
    adder: { is: "removed-device" },
    position: 2,
    seenAt: seen,
  };
  await open(devices({ rows: [...DEVICES.rows, bot] }));
  await filled();
  await page.emit("versions:changed", versions({ version: "0.17.0", build: "abc1234" }));
  await page.until(`document.querySelector(".pd-form-details p")`);
  const when = await page.eval<string>(
    `new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(${seen})`,
  );
  assert.deepEqual(await details(), [
    "Details",
    "Version 0.17.0 (dev abc1234)",
    "aaaa-bbbb-cccc-dddd",
    "added by a removed device, position 2",
    `seen by this Mac on ${when}`,
  ]);
  assert.deepEqual(await problems(page), []);
});

test("the Details have no version line until the versions list the bot, and say unknown for a bot with none", async () => {
  await open(devices(set));
  await filled();
  assert.deepEqual(await details(), ["Details", "0101", "the first device, position 0"]);
  await page.emit("versions:changed", { app: "0.9.0", bots: [] });
  assert.deepEqual(await details(), ["Details", "0101", "the first device, position 0"]);
  await page.emit("versions:changed", versions({ version: undefined }));
  await page.until(
    `document.querySelector(".pd-form-details p")?.textContent === "Version unknown"`,
  );
});

test("the Details are not drawn before the form is filled", async () => {
  await open(devices({ rows: [] }));
  await page.emit("versions:changed", versions());
  assert.deepEqual(await details(), []);
});
