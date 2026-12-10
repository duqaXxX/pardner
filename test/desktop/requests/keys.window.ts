/**
 * The keys of a request's card in the app's own window (plan 4, "Keys"), with real keys: Return is its first button and Escape its second,
 * and who else takes them. With it the key and focus cases of `RequestCardTests` and `HiddenRequestCardTests` of the Swift app, and with
 * real presses what of the mouse gives a card the keyboard and where the row's menu opens. A hidden panel is `inert` here, as the app hides
 * what it covers. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { delivered, type Talk } from "../conversation/data.ts";
import { ALICE, type Ref } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { calls, frames, tell } from "../window/shell.ts";
import {
  app,
  asking,
  bash,
  CARD,
  fixture,
  focusCard,
  focused,
  gone,
  has,
  key,
  LINE,
  NOTE,
  OPTION,
  OTHER,
  PANEL,
  PRIMARY,
  reads,
  SECONDARY,
  sent,
} from "./page.ts";

let page: Page;
before(async () => {
  page = await openPage();
});
after(() => page.close());

const ALLOW = { type: "permission", allow: true };
const DENY = { type: "permission", allow: false };
const SKIP = { type: "question", notes: {} };
const BUSY = fixture("terminal cancel");
const SINGLE = fixture("question skip");
const MULTI = {
  type: "question",
  title: null,
  questions: [
    {
      header: "",
      text: "Which?",
      multiSelect: true,
      options: [
        { label: "x", description: null, preview: null },
        { label: "y", description: null, preview: null },
      ],
    },
  ],
};
/** A call that ends with nothing queued, which gives the buttons back at once. */
const ENDED = { send: { is: "ended" } as const };

async function card(request: unknown, fixtures = {}): Promise<{ talk: Talk; ref: Ref }> {
  const made = asking(request);
  await app(page, made.talk, fixtures);
  return made;
}

const panelOpen = () => page.eval<boolean>(has(PANEL));
const checked = () =>
  page.eval<string[]>(
    `[...document.querySelectorAll(".pd-card-option")].map((o) => o.getAttribute("aria-checked"))`,
  );
/** Tab from where the keyboard is until `selector` has it. */
async function tabTo(selector: string) {
  for (let n = 0; n < 12; n++) {
    await key(page, "Tab");
    if (await page.eval(`document.activeElement.matches(${literal(selector)})`)) return;
  }
  assert.fail(`Tab never reached ${selector}`);
}

// MARK: the card's own keys

test("a card never takes the keyboard by itself, and Return does nothing until it has it", async () => {
  await card(bash("ls"));
  assert.doesNotMatch(await focused(page), /pd-card/);
  await key(page, "Enter");
  assert.deepEqual(await sent(page), []);
});

test("Return on a focused card is its first button", async () => {
  await card(bash("ls"));
  await focusCard(page);
  await key(page, "Enter");
  assert.deepEqual(await sent(page), [ALLOW]);
  await page.until(reads(LINE, "Sending…"));
});

test("Escape on a focused card is its second button, and the panel stays open", async () => {
  await card(bash("ls"));
  await focusCard(page);
  await key(page, "Escape");
  assert.deepEqual(await sent(page), [DENY]);
  assert.equal(await panelOpen(), true);
});

test("Escape on a card whose answer is on its way is no button's: the panel closes", async () => {
  await card(bash("ls"));
  await focusCard(page);
  await key(page, "Enter");
  await key(page, "Enter");
  await key(page, "Escape");
  await page.until(gone(PANEL));
  assert.deepEqual(await sent(page), [ALLOW]);
});

test("a setup card has one button: Return starts, and Escape closes the panel", async () => {
  await card(fixture("setup untouched"));
  await focusCard(page);
  await key(page, "Escape");
  await page.until(gone(PANEL));
  assert.deepEqual(await sent(page), []);
  await card(fixture("setup untouched"));
  await focusCard(page);
  await key(page, "Enter");
  const answers = await sent(page);
  // Seen once to send nothing, in a full run (2026-12-10), and not reproduced since: a failure says who had the keyboard.
  const held = `focus: ${await focused(page)}; card: ${await page.eval(`document.querySelector(${literal(CARD)})?.outerHTML`)}`;
  assert.deepEqual(
    answers,
    [{ type: "setup", selection: { model: "default", effort: "default", bypass: false } }],
    held,
  );
});

