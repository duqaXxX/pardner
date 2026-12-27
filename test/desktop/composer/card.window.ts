/**
 * The composer's card in a real window, for what a
 * unit test cannot see: that the card is drawn around a field's host that React leaves alone, the Send and Stop states, the tools' hand and
 * arrow and their reasons, the notice, the popover of the session's settings, a pending row and its dismiss, and where the row gives up its
 * hint. The logic is `card-controller.test.ts`'s. Synthetic content.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { ChannelsState, DraftState, Json, OutboxItem } from "../../../app/host-interface.ts";
import { ROW } from "../../../app/pages/composer/field/tools.ts";
import { png } from "../../support/png.ts";
import { ALICE_ID, BOT_ID, CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { BOT, keyOf } from "../rows/session.ts";
import { computed, enter } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { GALLERY_HOSTILE } from "../window/pages/gallery-texts.ts";
import { testPages } from "../window/pages.ts";
import { calls, devices, frames } from "../window/shell.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.resize(1000, 800);
});
after(() => page.close());

const DRAFT: DraftState = {
  text: "",
  files: [],
  generation: 1,
  entries: [],
  window: false,
};
const QUEUED = "ab".repeat(16);
const ANSWERS: Fixtures = {
  draft: DRAFT,
  setDraft: { kept: true, generation: 1 },
  sendDraft: { is: "sent", entry: "e1", generation: 2 },
  send: { is: "queued", name: QUEUED },
  askSetup: { is: "opened" },
  askStart: { is: "opened" },
  settled: undefined,
  dismiss: undefined,
  acknowledgeUndelivered: undefined,
  showEmoji: undefined,
  removeFile: true,
};

interface Look {
  thread?: boolean;
  /** The real field, mounted by the registry. */
  real?: boolean;
  expand?: boolean;
  width?: number;
  /** The device list is not told: the composer is not ready. */
  unread?: boolean;
  bot?: boolean;
  /** The session's bot is a row of the list, no longer active. */
  removed?: boolean;
  answers?: Fixtures;
  talk?: Talk;
}

const CARD = ".pd-composer-card";
const SEND = '[aria-label="Send"]';
const tool = (label: string) => `.pd-composer-tools [aria-label="${label}"]`;
/** The buttons of the row, in order, without the entries of `+`'s menu or the popovers'. */
const rowButtons = () =>
  page.eval<string[]>(
    `[...document.querySelectorAll(".pd-composer-tools [aria-label]")].filter((e) => !e.closest("[popover]") && !e.closest(".pd-composer-field") && !e.matches('[role="toolbar"], [popover]')).map((e) => e.getAttribute("aria-label"))`,
  );
const MENU = ".pd-add-menu";
const MENU_OPEN = `document.querySelector("${MENU}")?.matches(":popover-open") === true`;
/** Opens `+`'s menu by a click and waits for its first entry to have the keyboard. */
async function openAdd() {
  await page.click(tool("Add"));
  await page.until(`${MENU_OPEN} && document.activeElement?.closest("${MENU}") !== null`);
}
/** A press of `+`'s menu entry named `label`. */
async function choose(label: string) {
  await openAdd();
  await page.click(`${MENU} [aria-label="${label}"]`);
  await page.until(`!(${MENU_OPEN})`);
}
const exists = (selector: string) =>
  page.eval<boolean>(`document.querySelector(${literal(selector)}) !== null`);
const disabled = (selector: string) =>
  page.eval<boolean>(`document.querySelector(${literal(selector)}).disabled`);
