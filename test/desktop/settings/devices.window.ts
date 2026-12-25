/**
 * The Devices pane in a real window (P9 design 4.5): the list of
 * Macs and what stands above it, the add page and the confirmation of a removal. Its rules without a
 * window are in `devices-model.test.ts`.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { writeJoinCode } from "../../../app/join-code.ts";
import { computed, problems } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import {
  body,
  button,
  devices,
  HANDOFF,
  id,
  key,
  OTHER,
  off,
  row,
  STUDIO,
  shown,
  THIS,
} from "./devices-page.ts";
import { asked, called, press, shows, texts } from "./settings-page.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

const STRING = "input[aria-label='Pairing string']";
const put = async (text: string) => {
  await page.click(STRING);
  await page.eval(
    `(() => { const input = document.querySelector(${literal(STRING)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${literal(text)});
      input.dispatchEvent(new InputEvent("input", { bubbles: true })); })()`,
  );
};
const value = () => page.eval<string>(`document.querySelector(${literal(STRING)}).value`);
const heading = async () => (await texts(page, ".pd-pane h2"))[0];
const candidate = () => page.until("document.querySelector('.pd-devices-candidate')");
const noCandidate = () =>
  page.eval<boolean>("document.querySelector('.pd-devices-candidate') === null");
const ticks = () =>
  page.eval<[string, boolean][]>(
    "[...document.querySelectorAll('.pd-devices-choice input')].map((i) => [i.ariaLabel, i.checked])",
  );
const closes = async () => (await asked(page, "closeWindow")).length;
const choose = (number: number) => page.click(`nav button:nth-of-type(${number})`);

/** The add page with `text` in the field. */
async function adding(text = "pairing", fixtures = {}): Promise<void> {
  await shown(page, "Devices", devices(), fixtures);
  await button(page, "Add a device");
  await shows(page, "Add a device");
  await put(text);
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

test("the add page gives the three values, each with Copy, and Check is off while the field is empty", async () => {
  await shown(page, "Devices");
  await button(page, "Add a device");
  await shows(page, "Add a device");
  assert.deepEqual(await texts(page, ".pd-pane header p"), []);
  await body(
    page,
    "On the new Mac or iPhone, choose I already use Pardner on another device on its first screen, and give these three values.",
  );
  await body(page, "The new device shows it when its values are set. Paste it here.");
  // The picture the main process drew shows as a blob image, which the content policy allows.
  await page.until("document.querySelector('.pd-devices-qr')?.naturalWidth === 1");
  assert.equal(
    await page.eval("document.querySelector('.pd-devices-qr').src.startsWith('blob:')"),
    true,
  );
  assert.deepEqual(await asked(page, "deviceQr"), [
    {
      text: writeJoinCode({
        address: HANDOFF.relayAddress,
        relayKey: HANDOFF.relayKey,
        person: HANDOFF.person,
      }),
    },
  ]);
  assert.deepEqual(await texts(page, ".pd-pane h3"), [
    "Relay address (RELAY_ADDRESS)",
    "Relay public key (RELAY_KEY)",
    "Person id (RELAY_OWNER)",
    "Scan with your iPhone",
    "Pairing string",
  ]);
  assert.deepEqual(await texts(page, ".pd-settings-value"), Object.values(HANDOFF));
  for (const [label, text] of [
    ["Copy the relay address", HANDOFF.relayAddress],
    ["Copy the relay public key", HANDOFF.relayKey],
    ["Copy the person id", HANDOFF.person],
  ] as const) {
    await button(page, label);
    assert.deepEqual((await asked(page, "writeClipboard")).at(-1), { text });
  }
  assert.equal(await off(page, "Check the pairing string"), true);
  await put("x");
  await page.until("!document.querySelector('[aria-label=\"Check the pairing string\"]').disabled");
  assert.deepEqual(await problems(page), []);
});

test("Check shows the candidate to compare, and Add adds it and returns to the list", async () => {
  await adding("  pairing  ");
  await button(page, "Check the pairing string");
  await candidate();
  assert.deepEqual(await asked(page, "inspectDevice"), [{ pairingString: "pairing" }]);
  assert.deepEqual(await texts(page, ".pd-devices-candidate p"), [
    "App“Lap[U+202E]top”",
    "aaaa-bbbb-cccc-dddd",
    "Check that the device shows this name and this short form",
  ]);
  assert.deepEqual(await texts(page, ".pd-settings-actions button"), ["Cancel", "Add"]);
  assert.equal(await page.eval("document.querySelector('.pd-devices-qr')"), null);
  await put("other");
  assert.equal(await noCandidate(), true, "typing takes the candidate back");
  await page.until("document.querySelector('.pd-devices-qr') !== null");
  await button(page, "Check the pairing string");
  await candidate();
  await button(page, "Add this device");
  await shows(page, "Devices");
  assert.deepEqual(await asked(page, "confirmAdd"), [{ token: "t1" }]);
});

test("Cancel on the candidate returns to the list and adds nothing", async () => {
  await adding();
  await button(page, "Check the pairing string");
  await button(page, "Cancel adding the device");
  await shows(page, "Devices");
  assert.deepEqual(await asked(page, "confirmAdd"), []);
});

test("Return checks and then adds, and a held Return does neither twice", async () => {
  await adding();
  await key(page, "Enter");
  await candidate();
  await key(page, "Enter", true);
  await key(page, "Enter", true);
  assert.deepEqual(await asked(page, "confirmAdd"), [], "a held Return adds nothing unseen");
  await key(page, "Enter");
  await shows(page, "Devices");
  assert.equal((await asked(page, "inspectDevice")).length, 1);
  assert.equal((await asked(page, "confirmAdd")).length, 1);
});

test("a refusal of the string stands under its field, any other on a line of its own", async () => {
  await adding("junk", {
    inspectDevice: { is: "refused", refusal: { is: "not-a-pairing-string" } },
  });
  await button(page, "Check the pairing string");
  await body(page, "This is not a pairing string. Copy it again from the new device.");
  assert.equal(await value(), "junk");
  assert.equal(await page.eval(`document.querySelector(${literal(STRING)}).ariaInvalid`), "true");
  await page.set({ inspectDevice: { is: "refused", refusal: { is: "entry-pending" } } });
  await button(page, "Check the pairing string");
  await body(page, "A change to your devices is still being confirmed. Try again in a moment.");
  assert.equal(await page.eval(`document.querySelector(${literal(STRING)}).ariaInvalid`), null);
  await body(page, "The new device shows it when its values are set. Paste it here.");
});

test("Escape and Back leave the add page for the list; Escape on the list closes the window", async () => {
  await adding();
  await page.press("Escape");
  await shows(page, "Devices");
  assert.equal(await closes(), 0, "the Escape was the page's");
  await button(page, "Add a device");
  assert.equal(await value(), "", "a page left is not half done");
  await button(page, "Back to the devices");
  await shows(page, "Devices");
  await page.press("Escape");
  await called(page, "closeWindow");
});

test("an answer awaited while another pane is shown reaches its form", async () => {
  await adding("kept");
  await page.hold("inspectDevice");
  await button(page, "Check the pairing string");
  await choose(1);
  await shows(page, "General");
  await choose(5);
  await shows(page, "Bots");
  assert.equal(await heading(), "Bots", "the other pane shows its own list");
  await page.release("inspectDevice");
  await choose(3);
  await shows(page, "Add a device");
  await candidate();
  assert.equal(await value(), "kept");
});

test("an add taken while another pane is shown leaves no form to press again", async () => {
  await adding("kept");
  await button(page, "Check the pairing string");
  await candidate();
  await page.hold("confirmAdd");
  await button(page, "Add this device");
  await choose(1);
  await shows(page, "General");
  await page.release("confirmAdd");
  await choose(3);
  await shows(page, "Devices");
  assert.equal(await noCandidate(), true);
});

test("the same pane asked again leaves the form and its answer", async () => {
  await adding("kept");
  await page.hold("inspectDevice");
  await button(page, "Check the pairing string");
  await page.emit("window:content-changed", undefined);
  await page.release("inspectDevice");
  await candidate();
  assert.equal(await value(), "kept");
});

test("a removal offers every device but this Mac, with the clicked one ticked, and warns of sole keys", async () => {
  await removing(
    devices({
      rows: [
        { ...OTHER, onlyHolderEpochs: 2 },
        STUDIO,
        row(2, { kind: "bot", label: "Helper" }),
        THIS,
      ],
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
  const sole =
    "Only this device holds the keys to some earlier messages. If you remove it, only your recovery key will open them.";
  assert.deepEqual(await texts(page, ".pd-devices-sole"), [sole]);
  assert.equal(await page.eval("document.querySelector('.pd-devices-note')"), null);
  await page.click(".pd-devices-choice input[aria-label='Remove App']");
  await body(page, "A device you chose alone holds the keys to some earlier messages.");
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
  await adding();
  await button(page, "Check the pairing string");
  await candidate();
  await again("button[aria-label='Add this device']");
  assert.deepEqual(await asked(page, "confirmAdd"), []);
});

test("a double click on a header's button turns the page once", async () => {
  await shown(page, "Devices");
  await button(page, "Add a device");
  await again("button[aria-label='Back to the devices']");
  assert.equal(await heading(), "Add a device");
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

test("a refused add leaves the candidate and says why", async () => {
  await adding("pairing", { confirmAdd: { refused: { is: "removal-running" } } });
  await button(page, "Check the pairing string");
  await button(page, "Add this device");
  await body(page, "Finish removing first. A device is being removed, and an add waits for it.");
  await candidate();
  assert.equal(await heading(), "Add a device");
  await press(page, "Cancel");
  await shows(page, "Devices");
});