test("Return does nothing while Answer is not enabled, and Escape skips", async () => {
  await card(SINGLE);
  await focusCard(page);
  await key(page, "Enter");
  assert.deepEqual(await sent(page), []);
  await key(page, "Escape");
  assert.deepEqual(await sent(page), [SKIP]);
});

// MARK: one answer per press

test("a double click sends once", async () => {
  await card(bash("ls"));
  const at = await page.eval<{ x: number; y: number }>(
    `((r) => ({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }))(document.querySelector(${literal(PRIMARY)}).getBoundingClientRect())`,
  );
  for (const clicks of [1, 2]) {
    await page.mouse("down", at.x, at.y, { clicks });
    await page.mouse("up", at.x, at.y, { clicks });
  }
  await page.until(reads(LINE, "Sending…"));
  await frames(page);
  assert.deepEqual(await sent(page), [ALLOW]);
});

test("a held Return sends once, also when the buttons come back while it is held", async () => {
  await card(bash("ls"), ENDED);
  await focusCard(page);
  await key(page, "Enter", 5);
  await page.until(has(NOTE));
  assert.deepEqual(await sent(page), [ALLOW]);
});

// MARK: a focused button

test("Return on a focused Deny denies", async () => {
  await card(bash("ls"));
  await focusCard(page);
  await tabTo(".pd-button-plain");
  await key(page, "Enter");
  assert.deepEqual(await sent(page), [DENY]);
});

test("a held Return on a focused button presses it once", async () => {
  await card(bash("ls"), ENDED);
  await focusCard(page);
  await tabTo(".pd-button-plain");
  await key(page, "Enter", 5);
  await page.until(has(NOTE));
  assert.deepEqual(await sent(page), [DENY]);
});

test("Space on a focused button presses it", async () => {
  await card(bash("ls"));
  await focusCard(page);
  await tabTo(".pd-button-plain");
  await key(page, "Space");
  assert.deepEqual(await sent(page), [DENY]);
});

test("Escape from a focused first button is still the second", async () => {
  await card(bash("ls"));
  await focusCard(page);
  await tabTo(".pd-button-prominent");
  await key(page, "Escape");
  assert.deepEqual(await sent(page), [DENY]);
  assert.equal(await panelOpen(), true);
});

// MARK: a wait

test("Return on a busy terminal card sends nothing, also with Cancel focused and held down", async () => {
  await card(BUSY);
  await focusCard(page);
  await key(page, "Enter");
  await key(page, "Enter", 3);
  await tabTo(".pd-button-prominent");
  await key(page, "Enter");
  await key(page, "Enter", 3);
  assert.deepEqual(await sent(page), []);
  await key(page, "Space");
  assert.deepEqual(await sent(page), [{ type: "terminal", go: false }]);
});

test("Escape on a busy terminal card is its Cancel", async () => {
  await card(BUSY);
  await focusCard(page);
  await key(page, "Escape");
  assert.deepEqual(await sent(page), [{ type: "terminal", go: false }]);
  assert.equal(await panelOpen(), true);
});

test("Return on a terminal card that is not busy goes", async () => {
  await card(fixture("terminal go"));
  await focusCard(page);
  await key(page, "Enter");
  assert.deepEqual(await sent(page), [{ type: "terminal", go: true }]);
});

// MARK: a question

test("Return on a focused option answers once and does not toggle it", async () => {
  await card(MULTI);
  await page.click(OPTION);
  await page.until(`document.querySelector(".pd-card-option").matches(":focus")`);
  await key(page, "Enter");
  assert.deepEqual(await sent(page), [
    { type: "question", answers: { "Which?": ["x"] }, notes: {} },
  ]);
  assert.deepEqual(await checked(), ["true", "false"]);
});

test("a held Return on a focused option leaves it as it was", async () => {
  await card(MULTI, ENDED);
  await focusCard(page);
  await tabTo(".pd-card-option");
  // Nothing picked, so Answer is not enabled: neither the first Return nor its repeats may click the option.
  await key(page, "Enter", 4);
  assert.deepEqual(await checked(), ["false", "false"]);
  assert.deepEqual(await sent(page), []);
  await key(page, "Space");
  assert.deepEqual(await checked(), ["true", "false"], "Space picks it");
  await key(page, "Enter", 4);
  await page.until(has(NOTE));
  assert.deepEqual(await checked(), ["true", "false"]);
  assert.equal((await sent(page)).length, 1);
});

