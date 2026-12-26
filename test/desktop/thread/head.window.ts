/**
 * The thread's head in a real window: what it says,
 * what its `…` menu asks, how the session's line is drawn and cut, and text nobody trusted. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Json } from "../../../app/host-interface.ts";
import { Talk } from "../conversation/data.ts";
import { filled } from "../reading/fixtures.ts";
import { key } from "../requests/page.ts";
import { all, count, handlers, rect, texts } from "../rows/page.ts";
import { ALICE, BOT } from "../rows/session.ts";
import { computed } from "../window/components.ts";
import type { Page } from "../window/page-driver.ts";
import { GALLERY_HOSTILE } from "../window/pages/gallery-texts.ts";
import { devices, frames } from "../window/shell.ts";
import { has, more, openParts, problems, profile, show, tell } from "./page.ts";

/** Every hostile text of the gallery, as one. */
const HOSTILE = GALLERY_HOSTILE.join(" ");

let page: Page;
before(async () => {
  page = await openParts();
});
after(async () => {
  await page.close();
});

const ACTIONS = '[aria-label="Thread actions"]';
const CLOSE = '[aria-label="Close the thread"]';
const DETAILS = '[aria-label="Session details"]';
const PANEL_OF_DETAILS = ".pd-session-details";
const DETAILS_OPEN = `document.querySelector('${PANEL_OF_DETAILS}')?.matches(':popover-open') === true`;
/** The session details as their terms and values, one after another. */
const details = () => all<string>(page, `${PANEL_OF_DETAILS} :is(dt, dd)`, "el.textContent");

const turnEnd = (talk: Talk, session: string, spent?: number, settings?: object) =>
  talk.put(
    1,
    BOT,
    {
      say: "turn-end",
      markdown: "4s",
      session,
      ...(settings && { settings }),
      ...(spent !== undefined && { usage: { at: 1, session: null, week: null, cost: spent } }),
    },
    { inThread: true },
  );

const asked = () =>
  page.eval<{ deletions: { subject: string; working: boolean }[]; closed: number }>(
    "globalThis.__parts",
  );

// MARK: the title and the actions

test("the title is the session's newest, on one line as it is marked, and none is written without one", async () => {
  const talk = new Talk();
  await show(page, talk);
  assert.equal(await count(page, ".pd-thread-title"), 0, "no title of the session's own");
  let from = talk.views.length;
  talk.say("title", "Fix the turn-end message");
  await more(page, talk, from, has(".pd-thread-title"));
  assert.deepEqual(await texts(page, ".pd-thread-title"), ["Fix the turn-end message"]);
  assert.equal(await page.style(".pd-thread-title", "font-size"), "13px");
  assert.equal(await page.style(".pd-thread-title", "font-weight"), "600");
  from = talk.views.length;
  talk.say("title", `Rename \u202E ${"a very long title ".repeat(40)}\nand a second line`);
  await more(
    page,
    talk,
    from,
    "document.querySelector('.pd-thread-title').textContent.startsWith('Rename [U+202E] ')",
  );
  const title = await rect(page, ".pd-thread-title");
  assert.equal(title.height, 22, "one line");
  assert.ok(title.right <= (await rect(page, CLOSE)).left, "the buttons keep their room");
  assert.equal(await page.style(".pd-thread-title", "text-overflow"), "ellipsis");
  assert.equal((await rect(page, ".pd-thread-title-row")).height, 44);
  assert.equal(await count(page, ".pd-thread-caption"), 0, "the column does not name its channel");
  assert.deepEqual(await problems(page), []);
});

test("the menu offers Delete Thread… beside Status where a device of the person wrote the opening message", async () => {
  const talk = new Talk();
  await show(page, talk);
  assert.equal(await count(page, ACTIONS), 1);
  await page.click(ACTIONS);
  await page.until("globalThis.__menus.length === 1");
  assert.deepEqual(await page.eval("globalThis.__menus[0].items.map((i) => i.label ?? i.is)"), [
    "Status",
    "Delete Thread…",
  ]);
  // The question says what the thread does when the choice is made: it runs when the menu opens, and no longer when it answers.
  const from = talk.views.length;
  talk.answer();
  await more(page, talk, from, "document.querySelector('.pd-activity') === null");
  await page.eval(`globalThis.__menus[0].answer("delete")`);
  await page.until("globalThis.__parts.deletions.length === 1");
  const [ask] = (await asked()).deletions;
  assert.equal(ask?.subject, "thread");
  assert.equal(ask?.working, false);

  await page.click(ACTIONS);
  await page.until("globalThis.__menus.length === 2");
  await page.eval("globalThis.__menus[1].answer(null)");
  await frames(page);
  assert.equal((await asked()).deletions.length, 1, "a menu left without a choice asks nothing");

  // The thread is gone when the menu answers: there is nothing to ask about.
  await page.click(ACTIONS);
  await page.until("globalThis.__menus.length === 3");
  await tell(page, { is: "reset" });
  await page.until("document.querySelector('.pd-thread-head') === null");
  await page.eval(`globalThis.__menus[2].answer("delete")`);
  await frames(page);
  assert.equal((await asked()).deletions.length, 1);
  assert.deepEqual(await problems(page), []);
});

