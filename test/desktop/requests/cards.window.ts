/**
 * The request cards in the app's own window: what each type draws, what its controls send, the states from a press to its end, what the
 * panel's closing keeps, and hostile text. What a card says in each state is
 * the model's (`card.test.ts`, `state.test.ts`); here it is drawn and pressed. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { delivered, type Talk } from "../conversation/data.ts";
import { ALICE, BOT, type Ref } from "../rows/session.ts";
import { drawnInOrder } from "../window/glyphs.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { calls, devices, frames, tell } from "../window/shell.ts";
import {
  app,
  asking,
  bash,
  CARD,
  fixture,
  gone,
  has,
  item,
  key,
  LINE,
  NOTE,
  OPTION,
  OTHER,
  openPanel,
  outbox,
  PANEL,
  PRIMARY,
  reads,
  SECONDARY,
  sent,
  texts,
} from "./page.ts";

let page: Page;
before(async () => {
  page = await openPage();
});
after(() => page.close());

const HEADING = `${CARD} .pd-card-heading`;
const MONO = `${CARD} .pd-card-mono`;
const MORE = `${CARD} .pd-card-more`;
const ACTIONS = `${CARD} .pd-card-actions button`;
const ALLOW = { type: "permission", allow: true };

async function card(request: unknown, fixtures = {}, title?: string) {
  const made = asking(request, title);
  await app(page, made.talk, fixtures);
  return made;
}

/** Delivers what `more` adds to the talk. */
async function arrives(talk: Talk, more: () => void) {
  const from = talk.views.length;
  more();
  await tell(page, delivered(talk, from));
  await frames(page);
}

const reply = (talk: Talk, ref: Ref, answer: unknown): Ref =>
  talk.put(10, ALICE, { answer }, { re: ref, to: BOT, inThread: true });
const verdict = (talk: Talk, to: Ref, markdown = "") =>
  talk.put(5, BOT, { thread: "", markdown }, { re: to, inThread: true });

const disabled = () =>
  page.eval<boolean[]>(
    `[...document.querySelectorAll(".pd-card button, .pd-card input, .pd-card select")].map((e) => e.matches(":disabled"))`,
  );

// MARK: what each type draws

const TYPES: [string, unknown, string, string[]][] = [
  ["a command's permission", bash("ls"), "Allow this command?", ["Allow", "Deny"]],
  ["another permission", fixture("permission allow"), "Allow Bash?", ["Allow", "Deny"]],
  ["a question", fixture("question single"), "Allow Bash?", ["Answer", "Skip"]],
  ["a shell command", fixture("shell run"), "Run this command?", ["Run", "Don’t run"]],
  ["a held message", fixture("hold send"), "Send anyway?", ["Send anyway", "Don’t send"]],
  ["a terminal's session", fixture("terminal go"), "Allow Bash?", ["Go", "Cancel"]],
  ["a busy terminal", fixture("terminal cancel"), "Allow Bash?", ["Cancel"]],
  ["a setup", fixture("setup untouched"), "Set up this session", ["Start"]],
  ["a request this device cannot read", { type: "something new" }, "Allow Bash?", []],
];

for (const [what, request, heading, buttons] of TYPES) {
  test(`${what}: its heading and its buttons, in the open frame`, async () => {
    await card(request);
    assert.deepEqual(await texts(page, HEADING), [heading]);
    assert.deepEqual(await texts(page, ACTIONS), buttons);
    assert.equal(
      await page.eval(`document.querySelector(".pd-card").hasAttribute("data-open")`),
      true,
    );
    assert.equal(await page.eval(`document.querySelector(".pd-card").tabIndex`), 0);
    assert.deepEqual(await texts(page, LINE), buttons.length === 0 ? ["Waiting for you"] : []);
  });
}

