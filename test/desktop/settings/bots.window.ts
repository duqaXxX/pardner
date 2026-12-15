/**
 * The Bots pane in a real window (P9 design 4.5): a row for each
 * active bot with its light, its account and usage, `Edit…` and `Remove`, and the add and remove pages
 * it shares with Devices.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { DevicesState, Events, Json } from "../../../desktop/host-interface.ts";
import { problems } from "../window/components.ts";
import { openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import {
  BOT,
  body,
  button,
  devices,
  id,
  key,
  off,
  row,
  STUDIO,
  shown,
  THIS,
} from "./devices-page.ts";
import { asked, called, shows, texts } from "./settings-page.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

const bytes = (byte: number) => new Uint8Array(32).fill(byte);
const reading = (event: Events["link:reading"]) => page.emit("link:reading", event);
const profile = (byte: number, name: string, more: Record<string, unknown> = {}) =>
  reading({
    is: "profile",
    value: {
      do: "profile",
      bot: bytes(byte),
      profile: { name, models: [], ...more },
    } as unknown as Json,
  });
const usage = (byte: number, said: Record<string, number>) =>
  reading({
    is: "usage",
    value: {
      do: "usage",
      bot: bytes(byte),
      usage: { at: 1, session: null, week: null, ...said },
    } as unknown as Json,
  });

const NO_BOT = devices({ rows: [STUDIO, THIS] });
/** The lines of every bot's row, from its name down. */
const rows = () =>
  texts(
    page,
    ".pd-devices-bot :is(.pd-devices-title, .pd-devices-info > p, .pd-devices-facts > p)",
  );
const bot = () => page.until("document.querySelector('.pd-devices-bot')");
const light = () =>
  page.eval<string | null>("document.querySelector('.pd-devices-light')?.ariaLabel ?? null");

/** The pane with the bot 2 listed and its profile told. */
async function listed(list: DevicesState = devices()): Promise<void> {
  await shown(page, "Bots", list);
  await profile(2, "mini", { account: { name: "a@example.com", plan: "Claude Max" } });
  await bot();
}

test("with no bot the pane says so, and before the log is read that it is reading", async () => {
  await shown(page, "Bots", { ...NO_BOT, rows: [] });
  await body(page, "Reading your devices…");
  assert.equal(await off(page, "Add a bot"), true);
  await page.emit("link:devices", NO_BOT);
  await body(page, "No bots yet. Add one with Add a bot.");
  assert.equal(await off(page, "Add a bot"), false);
  assert.equal(
    await page.eval("document.querySelector('.pd-settings-note').textContent"),
    "To add a bot, run pardner setup on its machine and paste the pairing string it prints into Add a bot.",
  );
  assert.equal(
    await page.eval("document.querySelector('.pd-devices-command').textContent"),
    "pardner setup",
  );
});

test("before the log is read the bots are those whose profile is held, with no light, facts or buttons", async () => {
  await shown(page, "Bots", {
    ...devices(),
    rows: [],
    notes: { [id(2)]: { description: "In the study" } },
  });
  await profile(2, "mini");
  await bot();
  assert.deepEqual(await rows(), ["mini", "In the study"]);
  assert.equal(await light(), null);
  assert.deepEqual(await texts(page, ".pd-devices-bot button"), []);
});

test("a row gives the bot's names, account, usage, description and facts", async () => {
  await listed(devices({ notes: { [id(2)]: { name: "Study", description: "In the study" } } }));
  await usage(2, {
    session: { percent: 40, resetsAt: Date.now() + 2 * 3_600_000 + 60_000 },
    week: { percent: 24, resetsAt: null },
  } as unknown as Record<string, number>);
  await body(page, "Claude Max · 5h 40% ↻ 2h · 7d 24%");
  assert.deepEqual(await rows(), [
    "Study",
    "mini",
    "a@example.com",
    "Claude Max · 5h 40% ↻ 2h · 7d 24%",
    "In the study",
    BOT.shortForm,
    "added by “Desk”, position 2",
  ]);
  assert.deepEqual(await texts(page, ".pd-devices-bot button"), ["Edit…", "Remove"]);
  assert.deepEqual(await problems(page), []);
});

test("a bot with no valid login reads Not signed in after its plan, in place of the windows", async () => {
  await shown(page, "Bots", devices());
  await profile(2, "mini", {
    account: { name: "a@example.com", plan: "Claude Max", login: "signed-out" },
  });
  await bot();
  await usage(2, { session: { percent: 40, resetsAt: null } } as unknown as Record<string, number>);
  await body(page, "Claude Max · Not signed in");
  assert.ok(!(await rows()).some((line) => line.includes("5h")));
});