const texts = (selector: string) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(selector)})].map((e) => e.textContent)`,
  );
const problems = () => page.eval<string[]>("globalThis.__problems");

/** Loads the card's page, tells it the reading and the devices, and mounts a place. */
async function show({
  thread = false,
  unread,
  bot = true,
  removed,
  answers,
  talk = new Talk(),
  ...look
}: Look = {}) {
  await page.load("composer-card.html", { ...ANSWERS, ...answers });
  await page.until("document.documentElement.dataset.ready === 'true'");
  await page.emit("link:reading", delivered(talk));
  if (!unread) {
    const list = devices({ bot });
    await page.emit("link:devices", {
      ...list,
      rows: list.rows.map((row) =>
        removed && row.kind === "bot" ? { ...row, active: false } : row,
      ),
    });
  }
  await page.eval(
    `showCard(${literal({ channel: talk.channel.id, ...(thread && { thread: keyOf(talk.prompt) }), ...look })})`,
  );
  await page.until(`document.querySelector(${literal(CARD)}) !== null`);
  // The draft is loaded once the controller has answered.
  await page.until("globalThis.__controller().loaded === true");
  await page.eval("document.fonts.ready.then(() => true)");
  await frames(page);
  return talk;
}

/** Waits until the page has made `count` calls of `method` (the host answers on a later turn), and returns their arguments. */
// biome-ignore lint/suspicious/noExplicitAny: each test reads the arguments by name, whatever the method
async function called(method: string, count = 1): Promise<any[]> {
  const stop = Date.now() + 30_000;
  for (;;) {
    const made = await calls(page, method);
    if (made.length >= count) return made;
    if (Date.now() > stop) assert.fail(`${method} was called ${made.length} times of ${count}`);
    await new Promise((done) => setTimeout(done, 20));
  }
}

const edit = (text: string, label?: string) =>
  page.eval(`__edit(${literal(text)}${label ? `, ${literal(label)}` : ""})`);

/**
 * Plays an edit and waits until the card has read it: the text is read in the frame, and a press of Send before that finds the button off
 * (an owner takes longer than a frame between the last key and the click).
 */
async function typed(text: string) {
  await edit(text);
  await page.until(`!document.querySelector(${literal(SEND)}).disabled`);
}

// MARK: the card and its field's place

test("the card is drawn around a field's host that React leaves alone, and the slot's field is taken away with the card", async () => {
  await show();
  assert.equal(await page.style(CARD, "border-top-left-radius"), "12px");
  assert.equal(await page.style(CARD, "border-top-width"), "1px");
  assert.deepEqual(await page.eval(`globalThis.__field.mounted`), 1);
  // A notice and a change of the text draw the card again: the field's own child stays, and the slot is not mounted a second time.
  await typed("/status");
  await page.click(SEND);
  await page.until(`document.querySelector(".pd-composer-notice") !== null`);
  assert.deepEqual(
    await page.eval(
      `[...document.querySelector(".pd-composer-field").children].map((e) => e.className)`,
    ),
    ["test-field"],
  );
  assert.equal(await page.eval(`globalThis.__field.mounted`), 1);
  assert.equal(await page.eval(`globalThis.__field.disposed`), 0);
  await page.eval("showCard(undefined)");
  await page.until("globalThis.__field.disposed === 1");
  assert.equal(await exists(".test-field"), false);
  assert.deepEqual(await problems(), []);
});

test("the tools are 28 by 28, the send button 38 by 30, and each says what it is; the key that sends is Send's tooltip", async () => {
  await show({ thread: true, expand: true });
  const size = (selector: string) =>
    page.eval<number[]>(
      `((r) => [Math.round(r.width), Math.round(r.height)])(document.querySelector(${literal(selector)}).getBoundingClientRect())`,
    );
  for (const label of ["Add", "Formatting", "Mention a bot", "Session settings"])
    assert.deepEqual(await size(tool(label)), [28, 28], label);
  assert.deepEqual(await size(SEND), [38, 30]);
  assert.deepEqual(await rowButtons(), [
    "Add",
    "Formatting",
    "Mention a bot",
    "Commands",
    "Session settings",
    "Send",
  ]);
  assert.equal(await exists(".pd-composer-hint"), false);
  assert.equal(await page.eval(`document.querySelector(${literal(SEND)}).title`), "Return to send");
});

test("the card shows every button at rest, in a thread and in a channel", async () => {
  for (const thread of [true, false]) {
    await show({ thread });
    assert.equal(await page.eval(`document.activeElement === document.body`), true, "no focus");
    assert.deepEqual(
      await page.eval(
        `[...document.querySelectorAll(".pd-composer-tools button")].filter((e) => !e.closest("[popover]")).map((e) => e.getBoundingClientRect().width > 0)`,
      ),
      Array(thread ? 6 : 5).fill(true),
      `thread ${thread}`,
    );
  }
});

test("an enabled tool shows the pointing hand and a disabled one the arrow, a tool not there yet says why", async () => {
  await show({ expand: true });
  assert.equal(await page.style(tool("Add"), "cursor"), "pointer");
  assert.equal(await page.style(tool("Formatting"), "cursor"), "pointer");
  await openAdd();
  for (const label of ["Attach a file", "Emoji", "Write in a window (⌃G)"])
    assert.equal(await page.style(`${MENU} [aria-label="${label}"]`, "cursor"), "pointer", label);
  for (const [label, why] of [
    ["Record a video", "Video messages are not available yet"],
    ["Record an audio message", "Audio messages are not available yet"],
  ] as const) {
    const entry = `${MENU} [aria-label="${label}"]`;
    assert.equal(await page.style(entry, "cursor"), "default", label);
    assert.equal(await page.eval(`document.querySelector(${literal(entry)}).title`), why);
  }
  await page.press("Escape");
  assert.equal(
    await page.eval(`document.querySelector('.pd-commands').title`),
    "The list of commands is not available yet",
  );
  assert.equal(await page.style(".pd-commands", "cursor"), "default");
  assert.equal(await page.style(SEND, "cursor"), "default", "Send is off with nothing to send");
  await edit("hello");
  await page.until(`document.querySelector(${literal(SEND)}).disabled === false`);
  assert.equal(await page.style(SEND, "cursor"), "pointer");
});

test("a thread's @ is plain text: the mention tool says so", async () => {
  await show({ thread: true });
  assert.equal(
    await page.eval(`document.querySelector(${literal(tool("Mention a bot"))}).title`),
    "In a thread, @ is plain text",
  );
  await show();
  assert.equal(await disabled(tool("Mention a bot")), false, "a channel's, with a bot to choose");
  await page.click(tool("Mention a bot"));
  assert.deepEqual(await page.eval(`globalThis.__tools`), ["mention"]);
});

test("the entries of `+` call what they were given; the emoji panel is the host's; a tool not there yet does nothing", async () => {
  await show({ expand: true });
  await choose("Attach a file");
  await page.click(tool("Formatting"));
  await choose("Write in a window (⌃G)");
  assert.deepEqual(await page.eval(`globalThis.__tools`), ["attach", "expand"]);
  await choose("Emoji");
  await called("showEmoji");
  await openAdd();
  await page.click(`${MENU} [aria-label="Record a video"]`);
  await frames(page);
  assert.equal(await page.eval(MENU_OPEN), true, "an entry that is off leaves the menu open");
  assert.deepEqual(await page.eval(`globalThis.__tools`), ["attach", "expand"]);
});

test("`+` opens its menu over the card from the keyboard: the arrows, Home and End move, Escape closes and gives the focus back", async () => {
  await show({ expand: true });
  const names = () => texts(`${MENU} [role="menuitem"]`);
  const at = () => page.eval<string>(`document.activeElement.getAttribute("aria-label")`);
  await page.eval(`document.querySelector(${literal(tool("Add"))}).focus()`);
  await enter(page);
  await page.until(`${MENU_OPEN} && document.activeElement?.closest("${MENU}") !== null`);
  assert.deepEqual(await names(), [
    "Attach a file",
    "Emoji",
    "Record a video",
    "Record an audio message",
    "Write in a window⌃G",
  ]);
  assert.equal(await at(), "Attach a file");
  await page.press("Down");
  assert.equal(await at(), "Emoji");
  await page.press("End");
  assert.equal(await at(), "Write in a window (⌃G)");
  await page.press("Down");
  assert.equal(await at(), "Attach a file", "it goes round");
  await page.press("Up");
  assert.equal(await at(), "Write in a window (⌃G)");
  await page.press("Home");
  assert.equal(await at(), "Attach a file");
  const [menu, button] = await page.eval<{ left: number; bottom: number; top: number }[]>(
    `[${literal(MENU)}, ${literal(tool("Add"))}].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { left: r.left, top: r.top, bottom: r.bottom }; })`,
  );
  assert.ok((menu?.bottom ?? 0) <= (button?.top ?? 0), "over its button");
  assert.ok(Math.abs((menu?.left ?? 0) - (button?.left ?? 99)) < 2, "at its left side");
  await page.press("Escape");
  await page.until(`!(${MENU_OPEN})`);
  assert.equal(await at(), "Add");
  assert.equal((await calls(page, "showEmoji")).length, 0);
  // Return on an entry chooses it.
  await enter(page);
  await page.until(`${MENU_OPEN} && document.activeElement?.closest("${MENU}") !== null`);
  await enter(page);
  await page.until(`globalThis.__tools.includes("attach")`);
});

// MARK: send

test("Send is off with nothing to send and on with text; a press sends once and the button is off again", async () => {
  await show();
  assert.equal(await disabled(SEND), true);
  await edit("   ");
  await frames(page);
  assert.equal(await disabled(SEND), true, "blanks are nothing");
  await edit("hello");
  await page.until(`!document.querySelector(${literal(SEND)}).disabled`);
  await page.click(SEND);
  const sent = (await called("sendDraft")) as { message: { text: string; is: string } }[];
  await page.until(`globalThis.__controller().text === ""`);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0]?.message.is, sent[0]?.message.text], ["text", "hello"]);
  assert.equal(await disabled(SEND), true, "the draft is empty");
});

test("a refused send says why in the notice, over the field, which its button closes; typing takes it away", async () => {
  await show();
  await typed("/status");
  await page.click(SEND);
  await page.until(`document.querySelector(".pd-composer-notice") !== null`);
  const words =
    "Mention a bot to send it a command. To send people text that starts with / or !, begin it with a space.";
  assert.deepEqual(await texts(".pd-composer-notice p"), [words]);
  assert.equal(
    await page.eval(
      `document.querySelector('[role="status"]').contains(document.querySelector(".pd-composer-notice"))`,
    ),
    true,
    "announced by the card's status region",
  );
  assert.equal(
    await page.eval(
      `document.querySelector(".pd-composer-notice").getBoundingClientRect().bottom <= document.querySelector(".pd-composer-field").getBoundingClientRect().top + 1`,
    ),
    true,
    "above the field",
  );
  await page.click('[aria-label="Close notice"]');
  assert.equal(await exists(".pd-composer-notice"), false);
  await page.click(SEND);
  await page.until(`document.querySelector(".pd-composer-notice") !== null`);
  await edit("/status!");
  await page.until(`document.querySelector(".pd-composer-notice") === null`);
  assert.equal((await calls(page, "sendDraft")).length, 0);
});

test("an update's words stand in the notice after the bot's name, under a refusal of the page's own; only their own close tells the main process", async () => {
  const talk = await show();
  const place = { channel: talk.channel.id };
  const said = "runs pardner 0.17.0, and 0.18.0 is out. Update it in Settings, About.";
  const update = { bot: "03".repeat(32), words: said };
  const shownWords = () => texts(".pd-composer-notice p");
  await page.emit("composer:changed", { place, state: { ...DRAFT, update } });
  await page.until(`document.querySelector(".pd-composer-notice") !== null`);
  // A bot with no name is written by its short id; its name takes the place once the page reads it.
  assert.deepEqual(await shownWords(), [`03030303 ${said}`]);
  await page.emit("link:reading", {
    is: "profile",
    value: {
      do: "profile",
      bot: new Uint8Array(32).fill(3),
      profile: { name: "mini", models: [] },
    } as unknown as Json,
  });
  await page.until(
    `document.querySelector(".pd-composer-notice p").textContent.startsWith("mini ")`,
  );
  const words = `mini ${said}`;
  assert.deepEqual(await shownWords(), [words]);
  // A key leaves them, and a refusal of the page's own covers them.
  await typed("/status");
  assert.deepEqual(await shownWords(), [words]);
  await page.click(SEND);
  await page.until(
    `document.querySelector(".pd-composer-notice p").textContent.startsWith("Mention a bot")`,
  );
  await page.click('[aria-label="Close notice"]');
  assert.deepEqual(await shownWords(), [words]);
  assert.equal((await calls(page, "closeUpdate")).length, 0);
  await page.click('[aria-label="Close notice"]');
  assert.deepEqual(await called("closeUpdate"), [{ place }]);
  // The main process tells the place without them.
  await page.emit("composer:changed", { place, state: DRAFT });
  await page.until(`document.querySelector(".pd-composer-notice") === null`);
  assert.deepEqual(await problems(), []);
});

test("a composer that is not ready says why, is dimmed, and offers nothing but its notice", async () => {
  await show({ unread: true, expand: true });
  assert.equal(await page.text(".pd-composer-line"), "Reading your devices…");
  assert.equal(await page.style(".pd-composer-body", "opacity"), "0.5");
  assert.equal(await disabled(tool("Add")), true, "its menu cannot open");
  await edit("hello");
  await frames(page);
  assert.equal(await disabled(SEND), true);
  await page.emit("link:devices", devices());
  await page.until(`document.querySelector(".pd-composer-line") === null`);
  assert.equal(await page.style(".pd-composer-body", "opacity"), "1");
});

test("a thread whose bot was removed says so, sends nothing and cannot be stopped", async () => {
  await show({ thread: true, removed: true });
  assert.equal(await page.text(".pd-composer-line"), "This bot was removed from your devices.");
  await edit("hello");
  await frames(page);
  assert.equal(await disabled(SEND), true);
  assert.equal(await disabled(".pd-activity-stop"), true);
  assert.equal(await disabled(tool("Session settings")), true);
  // A composer that cannot command is off for no reason to give: the mode buttons are disabled, with no title.
  assert.deepEqual(
    await page.eval(
      `[...document.querySelectorAll(".pd-settings-modes button")].map((b) => [b.disabled, b.title, b.getAttribute("aria-disabled")])`,
    ),
    [
      [true, "", null],
      [true, "", null],
      [true, "", null],
      [true, "", null],
    ],
  );
});

// MARK: the session's settings and Stop

test("the sparkles button opens the thread's settings; before the bot reported only the mode works, and a pick sends one control prompt", async () => {
  await show({ thread: true });
  assert.equal(await exists(tool("Session settings")), true);
  await page.click(tool("Session settings"));
  await page.until(`document.querySelector(".pd-settings").matches(":popover-open")`);
  assert.deepEqual(await texts(".pd-settings-heading"), ["This thread uses"]);
  assert.deepEqual(await texts(".pd-settings-pickers > label, .pd-settings-pickers > span"), [
    "Model",
    "Effort",
    "Mode",
    "Bypass permissions",
  ]);
  assert.deepEqual(await texts(".pd-settings-modes button"), ["Default", "Plan", "Off", "On"]);
  assert.deepEqual(await texts(".pd-settings-help"), [], "no line for switches nobody reported");
  assert.equal(await texts(".pd-settings-foot").then((t) => t[0]), "Applies to this thread only");
  assert.equal(await disabled(".pd-settings select"), true);
  assert.equal(
    await page.eval(`document.querySelector(".pd-settings select").title`),
    "Available once the bot has reported this thread's settings, with its first reply",
  );
  await page.click(".pd-settings-modes button:nth-child(2)");
  const sent = (await called("send")) as {
    message: { text: string; control: boolean; bot: string };
  }[];
  assert.equal(sent.length, 1);
  assert.deepEqual(
    [sent[0]?.message.text, sent[0]?.message.control, sent[0]?.message.bot],
    ["/plan on", true, BOT_ID],
  );
  assert.equal(
    await page.eval(`document.querySelector('.pd-settings-modes [aria-pressed="true"]')`),
    null,
    "the picker shows what the bot reported, nothing it was sent",
  );
});

test("before the bot reported, a press of Default sends /bypass off and then /plan off", async () => {
  await show({ thread: true });
  await page.click(tool("Session settings"));
  await page.until(`document.querySelector(".pd-settings").matches(":popover-open")`);
  await page.click(".pd-settings-modes:first-of-type button:nth-child(1)");
  const sent = (await called("send", 2)) as { message: { text: string; control: boolean } }[];
  assert.deepEqual(
    sent.map((call) => [call.message.text, call.message.control]),
    [
      ["/bypass off", true],
      ["/plan off", true],
    ],
  );
});

const reports = (settings: Json): Talk => {
  const talk = new Talk();
  const key = keyOf(talk.prompt);
  talk.put(
    1,
    BOT,
    {
      thread: ALICE_ID + key.slice(ALICE_ID.length),
      say: "turn-end",
      markdown: "5s",
      settings,
    },
    { re: talk.prompt, thread: talk.prompt },
  );
  return talk;
};
const pressed = () => texts('.pd-settings-modes [aria-pressed="true"]');

test("what the bot reported is what the pickers show, and Bypass permissions On waits for a bot that names the mode in force", async () => {
  const talk = reports({ model: "default", effort: "default", mode: "plan", bypass: false });
  await show({ thread: true, talk });
  await page.click(tool("Session settings"));
  await page.until(`document.querySelector(".pd-settings").matches(":popover-open")`);
  assert.equal(await disabled(".pd-settings select"), false);
  assert.deepEqual(await pressed(), ["Plan", "Off"]);
  const [mode, bypass] = [
    ".pd-settings-modes:first-of-type button",
    ".pd-settings-modes:last-of-type button",
  ];
  // This reading holds no profile and no name of the bot, so it is named by its id's start.
  const gate = `Update ${BOT_ID.slice(0, 8)} to combine Plan and Bypass permissions`;
  assert.deepEqual(
    await page.eval(
      `[...document.querySelectorAll(${literal(bypass)})].map((b) => [b.disabled, b.title, getComputedStyle(b).cursor])`,
    ),
    [
      [false, "", "pointer"],
      [true, gate, "default"],
    ],
    "Off can be pressed; On is off, saying why, with the arrow",
  );
  assert.deepEqual(await texts(".pd-settings-note"), [gate]);
  assert.equal(
    await page.eval(`getComputedStyle(document.querySelector(${literal(mode)})).cursor`),
    "pointer",
    "Mode keeps the pointing hand",
  );
});

test("a thread planning with bypass after it says so, and a press of Off sends the bypass word alone", async () => {
  const talk = reports({
    model: "default",
    effort: "default",
    mode: "plan",
    bypass: true,
    runs: "plan",
  });
  await show({ thread: true, talk });
  await page.click(tool("Session settings"));
  await page.until(`document.querySelector(".pd-settings").matches(":popover-open")`);
  assert.deepEqual(await pressed(), ["Plan", "On"]);
  assert.deepEqual(await texts(".pd-settings-help"), [
    "The bot proposes a plan first. Once you approve it, it works without asking.",
  ]);
  assert.deepEqual(await texts(".pd-settings-plan"), [
    "While it plans, shell commands can run without asking when auto mode is available, and an edit you approve is written.",
  ]);
  assert.deepEqual(await texts(".pd-settings-note"), [], "nothing is off");
  await page.click(".pd-settings-modes:last-of-type button:nth-child(1)");
  const sent = (await called("send")) as { message: { text: string } }[];
  assert.deepEqual(
    sent.map((call) => call.message.text),
    ["/bypass off"],
  );
});

test("Stop of the thread sends one /stop for a press, and is off where the composer cannot command", async () => {
  await show({ thread: true });
  assert.equal(await disabled(".pd-activity-stop"), false);
  assert.equal(await page.style(".pd-activity-stop", "cursor"), "pointer");
  await page.click(".pd-activity-stop");
  const sent = (await called("send")) as { message: { text: string; control: boolean } }[];
  assert.deepEqual(
    sent.map((call) => [call.message.text, call.message.control]),
    [["/stop", true]],
  );
  await show({ thread: true, bot: false });
  assert.equal(await disabled(".pd-activity-stop"), true);
  assert.equal(await page.style(".pd-activity-stop", "cursor"), "default");
});

test("a Stop the link did not queue leaves a failed row with its words, which Dismiss closes with no call to the store", async () => {
  await show({ thread: true, answers: { send: { is: "refused", why: "not-member" } } as Fixtures });
  await page.click(".pd-activity-stop");
  await page.until(`document.querySelector(".pd-pending") !== null`);
  assert.deepEqual(await texts(".pd-pending-line"), [
    "Not sent.",
    "This Mac is not a member of this channel.",
  ]);
  assert.deepEqual(await texts(".pd-pending .pd-msg-name"), ["You"]);
  await page.click('.pd-pending [aria-label="Dismiss"]');
  await page.until(`document.querySelector(".pd-pending") === null`);
  assert.equal((await calls(page, "dismiss")).length, 0);
});

// MARK: the rows on their way

const waiting = (name: string, text: string, more: Partial<OutboxItem> = {}): OutboxItem => ({
  name,
  kind: 1,
  content: JSON.stringify({ markdown: text }),
  state: "waiting",
  files: [],
  ...more,
});
const outbox = (items: OutboxItem[], undelivered: OutboxItem[] = []): ChannelsState => ({
  outboxes: { [CHANNEL_ID]: items },
  undelivered: { [CHANNEL_ID]: undelivered },
  faulted: [],
  unreadable: [],
});

test("a message in the outbox is a row of the channel, You and Sending…, with its files and its share sent", async () => {
  await show();
  const item = waiting("a1".repeat(16), "from the outbox", {
    files: [{ name: "plan.pdf", type: "application/pdf" }],
    sent: 25,
    size: 100,
  });
  await page.emit("link:channels", outbox([item]));
  await page.until(`document.querySelector(".pd-pending") !== null`);
  assert.deepEqual(await texts(".pd-pending .pd-msg-name"), ["You"]);
  assert.deepEqual(await texts(".pd-pending-line"), ["Sending… 25%"]);
  assert.deepEqual(await texts(".pd-pending-file"), ["plan.pdf"]);
  assert.equal(await page.eval(`document.querySelector(".pd-pending progress").value`), 25);
  assert.equal(
    await page.eval(`document.querySelector(".pd-pending progress").getAttribute("aria-hidden")`),
    "true",
    "the words say the share; the bar adds nothing for a reader",
  );
  assert.equal(
    await exists('.pd-pending [aria-label="Dismiss"]'),
    false,
    "a row in flight cannot be closed",
  );
  assert.match(await page.text(".pd-pending .pd-msg-body"), /from the outbox/);
});

test("a refused item is Not delivered. and Dismiss acknowledges it; the row goes at once", async () => {
  await show();
  const refused = waiting("a2".repeat(16), "nobody took it", { state: "refused" });
  await page.emit("link:channels", outbox([], [refused]));
  await page.until(`document.querySelector(".pd-pending") !== null`);
  assert.deepEqual(await texts(".pd-pending-line"), ["Not delivered."]);
  await page.click('.pd-pending [aria-label="Dismiss"]');
  await page.until(`document.querySelector(".pd-pending") === null`);
  assert.deepEqual(await called("acknowledgeUndelivered"), [
    { channel: CHANNEL_ID, names: [refused.name] },
  ]);
});

test("a send's own entry is a row, Sending… until the link answers, and Not sent. with its line when the call did not queue it", async () => {
  const entry = { id: "e1", text: "on its way", phase: "calling" as const };
  await show({ answers: { draft: { ...DRAFT, entries: [entry] } } });
  assert.deepEqual(await texts(".pd-pending-line"), ["Sending…"]);
  await page.emit("composer:changed", {
    place: { channel: CHANNEL_ID },
    state: {
      ...DRAFT,
      entries: [
        { ...entry, phase: "failed", line: "Pardner is not connected. Try again in a moment." },
      ],
    },
  });
  await page.until(`document.querySelectorAll(".pd-pending-line").length === 2`);
  assert.deepEqual(await texts(".pd-pending-line"), [
    "Not sent.",
    "Pardner is not connected. Try again in a moment.",
  ]);
  await page.click('.pd-pending [aria-label="Dismiss"]');
  assert.deepEqual(await called("dismiss"), [{ place: { channel: CHANNEL_ID }, entry: "e1" }]);
});

test("the rows an entry no longer needs are settled, once", async () => {
  const entry = { id: "e1", text: "read back", phase: "queued" as const, name: "a3".repeat(16) };
  await show({ answers: { draft: { ...DRAFT, entries: [entry] } } });
  // The item was listed, then read back: no row is left for it.
  await page.emit("link:channels", outbox([waiting(entry.name, "read back")]));
  await page.until(`document.querySelector(".pd-pending") !== null`);
  await page.emit("link:channels", outbox([]));
  await page.until(`document.querySelector(".pd-pending") === null`);
  assert.deepEqual(await called("settled"), [{ place: { channel: CHANNEL_ID }, entries: ["e1"] }]);
});

test("a hostile text and a hostile line stay text: no element, no script, no picture", async () => {
  const hostile = GALLERY_HOSTILE.join(" ");
  await show({ thread: true, answers: { send: { is: "refused", why: "bad-input" } } as Fixtures });
  await page.emit("link:channels", outbox([waiting("a4".repeat(16), hostile)]));
  await page.click(".pd-activity-stop");
  await page.until(`document.querySelectorAll(".pd-pending").length >= 1`);
  await frames(page);
  assert.equal(
    await page.eval(
      `document.querySelectorAll(".pd-pending img, .pd-pending script, .pd-pending iframe").length`,
    ),
    0,
  );
  assert.deepEqual(await page.eval(`globalThis.__hits`), []);
  assert.deepEqual(await problems(), []);
});

// MARK: the row of tools gives up a word, and never a button

test("where the row is narrow the Commands button gives up its word; the row never overflows and the buttons stay", async () => {
  const fits = () =>
    page.eval<boolean>(
      `((row) => row.scrollWidth <= row.clientWidth)(document.querySelector(".pd-composer-tools"))`,
    );
  for (const [width, word] of [
    [760, true],
    [560, true],
    [460, false],
    [420, false],
    [320, false],
  ] as const) {
    await show({ thread: true, width, expand: true });
    assert.equal(
      (await page.style(".pd-commands-word", "display")) !== "none",
      word,
      `word at ${width}`,
    );
    assert.equal(await fits(), true, `no overflow at ${width}`);
    assert.equal(await exists(SEND), true);
  }
});

// MARK: one line while empty, grown with the text (issue 618, decision 13)

/** The boxes of the card and of what stands in its row. */
const boxes = () =>
  page.eval<
    Record<
      "card" | "add" | "field" | "end" | "send",
      { left: number; right: number; top: number; bottom: number; width: number; height: number }
    >
  >(`(() => {
    const box = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
    return { card: box(".pd-composer-card"), add: box(${literal(tool("Add"))}), field: box(".pd-composer-field"), end: box(".pd-composer-end"), send: box(${literal(SEND)}) };
  })()`);
const grown = () => exists(".pd-composer-tools[data-grown]");

test("empty, the card is one line: `+`, the field, then the buttons, from the widest column to 320", async () => {
  for (const [thread, width] of [
    [true, 760],
    [true, 320],
    [false, 760],
    [false, 420],
  ] as const) {
    await showReal({ thread, width, expand: true });
    const { card, add, field, end, send } = await boxes();
    const at = `${thread ? "thread" : "channel"} at ${width}`;
    assert.equal(Math.round(card.height), 44, at);
    assert.equal(await grown(), false, at);
    assert.ok(add.right <= field.left && field.right <= end.left, `${at}: side by side`);
    assert.ok(field.width >= 60, `${at}: the field has ${field.width} px`);
    assert.ok(send.right <= card.right - 1, `${at}: Send is in the card`);
    for (const one of [add, field, send])
      assert.ok(one.top >= card.top && one.bottom <= card.bottom, `${at}: one row`);
  }
});

test("a text that needs a second line takes the card's width with the buttons under it, until the field is empty", async () => {
  await showReal({ thread: true, width: 640 });
  await page.click(FIELD);
  await page.type("short");
  await frames(page);
  assert.equal(await grown(), false, "one line that fits stays on one line");
  await page.type(" and then many more words".repeat(8));
  await page.until(`document.querySelector(".pd-composer-tools[data-grown]") !== null`);
  const wide = await boxes();
  assert.ok(wide.field.width >= wide.card.width - 3, "the text has the card's width");
  assert.ok(wide.add.top >= wide.field.bottom, "`+` is under it");
  assert.ok(wide.end.top >= wide.field.bottom);
  assert.ok(wide.card.right - wide.send.right <= 12, "Send at the right");
  assert.equal(await page.eval(`document.activeElement.classList.contains("pd-field")`), true);
  // A text that would fit again keeps the layout: it does not jump back under the typing.
  // `Cmd+A` is the app menu's on macOS, which a sent key does not reach.
  const selectAll = () => page.eval(`document.execCommand("selectAll")`);
  await selectAll();
  await page.type("ok");
  await frames(page);
  await frames(page);
  assert.equal(await grown(), true);
  await selectAll();
  await page.press("Backspace");
  await page.until(`document.querySelector(".pd-composer-tools[data-grown]") === null`);
  assert.equal(Math.round((await boxes()).card.height), 44);
  // A new line of its own grows it too.
  await page.type("a");
  // A new line is the `char` of the key, which `press` does not send.
  await page.keys(
    (["keyDown", "char", "keyUp"] as const).map((type) => ({
      type,
      keyCode: "Enter",
      modifiers: ["shift"],
    })),
  );
  await page.type("b");
  await page.until(`document.querySelector(".pd-composer-tools[data-grown]") !== null`);
  assert.deepEqual(await problems(), []);
});

/** What a screen reader meets of the card's row, in its order: `+` and the field. */
async function read(): Promise<string[]> {
  type Node = {
    nodeId: string;
    parentId?: string;
    childIds?: string[];
    ignored: boolean;
    role?: { value: string };
    name?: { value: string };
  };
  const { nodes } = await page.cdp<{ nodes: Node[] }>("Accessibility.getFullAXTree");
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const met: string[] = [];
  const walk = (node: Node | undefined) => {
    if (!node) return;
    if (!node.ignored && node.role?.value === "button" && node.name?.value === "Add") met.push("+");
    if (!node.ignored && node.role?.value === "textbox") met.push("field");
    for (const id of node.childIds ?? []) walk(byId.get(id));
  };
  walk(nodes.find((node) => node.parentId === undefined));
  return met;
}

test("what reads the card and what Tab walks follow the drawing: `+` before the field on one line, after it under it", async () => {
  await showReal({ thread: true, width: 640 });
  const inField = () => page.eval(`document.activeElement.classList.contains("pd-field")`);
  const label = () => page.eval(`document.activeElement.getAttribute("aria-label")`);
  assert.deepEqual(await read(), ["+", "field"]);
  await page.click(FIELD);
  await page.press("Tab", ["shift"]);
  assert.equal(await label(), "Add");
  await page.press("Tab");
  assert.equal(await inField(), true);
  await page.type("and then many more words ".repeat(8));
  await page.until(`document.querySelector(".pd-composer-tools[data-grown]") !== null`);
  assert.deepEqual(await read(), ["field", "+"]);
  assert.equal(await inField(), true);
  await page.press("Tab");
  assert.equal(await label(), "Add");
  await page.press("Tab", ["shift"]);
  assert.equal(await inField(), true);
  await page.eval(`document.execCommand("selectAll")`);
  await page.press("Backspace");
  await page.until(`document.querySelector(".pd-composer-tools[data-grown]") === null`);
  assert.deepEqual(await read(), ["+", "field"]);
  assert.equal(await inField(), true, "the field was not moved");
});

test("an open `+` menu and a focused `+` stay as they are when the card changes between one line and grown", async () => {
  await showReal({ thread: true, width: 760 });
  // As a window made narrower or wider.
  const width = (px: number) => page.eval(`document.querySelector("main").style.width = "${px}px"`);
  const toGrown = () =>
    page.until(`document.querySelector(".pd-composer-tools[data-grown]") !== null`);
  const toOneLine = () =>
    page.until(`document.querySelector(".pd-composer-tools[data-grown]") === null`);
  const kept = () => page.eval<boolean>("document.activeElement === globalThis.__kept");
  await page.click(FIELD);
  await page.type("words that one line of a wide column holds");
  await frames(page);
  assert.equal(await grown(), false);

  await openAdd();
  await page.eval("void (globalThis.__kept = document.activeElement)");
  await width(320);
  await toGrown();
  await frames(page);
  assert.equal(await page.eval(MENU_OPEN), true, "the menu stayed open as the card grew");
  assert.equal(await kept(), true, "and its entry kept the focus");
  // The draft emptied gives the one line again.
  await page.eval(`__edit("")`);
  await toOneLine();
  await frames(page);
  assert.equal(await page.eval(MENU_OPEN), true, "the menu stayed open as the card shrank");
  assert.equal(await kept(), true);
  await page.press("Escape");
  await page.until(`!(${MENU_OPEN})`);

  await width(760);
  await frames(page);
  await page.eval(`__edit("words")`);
  await page.eval(`(globalThis.__kept = document.querySelector(${literal(tool("Add"))})).focus()`);
  await width(320);
  await toGrown();
  await frames(page);
  assert.equal(await kept(), true, "`+` kept the focus as the card grew");
  await page.eval(`__edit("")`);
  await toOneLine();
  await frames(page);
  assert.equal(await kept(), true, "and as it shrank");
  assert.deepEqual(await problems(), []);
});

test("a new line in an empty field takes the card's width, and taking it back gives the one line again", async () => {
  await showReal({ thread: true, width: 640 });
  await page.click(FIELD);
  await page.keys(
    (["keyDown", "char", "keyUp"] as const).map((type) => ({
      type,
      keyCode: "Enter",
      modifiers: ["shift"],
    })),
  );
  await page.until(`document.querySelectorAll(${literal(`${FIELD} > *`)}).length >= 2`);
  await frames(page);
  await frames(page);
  assert.equal(await grown(), true, "the field has two lines");
  await page.press("Backspace");
  await page.until(`document.querySelector(".pd-composer-tools[data-grown]") === null`);
  assert.equal(Math.round((await boxes()).card.height), 44);
});

test("an open `+` menu closes when the composer stops taking text", async () => {
  const talk = await show({ thread: true, expand: true });
  assert.ok(talk);
  await openAdd();
  const list = devices();
  await page.emit("link:devices", {
    ...list,
    rows: list.rows.map((row) => (row.kind === "bot" ? { ...row, active: false } : row)),
  });
  await page.until(`document.querySelector(${literal(tool("Add"))}).disabled`);
  await frames(page);
  assert.equal(await page.eval(MENU_OPEN), false);
  assert.deepEqual(await problems(), []);
});

/** Opens `+`'s menu and returns its box, the card's and the screen's height. */
async function menuPlace() {
  await openAdd();
  return page.eval<
    Record<"menu" | "card", { left: number; right: number; top: number; bottom: number }> & {
      screen: number;
    }
  >(`(() => {
    const box = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
    return { menu: box("${MENU}"), card: box("${CARD}"), screen: innerHeight };
  })()`);
}

/** The menu stands over the card, covering none of it, 8 px in from its left side, whole on the screen. */
async function overCard(at: string) {
  const { menu, card } = await menuPlace();
  assert.ok(menu.bottom <= card.top, `${at}: the menu ends at ${menu.bottom}, over ${card.top}`);
  assert.ok(menu.top >= 0, `${at}: whole`);
  assert.equal(menu.left - card.left, 8, `${at}: at the card's left side`);
  await page.press("Escape");
  await page.until(`!(${MENU_OPEN})`);
}

