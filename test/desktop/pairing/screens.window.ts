/**
 * The screens before this Mac is paired, on the app's own page with real input (P9 design 4.2, entry design 7): the first screen's
 * one field, the name, the wait, the new device's screens and the dead ends, all by the contract's events. The decisions are the
 * model's (`pairing.test.ts`); here, what is drawn, what a press and Return ask, and the text field. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Phase } from "../../../app/host-interface.ts";
import { delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { hostileTexts } from "../window/pages/hostile-texts.ts";
import { calls, FIXTURES, open, paired, tell } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";

let page: Page;
before(async () => {
  page = await openPage();
});
after(() => page.close());

const TEXT = "a-synthetic-entry-text_".repeat(12);
const ADDRESS = "relay.example:7443";
const FIELD = "Paste the text";
const INFO = { version: "1", userName: "Ada Lovelace" };
const PAIRING: Fixtures = {
  appInfo: INFO,
  enterText: {},
  confirmEntry: undefined,
  cancel: { is: "abandoning" },
  retry: true,
  pairAgain: true,
  writeClipboard: undefined,
  recoveryKey: null,
  sheetAnswer: undefined,
};

/** A fresh page told `phase`, once the screen it draws is there. */
async function at(phase: Phase, fixtures: Fixtures = {}) {
  await open(page, { ...PAIRING, ...fixtures });
  await show(phase);
}

async function show(phase: Phase) {
  await page.emit("link:phase", phase);
  await page.until(`document.querySelector(".pd-gate")?.dataset.phase === "${phase.is}"`);
}

const title = () => page.text(".pd-pairing h1");
const titled = (said: string) =>
  page.until(`document.querySelector(".pd-pairing h1")?.textContent === ${literal(said)}`);
