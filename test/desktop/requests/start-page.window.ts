/**
 * The message window in a real window (new thread window design, section 4): what it draws from the channel's defaults, Return as
 * Send wherever the focus is (a repeated Return sends nothing, and none leaves a click or a native submit behind), and
 * Escape, Cancel and the traffic lights as Cancel. The host is the product's router for a form window bound to its channel, so a call it
 * refuses fails here.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Content, Events, Json, Prefs } from "../../../app/host-interface.ts";
import { ReplayLog } from "../../../app/link/replay-log.ts";
import { ADVISOR_HINT } from "../../../app/pages/requests/setup/model.ts";
import { filled, hexOf, messageView } from "../reading/fixtures.ts";
import { problems } from "../window/components.ts";
import { type KeyEvent, literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { waitFor } from "../window/wait.ts";
import { ALICE, CHANNEL_ID, devices, KNOWN, MINI, MINI_ID, MODELS } from "./setup-rig.ts";

const PREFS: Prefs = {
  appearance: "Light",
  githubPanel: false,
  menuBarItem: true,
  notifications: true,
  notifyWaiting: true,
  notifyDone: true,
  notifyUpdates: true,
  askBeside: true,
  columns: {},
};
const FOLDER = "/srv/code/work/api";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.resize(600, 700);
});
after(() => page.close());

interface Channel {
  /** The channel's defaults for the bot; none when the bot reported none. */
  defaults?: object | false;
  /** The bot's state is not in the reading at all: no folder either. */
  nothing?: boolean;
}

/** What `link:sync` says of the channel, by the link's own replay log. */
function replay(channel: Channel): Events["link:reading"][] {
  const log = new ReplayLog();
  const profile = { name: "mini", models: MODELS, root: "/srv/code", folders: [], start: true };
  log.take({
    is: "profile",
    value: { do: "profile", bot: filled(MINI, 32), profile } as unknown as Json,
  });
  if (!channel.nothing)
    log.take({
      is: "delivered",
      views: [
        messageView({
          kind: 8,
          sender: MINI,
          name: 1,
          position: 1,
          text: {
            folder: FOLDER,
            state: "usable",
            defaults: channel.defaults === false ? undefined : (channel.defaults ?? KNOWN),
            working: [],
            unbound: false,
          },
        }),
      ] as unknown as Json[],
    });
  return log.replay();
}

/** The message window of mini, with what the link says of the channel once it asked. */
async function open(
  channel: Channel = {},
  more: { sendStart?: unknown; present?: string[] } = {},
): Promise<void> {
  const content: Content = {
    kind: "form",
    form: { is: "start", channel: CHANNEL_ID, bot: MINI_ID },
  };
  await page.load(
    "form.html",
    {
      windowContent: content,
      closeWindow: undefined,
      fitWindow: undefined,
      sync: undefined,
      prefs: PREFS,
      sendStart: (more.sendStart ?? { is: "sent" }) as never,
    },
    { kind: "form", content },
  );
  await page.until("document.querySelector('.pd-form-actions button')");
  await page.emit("link:devices", devices());
  await page.emit("link:channels", { outboxes: {}, undelivered: {}, faulted: [], unreadable: [] });
  await page.emit("link:light", "connected");
  await page.emit("link:present", more.present ?? [MINI_ID]);
  for (const event of replay(channel)) await page.emit("link:reading", event);
  await page.until("document.querySelector('.pd-setup-help')?.textContent");
}

const asked = async (method: string) =>
  (await page.calls()).filter((call) => call.method === method).map((call) => call.argument);
const text = (selector: string) => page.text(selector);
const button = (label: string) =>
  `[...document.querySelectorAll('.pd-form-actions button')].find((b) => b.textContent === ${literal(label)})`;
const value = (n: number) =>
  page.eval<string>(`document.querySelectorAll('select')[${n}].selectedOptions[0].textContent`);
const checked = () =>
  page.eval<string[]>(
    "[...document.querySelectorAll('input[type=radio]:checked')].map((e) => e.value)",
  );
const sends = (times: number) =>
  waitFor(`${times} sends`, async () => (await asked("sendStart")).length >= times);
const closes = async () => (await asked("closeWindow")).length;
const says = (expression: string, expected: unknown) =>
  page.until(`(${expression}) === ${literal(expected)}`);