test("`+` opens its menu above a grown composer, so that it covers nothing typed", async () => {
  for (const width of [640, 320]) {
    await showReal({ thread: true, width, expand: true });
    await page.click(FIELD);
    await page.type("and then many more words ".repeat(8));
    await page.until(`document.querySelector(".pd-composer-tools[data-grown]") !== null`);
    await frames(page);
    await overCard(`grown at ${width}`);
  }
});

test("`+` opens its menu above the ticked chips", async () => {
  const talk = await show({ thread: true, width: 320 });
  await page.emit("composer:changed", {
    place: { channel: talk.channel.id, thread: keyOf(talk.prompt) },
    state: {
      ...DRAFT,
      refs: { source: { bot: BOT_ID, folder: "/w" }, items: [{ is: "path", path: "/w/a.ts" }] },
    },
  });
  await page.until(`document.querySelector(".pd-ref-chip") !== null`);
  await frames(page);
  await overCard("with a chip");
});

test("where there is no room above the card `+`'s menu opens under it, whole on the screen", async () => {
  await show({ width: 320 });
  // As a composer high on its page: nothing over the card.
  await page.eval(`void (document.querySelector("main > div").style.flex = "none")`);
  await frames(page);
  const { menu, card, screen } = await menuPlace();
  assert.ok(card.top < 100, `the card is high, at ${card.top}`);
  assert.ok(menu.top >= card.bottom, `the menu starts at ${menu.top}, under ${card.bottom}`);
  assert.ok(menu.bottom <= screen, "whole");
  assert.equal(menu.left - card.left, 8);
});