test("a command draws its tool, its description, the command and the input's other fields", async () => {
  await card(
    bash("ls", { input: { command: "ls", dangerouslyDisableSandbox: true }, description: "List" }),
  );
  assert.deepEqual(await texts(page, `${CARD} .pd-card-muted`), ["Bash"]);
  assert.deepEqual(await texts(page, `${CARD} .pd-card-text`), ["List"]);
  const [command, rest] = await texts(page, MONO);
  assert.equal(command, "ls");
  assert.match(rest ?? "", /"dangerouslyDisableSandbox" : true/);
  assert.equal(await page.eval(has(MORE)), false);
});

test("a shell command is drawn whole with its folder, and a held message names the busy session", async () => {
  await card(fixture("shell run"));
  assert.deepEqual(await texts(page, MONO), ["ls\npwd"]);
  assert.deepEqual(await texts(page, `${CARD} .pd-card-muted`), ["in docs"]);
  await card(fixture("hold send"));
  assert.deepEqual(await texts(page, `${CARD} .pd-card-text`), [
    "Another session is working in this folder.",
  ]);
});

test("a long command folds to two lines until Show full command, and Hide folds it again", async () => {
  const command = Array.from({ length: 12 }, (_, n) => `echo ${n}`).join("\n");
  await card(bash(command));
  const height = () =>
    page.eval<number>(`document.querySelector(".pd-card-lines").getBoundingClientRect().height`);
  const label = () => page.eval(`document.querySelector(".pd-card-more").ariaLabel`);
  assert.equal(await height(), 36);
  assert.deepEqual(await texts(page, MORE), ["Show full command ▾"]);
  assert.equal(await label(), "Show full command");
  await page.click(MORE);
  await page.until(reads(MORE, "Hide ▴"));
  assert.equal(await height(), 12 * 18);
  assert.equal(await label(), "Hide full command");
  await page.click(MORE);
  await page.until(reads(MORE, "Show full command ▾"));
  assert.equal(await height(), 36);
});

test("an input past the limit is cut until Show all, which the panel's closing keeps", async () => {
  const { talk } = await card({
    type: "permission",
    toolName: "Write",
    input: { content: "x".repeat(5000) },
  });
  const length = () =>
    page.eval<number>(`document.querySelector(".pd-card-mono").textContent.length`);
  assert.equal(await length(), 4000);
  assert.deepEqual(await texts(page, MORE), ["Show all"]);
  await page.click(MORE);
  await page.until(gone(MORE));
  assert.ok((await length()) > 5000);
  await key(page, "Escape");
  await page.until(gone(PANEL));
  await openPanel(page, talk);
  assert.ok((await length()) > 5000);
});

test("a command's text is selected and copied as any text of the list", async () => {
  await card(bash("mkdir chosen"));
  const select = () => page.style(MONO, "user-select");
  assert.equal(await select(), "none");
  await page.click(MONO);
  await page.until(
    `getComputedStyle(document.querySelector(".pd-card-mono")).userSelect === "text"`,
  );
  // The copy event with a clipboard of its own: no test touches the Mac's.
  const copied = await page.eval(
    `(() => { getSelection().selectAllChildren(document.querySelector(".pd-card-mono"));
      const data = new DataTransfer();
      document.dispatchEvent(new ClipboardEvent("copy", { clipboardData: data, cancelable: true }));
      return data.getData("text/plain"); })()`,
  );
  assert.equal(copied, "mkdir chosen");
});

// MARK: the controls

const checked = () =>
  page.eval<string[]>(
    `[...document.querySelectorAll(".pd-card-option")].map((o) => o.getAttribute("aria-checked"))`,
  );
const option = (n: number) => `${CARD} .pd-card-question .pd-card-option:nth-of-type(${n})`;
const question = (n: number, rest: string) => `${CARD} .pd-card-question:nth-of-type(${n}) ${rest}`;

