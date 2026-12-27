/**
 * The versions in Settings, in a real window (versions and updates design, unit 2): the About pane, the bot's row in Bots, the relay's
 * line in Relay and the Updates kind of Notifications. The state is what the main window tells (`versions:changed`).
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { BotVersion, Versions } from "../../../app/host-interface.ts";
import { names } from "../form/form-page.ts";
import { problems } from "../window/components.ts";
import { openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { BOT, devices, id, row, STUDIO, shown, THIS } from "./devices-page.ts";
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

test("About marks a development app with its commit", async () => {
  await open(page, "About", { openWindow: undefined, actVersions: undefined });
  await page.emit("versions:changed", { ...told(), appBuild: "abcdef1" });
  await page.until(
    "document.querySelector('[data-value=app-version]').textContent === '0.9.0 (dev abcdef1)'",
  );
});

test("About lists the app, each bot and each relay with its version, and the Update button of the bot", async () => {
  await open(page, "About", { openWindow: undefined, actVersions: undefined });
  await page.emit("link:devices", devices({ rows: [BOT, STUDIO, THIS] }));
  assert.deepEqual(await lines(".pd-pane h3"), ["This app", "Bots", "Relays"]);
  await page.until("document.querySelector('.pd-pane-body').textContent.includes('not read')");
  await tell(bot());
  await page.until("document.querySelector('[data-value=app-version]').textContent === '0.9.0'");
  assert.deepEqual(await lines("[data-value=bot-version]"), ["Version 0.17.0, 0.18.0 is out"]);
  // A bot with neither name nor profile: its pairing label, in quotes.
  assert.deepEqual(await lines(".pd-settings-card .pd-devices-title"), [
    "“Helper”",
    "relay-a (on “Helper”)",
  ]);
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

test("About and Relay list the bots and their relays by name, numbers as numbers, the quotes of a label aside", async () => {
  await open(page, "About", { openWindow: undefined, actVersions: undefined });
  const of = (byte: number, label: string) => row(byte, { kind: "bot", label });
  // Newest first, as the device list comes: the third has a display name, drawn with no quotes.
  const rows = [of(7, "mac10"), of(6, "mac2"), of(5, "paired"), THIS];
  await page.emit("link:devices", devices({ rows, notes: { [id(5)]: { name: "nas" } } }));
  await tell(
    ...[7, 6, 5].map((byte) =>
      bot({ bot: id(byte), relays: [{ name: `relay-${byte}`, version: "0.17.0" }] }),
    ),
  );
  await page.until("document.querySelector('[data-value=bot-version]')");
  assert.deepEqual(await lines(".pd-settings-card .pd-devices-title"), [
    "“mac2”",
    "“mac10”",
    "nas",
    "relay-6 (on “mac2”)",
    "relay-7 (on “mac10”)",
    "relay-5 (on nas)",
  ]);
  await open(page, "Relay");
  await page.emit("link:devices", devices({ rows, notes: { [id(5)]: { name: "nas" } } }));
  await tell(
    ...[7, 6, 5].map((byte) =>
      bot({ bot: id(byte), relays: [{ name: `relay-${byte}`, version: "0.17.0" }] }),
    ),
  );
  await page.until("document.querySelector('.pd-pane .pd-devices-title')");
  assert.deepEqual(
    (await lines(".pd-pane .pd-devices-title")).filter((title) => title.startsWith("relay-")),
    ["relay-6 (on “mac2”)", "relay-7 (on “mac10”)", "relay-5 (on nas)"],
  );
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

test("until the main window has told its versions About says it has not read them, even with the app's own update known; then, with no bot, it says so", async () => {
  await open(page, "About", { openWindow: undefined, actVersions: undefined });
  await page.emit("link:devices", devices({ rows: [THIS] }));
  const appUpdate = { keys: ["1a2b3c4d"], working: false };
  await page.emit("versions:changed", { bots: [], appUpdate, unread: true });
  await page.until("document.querySelector('[data-value=app-update]')");
  const body = async () => (await lines(".pd-pane-body"))[0] ?? "";
  assert.ok((await body()).includes("Pardner has not read the versions yet."));
  assert.ok(!(await body()).includes("No bots yet."));
  await page.emit("versions:changed", { ...told(), appUpdate });
  await page.until("document.querySelector('.pd-pane-body').textContent.includes('No bots yet.')");
  assert.ok(!(await body()).includes("has not read"));
  assert.deepEqual(await problems(page), []);
});

test("the app's own update: its keys, the signed version, the sentence beside the button, and a press that asks the main process", async () => {
  await open(page, "About", { openWindow: undefined, actVersions: undefined });
  const appUpdate = {
    keys: ["1a2b3c4d", "5e6f7a8b"],
    offer: { version: "0.19.0" },
    working: false,
  };
  await page.emit("versions:changed", { ...told(), appUpdate });
  await page.until("document.querySelector('[data-value=app-update]')");
  assert.deepEqual(await lines("[data-value=app-update]"), [
    "Version 0.19.0 is out. Signature verified.",
    "The app restarts; unsent drafts and failed sends are lost.",
    "Update keys: 1a2b3c4d, 5e6f7a8b.",
  ]);
  const [update] = (await buttons()).filter(([, label]) => label === "Update Pardner");
  assert.deepEqual([update?.[0], update?.[2]], ["Update", false]);
  await press(page, "Update");
  await called(page, "actVersions");
  assert.deepEqual(await asked(page, "actVersions"), [{ is: "update-app" }]);
  // A press on its way turns the button off.
  await page.emit("versions:changed", { ...told(), appUpdate: { ...appUpdate, working: true } });
  await page.until(
    "[...document.querySelectorAll('button')].some((b) => b.textContent === 'Updating…' && b.disabled)",
  );
  assert.deepEqual(await problems(page), []);
});

test("an app that finds nothing newer says the version a bot reports when it is above its own", async () => {
  await open(page, "About");
  const appUpdate = { keys: ["1a2b3c4d"], working: false, failure: "version" as const };
  await page.emit("versions:changed", { ...told(bot({ newer: "0.18.0" })), appUpdate });
  await page.until("document.querySelector('[data-value=app-update]')");
  assert.deepEqual(await lines("[data-value=app-update]"), [
    "No newer version of Pardner is available for this Mac.",
    "A bot reports that version 0.18.0 is out, and this app is on 0.9.0.",
    "Update key: 1a2b3c4d.",
  ]);
  assert.deepEqual(await problems(page), []);
});

test("a development build has no update line and no button for the app", async () => {
  await open(page, "About");
  await page.emit("versions:changed", told());
  await page.until("document.querySelector('[data-value=app-version]').textContent === '0.9.0'");
  assert.deepEqual(await lines("[data-value=app-update]"), []);
  assert.ok(!(await buttons()).some(([, label]) => label === "Update Pardner"));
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

const RELAY_KEY = `04${"ab".repeat(64)}`;
const relayTold = (shown: { version?: string; minApp?: string; silent?: true }) =>
  page.emit("link:relay", {
    reachable: true,
    relay: { address: "relay.example:8443", key: RELAY_KEY, ...shown },
  });
const BEHIND_WORDS = (newest: string, relay: string) =>
  `A bot is on or can update to ${newest}, and the relay is on ${relay}. A relay is updated by hand, on the machine that runs it, with pardner update.`;

test("Relay shows the version the relay reported, and the notice of a relay behind the bots, with no Update button", async () => {
  await open(page, "Relay");
  await tell(bot({ version: "0.18.0", newer: undefined, relays: [] }));
  await relayTold({ version: "0.17.0" });
  await page.until("document.querySelector('[data-value=relay-version]')");
  assert.deepEqual(await lines("[data-value=relay-version]"), ["Version 0.17.0"]);
  assert.deepEqual(await lines("[data-value=relay-behind]"), [BEHIND_WORDS("0.18.0", "0.17.0")]);
  assert.deepEqual(await lines("[data-value=relay-behind] code"), ["pardner update"]);
  assert.equal(await page.eval("!!document.querySelector('[data-value=relay-silent]')"), false);
  assert.ok(!(await buttons()).some(([text]) => text === "Update"));
  // A relay at the bots' version has its version and no notice.
  await relayTold({ version: "0.18.0" });
  await page.until(
    "document.querySelector('[data-value=relay-version]').textContent === 'Version 0.18.0'",
  );
  assert.equal(await page.eval("!!document.querySelector('[data-value=relay-behind]')"), false);
  // A bot that carries a build is left out of the comparison.
  await tell(bot({ version: "0.19.0", build: "abc1234", newer: undefined, relays: [] }));
  await relayTold({ version: "0.17.0" });
  await page.until(
    "document.querySelector('[data-value=relay-version]').textContent === 'Version 0.17.0'",
  );
  assert.equal(await page.eval("!!document.querySelector('[data-value=relay-behind]')"), false);
});

test("Relay says once that a relay is updated by hand: the notice is left out when a relay row of a bot says it", async () => {
  await open(page, "Relay");
  await tell(
    bot({ version: "0.17.0", newer: "0.18.0", relays: [{ name: "relay", version: "0.17.0" }] }),
  );
  await relayTold({ version: "0.17.0" });
  await page.until("document.querySelector('[data-value=relay-version]')");
  assert.equal(await page.eval("!!document.querySelector('[data-value=relay-behind]')"), false);
  assert.ok(
    (await lines(".pd-devices-muted")).some((line) => line.includes("A relay is updated by hand")),
  );
  // A relay row on another version may be another relay: the notice stays for the relay this app talks to.
  await tell(
    bot({ version: "0.17.0", newer: "0.18.0", relays: [{ name: "relay", version: "0.15.0" }] }),
  );
  await page.until("document.querySelector('[data-value=relay-behind]')");
  assert.deepEqual(await lines("[data-value=relay-behind]"), [BEHIND_WORDS("0.18.0", "0.17.0")]);
});

/** What the test pages' manifest (`window/manifest.json`, the app at 0.25.0 asking a relay at 0.16.0) says of a relay at 0.15.0. */
const RELAY_OLD =
  "This app needs the relay at 0.16.0 or later, and the relay is 0.15.0, so they cannot work together. Update the relay, by whoever runs it, by hand: pardner update on its machine.";
