/**
 * The Relay pane in a real window (P9 design 4.5 and 4.2): the
 * relay this Mac talks to, the edit of its address and what ends it, and Pair again with its question.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Events } from "../../../app/host-interface.ts";
import { computed, problems } from "../window/components.ts";
import { openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { asked, called, open, press, shows, texts } from "./settings-page.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

const KEY = `04${"ab".repeat(64)}`;
const RELAY = { address: "relay.example:8443", key: KEY };
const ADDRESS = "Enter host:port, with a port from 1 to 65535. No scheme, no path.";
const CANNOT = "Pardner cannot change the address now.";
const NOT_PAIRED = "Pardner could not pair this Mac again. Try again.";
const NOTE =
  "Each Mac keeps its own address. A bot reads RELAY_ADDRESS from its settings when it starts: change it there and restart the bot. Your recovery sheet shows the address it was printed with.";

const buttons = () =>
  page.eval<[string, string | null][]>(
    "[...document.querySelectorAll('.pd-pane button')].map((b) => [b.textContent, b.ariaLabel])",
  );
const light = (light: Events["link:light"]) => page.emit("link:light", light);
const relay = (reachable = true, shown: NonNullable<Events["link:relay"]["relay"]> = RELAY) =>
  page.emit("link:relay", { reachable, relay: shown });
const field = "document.querySelector('input[aria-label=\"Relay address\"]')";
const says = (selector: string, words: string | null) =>
  page.until(
    `(document.querySelector(${JSON.stringify(selector)})?.textContent ?? null) === ${JSON.stringify(words)}`,
  );
const closes = async () => (await asked(page, "closeWindow")).length;

/** The pane with the relay told and connected. */
async function paired(fixtures: Parameters<typeof open>[2] = {}): Promise<void> {
  await open(page, "Relay", fixtures);
  await relay();
  await light("connected");
  await page.until("document.querySelector('.pd-settings-value')");
}

/** Opens the edit of the address, with its field focused. */
async function edit(fixtures: Parameters<typeof open>[2] = {}): Promise<void> {
  await paired(fixtures);
  await press(page, "Change");
  await page.until(`document.activeElement === ${field}`);
}

/** The whole address replaced at once, as a paste over a selection is told. */
const put = (text: string) =>
  page.eval(
    // A block, not a function, around the `const`: CodeQL reads text built around a function as code to sanitize.
    `{ const input = ${field};
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(text)});
      input.dispatchEvent(new InputEvent("input", { bubbles: true })); }`,
  );

const offerPairAgain = async () => {
  await light("other-key");
  await relay(false);
  await page.until("document.querySelector('[aria-label=\"Pair this Mac again\"]')");
};
const questionShows = () => page.until("document.querySelector('dialog:modal')");
const questionGone = () => page.until("!document.querySelector('dialog:modal')");

test("the pane shows the address, the state, the relay key and what each Mac keeps", async () => {
  await paired();
  assert.deepEqual(await texts(page, ".pd-pane h3"), ["Address", "State", "Relay key", "Version"]);
  assert.deepEqual(await texts(page, ".pd-settings-value"), [RELAY.address, KEY]);
  await says(".pd-settings-state", "Connected");
  await says(".pd-settings-note", NOTE);
  assert.deepEqual(await buttons(), [
    ["Change", "Change the relay address"],
    ["Copy", "Copy the relay key"],
  ]);
  for (const value of ["address", "key"]) {
    const selectable = await page.style(`[data-value=${value}]`, "user-select");
    assert.equal(selectable, "text", `the ${value} can be selected`);
  }
  await relay(true, { address: "[2001:db8::1]:7443", key: KEY });
  await says("[data-value=address]", "[2001:db8::1]:7443");
  assert.deepEqual(await problems(page), []);
});

test("the state is the link's light in its words", async () => {
  await open(page, "Relay");
  await says(".pd-settings-state", "Reconnecting…");
  for (const [value, word] of [
    ["connected", "Connected"],
    ["reconnecting", "Reconnecting…"],
    ["unreached", "Not connected"],
    ["ended", "Not connected"],
    ["other-key", "Other relay key"],
  ] as const) {
    await light(value);
    await says(".pd-settings-state", word);
  }
});

