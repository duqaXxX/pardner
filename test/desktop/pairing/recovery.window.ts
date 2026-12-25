/**
 * A recovery with the recovery key on the app's own page with real input (P9 design 4.3): the form and the block pasted into it, the
 * key's field and what keeps the key out of the document, the questions, the earlier keys and the end. The rules of each step are
 * `recovery.test.ts`'s. The key is synthetic, and a paste is told to the field, so the Mac's clipboard is not touched.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Phase, RecoveryStep } from "../../../app/host-interface.ts";
import { RECOVERY_SYMBOLS } from "../../../app/recovery-text.ts";
import { formatRecoveryKey } from "../../support/recovery-text.ts";
import type { Fixtures } from "../fake-host.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { calls, open } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";

let page: Page;
before(async () => {
  page = await openPage();
});
after(() => page.close());

const SECRET = Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + 1) & 255);
const WRITTEN = formatRecoveryKey(SECRET);
const SYMBOLS = WRITTEN.replaceAll("-", "");
const GROUPS = WRITTEN.split("-").filter((group) => group.length === 4);
const PERSON = "9d".repeat(32);
const ADDRESS = "relay.example:7443";
const KEY = `04${"cf".repeat(64)}`;
const COPIED = `Person: ${PERSON}\nRelay: ${ADDRESS}\nRelay key: ${KEY}`;
const HOST: Fixtures = {
  recover: {},
  keyAnswer: undefined,
  cancel: { is: "abandoning" },
  answerDevices: true,
  answerNewKey: {},
  anotherKey: undefined,
  quitRecovery: true,
  recoveryDone: undefined,
  earlierKey: undefined,
  giveUp: undefined,
};
const FIELD = ".pd-typed-key";

async function show(phase: Phase) {
  await page.emit("link:phase", phase);
  await page.until(`document.querySelector(".pd-gate")?.dataset.phase === "${phase.is}"`);
}

const titled = (said: string) =>
  page.until(`document.querySelector(".pd-pairing h1")?.textContent === ${literal(said)}`);
const step = async (next: RecoveryStep, title: string) => {
  await show({ is: "recovering", step: next });
  await titled(title);
};

/** A fresh page at the recovery's `next` step. */
async function at(next: RecoveryStep, title: string) {
  await open(page, HOST);
  await step(next, title);
}