const APP_OLD =
  "The relay needs this app at 0.26.0 or later, and this app is 0.25.0, so they cannot work together. Update this app.";
const NO_RELAY =
  "No bot reports a relay that runs from its copy, so the version of the relay is not known here.";
const WARNING = "[data-value=link-warning]";
const noWarning = () => page.until(`!document.querySelector('${WARNING}')`);

test("About says in This app why the app and the relay cannot work together, the command as code, and keeps Update and its rows' line", async () => {
  await open(page, "About", { openWindow: undefined, actVersions: undefined });
  const rows = [{ name: "relay-a", version: "0.15.0" }];
  const appUpdate = { keys: ["1a2b3c4d"], offer: { version: "0.26.0" }, working: false };
  await page.emit("versions:changed", { ...told(bot({ relays: rows })), appUpdate });
  await relayTold({ version: "0.15.0" });
  await page.until(`document.querySelector('${WARNING}')`);
  assert.deepEqual(await lines(WARNING), [RELAY_OLD]);
  assert.deepEqual(await lines(`${WARNING} code`), ["pardner update"]);
  assert.equal(
    await page.eval(
      `document.querySelector('${WARNING}').parentElement.querySelector('h3').textContent`,
    ),
    "This app",
  );
  // About keeps the line of a relay's row, and the app's own update its button.
  assert.ok(((await lines(".pd-pane-body"))[0] ?? "").includes(BY_HAND_WORDS));
  assert.ok((await buttons()).some(([, label]) => label === "Update Pardner"));
  await relayTold({ version: "0.26.0", minApp: "0.26.0" });
  await page.until(
    `document.querySelector('${WARNING}').textContent === ${JSON.stringify(APP_OLD)}`,
  );
  assert.deepEqual(await lines(`${WARNING} code`), [], "no command, so no code element");
  await relayTold({ version: "0.25.0", minApp: "0.25.0" });
  await noWarning();
  assert.deepEqual(await problems(page), []);
});