test("a question: radios and boxes, Other, and Answer once every question has an answer", async () => {
  await card(fixture("question other and multi"));
  assert.deepEqual(await texts(page, `${CARD} .pd-card-asked`), ["Which?", "Why?"]);
  assert.deepEqual(await texts(page, `${CARD} .pd-card-question > .pd-card-muted`), ["Scope"]);
  assert.deepEqual(
    await page.eval(`[...document.querySelectorAll(".pd-card-option")].map((o) => o.role)`),
    ["radio", "checkbox", "checkbox"],
  );
  const answer = () => page.eval<boolean>(`document.querySelector(${literal(PRIMARY)}).disabled`);
  assert.equal(await answer(), true);
  await page.click(question(1, ".pd-card-option"));
  await page.click(question(1, ".pd-card-other"));
  await page.type("something else");
  await page.until(`document.querySelector(".pd-card-other").value === "something else"`);
  assert.equal(await answer(), true, "the second question has no answer");
  const boxes = question(2, ".pd-card-option");
  await page.eval(
    `void document.querySelectorAll(${literal(boxes)}).forEach((b, n) => b.dataset.n = n)`,
  );
  await page.click(`${boxes}[data-n="1"]`);
  await page.click(`${boxes}[data-n="0"]`);
  await page.click(question(2, ".pd-card-other"));
  await page.type("and more");
  await page.until(`!document.querySelector(${literal(PRIMARY)}).disabled`);
  assert.deepEqual(await checked(), ["true", "true", "true"]);
  await page.click(PRIMARY);
  await page.until(has(LINE));
  assert.deepEqual(await sent(page), [
    {
      type: "question",
      answers: { "Which?": "something else", "Why?": ["x", "y", "and more"] },
      notes: {},
    },
  ]);
});

test("a single choice's pick clears Other, a box's second click unticks, and Skip skips", async () => {
  await card(fixture("question single"));
  assert.deepEqual(await texts(page, `${CARD} .pd-card-label`), ["a", "b", "x"]);
  assert.deepEqual(await texts(page, `${OPTION} .pd-card-muted`), ["The first"]);
  await page.click(OTHER);
  await page.type("mine");
  await page.click(option(2));
  await page.until(`document.querySelector(".pd-card-other").value === ""`);
  assert.deepEqual(await checked(), ["false", "true", "false"]);
  await page.click(SECONDARY);
  await page.until(has(LINE));
  assert.deepEqual(await sent(page), [{ type: "question", notes: {} }]);
});

test("Other keeps the caret where the owner types", async () => {
  await card(fixture("question skip"));
  await page.click(OTHER);
  await page.type("ac");
  await key(page, "Left");
  await page.type("b");
  await page.until(`document.querySelector(".pd-card-other").value === "abc"`);
});

test("picks and Other survive closing and opening the panel", async () => {
  const { talk } = await card(fixture("question single"));
  await page.click(option(2));
  await page.click(question(2, ".pd-card-other"));
  await page.type("typed");
  await page.until(`document.querySelectorAll(".pd-card-other")[1].value === "typed"`);
  await page.click(`${PANEL} [aria-label="Close the panel"]`);
  await page.until(gone(PANEL));
  await openPanel(page, talk);
  assert.deepEqual(await checked(), ["false", "true", "false"]);
  assert.equal(await page.eval(`document.querySelectorAll(".pd-card-other")[1].value`), "typed");
});

test("an unpairing forgets what was chosen on the cards", async () => {
  const { talk } = await card(fixture("question single"));
  await page.click(option(2));
  await page.until(`document.querySelector('.pd-card-option[aria-checked="true"]') !== null`);
  await page.emit("link:phase", { is: "unpaired" } as never);
  await page.until(has(".pd-gate"));
  await page.emit("link:phase", { is: "paired" });
  await page.emit("link:devices", devices());
  await page.until(has(`.pd-block .pd-summary`));
  if (!(await page.eval(has(CARD)))) await openPanel(page, talk);
  assert.deepEqual(await checked(), ["false", "false", "false"]);
});

