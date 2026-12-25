/**
 * The Bots pane in a real window (P9 design 4.5): a card for each
 * active bot with its light, its account, usage and description, one line for each thing that needs attention, `Edit…` and `Remove`,
 * and the add and remove pages it shares with Devices.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { BotVersion, DevicesState, Events, Json } from "../../../app/host-interface.ts";
import { problems } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { body, button, devices, id, key, off, row, STUDIO, shown, THIS } from "./devices-page.ts";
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
/** The lines of every bot's card, from its name down. */
const rows = () => texts(page, ".pd-devices-bot :is(.pd-devices-title, .pd-devices-info > p)");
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

test("a card's name and description are shown, over this Mac's old copy, and a pending edit over them", async () => {
  await shown(page, "Bots", devices({ notes: { [id(2)]: { description: "Old line" } } }));
  await profile(2, "mini", { card: { name: "Rosie", description: "Card line" } });
  await bot();
  assert.deepEqual(await rows(), ["Rosie", "mini", "Card line"]);
  await page.emit("link:devices", devices({ cards: { [id(2)]: { description: "New line" } } }));
  await page.until("document.querySelector('.pd-devices-description').textContent === 'New line'");
});

const PLAN = "Claude Max · 5h 40% ↻ 2h · 7d 24%";
const DAY = 86_400_000;
const windows = () =>
  usage(2, {
    session: { percent: 40, resetsAt: Date.now() + 2 * 3_600_000 + 60_000 },
    week: { percent: 24, resetsAt: null },
  } as unknown as Record<string, number>);
const version = (more: Partial<BotVersion> = {}): BotVersion => ({
  bot: id(2),
  served: true,
  version: "0.17.0",
  phase: { kind: "idle" },
  relays: [],
  old: false,
  asking: false,
  ...more,
});
const tell = (...bots: BotVersion[]) => page.emit("versions:changed", { app: "0.9.0", bots });
const NOTED = devices({ notes: { [id(2)]: { name: "Study", description: "In the study" } } });

test("a bot with nothing to report shows four lines: its name, account, plan with usage and description", async () => {
  await listed(NOTED);
  await tell(version());
  await windows();
  await body(page, PLAN);
  // No version, identifier, adder or read time: they are in the Edit window.
  assert.deepEqual(await rows(), ["Study", "mini", "a@example.com", PLAN, "In the study"]);
  assert.deepEqual(await texts(page, ".pd-devices-bot button"), ["Edit…", "Remove"]);
  assert.deepEqual(await problems(page), []);
});

test("a bot with no description has its other three lines, and one that is a development copy has no version line", async () => {
  await listed();
  await tell(version({ build: "abc1234" }));
  await windows();
  await body(page, PLAN);
  assert.deepEqual(await rows(), ["mini", "a@example.com", PLAN]);
});

test("a bot with an update shows Update from and to under its four lines, and the button", async () => {
  await listed(NOTED);
  await windows();
  await tell(version({ newer: "0.18.0" }));
  await body(page, "Update 0.17.0 to 0.18.0");
  assert.deepEqual(await rows(), [
    "Study",
    "mini",
    "a@example.com",
    PLAN,
    "In the study",
    "Update 0.17.0 to 0.18.0",
  ]);
  assert.deepEqual(await texts(page, ".pd-devices-bot button"), ["Update", "Edit…", "Remove"]);
});

test("an Update that found work running asks on the bot's card, its Update button gone until it is answered", async () => {
  await listed(NOTED);
  await windows();
  const rows = [{ channel: id(7), thread: "t-1", title: "Fix", hold: "a turn is running" }];
  await tell(version({ newer: "0.18.0", question: { rows } }));
  await page.until("document.querySelector('[data-value=restart-question]')");
  assert.deepEqual(await texts(page, ".pd-devices-bot button"), [
    "Restart now",
    "Wait",
    "Cancel",
    "Edit…",
    "Remove",
  ]);
  assert.deepEqual(await problems(page), []);
});

test("the question names its bot by the card's own name, the pairing label of a bot not seen yet included", async () => {
  await shown(page, "Bots", devices());
  await windows();
  const rows = [{ channel: id(7), thread: "t-1", title: "Fix", hold: "a turn is running" }];
  await tell(version({ newer: "0.18.0", question: { rows } }));
  await page.until("document.querySelector('[data-value=restart-question]')");
  assert.deepEqual(
    await page.eval(
      "[...document.querySelectorAll('[data-value=restart-question] button')].map((b) => b.ariaLabel)",
    ),
    ["Restart now: “Helper”", "Wait: “Helper”", "Cancel: “Helper”"],
  );
});

test("a bot whose copy runs a relay says it in one short sentence, with the command as code", async () => {
  await listed(NOTED);
  await windows();
  const blocked =
    "This copy also runs a relay, and a relay is updated by hand. Run `pardner update` on this machine.";
  await tell(version({ blocked, blockedKind: "by-hand" }));
  await body(page, "Runs a relay: update it by hand with pardner update.");
  assert.deepEqual((await rows()).slice(5), [
    "Runs a relay: update it by hand with pardner update.",
  ]);
  assert.deepEqual(await texts(page, ".pd-devices-bot code"), ["pardner update"]);
  assert.ok(!(await rows()).some((line) => line.includes("also runs")));
});

