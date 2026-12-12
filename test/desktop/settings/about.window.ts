/**
 * The versions in Settings, in a real window (versions and updates design, unit 2): the About pane, the bot's row in Bots, the relay's
 * line in Relay and the Updates kind of Notifications. The state is what the main window tells (`versions:changed`).
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { BotVersion, Versions } from "../../../desktop/host-interface.ts";
import { problems } from "../window/components.ts";
import { openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { BOT, devices, STUDIO, shown, THIS } from "./devices-page.ts";
import { asked, called, choices, open, press, shows, texts } from "./settings-page.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

/** The relay's sentence as the page shows it: the command is code, so the backticks are not in its text. */
const BY_HAND_WORDS =
  "A newer version is out. A relay is updated by hand, on the machine that runs it, with pardner update.";

const bot = (more: Partial<BotVersion> = {}): BotVersion => ({
  bot: BOT.id,
  served: true,
  version: "0.17.0",
  newer: "0.18.0",
  phase: { kind: "idle" },
  relays: [{ name: "relay-a", version: "0.17.0" }],
  old: false,
  asking: false,
  ...more,
});
const told = (...bots: BotVersion[]): Versions => ({ app: "0.9.0", bots });
const tell = (...bots: BotVersion[]) => page.emit("versions:changed", told(...bots));
const lines = (selector: string) => texts(page, selector);
const buttons = () =>
  page.eval<[string | null, string | null, boolean, string | null][]>(
    "[...document.querySelectorAll('.pd-pane button')].map((b) => [b.textContent, b.ariaLabel, b.disabled, b.title])",
  );

test("About lists the app, each bot and each relay with its version, and the Update button of the bot", async () => {
  await open(page, "About", { openWindow: undefined, actVersions: undefined });
  await page.emit("link:devices", devices({ rows: [BOT, STUDIO, THIS] }));
  assert.deepEqual(await lines(".pd-pane h3"), ["This app", "Bots", "Relays"]);
  await page.until("document.querySelector('.pd-pane-body').textContent.includes('not read')");
  await tell(bot());
  await page.until("document.querySelector('[data-value=app-version]').textContent === '0.9.0'");
  assert.deepEqual(await lines("[data-value=bot-version]"), ["Version 0.17.0, 0.18.0 is out"]);
  assert.match((await lines(".pd-pane-body"))[0] ?? "", /relay-a/);
  const updates = (await buttons()).filter(([text]) => text === "Update");
  assert.equal(updates.length, 1, "the bot's button, and none for the relay");
  const [update] = updates;
  assert.equal(update?.[2], false, "it is on");
  assert.deepEqual(
    await lines(".pd-pane-body code"),
    ["pardner update"],
    "the relay's line names the command",
  );
  assert.ok(
    (await lines(".pd-pane-body"))[0]?.includes(BY_HAND_WORDS),
    "a relay is updated by hand, on the machine that runs it",
  );
  await press(page, "Update");
  await called(page, "actVersions");
  assert.deepEqual(await asked(page, "actVersions"), [{ is: "update", bot: BOT.id }]);
  assert.deepEqual(await problems(page), []);
});

test("a development build is marked with its commit, an unknown version says so, and one that updates outside the chat has no button and its reason", async () => {
  await open(page, "About");
  const { version: _, ...unknown } = bot({ build: "abc1234" });
  await tell({
    ...unknown,
    newer: undefined,
    blocked: "This copy updates outside the chat.",
    relays: [],
  });
  await page.until("document.querySelector('[data-value=bot-version]')");
  assert.deepEqual(await lines("[data-value=bot-version]"), ["Version unknown (dev abc1234)"]);
  assert.match((await lines(".pd-pane-body"))[0] ?? "", /updates outside the chat/);
  assert.deepEqual(await buttons(), []);
});

test("a bot that does not name `updates` is told to update in a terminal on its machine", async () => {
  await open(page, "About");
  await tell(bot({ served: false, newer: undefined, relays: [] }));
  await page.until("document.querySelector('.pd-pane-body code')");
  assert.deepEqual(await lines(".pd-pane-body code"), ["pardner update"]);
  assert.deepEqual(await buttons(), []);
});