test("an opening message of none of the person's devices has the note's button and a menu with Status alone", async () => {
  const list = devices();
  await show(page, new Talk(), {
    list: { ...list, rows: list.rows.filter((r) => r.kind === "bot") },
  });
  assert.equal(await count(page, ".pd-thread-head"), 1);
  await page.click(ACTIONS);
  await page.until("globalThis.__menus.length === 1");
  assert.deepEqual(await page.eval("globalThis.__menus[0].items.map((i) => i.label)"), ["Status"]);
  assert.equal(await count(page, '[aria-label="Note"]'), 1);
});

test("the close button says what it does and closes", async () => {
  await show(page, new Talk());
  assert.equal(await page.eval(`document.querySelector('${CLOSE}').title`), "Close the thread");
  await page.click(CLOSE);
  await page.until("globalThis.__parts.closed === 1");
});

// MARK: the icons and the session details (#618, decision 14)
// In a window: the tooltips, the pointer, the cut title and the platform's popover are the page's and real input's. What goes on the row
// and what into the details is `session-facts.test.ts`'s.

const HEAD_BUTTONS = ".pd-thread-buttons button";

test("each icon of the head has its name in a tooltip and shows the pointing hand, with no Files or GitHub where no panel stands", async () => {
  const talk = new Talk();
  turnEnd(talk, "Sonnet · effort low · ctx 7%");
  await show(page, talk, { panel: 700 });
  const named = await all<[string, string]>(page, HEAD_BUTTONS, "[el.ariaLabel, el.title]");
  assert.deepEqual(named, [
    ["Note", "Note"],
    ["Session details", "Session details"],
    ["Thread actions", "Thread actions"],
    ["Close the thread", "Close the thread"],
  ]);
  assert.equal(await page.style(DETAILS, "cursor"), "pointer");
  assert.equal(await count(page, ".pd-thread-head [data-view]"), 0, "no Files, no GitHub");
  assert.deepEqual(await problems(page), []);
});

test("a title that does not fit is cut and is whole in its tooltip", async () => {
  const talk = new Talk();
  const long = `Retry ${"a failed payment ".repeat(20)}end`;
  talk.say("title", long);
  await show(page, talk, { panel: 360 });
  assert.equal(await page.eval("document.querySelector('.pd-thread-title').title"), long);
  assert.ok(
    await page.eval(
      "(() => { const el = document.querySelector('.pd-thread-title'); return el.scrollWidth > el.clientWidth; })()",
    ),
    "the title is cut",
  );
});

test("the session details hold the advisor, the effort and the folder, opened and closed by the pointer and the keyboard", async () => {
  const talk = new Talk();
  turnEnd(talk, "Opus 5.5 · effort high · main (+0,-0) · ctx 7% · work/demo", undefined, {
    model: "opus",
    effort: "high",
    mode: "normal",
    bypass: false,
    advisor: "haiku",
  });
  await show(page, talk, { panel: 700 });
  assert.equal(await count(page, DETAILS), 1);
  assert.equal(await page.eval(DETAILS_OPEN), false);
  assert.deepEqual(await all(page, ".pd-session > *", "el.textContent"), [
    "Opus 5.5",
    "main",
    "Context 7%",
  ]);
  await page.click(DETAILS);
  await page.until(DETAILS_OPEN);
  assert.deepEqual(await details(), ["Advisor", "haiku", "Effort", "high", "Folder", "work/demo"]);
  const box = await rect(page, PANEL_OF_DETAILS);
  assert.ok(box.top >= (await rect(page, DETAILS)).bottom, "under its icon");
  assert.equal(await page.style(PANEL_OF_DETAILS, "user-select"), "text");
  // Terms are the muted text and not bold (decision 16).
  assert.equal(
    await page.style(`${PANEL_OF_DETAILS} dt`, "color"),
    await computed(page, "color", "var(--color-muted)"),
  );
  assert.equal(await page.style(`${PANEL_OF_DETAILS} dt`, "font-weight"), "400");
  await page.press("Escape");
  await page.until(`!(${DETAILS_OPEN})`);
  assert.equal(await page.eval("globalThis.__parts.escaped"), 0, "the Escape was the list's own");
  await page.eval(`void document.querySelector('${DETAILS}').focus()`);
  await key(page, "Enter");
  await page.until(DETAILS_OPEN);
  await key(page, "Enter");
  await page.until(`!(${DETAILS_OPEN})`);
  assert.deepEqual(await problems(page), []);
});

