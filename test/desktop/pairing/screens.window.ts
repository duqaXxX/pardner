/**
 * The screens before this Mac is paired, on the app's own page with real input (P9 design 4.2): the first screen, the two forms, the
 * wait, the joining screen and the dead ends, all by the contract's events. The decisions are the model's (`pairing.test.ts`); here, what
 * is drawn, what a press and Return ask, the secret's field, and the form that stays while the phases pass over it. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Phase } from "../../../desktop/host-interface.ts";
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

const KEY = "04".padEnd(130, "a");
const SECRET = "cd".repeat(32);
const ADDRESS = "relay.example:7443";
const INFO = { name: "Pardner", version: "1", computerName: "Mac A", userName: "Ada Lovelace" };
const PAIRING: Fixtures = {
  appInfo: INFO,
  setUp: {},
  join: {},
  retypeSecret: { retyped: true },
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

test("the first screen offers the three ways, under the mark, and its buttons are clicked", async () => {
  await at({ is: "unpaired" });
  assert.equal(await title(), "Pardner needs a relay of your own");
  assert.deepEqual(await all(".pd-pairing-mark"), ["Pardner"]);
  assert.deepEqual(await buttons(), [
    "This is my first device",
    "I already use Pardner on another device",
    "Recover with your recovery key",
  ]);
  assert.equal(
    await page.style(".pd-gate", "app-region"),
    "drag",
    "no title bar: the strip moves the window",
  );
  assert.equal(await page.style(".pd-gate-body", "app-region"), "no-drag");
  assert.equal(await page.style(".pd-pairing button", "cursor"), "pointer");
  // Nothing is read of the Mac before a form asks.
  assert.deepEqual(await calls(page, "appInfo"), []);
});

test("the first device's form opens focused and filled with the user's name, and the secret is masked", async () => {
  await at({ is: "unpaired" });
  await press("This is my first device");
  await titled("Your first device");
  await holds("Your name", "Ada Lovelace");
  assert.equal(await page.eval(`document.activeElement === ${input("Relay address")}`), true);
  assert.deepEqual(
    await page.eval(
      `[...document.querySelectorAll(".pd-pairing input")].map((i) => [i.type, i.autocomplete, i.spellcheck, i.placeholder])`,
    ),
    [
      ["text", "off", false, "relay.example.net:7443"],
      ["text", "off", false, "04…"],
      ["password", "off", false, ""],
      ["text", "off", false, "Your name"],
    ],
  );
  assert.deepEqual(await buttons(), ["Back", "Set up"]);
  assert.equal(await page.eval("document.querySelector('.pd-pairing-mark') === null"), true);
});

test("Return sends the form; a refused field is named in place of its hint and typing takes it back", async () => {
  await at({ is: "unpaired" }, { setUp: { refused: "address" } });
  await press("This is my first device");
  await holds("Your name", "Ada Lovelace");
  await type("Relay address", ADDRESS);
  await type("Relay public key", KEY);
  await type("Enrolment secret", SECRET);
  await page.type("\r");
  const refusal = "Enter host:port, with a port from 1 to 65535. No scheme, no path.";
  await says(refusal);
  assert.deepEqual(await asked("setUp"), [
    { address: ADDRESS, relayKey: KEY, secret: SECRET, name: "Ada Lovelace" },
  ]);
  assert.equal(await value("Enrolment secret"), SECRET, "kept for the next try");
  assert.equal(await page.eval(`${input("Relay address")}.getAttribute("aria-invalid")`), "true");
  await type("Relay address", "other.example:1");
  await page.until(`${input("Relay address")}.getAttribute("aria-invalid") === null`);
});

test("the form is still filled after a setup that ended unpaired, and says why", async () => {
  await at({ is: "unpaired" });
  await press("This is my first device");
  await holds("Your name", "Ada Lovelace");
  await type("Relay address", ADDRESS);
  await type("Relay public key", KEY);
  await type("Enrolment secret", SECRET);
  await press("Set up");
  await asked("setUp");
  await show({ is: "setting-up" });
  assert.equal(await title(), "Setting up");
  // The recovery key's sheet opens over this screen (`sheet.window.ts`); its Cancel declines the sheet.
  await show({ is: "sheet", context: "Person: 00" });
  assert.equal(await title(), "Setting up");
  await page.until("document.querySelector('.pd-dialog')?.open === true");
  await page.press("Escape");
  await asked("sheetAnswer");
  await show({ is: "unpaired" });
  assert.equal(await title(), "Your first device");
  assert.equal(await value("Relay address"), ADDRESS);
  assert.equal(await value("Relay public key"), KEY);
  await says("Setup was stopped before it finished. Nothing was kept; start again.");
});

test("the join form sends its four values and the joining screen shows the string to copy", async () => {
  await at({ is: "unpaired" });
  await press("I already use Pardner on another device");
  await titled("Add this Mac to your devices");
  await holds("This Mac's name", "Mac A");
  await type("Relay address", ADDRESS);
  await type("Relay public key", KEY);
  await type("Person id", "ef".repeat(32));
  await press("Join");
  assert.deepEqual(await asked("join"), [
    { address: ADDRESS, relayKey: KEY, person: "ef".repeat(32), name: "Mac A" },
  ]);
  const string = "0a1b".repeat(300);
  // A name is the pairing string's, so it is text whatever it holds.
  const name = hostileTexts("1").find((t) => t.includes("<img")) ?? "<img src=x onerror=alert(1)>";
  await show({
    is: "joining",
    pairingString: string,
    shortForm: "0000-1111-2222-3333",
    waiting: false,
    name,
  });
  assert.equal(await title(), "Add this Mac from your other device");
  assert.deepEqual(
    await page.eval(
      `(() => { const t = document.querySelector(".pd-pairing textarea");
        return [t.value, t.readOnly, t.ariaLabel, t.rows, t.spellcheck]; })()`,
    ),
    [string, true, "Pairing string", 5, false],
  );
  assert.equal(await page.text(".pd-pairing-name"), `“${name}”`);
  assert.equal(
    await page.eval("document.querySelectorAll('.pd-pairing img, .pd-pairing a').length"),
    0,
  );
  assert.equal(await page.text(".pd-pairing-short"), "0000-1111-2222-3333");
  for (const selected of [".pd-pairing-string", ".pd-pairing-short"])
    assert.equal(await page.style(selected, "user-select"), "text", selected);
  await says("Connecting to your relay…");
  await press("Copy");
  assert.deepEqual(await asked("writeClipboard"), [{ text: string }]);
  await press("Cancel");
  assert.deepEqual(await asked("cancel"), [{ confirmedUnreachable: false }]);
  assert.equal(
    await page.eval("document.documentElement.scrollWidth <= window.innerWidth"),
    true,
    "nothing is wider than the window",
  );
});

test("a refused secret is typed again, and the wait's Cancel asks before it erases", async () => {
  await at({ is: "enrolling", asksSecret: true }, { cancel: { is: "confirm-unreachable" } });
  await titled("The relay did not take the enrolment secret");
  assert.equal(
    await page.eval("document.activeElement.type"),
    "password",
    "the field has the focus",
  );
  await page.type(SECRET);
  await page.type("\r");
  assert.deepEqual(await asked("retypeSecret"), [{ text: SECRET }]);
  await holds("Enrolment secret", "");
  await press("Cancel");
  await says("The relay does not answer.");
  assert.deepEqual(await buttons(), ["Send the secret", "Keep waiting", "Erase and cancel"]);
  await press("Keep waiting");
  assert.deepEqual(await buttons(), ["Send the secret", "Cancel"]);
  await press("Cancel");
  await press("Erase and cancel");
  assert.deepEqual((await asked("cancel", 3))[2], { confirmedUnreachable: true });
});

test("the wait names a relay that does not answer, and Cancel from it reopens the form with that relay", async () => {
  await at({ is: "enrolling", asksSecret: false });
  const relay = { address: ADDRESS, key: KEY };
  await page.emit("link:relay", { reachable: false, relay });
  await page.emit("link:light", "unreached");
  await says(
    `Nothing answers at ${ADDRESS}. Check the address and that the relay is running, then Cancel to type it again.`,
  );
  // The link's erase says no relay before it says the phase.
  await page.emit("link:relay", { reachable: true });
  await show({ is: "unpaired" });
  assert.equal(await title(), "Your first device");
  assert.equal(await value("Relay address"), ADDRESS);
  assert.equal(await value("Relay public key"), KEY);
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
  await show({
    is: "fault",
    kind: "join-unmade",
    advice: "This Mac cannot make its pairing string.",
  });
  assert.deepEqual(await buttons(), ["Pair again", "Retry"]);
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
      markers: [],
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
  await tell(page, { is: "loaded" }, delivered(talk), { is: "unreached" });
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

test("a long screen scrolls in the least window, and a paired Mac leaves the screens", async () => {
  await at({ is: "unpaired", note: "stale-sheet" });
  await page.resize(942, 560);
  const [content, room] = await page.eval<[number, number]>(
    `(() => { const b = document.querySelector(".pd-gate-body"); return [b.scrollHeight, b.clientHeight]; })()`,
  );
  assert.ok(content > room, `the screen overflows the least window: ${content} in ${room}`);
  assert.equal(await page.style(".pd-gate-body", "overflow-y"), "auto");
  await page.eval(`void document.querySelector(".pd-pairing > :last-child").scrollIntoView()`);
  const [bottom, height] = await page.eval<[number, number]>(
    `[document.querySelector(".pd-pairing > :last-child").getBoundingClientRect().bottom, window.innerHeight]`,
  );
  assert.ok(bottom <= height, "the last way in is reached");
  await press("This is my first device");
  await titled("Your first device");
  await page.resize(1280, 800);
  await paired(page);
  assert.equal(await page.eval("document.querySelector('.pd-gate')"), null);
  // The screens of the next pairing start empty.
  await show({ is: "removed" });
  await show({ is: "unpaired" });
  await press("This is my first device");
  assert.equal(await value("Relay address"), "");
  assert.equal(FIXTURES.windowContent, null);
});