test("in the Other field Return does nothing, and Escape leaves the field and is taken", async () => {
  await card(SINGLE);
  await page.click(OTHER);
  await page.type("mine");
  await page.until(`document.querySelector(".pd-card-other").value === "mine"`);
  await key(page, "Enter");
  assert.deepEqual(await sent(page), []);
  await key(page, "Escape");
  assert.equal(await focused(page), "body");
  assert.equal(await panelOpen(), true);
  assert.deepEqual(await sent(page), [], "Skip is not pressed");
  assert.equal(await page.eval(`document.querySelector(".pd-card-other").value`), "mine");
});

test("a key of an input method's composition is left alone", async () => {
  await card(SINGLE);
  await page.click(OTHER);
  // The driver cannot compose: the events are made as Chromium makes them during a composition.
  const taken = await page.eval<boolean[]>(
    `["Enter", "Escape"].map((key) => !document.querySelector(".pd-card-other").dispatchEvent(
      new KeyboardEvent("keydown", { key, isComposing: true, bubbles: true, cancelable: true })))`,
  );
  assert.deepEqual(taken, [false, false]);
  assert.match(await focused(page), /pd-card-other/);
  assert.equal(await panelOpen(), true);
  assert.deepEqual(await sent(page), []);
});

// MARK: an ended card

for (const [what, request, answer] of [
  ["an approval", bash("mkdir ring-test"), ALLOW],
  [
    "a setup card",
    fixture("setup untouched"),
    { type: "setup", selection: { model: "default", effort: "default", bypass: false } },
  ],
] as const) {
  test(`${what} that had the keyboard and is answered holds it no longer`, async () => {
    const { talk, ref } = await card(request);
    await focusCard(page);
    const from = talk.views.length;
    const reply = talk.put(10, ALICE, { answer }, { re: ref, inThread: true });
    talk.put(5, 3, { thread: "", markdown: "" }, { re: reply, inThread: true });
    await tell(page, delivered(talk, from));
    await page.until(`!document.querySelector(${literal(CARD)}).hasAttribute("data-open")`);
    await page.until(`document.activeElement === document.body`);
    assert.equal(await page.eval(`document.querySelector(".pd-card").tabIndex`), -1);
  });
}

// MARK: a hidden card

const hide = async (hidden: boolean) => {
  await page.eval(
    `void Object.assign(document.querySelector("#pd-panel"), { inert: ${hidden} }).style.setProperty("opacity", ${hidden ? '"0"' : '""'})`,
  );
  await frames(page);
  if (hidden)
    await page.until(`!document.querySelector("#pd-panel").contains(document.activeElement)`);
};

for (const [keyCode, answer] of [
  ["Enter", ALLOW],
  ["Escape", DENY],
] as const) {
  test(`${keyCode} on a hidden card that had the keyboard answers nothing`, async () => {
    await card(bash("mkdir x"));
    await focusCard(page);
    await hide(true);
    assert.deepEqual(await sent(page), [], "hiding alone sends nothing");
    await key(page, keyCode);
    assert.deepEqual(await sent(page), []);
  });

  for (const [how, first, clicks] of [
    ["that had the keyboard", true, 1],
    ["never focused", false, 1],
    ["clicked twice", true, 2],
  ] as const) {
    test(`${keyCode} on a card ${how}, hidden, shown again and clicked answers it`, async () => {
      await card(bash("mkdir x"));
      if (first) await focusCard(page);
      await hide(true);
      await hide(false);
      for (let n = 0; n < clicks; n++) await focusCard(page);
      await key(page, keyCode);
      assert.deepEqual(await sent(page), [answer]);
    });
  }
}

test("the Other field of a hidden question card takes no key", async () => {
  await card(SINGLE);
  await page.click(OPTION);
  await page.click(OTHER);
  await hide(true);
  await page.type("q");
  await key(page, "Enter");
  assert.equal(await page.eval(`document.querySelector(".pd-card-other").value`), "");
  // Escape is the frame's here, no card's: it may close the panel.
  await key(page, "Escape");
  assert.deepEqual(await sent(page), []);
});