test("with nothing for them the session details have no button, and a row left empty is no row", async () => {
  const talk = new Talk();
  await show(page, talk);
  assert.equal(await count(page, DETAILS), 0, "no session line");
  let from = talk.views.length;
  turnEnd(talk, "Sonnet · ctx 7%");
  await more(page, talk, from, has(".pd-session"));
  assert.equal(await count(page, DETAILS), 0, "nothing of the line moves");
  from = talk.views.length;
  turnEnd(talk, "effort high");
  await more(page, talk, from, has(DETAILS));
  assert.equal(await count(page, ".pd-session"), 0, "the effort alone leaves no row");
  assert.deepEqual(await details(), ["Effort", "high"]);
});

// MARK: the session's data

test("the session's data stand in the bot's order without its folder, each in its own way, the context and the tokens at the right", async () => {
  const talk = new Talk();
  turnEnd(
    talk,
    "⚡ bypass permissions on · Opus 5.5 · main (+12,-3) · ctx 50% · 457.4k tokens · demo",
  );
  await show(page, talk, { panel: 700 });
  assert.deepEqual(await all(page, ".pd-session > *", "el.textContent"), [
    "⚡ bypass permissions on",
    "Opus 5.5",
    "main +12 −3",
    "Context 50%",
    "457.4k tokens",
  ]);
  const colour = (value: string) => computed(page, "color", `var(--color-${value})`);
  assert.equal(await page.style(".pd-session", "font-size"), "12px");
  assert.equal(await page.style(".pd-session", "color"), await colour("muted"));
  for (const strong of [".pd-session-model", ".pd-session-tokens"]) {
    assert.equal(await page.style(strong, "font-weight"), "600", strong);
    assert.equal(await page.style(strong, "color"), await colour("text"), strong);
  }
  assert.match(await page.style(".pd-session-branch", "font-family"), /JetBrains Mono/);
  assert.equal(await page.style(".pd-session-added", "color"), await colour("add-text"));
  assert.equal(await page.style(".pd-session-removed", "color"), await colour("del-text"));
  assert.equal(
    await page.eval("document.querySelector('.pd-session-context').getAttribute('aria-label')"),
    "50 percent of context used",
  );
  assert.equal((await rect(page, ".pd-session-bar")).width, 48);
  assert.equal((await rect(page, ".pd-session-fill")).width, 24);
  assert.equal(
    await page.eval("document.querySelector('.pd-session').title"),
    "⚡ bypass permissions on · Opus 5.5 · main (+12,-3) · ctx 50% · 457.4k tokens",
    "the folder the bot wrote last is in no part and not in the tooltip",
  );
  const row = await rect(page, ".pd-session");
  assert.equal(row.height, 34, "the row's 28 and 6 more under its line");
  const last = await rect(page, ".pd-session > :last-child");
  assert.ok(Math.abs(row.bottom - last.bottom - 12) < 1, "12 points under the data line");
  const padding = Number.parseFloat(await page.style(".pd-session", "padding-right"));
  assert.ok(Math.abs(row.right - padding - last.right) < 1, "the right side reaches the end");
  const [branch, context] = [
    await rect(page, ".pd-session-branch"),
    await rect(page, ".pd-session-context"),
  ];
  assert.ok(context.left - branch.right > 30, "the context is set apart");
  assert.deepEqual(await problems(page), []);
});

test("the context's bar keeps a dot at nothing and stops at full", async () => {
  const talk = new Talk();
  await show(page, talk);
  assert.equal(await count(page, ".pd-session"), 0, "no session line, no row");
  for (const [percent, width] of [
    [0, 4],
    [-5, 4],
    [100, 48],
    [250, 48],
  ] as const) {
    const from = talk.views.length;
    turnEnd(talk, `Sonnet · ctx ${percent}%`);
    await more(
      page,
      talk,
      from,
      `document.querySelector('.pd-session-context')?.textContent === 'Context ${percent}%'`,
    );
    assert.equal((await rect(page, ".pd-session-fill")).width, width, `${percent}%`);
  }
});