test("a long name, account and description stay inside the pane", async () => {
  const long = "a".repeat(300);
  await shown(page, "Bots", devices({ notes: { [id(2)]: { name: long, description: long } } }));
  await profile(2, long, { account: { name: `${long}@example.com`, plan: long } });
  await body(page, `${long}@example.com`);
  assert.equal(
    await page.eval(
      "(() => { const pane = document.querySelector('.pd-pane-body'); return pane.scrollWidth <= pane.clientWidth; })()",
    ),
    true,
  );
});

test("a bot with no profile is not seen yet, and its label is a claim in quotes", async () => {
  await shown(page, "Bots");
  await bot();
  assert.deepEqual(await rows(), [
    "“Helper”",
    "Not seen yet",
    BOT.shortForm,
    "added by “Desk”, position 2",
  ]);
});

test("an account with no plan that wrote a cost reads API", async () => {
  await shown(page, "Bots");
  await profile(2, "mini");
  await usage(2, { cost: 2 });
  await body(page, "API");
  assert.deepEqual((await rows()).slice(0, 2), ["mini", "API"]);
});

test("the bots stand by the name each shows, and a removed one is not listed", async () => {
  await shown(
    page,
    "Bots",
    devices({
      rows: [
        row(6, { kind: "bot", label: "Zed" }),
        row(7, { kind: "bot", label: "Gone", active: false }),
        row(8, { kind: "bot", label: "bot10" }),
        row(9, { kind: "bot", label: "bot2" }),
        THIS,
      ],
    }),
  );
  await bot();
  assert.deepEqual(await texts(page, ".pd-devices-bot .pd-devices-title"), [
    "“bot2”",
    "“bot10”",
    "“Zed”",
  ]);
});

test("the dot on a bot's mark follows the link's light and what the relay says is connected", async () => {
  await listed();
  assert.equal(await light(), "Unknown");
  await page.emit("link:light", "connected");
  await page.emit("link:present", [id(2)]);
  await page.until("document.querySelector('.pd-devices-light').ariaLabel === 'Online'");
  const online = await page.style(".pd-devices-light", "background-color");
  await page.emit("link:present", []);
  await page.until("document.querySelector('.pd-devices-light').ariaLabel === 'Offline'");
  assert.notEqual(await page.style(".pd-devices-light", "background-color"), online);
  await page.emit("link:light", "reconnecting");
  await page.until("document.querySelector('.pd-devices-light').ariaLabel === 'Unknown'");
});

test("Edit… opens the bot's form", async () => {
  await listed();
  await button(page, "Edit mini");
  await called(page, "openWindow");
  assert.deepEqual(await asked(page, "openWindow"), [
    { content: { kind: "form", form: { is: "edit-bot", bot: id(2) } } },
  ]);
});

test("Remove opens the same confirmation as Devices, with the bot ticked", async () => {
  await listed();
  await button(page, "Remove “mini”");
  await shows(page, "Remove devices");
  assert.deepEqual(
    await page.eval(
      "[...document.querySelectorAll('.pd-devices-choice input:checked')].map((i) => i.ariaLabel)",
    ),
    ["Remove “mini”"],
  );
  await button(page, "Back to the bots");
  await shows(page, "Bots");
  await button(page, "Remove “mini”");
  await key(page, "Enter");
  await shows(page, "Bots");
  assert.deepEqual(await asked(page, "confirmRemoval"), [{ chosen: [id(2)], clicked: id(2) }]);
});

test("a reset counts down each minute while the pane is open", async () => {
  await shown(page, "General");
  // The pane's minute, run by hand: the interval it starts is kept, and the clock moved past the reset.
  await page.eval(
    "(() => { globalThis.beats = []; globalThis.setInterval = (beat) => globalThis.beats.push(beat); })()",
  );
  await page.click("nav button:nth-of-type(5)");
  await profile(2, "mini", { account: { name: "a@example.com", plan: "Claude Max" } });
  await usage(2, {
    session: { percent: 40, resetsAt: Date.now() + 3_600_000 },
  } as unknown as Record<string, number>);
  await body(page, "5h 40% ↻");
  await page.eval(
    "(() => { const now = Date.now; Date.now = () => now() + 7_200_000; for (const beat of globalThis.beats) beat(); })()",
  );
  await body(page, "↻", false);
});

test("Add a bot opens the add page in the bot's words, and Devices keeps its list", async () => {
  await listed();
  await button(page, "Add a bot");
  await shows(page, "Add a bot");
  await body(
    page,
    "On the bot's machine, give these three values: pardner setup asks for them as RELAY_ADDRESS, RELAY_KEY and RELAY_OWNER.",
  );
  await body(
    page,
    "Run pardner setup on the bot's machine. It prints this string at its end. Paste it here.",
  );
  await page.click("nav button:nth-of-type(3)");
  await shows(page, "Devices");
  await page.click("nav button:nth-of-type(5)");
  await shows(page, "Add a bot");
  await page.press("Escape");
  await shows(page, "Bots");
  assert.deepEqual(await asked(page, "closeWindow"), []);
});
