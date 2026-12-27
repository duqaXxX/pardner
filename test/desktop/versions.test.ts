/**
 * The main process's side of the versions (`desktop/main/versions.ts`): what the main window tells is kept and told to Settings, an
 * update asked in Settings goes back to the main window, a notification names each new version once, and a bot's first message of a
 * launch carries a notice when it has an update.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  AppUpdate,
  ArgOf,
  BotVersion,
  Prefs,
  Versions,
  WindowKind,
} from "../../app/host-interface.ts";
import { endsPairing, followingPhases } from "../../app/main/composer-drafts.ts";
import { DEFAULT_PREFS, type PrefsChange } from "../../desktop/main/prefs.ts";
import { appBuild, createVersions, UPDATES_NOTICE } from "../../desktop/main/versions.ts";

const BOT = "ab".repeat(32);
const OTHER = "cd".repeat(32);

const bot = (id: string, more: Partial<BotVersion> = {}): BotVersion => ({
  bot: id,
  served: true,
  version: "0.17.0",
  phase: { kind: "idle" },
  relays: [],
  old: false,
  asking: false,
  ...more,
});

function harness(prefs: Partial<Prefs> = {}) {
  let stored: Prefs = { ...DEFAULT_PREFS, ...prefs };
  const open = new Set<WindowKind>(["main", "settings"]);
  const ended: ((kind: WindowKind) => void)[] = [];
  const delivered: [string, unknown][] = [];
  const notes: ArgOf<"notify:show">[] = [];
  const writes: unknown[] = [];
  let pressed = 0;
  const versions = createVersions({
    router: {
      deliver: (event: string, payload: unknown) => void delivered.push([event, payload]),
      has: (kind: WindowKind) => open.has(kind),
      onEnd: (listener: (kind: WindowKind) => void) => void ended.push(listener),
    },
    prefs: { get: async () => stored },
    storePrefs: async (change: PrefsChange) => {
      writes.push(change);
      stored = { ...stored, ...change } as Prefs;
    },
    notify: (note) => void notes.push(note),
    pressApp: () => {
      pressed++;
    },
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  /** A window of `kind` ends, as the router tells. */
  const end = (kind: WindowKind) => {
    open.delete(kind);
    for (const listener of ended) listener(kind);
  };
  return {
    versions,
    delivered,
    notes,
    writes,
    settle,
    end,
    pressed: () => pressed,
    stored: () => stored,
  };
}

const state = (...bots: BotVersion[]): Versions => ({ app: "0.9.0", bots });

test("the state the main window tells is told to Settings as it is", async () => {
  const h = harness();
  const told = state(bot(BOT, { newer: "0.18.0" }));
  h.versions.tell(told);
  assert.deepEqual(h.delivered, [["versions:changed", told]]);
});

test("the app's own update is told with the bots' state, and what a page tells never carries one", () => {
  const h = harness();
  const update: AppUpdate = { keys: ["1a2b3c4d"], working: false };
  h.versions.setAppUpdate(update);
  h.versions.tell(state(bot(BOT)));
  assert.deepEqual(h.delivered.at(-1), [
    "versions:changed",
    { ...state(bot(BOT)), appUpdate: update },
  ]);
  // A state told by the main window with an update of its own: the main process's is the one shown.
  const forged = { keys: ["deadbeef"], working: true };
  h.versions.tell({ ...state(bot(BOT)), appUpdate: forged });
  assert.deepEqual(h.delivered.at(-1), [
    "versions:changed",
    { ...state(bot(BOT)), appUpdate: update },
  ]);
  const bare = harness();
  bare.versions.tell({ ...state(), appUpdate: forged });
  assert.deepEqual(bare.delivered, [["versions:changed", state()]], "a development build has none");
});

test("a page cannot tell that the versions are unread: its own mark is dropped", () => {
  const h = harness();
  h.versions.setAppUpdate({ keys: ["1a2b3c4d"], working: false });
  h.versions.tell({ ...state(), unread: true });
  const told = h.delivered.at(-1)?.[1] as Versions | undefined;
  assert.equal(told?.unread, undefined);
  assert.ok(!("unread" in (told ?? {})));
});