test("the state says why the app and the relay cannot work together, and its dot takes the waiting colour", async () => {
  await paired();
  const dot = () => page.style(".pd-settings-dot", "background-color");
  const token = (name: string) => computed(page, "color", `var(--color-side-light-${name})`);
  assert.equal(await dot(), await token("on"));
  await relay(true, { ...RELAY, version: "0.26.0", minApp: "0.26.0" });
  await says(
    "[data-value=link-warning]",
    "The relay needs this app at 0.26.0 or later, and this app is 0.25.0, so they cannot work together. Update this app.",
  );
  assert.equal(
    await page.eval(
      "document.querySelector('[data-value=link-warning]').parentElement.querySelector('h3').textContent",
    ),
    "State",
  );
  assert.equal(await dot(), await token("wait"));
  await says(".pd-settings-state", "Connected");
  await light("unreached");
  await says(".pd-settings-state", "Not connected");
  assert.equal(await dot(), await token("off"));
  await relay(true, { ...RELAY, version: "0.26.0" });
  await light("connected");
  await says("[data-value=link-warning]", null);
  assert.equal(await dot(), await token("on"));
  assert.deepEqual(await problems(page), []);
});

test("before the link has said the relay there is no address and no key", async () => {
  await open(page, "Relay");
  await light("connected");
  await says(".pd-settings-state", "Connected");
  assert.deepEqual(await texts(page, ".pd-pane h3"), ["State", "Version"]);
  assert.deepEqual(await buttons(), []);
});

test("Copy writes the whole relay key", async () => {
  await paired({ writeClipboard: undefined });
  await press(page, "Copy");
  await called(page, "writeClipboard");
  assert.deepEqual(await asked(page, "writeClipboard"), [{ text: KEY }]);
});

test("Change opens a field on the address in use, which Cancel and Escape leave", async () => {
  await edit();
  assert.equal(await page.eval(`${field}.value`), RELAY.address);
  assert.deepEqual(await page.eval(`[${field}.selectionStart, ${field}.selectionEnd]`), [
    0,
    RELAY.address.length,
  ]);
  await says(".pd-settings-hint", "As host:port.");
  assert.deepEqual((await buttons()).slice(0, 2), [
    ["Cancel", "Cancel changing the address"],
    ["Save", "Save the address"],
  ]);
  await put("typed");
  await press(page, "Cancel");
  await page.until(`!${field}`);
  await press(page, "Change");
  await page.until(`${field}.value === ${JSON.stringify(RELAY.address)}`);
  await page.press("Escape");
  await page.until(`!${field}`);
  assert.equal(await closes(), 0, "the Escape was the edit's");
  await page.press("Escape");
  await called(page, "closeWindow");
  assert.deepEqual(await asked(page, "changeRelay"), []);
});

test("Return and Save ask for what was typed, as typed, and the edit closes when it is taken", async () => {
  for (const send of [() => page.type("\r"), () => press(page, "Save")]) {
    await edit({ changeRelay: {} });
    await put(" relay2.example:9443 ");
    await send();
    await page.until(`!${field}`);
    assert.deepEqual(await asked(page, "changeRelay"), [{ address: " relay2.example:9443 " }]);
    assert.equal(await closes(), 0);
  }
});

test("what the link says of the relay meanwhile leaves the typed address alone", async () => {
  await edit();
  await put("typed:1");
  await relay(false, { address: "other.example:1", key: KEY });
  await light("unreached");
  await says(".pd-settings-state", "Not connected");
  assert.equal(await page.eval(`${field}.value`), "typed:1");
});

test("an address that does not read stays in the field with its sentence", async () => {
  await edit({ changeRelay: { refused: "address" } });
  await put("https://relay.example");
  await page.type("\r");
  await says(".pd-settings-problem", ADDRESS);
  assert.equal(await page.eval(`${field}.value`), "https://relay.example");
  assert.equal(await page.eval(`${field}.ariaInvalid`), "true");
  await page.set({ changeRelay: {} });
  await page.type("\r");
  await page.until(`!${field}`);
  await press(page, "Change");
  await says(".pd-settings-problem", null);
});

test("a change that cannot be made says so", async () => {
  for (const [answer, sentence] of [
    [{ refused: "notReady" }, CANNOT],
    [{ failed: "The link's own sentence." }, "The link's own sentence."],
    [undefined, CANNOT],
  ] as const) {
    // With no answer for it the host rejects the request.
    await edit(answer ? { changeRelay: answer } : {});
    await put("relay2.example:9443");
    await page.type("\r");
    await says(".pd-settings-problem", sentence);
    assert.equal(await page.eval(`${field}.value`), "relay2.example:9443");
  }
});

test("an address the contract takes no request for is refused by the page", async () => {
  await edit({ changeRelay: {} });
  for (const text of ["", "a".repeat(256)]) {
    await put(text);
    await page.type("\r");
    await says(".pd-settings-problem", ADDRESS);
  }
  assert.deepEqual(await asked(page, "changeRelay"), []);
  await put("a".repeat(255));
  await page.type("\r");
  await page.until(`!${field}`);
  assert.deepEqual(await asked(page, "changeRelay"), [{ address: "a".repeat(255) }]);
});