test("About with no relay row says the version the link knows, and that no bot reports one only while it knows none", async () => {
  await open(page, "About", { openWindow: undefined, actVersions: undefined });
  await tell(bot({ newer: undefined, relays: [] }));
  await page.until(
    `document.querySelector('.pd-pane-body').textContent.includes(${JSON.stringify(NO_RELAY)})`,
  );
  await relayTold({ version: "0.15.0" });
  await page.until("document.querySelector('[data-value=relay-version]')");
  assert.deepEqual(await lines("[data-value=relay-version]"), ["Version 0.15.0"]);
  assert.ok(!((await lines(".pd-pane-body"))[0] ?? "").includes(NO_RELAY));
  await relayTold({ silent: true });
  await page.until("!document.querySelector('[data-value=relay-version]')");
  assert.ok(((await lines(".pd-pane-body"))[0] ?? "").includes(NO_RELAY));
  // With a row, the row says it: no line of the link's version beside it.
  await tell(bot({ newer: undefined }));
  await relayTold({ version: "0.17.0" });
  await page.until("document.querySelector('.pd-pane-body').textContent.includes('relay-a')");
  assert.equal(await page.eval("!!document.querySelector('[data-value=relay-version]')"), false);
});

test("with the relay too old the Relay pane leaves out the notice and this relay's rows' line, which name the same command", async () => {
  await open(page, "Relay");
  await tell(bot({ version: "0.18.0", newer: undefined, relays: [] }));
  await relayTold({ version: "0.15.0" });
  await page.until(`document.querySelector('${WARNING}')`);
  assert.equal(await page.eval("!!document.querySelector('[data-value=relay-behind]')"), false);
  assert.deepEqual(await lines(".pd-pane code"), ["pardner update"], "the command is named once");
  // A row at this relay's version is this relay: it keeps its version and loses the line. A row at another may be another relay.
  const rows = [
    { name: "here", version: "0.15.0" },
    { name: "there", version: "0.14.0" },
  ];
  await tell(bot({ version: "0.17.0", newer: "0.18.0", relays: rows }));
  await page.until("document.querySelectorAll('.pd-pane .pd-devices-title').length === 2");
  const said = () =>
    page.eval<[string, boolean][]>(
      `[...document.querySelectorAll('.pd-pane .pd-devices-title')].map((title) => [
        title.textContent.split(' ')[0],
        title.parentElement.textContent.includes('A relay is updated by hand'),
      ])`,
    );
  assert.deepEqual(await said(), [
    ["here", false],
    ["there", true],
  ]);
  assert.equal(await page.eval("!!document.querySelector('[data-value=relay-behind]')"), false);
  // An app too old says nothing of the relay, so both rows keep their line.
  await relayTold({ version: "0.15.0", minApp: "0.15.0" });
  await relayTold({ version: "0.26.0", minApp: "0.26.0" });
  await page.until(
    `document.querySelector('${WARNING}').textContent === ${JSON.stringify(APP_OLD)}`,
  );
  assert.deepEqual(await said(), [
    ["here", true],
    ["there", true],
  ]);
  // And the notice of a relay behind the bots stays with an app too old.
  await tell(bot({ version: "0.27.0", newer: undefined, relays: [] }));
  await page.until("document.querySelector('[data-value=relay-behind]')");
});

