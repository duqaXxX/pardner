/**
 * The Devices pane in a real window (P9 design 4.5): the list of
 * Macs and what stands above it, the add page and the confirmation of a removal. Its rules without a
 * window are in `devices-model.test.ts`.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { EntryPage } from "../../../app/host-interface.ts";
import { computed, problems } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import {
  body,
  button,
  devices,
  id,
  key,
  OTHER,
  off,
  row,
  STUDIO,
  shown,
  TEXT,
  THIS,
} from "./devices-page.ts";
import { asked, called, press, shows, texts } from "./settings-page.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

const CODE = "input[aria-label='The code the new device shows']";
const put = async (text: string) => {
  await page.click(CODE);
  await page.eval(
    `(() => { const input = document.querySelector(${literal(CODE)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${literal(text)});
      input.dispatchEvent(new InputEvent("input", { bubbles: true })); })()`,
  );
};
const heading = async () => (await texts(page, ".pd-pane h2"))[0];
const buttons = () => texts(page, ".pd-settings-actions button");
const ticks = () =>
  page.eval<[string, boolean][]>(
    "[...document.querySelectorAll('.pd-devices-choice input')].map((i) => [i.ariaLabel, i.checked])",
  );
const closes = async () => (await asked(page, "closeWindow")).length;
const choose = (number: number) => page.click(`nav button:nth-of-type(${number})`);

/** The list with the link's page at `step`, a device named with a hidden code point. */
const entry = (step: EntryPage["step"]) =>
  devices({
    entry: { step, ...(step !== "open" && { device: { name: "Lap\u202etop", kind: "app" } }) },
  });
const NAME = "“Lap[U+202E]top”";
const ASKED = `${NAME} wants to join`;

/** The add page of a connected app with its text, then at `step`. */
async function adding(step?: EntryPage["step"], fixtures = {}): Promise<void> {
  await shown(page, "Devices", devices(), fixtures);
  await page.emit("link:light", "connected");
  await button(page, "Add a device");
  // The link says its page before it answers with the text.
  await page.emit("link:devices", entry("open"));
  await page.until("document.querySelector('.pd-devices-text')");
  if (step) {
    await page.emit("link:devices", entry(step));
    await page.until("!document.querySelector('.pd-devices-text')");
  }
}

/** The confirmation of Studio's removal. */
async function removing(list = devices(), fixtures = {}): Promise<void> {
  await shown(page, "Devices", list, fixtures);
  await button(page, "Remove “Studio”");
  await shows(page, "Remove devices");
}

test("before the log is read the list says so, and nothing can be added", async () => {
  await shown(page, "Devices", { ...devices(), rows: [] });
  await body(page, "Pardner is still reading your devices.");
  assert.equal(await off(page, "Add a device"), true);
  assert.equal(await page.eval("document.querySelector('.pd-devices-row')"), null);
});

test("the list holds the active Macs with their words, and no bot", async () => {
  const seen = Date.UTC(2026, 11, 9, 13, 30);
  await shown(
    page,
    "Devices",
    devices({
      rows: [
        { ...OTHER, isEarlierKeys: true, addedWhileRemoving: true },
        { ...STUDIO, label: "Stu​dio", seenAt: seen },
        row(2, { kind: "bot", label: "Helper" }),
        row(6, { position: 6, adder: { is: "device", id: id(3) } }),
        THIS,
      ],
    }),
  );
  await page.until("document.querySelector('.pd-devices-row')");
  assert.deepEqual(await texts(page, ".pd-devices-title"), [
    "AppThis Mac's earlier keysadded while you were removing",
    "“Stu[U+200B]dio”App",
    "App",
    "“Desk”This MacApp",
  ]);
  // Not a session that waits: the two stay amber.
  assert.deepEqual(
    await page.eval(
      "[...document.querySelectorAll('.pd-devices-title .pd-pill-pending')].map((e) => getComputedStyle(e).backgroundColor)",
    ),
    Array(2).fill(await computed(page, "background-color", "var(--color-agent-soft)")),
  );
  const facts = await texts(page, ".pd-devices-facts p");
  const when = await page.eval<string>(
    `new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(${seen})`,
  );
  assert.deepEqual(facts, [
    OTHER.shortForm,
    "added by a removed device, position 5",
    STUDIO.shortForm,
    "added by “Desk”, position 3",
    `seen by this Mac on ${when}`,
    "6666-6666-6666-6666",
    "added by “Stu[U+200B]dio”, position 6",
    THIS.shortForm,
    "the first device, position 0",
  ]);
  assert.equal(await page.style(".pd-devices-short", "user-select"), "text");
  assert.deepEqual(await texts(page, ".pd-devices-row button"), [
    "Remove",
    "Remove",
    "Remove",
    "Rename…",
  ]);
  assert.deepEqual(await problems(page), []);
});