test("one change is asked at a time, with the buttons off until it answers", async () => {
  await edit({ changeRelay: { refused: "address" } });
  const during = await page.eval(`(async () => {
    const form = document.querySelector('form');
    form.requestSubmit(); form.requestSubmit();
    await null;
    return [...form.querySelectorAll('button')].map((b) => b.disabled).concat(${field}.readOnly);
  })()`);
  assert.deepEqual(during, [true, true, true]);
  await says(".pd-settings-problem", ADDRESS);
  assert.equal((await asked(page, "changeRelay")).length, 1);
});

test("the edit goes with a change of pane, and stays when the same pane is asked for", async () => {
  await edit({ changeRelay: { refused: "address" } });
  await put("typed");
  await page.emit("window:content-changed", undefined);
  await page.type("\r");
  await says(".pd-settings-problem", ADDRESS);
  assert.equal(await page.eval(`${field}.value`), "typed");
  await page.click("nav button:nth-of-type(1)");
  await shows(page, "General");
  await page.click("nav button:nth-of-type(4)");
  await shows(page, "Relay");
  await page.until("document.querySelector('[data-value=address]')");
  assert.equal(await page.eval(`${field}`), null);
  await says(".pd-settings-problem", null);
});

test("Pair again shows only while another key answered and no dial has reached the relay", async () => {
  await paired();
  await light("other-key");
  await says(".pd-settings-state", "Other relay key");
  assert.equal((await buttons()).length, 2, "a dial has reached the relay since");
  await offerPairAgain();
  assert.deepEqual((await buttons())[1], ["Pair again…", "Pair this Mac again"]);
  await relay(true);
  await page.until("!document.querySelector('[aria-label=\"Pair this Mac again\"]')");
});

test("Pair again asks first, in the bar's words, and Cancel and Escape erase nothing", async () => {
  await paired();
  await offerPairAgain();
  await press(page, "Pair again…");
  await questionShows();
  assert.deepEqual(await texts(page, "dialog h2"), ["Pair this Mac again?"]);
  assert.deepEqual(await texts(page, "dialog p"), [
    "Do this only if you made your relay again. If you did not, this network may be answering in its place: change network or check the relay's address in Settings, Relay, and keep this pairing.",
    "Pairing again erases this Mac's keys, its pairing and the messages it has not sent.",
  ]);
  assert.deepEqual(await texts(page, "dialog button"), ["Cancel", "Pair Again"]);
  // The blank line between the two paragraphs, which the pane's own text rules must not take.
  assert.notEqual(await page.style("dialog p", "margin-bottom"), "0px");
  await press(page, "Cancel");
  await questionGone();
  await press(page, "Pair again…");
  await questionShows();
  await page.press("Escape");
  await questionGone();
  assert.equal(await closes(), 0, "the Escape was the question's");
  assert.deepEqual(await asked(page, "pairAgain"), []);
});

test("a confirmed Pair again is asked once, and a false answer says it could not", async () => {
  for (const answer of [false, undefined, true]) {
    await paired(answer === undefined ? {} : { pairAgain: answer });
    await offerPairAgain();
    await press(page, "Pair again…");
    await questionShows();
    await press(page, "Pair Again");
    await called(page, "pairAgain");
    await questionGone();
    if (answer === true) {
      await says(".pd-settings-problem", null);
    } else {
      await says(".pd-settings-problem", NOT_PAIRED);
    }
    assert.equal((await asked(page, "pairAgain")).length, 1);
  }
});

test("a Pair again that is then taken drops the line of the one that was not", async () => {
  await paired({ pairAgain: false });
  await offerPairAgain();
  await press(page, "Pair again…");
  await press(page, "Pair Again");
  await says(".pd-settings-problem", NOT_PAIRED);
  await page.set({ pairAgain: true });
  await press(page, "Pair again…");
  await press(page, "Pair Again");
  await says(".pd-settings-problem", null);
  assert.equal((await asked(page, "pairAgain")).length, 2);
});

test("the question goes with the button, and does not come back by itself", async () => {
  await paired();
  await offerPairAgain();
  await press(page, "Pair again…");
  await questionShows();
  await relay(true);
  await questionGone();
  await relay(false);
  await page.until("document.querySelector('[aria-label=\"Pair this Mac again\"]')");
  assert.equal(await page.eval("document.querySelector('dialog:modal')"), null);
  assert.deepEqual(await asked(page, "pairAgain"), []);
});