test("the second button's click answers too", async () => {
  await card(bash("ls"));
  await page.click(SECONDARY);
  await page.until(reads(LINE, "Sending…"));
  assert.deepEqual(await sent(page), [DENY]);
});

// MARK: what gives a card the keyboard

type At = { x: number; y: number };
const COMMAND = "mkdir ring-test";
const MONO = `${CARD} .pd-card-mono`;
const HEADING = `${CARD} .pd-card-heading`;

/** The middle of what `selector` names, or `dx` points from its left edge. */
const at = (selector: string, dx?: number): Promise<At> =>
  page.eval(
    `((r) => ({ x: Math.round(r.x + ${dx ?? "r.width / 2"}), y: Math.round(r.y + r.height / 2) }))(document.querySelector(${literal(selector)}).getBoundingClientRect())`,
  );
/** Inside the command's first word. */
const word = () => at(`${CARD} .pd-card-lines`, 12);

/**
 * A press and its release; resolves once the page has heard the release. The two come back to back, or with `held` as from a hand, with
 * the page drawn between them: what a press leaves for later has run by the release in the one order and not in the other.
 */
async function press(where: At, options: Parameters<Page["mouse"]>[3] = {}, held = false) {
  const before = await page.eval<number>("window.__released");
  await page.mouse("down", where.x, where.y, options);
  if (held) await frames(page);
  await page.mouse("up", where.x, where.y, options);
  await page.until(`window.__released > ${before}`);
  await frames(page);
}

/** A drag of the primary button, left held: `release` ends it. */
async function drag(from: At, to: At) {
  await page.mouse("move", from.x, from.y, { button: "none" });
  await page.mouse("down", from.x, from.y);
  await page.mouse("move", (from.x + to.x) / 2, to.y);
  await page.mouse("move", to.x, to.y);
  await page.until(`String(getSelection()) !== ""`);
}
async function release(where: At) {
  const before = await page.eval<number>("window.__released");
  await page.mouse("up", where.x, where.y);
  await page.until(`window.__released > ${before}`);
  await frames(page);
}

const series = async (where: At, count: number, held = false) => {
  for (let clicks = 1; clicks <= count; clicks++) await press(where, { clicks }, held);
};

/** The card in a window wide enough to hold the panel whole: a press at a point must land on the card. */
async function pointed(request: unknown = bash(COMMAND)) {
  await page.resize(1200, 800);
  await card(request);
  await page.eval(
    `void (window.__released = 0, addEventListener("pointerup", () => window.__released++, true))`,
  );
}

const inCard = () =>
  page.eval<boolean>(`document.querySelector(".pd-card").contains(document.activeElement)`);
const selection = () => page.eval<string>("String(getSelection())");
/** What a copy of the page's selection writes, with a clipboard of the test's own: the Mac's is every session's. */
const copied = () =>
  page.eval<string>(
    `((data) => (document.dispatchEvent(new ClipboardEvent("copy", { clipboardData: data, cancelable: true })), data.getData("text/plain")))(new DataTransfer())`,
  );

/** The card has no keyboard: Return and Escape answer nothing. */
async function unheld() {
  assert.equal(await inCard(), false);
  await key(page, "Enter");
  assert.deepEqual(await sent(page), []);
}

const SECOND = [
  ["a right click", { button: "right" }],
  ["a Control-click", { control: true }],
] as const;

for (const [how, options] of SECOND)
  for (const [where, selector] of [
    ["the heading", HEADING],
    ["the command", MONO],
    ["Allow", PRIMARY],
    ["Deny", SECONDARY],
  ] as const)
    test(`${how} on ${where} gives the card no keyboard`, async () => {
      await pointed();
      await press(await at(selector), options);
      assert.deepEqual(await sent(page), [], "the click itself answers nothing");
      await unheld();
    });

test("a right click on an Answer that is not enabled gives the card no keyboard", async () => {
  await pointed(SINGLE);
  await press(await at(PRIMARY), { button: "right" });
  assert.equal(await inCard(), false);
  await key(page, "Escape");
  assert.deepEqual(await sent(page), []);
});

test("a right click on an option leaves Return with nothing to answer", async () => {
  await pointed(MULTI);
  await press(await at(OPTION), { button: "right" });
  await unheld();
  assert.deepEqual(await checked(), ["false", "false"]);
});