test("the app's own update told before the main window has read the versions says they are unread, and the first state it tells ends that", () => {
  const h = harness();
  const update: AppUpdate = { keys: ["1a2b3c4d"], working: false };
  h.versions.setAppUpdate(update);
  assert.deepEqual(h.delivered, [
    ["versions:changed", { bots: [], appUpdate: update, unread: true }],
  ]);
  h.versions.tell(state());
  assert.deepEqual(h.delivered.at(-1), ["versions:changed", { ...state(), appUpdate: update }]);
  const unreadOfLast = () => (h.delivered.at(-1)?.[1] as Versions | undefined)?.unread;
  h.versions.setAppUpdate({ ...update, working: true });
  assert.equal(
    unreadOfLast(),
    undefined,
    "a later change of the update does not unread what was read",
  );
  h.end("main");
  assert.equal(unreadOfLast(), undefined, "what was last said stays read");
});

test("the app's Update press goes to the updater and not to the main window", () => {
  const h = harness();
  h.versions.act({ is: "update-app" });
  assert.equal(h.pressed(), 1);
  assert.deepEqual(h.delivered, []);
  h.versions.act({ is: "update", bot: BOT });
  assert.equal(h.pressed(), 1, "a bot's press is not the app's");
});

test("an Update pressed in Settings goes to the main window, which asks the bot", () => {
  const h = harness();
  h.versions.act({ is: "update", bot: BOT });
  assert.deepEqual(h.delivered, [["versions:ask", { is: "update", bot: BOT }]]);
  h.versions.act({ is: "update", bot: BOT, restart: "now" });
  assert.deepEqual(h.delivered.at(-1), [
    "versions:ask",
    { is: "update", bot: BOT, restart: "now" },
  ]);
});

test("a newer version is notified once: the same set again, or a smaller one, says nothing more", async () => {
  const h = harness();
  h.versions.tell(state(bot(BOT, { newer: "0.18.0" })));
  await h.settle();
  assert.equal(h.notes.length, 1);
  assert.equal(h.notes[0]?.id, UPDATES_NOTICE);
  assert.match(h.notes[0]?.body ?? "", /0\.18\.0/);
  assert.deepEqual(h.writes, [{ updateNotified: "0.18.0" }]);
  h.versions.tell(state(bot(BOT, { newer: "0.18.0" }), bot(OTHER, { newer: "0.18.0" })));
  h.versions.tell(state(bot(BOT)));
  await h.settle();
  assert.equal(h.notes.length, 1);
});

test("a version that is new is notified, with the set of them all, as one string", async () => {
  const h = harness({ updateNotified: "0.18.0" });
  h.versions.tell(state(bot(BOT, { newer: "0.18.0" }), bot(OTHER, { newer: "0.19.0" })));
  await h.settle();
  assert.equal(h.notes.length, 1);
  assert.match(h.notes[0]?.body ?? "", /0\.18\.0.*0\.19\.0/);
  assert.deepEqual(h.writes, [{ updateNotified: "0.18.0 0.19.0" }]);
});

test("nothing is notified with no newer version, with Notifications off, or with the Updates kind off", async () => {
  const none = harness();
  none.versions.tell(state(bot(BOT)));
  const all = harness({ notifications: false });
  all.versions.tell(state(bot(BOT, { newer: "0.18.0" })));
  const kind = harness({ notifyUpdates: false });
  kind.versions.tell(state(bot(BOT, { newer: "0.18.0" })));
  await none.settle();
  for (const h of [none, all, kind]) {
    assert.equal(h.notes.length, 0);
    assert.deepEqual(h.writes, []);
  }
});

test("the master switch the menu panel tells, which every device shares, gates the Updates notification over this Mac's own", async () => {
  const off = harness();
  off.versions.master(false);
  off.versions.tell(state(bot(BOT, { newer: "0.18.0" })));
  const on = harness({ notifications: false });
  on.versions.master(true);
  on.versions.tell(state(bot(BOT, { newer: "0.18.0" })));
  const kind = harness({ notifyUpdates: false });
  kind.versions.master(true);
  kind.versions.tell(state(bot(BOT, { newer: "0.18.0" })));
  await off.settle();
  assert.deepEqual(
    [off.notes.length, on.notes.length, kind.notes.length],
    [0, 1, 0],
    "`Updates` stays this Mac's own",
  );
});