test("the advisor of the thread's settings is in the session details once, not on the row, and none for a thread set to Off", async () => {
  const settings = (advisor?: string) => ({
    model: "opus",
    effort: "low",
    mode: "normal",
    bypass: false,
    ...(advisor !== undefined && { advisor }),
  });
  const talk = new Talk();
  turnEnd(talk, "Opus 5.5 · advisor Haiku 5.5 · effort low · ctx 7%", undefined, settings("haiku"));
  await show(page, talk, { panel: 700 });
  await tell(page, {
    is: "profile",
    value: {
      do: "profile",
      bot: filled(BOT, 32),
      profile: { name: "mini", models: [{ value: "haiku", name: "Haiku 5.5" }] },
    } as unknown as Json,
  });
  const facts = () => all(page, ".pd-session > *", "el.textContent");
  await page.until(
    `document.querySelector('${PANEL_OF_DETAILS}')?.textContent.includes('Haiku 5.5') === true`,
  );
  assert.deepEqual(await facts(), ["Opus 5.5", "Context 7%"]);
  assert.deepEqual(await details(), ["Advisor", "Haiku 5.5", "Effort", "low"]);
  assert.equal(
    await page.eval("document.querySelector('.pd-session').title"),
    "Opus 5.5 · ctx 7%",
    "the tooltip says the row",
  );
  // A newer message sets the thread to Off: its text names no advisor, and an older bot's text that still did would not draw one.
  const from = talk.views.length;
  turnEnd(talk, "Opus 5.5 · advisor Haiku 5.5 · effort low", undefined, settings());
  await more(
    page,
    talk,
    from,
    `document.querySelector('${PANEL_OF_DETAILS}').textContent.includes('Advisor') === false`,
  );
  assert.deepEqual(await facts(), ["Opus 5.5"]);
  assert.deepEqual(await details(), ["Effort", "low"]);
  assert.deepEqual(await problems(page), []);
});

test("the mode mark is the one of the thread's newest settings, whatever the session's line says (#514)", async () => {
  const settings = (mode: string) => ({
    model: "opus",
    effort: "low",
    mode,
    bypass: mode === "bypass",
  });
  const talk = new Talk();
  turnEnd(talk, "⏸ plan mode on · Opus 5.5 · effort low", undefined, settings("plan"));
  await show(page, talk, { panel: 700 });
  const facts = () => all(page, ".pd-session > *", "el.textContent");
  assert.deepEqual(await facts(), ["⏸ plan mode on", "Opus 5.5"]);
  assert.deepEqual(await details(), ["Effort", "low"]);
  // The values stand out as the model does, the mark too.
  for (const value of [".pd-session-mark", ".pd-session-model"])
    assert.equal(await page.style(value, "font-weight"), "600", value);
  // The line on a plan mode that ended carries settings and no session line: the last turn's line stays.
  const tells = async (mode: string, done: string) => {
    const from = talk.views.length;
    talk.put(
      1,
      BOT,
      { say: "tell", markdown: "Plan mode is off in this session.", settings: settings(mode) },
      { inThread: true },
    );
    await more(page, talk, from, done);
  };
  const first = "document.querySelector('.pd-session > :first-child')?.textContent";
  await tells("normal", `${first} === 'Opus 5.5'`);
  assert.deepEqual(await facts(), ["Opus 5.5"]);
  assert.equal(await page.eval("document.querySelector('.pd-session').title"), "Opus 5.5");
  await tells("bypass", `${first} === '⚡ bypass permissions on'`);
  assert.deepEqual(await facts(), ["⚡ bypass permissions on", "Opus 5.5"]);
  assert.deepEqual(await problems(page), []);
});