const RETURN: KeyEvent[] = [
  { type: "keyDown", keyCode: "Return" },
  { type: "char", keyCode: "\r" },
  { type: "keyUp", keyCode: "Return" },
];
const HELD_RETURN: KeyEvent[] = [
  { type: "keyDown", keyCode: "Return" },
  { type: "char", keyCode: "\r" },
  { type: "keyDown", keyCode: "Return", modifiers: ["isAutoRepeat"] },
  { type: "char", keyCode: "\r", modifiers: ["isAutoRepeat"] },
  { type: "keyUp", keyCode: "Return" },
];
/** Counts the form's native submits from now on. */
const watchSubmits = () =>
  page.eval(
    "(() => { window.__submits = 0; document.addEventListener('submit', () => { window.__submits++; }); })()",
  );
const submits = () => page.eval<number>("window.__submits");

test("it draws the bot and the channel's defaults, with Cancel and Send, and no button has the focus", async () => {
  await open({ defaults: { ...KNOWN, advisor: "haiku" } });
  assert.equal(await page.eval("document.title"), "Send Message");
  assert.equal(await text("h1 > span:last-child"), "Send to mini");
  assert.equal(await text(".pd-setup-title"), "Send with");
  assert.equal(await value(0), "Opus 5.5");
  assert.equal(await value(1), "high");
  assert.equal(await value(2), "Haiku");
  assert.equal(await text(".pd-setup-hint"), ADVISOR_HINT);
  assert.deepEqual(await checked(), ["default", "off"]);
  assert.equal(
    await text(".pd-setup-help"),
    "The bot uses the permission mode your Claude Code settings give on its Mac. In auto mode, most actions run without asking.",
  );
  assert.equal(await text(".pd-form-note"), "The channel's defaults stay.");
  assert.deepEqual(
    await page.eval<string[]>(
      "[...document.querySelectorAll('.pd-form-actions button')].map((b) => b.textContent)",
    ),
    ["Cancel", "Send"],
  );
  assert.equal(await page.eval(`${button("Send")}.disabled`), false);
  assert.equal(await page.eval("document.activeElement === document.body"), true, "no focus yet");
  await waitFor("the window to follow the page", async () => (await asked("fitWindow")).length > 0);
  assert.deepEqual(await asked("sendStart"), []);
  assert.deepEqual(await problems(page), []);
});

test("Return sends the five values as they were opened with, and nothing leaves the window by itself", async () => {
  await open();
  await watchSubmits();
  await page.keys(RETURN);
  await sends(1);
  assert.deepEqual(await asked("sendStart"), [{ choice: KNOWN }]);
  assert.equal(await submits(), 0, "no native submit");
  assert.equal(await closes(), 0, "main closes the window of a message that went");
});

test("a picked model, effort, advisor, Mode and Bypass go with Return, plan with bypass as the wire has it", async () => {
  await open();
  await page.eval(
    `(() => { for (const [i, v] of [[0, 'haiku'], [2, 'opus']]) { const s = document.querySelectorAll('select')[i]; s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); } })()`,
  );
  await page.click('input[name="plan"][value="plan"]');
  await page.click('input[name="bypass"][value="on"]');
  assert.equal(await value(0), "Haiku");
  assert.equal(await value(1), "Not for this model");
  assert.equal(
    await text(".pd-setup-help"),
    "The bot proposes a plan first. Once you approve it, it works without asking.",
  );
  await page.keys(RETURN);
  await sends(1);
  assert.deepEqual(await asked("sendStart"), [
    { choice: { model: "haiku", effort: "default", mode: "bypass", plan: true, advisor: "opus" } },
  ]);
});

test("Return sends once wherever the focus is: a held Return sends once, one on a radio or a button leaves no click or submit", async () => {
  await open();
  await watchSubmits();
  await page.keys(HELD_RETURN);
  await sends(1);
  assert.equal((await asked("sendStart")).length, 1);
  await open();
  await watchSubmits();
  await page.click('input[name="plan"][value="plan"]');
  assert.equal(await page.eval("document.activeElement.type"), "radio");
  await page.keys(RETURN);
  await sends(1);
  assert.deepEqual(await checked(), ["plan", "off"], "Return does not toggle the radio");
  assert.equal(await submits(), 0, "a Return on a radio is no native submit");
  await open();
  await watchSubmits();
  await page.eval(`${button("Cancel")}.focus()`);
  await page.keys(RETURN);
  await sends(1);
  assert.equal(await closes(), 0, "a Return on Cancel is Send's, not Cancel's click");
  assert.equal(await submits(), 0);
});