test("Rename… opens the form of this Mac's name over Settings", async () => {
  await shown(page, "Devices");
  await button(page, "Rename this Mac");
  await called(page, "openWindow");
  assert.deepEqual(await asked(page, "openWindow"), [
    { content: { kind: "form", form: { is: "rename", what: "device", current: "Desk" } } },
  ]);
});

test("above the list: what failed, the removal and the add in progress, and the note on the times", async () => {
  await shown(
    page,
    "Devices",
    devices({
      removing: [id(3), id(5)],
      pendingEntry: true,
      pendingAddName: "Lap‮top",
      seenTogether: true,
      notice: {
        is: "add-refused",
        subject: { is: "label", kind: "app", id: id(9), label: "Gh​ost" },
      },
    }),
  );
  await page.until("document.querySelector('.pd-devices-alert')");
  assert.deepEqual(await texts(page, ".pd-devices-alert > *"), [
    "Adding this device failed",
    "“Gh[U+200B]ost”",
    "The log refused the entry. If the device shows in the list, it was added.",
  ]);
  assert.deepEqual(await texts(page, ".pd-devices-note > *"), [
    "Removing… 2 left. Pardner keeps going until none of the chosen devices is active, also after a restart.",
    "Adding this device",
    "“Lap[U+202E]top”",
    "Pardner waits until the log shows it.",
  ]);
  await body(
    page,
    "This Mac read part of the log in one go, so some of the times below are one moment, not the moments the devices were added.",
  );
  assert.equal(await off(page, "Add a device"), true, "an entry is pending");
  assert.equal(await off(page, "Remove “Studio”"), true, "a removal runs");
});

test("a bot's notice stands in Bots, not here", async () => {
  await shown(
    page,
    "Devices",
    devices({
      notice: { is: "remove-refused", subject: { is: "short-form", kind: "bot", shortForm: "2b" } },
    }),
  );
  await page.until("document.querySelector('.pd-devices-row')");
  assert.equal(await page.eval("document.querySelector('.pd-devices-alert')"), null);
  await choose(5);
  await body(page, "the bot 2b");
});

test("the add page shows the text as a QR and on one line with Copy, while the app is connected", async () => {
  await shown(page, "Devices");
  await button(page, "Add a device");
  // The link says its page before it answers with the text; the fake answers alone.
  await page.emit("link:devices", entry("open"));
  await shows(page, "Add a device");
  await body(page, "Your relay does not answer.");
  assert.equal(await page.eval("document.querySelector('.pd-devices-text')"), null);
  await page.emit("link:light", "connected");
  await body(page, "Your relay does not answer.", false);
  await body(
    page,
    "Open Pardner on the new device. Scan this with an iPhone, or paste the text on a Mac.",
  );
  await body(page, "Waiting for the new device");
  // The picture the main process drew shows as a blob image, which the content policy allows.
  await page.until("document.querySelector('.pd-devices-qr')?.naturalWidth === 1");
  assert.equal(
    await page.eval("document.querySelector('.pd-devices-qr').src.startsWith('blob:')"),
    true,
  );
  assert.deepEqual(await asked(page, "deviceQr"), [{ text: TEXT }]);
  assert.deepEqual(await texts(page, ".pd-devices-text"), [TEXT]);
  assert.equal(await page.style(".pd-devices-text", "white-space"), "nowrap");
  await button(page, "Copy the text");
  assert.deepEqual((await asked(page, "writeClipboard")).at(-1), { text: TEXT });
  assert.deepEqual(await buttons(), ["Cancel"]);
  assert.deepEqual(await problems(page), []);
  // A link started again holds no page: the text is not offered any more.
  await page.emit("link:devices", devices());
  await shows(page, "This text has ended");
  assert.equal(await page.eval("document.querySelector('.pd-devices-text')"), null);
  assert.deepEqual(await buttons(), ["Cancel", "Make a new one"]);
});