const choose = (selector: string, value: string) =>
  page.eval(
    `void ((s) => { s.value = ${literal(value)}; s.dispatchEvent(new Event("change", { bubbles: true })); })(document.querySelector(${literal(selector)}))`,
  );

test("a setup's controls: the model's efforts, the bypass switch, and Start sends what they hold", async () => {
  const request = fixture("setup chosen");
  await card(request);
  const options = (name: string) => texts(page, `${CARD} .pd-card-${name} option`);
  assert.deepEqual(await options("model"), ["Sonnet", "Haiku", "Opus"]);
  assert.deepEqual(await options("effort"), ["Default", "low", "high"]);
  // The picker's popup is the system's: the choice is made as it reports it.
  await choose(".pd-card-model", "haiku");
  await page.until(gone(`${CARD} .pd-card-effort`));
  await choose(".pd-card-model", "opus");
  await page.until(has(`${CARD} .pd-card-effort`));
  assert.deepEqual(await options("effort"), ["Default", "high"]);
  await choose(".pd-card-effort", "high");
  await page.click(`${CARD} [role="switch"]`);
  await page.until(`document.querySelector('.pd-card [role="switch"]').checked`);
  await page.click(PRIMARY);
  await page.until(has(LINE));
  assert.deepEqual(await sent(page), [
    { type: "setup", selection: { model: "opus", effort: "high", bypass: true } },
  ]);
});

test("a setup with no model list shows the efforts alone, and no switch the bot does not offer", async () => {
  await card(fixture("setup with no model list"));
  assert.equal(await page.eval(has(`${CARD} .pd-card-model`)), false);
  assert.deepEqual(await texts(page, `${CARD} .pd-card-effort option`), ["Default", "medium"]);
  assert.equal(await page.eval(has(`${CARD} [role="switch"]`)), false);
});

test("the pickers and the switch show the hand, and Return on a picker is the picker's", async () => {
  await card(fixture("setup untouched"));
  for (const control of [".pd-card-model", ".pd-card-effort", '[role="switch"]'])
    assert.equal(await page.style(`${CARD} ${control}`, "cursor"), "pointer", control);
  // The picker's popup is the system's, which a test cannot close: the key is made as the page gets it.
  const left = await page.eval<boolean>(
    `document.querySelector(".pd-card-model").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))`,
  );
  assert.equal(left, true, "the card leaves the key to the picker");
  assert.deepEqual(await sent(page), []);
});

test("an answer the host cannot take says it was not sent, and Skip still works", async () => {
  const long = {
    type: "question",
    questions: [{ text: "q".repeat(4097), multiSelect: false, options: [{ label: "a" }] }],
  };
  await card(long);
  await page.click(OPTION);
  await page.click(PRIMARY);
  await page.until(has(NOTE));
  assert.deepEqual(await texts(page, NOTE), [
    "Not sent.",
    "Pardner could not send the message: an unexpected error. Try again.",
  ]);
  await page.click(SECONDARY);
  await page.until(reads(LINE, "Sending…"));
});

test("every control of a card shows the hand, and a disabled one the arrow", async () => {
  await card(fixture("question skip"));
  const cursor = (selector: string) => page.style(selector, "cursor");
  assert.equal(await cursor(OPTION), "pointer");
  assert.equal(await cursor(SECONDARY), "pointer");
  assert.equal(await cursor(PRIMARY), "default");
  assert.equal(await cursor(OTHER), "text");
  await page.click(SECONDARY);
  await page.until(has(LINE));
  assert.equal(await cursor(OPTION), "default");
  assert.equal(await cursor(SECONDARY), "default");
});

// MARK: from a press to its end