test("a long guess is one line with its key after it, and the empty card stays one line", async () => {
  const talk = new Talk();
  talk.answer();
  const next = "Open the pull request and wait for its checks before you tell me anything at all";
  talk.put(1, BOT, { thread: keyOf(talk.prompt), say: "next", next }, { thread: talk.prompt });
  await showReal({ thread: true, width: 420, talk });
  await page.until(`document.querySelector(${literal(FIELD)}).hasAttribute("data-suggestion")`);
  await frames(page);
  assert.equal(Math.round((await boxes()).card.height), 44);
  const guess = await page.eval<{ cut: string; space: string; height: string; key: string }>(
    `((field) => { const before = getComputedStyle(field, "::before"); const after = getComputedStyle(field, "::after"); return { cut: before.textOverflow, space: before.whiteSpace, height: before.height, key: after.content }; })(document.querySelector(${literal(FIELD)}))`,
  );
  assert.deepEqual(guess, { cut: "ellipsis", space: "nowrap", height: "22px", key: '"⇥ Tab"' });
  // The empty field never counted as outgrown: the first character stays on the one line.
  await page.click(FIELD);
  await page.type("a");
  await frames(page);
  assert.equal(await grown(), false);
});

// MARK: contrast (#618, decision 16)

test("in the light theme a button that cannot be used keeps its contrast, the letters are in the text colour and no grey text is bold", async () => {
  await show({ thread: true });
  await page.eval(`void (document.documentElement.dataset.theme = "light")`);
  // `@` is plain text in a thread, and the commands are not there yet.
  for (const label of ["Mention a bot", "Commands"]) {
    assert.equal(await page.style(tool(label), "opacity"), "1", label);
    assert.equal(
      await page.eval(`document.querySelector(${literal(tool(label))}).ariaDisabled`),
      "true",
    );
    assert.notEqual(await page.eval(`document.querySelector(${literal(tool(label))}).title`), "");
  }
  const text = await computed(page, "color", "var(--color-text)");
  const muted = await computed(page, "color", "var(--color-muted)");
  assert.equal(await page.style(tool("Formatting"), "color"), text);
  await page.click(tool("Formatting"));
  await page.until(`document.querySelector(".pd-formatting") !== null`);
  const letters = await page.eval<string[]>(
    `[...document.querySelectorAll(".pd-formatting .pd-tool:has(> span)")].map((e) => getComputedStyle(e).color)`,
  );
  assert.ok(letters.length >= 4);
  assert.deepEqual(new Set(letters), new Set([text]));
  await page.click(tool("Session settings"));
  await page.until(`document.querySelector(".pd-settings").matches(":popover-open")`);
  const bold = await page.eval<string[]>(
    `[...document.querySelectorAll(".pd-composer *")].filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && getComputedStyle(el).color === ${literal(muted)} && Number(getComputedStyle(el).fontWeight) >= 600).map((el) => el.textContent)`,
  );
  assert.deepEqual(bold, []);
});