test("a device that asks is named, and Add is on once its code is typed", async () => {
  await adding("asked");
  await shows(page, ASKED);
  await body(page, "It is an app. Type the code it shows.");
  await body(page, "If the new device shows no code, press Cancel and make a new text.");
  assert.deepEqual(await buttons(), ["Cancel", "Add"]);
  const add = "document.querySelector('.pd-settings-actions button:last-child').disabled";
  assert.equal(await page.eval(add), true);
  await put("7K2M-QX4T");
  assert.equal(await page.eval(add), true);
  await page.set({ addEntry: { refused: { is: "wrong-code" } } });
  await put("7K2M-QX4T-9RWDF");
  await key(page, "Enter");
  await body(page, "This is not the code the new device shows.");
  assert.deepEqual(await asked(page, "addEntry"), [{ code: "7K2M-QX4T-9RWDF" }]);
  await page.set({ addEntry: {} });
  await put("7K2M-QX4T-9RWDE");
  await press(page, "Add");
  assert.equal((await asked(page, "addEntry")).length, 2);
  assert.deepEqual(await problems(page), []);
});

test("each later moment has its title and its one button", async () => {
  await adding("asked");
  for (const [step, title, said] of [
    ["adding", `Adding ${NAME}`, []],
    ["added", `${NAME} is added`, ["Done"]],
    ["connected", `${NAME} is added and connected`, ["Done"]],
    ["not-added", `${NAME} was not added`, ["Start again"]],
    ["ended", "This text has ended", ["Cancel", "Make a new one"]],
  ] as const) {
    await page.emit("link:devices", entry(step));
    await shows(page, title);
    assert.deepEqual(await buttons(), said, step);
  }
  await body(page, "A text works for one hour.");
  await press(page, "Make a new one");
  await called(page, "openEntry", 2);
  await page.emit("link:devices", entry("connected"));
  await press(page, "Done");
  await shows(page, "Devices");
  assert.equal((await asked(page, "leaveEntry")).length, 1);
});

test("Cancel, Escape, Back, another pane and the window's close each drop the text", async () => {
  const left = async (times: number) => {
    await called(page, "leaveEntry", times);
    assert.equal((await asked(page, "leaveEntry")).length, times);
  };
  await adding();
  await press(page, "Cancel");
  await shows(page, "Devices");
  await left(1);
  await button(page, "Add a device");
  await page.press("Escape");
  await shows(page, "Devices");
  assert.equal(await closes(), 0, "the Escape was the page's");
  await left(2);
  await button(page, "Add a device");
  await button(page, "Back to the devices");
  await left(3);
  await button(page, "Add a device");
  await choose(1);
  await shows(page, "General");
  await left(4);
  await choose(3);
  await shows(page, "Devices");
  await button(page, "Add a device");
  await page.eval("void window.dispatchEvent(new Event('beforeunload'))");
  await left(5);
  await page.press("Escape");
  await called(page, "closeWindow");
});

test("a removal offers every device but this Mac, with the clicked one ticked", async () => {
  await removing(
    devices({
      rows: [OTHER, STUDIO, row(2, { kind: "bot", label: "Helper" }), THIS],
    }),
  );
  await body(
    page,
    "Choose the devices you do not recognise. The one you clicked is chosen. Pardner removes it first, then the others, newest first.",
  );
  assert.deepEqual(await ticks(), [
    ["Remove App", false],
    ["Remove “Studio”", true],
    ["Remove “Helper”", false],
  ]);
  assert.equal(await page.eval("document.querySelector('.pd-devices-note')"), null);
  await page.click(".pd-devices-choice input[aria-label='Remove App']");
  await page.until(
    "[...document.querySelectorAll('.pd-settings-actions button')].some((b) => b.textContent === 'Remove 2 devices')",
  );
  assert.deepEqual(await texts(page, ".pd-settings-actions button"), [
    "Cancel",
    "Remove 2 devices",
  ]);
  await button(page, "Remove the chosen devices");
  await shows(page, "Devices");
  assert.deepEqual(await asked(page, "confirmRemoval"), [
    { chosen: [id(5), id(3)], clicked: id(3) },
  ]);
  assert.deepEqual(await problems(page), []);
});

test("with nothing ticked Remove is off, and Return presses it only when it is on", async () => {
  await removing();
  await page.click(".pd-devices-choice input[aria-label='Remove “Studio”']");
  assert.equal(await off(page, "Remove the chosen devices"), true);
  await key(page, "Enter");
  assert.deepEqual(await asked(page, "confirmRemoval"), []);
  await page.click(".pd-devices-choice input[aria-label='Remove “Studio”']");
  await page.press("Enter", ["meta"]);
  assert.deepEqual(await asked(page, "confirmRemoval"), [], "a Return with Command is another key");
  await key(page, "Enter");
  await shows(page, "Devices");
  assert.equal((await asked(page, "confirmRemoval")).length, 1);
});

