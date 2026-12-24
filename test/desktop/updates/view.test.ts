/** The words and the button of the versions the pages show (`app/pages/updates/view.ts`): every state of a bot has its line. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AppUpdate, BotVersion, Versions } from "../../../app/host-interface.ts";
import {
  anyUpdate,
  appUpdateView,
  appVersionWord,
  botLine,
  botNotes,
  cardNotes,
  DRAFTS_SENTENCE,
  phaseLine,
  RELAY_BY_HAND,
  RELAY_NOTE,
  relayBehind,
  TERMINAL_SENTENCE,
  updateBlock,
  updateCall,
  versionWord,
} from "../../../app/pages/updates/view.ts";

const bot = (more: Partial<BotVersion> = {}): BotVersion => ({
  bot: "ab".repeat(32),
  served: true,
  version: "0.17.0",
  newer: "0.18.0",
  phase: { kind: "idle" },
  relays: [],
  old: false,
  asking: false,
  ...more,
});

test("the app's version is marked with its commit when it is a development build, and is nothing before it is read", () => {
  assert.equal(appVersionWord({ app: "0.19.0" }), "0.19.0");
  assert.equal(appVersionWord({ app: "0.19.0", appBuild: "abcdef1" }), "0.19.0 (dev abcdef1)");
  assert.equal(appVersionWord({}), undefined);
});

test("a part with no version known says `unknown`, and a development build is marked with its commit", () => {
  assert.equal(versionWord(bot()), "0.17.0");
  assert.equal(versionWord(bot({ build: "abc1234" })), "0.17.0 (dev abc1234)");
  const { version: _, ...none } = bot();
  assert.equal(versionWord(none), "unknown");
  assert.equal(versionWord({ ...none, build: "abc1234" }), "unknown (dev abc1234)");
  assert.equal(versionWord(undefined), "unknown");
});

test("the bot's row says what it would update from and to", () => {
  assert.equal(botLine(bot()), "Update 0.17.0 to 0.18.0");
  assert.equal(botLine(bot({ newer: undefined })), undefined);
  const { version: _, ...none } = bot();
  assert.equal(botLine(none), "Update unknown to 0.18.0");
  // A dev pack is not offered the release: its row says what it runs, with no Update line.
  assert.equal(botLine(bot({ build: "abc1234" })), undefined);
});

test("the button is offered for a bot that names `updates`, has a newer version and no reason against it", () => {
  assert.deepEqual(updateCall(bot()), { label: "Update", disabled: false });
  assert.equal(updateCall(bot({ newer: undefined })), undefined);
  assert.equal(updateCall(bot({ served: false })), undefined);
  assert.equal(updateCall(bot({ blocked: "This copy updates outside the chat." })), undefined);
  // A dev pack is updated by hand, from its repository: the docs say it has no Update.
  assert.equal(updateCall(bot({ build: "abc1234" })), undefined);
});

test("while an update runs, or is asked, the button is off and says so", () => {
  for (const more of [
    { asking: true },
    { phase: { kind: "installing", version: "0.18.0" } as const },
    { phase: { kind: "restarting", version: "0.18.0" } as const },
  ])
    assert.deepEqual(updateCall(bot(more)), { label: "Updating…", disabled: true });
  // A failed one can be asked again.
  assert.equal(
    updateCall(bot({ phase: { kind: "failed", version: "0.18.0", text: "npm failed" } }))?.disabled,
    false,
  );
});

test("a bot that is offline is not told to update: its button is off, with the reason", () => {
  assert.deepEqual(updateCall(bot({ old: true })), {
    label: "Update",
    disabled: true,
    reason: "This bot is not connected now.",
  });
});

test("a part with no check against it has no block, and a block that is not null turns the button off with its reason", () => {
  assert.equal(updateBlock({ is: "bot", bot: bot() }), null);
  assert.equal(updateBlock({ is: "app" }), null);
  assert.equal(updateBlock({ is: "link" }), null);
  assert.deepEqual(
    updateCall(bot(), (part) => (part.is === "bot" ? "Needs a newer app." : null)),
    { label: "Update", disabled: true, reason: "Needs a newer app." },
  );
  // A block never gives a button to a part that has none.
  assert.equal(
    updateCall(bot({ served: false }), () => "Needs a newer app."),
    undefined,
  );
});

const TOO_OLD = {
  kind: "too-old",
  text: "Version 0.18.0 of the bot needs the app at 0.18.0 or later, and the app is 0.17.0. Update the app first.",
} as const;
const UNKNOWN = {
  kind: "unknown",
  text: "Pardner cannot check that version 0.18.0 of the bot works with the relay: its version is not known here. The update is not blocked.",
} as const;

test("an update the app's check finds too old is blocked with its sentence, and one it cannot check is a warning that keeps the button", () => {
  assert.equal(updateBlock({ is: "bot", bot: bot({ compat: TOO_OLD }) }), TOO_OLD.text);
  assert.deepEqual(updateCall(bot({ compat: TOO_OLD })), {
    label: "Update",
    disabled: true,
    reason: TOO_OLD.text,
  });
  assert.equal(updateBlock({ is: "bot", bot: bot({ compat: UNKNOWN }) }), null);
  assert.deepEqual(updateCall(bot({ compat: UNKNOWN })), { label: "Update", disabled: false });
  // Nothing is added to a bot that has no button.
  assert.equal(updateCall(bot({ compat: TOO_OLD, newer: undefined })), undefined);
});

test("the block is said while the bot is not connected too, beside what it last said", () => {
  assert.deepEqual(botNotes(bot({ compat: TOO_OLD, old: true })), [
    "This bot is not connected now.",
    TOO_OLD.text,
    "What is shown is what it last said.",
  ]);
});

test("what the check says is a note under the bot, once, for a block and for a warning", () => {
  assert.deepEqual(botNotes(bot({ compat: TOO_OLD })), [TOO_OLD.text]);
  assert.deepEqual(botNotes(bot({ compat: UNKNOWN })), [UNKNOWN.text]);
  // Beside the other notes, none of them dropped.
  assert.deepEqual(botNotes(bot({ compat: UNKNOWN, refusal: "A refusal." })), [
    "A refusal.",
    UNKNOWN.text,
  ]);
  // A bot with no button, because the copy updates outside the chat or runs a dev pack, is told nothing of it.
  assert.deepEqual(botNotes(bot({ compat: UNKNOWN, blocked: "Outside the chat." })), [
    "Outside the chat.",
  ]);
  assert.deepEqual(botNotes(bot({ compat: UNKNOWN, build: "abc1234" })), []);
  assert.deepEqual(botNotes(bot({ compat: UNKNOWN, newer: undefined })), []);
});

test("each phase has its line, and an idle bot has none", () => {
  assert.equal(phaseLine(bot()), undefined);
  assert.equal(
    phaseLine(bot({ phase: { kind: "installing", version: "0.18.0" } })),
    "Installing 0.18.0…",
  );
  assert.equal(
    phaseLine(bot({ phase: { kind: "restarting", version: "0.18.0" } })),
    "Restarting on 0.18.0…",
  );
  assert.equal(
    phaseLine(
      bot({ phase: { kind: "restarting", version: "0.18.0", note: "One did not restart." } }),
    ),
    "Restarting on 0.18.0… One did not restart.",
  );
  assert.equal(
    phaseLine(bot({ phase: { kind: "failed", version: "0.18.0", text: "npm failed." } })),
    "The update to 0.18.0 failed. npm failed.",
  );
});

test("the sentence for a bot that cannot be updated here names the command and the machine", () => {
  assert.match(TERMINAL_SENTENCE, /pardner update/);
  assert.match(TERMINAL_SENTENCE, /terminal on the bot's machine/);
});

test("what a relay's row says when a newer version is out names the command and that it is by hand", () => {
  assert.equal(
    RELAY_BY_HAND,
    "A newer version is out. A relay is updated by hand, on the machine that runs it, with `pardner update`.",
  );
});

test("the dot of the sidebar shows while some bot can be updated from the app, and not for one that cannot", () => {
  const some = (...bots: BotVersion[]): Versions => ({ bots });
  assert.equal(anyUpdate(some(bot())), true);
  assert.equal(anyUpdate(some(bot({ newer: undefined }), bot())), true);
  assert.equal(anyUpdate(some(bot({ newer: undefined }))), false);
  assert.equal(anyUpdate(some(bot({ blocked: "outside" }))), false);
  assert.equal(anyUpdate(some(bot({ served: false }))), false);
  // An update the check finds too old has a button that is off: the dot does not send the owner to it. A warning keeps it.
  assert.equal(anyUpdate(some(bot({ compat: TOO_OLD }))), false);
  assert.equal(anyUpdate(some(bot({ compat: TOO_OLD }), bot())), true);
  assert.equal(anyUpdate(some(bot({ compat: UNKNOWN }))), true);
  assert.equal(anyUpdate(some(bot({ build: "abc1234" }))), false);
  // The same bots the notification and the banner count: idle or failed, not one that installs or restarts.
  assert.equal(anyUpdate(some(bot({ phase: { kind: "installing", version: "0.18.0" } }))), false);
  assert.equal(anyUpdate(some(bot({ phase: { kind: "restarting", version: "0.18.0" } }))), false);
  assert.equal(
    anyUpdate(some(bot({ phase: { kind: "failed", version: "0.18.0", text: "npm failed." } }))),
    true,
  );
  assert.equal(anyUpdate(some()), false);
  assert.equal(anyUpdate(undefined), false);
});

test("the dot also shows while the app's own update can be started, and not while its button is off", () => {
  const withApp = (update: AppUpdate, ...bots: BotVersion[]): Versions => ({
    bots,
    appUpdate: update,
  });
  assert.equal(anyUpdate(withApp(own({ offer: offer() }))), true);
  assert.equal(anyUpdate(withApp(own({ offer: offer() }), bot({ newer: undefined }))), true);
  // Nothing offered: a failure, a finished update or no key says its words in About and lights nothing.
  assert.equal(anyUpdate(withApp(own())), false);
  assert.equal(anyUpdate(withApp(own({ failure: "download" }))), false);
  assert.equal(anyUpdate(withApp(own({ done: "0.19.0" }))), false);
  // The same states that turn the button off in About: installing, and an app that a bot or the relay cannot work with.
  assert.equal(anyUpdate(withApp(own({ offer: offer(), working: true }))), false);
  assert.equal(
    anyUpdate(withApp(own({ offer: offer({ botMin: "99.0.0" }) }), bot({ newer: undefined }))),
    false,
  );
  assert.equal(anyUpdate(withApp(own({ offer: offer({ relayMin: "99.0.0" }) })), "0.17.0"), false);
  assert.equal(anyUpdate(withApp(own({ offer: offer({ relayMin: "0.17.0" }) })), "0.17.0"), true);
  // A development build has no updater, so there is no app update to count.
  assert.equal(anyUpdate({ bots: [] }), false);
});

test("a refusal that the bot also gives as `blocked` is one note", () => {
  const same = "This copy also runs a relay, and a relay is updated by hand.";
  assert.deepEqual(botNotes(bot({ refusal: same, blocked: same })), [same]);
});

test("the card of a bot says a copy that runs a relay in one short sentence, and keeps the other notes", () => {
  const long =
    "This copy also runs a relay, and a relay is updated by hand. Run `pardner update` on this machine.";
  const held = bot({ blocked: long, blockedKind: "by-hand" });
  // About keeps the bot's own sentence; the card says it once, shorter.
  assert.deepEqual(botNotes(held), [long]);
  assert.deepEqual(cardNotes(held), []);
  assert.equal(RELAY_NOTE, "Runs a relay: update it by hand with `pardner update`.");
  // The other kinds of block, and a block of the same words with no kind (a bot older than the field), are not the relay's.
  for (const blockedKind of ["outside", "not-a-service", "by-hand-unlisted"] as const)
    assert.deepEqual(cardNotes(bot({ blocked: "Words.", blockedKind })), ["Words."], blockedKind);
  assert.deepEqual(cardNotes(bot({ blocked: "Words." })), ["Words."]);
  // A relay's long sentence the bot also gives as its refusal is not said on the card: `RELAY_NOTE` says it.
  assert.deepEqual(cardNotes(bot({ blocked: long, blockedKind: "by-hand", refusal: long })), []);
  assert.deepEqual(cardNotes(bot({ blocked: long, blockedKind: "by-hand", refusal: "Refused." })), [
    "Refused.",
  ]);
  assert.deepEqual(cardNotes(bot({ phase: { kind: "installing", version: "0.18.0" } })), [
    "Installing 0.18.0…",
  ]);
});

// ---- the notice of a relay that is behind the bots (relay version design 6)

const bots = (...more: Partial<BotVersion>[]) => more.map((one, n) => bot({ bot: `${n}`, ...one }));
const BEHIND = (newest: string, relay: string) =>
  `A bot is on or can update to ${newest}, and the relay is on ${relay}. A relay is updated by hand, on the machine that runs it, with \`pardner update\`.`;

test("a bot at 0.18.0 with no newer version and a relay at 0.17.0 shows the notice", () => {
  assert.equal(
    relayBehind(bots({ version: "0.18.0", newer: undefined }), "0.17.0"),
    BEHIND("0.18.0", "0.17.0"),
  );
});

test("a bot at 0.17.0 with 0.18.0 out and a relay at 0.17.0 shows the notice", () => {
  assert.equal(
    relayBehind(bots({ version: "0.17.0", newer: "0.18.0" }), "0.17.0"),
    BEHIND("0.18.0", "0.17.0"),
  );
});

test("a relay equal to or above the highest shows none", () => {
  const list = bots({ version: "0.17.0", newer: "0.18.0" });
  assert.equal(relayBehind(list, "0.18.0"), undefined);
  assert.equal(relayBehind(list, "0.19.0"), undefined);
  assert.equal(relayBehind(list, "0.18.0-rc.1"), BEHIND("0.18.0", "0.18.0-rc.1"));
});

test("of two bots the highest decides, and the order does not matter", () => {
  const list = bots(
    { version: "0.17.0", newer: undefined },
    { version: "0.18.0", newer: undefined },
  );
  assert.equal(relayBehind(list, "0.17.0"), BEHIND("0.18.0", "0.17.0"));
  assert.equal(relayBehind([...list].reverse(), "0.17.0"), BEHIND("0.18.0", "0.17.0"));
  assert.equal(relayBehind(list, "0.18.0"), undefined);
});

test("a bot with a dev build is ignored, so a person whose bots all carry one gets none", () => {
  assert.equal(relayBehind(bots({ version: "0.18.0", build: "abc1234" }), "0.17.0"), undefined);
  const mixed = bots(
    { version: "0.19.0", newer: undefined, build: "abc1234" },
    { version: "0.18.0", newer: undefined },
  );
  assert.equal(relayBehind(mixed, "0.17.0"), BEHIND("0.18.0", "0.17.0"));
});

test("no relay version, no bot or no version that reads is no notice, and the junk never crowns itself", () => {
  const list = bots({ version: "0.18.0", newer: undefined });
  assert.equal(relayBehind(list, undefined), undefined);
  assert.equal(relayBehind([], "0.17.0"), undefined);
  assert.equal(relayBehind(bots({ version: undefined, newer: undefined }), "0.17.0"), undefined);
  assert.equal(relayBehind(bots({ version: "dev", newer: undefined }), "0.17.0"), undefined);
  assert.equal(relayBehind(list, "dev"), undefined);
  const junk = bots({ version: "0.18.0", newer: undefined }, { version: "zzz", newer: undefined });
  assert.equal(relayBehind(junk, "0.17.0"), BEHIND("0.18.0", "0.17.0"));
});

test("a bot's newer version wins over its own when both are there, and the notice is about the highest", () => {
  const list = bots({ version: "0.18.0", newer: "0.19.0" });
  assert.equal(relayBehind(list, "0.18.0"), BEHIND("0.19.0", "0.18.0"));
});

const KEY = "1a2b3c4d";
const own = (more: Partial<AppUpdate> = {}): AppUpdate => ({
  keys: [KEY],
  working: false,
  ...more,
});
const offer = (more: Partial<NonNullable<AppUpdate["offer"]>> = {}) => ({
  version: "0.19.0",
  ...more,
});

test("a build with no updater says nothing of the app's update, and no button", () => {
  assert.equal(appUpdateView(undefined, [bot()], "0.17.0"), undefined);
});

test("the first 8 digits of each carried key are shown, and an app with none says it cannot update itself", () => {
  assert.deepEqual(appUpdateView(own({ keys: [KEY, "5e6f7a8b"] }), [], undefined)?.notes, [
    `Update keys: ${KEY}, 5e6f7a8b.`,
  ]);
  assert.deepEqual(appUpdateView(own(), [], undefined)?.notes, [`Update key: ${KEY}.`]);
  const none = appUpdateView(own({ keys: [] }), [], undefined);
  assert.deepEqual(none?.notes, ["This app carries no update key, so it cannot update itself."]);
  assert.equal(none?.button, undefined);
});

test("an offer says its version and that the signature was verified, with the drafts sentence beside the button", () => {
  const view = appUpdateView(own({ offer: offer() }), [bot()], "0.17.0");
  assert.deepEqual(view?.notes, [
    "Version 0.19.0 is out. Signature verified.",
    DRAFTS_SENTENCE,
    `Update key: ${KEY}.`,
  ]);
  assert.deepEqual(view?.button, { label: "Update", disabled: false });
  assert.equal(DRAFTS_SENTENCE, "The app restarts; unsent drafts and failed sends are lost.");
});

test("an updater that finds nothing newer than an app below a bot's version says the bot's, the highest one", () => {
  const nothing = own({ failure: "version" });
  const said = (bots: BotVersion[], app: string | undefined = "0.17.0", update = nothing) =>
    appUpdateView(update, bots, undefined, app)?.notes.filter((note) => note.startsWith("A bot "));
  const note = (version: string) => [
    `A bot reports that version ${version} is out, and this app is on 0.17.0.`,
  ];
  // The newer version a bot's check found, else the one it runs; the highest of them, compared by number.
  assert.deepEqual(said([bot({ newer: "0.18.0" })]), note("0.18.0"));
  assert.deepEqual(said([bot({ version: "0.18.0", newer: undefined })]), note("0.18.0"));
  assert.deepEqual(
    said([
      bot({ newer: "0.100.0" }),
      bot({ newer: "0.99.0" }),
      bot({ old: true, newer: "0.18.0" }),
    ]),
    note("0.100.0"),
  );
  assert.deepEqual(appUpdateView(nothing, [bot()], undefined, "0.17.0")?.notes, [
    "No newer version of Pardner is available for this Mac.",
    "A bot reports that version 0.18.0 is out, and this app is on 0.17.0.",
    `Update key: ${KEY}.`,
  ]);
  // Nothing to say: the app is on it or above, no bot, a development pack (a version that may not be published), no version to compare.
  assert.deepEqual(said([bot({ newer: undefined })]), []);
  assert.deepEqual(said([bot({ newer: "0.18.0" })], "0.18.0"), []);
  assert.deepEqual(said([bot({ newer: "0.18.0" })], "0.19.0"), []);
  assert.deepEqual(said([]), []);
  assert.deepEqual(said([bot({ build: "abc1234" })]), []);
  assert.deepEqual(said([bot({ newer: "latest", version: undefined })]), []);
  assert.deepEqual(appUpdateView(nothing, [bot()], undefined, undefined)?.notes.length, 2);
  // Only an updater that looked and found nothing newer: not one that could not look, nor one with an offer.
  for (const failure of ["manifest", "signature", "download"] as const)
    assert.deepEqual(said([bot()], "0.17.0", own({ failure })), [], failure);
  assert.deepEqual(said([bot()], "0.17.0", own({ offer: offer() })), []);
  assert.deepEqual(said([bot()], "0.17.0", own()), []);
});

test("no offer, no `Signature verified` and no button: a failed check never says the signature held", () => {
  for (const failure of ["manifest", "signature", "version"] as const) {
    const view = appUpdateView(own({ failure }), [bot()], undefined);
    assert.equal(view?.button, undefined, failure);
    assert.ok(!view?.notes.some((note) => note.includes("Signature verified")), failure);
    assert.ok(!view?.notes.includes(DRAFTS_SENTENCE), failure);
  }
});

test("every state the update can end in has its own sentence, and each says whether anything was installed", () => {
  const states = [
    ...(["manifest", "signature", "version", "download", "folder", "bundle"] as const).map(
      (failure) => own({ failure, offer: offer() }),
    ),
    ...(["blocked", "permission", "restored", "lost"] as const).map((swap) => own({ swap })),
  ];
  const sentences = states.map((state) => appUpdateView(state, [], undefined)?.notes[0]);
  assert.equal(new Set(sentences).size, 10);
  for (const sentence of sentences) assert.ok(sentence && sentence.length > 20, sentence);
});

test("`Nothing was installed.` ends the sentences of a started update that failed, not those of a check: no update was started at launch", () => {
  const said = (failure: "manifest" | "signature" | "download" | "folder" | "bundle") =>
    appUpdateView(own({ failure }), [], undefined)?.notes[0];
  for (const failure of ["manifest", "signature"] as const)
    assert.ok(!said(failure)?.includes("Nothing was installed"), failure);
  for (const failure of ["download", "folder", "bundle"] as const)
    assert.ok(said(failure)?.endsWith(" Nothing was installed."), failure);
});

test("a finished update says `Updated to` the version, and a failed offer keeps its button for the owner to press again", () => {
  assert.equal(
    appUpdateView(own({ done: "0.19.0" }), [], undefined)?.notes[0],
    "Updated to 0.19.0.",
  );
  const failed = appUpdateView(own({ offer: offer(), failure: "download" }), [], undefined);
  assert.deepEqual(failed?.button, { label: "Update", disabled: false });
});

test("a press on its way: the button is off, and says what is happening", () => {
  const view = appUpdateView(own({ offer: offer(), working: true }), [], undefined);
  assert.deepEqual(view?.button, { label: "Updating…", disabled: true });
  assert.ok(view?.notes.some((note) => note.startsWith("Downloading and installing 0.19.0")));
});

test("a bot older than the release's minimum blocks the button and says which part to update first", () => {
  const view = appUpdateView(
    own({ offer: offer({ botMin: "0.18.0" }) }),
    [bot({ version: "0.17.0" })],
    "0.18.0",
  );
  assert.equal(view?.button?.disabled, true);
  const note = view?.notes.find((line) =>
    line.startsWith("Version 0.19.0 of the app needs the bot"),
  );
  assert.equal(
    note,
    "Version 0.19.0 of the app needs the bot at 0.18.0 or later, and the bot is 0.17.0. Update the bot first: run `pardner update` on the machine that runs it.",
  );
  assert.equal(view?.button?.reason, note);
});

test("the relay older than the minimum blocks it, and the way out is by hand", () => {
  const view = appUpdateView(own({ offer: offer({ relayMin: "0.18.0" }) }), [bot()], "0.17.0");
  assert.equal(view?.button?.disabled, true);
  assert.match(view?.button?.reason ?? "", /Update the relay first, by whoever runs it, by hand/);
});

test("with several bots one that is too old blocks, though the others pass", () => {
  const bots = [bot({ version: "0.18.0" }), bot({ bot: "cd".repeat(32), version: "0.16.0" })];
  const view = appUpdateView(own({ offer: offer({ botMin: "0.18.0" }) }), bots, undefined);
  assert.equal(view?.button?.disabled, true);
});

test("a relay or a bot whose version is not known warns and keeps the button", () => {
  const view = appUpdateView(own({ offer: offer({ relayMin: "0.18.0" }) }), [bot()], undefined);
  assert.equal(view?.button?.disabled, false);
  assert.ok(view?.notes.some((note) => note.includes("The update is not blocked")));
  const noBots = appUpdateView(own({ offer: offer({ botMin: "0.18.0" }) }), [], undefined);
  assert.equal(noBots?.button?.disabled, false);
  assert.ok(noBots?.notes.some((note) => note.includes("The update is not blocked")));
});

test("minimums that are met, or none, add no sentence", () => {
  const met = appUpdateView(
    own({ offer: offer({ botMin: "0.17.0", relayMin: "0.17.0" }) }),
    [bot({ version: "0.17.0" })],
    "0.17.0",
  );
  assert.deepEqual(met?.button, { label: "Update", disabled: false });
  assert.equal(met?.notes.length, 3);
});

test("while the question about the running work is up there is no Update button: its three buttons answer (#632)", () => {
  const question = {
    rows: [{ channel: "a1".repeat(32), thread: "t-1", title: "", hold: "a turn is running" }],
  };
  assert.equal(updateCall(bot({ question })), undefined);
});