// MARK: fix round 1

test("the mode picker commits a pick by click, Enter or Space, never by an arrow key", async () => {
  await show({ thread: true });
  await page.click(tool("Session settings"));
  await page.until(`document.querySelector(".pd-settings").matches(":popover-open")`);
  const modes = ".pd-settings-modes input, .pd-settings-modes button";
  const focus = (at: number) =>
    page.eval(`document.querySelectorAll(${literal(modes)})[${at}].focus()`);
  await focus(0);
  await page.press("Right");
  await page.press("Right");
  await frames(page);
  await frames(page);
  assert.equal(
    (await calls(page, "send")).length,
    0,
    "two arrow moves along the segments ask the bot for nothing",
  );
  await focus(1);
  await enter(page);
  await called("send", 1);
  await focus(3);
  await page.press(" ");
  const sent = (await called("send", 2)) as { message: { text: string; control: boolean } }[];
  assert.deepEqual(
    sent.map((call) => call.message.text),
    ["/plan on", "/bypass on"],
  );
});

test("the field's tools are called with no argument, and the formatting tool, the card's own, keeps its name while its title and state change", async () => {
  await show({ expand: true });
  const formatting = tool("Formatting");
  const read = (attribute: string) =>
    page.eval(`document.querySelector(${literal(formatting)}).getAttribute(${literal(attribute)})`);
  assert.deepEqual([await read("title"), await read("aria-pressed")], ["Show formatting", "false"]);
  await choose("Attach a file");
  await page.click(formatting);
  await page.click(tool("Mention a bot"));
  await choose("Write in a window (⌃G)");
  assert.deepEqual(await page.eval(`globalThis.__tools`), ["attach", "mention", "expand"]);
  assert.deepEqual(await page.eval(`globalThis.__toolArgs`), [0, 0, 0]);
  assert.deepEqual(
    [await read("aria-label"), await read("title"), await read("aria-pressed")],
    ["Formatting", "Hide formatting", "true"],
  );
});