test("Relay says a relay that reports no version does not, and shows no version and no notice then", async () => {
  await open(page, "Relay");
  await tell(bot({ version: "0.18.0", newer: undefined, relays: [] }));
  await relayTold({ silent: true });
  await page.until("document.querySelector('[data-value=relay-silent]')");
  assert.deepEqual(await lines("[data-value=relay-silent]"), [
    "The relay does not report its version.",
  ]);
  assert.equal(await page.eval("!!document.querySelector('[data-value=relay-version]')"), false);
  assert.equal(await page.eval("!!document.querySelector('[data-value=relay-behind]')"), false);
  // The mark cleared and the version not yet reported: neither line.
  await relayTold({});
  await page.until("!document.querySelector('[data-value=relay-silent]')");
  assert.equal(await page.eval("!!document.querySelector('[data-value=relay-version]')"), false);
});

test("a bot whose copy runs a relay shows its own sentence, with no button, as for any reason it cannot be updated", async () => {
  await open(page, "About");
  const blocked =
    "This copy also runs a relay, and a relay is updated by hand. Run `pardner update` on this machine.";
  await tell(bot({ blocked, blockedKind: "by-hand" }));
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
  // The card in Bots says it once, in a short sentence.
  await tell(bot({ blocked, blockedKind: "by-hand" }));
  await page.until(
    "document.querySelector('.pd-pane-body').textContent.includes('Runs a relay: update it by hand')",
  );
  assert.ok(!(await lines(".pd-pane-body")).join("\n").includes("also runs a relay"));
  assert.ok(!(await buttons()).some(([text]) => text === "Update"));
});