test("the head names the mode in force of a Default thread and both marks of a plan with bypass after it (#328)", async () => {
  const settings = (mode: string, bypass: boolean, runs?: string) => ({
    model: "opus",
    effort: "low",
    mode,
    bypass,
    ...(runs !== undefined && { runs }),
  });
  const talk = new Talk();
  turnEnd(talk, "Opus 5.5 · effort low", undefined, settings("normal", false, "auto mode on"));
  await show(page, talk, { panel: 700 });
  const facts = () => all(page, ".pd-session > *", "el.textContent");
  assert.deepEqual(await facts(), ["auto mode on", "Opus 5.5"]);
  const tells = async (said: object, done: string) => {
    const from = talk.views.length;
    talk.put(1, BOT, { say: "tell", markdown: "ok", settings: said }, { inThread: true });
    await more(page, talk, from, done);
  };
  const first = "document.querySelector('.pd-session > :first-child')?.textContent";
  await tells(
    settings("plan", true, "plan"),
    `${first} === '⏸ plan mode on, then ⚡ bypass permissions on'`,
  );
  assert.deepEqual(await facts(), ["⏸ plan mode on, then ⚡ bypass permissions on", "Opus 5.5"]);
  await tells(settings("normal", false), `${first} === 'Opus 5.5'`);
  assert.deepEqual(await facts(), ["Opus 5.5"], "a bot that names none draws none");
  assert.deepEqual(await problems(page), []);
});

test("a work's end newer than the thread's settings draws its own line's mode mark (#514)", async () => {
  const settings = { model: "opus", effort: "low", mode: "normal", bypass: false };
  const tells = (talk: Talk, mode: string) =>
    talk.put(
      1,
      BOT,
      {
        say: "tell",
        markdown: "Plan mode is off in this session.",
        settings: { ...settings, mode },
      },
      { inThread: true },
    );
  const talk = new Talk();
  turnEnd(talk, "⏸ plan mode on · Opus 5.5 · effort low", undefined, { ...settings, mode: "plan" });
  tells(talk, "normal");
  await show(page, talk, { panel: 700 });
  const facts = () => all(page, ".pd-session > *", "el.textContent");
  const first = "document.querySelector('.pd-session > :first-child')?.textContent";
  assert.deepEqual(await facts(), ["Opus 5.5"]);
  // A session that cannot name its model writes its line and no settings.
  let from = talk.views.length;
  turnEnd(talk, "⚡ bypass permissions on · effort high");
  await more(page, talk, from, `${first} === '⚡ bypass permissions on'`);
  assert.deepEqual(await facts(), ["⚡ bypass permissions on"]);
  assert.deepEqual(await details(), ["Effort", "high"]);
  from = talk.views.length;
  tells(talk, "plan");
  await more(page, talk, from, `${first} === '⏸ plan mode on'`);
  // Settings newer than the line say the model and the effort too: those are the ones in force now.
  assert.deepEqual(await facts(), ["⏸ plan mode on", "opus"]);
  assert.deepEqual(await details(), ["Effort", "low"]);
  assert.deepEqual(await problems(page), []);
});

test("a thread in plan mode with no session line yet draws the mark, and the model and effort of its settings", async () => {
  const talk = new Talk();
  talk.put(
    1,
    BOT,
    {
      say: "tell",
      markdown: "Plan mode is on.",
      settings: { model: "opus", effort: "low", mode: "plan", bypass: false },
    },
    { inThread: true },
  );
  await show(page, talk, { panel: 700 });
  assert.deepEqual(await all(page, ".pd-session > *", "el.textContent"), [
    "⏸ plan mode on",
    "opus",
  ]);
  assert.deepEqual(await details(), ["Effort", "low"]);
});

test("a narrow panel cuts the branch first, on one line", async () => {
  const talk = new Talk();
  turnEnd(
    talk,
    `Sonnet · feature/${"a-long-branch-name-".repeat(6)} (+1,-2) · ctx 7% · 12k tokens`,
  );
  await show(page, talk, { panel: 360 });
  assert.ok(
    await page.eval(
      "(() => { const el = document.querySelector('.pd-session-branch'); return el.scrollWidth > el.clientWidth; })()",
    ),
    "the branch is cut",
  );
  for (const whole of [".pd-session-model", ".pd-session-context", ".pd-session-tokens"])
    assert.ok(
      await page.eval(
        `(() => { const el = document.querySelector('${whole}'); return el.scrollWidth <= el.clientWidth + 1; })()`,
      ),
      `${whole} is whole`,
    );
  assert.equal((await rect(page, ".pd-session")).height, 34);
  assert.ok(
    (await rect(page, ".pd-session-tokens")).right <= (await rect(page, "#pd-panel")).right,
  );
});