test("the notice has a status region that is there before it; Close by the keyboard gives the focus back to the field", async () => {
  await show();
  const region = `document.querySelector('[role="status"]')`;
  assert.equal(await page.eval(`document.querySelectorAll('[role="status"]').length`), 1);
  assert.equal(await page.eval(`${region}.childElementCount`), 0);
  await page.eval(`(globalThis.__region = ${region}, true)`);
  await typed("/status");
  await page.click(SEND);
  await page.until(`document.querySelector(".pd-composer-notice") !== null`);
  assert.equal(
    await page.eval(`globalThis.__region === ${region} && __region.querySelector("p") !== null`),
    true,
    "the words are put into the region the screen reader already holds",
  );
  await page.eval(`document.querySelector('[aria-label="Close notice"]').focus()`);
  await enter(page);
  await page.until(`document.querySelector(".pd-composer-notice") === null`);
  assert.equal(await page.eval(`globalThis.__region === ${region}`), true, "the region stays");
  assert.equal(
    await page.eval(`document.activeElement?.closest(".pd-composer-field") !== null`),
    true,
    "the focus is in the field, not lost with the closed button",
  );
});

test("Close by the mouse leaves the caret in the field; with nothing in the field to focus, Close by the keyboard leaves the focus where it is", async () => {
  await show();
  await typed("/status");
  await page.click(SEND);
  await page.until(`document.querySelector(".pd-composer-notice") !== null`);
  await page.eval(`document.querySelector(".test-field").focus()`);
  await page.click('[aria-label="Close notice"]');
  await page.until(`document.querySelector(".pd-composer-notice") === null`);
  assert.equal(
    await page.eval(`document.activeElement === document.querySelector(".test-field")`),
    true,
    "a press on Close takes no focus from the field",
  );
  await page.click(SEND);
  await page.until(`document.querySelector(".pd-composer-notice") !== null`);
  await page.eval(`document.querySelector(".test-field").remove()`);
  await page.eval(`document.querySelector('[aria-label="Close notice"]').focus()`);
  await enter(page);
  await page.until(`document.querySelector(".pd-composer-notice") === null`);
  assert.equal(
    await page.eval(`document.activeElement?.closest(".pd-composer-field") ?? null`),
    null,
    "no field element to focus: the focus is not moved into the host",
  );
  assert.deepEqual(await problems(), []);
});

test("a pending row's file name is drawn as the code's names are: a direction control is written as a number", async () => {
  await show();
  const item = waiting("a5".repeat(16), "with a file", {
    files: [{ name: "evil\u202Egnp.exe", type: "application/octet-stream" }],
  });
  await page.emit("link:channels", outbox([item]));
  await page.until(`document.querySelector(".pd-pending-file") !== null`);
  const [name] = await texts(".pd-pending-file");
  assert.equal(name?.includes("\u202E"), false);
  assert.match(name ?? "", /202E/);
});

test("at the thread panel's least width nothing leaves the card", async () => {
  await show({ thread: true, width: 320, expand: true });
  assert.deepEqual(
    await page.eval(`(() => {
      const card = document.querySelector(".pd-composer-card").getBoundingClientRect();
      return [...document.querySelectorAll(".pd-composer-tools button")]
        .filter((e) => !e.closest("[popover]"))
        .filter((e) => e.getBoundingClientRect().right > card.right - 1 || e.getBoundingClientRect().left < card.left)
        .map((e) => e.getAttribute("aria-label"));
    })()`),
    [],
  );
});

test("a long draft grows the field's host to its maximum and scrolls inside it, and the list keeps its room", async () => {
  await show({ thread: true });
  await page.eval(
    `(() => { const tall = document.createElement("div"); tall.style.height = "900px"; document.querySelector(".test-field").append(tall); })()`,
  );
  await frames(page);
  const host = await page.eval<{ height: number; scrolls: boolean; list: number }>(
    `((host) => ({ height: host.getBoundingClientRect().height, scrolls: host.scrollHeight > host.clientHeight, list: document.querySelector("main > div").getBoundingClientRect().height }))(document.querySelector(".pd-composer-field"))`,
  );
  // Eight lines of the field's 17 px, with its padding.
  assert.ok(host.height <= 160, `the host is ${host.height} px`);
  assert.equal(host.scrolls, true);
  assert.ok(host.list >= 150, `the list keeps ${host.list} px`);
});

// MARK: the real field in the card (U7b)

/** The card of a channel with the real field mounted by the registry. */
const showReal = (look: Look = {}) => show({ real: true, ...look });
const FIELD = ".pd-composer-field .pd-field";
// The fixture's bot has no profile and no label: the card names it as the short form of its id (`naming.ts`'s `botName`), which is what a typed mention says.
const BOT_NAME = "03030303";

test("typing in the real field and pressing Return asks for the message window once, for the bot of the label, and keeps the text", async () => {
  await showReal();
  await page.click(FIELD);
  await page.type(`@${BOT_NAME} `);
  await page.until(
    `document.querySelector(".pd-label") && !document.querySelector(".pd-label").hidden`,
  );
  await page.type("fix it");
  await page.press("Enter");
  const [asked] = (await called("askStart")) as { bot: string }[];
  assert.equal(asked?.bot, BOT_ID);
  assert.equal((await calls(page, "sendDraft")).length, 0, "the window's Send sends it");
  assert.equal(
    ((await calls(page, "setDraft")).at(-1) as { text: string }).text,
    "fix it",
    "main holds the text",
  );
  assert.equal(await page.text(FIELD), "fix it", "the text stays in the field");
  assert.deepEqual(await problems(), []);
});

test("a leading @ opens the bot list: Down and Return pick, Escape closes it, and a click picks", async () => {
  await showReal();
  await page.click(FIELD);
  await page.type("@");
  await page.until(`document.querySelector(".pd-bot-list") !== null`);
  await page.press("Escape");
  await page.until(`document.querySelector(".pd-bot-list") === null`);
  await page.press("Backspace");
  // The card reads the field once a frame: a new `@` is told from the one the list was closed for only when the empty field was read between.
  await frames(page);
  await page.type("@");
  await page.until(`document.querySelector(".pd-bot-list") !== null`);
  assert.equal(await page.style(".pd-bot", "cursor"), "pointer");
  await page.click(".pd-bot");
  await page.until(`!document.querySelector(".pd-label").hidden`);
  assert.equal(await exists(".pd-bot-list"), false);
});

test("an @ after text opens the bot list, a click picks, the @ goes and the caret stays where it was", async () => {
  await showReal();
  await page.click(FIELD);
  await page.type("fix it");
  await page.press("Left");
  await page.press("Left");
  await page.type("@");
  await page.until(`document.querySelector(".pd-bot-list") !== null`);
  await page.click(".pd-bot");
  await page.until(`!document.querySelector(".pd-label").hidden`);
  assert.equal(await exists(".pd-bot-list"), false);
  assert.equal(await page.text(FIELD), "fix it", "the @ went and nothing else did");
  await page.type("now ");
  assert.equal(await page.text(FIELD), "fix now it", "the caret stayed where the @ was");
  assert.deepEqual(await problems(), []);
});

test("a Space after a whole name in the middle of a text picks it, types no space, and a typed name stays text without it", async () => {
  await showReal();
  await page.click(FIELD);
  await page.type("fix it");
  for (let left = 0; left < 3; left++) await page.press("Left");
  await page.type(` @${BOT_NAME}`);
  await page.until(`document.querySelector(".pd-bot-list") !== null`);
  await page.type(" ");
  await page.until(`!document.querySelector(".pd-label").hidden`);
  assert.equal(await page.text(FIELD), "fix it", "the name went and no space was typed");
  await page.type("or ");
  assert.equal(await page.text(FIELD), "fix or it", "the caret stayed where the name stood");
  // Not a whole name: the field types the space, once.
  await page.press("End");
  await page.type(" mail me@");
  await frames(page);
  assert.equal(await exists(".pd-bot-list"), false, "an @ inside a word is text");
  await page.type(" @");
  await page.until(`document.querySelector(".pd-bot-list") !== null`);
  await page.press("Escape");
  await page.until(`document.querySelector(".pd-bot-list") === null`);
  assert.equal(await page.text(FIELD), "fix or it mail me@ @", "Escape keeps the text");
  // Escape then Space keeps the name as text.
  await page.type(BOT_NAME);
  await page.type(" ");
  await frames(page);
  assert.equal(
    await page.text(FIELD),
    `fix or it mail me@ @${BOT_NAME} `,
    "one space, typed by the field",
  );
  assert.deepEqual(await problems(), []);
});