test("a card that had the keyboard keeps it after a right click", async () => {
  await pointed();
  await press(await at(HEADING));
  await press(await at(MONO), { button: "right" });
  await key(page, "Enter");
  assert.deepEqual(await sent(page), [ALLOW]);
});

test("a right click on the command still selects its word, which a copy takes, and opens the row's menu", async () => {
  await pointed();
  await press(await word(), { button: "right" });
  assert.equal((await selection()).trim(), "mkdir");
  assert.equal((await copied()).trim(), "mkdir");
  const menus = (await calls(page, "popMenu")) as { items: { label?: string }[] }[];
  assert.deepEqual(
    menus.map((menu) => menu.items.map((item) => item.label)),
    [["Delete…"]],
  );
});

test("a drag that selects the command gives the card no keyboard, also while it is held", async () => {
  await pointed();
  const [from, to] = [
    await at(`${CARD} .pd-card-lines`, 1),
    await at(`${CARD} .pd-card-lines`, 80),
  ];
  await drag(from, to);
  await unheld();
  await release(to);
  assert.match(await selection(), /^mkdir/);
  assert.equal(await copied(), await selection());
  await unheld();
});

test("a drag that selects the command after Show full command gives the card no keyboard", async () => {
  await pointed(bash(Array.from({ length: 12 }, (_, n) => `echo ${n}`).join("\n")));
  await press(await at(`${CARD} .pd-card-more`));
  assert.equal(await inCard(), true, "the button has it, and Return there only folds the command");
  const [from, to] = [
    await at(`${CARD} .pd-card-lines`, 1),
    await at(`${CARD} .pd-card-lines`, 60),
  ];
  await drag(from, to);
  await release(to);
  await unheld();
});

test("a drag that ends outside the card gives it no keyboard", async () => {
  await pointed();
  const from = await at(`${CARD} .pd-card-lines`, 80);
  const to = await page.eval<At>(
    `((r) => ({ x: Math.round(r.x + 2), y: Math.round(r.y - 6) }))(document.querySelector(".pd-card").getBoundingClientRect())`,
  );
  await drag(from, to);
  await release(to);
  assert.notEqual(await selection(), "");
  await unheld();
});

for (const [what, count, selected] of [
  ["a double click", 2, /^mkdir ?$/],
  ["a triple click", 3, /^mkdir ring-test\n?$/],
] as const)
  for (const [pace, held] of [
    ["sent at once", false],
    ["at a hand's pace", true],
  ] as const) {
    test(`${what} ${pace} that selects text gives the card no keyboard`, async () => {
      await pointed();
      await series(await word(), count, held);
      assert.match(await selection(), selected);
      await unheld();
    });

    test(`${what} ${pace} keeps the keyboard of a card that had it`, async () => {
      await pointed();
      await press(await at(HEADING));
      await series(await word(), count, held);
      assert.match(await selection(), selected);
      await key(page, "Enter");
      assert.deepEqual(await sent(page), [ALLOW]);
    });
  }

test("a double click that selects nothing is two clicks: the card has the keyboard", async () => {
  await pointed();
  await series(await at(HEADING), 2, true);
  await key(page, "Enter");
  assert.deepEqual(await sent(page), [ALLOW]);
});

for (const [pace, held] of [
  ["sent at once", false],
  ["at a hand's pace", true],
] as const)
  test(`a click ${pace} on the command gives the card the keyboard, also on a text that is selected`, async () => {
    await pointed();
    const [from, to] = [
      await at(`${CARD} .pd-card-lines`, 1),
      await at(`${CARD} .pd-card-lines`, 80),
    ];
    await drag(from, to);
    await release(to);
    await press(await word(), {}, held);
    assert.equal(await selection(), "");
    await key(page, "Enter");
    assert.deepEqual(await sent(page), [ALLOW]);
  });