test("a Return that arrives repeated into the new window sends nothing: the key was down before the window", async () => {
  await open();
  await page.keys([
    { type: "keyDown", keyCode: "Return", modifiers: ["isAutoRepeat"] },
    { type: "char", keyCode: "\r", modifiers: ["isAutoRepeat"] },
    { type: "keyUp", keyCode: "Return" },
  ]);
  await page.eval("new Promise((done) => setTimeout(done, 50))");
  assert.deepEqual(await asked("sendStart"), []);
});

test("a Return on a focused picker that is closed is Send's, and changes nothing of the picker", async () => {
  await open();
  await watchSubmits();
  await page.eval("document.querySelectorAll('select')[0].focus()");
  assert.equal(await page.eval("document.activeElement.tagName"), "SELECT");
  await page.keys(RETURN);
  await sends(1);
  assert.equal(await value(0), "Opus 5.5", "the picker keeps its value");
  assert.equal(await submits(), 0);
});

test("Escape and Cancel close the window and send nothing; the traffic lights are the window's own", async () => {
  await open();
  await page.press("Escape");
  await waitFor("the window to close", async () => (await closes()) === 1);
  await open();
  await page.click(".pd-form-actions button:nth-of-type(1)");
  await waitFor("the window to close", async () => (await closes()) === 1);
  assert.deepEqual(await asked("sendStart"), []);
});

test("a bot that reported no defaults: the pickers are off with the line, and Send sends no choice", async () => {
  await open({ defaults: false });
  await says(
    "document.querySelector('.pd-setup-help')?.textContent",
    "mini has not reported this channel's defaults yet: the message is sent with them.",
  );
  assert.equal(await page.eval("document.querySelector('select').disabled"), true);
  assert.equal(await page.eval("document.querySelector('input[type=radio]').disabled"), true);
  await page.keys(RETURN);
  await sends(1);
  assert.deepEqual(await asked("sendStart"), [{}]);
});

test("an offline bot has its line and Send stays on", async () => {
  await open({}, { present: [] });
  await says(
    "document.querySelector('.pd-setup-subtitle')?.textContent",
    "mini is offline: the message is sent when it is back.",
  );
  assert.equal(await page.eval(`${button("Send")}.disabled`), false);
});

test("a message that no longer mentions the bot, or no message, leaves the window with the words", async () => {
  await open({}, { sendStart: { is: "no-mention" } });
  await page.keys(RETURN);
  await says(
    "document.querySelector('.pd-form-problem')?.textContent",
    "The message no longer mentions mini.",
  );
  await page.set({ sendStart: { is: "no-message" } });
  await page.click(".pd-form-actions button:nth-of-type(2)");
  await says(
    "document.querySelector('.pd-form-problem')?.textContent",
    "There is no message to send.",
  );
  await page.set({ sendStart: { is: "refused", line: "This message is too long to send." } });
  await page.click(".pd-form-actions button:nth-of-type(2)");
  await says(
    "document.querySelector('.pd-form-problem')?.textContent",
    "This message is too long to send.",
  );
  assert.equal(await closes(), 0);
  assert.equal(await page.eval(`${button("Send")}.disabled`), false, "it can be tried again");
});

test("a click on Send sends too", async () => {
  await open();
  await page.click(".pd-form-actions button:nth-of-type(2)");
  await sends(1);
  assert.deepEqual(await asked("sendStart"), [{ choice: KNOWN }]);
});

test("the first window of a bot whose device is gone cannot send", async () => {
  await open();
  const gone = devices();
  await page.emit("link:devices", {
    ...gone,
    rows: gone.rows.filter((r) => r.id !== hexOf(MINI, 32)),
  });
  await says(`${button("Send")}.disabled`, true);
  await page.keys(RETURN);
  await page.eval("new Promise((done) => setTimeout(done, 50))");
  assert.deepEqual(await asked("sendStart"), []);
  assert.equal(ALICE, 1);
});