test("Return picks the highlighted bot after text, and an undo of the pick gives the @name back with the list open", async () => {
  await showReal();
  await page.click(FIELD);
  await page.type(`ask @${BOT_NAME}`);
  await page.until(`document.querySelector(".pd-bot-list") !== null`);
  await page.press("Enter");
  await page.until(`!document.querySelector(".pd-label").hidden`);
  assert.equal(await page.text(FIELD), "ask ");
  await page.press("z", ["meta"]);
  await frames(page);
  assert.equal(await page.text(FIELD), `ask @${BOT_NAME}`, "undo gives the @name back");
  await page.until(`document.querySelector(".pd-bot-list") !== null`);
  assert.deepEqual(await problems(), []);
});

test("the mention button types an @ at the caret after text, with the list open, and undo gives the @ back as text", async () => {
  await showReal();
  await page.click(FIELD);
  await page.type("fix");
  assert.equal(await disabled(tool("Mention a bot")), false, "a text no longer turns it off");
  await page.click(tool("Mention a bot"));
  await page.until(`document.querySelector(".pd-bot-list") !== null`);
  assert.equal(await page.text(FIELD), "fix @");
  await page.press("Enter");
  await page.until(`!document.querySelector(".pd-label").hidden`);
  assert.equal(await page.text(FIELD), "fix ");
  await page.press("z", ["meta"]);
  await frames(page);
  assert.equal(await page.text(FIELD), "fix @", "undo gives the @ back");
  assert.deepEqual(await problems(), []);
});

test("a long text with no break wraps in the field's host: no horizontal scroll bar", async () => {
  await showReal();
  await page.click(FIELD);
  await page.type("x".repeat(400));
  assert.equal(
    await page.eval<boolean>(
      `((host) => host.scrollWidth <= host.clientWidth)(document.querySelector(".pd-composer-field"))`,
    ),
    true,
  );
});

test("the formatting row shows its tools, lights the one at the caret, and the link popover is the card's own", async () => {
  await showReal();
  await page.click(tool("Formatting"));
  await page.until(`document.querySelector(".pd-formatting") !== null`);
  assert.equal(await page.style('.pd-formatting [aria-label="Quote"]', "cursor"), "pointer");
  await page.click(FIELD);
  await page.press("b", ["meta"]);
  await page.until(
    `document.querySelector('.pd-formatting [aria-label="Bold (⌘B)"]').getAttribute("aria-pressed") === "true"`,
  );
  await page.click('.pd-formatting [aria-label="Link"]');
  await page.until(`document.querySelector(".pd-link-pop :focus") !== null`);
  assert.equal(
    await page.eval<boolean>(
      `document.activeElement === document.querySelector(".pd-link-pop .pd-link-address")`,
    ),
    true,
    "the address field has the keyboard as the popover opens (the popover is shown before the child's focus runs)",
  );
  assert.equal(
    await page.eval<boolean>(
      `!document.querySelector(".pd-composer-field").contains(document.querySelector(".pd-link-pop"))`,
    ),
    true,
    "a sibling of the field, outside its key listener",
  );
  await page.press("Escape");
  await page.until(`document.querySelector(".pd-link-pop") === null`);
});

test("at a panel's least width every tool of the formatting row is in the card, and the link popover lies inside the window", async () => {
  await show({ real: true, thread: true, width: 320, expand: true });
  await page.click(tool("Formatting"));
  await page.until(`document.querySelector(".pd-formatting") !== null`);
  // The tools are the row's buttons with a name; the paragraph menu's items are buttons of a closed popover (no box, so no place in the card).
  const outside = await page.eval<string[]>(`(() => {
    const card = document.querySelector(".pd-composer-card").getBoundingClientRect();
    return [...document.querySelectorAll(".pd-formatting button[aria-label]")]
      .filter((e) => e.getBoundingClientRect().right > card.right + 0.5 || e.getBoundingClientRect().left < card.left - 0.5)
      .map((e) => e.getAttribute("aria-label"));
  })()`);
  assert.deepEqual(outside, [], "the row wraps: no tool is out of sight");
  assert.equal(
    await page.eval(`document.querySelectorAll(".pd-formatting button[aria-label]").length`),
    ROW.length,
    "every tool of the row was measured",
  );
  await page.click('.pd-formatting [aria-label="Link"]');
  await page.until(`document.querySelector(".pd-link-pop") !== null`);
  const box = await page.eval<{ left: number; right: number; width: number }>(
    `((r) => ({ left: r.left, right: r.right, width: innerWidth }))(document.querySelector(".pd-link-pop").getBoundingClientRect())`,
  );
  assert.ok(
    box.left >= 0 && box.right <= box.width,
    `the popover is at ${box.left} to ${box.right} of ${box.width}`,
  );
  await page.press("Escape");
});

test("the bot list stops at its maximum height and scrolls, and no name runs past it", async () => {
  await showReal({ width: 320 });
  await page.click(FIELD);
  await page.type("@");
  await page.until(`document.querySelector(".pd-bot-list") !== null`);
  assert.deepEqual(
    await page.eval<string[]>(
      `((s) => [s.maxHeight, s.overflowY])(getComputedStyle(document.querySelector(".pd-bot-list")))`,
    ),
    ["156px", "auto"],
  );
  assert.equal(
    await page.eval<boolean>(
      `((list) => list.scrollWidth <= list.clientWidth)(document.querySelector(".pd-bot-list"))`,
    ),
    true,
    "no name runs past the list",
  );
});

test("a typed Return while an input method composes is the input method's: Send is off and nothing is sent", async () => {
  await showReal();
  await page.click(FIELD);
  await page.cdp("Input.imeSetComposition", { text: "あ", selectionStart: 1, selectionEnd: 1 });
  await page.until(`document.querySelector(${literal(SEND)}).disabled === true`);
  await page.press("Enter");
  assert.equal((await calls(page, "sendDraft")).length, 0);
});

test("the tools are off while the composer is not ready, and the field takes no text", async () => {
  await showReal({ unread: true });
  assert.equal(
    await page.eval(`document.querySelector(${literal(FIELD)}).isContentEditable`),
    false,
  );
  assert.equal(await disabled(tool("Add")), true);
});

// MARK: a file dropped on the card (#553)

/** A point of the element `selector` names, counted from its left and top (from its right and bottom when negative), and whether the field is the element there. */
const pointOn = (selector: string, dx: number, dy: number) =>
  page.eval<{ x: number; y: number; onField: boolean }>(
    `((el) => { const r = el.getBoundingClientRect(); const x = Math.round(r.left + (${dx} < 0 ? r.width + ${dx} : ${dx})); const y = Math.round(r.top + (${dy} < 0 ? r.height + ${dy} : ${dy})); return { x, y, onField: document.elementFromPoint(x, y)?.closest(".pd-field") != null }; })(document.querySelector(${literal(selector)}))`,
  );

const ATTACHED: Fixtures = {
  attach: { is: "attached", file: { id: "f1", name: "shot.png", type: "image/png", size: 100 } },
};

/** A drag from outside over `point`, as Chromium builds it; the last `dragover` and `drop` the document heard say whether the card took them. */
async function dragOnto(point: { x: number; y: number }, data: object, drop = true) {
  await page.eval(
    `globalThis.__heard = []; if (!globalThis.__hearing) { globalThis.__hearing = true; for (const type of ["dragover", "drop"]) document.addEventListener(type, (e) => __heard.push({ type, prevented: e.defaultPrevented })); } true`,
  );
  const types = drop ? ["dragEnter", "dragOver", "drop"] : ["dragEnter", "dragOver"];
  for (const type of types)
    await page.cdp("Input.dispatchDragEvent", { type, x: point.x, y: point.y, data });
  if (!drop) await page.cdp("Input.dispatchDragEvent", { type: "dragCancel", ...point, data });
  return page.eval<{ type: string; prevented: boolean }[]>("__heard");
}