test("a click on a card that is partly out of view gives it the keyboard and scrolls nothing", async () => {
  await pointed(bash("ls", { description: Array(12).fill("One more line.").join("\n") }));
  // The card smaller than the list and its end below it: the case a `focus()` scrolls. The composer under the list takes about 125.
  await page.resize(1200, 730);
  // The list has followed its end in the smaller window before it is moved back to its start.
  await frames(page);
  const LIST = `document.querySelector(".pd-card").closest(".scroll")`;
  await page.eval(`void (${LIST}.scrollTop = 0)`);
  await page.until(`((list, card) => ${LIST}.scrollTop === 0 && card.height < list.height && card.bottom > list.bottom + 20)(
    ${LIST}.getBoundingClientRect(), document.querySelector(".pd-card").getBoundingClientRect())`);
  await frames(page);
  await press(await at(HEADING), {}, true);
  assert.equal(await inCard(), true);
  assert.equal(await page.eval(`${LIST}.scrollTop`), 0);
});

test("a right click on a card whose answer is on its way gives it no keyboard and opens no menu on its field", async () => {
  await pointed(SINGLE);
  await press(await at(OPTION));
  await press(await at(PRIMARY));
  await page.until(reads(LINE, "Sending…"));
  await page.eval("void document.activeElement.blur()");
  await press(await at(OTHER), { button: "right" });
  assert.equal(await inCard(), false);
  assert.deepEqual(await calls(page, "popMenu"), []);
});

// MARK: the row's menu and the card's controls

for (const [what, request, control] of [
  ["the Other field", SINGLE, OTHER],
  ["the model's picker", fixture("setup untouched"), `${CARD} .pd-card-model`],
  ["the effort's picker", fixture("setup untouched"), `${CARD} .pd-card-effort`],
  ["the Bypass switch", fixture("setup untouched"), `${CARD} input[role="switch"]`],
] as const)
  test(`a right click on ${what} opens no menu of the row`, async () => {
    await pointed(request);
    await press(await at(control), { button: "right" });
    assert.deepEqual(await calls(page, "popMenu"), []);
    // The row's own menu still opens beside it.
    await press(await at(HEADING), { button: "right" });
    assert.equal((await calls(page, "popMenu")).length, 1);
  });

// A press on a control released elsewhere on the card is no tap on the card: Chromium fires the click at what the two have in common.

/** A drag that ends on the card's heading, selecting nothing the test waits on. */
async function dragOff(from: At) {
  const to = await at(HEADING);
  await page.mouse("move", from.x, from.y, { button: "none" });
  await page.mouse("down", from.x, from.y);
  await page.mouse("move", (from.x + to.x) / 2, (from.y + to.y) / 2);
  await page.mouse("move", to.x, to.y);
  await frames(page);
  await release(to);
  await frames(page);
}

for (const [name, button] of [
  ["Allow", PRIMARY],
  ["Deny", SECONDARY],
] as const)
  test(`a press on ${name} dragged away leaves the card no keyboard: Return answers nothing`, async () => {
    await pointed(bash("mkdir drag-test"));
    await dragOff(await at(button));
    assert.deepEqual(await sent(page), [], "the press itself answers nothing");
    assert.equal(await page.eval(`document.activeElement.matches(".pd-card")`), false);
    // The Swift app's buttons take no focus, so no Return reaches one the press was dragged away from.
    assert.equal(
      await page.eval(`document.activeElement.closest(".pd-card-actions") !== null`),
      false,
    );
    await key(page, "Enter");
    assert.deepEqual(await sent(page), []);
  });

test("a selection dragged out of the Other field leaves the field the keyboard", async () => {
  await pointed(SINGLE);
  await press(await at(OTHER));
  await page.type("mine");
  await dragOff(await at(OTHER, 30));
  assert.equal(await page.eval(`document.activeElement.matches(".pd-card-other")`), true);
  await key(page, "Enter");
  assert.deepEqual(await sent(page), [], "Return does nothing in the field");
});

test("a press on Allow dragged away does not make the next press the second of an earlier series", async () => {
  await pointed(bash("mkdir drag-test"));
  // Two clicks on the heading: the second begins with the card focused.
  await press(await at(HEADING));
  await press(await at(HEADING));
  assert.equal(await page.eval(`document.activeElement.matches(".pd-card")`), true);
  // The keyboard leaves the card with no press on it.
  for (let tabs = 0; tabs < 3; tabs++) await key(page, "Tab");
  assert.equal(await inCard(), false, "the keyboard is out of the card");
  await dragOff(await at(PRIMARY));
  // The second press of a double click, on the command's words: it gives the card no keyboard.
  await press(await word(), { clicks: 2 });
  await frames(page);
  await key(page, "Enter");
  assert.deepEqual(await sent(page), []);
});