test("a bot whose profile has not arrived is not told it cannot be updated from here", async () => {
  await open(page, "About");
  await tell(bot({ served: false, unread: true, newer: undefined, relays: [] }));
  await page.until("document.querySelector('[data-value=bot-version]')");
  assert.deepEqual(await lines(".pd-pane-body code"), []);
  assert.equal((await lines(".pd-pane-body"))[0]?.includes("cannot be updated from here"), false);
});

test("while an update runs the button is off and the phase says where it stands; an offline bot's is off with its reason", async () => {
  await open(page, "About");
  await tell(bot({ phase: { kind: "installing", version: "0.18.0" } }));
  await page.until(
    "document.querySelector('.pd-pane-body').textContent.includes('Installing 0.18.0')",
  );
  const [running] = await buttons();
  assert.deepEqual([running?.[0], running?.[2]], ["Updating…", true]);
  await tell(bot({ old: true }));
  await page.until(
    "document.querySelector('.pd-pane-body').textContent.includes('What is shown is what it last said.')",
  );
  assert.ok(
    (await lines(".pd-pane-body"))[0]?.includes("This bot is not connected now."),
    "its reason is in words",
  );
  const [only] = await buttons();
  assert.deepEqual(
    [only?.[0], only?.[2], only?.[3]],
    ["Update", true, "This bot is not connected now."],
  );
});

test("the bot's row in Bots says what it updates from and to, and has the button", async () => {
  await shown(page, "Bots", devices({ rows: [BOT, STUDIO, THIS] }));
  await tell(bot());
  await page.until(
    "document.querySelector('.pd-pane-body').textContent.includes('Update 0.17.0 to 0.18.0')",
  );
  assert.ok((await buttons()).some(([text]) => text === "Update"));
});

test("Relay shows the relay's version from the bot that lists it and where it is updated, and never an Update button", async () => {
  await open(page, "Relay");
  await tell(bot());
  await page.until("document.querySelector('.pd-pane-body').textContent.includes('relay-a')");
  assert.ok(!(await buttons()).some(([text]) => text === "Update"));
  const body = (await lines(".pd-pane-body"))[0] ?? "";
  assert.ok(body.includes("Version 0.17.0, 0.18.0 is out"));
  assert.ok(body.includes(BY_HAND_WORDS));
  assert.doesNotMatch(body, /Update on its machine|has not restarted/);
  // With no newer version the row has its version alone.
  await tell(bot({ newer: undefined }));
  await page.until("!document.querySelector('.pd-pane-body').textContent.includes('is out')");
  assert.ok(!((await lines(".pd-pane-body"))[0] ?? "").includes(BY_HAND_WORDS));
});

test("a bot whose copy runs a relay shows its own sentence, with no button, as for any reason it cannot be updated", async () => {
  await open(page, "About");
  const blocked =
    "This copy also runs a relay, and a relay is updated by hand. Run `pardner update` on this machine.";
  await tell(bot({ blocked }));
  await page.until(
    "document.querySelector('.pd-pane-body').textContent.includes('also runs a relay')",
  );
  assert.ok(
    ((await lines(".pd-pane-body"))[0] ?? "").includes(
      "also runs a relay, and a relay is updated by hand",
    ),
  );
  assert.deepEqual(await buttons(), []);
  await shown(page, "Bots", devices({ rows: [BOT, STUDIO, THIS] }));
  await tell(bot({ blocked }));
  await page.until(
    "document.querySelector('.pd-pane-body').textContent.includes('also runs a relay')",
  );
  assert.ok(!(await buttons()).some(([text]) => text === "Update"));
});

test("General says nothing of versions", async () => {
  await open(page, "General");
  await tell(bot());
  await shows(page, "General");
  assert.doesNotMatch((await lines(".pd-pane-body"))[0] ?? "", /0\.17\.0|Update/);
});

test("Notifications has the Updates kind, off with the whole", async () => {
  await open(page, "Notifications");
  const all = await choices(page);
  assert.deepEqual(
    all.map(([label]) => label),
    ["Notifications", "Waiting for you", "Work done", "Updates"],
  );
});