test("a picture dragged from Finder onto the card lands in the row above the field wherever on the card it is dropped: the field's padding, under the draft, the buttons' row", async () => {
  const folder = mkdtempSync(join(tmpdir(), "pardner-test-drop-"));
  try {
    const path = join(folder, "shot.png");
    writeFileSync(path, png(8, 8));
    await showReal({ answers: ATTACHED });
    await page.click(FIELD);
    await page.type("short");
    const spots = {
      // The one place the field's own drop reaches: the control that shows the dragged file is a real one.
      "the field's text": await pointOn(FIELD, 10, 8),
      "the host's padding": await pointOn(".pd-composer-field", 3, 3),
      "the card's padding under a short draft": await pointOn(".pd-composer-tools", 120, -3),
      "the buttons' row": await pointOn(".pd-composer-tools", -120, 3),
    };
    for (const [name, point] of Object.entries(spots))
      assert.equal(
        point.onField,
        name === "the field's text",
        `${name}: the point is where it says`,
      );
    for (const [name, point] of Object.entries(spots)) {
      const before = (await calls(page, "attach")).length;
      const heard = await dragOnto(point, { items: [], files: [path], dragOperationsMask: 1 });
      assert.equal(heard.at(-1)?.type, "drop", `${name}: the drop came`);
      assert.equal(heard.at(-1)?.prevented, true, `${name}: the drop was taken`);
      await called("attach", before + 1);
    }
    // The answer is the same file each time, so the row holds it once: one picture, numbered 1, and the text is the owner's alone.
    assert.deepEqual(
      await page.eval(
        "[...document.querySelectorAll('.pd-composer-image-number')].map((n) => n.textContent)",
      ),
      ["1"],
    );
    assert.equal(await page.text(FIELD), "short");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("a picture dropped on the card, on the field's text or off it, is in the row and leaves the text and the caret as they were", async () => {
  const folder = mkdtempSync(join(tmpdir(), "pardner-test-drop-"));
  try {
    const path = join(folder, "shot.png");
    writeFileSync(path, png(8, 8));
    await showReal({ answers: ATTACHED });
    await page.click(FIELD);
    await page.type("abcdef");
    await page.press("Left");
    await page.press("Left");
    await frames(page);
    await page.until("getSelection().anchorOffset === 4");
    const spots = {
      "the field's text": await pointOn(FIELD, 10, 8),
      "the tools row": await pointOn(".pd-composer-tools", -120, 3),
    };
    let drops = 0;
    for (const [name, point] of Object.entries(spots)) {
      await dragOnto(point, { items: [], files: [path], dragOperationsMask: 1 });
      drops += 1;
      await called("attach", drops);
      assert.equal(await page.text(FIELD), "abcdef", name);
      assert.equal(
        await page.eval("document.querySelectorAll('.pd-composer-image').length"),
        1,
        name,
      );
      assert.equal(await page.eval("getSelection().anchorOffset"), 4, `${name}: the caret stays`);
      assert.equal(await page.eval("getSelection().isCollapsed"), true, name);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("off the field the card takes a file drag and no other: a text is left as it was, and a composer that is not ready takes nothing", async () => {
  const folder = mkdtempSync(join(tmpdir(), "pardner-test-drop-"));
  try {
    const path = join(folder, "shot.png");
    writeFileSync(path, png(8, 8));
    const file = { items: [], files: [path], dragOperationsMask: 1 };
    const words = { items: [{ mimeType: "text/plain", data: "X" }], dragOperationsMask: 1 };
    await showReal({ answers: ATTACHED });
    await page.click(FIELD);
    const point = await pointOn(".pd-composer-tools", -120, 3);
    // The pointer shows a copy for a file, and for a text nothing: the field alone takes a text.
    assert.equal((await dragOnto(point, file, false)).at(-1)?.prevented, true);
    assert.equal((await dragOnto(point, words, false)).at(-1)?.prevented, false);
    // A drag the page did not accept never drops: Chromium sends no `drop`.
    assert.equal(
      (await dragOnto(point, words)).some((heard) => heard.type === "drop"),
      false,
    );
    assert.equal(await page.text(FIELD), "");
    assert.equal((await calls(page, "attach")).length, 0);
    await showReal({ unread: true, answers: ATTACHED });
    const closed = await pointOn(".pd-composer-tools", -120, 3);
    assert.equal((await dragOnto(closed, file, false)).at(-1)?.prevented, false);
    assert.equal(
      (await dragOnto(closed, file)).some((heard) => heard.type === "drop"),
      false,
    );
    assert.equal((await calls(page, "attach")).length, 0);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// MARK: the images and the files above the field (#585)

const held = (id: string, name: string, type: string, thumbnail?: Uint8Array) => ({
  id,
  name,
  type,
  size: 100,
  ...(thumbnail && { thumbnail }),
});
const THUMB = new Uint8Array([1, 2, 3]);
const IMAGE_ROW = [
  held("f1", "a.png", "image/png", THUMB),
  held("f2", "plan.pdf", "application/pdf"),
  held("f3", "b.png", "image/png", THUMB),
  held("f4", "c.png", "image/png"),
];
const changed = (files: ReturnType<typeof held>[]) =>
  page.emit("composer:changed", { place: { channel: CHANNEL_ID }, state: { ...DRAFT, files } });

test("the images are tiles in a row above the field, each numbered by its place among the images, and the other files follow as chips", async () => {
  await showReal({ answers: { draft: { ...DRAFT, files: IMAGE_ROW } } });
  assert.deepEqual(
    await page.eval(
      "[...document.querySelector('.pd-composer-files').children].map((c) => c.className)",
    ),
    ["pd-composer-image", "pd-composer-image", "pd-composer-image", "pd-file-chip"],
  );
  assert.deepEqual(await texts(".pd-composer-image-number"), ["1", "2", "3"]);
  assert.deepEqual(await texts(".pd-file-chip-name"), ["plan.pdf"]);
  assert.deepEqual(
    await page.eval("[...document.querySelectorAll('.pd-composer-image-thumb')].map((i) => i.alt)"),
    ["a.png, number 1", "b.png, number 2"],
  );
  // The image with no thumbnail keeps its number on a blank tile.
  assert.deepEqual(
    await page.eval(
      "[...document.querySelectorAll('.pd-composer-image')].map((p) => p.querySelector('.pd-composer-image-blank') !== null)",
    ),
    [false, false, true],
  );
  // The row is above the field, and the text holds no word for an image.
  assert.equal(
    await page.eval(
      "(document.querySelector('.pd-composer-files').compareDocumentPosition(document.querySelector('.pd-composer-field')) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0",
    ),
    true,
  );
  assert.equal(
    await page.eval(
      "document.querySelector('.pd-composer-image-blank').getBoundingClientRect().height",
    ),
    48,
  );
});

test("Remove on an image asks main to drop that file, and the numbers follow the images that are left", async () => {
  await showReal({ answers: { draft: { ...DRAFT, files: IMAGE_ROW } } });
  await page.click(".pd-composer-image:nth-child(2) button");
  assert.deepEqual((await called("removeFile")).at(-1), {
    place: { channel: CHANNEL_ID },
    file: "f3",
  });
  await changed(IMAGE_ROW.filter((file) => file.id !== "f3"));
  await page.until("document.querySelectorAll('.pd-composer-image').length === 2");
  assert.deepEqual(await texts(".pd-composer-image-number"), ["1", "2"]);
  assert.deepEqual(
    await page.eval("[...document.querySelectorAll('.pd-composer-image')].map((p) => p.title)"),
    ["a.png", "c.png"],
  );
});

test("a card with no file draws no row, and one with only images draws no chip", async () => {
  await show();
  assert.equal(await exists(".pd-composer-files"), false);
  await changed([held("f1", "a.png", "image/png", THUMB)]);
  await page.until("document.querySelector('.pd-composer-image') !== null");
  assert.equal(await exists(".pd-file-chip"), false);
});

test("a picture on its way to the store is a tile numbered after the held images, renumbered when a held one goes, and a held tile in its place once the store has it", async () => {
  const folder = mkdtempSync(join(tmpdir(), "pardner-test-drop-"));
  try {
    const path = join(folder, "shot.png");
    writeFileSync(path, png(8, 8));
    const first = held("h1", "a.png", "image/png", THUMB);
    const second = held("h2", "b.png", "image/png", THUMB);
    await showReal({ answers: { ...ATTACHED, draft: { ...DRAFT, files: [first, second] } } });
    await page.eval("globalThis.__holdAttach = true; true");
    const point = await pointOn(".pd-composer-tools", -120, 3);
    await dragOnto(point, { items: [], files: [path], dragOperationsMask: 1 });
    await page.until("document.querySelectorAll('.pd-composer-image[data-adding]').length === 1");
    const numbers = () =>
      page.eval<string[]>(
        "[...document.querySelectorAll('.pd-composer-image')].map((p) => p.querySelector('.pd-composer-image-number').textContent)",
      );
    assert.deepEqual(await numbers(), ["1", "2", "3"]);
    assert.equal(
      await page.eval(
        "document.querySelector('.pd-composer-image[data-adding] .pd-composer-image-number').textContent",
      ),
      "3",
    );
    await changed([second]);
    await page.until("document.querySelectorAll('.pd-composer-image').length === 2");
    assert.deepEqual(await numbers(), ["1", "2"]);
    assert.equal(
      await page.eval("document.querySelector('.pd-composer-image[data-adding]') !== null"),
      true,
      "the tile on its way is still there",
    );
    await page.eval("globalThis.__releaseAttach(); true");
    await page.until("document.querySelectorAll('.pd-composer-image[data-adding]').length === 0");
    assert.deepEqual(await numbers(), ["1", "2"]);
    assert.equal(await page.eval("document.querySelectorAll('.pd-composer-image').length"), 2);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