test("a state judged with the switch off is not the launch's turn: the shared switch learnt on later has the notice", async () => {
  const h = harness({ notifications: false });
  // The menu panel tells this Mac's own switch until it has read the shared one.
  h.versions.master(false);
  h.versions.tell(state(bot(BOT, { newer: "0.18.0" })));
  await h.settle();
  assert.equal(h.notes.length, 0, "control: off so far");
  h.versions.master(true);
  await h.settle();
  assert.equal(h.notes.length, 1, "with no new state from the main window");
  h.versions.master(true);
  h.versions.tell(state(bot(BOT, { newer: "0.19.0" })));
  await h.settle();
  assert.equal(h.notes.length, 1, "one a launch");
});

test("two states told at once notify once", async () => {
  const h = harness();
  h.versions.tell(state(bot(BOT, { newer: "0.18.0" })));
  h.versions.tell(state(bot(BOT, { newer: "0.18.0" }), bot(OTHER, { newer: "0.18.0" })));
  await h.settle();
  assert.equal(h.notes.length, 1);
});

test("a bot's first message of a launch has a notice when it has an update, and the second has none", () => {
  const h = harness();
  h.versions.tell(state(bot(BOT, { newer: "0.18.0", relays: [{ name: "r", version: "0.17.0" }] })));
  const first = h.versions.banner(BOT);
  assert.equal(first?.bot, BOT);
  assert.match(first?.words ?? "", /0\.17\.0/);
  assert.match(first?.words ?? "", /0\.18\.0/);
  assert.match(first?.words ?? "", /Settings, About/);
  assert.equal(h.versions.banner(BOT), undefined);
});

test("the words of an update stand while the bot's profile is not read again, and go when it serves no updates", () => {
  const h = harness();
  h.versions.tell(state(bot(BOT, { newer: "0.18.0" })));
  const words = h.versions.banner(BOT);
  assert.equal(words?.stands(), true);
  // A new connection to the relay (the address changed) reads the profiles again: until then nothing says what the bot serves.
  h.versions.tell(state(bot(BOT, { served: false, unread: true, newer: "0.18.0" })));
  assert.equal(words?.stands(), true);
  h.versions.tell(state(bot(BOT, { served: false, newer: "0.18.0" })));
  assert.equal(words?.stands(), false);
});

test("a bot with no update, or one not known, has no notice, and it is kept for when one comes", () => {
  const h = harness();
  h.versions.tell(state(bot(BOT)));
  assert.equal(h.versions.banner(BOT), undefined);
  assert.equal(h.versions.banner(OTHER), undefined);
  h.versions.tell(state(bot(BOT, { newer: "0.18.0" })));
  assert.notEqual(h.versions.banner(BOT), undefined);
});

test("each bot has its own notice, and a bot with no version known says so", () => {
  const h = harness();
  const { version: _, ...unknown } = bot(OTHER, { newer: "0.18.0" });
  h.versions.tell(state(bot(BOT, { newer: "0.18.0" }), unknown));
  assert.notEqual(h.versions.banner(BOT), undefined);
  const other = h.versions.banner(OTHER);
  assert.notEqual(other, undefined);
  assert.match(other?.words ?? "", /an older pardner/);
  assert.doesNotMatch(other?.words ?? "", /undefined/);
});

test("a bot whose update the check finds too old has no notice and no notification, and one with a warning has both", async () => {
  const text =
    "Version 0.18.0 of the bot needs the app at 0.19.0 or later, and the app is 0.17.0. Update the app first.";
  const blocked = harness();
  blocked.versions.tell(state(bot(BOT, { newer: "0.18.0", compat: { kind: "too-old", text } })));
  await blocked.settle();
  assert.equal(blocked.versions.banner(BOT), undefined);
  assert.equal(blocked.notes.length, 0);
  const warned = harness();
  warned.versions.tell(state(bot(BOT, { newer: "0.18.0", compat: { kind: "unknown", text } })));
  await warned.settle();
  assert.notEqual(warned.versions.banner(BOT), undefined);
  assert.equal(warned.notes.length, 1);
});