test("an update the app's check finds too old has its button off and its sentence in About and in Bots; one it cannot check keeps the button and warns", async () => {
  const tooOld = {
    kind: "too-old",
    text: "Version 0.18.0 of the bot needs the app at 0.18.0 or later, and the app is 0.9.0. Update the app first.",
  } as const;
  const unknown = {
    kind: "unknown",
    text: "Pardner cannot check that version 0.18.0 of the bot works with the relay: its version is not known here. The update is not blocked.",
  } as const;
  const about = async (compat: NonNullable<BotVersion["compat"]>) => {
    await open(page, "About");
    await tell(bot({ compat }));
    await page.until(
      `document.querySelector('.pd-pane-body').textContent.includes(${JSON.stringify(compat.text)})`,
    );
  };
  await about(tooOld);
  assert.deepEqual(
    (await buttons()).map(([text, , disabled, title]) => [text, disabled, title]),
    [["Update", true, tooOld.text]],
    "a block turns the button off, with its reason as a tooltip too",
  );
  await shown(page, "Bots", devices({ rows: [BOT, STUDIO, THIS] }));
  await tell(bot({ compat: tooOld }));
  await page.until(
    `document.querySelector('.pd-pane-body').textContent.includes(${JSON.stringify(tooOld.text)})`,
  );
  const bots = (await buttons()).find(([text]) => text === "Update");
  assert.equal(bots?.[2], true);
  await about(unknown);
  assert.deepEqual(
    (await buttons()).map(([text, , disabled]) => [text, disabled]),
    [["Update", false]],
    "a warning keeps the button on",
  );
  await shown(page, "Bots", devices({ rows: [BOT, STUDIO, THIS] }));
  await tell(bot({ compat: unknown }));
  await page.until(
    `document.querySelector('.pd-pane-body').textContent.includes(${JSON.stringify(unknown.text)})`,
  );
  assert.equal((await buttons()).find(([text]) => text === "Update")?.[2], false);
  assert.deepEqual(await problems(page), []);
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
    ["Notifications", "Waiting for you", "Work done", "Checks done", "Updates"],
  );
});

// ---- the question an Update raises with work running (#632)

const FIRST = "a1".repeat(32);
const SECOND = "b2".repeat(32);
const QUESTION: NonNullable<BotVersion["question"]> = {
  rows: [
    {
      channel: FIRST,
      thread: "t-1",
      title: "Fix the login",
      hold: "a turn is running",
      call: "Bash: npm test",
    },
    { channel: SECOND, thread: "t-2", title: "", hold: "2 shells running" },
  ],
  more: 3,
  unsent: 2,
};

/** Each paragraph of the question, a call's line broken off. */
const paragraphs = () =>
  page.eval<string[]>(
    "[...document.querySelectorAll('[data-value=restart-question] p')].map((p) => p.innerText)",
  );
const cursors = () =>
  page.eval<string[]>(
    "[...document.querySelectorAll('[data-value=restart-question] button')].map((b) => getComputedStyle(b).cursor)",
  );

test("About names every thread of the running work and asks with three buttons, in place of Update", async () => {
  await open(page, "About", { openWindow: undefined, actVersions: undefined });
  await page.emit("link:devices", devices({ rows: [BOT, THIS] }));
  await names(page, { [FIRST]: "general", [SECOND]: "deploy" });
  await tell(bot({ question: QUESTION }));
  await page.until(
    "document.querySelector('[data-value=restart-question]')?.textContent.includes('#deploy')",
  );
  assert.deepEqual(await paragraphs(), [
    "Restart now?",
    "#general, Fix the login: a turn is running\nBash: npm test",
    "#deploy, Session: 2 shells running",
    "…and 3 more.",
    "A command cut in the middle may run twice. Restart now cuts what runs when you press it.",
    "2 messages not sent yet will have to be sent again.",
  ]);
  assert.deepEqual(await buttons(), [
    [
      "Restart now",
      "Restart now: “Helper”",
      false,
      "Cuts the work and resumes it after the restart",
    ],
    ["Wait", "Wait: “Helper”", false, "Restarts once the work has finished"],
    ["Cancel", "Cancel: “Helper”", false, "Does not restart"],
  ]);
  assert.deepEqual(await cursors(), ["pointer", "pointer", "pointer"]);
  for (const label of ["Restart now", "Wait", "Cancel"]) await press(page, label);
  await called(page, "actVersions", 3);
  assert.deepEqual(
    await asked(page, "actVersions"),
    ["now", "wait", "cancel"].map((restart) => ({ is: "update", bot: BOT.id, restart })),
  );
  assert.deepEqual(await problems(page), []);
});

test("a bot gone offline with the question up can only be cancelled", async () => {
  await open(page, "About");
  await tell(bot({ question: QUESTION, old: true }));
  await page.until("document.querySelector('[data-value=restart-question] button')");
  assert.deepEqual(
    (await buttons()).map(([text, , disabled]) => [text, disabled]),
    [
      ["Restart now", true],
      ["Wait", true],
      ["Cancel", false],
    ],
  );
  assert.deepEqual(await cursors(), ["default", "default", "pointer"]);
});