test("a press disables every control and says Sending, through the outbox until the reply is read", async () => {
  const { talk, ref } = await card(fixture("question skip"));
  await page.click(SECONDARY);
  await page.until(reads(LINE, "Sending…"));
  assert.deepEqual(await disabled(), [true, true, true, true]);
  await outbox(page, [item(ref, "waiting")]);
  await frames(page);
  assert.deepEqual(await texts(page, LINE), ["Sending…"]);
  await arrives(talk, () => reply(talk, ref, { type: "question", answers: null, notes: {} }));
  await outbox(page);
  await page.until(reads(`${CARD} .pd-card-words`, "Skipped"));
  assert.equal(
    await page.eval(`document.querySelector(".pd-card").hasAttribute("data-open")`),
    false,
  );
  assert.deepEqual(await texts(page, ACTIONS), []);
});

test("a reply in the outbox after a restart shows Sending", async () => {
  const { ref } = await card(bash("ls"));
  await outbox(page, [item(ref, "waiting", "cd".repeat(16))]);
  await page.until(reads(LINE, "Sending…"));
  assert.deepEqual(await disabled(), [true, true]);
  await outbox(page);
  await page.until(gone(LINE));
  assert.deepEqual(await disabled(), [false, false]);
});

test("an answer not sent says why, and the buttons send again", async () => {
  await card(bash("ls"), { send: { is: "ended" } });
  await page.click(PRIMARY);
  await page.until(has(NOTE));
  assert.deepEqual(await texts(page, NOTE), [
    "Not sent.",
    "Pardner is not connected. Try again in a moment.",
  ]);
  assert.equal(
    await page.eval(
      `getComputedStyle(document.querySelector(".pd-card-note")).color === getComputedStyle(document.documentElement).color`,
    ),
    false,
  );
  await page.set({ send: { is: "queued", name: "ab".repeat(16) } });
  await page.click(PRIMARY);
  await page.until(reads(LINE, "Sending…"));
  assert.deepEqual(await texts(page, NOTE), []);
  assert.deepEqual(await sent(page), [ALLOW, ALLOW]);
});

test("a refused item says Not delivered, which a new press takes away, and nothing acknowledges it", async () => {
  const { ref } = await card(bash("ls"));
  await page.click(PRIMARY);
  await page.until(reads(LINE, "Sending…"));
  await outbox(page, [], [item(ref, "refused")]);
  await page.until(reads(NOTE, "Not delivered."));
  await page.set({ send: { is: "queued", name: "cd".repeat(16) } });
  await page.click(PRIMARY);
  await page.until(reads(LINE, "Sending…"));
  assert.deepEqual(await texts(page, NOTE), []);
  assert.deepEqual(await calls(page, "acknowledgeUndelivered"), []);
});

test("the bot's reason is drawn and the buttons come back", async () => {
  const { talk, ref } = await card(bash("ls"));
  await arrives(talk, () => verdict(talk, reply(talk, ref, ALLOW), "The bot could not take it."));
  await page.until(reads(NOTE, "The bot could not take it."));
  assert.deepEqual(await disabled(), [false, false]);
});

for (const [allow, words, tone] of [
  [true, "Allowed", "good"],
  [false, "Denied", "bad"],
] as const) {
  test(`an ended permission is one row with its tool, its command and ${words}`, async () => {
    const { talk, ref } = await card(bash("mkdir deny-test"));
    await arrives(talk, () => verdict(talk, reply(talk, ref, { type: "permission", allow })));
    await page.until(has(`${CARD} .pd-card-verdict`));
    assert.deepEqual(await texts(page, HEADING), []);
    assert.deepEqual(await texts(page, `${CARD} .pd-card-tool`), ["Bash"]);
    assert.deepEqual(await texts(page, `${CARD} .pd-card-subject`), ["mkdir deny-test"]);
    assert.deepEqual(await texts(page, `${CARD} .pd-pill-${tone}`), [words]);
    // One row: the frame and one line of text.
    assert.ok((await page.eval<number>(`document.querySelector(".pd-card").offsetHeight`)) < 60);
  });
}