test("a Return held from a row's Remove removes nothing", async () => {
  await shown(page, "Devices");
  await page.until("document.querySelector('button[aria-label=\"Remove “Studio”\"]')");
  await page.eval(
    "(() => { document.querySelector('button[aria-label=\"Remove “Studio”\"]').focus(); })()",
  );
  await key(page, "Enter");
  await shows(page, "Remove devices");
  await key(page, "Enter", true);
  await key(page, "Enter", true);
  assert.deepEqual(await asked(page, "confirmRemoval"), []);
});

/** The second press and release of a double click, at the centre of what `selector` names. */
async function again(selector: string): Promise<void> {
  const at = await page.eval<{ x: number; y: number }>(
    `(() => { const target = document.querySelector(${literal(selector)});
      target.scrollIntoView({ block: "nearest" });
      const r = target.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`,
  );
  await page.mouse("down", at.x, at.y, { clicks: 2 });
  await page.mouse("up", at.x, at.y, { clicks: 2 });
}

test("the second click of a double click adds nothing, removes nothing and ticks nothing", async () => {
  await removing();
  const before = await ticks();
  await again(".pd-devices-choice");
  await again(".pd-devices-choice input");
  assert.deepEqual(await ticks(), before, "no device joins the removal unseen");
  await again("button[aria-label='Remove the chosen devices']");
  assert.deepEqual(await asked(page, "confirmRemoval"), []);
  await button(page, "Remove the chosen devices");
  await shows(page, "Devices");
  assert.equal((await asked(page, "confirmRemoval")).length, 1);
  await adding("asked");
  await put("7K2M-QX4T-9RWDE");
  await again(".pd-settings-actions button:last-child");
  assert.deepEqual(await asked(page, "addEntry"), []);
});

test("a double click on a header's button turns the page once", async () => {
  await shown(page, "Devices");
  await button(page, "Add a device");
  await again("button[aria-label='Back to the devices']");
  await page.emit("link:devices", entry("open"));
  await shows(page, "Add a device");
  await button(page, "Back to the devices");
  await again("button[aria-label='Add a device']");
  assert.equal(await heading(), "Devices");
});

test("Return on Cancel cancels, and Escape and Back leave with nothing removed", async () => {
  await removing();
  await page.eval(
    "(() => { document.querySelector('[aria-label=\"Cancel the removal\"]').focus(); })()",
  );
  await key(page, "Enter");
  await shows(page, "Devices");
  await button(page, "Remove “Studio”");
  await page.press("Escape");
  await shows(page, "Devices");
  await button(page, "Remove “Studio”");
  await button(page, "Back to the devices");
  await shows(page, "Devices");
  assert.deepEqual(await asked(page, "confirmRemoval"), []);
  assert.equal(await closes(), 0);
});

test("a removal that was not started says why; one still asked is not asked again", async () => {
  await removing(devices(), { confirmRemoval: { refused: "running" } });
  await button(page, "Remove the chosen devices");
  await body(page, "A removal is still running. It ends before another starts.");
  await page.set({ confirmRemoval: {} });
  await page.hold("confirmRemoval");
  await button(page, "Remove the chosen devices");
  assert.equal(await off(page, "Remove the chosen devices"), true);
  assert.equal(
    await page.eval(
      "[...document.querySelectorAll('.pd-devices-choice input')].every((i) => i.disabled)",
    ),
    true,
  );
  await key(page, "Enter");
  await button(page, "Back to the devices");
  assert.equal(await off(page, "Remove “Studio”"), true, "what was asked will stand");
  await page.release("confirmRemoval");
  await page.until("!document.querySelector('[aria-label=\"Remove “Studio”\"]').disabled");
  assert.equal((await asked(page, "confirmRemoval")).length, 2);
  assert.equal(await heading(), "Devices");
});

test("a device that goes while the confirmation is open leaves the choices", async () => {
  await removing();
  await page.emit("link:devices", devices({ rows: [OTHER, THIS] }));
  await shows(page, "Devices");
});

test("a text the link does not give says why", async () => {
  await shown(page, "Devices", devices(), { openEntry: { refused: { is: "not-ready" } } });
  await button(page, "Add a device");
  await body(page, "Pardner is still reading your devices. Try again in a moment.");
  await press(page, "Cancel");
  await shows(page, "Devices");
});