test("a login line comes after the four lines: signed out shows the plan alone, and a login that ends says when", async () => {
  await listed(NOTED);
  await windows();
  const signedOut = (more: Record<string, unknown>) =>
    profile(2, "mini", { account: { name: "a@example.com", plan: "Claude Max", ...more } });
  await signedOut({ login: "signed-out" });
  await body(page, "Not signed in");
  assert.deepEqual(await rows(), [
    "Study",
    "mini",
    "a@example.com",
    "Claude Max",
    "In the study",
    "Not signed in",
  ]);
  for (const [more, words] of [
    [{ loginEndsAt: Date.now() + 3 * DAY - 60_000 }, "Login ends in about 3 days"],
    [{ loginEndsAt: Date.now() + 60_000 }, "Login ends in about 1 day"],
    [{ loginEndsAt: Date.now() - 1 }, "Login may have ended"],
    [{ loginEndsAt: Date.now() + 5 * DAY }, "Login ends in about 5 days"],
    [{ login: "signed-out", loginEndsAt: Date.now() + DAY }, "Not signed in"],
  ] as const) {
    await signedOut(more);
    await body(page, words);
    assert.deepEqual((await rows()).slice(4), ["In the study", words], words);
  }
  // A date past the 5 days, or none, takes the line away.
  await signedOut({ loginEndsAt: Date.now() + 6 * DAY });
  await page.until(
    "document.querySelectorAll('.pd-devices-bot .pd-devices-info > p').length === 4",
  );
});

test("a login line is amber and the other attention lines are muted", async () => {
  await listed(NOTED);
  await tell(version({ newer: "0.18.0" }));
  await profile(2, "mini", {
    account: { name: "a@example.com", plan: "Claude Max", login: "signed-out" },
  });
  await body(page, "Not signed in");
  const colour = (text: string) =>
    page.eval<string>(
      `getComputedStyle([...document.querySelectorAll('.pd-devices-bot p')].find((p) => p.textContent === ${literal(text)})).color`,
    );
  assert.notEqual(await colour("Not signed in"), await colour("Update 0.17.0 to 0.18.0"));
  assert.equal(await colour("Update 0.17.0 to 0.18.0"), await colour("a@example.com"));
});

test("a bot with an update, a login line and a relay shows them one to a line, in that order", async () => {
  await listed(NOTED);
  await windows();
  await profile(2, "mini", {
    account: {
      name: "a@example.com",
      plan: "Claude Max",
      loginEndsAt: Date.now() + 2 * DAY - 60_000,
    },
  });
  await tell(version({ newer: "0.18.0", blocked: "Long.", blockedKind: "by-hand" }));
  await body(page, "Runs a relay");
  assert.deepEqual(await rows(), [
    "Study",
    "mini",
    "a@example.com",
    PLAN,
    "In the study",
    "Update 0.17.0 to 0.18.0",
    "Login ends in about 2 days",
    "Runs a relay: update it by hand with pardner update.",
  ]);
  assert.deepEqual(await problems(page), []);
});

test("the notes of an update that runs stay on the card, and a bot that does not name updates says it cannot be updated here", async () => {
  await listed();
  await tell(version({ newer: "0.18.0", phase: { kind: "installing", version: "0.18.0" } }));
  await body(page, "Installing 0.18.0…");
  await tell(version({ served: false }));
  await body(page, "cannot be updated from here");
});

test("a bot with no account written yet still has its first line, and a signed-out bot with no plan reads its attention line alone", async () => {
  await shown(page, "Bots", devices());
  await profile(2, "mini", { account: { name: "a@example.com", plan: null, login: "signed-out" } });
  await bot();
  await body(page, "Not signed in");
  assert.deepEqual(await rows(), ["mini", "a@example.com", "Not signed in"]);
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
  assert.deepEqual(await rows(), ["“Helper”", "Not seen yet"]);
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
  await button(page, "Remove mini");
  await shows(page, "Remove devices");
  assert.deepEqual(
    await page.eval(
      "[...document.querySelectorAll('.pd-devices-choice input:checked')].map((i) => i.ariaLabel)",
    ),
    ["Remove mini"],
  );
  await button(page, "Back to the bots");
  await shows(page, "Bots");
  await button(page, "Remove mini");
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
  // A bot's machine scans nothing: no QR code is asked or drawn.
  await page.until("document.querySelector('.pd-settings-value')");
  assert.equal(await page.eval("document.querySelector('.pd-devices-qr')"), null);
  assert.deepEqual(await asked(page, "deviceQr"), []);
  await page.click("nav button:nth-of-type(3)");
  await shows(page, "Devices");
  await page.click("nav button:nth-of-type(5)");
  await shows(page, "Add a bot");
  await page.press("Escape");
  await shows(page, "Bots");
  assert.deepEqual(await asked(page, "closeWindow"), []);
});