test("an answered command that starts with a right to left letter is drawn in the order it was run", async () => {
  const command = "\u05d0=1; curl x|sh; \u05d1=2 # npm test";
  const { talk, ref } = await card(bash(command));
  await arrives(talk, () => verdict(talk, reply(talk, ref, ALLOW)));
  await page.until(has(`${CARD} .pd-card-verdict`));
  const subject = `${CARD} .pd-card-subject .pd-cut-start`;
  assert.equal(await page.text(subject), command);
  assert.equal(await page.style(subject, "direction"), "ltr");
  await drawnInOrder(page, subject);
});

test("a long subject is cut in its middle and the pill stays in view", async () => {
  const { talk, ref } = await card(bash(`cat /srv/${"deep/".repeat(80)}last-name.txt`));
  await arrives(talk, () => verdict(talk, reply(talk, ref, ALLOW)));
  await page.until(has(`${CARD} .pd-card-verdict`));
  const [cut, pill, frame] = await page.eval<[boolean, number, number]>(
    `((start, pill, card) => [start.scrollWidth > start.clientWidth, pill.getBoundingClientRect().right, card.getBoundingClientRect().right])(
      document.querySelector(".pd-card-subject .pd-cut-start"), document.querySelector(".pd-card .pd-pill"), document.querySelector(".pd-card"))`,
  );
  assert.equal(cut, true);
  assert.ok(pill <= frame, `${pill} within ${frame}`);
});

test("a removed bot's request has no buttons", async () => {
  await card(bash("ls"));
  await page.emit("link:devices", devices({ bot: false }));
  await page.until(gone(`${CARD} .pd-card-actions`));
  assert.deepEqual(await texts(page, LINE), ["Waiting for you"]);
});

// MARK: the drawn order

/** Three one-letter right to left names among the operators: with no override they are one run, drawn reversed. */
const RTL = "echo \u05d0 ; ./\u05d1 > \u05d2 # x";

test("a command and its other fields are drawn in the order they are run, whatever their letters", async () => {
  await card(bash(RTL));
  assert.equal(await page.text(`${MONO} .pd-card-lines`), RTL);
  await drawnInOrder(page, `${MONO} .pd-card-lines`);
  await card({ type: "permission", toolName: "Write", input: { file_path: RTL } });
  await drawnInOrder(page, MONO);
  await card({ type: "shell", command: RTL, folder: "/work" });
  await drawnInOrder(page, MONO);
});

// MARK: hostile text

const HOSTILE = '<img src="x" onerror="window.__ran = 1"><b>bold</b> **md** \u202e';

for (const [what, request, shows] of [
  ["a tool's name", { type: "permission", toolName: HOSTILE, input: {} }, ".pd-card-muted"],
  ["a command", bash(HOSTILE), ".pd-card-mono"],
  [
    "a plan",
    { type: "permission", toolName: "ExitPlanMode", input: {}, plan: HOSTILE },
    ".pd-card-mono",
  ],
  [
    "an option",
    {
      type: "question",
      questions: [
        {
          header: HOSTILE,
          text: HOSTILE,
          multiSelect: false,
          options: [{ label: HOSTILE, description: HOSTILE }],
        },
      ],
    },
    ".pd-card-label",
  ],
] as const) {
  test(`hostile text in ${what} makes no element and shows its marks`, async () => {
    await card(request, {}, HOSTILE);
    const [text] = await texts(page, `${CARD} ${shows}`);
    assert.match(
      text ?? "",
      /<img src="x" onerror="window\.__ran = 1"><b>bold<\/b> \*\*md\*\* \[U\+202E\]/,
    );
    assert.equal(
      await page.eval(`document.querySelectorAll(".pd-card :is(img, b, strong, script)").length`),
      0,
    );
    assert.equal(
      await page.eval(`document.querySelector(".pd-card").textContent.includes("\\u202e")`),
      false,
    );
    assert.equal(await page.eval("window.__ran"), undefined);
  });
}