test("a bot that does not serve updates has no notice and no notification: the app has no button for it", async () => {
  const h = harness();
  h.versions.tell(state(bot(BOT, { served: false, newer: "0.18.0" })));
  await h.settle();
  assert.equal(h.versions.banner(BOT), undefined);
  assert.equal(h.notes.length, 0);
});

test("a bot that cannot be updated from the app (a dev copy, no service) has no notice and no notification", async () => {
  const h = harness();
  h.versions.tell(
    state(bot(BOT, { newer: "0.18.0", blocked: "This copy updates outside the chat." })),
  );
  await h.settle();
  assert.equal(h.versions.banner(BOT), undefined);
  assert.equal(h.notes.length, 0);
});

test("a bot running a dev pack has no notice and no notification: it is updated by hand", async () => {
  const h = harness();
  h.versions.tell(state(bot(BOT, { newer: "0.18.0", build: "abc1234" })));
  await h.settle();
  assert.equal(h.versions.banner(BOT), undefined);
  assert.equal(h.notes.length, 0);
  assert.deepEqual(h.writes, []);
});

test("a notification is given once for a launch, at the first state that holds an update: a new version at a later check says nothing", async () => {
  const h = harness();
  h.versions.tell(state(bot(BOT)));
  await h.settle();
  assert.equal(h.notes.length, 0, "no update yet");
  h.versions.tell(state(bot(BOT, { newer: "0.18.0" })));
  await h.settle();
  assert.equal(h.notes.length, 1);
  // The 6-hour check finds a newer one, and another bot comes with its own.
  h.versions.tell(state(bot(BOT, { newer: "0.19.0" }), bot(OTHER, { newer: "0.20.0" })));
  await h.settle();
  assert.equal(h.notes.length, 1, "no second one in this launch");
  assert.deepEqual(h.writes, [{ updateNotified: "0.18.0" }]);
});

test("the first state that holds an update ends the launch's turn, also when it is not notified", async () => {
  const known = harness({ updateNotified: "0.18.0" });
  known.versions.tell(state(bot(BOT, { newer: "0.18.0" })));
  await known.settle();
  known.versions.tell(state(bot(BOT, { newer: "0.19.0" })));
  await known.settle();
  assert.equal(known.notes.length, 0, "the launch's turn was the first state");
});

test("a new launch notifies a version that is new, and a version already notified says nothing again", async () => {
  const first = harness();
  first.versions.tell(state(bot(BOT, { newer: "0.18.0" })));
  await first.settle();
  const next = harness({ updateNotified: first.stored().updateNotified });
  next.versions.tell(state(bot(BOT, { newer: "0.18.0" })));
  await next.settle();
  assert.equal(next.notes.length, 0, "the same version across launches");
  const later = harness({ updateNotified: first.stored().updateNotified });
  later.versions.tell(state(bot(BOT, { newer: "0.19.0" })));
  await later.settle();
  assert.equal(later.notes.length, 1);
});

test("a bot that is installing or restarting is not one to update, and one whose update failed is, since it may be tried again", async () => {
  const going = harness();
  going.versions.tell(
    state(
      bot(BOT, { newer: "0.18.0", phase: { kind: "installing", version: "0.18.0" } }),
      bot(OTHER, { newer: "0.18.0", phase: { kind: "restarting", version: "0.18.0" } }),
    ),
  );
  await going.settle();
  assert.equal(going.notes.length, 0);
  assert.equal(going.versions.banner(BOT), undefined);
  assert.equal(going.versions.banner(OTHER), undefined);
  const failed = harness();
  failed.versions.tell(
    state(bot(BOT, { newer: "0.18.0", phase: { kind: "failed", version: "0.18.0", text: "no" } })),
  );
  await failed.settle();
  assert.equal(failed.notes.length, 1);
  assert.notEqual(failed.versions.banner(BOT), undefined);
});