const all = (selector: string) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(selector)})].map((e) => e.textContent)`,
  );
const buttons = () => all(".pd-pairing button");
const button = (said: string) =>
  `[...document.querySelectorAll(".pd-pairing button")].find((b) => b.textContent === ${literal(said)})`;
const disabled = (said: string) => page.eval<boolean>(`${button(said)}.disabled`);

/** The button whose text is `said`, pressed with the mouse. */
async function press(said: string) {
  await page.until(`${button(said)}?.disabled === false`);
  await page.eval(`void ${button(said)}.setAttribute("data-test", "pressed")`);
  await page.click('[data-test="pressed"]');
  await page.eval(
    `void document.querySelector('[data-test="pressed"]')?.removeAttribute("data-test")`,
  );
}

const asked = async (method: string, times = 1) => {
  await waitFor(
    `${method} asked ${times} times`,
    async () => (await calls(page, method)).length >= times,
  );
  return calls(page, method);
};

const input = (label: string) =>
  `[...document.querySelectorAll(".pd-pairing input")].find((i) => (i.labels[0]?.textContent ?? i.ariaLabel) === ${literal(label)})`;
const values = () =>
  page.eval<string[]>(`[...document.querySelectorAll(".pd-pairing input")].map((i) => i.value)`);

/** A paste told to a field; true when the field is left to take it. */
const paste = (label: string, text: string) =>
  page.eval<boolean>(
    `(() => { const data = new DataTransfer(); data.setData("text/plain", ${literal(text)});
      return ${input(label)}.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })); })()`,
  );

const focused = () =>
  page.eval<boolean>(`document.activeElement?.matches(${literal(FIELD)}) === true`);
const typedTo = (count: number) =>
  page.until(`document.querySelectorAll('.pd-typed-key-dot[data-typed]').length === ${count}`);
const says = (line: string) =>
  page.until(
    `[...document.querySelectorAll(".pd-pairing p")].some((p) => p.textContent === ${literal(line)})`,
  );

interface AXNode {
  name?: { value?: string };
  value?: { value?: string };
}
const tree = async () => (await page.cdp<{ nodes: AXNode[] }>("Accessibility.getFullAXTree")).nodes;

test("the form takes the block Copy gave from a paste into any field, and Return sends it", async () => {
  await open(page, HOST);
  await show({ is: "removed" });
  await press("Recover with your recovery key");
  await titled("Recover with your recovery key");
  assert.deepEqual(await buttons(), ["Back", "Continue"], "no Paste button");
  assert.equal(await page.eval(`document.activeElement === ${input("Person id")}`), true);
  assert.equal(await paste("Relay public key", COPIED), false);
  await waitFor("the three fields filled", async () => (await values())[2] === KEY);
  assert.deepEqual(await values(), [PERSON, ADDRESS, KEY]);
  assert.equal(await paste("Person id", PERSON), true, "one value is the field's own paste");
  assert.equal(await paste("Person id", "not\nthe three"), false);
  await says(
    "That text does not hold the three values. Paste the person id, the relay address and the relay key, or type them.",
  );
  assert.deepEqual(await values(), [PERSON, ADDRESS, KEY]);
  await page.eval(`void ${input("Relay address")}.focus()`);
  await page.type("\r");
  assert.deepEqual(await asked("recover"), [{ person: PERSON, address: ADDRESS, relayKey: KEY }]);
});

test("the key's field has the focus as it appears and keeps it, and only a key that reads is sent", async () => {
  await at({ is: "type-key" }, "Type your recovery key");
  await waitFor("the field focused", focused);
  assert.deepEqual(await buttons(), ["Cancel", "Use this key"]);
  // A press anywhere else on the step leaves the typing where it was.
  for (const elsewhere of [".pd-pairing h1", ".pd-pairing-mark", ".pd-pairing .pd-field-hint"]) {
    await page.click(elsewhere);
    assert.equal(await focused(), true, `after a press on ${elsewhere}`);
  }
  const wrong = RECOVERY_SYMBOLS[(RECOVERY_SYMBOLS.indexOf(SYMBOLS.at(-1) as string) + 1) % 32];
  await page.type(`${SYMBOLS.slice(0, -1)}${wrong}`);
  await typedTo(53);
  await says("53 of 53 characters.");
  await says(
    "This is not a recovery key: a character is wrong. Check each character against what you wrote.",
  );
  assert.equal(await disabled("Use this key"), true);
  await page.type("\r");
  await page.press("Backspace");
  await typedTo(52);
  await says("52 of 53 characters.");
  await page.type(SYMBOLS.at(-1) as string);
  await typedTo(53);
  assert.deepEqual(await calls(page, "keyAnswer"), [], "a wrong check symbol sends nothing");
  assert.equal(await disabled("Use this key"), false);
  const said = `${await page.eval<string>(
    "[document.documentElement.outerHTML, document.documentElement.textContent].join()",
  )}${JSON.stringify(await tree())}`.toUpperCase();
  for (const group of GROUPS) assert.ok(!said.includes(group), `the group ${group} is on screen`);
  const field = (await tree()).find((node) => node.name?.value === "Type the recovery key");
  assert.equal(field?.value?.value, "53 of 53 characters typed");
  await page.type("\r");
  assert.deepEqual(await asked("keyAnswer"), [{ key: SYMBOLS }]);
});

test("Escape and Cancel decline the entry with no key, and a step that is left wipes what was typed", async () => {
  for (const decline of [() => page.press("Escape"), () => press("Cancel")]) {
    await at({ is: "type-key" }, "Type your recovery key");
    await waitFor("the field focused", focused);
    await page.type(SYMBOLS.slice(0, 5));
    await typedTo(5);
    await decline();
    assert.deepEqual(await asked("keyAnswer"), [{}]);
    await typedTo(0);
  }
  await step({ is: "reading" }, "Reading your devices");
  await step({ is: "type-key" }, "Type your recovery key");
  await waitFor("the field focused", focused);
  await page.type("abc");
  await typedTo(3);
  // The bytes of the field that goes are seen as they are zeroed: the next one starts empty either way.
  await page.eval(`window.zeroed = 0;
    const fill = Uint8Array.prototype.fill;
    Uint8Array.prototype.fill = function (value, ...range) {
      if (value === 0 && this.length === 53 && this.some((symbol) => symbol !== 0)) window.zeroed++;
      return fill.call(this, value, ...range);
    }; true`);
  await step({ is: "reading" }, "Reading your devices");
  await page.until("window.zeroed === 1");
  await step({ is: "type-key" }, "Type your recovery key");
  await typedTo(0);
  await step({ is: "reading" }, "Reading your devices");
  // The listeners of the step went with it: a press elsewhere is the page's own again.
  assert.equal(
    await page.eval(
      `document.querySelector(".pd-pairing h1").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }))`,
    ),
    true,
  );
  await page.press("Escape");
  assert.equal((await calls(page, "keyAnswer")).length, 1, "the step left answers nothing");
});

const MAC = "1a".repeat(32);
const BOT = "9c".repeat(32);
const OLD = "0f".repeat(32);
const LISTED: RecoveryStep = {
  is: "ask-devices",
  length: 9,
  devices: [
    { id: MAC, kind: "app", shortForm: "1a1a-1a1a-1a1a-1a1a", position: 1, earlier: false },
    { id: BOT, kind: "bot", shortForm: "9c9c-9c9c-9c9c-9c9c", position: 4, earlier: false },
    { id: OLD, kind: "app", shortForm: "0f0f-0f0f-0f0f-0f0f", position: 6, earlier: true },
  ],
  earlier: { is: "named" },
};
const ticks = () =>
  page.eval<boolean[]>(
    `[...document.querySelectorAll(".pd-recovery-tick input")].map((box) => box.checked)`,
  );

test("the questions ask what is pressed", async () => {
  await at(LISTED, "Could someone else have one of your devices?");
  await press("Yes");
  assert.deepEqual(await asked("answerDevices"), [{ kept: [] }]);
  await press("No");
  await titled("Which of your devices do you still have?");
  assert.deepEqual(await ticks(), [true, true, false], "this Mac's earlier keys start unticked");
  await press("Continue");
  assert.deepEqual((await asked("answerDevices", 2))[1], { kept: [MAC, BOT] });
  await press("Cancel");
  await asked("cancel");
  await step({ is: "ask-new-key" }, "Make a new recovery key?");
  await press("Make a new recovery key");
  await press("Keep my recovery key");
  assert.deepEqual(await asked("answerNewKey", 2), [{ make: true }, { make: false }]);
  await step({ is: "refused", why: "person-gone" }, "Your relay no longer knows this person");
  await press("Quit recovery and keep this Mac as it is");
  await asked("quitRecovery");
  await step({ is: "refused", why: "not-current" }, "This is not your current recovery key");
  await press("Type the key");
  await asked("anotherKey");
});

test("the list of devices ticks by keyboard and by its row, and VoiceOver reads each row", async () => {
  await at(LISTED, "Could someone else have one of your devices?");
  await press("No");
  await titled("Which of your devices do you still have?");
  const names = (await tree()).map((node) => node.name?.value);
  for (const name of [
    "App 1a1a-1a1a-1a1a-1a1a, entry 2 of 9",
    "Bot 9c9c-9c9c-9c9c-9c9c, entry 5 of 9. A bot left out is set up again on its machine.",
    "App 0f0f-0f0f-0f0f-0f0f, entry 7 of 9. This Mac's earlier keys",
  ])
    assert.ok(names.includes(name), name);
  // The whole row is clicked, so it shows the hand.
  assert.equal(await page.style(".pd-recovery-tick", "cursor"), "pointer");
  await page.eval(`void document.querySelector(".pd-recovery-tick input").focus()`);
  await page.press(" ");
  await page.until(`!document.querySelector(".pd-recovery-tick input").checked`);
  await page.press("Tab");
  await page.press(" ");
  assert.deepEqual(await ticks(), [false, false, false]);
  assert.ok((await buttons()).includes("Continue with this Mac alone"));
  await page.eval(
    `void document.querySelectorAll(".pd-recovery-tick")[2].setAttribute("data-test", "row")`,
  );
  await page.click('[data-test="row"] .pd-pairing-line');
  await page.until(`document.querySelectorAll(".pd-recovery-tick input")[2].checked`);
  await press("Continue");
  assert.deepEqual(await asked("answerDevices"), [{ kept: [OLD] }]);
  await press("Back");
  await titled("Could someone else have one of your devices?");
  await press("No");
  assert.deepEqual(await ticks(), [true, true, false], "the list opens afresh from the question");
});

test("a key given up is confirmed first, on its own card", async () => {
  const epochs = [
    {
      channel: "0a".repeat(32),
      epoch: "01".repeat(32),
      place: 0,
      space: false,
      unopened: { count: 0 },
    },
  ];
  await at(
    {
      is: "opening",
      refusedKey: false,
      waiting: [
        { key: "02".repeat(32), isCurrent: false, epochs },
        { key: "03".repeat(32), isCurrent: false, epochs: [] },
      ],
    },
    "Opening your history",
  );
  const cards = () => all(".pd-pairing-card");
  assert.equal((await cards()).length, 2);
  assert.notEqual(await page.style(".pd-pairing-card", "border-top-style"), "none");
  assert.equal(await page.style(".pd-pairing-lines", "white-space"), "pre-line");
  await press("I no longer have this key");
  await page.until(`document.querySelector(".pd-pairing-card .pd-pairing-warning") !== null`);
  assert.equal(await page.eval("document.querySelectorAll('.pd-pairing-warning').length"), 1);
  await press("I no longer have this key");
  assert.deepEqual(await asked("giveUp"), [{ key: "02".repeat(32) }]);
  await press("Type the key");
  await asked("earlierKey");
});

test("done opens with Done focused, so that Return finishes", async () => {
  await at({ is: "done", destroyable: ["02".repeat(32)] }, "The recovery is done");
  await page.until(`document.activeElement === ${button("Done")}`);
  await page.type("\r");
  await asked("recoveryDone");
});

test("Return still finishes after a click on the words took the focus off Done", async () => {
  await at({ is: "done", destroyable: ["02".repeat(32)] }, "The recovery is done");
  await page.until(`document.activeElement === ${button("Done")}`);
  await page.click(".pd-pairing h1");
  await page.until(`document.activeElement === document.body`);
  await page.type("\r");
  await asked("recoveryDone");
});