const all = (selector: string) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(selector)})].map((e) => e.textContent)`,
  );
const buttons = () => all(".pd-pairing button");
const says = (line: string) =>
  page.until(
    `[...document.querySelectorAll(".pd-pairing p, .pd-pairing h2")].some((e) => e.textContent === ${literal(line)})`,
  );

/** An `entering` phase, with nothing shown unless `more` says so. */
const entering = (
  more: Partial<Extract<Phase, { is: "entering" }>> = {},
): Extract<Phase, { is: "entering" }> => ({
  is: "entering",
  address: ADDRESS,
  name: "Alice's Mac",
  asking: false,
  reading: false,
  closed: false,
  unanswered: false,
  ...more,
});

/** The button whose text is `said`, pressed with the mouse. */
async function press(said: string) {
  await page.until(
    `[...document.querySelectorAll(".pd-pairing button")].some((b) => b.textContent === ${literal(said)} && !b.disabled)`,
  );
  await page.eval(
    `void [...document.querySelectorAll(".pd-pairing button")]
      .find((b) => b.textContent === ${literal(said)}).setAttribute("data-test", "pressed")`,
  );
  await page.click('[data-test="pressed"]');
  await page.eval(
    `void document.querySelector('[data-test="pressed"]')?.removeAttribute("data-test")`,
  );
}

const input = (label: string) =>
  `[...document.querySelectorAll(".pd-pairing input")].find((i) => (i.labels[0]?.textContent ?? i.ariaLabel) === ${literal(label)})`;
const value = (label: string) => page.eval<string>(`${input(label)}.value`);
const holds = (label: string, text: string) =>
  page.until(`${input(label)}?.value === ${literal(text)}`);

/** The field's whole value typed with real keys, over what it held. */
async function type(label: string, text: string) {
  await page.eval(`void (${input(label)}.focus(), ${input(label)}.select())`);
  await page.type(text);
  await holds(label, text);
}

const asked = async (method: string, times = 1) => {
  await waitFor(
    `${method} asked ${times} times`,
    async () => (await calls(page, method)).length >= times,
  );
  return calls(page, method);
};

test("the first screen is one field under the mark, and Recover", async () => {
  await at({ is: "unpaired" });
  assert.equal(await title(), "Welcome to Pardner");
  assert.deepEqual(await all(".pd-pairing-mark"), ["Pardner"]);
  assert.deepEqual(await buttons(), ["Continue", "Recover with your recovery key"]);
  assert.deepEqual(
    await page.eval(
      `[...document.querySelectorAll(".pd-pairing input")].map((i) => [i.type, i.autocomplete, i.spellcheck, i.placeholder, i.ariaLabel])`,
    ),
    [["text", "off", false, FIELD, FIELD]],
  );
  assert.equal(await page.eval(`document.activeElement === ${input(FIELD)}`), true);
  assert.equal(
    await page.style(".pd-gate", "app-region"),
    "drag",
    "no title bar: the strip moves the window",
  );
  assert.equal(await page.style(".pd-gate-body", "app-region"), "no-drag");
  assert.equal(await page.style(".pd-pairing button", "cursor"), "pointer");
  // Nothing is read of the Mac before the name is asked.
  assert.deepEqual(await calls(page, "appInfo"), []);
});

test("Return sends the text; a refused text is named under its field, and typing takes it back", async () => {
  await at({ is: "unpaired" }, { enterText: { refused: "damaged" } });
  await type(FIELD, TEXT);
  await page.type("\r");
  await says("This text is cut or changed. Copy the whole of it and paste it again.");
  assert.deepEqual(await asked("enterText"), [{ text: TEXT, pasted: true }]);
  assert.equal(await value(FIELD), TEXT, "kept for a look");
  assert.equal(await page.eval(`${input(FIELD)}.getAttribute("aria-invalid")`), "true");
  await type(FIELD, "other");
  await page.until(`${input(FIELD)}.getAttribute("aria-invalid") === null`);
});

test("the first person's name opens focused and filled with the user's, and goes with the text", async () => {
  await at({ is: "unpaired" }, { enterText: { asksName: true } });
  await type(FIELD, TEXT);
  await press("Continue");
  await titled("What is your name?");
  await says("You are the first person on this relay.");
  await holds("Your name", "Ada Lovelace");
  assert.equal(await page.eval(`document.activeElement === ${input("Your name")}`), true);
  assert.deepEqual(await buttons(), ["Back", "Continue"]);
  assert.equal(await page.eval("document.querySelector('.pd-pairing-mark') === null"), true);
  await press("Continue");
  assert.deepEqual((await asked("enterText", 2))[1], {
    text: TEXT,
    pasted: true,
    name: "Ada Lovelace",
  });
});

test("a setup that was declined says why, and the field holds no secret", async () => {
  await at({ is: "unpaired" });
  await type(FIELD, TEXT);
  await press("Continue");
  await asked("enterText");
  await show({ is: "setting-up" });
  assert.equal(await title(), "Setting up");
  // The recovery key's sheet opens over this screen (`sheet.window.ts`); its Cancel declines the sheet.
  await show({ is: "sheet", context: "Person: 00" });
  assert.equal(await title(), "Setting up");
  await page.until("document.querySelector('.pd-dialog')?.open === true");
  await page.press("Escape");
  await asked("sheetAnswer");
  await show({ is: "unpaired" });
  assert.equal(await title(), "Welcome to Pardner");
  assert.equal(await value(FIELD), "");
  await says("Setup was stopped before it finished. Nothing was kept; start again.");
});

test("the new device shows its code, then asks by the other device's name, which is text", async () => {
  await at(entering({ code: "7K2M-QX4T-9RWDE" }));
  assert.equal(await title(), "Type this code on your other device");
  assert.equal(await page.text(".pd-pairing-code"), "7K2M-QX4T-9RWDE");
  assert.equal(await page.style(".pd-pairing-code", "user-select"), "text");
  assert.deepEqual(await buttons(), ["Cancel"]);
  assert.equal(
    await page.eval("document.documentElement.scrollWidth <= window.innerWidth"),
    true,
    "nothing is wider than the window",
  );
  // The name is the other side's, so it is text whatever it holds.
  const name = hostileTexts("1").find((t) => t.includes("<img")) ?? "<img src=x onerror=alert(1)>";
  await show(entering({ name, asking: true }));
  await titled(`Does your other device say “${name}” is added?`);
  assert.equal(
    await page.eval("document.querySelectorAll('.pd-pairing img, .pd-pairing a').length"),
    0,
  );
  assert.deepEqual(await buttons(), ["No", "Yes"]);
  // A Return answers nothing.
  await page.type("\r");
  await press("Yes");
  await asked("confirmEntry");
  assert.deepEqual(await calls(page, "cancel"), []);
  await press("No");
  assert.deepEqual(await asked("cancel"), [{ confirmedUnreachable: false }]);
  assert.equal((await calls(page, "confirmEntry")).length, 1);
});

test("a closed text is started again, and a relay that does not answer is named", async () => {
  await at(entering({ closed: true }));
  assert.equal(await title(), "This text is closed or was already used");
  await press("Start again");
  await asked("cancel");
  await show(entering({ unanswered: true }));
  await titled("Your relay does not answer");
  await says(
    `Pardner is trying ${ADDRESS}. Check that the relay is running and that this Mac can reach it.`,
  );
});

test("a refused first entry takes the text again, and the wait's Cancel asks before it erases", async () => {
  await at({ is: "enrolling", asksSecret: true }, { cancel: { is: "confirm-unreachable" } });
  await titled("Paste your relay's text again");
  assert.equal(
    await page.eval(`document.activeElement === ${input(FIELD)}`),
    true,
    "the field has the focus",
  );
  await page.type(TEXT);
  await page.type("\r");
  assert.deepEqual(await asked("enterText"), [{ text: TEXT, pasted: true }]);
  await holds(FIELD, "");
  await press("Cancel");
  await says("The relay does not answer.");
  assert.deepEqual(await buttons(), ["Continue", "Keep waiting", "Erase and cancel"]);
  await press("Keep waiting");
  assert.deepEqual(await buttons(), ["Continue", "Cancel"]);
  await press("Cancel");
  await press("Erase and cancel");
  assert.deepEqual((await asked("cancel", 3))[2], { confirmedUnreachable: true });
});

test("the wait names a relay that does not answer, and Cancel from it leaves the first screen", async () => {
  await at({ is: "enrolling", asksSecret: false });
  await page.emit("link:relay", {
    reachable: false,
    relay: { address: ADDRESS, key: "a".repeat(64) },
  });
  await page.emit("link:light", "unreached");
  await says(
    `Nothing answers at ${ADDRESS}. Check the address and that the relay is running, then Cancel to paste the text again.`,
  );
  // The link's erase says no relay before it says the phase.
  await page.emit("link:relay", { reachable: true });
  await show({ is: "unpaired" });
  assert.equal(await title(), "Welcome to Pardner");
  assert.equal(await value(FIELD), "");
});

test("a dead end's Pair again is one press, and says when it did not", async () => {
  await at({ is: "removed" }, { pairAgain: false });
  assert.deepEqual(await buttons(), ["Pair again", "Recover with your recovery key"]);
  await press("Pair again");
  await says("Pardner could not pair this Mac again. Try again.");
  assert.equal((await calls(page, "pairAgain")).length, 1);
  await press("Recover with your recovery key");
  await titled("Recover with your recovery key");
  await press("Back");
  await titled("This Mac was removed from your devices");
  await show({ is: "fault", kind: "failed", advice: "Pardner could not start." });
  assert.deepEqual(await buttons(), ["Retry"]);
  await press("Retry");
  await asked("retry");
});

test("a field of the screens takes no style of the composer's, whose sheet the window carries too", async () => {
  await at({ is: "enrolling", asksSecret: true });
  const [around, alone] = await page.eval<[number, number]>(
    `(() => { const i = document.querySelector(".pd-pairing input");
      return [i.parentElement.getBoundingClientRect().height, i.getBoundingClientRect().height]; })()`,
  );
  assert.equal(around, alone, "a field with no title and no line is its input's height");
});

test("no rule of the screens' sheets reaches the paired window", async () => {
  await open(page, {
    ...PAIRING,
    send: { is: "queued", name: "ab".repeat(16) },
    draft: {
      text: "first line\nsecond line",
      files: [],
      generation: 1,
      entries: [],
      window: false,
    },
    setDraft: { kept: true, generation: 1 },
    settled: undefined,
    dismiss: undefined,
    acknowledgeUndelivered: undefined,
  });
  await paired(page);
  const talk = new Talk();
  talk.answer();
  // The relay answers before it brings the first channel, which then takes the screen; a launch with channels takes the
  // sessions board, which has no composer.
  await tell(page, { is: "loaded" }, { is: "settled" });
  await tell(page, delivered(talk), { is: "unreached" });
  const field = "#pd-conversation .pd-composer-card .pd-field";
  await page.until(`document.querySelector(${literal(field)})?.children.length >= 2`);
  assert.deepEqual(
    [await page.style(field, "display"), await page.style(field, "row-gap")],
    ["block", "normal"],
    "the composer's field is laid out by its own sheets",
  );
  assert.deepEqual(
    await page.eval(
      `[...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).map((rule) => rule.selectorText)
        .filter((s) => s && /\\.pd-(gate|pairing|form-|field-|name-)/.test(s) && document.querySelector(s))`,
    ),
    [],
  );
});

test("the screens are reached when they are taller than the window, and a paired Mac leaves them", async () => {
  await at({ is: "unpaired", note: "stale-sheet" });
  // Shorter than the least window, so that the screen overflows whatever its words take.
  await page.resize(942, 320);
  const [content, room] = await page.eval<[number, number]>(
    `(() => { const b = document.querySelector(".pd-gate-body"); return [b.scrollHeight, b.clientHeight]; })()`,
  );
  assert.ok(content > room, `the screen overflows: ${content} in ${room}`);
  assert.equal(await page.style(".pd-gate-body", "overflow-y"), "auto");
  await page.eval(`void document.querySelector(".pd-pairing > :last-child").scrollIntoView()`);
  const [bottom, height] = await page.eval<[number, number]>(
    `[document.querySelector(".pd-pairing > :last-child").getBoundingClientRect().bottom, window.innerHeight]`,
  );
  assert.ok(bottom <= height, "the last way in is reached");
  await page.resize(1280, 800);
  await type(FIELD, "left behind");
  await paired(page);
  assert.equal(await page.eval("document.querySelector('.pd-gate')"), null);
  // The screens of the next pairing start empty.
  await show({ is: "removed" });
  await show({ is: "unpaired" });
  assert.equal(await value(FIELD), "");
  assert.equal(FIXTURES.windowContent, null);
});