test("when the main window ends, every bot is marked old and not asking, and Settings is told", () => {
  const h = harness();
  h.versions.tell(
    state(bot(BOT, { newer: "0.18.0", asking: true }), bot(OTHER, { newer: "0.18.0" })),
  );
  h.delivered.length = 0;
  h.end("settings");
  assert.deepEqual(h.delivered, [], "another window's end says nothing");
  h.end("main");
  assert.equal(h.delivered.length, 1);
  const [event, told] = h.delivered.at(-1) as unknown as [string, Versions];
  assert.equal(event, "versions:changed");
  assert.deepEqual(
    told.bots.map(({ old, asking }) => ({ old, asking })),
    [
      { old: true, asking: false },
      { old: true, asking: false },
    ],
  );
  assert.equal(told.app, "0.9.0");
});

test("an Update pressed with no main window is answered with a sentence on the bot, and asks nothing", () => {
  const h = harness();
  h.versions.tell(state(bot(BOT, { newer: "0.18.0" })));
  h.end("main");
  h.delivered.length = 0;
  h.versions.act({ is: "update", bot: BOT });
  assert.equal(
    h.delivered.some(([event]) => event === "versions:ask"),
    false,
  );
  const [event, told] = h.delivered.at(-1) as unknown as [string, Versions];
  assert.equal(event, "versions:changed");
  assert.match(told.bots[0]?.refusal ?? "", /main window/i);
  assert.equal(told.bots[0]?.asking, false);
});

test("an Update pressed for a bot that is not listed, with no main window, says nothing more", () => {
  const h = harness();
  h.end("main");
  h.delivered.length = 0;
  h.versions.act({ is: "update", bot: BOT });
  assert.deepEqual(h.delivered, []);
});

test("a development app keeps its commit when the pairing ends, as it keeps its version", () => {
  const h = harness();
  h.versions.tell({ ...state(bot(BOT)), appBuild: "abcdef1" });
  h.delivered.length = 0;
  h.versions.clear();
  assert.deepEqual(h.delivered, [
    ["versions:changed", { app: "0.9.0", appBuild: "abcdef1", bots: [] }],
  ]);
});

test("the state is cleared when the pairing ends, and the notices of a bot start again", () => {
  const h = harness();
  h.versions.tell(state(bot(BOT, { newer: "0.18.0" })));
  assert.notEqual(h.versions.banner(BOT), undefined);
  h.delivered.length = 0;
  h.versions.clear();
  assert.deepEqual(h.delivered, [["versions:changed", { app: "0.9.0", bots: [] }]]);
  assert.equal(h.versions.banner(BOT), undefined, "no bot is known");
  h.versions.tell(state(bot(BOT, { newer: "0.18.0" })));
  assert.notEqual(
    h.versions.banner(BOT),
    undefined,
    "a new pairing's first message has its notice",
  );
});

test("the phases of the link clear the versions when a pairing ends, and a link that restarts ends none", () => {
  const cleared: string[] = [];
  const follow = followingPhases(
    { publishPhase: () => {} },
    { phase: () => {} },
    { phase: () => {} },
    { clear: () => void cleared.push("cleared") },
  );
  follow({ is: "starting" });
  follow({ is: "starting" }, true);
  assert.deepEqual(cleared, []);
  const ending = { is: "unpaired" } as const;
  assert.equal(endsPairing(ending), true);
  follow(ending);
  assert.deepEqual(cleared, ["cleared"]);
});

test("the app's build is the commit its manifest carries, as seven to forty hex digits, and nothing else", () => {
  assert.equal(appBuild({ build: "abcdef1" }), "abcdef1");
  assert.equal(appBuild({ build: "a".repeat(40) }), "a".repeat(40));
  for (const build of ["abcdef", "a".repeat(41), "ABCDEF1", "abcdef1 ", "", 7, null, undefined])
    assert.equal(appBuild({ build }), undefined, JSON.stringify(build));
  assert.equal(appBuild({}), undefined, "a release's manifest has none");
});

test("with the main window gone the question about the running work goes too: nothing could answer it (#632)", () => {
  const h = harness();
  const question = {
    rows: [{ channel: "a1".repeat(32), thread: "t-1", title: "", hold: "a turn is running" }],
  };
  h.versions.tell(state(bot(BOT, { newer: "0.18.0", question })));
  h.delivered.length = 0;
  h.end("main");
  const [, told] = h.delivered.at(-1) as unknown as [string, Versions];
  assert.equal("question" in (told.bots[0] as object), false);
});