test("an account with no plan has the session's cost after its line, once the profile is read", async () => {
  const talk = new Talk();
  turnEnd(talk, "Sonnet", 1.84);
  await show(page, talk);
  const said = () => all<string>(page, ".pd-session > *", "el.textContent");
  assert.deepEqual(await said(), ["Sonnet"], "a profile not read yet");
  await tell(page, profile("mini"));
  await page.until("document.querySelector('.pd-session').title.includes('API')");
  assert.deepEqual(await said(), ["Sonnet", "API", "$1.84 this session"]);
  await tell(page, profile("mini", { name: "a@example.com", plan: "Claude Max" }));
  await page.until("!document.querySelector('.pd-session').title.includes('API')");
});

test("a title and a session line of markup are text", async () => {
  const talk = new Talk();
  talk.say("title", HOSTILE);
  turnEnd(talk, `${HOSTILE} · ${HOSTILE} (+1,-2) · ${HOSTILE} tokens`);
  await show(page, talk);
  assert.equal(await count(page, ".pd-thread-head :is(img, script, iframe, a)"), 0);
  assert.equal(await handlers(page), 0);
  assert.deepEqual(await page.eval("globalThis.__hits"), []);
  assert.deepEqual(await problems(page), []);
});

test("a change in another thread renders nothing in the head or the activity row", async () => {
  const talk = new Talk();
  talk.line("Agent: look", { task: true, status: "in_progress" });
  await show(page, talk);
  await frames(page);
  await page.eval("void (globalThis.__renders.length = 0)");
  const from = talk.views.length;
  talk.prompted("another thread");
  talk.said("a word between people", ALICE);
  await more(page, talk, from, "true");
  await frames(page);
  assert.deepEqual(await page.eval("globalThis.__renders"), []);
});

// MARK: the thread's fields (thread fields design 7)

/** A field message of the bot's in the thread, tagged with its slot as the link tags it. */
const field = (talk: Talk, slot: "title" | "settings" | "work", content: object) =>
  talk.put(11, BOT, content, {
    inThread: true,
    re: [BOT, 0xf0],
    field: { slot, senderKind: "bot" },
  });

test("the head draws the thread's slots over the bot's messages, and the mode mark of the newer of its work and settings slots", async () => {
  const talk = new Talk();
  talk.say("title", "From the text");
  turnEnd(talk, "⏸ plan mode on · Haiku 5.5 · effort low", 0.5, {
    model: "haiku",
    effort: "low",
    mode: "plan",
    bypass: false,
  });
  field(talk, "title", { title: "From the field" });
  field(talk, "work", {
    session: "Opus 5.5 · effort high · ctx 34%",
    usage: { at: 2, cost: 1.84 },
  });
  field(talk, "settings", {
    settings: { model: "opus", effort: "high", mode: "bypass", bypass: true, advisor: "haiku" },
  });
  // The bot's own messages after the slots, as an app that does not know them reads them: the slots stand.
  talk.say("title", "A newer text");
  turnEnd(talk, "Sonnet · effort max", 9, {
    model: "sonnet",
    effort: "max",
    mode: "normal",
    bypass: false,
  });
  await show(page, talk, { panel: 700 });
  await tell(page, profile("mini"));
  await page.until("document.querySelector('.pd-session').title.includes('API')");
  const facts = () => all<string>(page, ".pd-session > *", "el.textContent");
  assert.deepEqual(await texts(page, ".pd-thread-title"), ["From the field"]);
  assert.deepEqual(await facts(), [
    "⚡ bypass permissions on",
    "Opus 5.5",
    "Context 34%",
    "API",
    "$1.84 this session",
  ]);
  assert.deepEqual(await details(), ["Advisor", "haiku", "Effort", "high"]);
  // A newer work slot: its line is newer than the settings, so its own mark stands, and the slot is whole: no cost.
  const first = "document.querySelector('.pd-session > :first-child')?.textContent";
  let from = talk.views.length;
  field(talk, "work", { session: "⏸ plan mode on · Opus 5.5 · effort high" });
  await more(page, talk, from, `${first} === '⏸ plan mode on'`);
  assert.deepEqual(await facts(), ["⏸ plan mode on", "Opus 5.5"]);
  assert.deepEqual(await details(), ["Advisor", "haiku", "Effort", "high"]);
  // A newer settings slot: its mode is the mark again.
  from = talk.views.length;
  field(talk, "settings", {
    settings: { model: "opus", effort: "high", mode: "normal", bypass: false },
  });
  await more(page, talk, from, `${first} === 'Opus 5.5'`);
  assert.deepEqual(await facts(), ["Opus 5.5"]);
  assert.deepEqual(await details(), ["Effort", "high"]);
  assert.deepEqual(await problems(page), []);
});
