/**
 * The scenarios of R2b: the Swift tests of the reading model that need the channel (`channel.ts`) and the model (`reading.ts`): routing, controls and
 * hidden words, a bot's state, a bind answer, a panel's request, a click, deletions, drops and rebuilds, names, the arrangement, profiles and usage.
 * Each is written as its Swift test writes it, with the test's own assertions where the page's model can answer them; the Swift recorder folds the
 * same steps and `parity.test.ts` compares the whole model after each. `scenarios.ts` holds the thread's.
 */
import assert from "node:assert/strict";
import type { Channel } from "../../../../desktop/pages/shared/reading/channel.ts";
import {
  apiBots,
  channelNames,
  messageAt,
  sessions,
  windows,
} from "../../../../desktop/pages/shared/reading/derived.ts";
import { fromHex, type Ref } from "../../../../desktop/pages/shared/reading/ids.ts";
import { personIcon, personName } from "../../../../desktop/pages/shared/reading/reading.ts";
import { entries, type Thread } from "../../../../desktop/pages/shared/reading/thread.ts";
import { fileView, filled, hexOf } from "../fixtures.ts";
import {
  ask,
  BOB,
  bytes,
  diffPreview,
  inThread,
  key,
  PERMISSION,
  prompt,
  replied,
  STRANGER,
  scenario,
  start,
  turn,
  update,
} from "./scenarios.ts";
import { ALICE, BOT, refOfBytes, type World } from "./world.ts";

const CHANNEL = hexOf(1, 32);
const OTHER_BOT = BOB;

/** The channel the case folds into. */
const ch = (w: World): Channel => {
  const channel = w.model.channels.get(CHANNEL);
  assert.ok(channel, "the channel is held");
  return channel;
};
const thread = (w: World, root: Ref): Thread | undefined => ch(w).threads.get(key(root));
const own = (w: World) => w.setOwnDevices([ALICE]);
const refBytes = ({ device, name }: Ref) => ({ device: fromHex(device), name: fromHex(name) });

/** The `dropped` effect of the link: a channel and the references it let go of. */
const dropped = (gone: Ref[], channel = filled(1, 32)) => ({ channel, gone: gone.map(refBytes) });

/** A bot's name for a channel's setup, as the state (kind 8) and the answers to `/bind` carry it. */
const state = (o: Record<string, unknown> = {}) => ({
  folder: "/srv/code/demo",
  state: "usable",
  defaults: { model: "a", effort: "a", mode: "normal" },
  working: [],
  ...o,
});
const DEFAULTS_A = { model: "a", effort: "a", mode: "normal" };
const DEFAULTS_B = { model: "b", effort: "b", mode: "plan" };

// MARK: ConversationTests, deletions, withdrawals, rebuilds, drops

scenario(
  "a-deletion-takes-what-it-covers-and-nothing-is-drawn-in-its-place",
  ["ConversationTests.testADeletionTakesWhatItCoversAndNothingIsDrawnInItsPlace"],
  (w) => {
    const first = prompt(w, "one");
    const started = start(w, first);
    const answer = refOfBytes(BOT, 0xaa);
    const part = w.deliver({
      kind: 4,
      from: BOT,
      json: { thread: key(first), markdown: "Done." },
      re: answer,
    });
    const other = prompt(w, "two");
    assert.equal(ch(w).timeline.length, 2);
    w.take(w.deletion([first, started, part]));
    assert.equal(ch(w).timeline.length, 1, "the other thread stays");
    assert.equal(thread(w, first), undefined, "the thread whose root went is no thread");
    assert.notEqual(thread(w, other), undefined);
    assert.deepEqual(
      ch(w).messages.map((m) => m.key),
      [key(other)],
    );
  },
);

scenario(
  "a-deletion-in-the-same-batch-takes-a-message-that-came-at-a-place-already-passed",
  ["ConversationTests.testADeletionInTheSameBatchTakesAMessageThatCameAtAPlaceAlreadyPassed"],
  (w) => {
    const early = w.deliver({ kind: 2, from: ALICE, json: { text: "early" }, to: BOT, at: 20 });
    w.deliver({ kind: 2, from: ALICE, json: { text: "late" }, to: BOT, at: 30 });
    const between = refOfBytes(ALICE, 25);
    w.take(
      w.view({ kind: 2, from: ALICE, json: { text: "between" }, to: BOT }, 25),
      w.deletion([between, early]),
    );
    assert.deepEqual(
      ch(w).messages.map((m) => m.position),
      [30],
    );
  },
);

scenario(
  "a-deletion-of-a-channel-takes-the-channel",
  ["ConversationTests.testADeletionOfAChannelTakesTheChannel"],
  (w) => {
    prompt(w, "one");
    w.take(w.deletion([], "channel"));
    assert.equal(w.model.channels.get(CHANNEL), undefined);
    assert.deepEqual(
      [...w.model.erased],
      [CHANNEL],
      "a channel that was deleted, as none that left by a reset is",
    );
    w.raw({ do: "incarnation", changed: true });
    assert.deepEqual([...w.model.erased], [CHANNEL], "a new incarnation forgets nothing");
  },
);

scenario(
  "a-message-that-does-not-open-stays-where-its-re-names-whatever-its-header-thread",
  ["ConversationTests.testAMessageThatDoesNotOpenStaysWhereItsReNamesWhateverItsHeaderThread"],
  (w) => {
    const root = prompt(w, "deploy");
    w.deliver({ kind: 4, from: BOT, json: null, thread: root, at: 40 });
    assert.equal(ch(w).timeline.length, 2, "the prompt, and the message that does not open");
    assert.equal(ch(w).timeline.at(-1), 40);
    assert.deepEqual(entries(thread(w, root) as Thread), [], "none is drawn in the thread");
    w.deliver({ kind: 1, from: BOT, json: null, thread: root, re: root, at: 41 });
    assert.equal(ch(w).timeline.length, 2, "a line's text names its prompt by `re`: the thread's");
    assert.equal(entries(thread(w, root) as Thread)[0]?.is, "unreadable");
  },
);

scenario(
  "a-person-cannot-hide-her-own-text-of-the-channels-list-by-withdrawing-it",
  ["ConversationTests.testAPersonCannotHideHerOwnTextOfTheChannelsListByWithdrawingIt"],
  (w) => {
    const hers = w.deliver({ kind: 1, from: ALICE, json: { markdown: "hers" } });
    w.deliver({ kind: 11, from: ALICE, json: { withdrawn: true }, re: hers });
    assert.equal(
      ch(w).timeline.length,
      1,
      "only a bot of the channel takes back a text of its own",
    );
    assert.notEqual(thread(w, hers), undefined);
  },
);

scenario(
  "the-withdrawal-of-a-channel-notice-takes-it-out-of-the-timeline",
  ["ConversationTests.testTheWithdrawalOfAChannelNoticeTakesItOutOfTheTimeline"],
  (w) => {
    prompt(w, "go"); // the bot is one the channel knows by a prompt sent to it
    const notice = w.deliver({
      kind: 1,
      from: BOT,
      json: { say: "notice", markdown: "a channel notice" },
    });
    const other = w.deliver({ kind: 1, from: ALICE, json: { markdown: "hers" } });
    w.deliver({ kind: 11, from: ALICE, json: { withdrawn: true }, re: notice });
    assert.equal(ch(w).timeline.length, 3, "another sender's withdrawal changes nothing");
    w.deliver({ kind: 11, from: BOT, json: { withdrawn: true }, re: other });
    assert.equal(ch(w).timeline.length, 3, "the bot does not withdraw her message");
    w.deliver({ kind: 11, from: BOT, json: { withdrawn: true }, re: notice });
    assert.deepEqual(ch(w).timeline, [10, 12], "only the notice's position left the timeline");
  },
);

scenario(
  "a-message-that-did-not-open-is-shown-in-its-place-then-moves-when-it-opens",
  ["ConversationTests.testAMessageThatDidNotOpenIsShownInItsPlaceThenMovesWhenItOpens"],
  (w) => {
    const root = prompt(w, "x");
    const place = w.position;
    const late = w.deliver({ kind: 1, from: BOT, json: null });
    assert.deepEqual(ch(w).timeline, [10, place], "unreadable, in its place in the channel");
    w.deliver({
      kind: 1,
      from: BOT,
      json: { thread: key(root), say: "say", markdown: "now read" },
      again: true,
      at: place,
      name: late.name,
    });
    assert.deepEqual(ch(w).timeline, [10], "it belongs to its thread");
    assert.equal(ch(w).messages.length, 2, "replaced, not added");
    assert.equal(thread(w, root)?.items.at(-1)?.position, place);
  },
);

scenario(
  "a-body-of-the-wrong-shape-is-unreadable-never-a-crash",
  ["ConversationTests.testABodyOfTheWrongShapeIsUnreadableNeverACrash"],
  (w) => {
    w.deliver({ kind: 2, from: ALICE, json: { text: 42 }, to: BOT });
    w.deliver({ kind: 9, from: BOT, json: { title: "no request" } });
    w.deliver({ kind: 4, from: BOT, json: { markdown: "a part with no re" } });
    assert.deepEqual(
      ch(w).messages.map((m) => m.body.is),
      ["unreadable", "unreadable", "part"],
    );
  },
);

scenario(
  "the-sessions-tab-orders-by-the-last-reply",
  ["ConversationTests.testTheSessionsTabOrdersByTheLastReply"],
  (w) => {
    const first = prompt(w, "first");
    const second = prompt(w, "second");
    start(w, first);
    assert.deepEqual(
      sessions(ch(w)).map((t) => t.key),
      [key(first), key(second)],
      "the bot replied in the first last",
    );
    start(w, second);
    assert.deepEqual(
      sessions(ch(w)).map((t) => t.key),
      [key(second), key(first)],
    );
  },
);

scenario(
  "a-changed-incarnation-empties-nothing",
  ["ConversationTests.testAChangedIncarnationEmptiesNothing"],
  (w) => {
    w.deliver({ kind: 1, from: ALICE, json: { markdown: "hello" } });
    const before = w.model;
    w.raw({ do: "incarnation", first: false, changed: true, incarnation: new Uint8Array(16) });
    assert.equal(
      w.model,
      before,
      "nothing the model holds changed, and the model is the same object",
    );
    w.deliver({ kind: 1, from: ALICE, json: { markdown: "again" } });
    assert.equal(ch(w).messages.length, 2, "what the link tells next joins what is held");
  },
);

scenario(
  "a-drop-takes-what-the-link-let-go-of-and-the-channel-stays",
  ["ConversationTests.testADropTakesWhatTheLinkLetGoOfAndTheChannelStays"],
  (w) => {
    const refs = [0, 1, 2, 3, 4].map((i) =>
      w.deliver({ kind: 1, from: ALICE, json: { markdown: `message ${i}` } }),
    );
    w.event("dropped", dropped(refs.slice(0, 3)));
    assert.deepEqual(
      ch(w).messages.map((m) => m.position),
      [13, 14],
    );
    assert.deepEqual(ch(w).timeline, [13, 14], "the timeline is read again from what is left");
    w.event("dropped", dropped(refs.slice(3)));
    assert.equal(
      ch(w).messages.length,
      0,
      "a channel with nothing held is still known: no emptying",
    );
    w.event("dropped", dropped([refOfBytes(ALICE, 0xee)]));
    assert.notEqual(w.model.channels.get(CHANNEL), undefined);
  },
);

scenario(
  "a-drop-of-an-unknown-channel-changes-nothing",
  ["ConversationTests.testADropOfAnUnknownChannelChangesNothing"],
  (w) => {
    w.deliver({ kind: 1, from: ALICE, json: { markdown: "hello" } });
    const before = w.model;
    w.event("dropped", { channel: filled(0x77, 32), gone: [] });
    w.event("dropped", { gone: [] });
    assert.equal(w.model, before);
  },
);

scenario(
  "a-drop-keeps-the-state-of-a-bot",
  ["ConversationTests.testADropKeepsTheStateOfABot"],
  (w) => {
    w.setOwnBots([BOT]);
    const kept = w.deliver({ kind: 8, from: BOT, json: state() });
    const said = w.deliver({ kind: 1, from: ALICE, json: { markdown: "hello" } });
    assert.equal(ch(w).bound.get(hexOf(BOT, 32))?.bind.folder, "/srv/code/demo");
    w.event("dropped", dropped([kept, said]));
    assert.equal(
      ch(w).bound.get(hexOf(BOT, 32))?.bind.folder,
      "/srv/code/demo",
      "the channel's setup stays",
    );
    assert.deepEqual(
      ch(w).messages.map((m) => m.kind),
      [8],
      "the message is gone, the state is not",
    );
  },
);

const tellProfile = (w: World, fields: Record<string, unknown>) =>
  w.event("profile", { do: "profile", bot: filled(BOT, 32), profile: { name: "mini", ...fields } });
const profileOf = (w: World) => w.model.profiles.get(hexOf(BOT, 32));

scenario(
  "a-profile-carries-the-folders-the-bot-lists-in-its-order",
  ["ConversationTests.testAProfileCarriesTheFoldersTheBotListsInItsOrder"],
  (w) => {
    tellProfile(w, {});
    assert.equal(profileOf(w)?.folders, undefined, "a bot that has not scanned tells no list");
    tellProfile(w, { folders: ["work/b", "Work/a", " spaced "] });
    assert.deepEqual(profileOf(w)?.folders, ["work/b", "Work/a", " spaced "]);
    tellProfile(w, { folders: ["a", "b", "a", "c", "b"] });
    assert.deepEqual(profileOf(w)?.folders, ["a", "b", "c"], "a path listed twice is kept once");
    tellProfile(w, { folders: [] });
    assert.deepEqual(profileOf(w)?.folders, [], "an empty list is a list the bot knows");
  },
);

scenario(
  "a-folder-listed-in-two-spellings-of-one-text-is-kept-once-in-its-first-spelling",
  [
    "Conversation.swift 1073-1076: `unique` is a `Set<String>`, which takes canonical equivalents for one",
  ],
  (w) => {
    const [composed, decomposed] = ["caf\u00e9", "cafe\u0301"];
    tellProfile(w, { folders: [decomposed, "a", composed, "a"] });
    assert.deepEqual(profileOf(w)?.folders, [decomposed, "a"], "the first spelling stays");
    tellProfile(w, { folders: [composed, decomposed] });
    assert.deepEqual(profileOf(w)?.folders, [composed]);
  },
);

scenario(
  "a-profile-carries-the-root-of-its-folders-as-one-pair",
  ["ConversationTests.testAProfileCarriesTheRootOfItsFoldersAsOnePair"],
  (w) => {
    tellProfile(w, { folders: ["app"], root: "/work/my projects" });
    assert.equal(profileOf(w)?.root, "/work/my projects");
    tellProfile(w, { folders: ["app"] });
    assert.equal(profileOf(w)?.root, undefined, "a bot older than the field has none");
    tellProfile(w, { folders: [], root: "/" });
    assert.equal(profileOf(w)?.root, "/");
    tellProfile(w, { root: "/work" });
    assert.equal(profileOf(w)?.root, undefined, "a root with no folders is no pair");
    tellProfile(w, { folders: ["app"], root: 5 });
    assert.equal(profileOf(w)?.root, undefined, "a root that is no text is skipped");
  },
);

scenario(
  "a-profile-carries-the-panels-the-bot-serves",
  ["ConversationTests.testAProfileCarriesThePanelsTheBotServes"],
  (w) => {
    tellProfile(w, {});
    assert.equal(profileOf(w)?.panels, undefined, "a bot older than the field tells none");
    tellProfile(w, { panels: ["files", "later", 3] });
    assert.deepEqual(
      profileOf(w)?.panels,
      ["files", "later"],
      "a value that is no text is skipped",
    );
    tellProfile(w, { panels: [] });
    assert.deepEqual(profileOf(w)?.panels, []);
  },
);

scenario(
  "a-profile-is-shown-then-dropped",
  ["ConversationTests.testAProfileIsShownThenDropped"],
  (w) => {
    w.event("profile", {
      do: "profile",
      bot: filled(BOT, 32),
      profile: { name: "mini", account: { name: "alice@example.com", plan: "max" }, icon: null },
    });
    assert.equal(profileOf(w)?.plan, "max");
    w.event("profile", { do: "profile", bot: filled(BOT, 32), profile: null });
    assert.equal(profileOf(w), undefined);
  },
);

scenario(
  "a-profile-carries-its-model-list-and-an-entry-that-does-not-read-is-left-out",
  ["SessionSettingsTests.testAProfileCarriesItsModelListAndAnEntryThatDoesNotReadIsLeftOut"],
  (w) => {
    const models = [
      { value: "default", name: "Default (recommended)", effort: ["low", "high"], default: true },
      { value: "haiku", name: "Haiku" },
      { value: "two words", name: "Not a value" },
      { name: "No value" },
    ];
    w.event("profile", { bot: filled(BOT, 32), profile: { name: "mini", models } });
    assert.deepEqual(
      profileOf(w)?.models.map((m) => m.value),
      ["default", "haiku"],
    );
    assert.deepEqual(profileOf(w)?.models[0]?.effort, ["low", "high"]);
    w.event("profile", { bot: filled(BOT, 32), profile: { name: "mini" } });
    assert.deepEqual(profileOf(w)?.models, [], "a profile with no list holds none");
  },
);

scenario(
  "a-batch-of-messages-delivered-again-rebuilds-once-in-position-order",
  ["ConversationTests.testABatchOfMessagesDeliveredAgainRebuildsOnceInPositionOrder"],
  (w) => {
    const root = prompt(w, "go");
    const [a, b] = [w.position, w.position + 1];
    w.deliver({ kind: 1, from: BOT, json: null });
    w.deliver({ kind: 1, from: BOT, json: null });
    w.deliver({ kind: 1, from: ALICE, json: { markdown: "later" } });
    const again = (markdown: string, at: number) =>
      w.view(
        {
          kind: 1,
          from: BOT,
          json: { thread: key(root), say: "say", markdown },
          again: true,
        },
        at,
      );
    w.take(again("second", b), again("first", a));
    assert.deepEqual(
      ch(w).messages.map((m) => m.position),
      [10, a, b, b + 1],
    );
    const texts = thread(w, root)?.items.flatMap((i) =>
      i.item === "message" && i.body.is === "text" ? [i.body.markdown] : [],
    );
    assert.deepEqual(texts, ["first", "second"], "in position order, whatever order they came in");
    assert.deepEqual(ch(w).timeline, [10, b + 1]);
  },
);

scenario(
  "sessions-with-the-same-time-keep-one-order",
  ["ConversationTests.testSessionsWithTheSameTimeKeepOneOrder"],
  (w) => {
    const x = prompt(w, "x", {}, 1_700_000_000_000);
    const y = prompt(w, "y", {}, 1_700_000_000_000);
    assert.deepEqual(
      sessions(ch(w)).map((t) => t.key),
      [key(x), key(y)].sort(),
    );
  },
);

scenario(
  "a-verdict-read-in-a-rebuild-finds-its-reply",
  ["ConversationTests.testAVerdictReadInARebuildFindsItsReply"],
  (w) => {
    const s = replied(w);
    // A message delivered at a place already passed rebuilds the channel in position order.
    w.take(
      w.view({ kind: 5, from: BOT, json: { thread: "", markdown: "" }, re: s.reply }, 200),
      w.view({ kind: 1, from: ALICE, json: { markdown: "late" } }, 3),
    );
    assert.equal(thread(w, s.root)?.requests.get(key(s.request))?.is, "answered");
  },
);

// MARK: ConversationTests, control prompts, the bot's line to a top-level prompt, names

/** A stopped turn: a prompt, the bot's work, a `/stop` control and everything the bot writes to it (`stopped` of ConversationTests). */
function stopped(w: World, control = true) {
  const root = prompt(w, "build it");
  start(w, root);
  w.deliver({
    kind: 1,
    from: BOT,
    json: inThread(root, { say: "say", markdown: "working" }),
    re: root,
  });
  const stop = w.deliver({
    kind: 2,
    from: ALICE,
    json: { text: "/stop", thread: key(root), ...(control && { control: true }) },
    to: BOT,
  });
  start(w, stop);
  w.deliver({ kind: 4, from: BOT, json: inThread(root, { markdown: "Stop" }), re: stop });
  w.deliver({
    kind: 1,
    from: BOT,
    json: inThread(root, { say: "tell", markdown: "Stopping" }),
    re: stop,
  });
  w.deliver({ kind: 5, from: BOT, json: inThread(root, { markdown: "Stopped." }), re: stop });
  return { root, stop };
}

scenario(
  "a-control-prompt-its-start-and-its-answer-draw-nothing-and-move-nothing",
  ["ConversationTests.testAControlPromptItsStartAndItsAnswerDrawNothingAndMoveNothing"],
  (w) => {
    const root = prompt(w, "build it");
    start(w, root);
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, { say: "say", markdown: "working" }),
      re: root,
    });
    const before = thread(w, root) as Thread;
    const stop = w.deliver({
      kind: 2,
      from: ALICE,
      json: { text: "/stop", thread: key(root), control: true },
      to: BOT,
    });
    const late = 1_800_000_000_000;
    w.deliver({ kind: 3, from: BOT, json: {}, re: stop, time: late });
    w.deliver({
      kind: 4,
      from: BOT,
      json: inThread(root, { markdown: "Stop" }),
      re: stop,
      time: late,
    });
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, { say: "tell", markdown: "Stopping" }),
      re: stop,
      time: late,
    });
    w.deliver({
      kind: 5,
      from: BOT,
      json: inThread(root, { markdown: "Stopped." }),
      re: stop,
      time: late,
    });
    const after = thread(w, root) as Thread;
    assert.deepEqual(after.items, before.items);
    assert.equal(after.lastReply, before.lastReply);
    assert.equal(ch(w).threads.size, 1);
    assert.deepEqual(ch(w).timeline, [10]);
  },
);

scenario(
  "a-request-naming-a-control-prompt-is-drawn-and-the-session-waits",
  ["ConversationTests.testARequestNamingAControlPromptIsDrawnAndTheSessionWaits"],
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const mode = w.deliver({
      kind: 2,
      from: ALICE,
      json: { text: "/bypass off", thread: key(root), control: true },
      to: BOT,
    });
    const asked = w.deliver({
      kind: 9,
      from: BOT,
      json: inThread(root, { request: { type: "permission" }, title: "Edit?" }),
      re: mode,
    });
    assert.ok(thread(w, root)?.items.some((i) => i.item === "message" && i.key === key(asked)));
  },
);

scenario(
  "the-answer-to-a-mode-word-is-drawn-with-no-prompt-above-it",
  ["ConversationTests.testTheAnswerToAModeWordIsDrawnWithNoPromptAboveIt"],
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const mode = w.deliver({
      kind: 2,
      from: ALICE,
      json: { text: "/bypass on", thread: key(root), control: true },
      to: BOT,
    });
    start(w, mode);
    w.deliver({
      kind: 5,
      from: BOT,
      json: inThread(root, { markdown: "Bypass is not available." }),
      re: mode,
    });
    const items = thread(w, root)?.items ?? [];
    assert.ok(items.some((i) => i.item === "answer" && i.markdown === "Bypass is not available."));
    assert.ok(!items.some((i) => i.item === "message" && i.key === key(mode)));
  },
);

scenario(
  "a-line-of-a-stops-turn-is-still-drawn",
  ["ConversationTests.testALineOfAStopsTurnIsStillDrawn"],
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const stop = w.deliver({
      kind: 2,
      from: ALICE,
      json: { text: "/stop", thread: key(root), control: true },
      to: BOT,
    });
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, { say: "task", task: { title: "Run tests", status: "in_progress" } }),
      re: stop,
    });
    assert.ok(thread(w, root)?.items.some((i) => i.item === "line"));
  },
);

scenario(
  "a-control-prompt-is-held-in-the-messages-and-drawn-nowhere",
  ["ConversationTests.testAControlPromptIsHeldInTheMessagesAndDrawnNowhere"],
  (w) => {
    const s = stopped(w);
    assert.ok(ch(w).messages.some((m) => m.key === key(s.stop) && m.control));
    const items = thread(w, s.root)?.items ?? [];
    assert.ok(!items.some((i) => i.item === "message" && i.key === key(s.stop)));
    assert.ok(!items.some((i) => i.item === "answer"));
  },
);

scenario(
  "the-bots-line-that-answers-a-prompt-settles-it-as-no-session-and-sits-under-it",
  ["ConversationTests.testTheBotsLineThatAnswersAPromptSettlesItAsNoSessionAndSitsUnderIt"],
  (w) => {
    const root = prompt(w, "/bypass on");
    start(w, root);
    assert.equal(thread(w, root)?.settlement, undefined);
    const line = w.deliver({
      kind: 1,
      from: BOT,
      json: { say: "notice", markdown: "Bypass applies inside a session." },
      re: root,
    });
    w.deliver({
      kind: 5,
      from: BOT,
      json: inThread(root, { markdown: "", session: false }),
      re: root,
    });
    assert.equal(thread(w, root)?.settlement, "no-session");
    assert.deepEqual(ch(w).timeline, [10], "the line is no message of the channel");
    assert.equal(thread(w, root)?.items.length, 1);
    const [first] = thread(w, root)?.items ?? [];
    assert.equal(first?.item === "message" && first.key, key(line));
    assert.deepEqual(sessions(ch(w)), [], "never in Sessions");
  },
);

scenario(
  "a-bot-line-with-re-after-the-session-settled-is-an-item-of-its-thread",
  ["ConversationTests.testABotLineWithReAfterTheSessionSettledIsAnItemOfItsThread"],
  (w) => {
    const root = prompt(w, "fix it");
    w.deliver({ kind: 5, from: BOT, json: inThread(root, { markdown: "done" }), re: root });
    w.deliver({
      kind: 1,
      from: BOT,
      json: { say: "notice", markdown: "A late refusal." },
      re: root,
    });
    assert.equal(thread(w, root)?.settlement, "session", "the first sign stands");
    assert.equal(thread(w, root)?.items.length, 2);
    assert.deepEqual(ch(w).timeline, [10], "no line of the channel");
  },
);

scenario(
  "a-line-with-re-from-another-bot-or-a-person-stays-a-channel-line-in-place",
  ["ConversationTests.testALineWithReFromAnotherBotOrAPersonStaysAChannelLineInPlace"],
  (w) => {
    const root = prompt(w, "hi");
    w.deliver({ kind: 1, from: 4, json: { say: "notice", markdown: "another bot" }, re: root });
    w.deliver({ kind: 1, from: ALICE, json: { markdown: "a person" }, re: root });
    assert.equal(thread(w, root)?.settlement, undefined);
    assert.equal(thread(w, root)?.items.length, 0);
    assert.equal(ch(w).timeline.length, 3, "each is a line of the channel");
  },
);

scenario(
  "a-long-line-in-several-texts-draws-each-in-order-under-the-prompt",
  ["ConversationTests.testALongLineInSeveralTextsDrawsEachInOrderUnderThePrompt"],
  (w) => {
    const root = prompt(w, "/help");
    const first = w.deliver({
      kind: 1,
      from: BOT,
      json: { say: "say", markdown: "one" },
      re: root,
    });
    const second = w.deliver({
      kind: 1,
      from: BOT,
      json: { say: "say", markdown: "two" },
      re: root,
    });
    assert.deepEqual(
      thread(w, root)?.items.map((i) => (i as { key: string }).key),
      [key(first), key(second)],
    );
  },
);

scenario(
  "an-older-bot-that-writes-no-flag-and-no-re-keeps-the-old-reading",
  ["ConversationTests.testAnOlderBotThatWritesNoFlagAndNoReKeepsTheOldReading"],
  (w) => {
    const root = prompt(w, "/bind demo");
    start(w, root);
    w.deliver({ kind: 1, from: BOT, json: { say: "notice", markdown: "Bound" } }); // no `re`: a line of the channel
    w.deliver({ kind: 5, from: BOT, json: inThread(root, { markdown: "" }), re: root });
    assert.equal(thread(w, root)?.settlement, "session");
    assert.equal(sessions(ch(w)).length, 1);
  },
);

scenario(
  "the-line-and-the-answer-settle-the-same-whatever-the-batch-order",
  ["ConversationTests.testTheLineAndTheAnswerSettleTheSameWhateverTheBatchOrder"],
  (w) => {
    const root = prompt(w, "/help");
    w.deliver({
      kind: 5,
      from: BOT,
      json: inThread(root, { markdown: "", session: false }),
      re: root,
    });
    w.deliver({ kind: 1, from: ALICE, json: { markdown: "later" }, at: 13 });
    // The line arrives at a place already passed: the channel is read again in position order, the line before the answer.
    w.deliver({
      kind: 1,
      from: BOT,
      json: { say: "say", markdown: "late" },
      re: root,
      again: true,
      at: 12,
    });
    assert.equal(thread(w, root)?.settlement, "no-session");
    assert.equal(thread(w, root)?.items.length, 1);
    assert.deepEqual(ch(w).timeline, [10, 13]);
  },
);

const named = (
  kind: number,
  target: Uint8Array,
  name: unknown,
  extra: Record<string, unknown> = {},
) => ({
  kind,
  target,
  name,
  ...extra,
});
const told = (...entries: unknown[]) => ({ do: "names", names: entries });

scenario(
  "the-names-the-link-tells-are-kept-by-the-id-they-name",
  ["ConversationTests.testTheNamesTheLinkTellsAreKeptByTheIdTheyName"],
  (w) => {
    const [channel, person, device] = [filled(1, 32), filled(2, 32), filled(3, 32)];
    w.event(
      "names",
      told(named(14, channel, "docs"), named(15, person, "Ada"), named(16, device, "Mac one")),
    );
    assert.equal(w.model.names.channels.get(hexOf(1, 32)), "docs");
    assert.equal(w.model.names.persons.get(hexOf(2, 32)), "Ada");
    assert.equal(w.model.names.devices.get(hexOf(3, 32)), "Mac one");
    w.event("names", told(named(14, channel, null)));
    assert.equal(
      w.model.names.channels.get(hexOf(1, 32)),
      undefined,
      "a name that no longer shows is dropped",
    );
    assert.equal(w.model.names.persons.get(hexOf(2, 32)), "Ada", "the others stay");
  },
);

scenario(
  "the-persons-picture-is-kept-with-its-name-and-dropped-when-none-shows",
  ["ConversationTests.testThePersonsPictureIsKeptWithItsNameAndDroppedWhenNoneShows"],
  (w) => {
    const [person, device] = [filled(2, 32), filled(3, 32)];
    assert.equal(personIcon(w.model.names), undefined);
    w.event(
      "names",
      told(
        named(15, person, "Ada", { icon: new Uint8Array([1, 2, 3]) }),
        named(16, device, "Mac one"),
      ),
    );
    assert.deepEqual([...(personIcon(w.model.names) ?? [])], [1, 2, 3]);
    assert.equal(personName(w.model.names), "Ada");
    w.event("names", told(named(15, person, "Ada", { icon: null })));
    assert.equal(
      personIcon(w.model.names),
      undefined,
      "a profile with no picture shows the initial",
    );
    w.event("names", told(named(15, person, "Ada", { icon: new Uint8Array([4]) })));
    w.event("names", told(named(15, person, null, { icon: null })));
    assert.equal(
      personIcon(w.model.names),
      undefined,
      "a profile the link no longer shows takes its picture with its name",
    );
    assert.equal(personName(w.model.names), undefined);
  },
);

const written = (o: Record<string, unknown> = {}) => ({
  do: "profile-write",
  current: true,
  behind: false,
  base: true,
  pending: null,
  notApplied: false,
  ...o,
});

scenario(
  "the-profile-write-state-is-kept-and-the-pane-stands-on-the-pending-entry-first",
  ["ConversationTests.testTheProfileWriteStateIsKeptAndThePaneStandsOnThePendingEntryFirst"],
  (w) => {
    w.setOwnDevices([]); // a step before any effect: the profile shown before any is told
    w.event("names", told(named(15, filled(2, 32), "Ada", { icon: new Uint8Array([9]) })));
    w.event("profile-write", written());
    assert.equal(w.model.profileShown.name, "Ada");
    w.event("profile-write", written({ pending: { name: "Ada L", icon: null }, notApplied: true }));
    assert.equal(w.model.profileShown.name, "Ada L");
    assert.equal(
      w.model.profileShown.icon,
      undefined,
      "the entry's own `null` picture is a removal",
    );
    w.event("profile-write", written({ current: false, behind: true, base: false }));
    assert.equal(w.model.profileShown.name, "Ada");
    assert.equal(w.model.profileShown.behind, true);
  },
);

scenario("the-own-app-ids-are-readable", ["ConversationTests.testTheOwnAppIdsAreReadable"], (w) => {
  w.setOwnDevices([6]);
  assert.deepEqual([...w.model.ownApps], [hexOf(6, 32)]);
});

scenario(
  "the-names-of-the-persons-channels-leave-out-a-deleted-one",
  ["ConversationTests.testTheNamesOfThePersonsChannelsLeaveOutADeletedOne"],
  (w) => {
    const other = filled(0x77, 32);
    w.event("names", told(named(14, filled(1, 32), "demo2"), named(14, other, "docs")));
    prompt(w, "one");
    assert.deepEqual(
      [...channelNames(w.model)],
      [
        [CHANNEL, "demo2"],
        [hexOf(0x77, 32), "docs"],
      ],
    );
    w.take(w.deletion([], "channel"));
    assert.equal(w.model.names.channels.get(CHANNEL), "demo2", "the log still names it");
    assert.deepEqual(
      [...channelNames(w.model)],
      [[hexOf(0x77, 32), "docs"]],
      "a deleted channel holds no name",
    );
  },
);

// MARK: ConversationTests, the bind answer

/** A `/bind` prompt and the bot's line under it, which carries the bind field unless `bind` is null (`bindAnswer` of ConversationTests). */
function bindAnswerOf(
  w: World,
  o: {
    text?: string;
    bind?: Record<string, unknown> | null;
    from?: number;
    markdown?: string;
  } = {},
): Ref {
  const root = w.deliver({
    kind: 2,
    from: ALICE,
    json: { text: o.text ?? "/bind /srv/code/demo" },
    to: BOT,
  });
  const bind = o.bind === undefined ? { folder: "/srv/code/demo", state: "usable" } : o.bind;
  w.deliver({
    kind: 1,
    from: o.from ?? BOT,
    json: {
      say: "notice",
      markdown: o.markdown ?? "Bound this channel to `/srv/code/demo`.",
      ...(bind && { bind }),
    },
    re: root,
  });
  return root;
}

scenario(
  "a-bind-prompt-whose-answer-carries-the-field-is-not-drawn-and-nor-is-its-line",
  ["ConversationTests.testABindPromptWhoseAnswerCarriesTheFieldIsNotDrawnAndNorIsItsLine"],
  (w) => {
    const root = bindAnswerOf(w);
    assert.deepEqual(ch(w).timeline, [], "the prompt is hidden");
    assert.equal(thread(w, root)?.items.length, 1, "its line stays under it, undrawn with it");
    const bound = ch(w).bound.get(hexOf(BOT, 32));
    assert.deepEqual(bound?.bind, { folder: "/srv/code/demo", state: "usable" });
    assert.equal(bound?.text, "Bound this channel to `/srv/code/demo`.");
  },
);

scenario(
  "a-bind-prompt-with-no-such-answer-is-drawn-as-today",
  ["ConversationTests.testABindPromptWithNoSuchAnswerIsDrawnAsToday"],
  (w) => {
    bindAnswerOf(w, { bind: null, markdown: "That folder is not allowed." });
    assert.deepEqual(ch(w).timeline, [10], "an answer with no field: prompt and refusal stay");
    assert.equal(ch(w).bound.size, 0);
    const lone = w.deliver({
      kind: 2,
      from: ALICE,
      json: { text: "/bind /srv/code/other" },
      to: BOT,
    });
    assert.deepEqual(ch(w).timeline, [10, 12], "no answer yet");
    assert.notEqual(thread(w, lone), undefined);
  },
);

scenario(
  "the-field-counts-only-from-the-bot-the-prompt-went-to",
  ["ConversationTests.testTheFieldCountsOnlyFromTheBotThePromptWentTo"],
  (w) => {
    bindAnswerOf(w, { from: ALICE });
    assert.ok(ch(w).timeline.includes(10), "another sender's line is no answer: the prompt stays");
    assert.equal(ch(w).bound.size, 0);
  },
);

scenario(
  "the-prompts-text-does-not-decide",
  ["ConversationTests.testThePromptsTextDoesNotDecide"],
  (w) => {
    bindAnswerOf(w, { text: " /Bind\n/srv/code/demo" });
    assert.deepEqual(
      ch(w).timeline,
      [],
      "the bot parses it as a bind, so the field is what counts",
    );
    assert.notEqual(ch(w).bound.get(hexOf(BOT, 32)), undefined);
  },
);

scenario(
  "a-newer-field-replaces-the-older",
  ["ConversationTests.testANewerFieldReplacesTheOlder"],
  (w) => {
    bindAnswerOf(w);
    bindAnswerOf(w, {
      text: "/bind /srv/code/other",
      bind: { folder: "/srv/code/other", state: "missing" },
    });
    assert.deepEqual(ch(w).bound.get(hexOf(BOT, 32))?.bind, {
      folder: "/srv/code/other",
      state: "missing",
    });
    assert.deepEqual(ch(w).timeline, []);
  },
);

// MARK: LinesTests

scenario(
  "the-answer-replaces-the-segments-when-a-part-did-not-open-on-this-device",
  ["LinesTests.testTheAnswerReplacesTheSegmentsWhenAPartDidNotOpenOnThisDevice"],
  (w) => {
    const t = turn(w);
    t.part("One. ");
    w.deliver({ kind: 4, from: BOT, json: null, re: t.parts }); // a part of another epoch
    t.line(update("Read: a.ts", { status: "complete" }));
    t.part("Three.");
    assert.equal(
      ch(w).timeline.length,
      2,
      "an unreadable part stays in the channel's list, beside the root",
    );
    t.answer("One. Two. Three.");
    assert.deepEqual(
      w.t.items.flatMap((i) => (i.item === "answer" ? [i.markdown] : [])),
      ["One. Two. Three."],
    );
  },
);

scenario(
  "a-message-that-does-not-open-belongs-to-the-thread-its-re-names",
  ["LinesTests.testAMessageThatDoesNotOpenBelongsToTheThreadItsReNames"],
  (w) => {
    const t = turn(w);
    const ref = t.line(update("a"));
    for (let i = 0; i < 3; i++) w.deliver({ kind: 11, from: BOT, json: null, re: ref }); // edits of an epoch this device cannot open
    w.deliver({ kind: 1, from: BOT, json: null, re: t.root }); // a line of that epoch
    assert.equal(ch(w).timeline.length, 1, "none of them is a row of the channel");
    const rows = entries(w.t);
    assert.equal(rows.length, 2);
    assert.equal(rows[0]?.is, "item");
    assert.equal(rows[1]?.is === "unreadable" && rows[1].count, 4);
    t.line(update("b"));
    w.deliver({ kind: 11, from: BOT, json: null, re: ref });
    const last = entries(w.t).at(-1);
    assert.equal(
      last?.is === "unreadable" && last.count,
      1,
      "the count restarts after a readable entry",
    );
  },
);

scenario(
  "a-message-that-does-not-open-and-names-no-thread-stays-in-the-channel",
  ["LinesTests.testAMessageThatDoesNotOpenAndNamesNoThreadStaysInTheChannel"],
  (w) => {
    w.deliver({ kind: 1, from: BOT, json: null });
    w.deliver({ kind: 4, from: BOT, json: null, re: refOfBytes(BOT, 1) });
    assert.equal(ch(w).timeline.length, 2);
  },
);

scenario(
  "a-preview-body-is-split-in-rows-of-at-most-200-lines",
  ["LinesTests.testPreviewBodyIsSplitInRowsOfAtMost200Lines"],
  (w) => {
    const body = Array.from({ length: 450 }, (_, i) => `l${i + 1}`).join("\n");
    const t = turn(w);
    t.line(update("Edit", { status: "complete", preview: diffPreview(body) }));
    const line = w.t.items.find((i) => i.item === "line");
    assert.equal(line?.item === "line" && line.fields.preview?.rows.length, 3);
  },
);

scenario("a-record-preview-is-one-block", ["LinesTests.testARecordPreviewIsOneBlock"], (w) => {
  const t = turn(w);
  const record = {
    ...diffPreview(Array.from({ length: 450 }, (_, i) => `w${i + 1}`).join("\n")),
    language: "",
    plain: true,
    record: true,
  };
  t.line(update("Asked", { status: "complete", preview: record }));
  const line = w.t.items.find((i) => i.item === "line");
  assert.equal(
    line?.item === "line" && line.fields.preview?.rows.length,
    1,
    "the words stay one block",
  );
});

scenario(
  "a-line-survives-a-rebuild-in-position-order",
  ["LinesTests.testALineSurvivesARebuildInPositionOrder"],
  (w) => {
    const t = turn(w);
    const ref = t.line(update("a"));
    t.edit(ref, update("a", { status: "complete" }));
    // A message delivered at a place already passed rebuilds the channel, edits included.
    w.deliver({ kind: 1, from: ALICE, json: { markdown: "earlier" }, at: 9 });
    const line = w.t.items.find((i) => i.item === "line");
    assert.equal(line?.item === "line" && line.fields.status, "complete");
  },
);

scenario(
  "a-body-whose-lines-end-in-carriage-return-is-cut-at-each-line",
  ["LinesTests.testABodyWhoseLinesEndInCarriageReturnIsCutAtEachLine"],
  (w) => {
    const body = Array.from({ length: 450 }, (_, i) => `l${i + 1}`).join("\r\n");
    const t = turn(w);
    t.line(update("Edit", { status: "complete", preview: diffPreview(body) }));
    const line = w.t.items.find((i) => i.item === "line");
    assert.equal(line?.item === "line" && line.fields.preview?.rows.length, 3);
    const two = turn(w);
    two.line(update("Edit two", { status: "complete", preview: diffPreview("a\r\n\r\nb") }));
  },
);

scenario(
  "an-unreadable-edit-of-a-top-level-message-gives-it-no-thread",
  ["LinesTests.testAnUnreadableEditOfATopLevelMessageGivesItNoThread"],
  (w) => {
    const notice = w.deliver({ kind: 1, from: BOT, json: { markdown: "Heads up." } });
    w.deliver({ kind: 11, from: BOT, json: null, re: notice }); // a rewrite of the notice, in an epoch this device cannot open
    assert.equal(ch(w).timeline.length, 2, "the edit stays in the channel's list");
    assert.equal(thread(w, notice)?.items.length, 0, "no reply under the notice");
  },
);

scenario(
  "only-a-lines-text-and-its-edit-are-routed-by-re",
  ["LinesTests.testOnlyALinesTextAndItsEditAreRoutedByRe"],
  (w) => {
    const t = turn(w);
    w.deliver({ kind: 5, from: BOT, json: null, re: t.root }); // an answer that does not open
    w.deliver({ kind: 3, from: BOT, json: null, re: t.root });
    assert.equal(ch(w).timeline.length, 3, "the prompt and the two stay in the channel's list");
    assert.equal(w.t.items.length, 0);
  },
);

// MARK: FileContentTests

/** A session with the bot started, and the clicks and files of its path (`Scene` of FileContentTests). */
function fileScene(w: World) {
  const session = prompt(w, "read it");
  start(w, session);
  const task = (status: string, path?: string) => ({
    title: "Read(/work/notes.md)",
    status,
    details: null,
    output: null,
    task: false,
    message: false,
    calls: 0,
    preview: null,
    startedAt: null,
    ...(path && { path }),
  });
  const file = (name = "notes.md") => ({
    blob: filled(7, 32),
    size: 12,
    type: "application/octet-stream",
    name,
  });
  return {
    session,
    task,
    file,
    click: (from = ALICE, flag: unknown = true) =>
      w.deliver({
        kind: 2,
        from,
        json: { thread: key(session), text: "/open /work/notes.md", open: flag },
        to: BOT,
      }),
  };
}

scenario(
  "a-line-keeps-its-path-and-the-time-of-the-edit-that-closed-it",
  ["FileContentTests.testALineKeepsItsPathAndTheTimeOfTheEditThatClosedIt"],
  (w) => {
    const s = fileScene(w);
    const line = w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(s.session, { say: "task", task: s.task("in_progress", "/work/notes.md") }),
      re: s.session,
    });
    const edit = (time: number) =>
      w.deliver({
        kind: 11,
        from: BOT,
        json: inThread(s.session, { task: s.task("complete", "/work/notes.md") }),
        re: line,
        time,
      });
    edit(1_700_000_500_000);
    const ended = () => w.t.items.flatMap((i) => (i.item === "line" ? [i.ended] : []))[0];
    assert.equal(ended(), 1_700_000_500_000);
    edit(1_700_000_900_000);
    assert.equal(ended(), 1_700_000_500_000, "a later edit of a closed line does not move its end");
  },
);

scenario(
  "a-line-first-seen-closed-ends-at-its-own-message",
  ["FileContentTests.testALineFirstSeenClosedEndsAtItsOwnMessage"],
  (w) => {
    const s = fileScene(w);
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(s.session, { say: "task", task: s.task("complete", "/work/notes.md") }),
      re: s.session,
      time: 1_700_000_300_000,
    });
    assert.equal(
      w.t.items.flatMap((i) => (i.item === "line" ? [i.ended] : []))[0],
      1_700_000_300_000,
    );
  },
);

scenario(
  "a-click-is-no-row-on-the-owners-devices-and-opens-no-thread",
  ["FileContentTests.testAClickIsNoRowOnTheOwnersDevicesAndOpensNoThread"],
  (w) => {
    const s = fileScene(w);
    own(w);
    const before = w.t.items.length;
    const click = s.click();
    assert.equal(w.t.items.length, before, "no row");
    assert.equal(w.t.prompts.get(key(click)), undefined, "not a prompt of the thread");
    assert.equal(ch(w).opens.get(key(click))?.answer.is, "sent");
    assert.equal(thread(w, click), undefined, "a click opens no thread of its own");
  },
);

scenario(
  "another-members-prompt-with-the-field-is-drawn-as-a-prompt",
  ["FileContentTests.testAnotherMembersPromptWithTheFieldIsDrawnAsAPrompt"],
  (w) => {
    const s = fileScene(w);
    own(w);
    const other = s.click(9);
    assert.equal(
      ch(w).opens.get(key(other)),
      undefined,
      "not hidden: the owner sees what was sent to the bot",
    );
    assert.equal(w.t.prompts.get(key(other)), "sent");
  },
);

scenario(
  "only-a-json-boolean-marks-a-click",
  ["FileContentTests.testOnlyAJsonBooleanMarksAClick"],
  (w) => {
    const s = fileScene(w);
    own(w);
    const one = s.click(ALICE, 1);
    assert.equal(ch(w).opens.get(key(one)), undefined, "1 is not true");
    assert.equal(w.t.prompts.get(key(one)), "sent");
  },
);

scenario(
  "the-answer-is-matched-by-re-and-only-from-the-bot-the-click-went-to",
  ["FileContentTests.testTheAnswerIsMatchedByReAndOnlyFromTheBotTheClickWentTo"],
  (w) => {
    const s = fileScene(w);
    own(w);
    const [first, second] = [s.click(), s.click()];
    w.deliver({ kind: 3, from: 8, json: {}, re: first });
    assert.equal(ch(w).opens.get(key(first))?.answer.is, "sent", "another bot's start is nothing");
    w.deliver({ kind: 3, from: BOT, json: {}, re: first });
    assert.equal(ch(w).opens.get(key(first))?.answer.is, "started");
    w.deliver({
      kind: 5,
      from: BOT,
      json: inThread(s.session, { markdown: "", modified: 1_700_000_900_000 }),
      re: second,
      files: [s.file()],
    });
    assert.equal(
      ch(w).opens.get(key(first))?.answer.is,
      "started",
      "the answer to the other click does not reach this one",
    );
    const answer = ch(w).opens.get(key(second))?.answer;
    assert.equal(answer?.is === "file" && answer.file.name, "notes.md");
    assert.equal(answer?.is === "file" && answer.modified, 1_700_000_900_000);
    assert.ok(!w.t.items.some((i) => i.item === "answer"), "the answer is no row");
  },
);

scenario(
  "a-refusal-a-cut-and-a-late-start",
  ["FileContentTests.testARefusalACutAndALateStart"],
  (w) => {
    const s = fileScene(w);
    own(w);
    const [refused, cut] = [s.click(), s.click()];
    w.deliver({
      kind: 5,
      from: BOT,
      json: inThread(s.session, { markdown: "That file is too large." }),
      re: refused,
    });
    assert.deepEqual(ch(w).opens.get(key(refused))?.answer, {
      is: "refused",
      text: "That file is too large.",
    });
    w.deliver({ kind: 3, from: BOT, json: {}, re: refused });
    assert.equal(
      ch(w).opens.get(key(refused))?.answer.is,
      "refused",
      "a start does not undo an answer",
    );
    w.deliver({ kind: 6, from: BOT, json: {}, re: cut });
    assert.equal(ch(w).opens.get(key(cut))?.answer.is, "cut");
  },
);

// MARK: SessionSettingsTests, the words the app sends and the bot's answers

const OPUS_PLAN = { model: "opus", effort: "high", mode: "plan" };
const DEFAULT = { model: "default", effort: "default", mode: "normal" };

/** The bot's notice to a word: a confirmation when it carries `defaults`, a refusal when it does not. */
function notice(
  w: World,
  re: Ref,
  o: { from?: number; markdown?: string; defaults?: Record<string, string> | null } = {},
) {
  const defaults = o.defaults === undefined ? OPUS_PLAN : o.defaults;
  w.deliver({
    kind: 1,
    from: o.from ?? BOT,
    json: {
      say: "notice",
      markdown: o.markdown ?? "New threads here start with Opus 5.5 · effort high · plan.",
      ...(defaults && { defaults }),
    },
    re,
  });
}

/** A word of the app's controls, at the top of the channel or in a thread. */
const control = (w: World, text: string, o: { root?: Ref; to?: number; from?: number } = {}) =>
  w.deliver({
    kind: 2,
    from: o.from ?? ALICE,
    json: { text, control: true, ...(o.root && { thread: key(o.root) }) },
    to: o.to ?? BOT,
  });

const defaultsOf = (w: World, bot = BOT) => ch(w).defaults.get(hexOf(bot, 32));

scenario(
  "a-word-at-the-top-of-the-channel-and-the-bots-confirmation-are-not-drawn-and-the-defaults-follow",
  [
    "SessionSettingsTests.testAWordAtTheTopOfTheChannelAndTheBotsConfirmationAreNotDrawnAndTheDefaultsFollow",
  ],
  (w) => {
    own(w);
    const word = control(w, "/model opus");
    start(w, word);
    notice(w, word);
    assert.deepEqual(defaultsOf(w), OPUS_PLAN);
    assert.deepEqual(ch(w).timeline, [], "neither the word nor its confirmation is a row");
    assert.equal(ch(w).threads.size, 0);
    const next = control(w, "/plan off");
    notice(w, next, { defaults: { model: "opus", effort: "high", mode: "normal" } });
    assert.equal(defaultsOf(w)?.mode, "normal", "the newest answer of the bot wins");
  },
);

scenario(
  "a-bare-model-at-the-top-asks-the-defaults-and-its-answer-is-read-and-not-drawn",
  ["SessionSettingsTests.testABareModelAtTheTopAsksTheDefaultsAndItsAnswerIsReadAndNotDrawn"],
  (w) => {
    own(w);
    const ask = control(w, "/model");
    assert.equal(ch(w).defaultsAnswered.size, 0, "not answered yet");
    notice(w, ask, { defaults: DEFAULT });
    assert.deepEqual(defaultsOf(w), DEFAULT);
    assert.deepEqual([...ch(w).defaultsAnswered], [ask.name]);
    assert.deepEqual(ch(w).timeline, [], "neither the question nor its answer is a row");
  },
);

scenario(
  "a-bare-model-in-a-thread-is-no-control",
  ["SessionSettingsTests.testABareModelInAThreadIsNoControl"],
  (w) => {
    own(w);
    const root = prompt(w, "go");
    start(w, root);
    const before = thread(w, root)?.items.length ?? 0;
    control(w, "/model", { root });
    assert.equal(
      thread(w, root)?.items.length,
      before + 1,
      "the agent's own word: a prompt like any other",
    );
    assert.equal(ch(w).defaultsAnswered.size, 0);
  },
);

scenario(
  "a-refusal-answers-the-word-too",
  ["SessionSettingsTests.testARefusalAnswersTheWordToo"],
  (w) => {
    own(w);
    const word = control(w, "/model opsu");
    notice(w, word, {
      markdown: "`opsu` is not one of the models listed here: default, opus.",
      defaults: null,
    });
    assert.deepEqual([...ch(w).defaultsAnswered], [word.name], "answered, whatever it says");
  },
);

scenario(
  "another-bots-answer-does-not-answer-the-word",
  ["SessionSettingsTests.testAnotherBotsAnswerDoesNotAnswerTheWord"],
  (w) => {
    own(w);
    const word = control(w, "/model");
    notice(w, word, { from: OTHER_BOT });
    assert.equal(ch(w).defaultsAnswered.size, 0);
  },
);

scenario(
  "a-word-the-bot-did-not-read-or-whose-run-was-cut-is-answered-and-changes-nothing",
  ["SessionSettingsTests.testAWordTheBotDidNotReadOrWhoseRunWasCutIsAnsweredAndChangesNothing"],
  (w) => {
    own(w);
    const unread = control(w, "/model opus");
    const cut = control(w, "/effort low");
    w.deliver({ kind: 7, from: BOT, json: {}, re: unread });
    assert.deepEqual(
      [...ch(w).defaultsAnswered],
      [unread.name],
      "a word the bot will never act on is answered",
    );
    w.deliver({ kind: 3, from: BOT, json: {}, re: cut });
    assert.deepEqual([...ch(w).defaultsAnswered], [unread.name], "its start answers nothing");
    w.deliver({ kind: 6, from: BOT, json: {}, re: cut });
    assert.deepEqual(
      [...ch(w).defaultsAnswered].sort(),
      [unread.name, cut.name].sort(),
      "a cut word is answered",
    );
    assert.equal(ch(w).defaults.size, 0, "neither carries defaults");
  },
);

scenario(
  "a-refusal-of-a-word-at-the-top-is-drawn-and-changes-nothing",
  ["SessionSettingsTests.testARefusalOfAWordAtTheTopIsDrawnAndChangesNothing"],
  (w) => {
    own(w);
    const word = control(w, "/model opsu");
    notice(w, word, {
      markdown: "`opsu` is not one of the models listed here: default, opus.",
      defaults: null,
    });
    assert.equal(ch(w).defaults.size, 0);
    assert.equal(ch(w).timeline.length, 1, "the refusal stands in the channel");
  },
);

scenario(
  "only-the-bot-the-word-went-to-is-read-and-the-other-bots-answer-is-a-drawn-notice",
  ["SessionSettingsTests.testOnlyTheBotTheWordWentToIsReadAndTheOtherBotsAnswerIsADrawnNotice"],
  (w) => {
    own(w);
    const word = control(w, "/model opus");
    notice(w, word, { from: OTHER_BOT });
    assert.equal(ch(w).defaults.size, 0);
    assert.equal(ch(w).timeline.length, 1);
  },
);

scenario(
  "a-word-at-the-top-from-another-sender-is-a-prompt-and-its-answer-is-drawn-with-it",
  ["SessionSettingsTests.testAWordAtTheTopFromAnotherSenderIsAPromptAndItsAnswerIsDrawnWithIt"],
  (w) => {
    const word = control(w, "/model opus", { from: STRANGER });
    notice(w, word, { defaults: null });
    assert.deepEqual(ch(w).timeline, [10], "a control counts only from the person's own devices");
    assert.equal(thread(w, word)?.items.length, 1);
  },
);

scenario(
  "the-defaults-are-empty-until-an-answer",
  ["SessionSettingsTests.testTheDefaultsAreNilUntilAnAnswerAndTheSecondChannelHasItsOwn"],
  (w) => {
    w.deliver({ kind: 1, from: ALICE, json: { markdown: "hello" } });
    assert.equal(ch(w).defaults.size, 0, "until an answer");
  },
);

scenario(
  "two-bots-of-a-channel-keep-their-own-defaults",
  ["SessionSettingsTests.testTwoBotsOfAChannelKeepTheirOwnDefaults"],
  (w) => {
    own(w);
    const first = control(w, "/model opus");
    notice(w, first);
    const second = control(w, "/model haiku", { to: OTHER_BOT });
    notice(w, second, {
      from: OTHER_BOT,
      defaults: { model: "haiku", effort: "default", mode: "normal" },
    });
    assert.deepEqual(defaultsOf(w), OPUS_PLAN, "the other bot's answer left this one");
    assert.equal(defaultsOf(w, OTHER_BOT)?.model, "haiku");
    const typed = w.deliver({ kind: 2, from: ALICE, json: { text: "/effort low" }, to: OTHER_BOT });
    notice(w, typed, {
      from: OTHER_BOT,
      defaults: { model: "haiku", effort: "low", mode: "normal" },
    });
    assert.equal(
      defaultsOf(w, OTHER_BOT)?.effort,
      "low",
      "a word typed by hand moves the defaults of the bot it went to",
    );
    assert.equal(defaultsOf(w)?.effort, "high");
  },
);

scenario(
  "a-word-typed-by-hand-to-a-bot-moves-the-defaults-too",
  ["SessionSettingsTests.testAWordTypedByHandToABotMovesTheDefaultsToo"],
  (w) => {
    const typed = w.deliver({ kind: 2, from: ALICE, json: { text: "/effort high" }, to: BOT });
    notice(w, typed);
    assert.equal(defaultsOf(w)?.effort, "high");
    assert.deepEqual(ch(w).timeline, [10], "a typed word stays a message, as today");
  },
);

/** A session with its bot started, the thread the words of the app are sent in. */
function session(w: World): Ref {
  const root = prompt(w, "go");
  start(w, root);
  return root;
}

/** The bot's line to a word in a thread: `tell`, with the settings it reports and the message it answers. */
function tell(
  w: World,
  root: Ref,
  markdown: string,
  o: { settings?: Record<string, unknown>; answers?: Ref } = {},
) {
  w.deliver({
    kind: 1,
    from: BOT,
    json: inThread(root, {
      say: "tell",
      markdown,
      ...(o.settings && { settings: o.settings }),
      ...(o.answers && { answers: key(o.answers) }),
    }),
  });
}

const OPUS = { model: "opus", effort: "high", mode: "normal", bypass: false };
const RUNS = "This thread runs Opus 5.5 · effort high · normal.";

scenario(
  "the-confirmation-of-a-word-the-app-sent-in-a-thread-is-read-and-not-drawn-and-a-refusal-is",
  [
    "SessionSettingsTests.testTheConfirmationOfAWordTheAppSentInAThreadIsReadAndNotDrawnAndARefusalIs",
  ],
  (w) => {
    const root = session(w);
    const before = thread(w, root)?.items ?? [];
    const model = control(w, "/model opus", { root });
    tell(w, root, RUNS, { settings: OPUS, answers: model });
    assert.deepEqual(thread(w, root)?.settings?.choice, {
      model: "opus",
      effort: "high",
      mode: "normal",
    });
    assert.deepEqual(thread(w, root)?.items, before, "the confirmation is no row");
    const effort = control(w, "/effort max", { root });
    tell(w, root, "`max` is not a level of Opus 5.5.", { answers: effort });
    assert.equal(thread(w, root)?.items.length, before.length + 1, "a refusal is drawn");
    assert.equal(thread(w, root)?.settings?.choice.effort, "high", "and changes nothing");
  },
);

scenario(
  "a-line-with-no-answers-field-is-drawn-and-consumes-nothing-while-a-word-waits",
  ["SessionSettingsTests.testALineWithNoAnswersFieldIsDrawnAndConsumesNothingWhileAWordWaits"],
  (w) => {
    own(w);
    const root = session(w);
    const before = thread(w, root)?.items.length ?? 0;
    const sent = control(w, "/model opus", { root });
    tell(w, root, "A stop's own line.");
    assert.equal(thread(w, root)?.items.length, before + 1, "a line that names no word is drawn");
    tell(w, root, RUNS, { settings: OPUS, answers: sent });
    assert.equal(
      thread(w, root)?.items.length,
      before + 1,
      "the confirmation that names the word is still hidden",
    );
    tell(w, root, RUNS, { settings: OPUS });
    assert.equal(thread(w, root)?.items.length, before + 2, "an older bot's confirmation is drawn");
    assert.equal(thread(w, root)?.settings?.choice.model, "opus");
  },
);

scenario(
  "a-word-never-answered-does-not-hide-a-later-line-that-answers-another-message",
  ["SessionSettingsTests.testAWordNeverAnsweredDoesNotHideALaterLineThatAnswersAnotherMessage"],
  (w) => {
    own(w);
    const root = session(w);
    const before = thread(w, root)?.items.length ?? 0;
    control(w, "/effort low", { root });
    const second = control(w, "/model opus", { root });
    tell(w, root, RUNS, { settings: OPUS, answers: second });
    assert.equal(thread(w, root)?.items.length, before, "the second word's confirmation is hidden");
    const typed = w.deliver({
      kind: 2,
      from: ALICE,
      json: { text: "/effort high", thread: key(root) },
      to: BOT,
    });
    tell(w, root, RUNS, { settings: OPUS, answers: typed });
    assert.equal(
      thread(w, root)?.items.length,
      before + 2,
      "a typed word is a prompt of the thread, and its answer is drawn",
    );
  },
);

scenario(
  "a-line-that-answers-a-word-but-does-not-confirm-it-is-drawn",
  ["SessionSettingsTests.testALineThatAnswersAWordButDoesNotConfirmItIsDrawn"],
  (w) => {
    own(w);
    const root = session(w);
    const before = thread(w, root)?.items.length ?? 0;
    const bypass = control(w, "/bypass on", { root });
    tell(w, root, "The bypass choice is stored, but the session is in standard.", {
      settings: OPUS,
      answers: bypass,
    });
    assert.equal(
      thread(w, root)?.items.length,
      before + 1,
      "the session is in normal: the word did not take effect",
    );
    const effort = control(w, "/effort low", { root });
    tell(w, root, RUNS, { settings: OPUS, answers: effort });
    assert.equal(
      thread(w, root)?.items.length,
      before + 2,
      "a line that reports another level than the word's is drawn",
    );
  },
);

scenario(
  "an-answer-to-a-word-typed-by-hand-is-read-and-drawn",
  ["SessionSettingsTests.testAnAnswerToAWordTypedByHandIsReadAndDrawn"],
  (w) => {
    const root = session(w);
    const before = thread(w, root)?.items.length ?? 0;
    tell(w, root, RUNS, { settings: OPUS });
    assert.equal(thread(w, root)?.items.length, before + 1);
    assert.equal(
      thread(w, root)?.settings?.choice.model,
      "opus",
      "the popover follows a typed word",
    );
  },
);

scenario(
  "a-footer-or-line-with-no-settings-leaves-the-last-known-values-and-another-sender-is-not-read",
  [
    "SessionSettingsTests.testAFooterOrLineWithNoSettingsLeavesTheLastKnownValuesAndAnotherSenderIsNotRead",
  ],
  (w) => {
    const root = session(w);
    tell(w, root, "x", { settings: OPUS });
    w.deliver({ kind: 1, from: BOT, json: inThread(root, { say: "footer", markdown: "12s" }) });
    assert.equal(thread(w, root)?.settings?.choice.model, "opus");
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, {
        say: "footer",
        markdown: "9s",
        settings: { model: "default", effort: "low", mode: "bypass", bypass: true },
      }),
    });
    assert.equal(thread(w, root)?.settings?.choice.model, "default");
    w.deliver({
      kind: 1,
      from: 9,
      json: inThread(root, { say: "tell", markdown: "x", settings: OPUS }),
    });
    assert.equal(
      thread(w, root)?.settings?.choice.model,
      "default",
      "a line of another sender is no word of the session's bot",
    );
  },
);

// MARK: BotStateTests, a bot's state (kind 8), and the usage

const bound = (w: World, bot = BOT) => ch(w).bound.get(hexOf(bot, 32));

/** A bot's answer to a word of the defaults, from a prompt the owner's device sent. */
function defaultsAnswer(w: World, choice: Record<string, string>, word = "/model b") {
  own(w);
  const asked = control(w, word);
  w.deliver({
    kind: 1,
    from: BOT,
    json: { say: "notice", markdown: "Changed.", defaults: choice },
    re: asked,
  });
}

/** A bot's answer to a `/bind` the owner's device sent. */
function bindControl(w: World, folder: string, stateWord = "usable") {
  own(w);
  const asked = control(w, `/bind ${folder}`);
  w.deliver({
    kind: 1,
    from: BOT,
    json: { say: "notice", markdown: "Bound.", bind: { folder, state: stateWord, applied: true } },
    re: asked,
  });
}

scenario(
  "only-a-kind-eight-holds-a-state",
  ["BotStateTests.testOnlyAKindEightHoldsAState"],
  (w) => {
    w.setOwnBots([BOT]);
    for (const kind of [1, 13]) w.deliver({ kind, from: BOT, json: { ...state(), markdown: "x" } });
    assert.equal(bound(w), undefined, "a state read from another kind sets nothing");
    w.deliver({ kind: 8, from: BOT, json: null });
    assert.equal(bound(w), undefined, "a body that did not open says nothing");
    w.deliver({ kind: 8, from: BOT, json: state() });
    assert.equal(bound(w)?.bind.folder, "/srv/code/demo");
  },
);

scenario(
  "every-kind-eight-draws-nothing-whatever-its-body-is",
  ["BotStateTests.testEveryKindEightDrawsNothingWhateverItsBodyIs"],
  (w) => {
    w.setOwnBots([BOT]);
    w.deliver({ kind: 8, from: BOT, json: null });
    w.deliver({ kind: 8, from: BOT, json: { folder: "/srv/code/demo" } });
    w.deliver({ kind: 8, from: BOT, json: state({ working: [{ sender: "ab", name: "cd" }] }) });
    w.deliver({ kind: 8, from: OTHER_BOT, json: state() });
    w.raw({
      ...w.view({ kind: 8, from: BOT, json: null }, 90),
      text: "[1]",
    });
    assert.equal(ch(w).messages.length, 5, "each is read, so a rebuild holds it");
    assert.deepEqual(ch(w).timeline, [], "and none is a row of the channel");
    assert.equal(ch(w).threads.size, 0);
    assert.equal(bound(w), undefined, "none of the bot's four set a thing");
  },
);

scenario(
  "a-state-of-another-persons-bot-sets-no-setup-and-no-defaults",
  ["BotStateTests.testAStateOfAnotherPersonsBotSetsNoSetupAndNoDefaults"],
  (w) => {
    w.setOwnBots([BOT]);
    w.deliver({
      kind: 8,
      from: OTHER_BOT,
      json: state({ folder: "/srv/code/theirs", defaults: DEFAULTS_B }),
    });
    assert.equal(ch(w).bound.size, 0);
    assert.equal(ch(w).defaults.size, 0);
    assert.deepEqual(ch(w).timeline, []);
  },
);

scenario(
  "the-own-bots-the-device-log-names-decide-whose-state-is-read-even-when-the-log-is-read-after-it",
  [
    "BotStateTests.testTheOwnBotsTheDeviceLogNamesDecideWhoseStateIsReadEvenWhenTheLogIsReadAfterIt",
  ],
  (w) => {
    w.deliver({ kind: 8, from: BOT, json: state({ defaults: DEFAULTS_B }) });
    assert.equal(bound(w), undefined, "the log is not read yet: nothing is taken");
    w.setOwnBots([BOT]);
    assert.equal(
      bound(w)?.bind.folder,
      "/srv/code/demo",
      "the channel is read again once the log names the bot",
    );
    assert.equal(defaultsOf(w)?.model, "b");
    assert.deepEqual(ch(w).timeline, []);
    w.setOwnBots([]);
    assert.equal(bound(w), undefined, "and again when it no longer does");
    assert.equal(ch(w).messages.length, 1);
  },
);

scenario(
  "a-state-alone-sets-the-setup-and-the-defaults-and-draws-nothing",
  ["BotStateTests.testAStateAloneSetsTheSetupAndTheDefaultsAndDrawsNothing"],
  (w) => {
    w.setOwnBots([BOT]);
    w.deliver({ kind: 8, from: BOT, json: state({ defaults: DEFAULTS_B }) });
    assert.deepEqual(bound(w)?.bind, { folder: "/srv/code/demo", state: "usable" });
    assert.deepEqual(defaultsOf(w), DEFAULTS_B);
    assert.deepEqual(ch(w).timeline, []);
    assert.equal(ch(w).threads.size, 0);
    assert.equal(ch(w).messages.length, 1, "read, so a rebuild holds it, and not drawn");
  },
);

scenario(
  "the-flags-of-a-state-read-only-as-a-json-boolean",
  [
    "BotStateTests.testTheUnboundFlagReadsOnlyAsAJsonBoolean",
    "BotStateTests.testTheGithubFlagReadsOnlyAsAJsonBoolean",
  ],
  (w) => {
    w.setOwnBots([BOT]);
    // A state with a flag that is no boolean does not read: it sets nothing, whichever flag it is.
    for (const flag of ["unbound", "github"])
      for (const refused of [1, 0, "true", null, {}, [true]])
        w.deliver({ kind: 8, from: BOT, json: state({ [flag]: refused }) });
    assert.equal(bound(w), undefined);
    w.deliver({ kind: 8, from: BOT, json: state({ unbound: true, github: true }) });
    assert.equal(bound(w)?.unbound, true);
    w.deliver({ kind: 8, from: BOT, json: state({ unbound: false, github: false }) });
    assert.equal(bound(w)?.unbound, false);
    assert.equal(ch(w).github.get(hexOf(BOT, 32)), false);
  },
);

scenario(
  "the-github-flag-comes-from-the-own-bots-state-alone-and-a-bind-answer-never-resets-it",
  ["BotStateTests.testTheGithubFlagComesFromTheOwnBotsStateAloneAndABindAnswerNeverResetsIt"],
  (w) => {
    w.setOwnBots([BOT]);
    bindControl(w, "/srv/code/demo");
    assert.equal(ch(w).github.get(hexOf(BOT, 32)), undefined, "an answer says none");
    w.deliver({ kind: 8, from: BOT, json: state({ github: true }) });
    assert.equal(ch(w).github.get(hexOf(BOT, 32)), true);
    bindControl(w, "/srv/code/demo");
    assert.equal(ch(w).github.get(hexOf(BOT, 32)), true, "and leaves the flag as it was");
    w.deliver({ kind: 8, from: BOT, json: state() });
    assert.equal(
      ch(w).github.get(hexOf(BOT, 32)),
      false,
      "a state with no flag says there is none",
    );
    w.deliver({ kind: 8, from: BOT, json: state({ github: true }) });
    w.deliver({ kind: 8, from: BOT, json: state({ github: true, unbound: true }) });
    assert.equal(ch(w).github.get(hexOf(BOT, 32)), true, "kept as the state says it");
  },
);

scenario(
  "a-state-of-another-persons-bot-sets-no-flag",
  ["BotStateTests.testAStateOfAnotherPersonsBotSetsNoFlag"],
  (w) => {
    w.setOwnBots([BOT]);
    w.deliver({ kind: 8, from: OTHER_BOT, json: state({ github: true }) });
    assert.equal(ch(w).github.size, 0);
  },
);

scenario(
  "a-state-with-the-flag-keeps-the-last-folder-and-says-it-was-removed-until-a-later-state-or-answer-binds-again",
  [
    "BotStateTests.testAStateWithTheFlagKeepsTheLastFolderAndSaysItWasRemovedUntilALaterStateOrAnswerBindsAgain",
  ],
  (w) => {
    w.setOwnBots([BOT]);
    w.deliver({ kind: 8, from: BOT, json: state({ folder: "/srv/code/last", unbound: true }) });
    assert.equal(
      bound(w)?.bind.folder,
      "/srv/code/last",
      "the last folder stays where tool paths are shown",
    );
    assert.equal(bound(w)?.unbound, true);
    assert.equal(defaultsOf(w)?.model, "a", "the defaults are the state's as ever");
    bindControl(w, "/srv/code/last");
    assert.equal(bound(w)?.unbound, false, "a bind answer placed after it binds again");
    w.deliver({ kind: 8, from: BOT, json: state({ unbound: true }) });
    assert.equal(bound(w)?.unbound, true);
    w.deliver({ kind: 8, from: BOT, json: state() });
    assert.equal(bound(w)?.unbound, false, "a state with no flag binds again");
  },
);

scenario(
  "a-state-that-is-not-usable-is-the-setup-too",
  ["BotStateTests.testAStateThatIsNotUsableIsTheSetupToo"],
  (w) => {
    w.setOwnBots([BOT]);
    w.deliver({ kind: 8, from: BOT, json: state({ state: "untrusted" }) });
    assert.equal(bound(w)?.bind.state, "untrusted");
  },
);

scenario(
  "the-later-place-wins-between-a-state-and-an-answer-each-word-on-its-own",
  ["BotStateTests.testTheLaterPlaceWinsBetweenAStateAndAnAnswerEachWordOnItsOwn"],
  (w) => {
    w.setOwnBots([BOT]);
    bindControl(w, "/srv/code/answered");
    assert.equal(defaultsOf(w), undefined, "an answer alone says one word");
    w.deliver({
      kind: 8,
      from: BOT,
      json: state({ folder: "/srv/code/stated", defaults: DEFAULTS_A }),
    });
    assert.equal(
      bound(w)?.bind.folder,
      "/srv/code/stated",
      "the state is placed after the bind answer",
    );
    bindControl(w, "/srv/code/bound-again");
    assert.equal(bound(w)?.bind.folder, "/srv/code/bound-again");
    assert.equal(defaultsOf(w)?.model, "a", "its word alone moves: the defaults stay the state's");
    defaultsAnswer(w, DEFAULTS_B);
    assert.equal(defaultsOf(w)?.model, "b");
    assert.equal(bound(w)?.bind.folder, "/srv/code/bound-again");
    w.deliver({
      kind: 8,
      from: BOT,
      json: state({ folder: "/srv/code/newer", defaults: DEFAULTS_A }),
    });
    assert.equal(
      bound(w)?.bind.folder,
      "/srv/code/newer",
      "a state after both answers wins for both words",
    );
    assert.equal(defaultsOf(w)?.model, "a");
  },
);

scenario(
  "an-answer-placed-before-a-state-never-shows-after-it-even-when-it-is-read-later",
  ["BotStateTests.testAnAnswerPlacedBeforeAStateNeverShowsAfterItEvenWhenItIsReadLater"],
  (w) => {
    w.setOwnBots([BOT]);
    w.deliver({ kind: 8, from: BOT, json: state({ folder: "/srv/code/stated" }), at: 20 });
    own(w);
    const asked = w.deliver({
      kind: 2,
      from: ALICE,
      json: { text: "/bind /srv/code/old", control: true },
      to: BOT,
      at: 14,
    });
    w.deliver({
      kind: 1,
      from: BOT,
      json: {
        say: "notice",
        markdown: "Bound.",
        bind: { folder: "/srv/code/old", state: "usable", applied: true },
      },
      re: asked,
      at: 15,
    });
    assert.equal(
      bound(w)?.bind.folder,
      "/srv/code/stated",
      "a pass that reads the answer after the state puts it back in its place",
    );
    w.deliver({ kind: 8, from: BOT, json: state({ folder: "/srv/code/between" }), at: 16 });
    assert.equal(
      bound(w)?.bind.folder,
      "/srv/code/stated",
      "and a state read late takes its own place, before the newest",
    );
  },
);

scenario(
  "a-state-that-does-not-read-changes-nothing-and-the-newest-that-reads-stands",
  ["BotStateTests.testAStateThatDoesNotReadChangesNothingAndTheNewestThatReadsStands"],
  (w) => {
    w.setOwnBots([BOT]);
    w.deliver({ kind: 8, from: BOT, json: state({ folder: "/srv/code/first" }) });
    w.deliver({
      kind: 8,
      from: BOT,
      json: state({ folder: "/srv/code/second", working: [{ sender: "ab", name: "cd" }] }),
    });
    w.deliver({ kind: 8, from: BOT, json: { folder: "/srv/code/third" } });
    assert.equal(bound(w)?.bind.folder, "/srv/code/first");
  },
);

scenario(
  "each-bot-keeps-its-own-state-in-the-channel",
  ["BotStateTests.testEachBotKeepsItsOwnStateInTheChannel"],
  (w) => {
    w.setOwnBots([BOT, OTHER_BOT]);
    w.deliver({
      kind: 8,
      from: BOT,
      json: state({ folder: "/srv/code/mine", defaults: DEFAULTS_A }),
    });
    w.deliver({
      kind: 8,
      from: OTHER_BOT,
      json: state({ folder: "/srv/code/theirs", state: "missing", defaults: DEFAULTS_B }),
    });
    assert.equal(bound(w)?.bind.folder, "/srv/code/mine");
    assert.deepEqual(bound(w, OTHER_BOT)?.bind, { folder: "/srv/code/theirs", state: "missing" });
    assert.equal(defaultsOf(w, OTHER_BOT)?.model, "b");
    assert.equal(ch(w).bound.size, 2);
  },
);

scenario(
  "a-state-of-another-channel-moves-nothing-here",
  ["BotStateTests.testAStateOfAnotherChannelMovesNothingHere"],
  (w) => {
    w.setOwnBots([BOT]);
    bindControl(w, "/srv/code/here");
    w.raw({
      ...w.view({ kind: 8, from: BOT, json: state({ folder: "/srv/code/elsewhere" }) }, 40),
      channel: filled(7, 32),
    });
    assert.equal(bound(w)?.bind.folder, "/srv/code/here");
    assert.equal(
      w.model.channels.get(hexOf(7, 32))?.bound.get(hexOf(BOT, 32))?.bind.folder,
      "/srv/code/elsewhere",
    );
  },
);

scenario(
  "a-deletion-that-reads-the-channel-again-keeps-the-state",
  ["BotStateTests.testADeletionThatReadsTheChannelAgainKeepsTheState"],
  (w) => {
    w.setOwnBots([BOT]);
    const first = prompt(w, "one");
    w.deliver({
      kind: 8,
      from: BOT,
      json: state({ folder: "/srv/code/stated", defaults: DEFAULTS_B }),
    });
    w.take(w.deletion([first]));
    assert.equal(bound(w)?.bind.folder, "/srv/code/stated");
    assert.equal(defaultsOf(w)?.model, "b");
  },
);

const usageEffect = (bot: number, usage: unknown) => ({ do: "usage", bot: filled(bot, 32), usage });
const limits = (o: { at: number; session?: number; week?: number; cost?: number }) => ({
  at: o.at,
  session: o.session === undefined ? null : { percent: o.session, resetsAt: null },
  week: o.week === undefined ? null : { percent: o.week, resetsAt: null },
  ...(o.cost !== undefined && { cost: o.cost }),
});

scenario(
  "the-usage-of-a-bot-is-its-windows-and-its-cost-makes-it-an-api-bot",
  ["BotStateTests.testTheUsageOfABotIsItsWindowsAndItsCostMakesItAnAPIBot"],
  (w) => {
    w.event("usage", usageEffect(BOT, limits({ at: 5_000, session: 40, week: 10 })));
    assert.equal(windows(w.model.usages).get(hexOf(BOT, 32))?.at, 5_000);
    assert.equal(apiBots(w.model.usages).size, 0);
    w.event("usage", usageEffect(OTHER_BOT, limits({ at: 6_000, cost: 1.5 })));
    assert.equal(
      windows(w.model.usages).get(hexOf(OTHER_BOT, 32)),
      undefined,
      "a cost alone is no window",
    );
    assert.deepEqual([...apiBots(w.model.usages)], [hexOf(OTHER_BOT, 32)]);
  },
);

scenario(
  "the-newest-usage-the-link-tells-replaces-the-older-even-when-it-has-no-window",
  ["BotStateTests.testTheNewestUsageTheLinkTellsReplacesTheOlderEvenWhenItHasNoWindow"],
  (w) => {
    w.event("usage", usageEffect(BOT, limits({ at: 5_000, session: 40 })));
    w.event("usage", usageEffect(BOT, limits({ at: 6_000, session: 5 })));
    assert.equal(windows(w.model.usages).get(hexOf(BOT, 32))?.session?.percent, 5);
    w.event("usage", usageEffect(BOT, limits({ at: 7_000, cost: 2 })));
    assert.equal(
      windows(w.model.usages).get(hexOf(BOT, 32)),
      undefined,
      "the box does not keep an older reading",
    );
    assert.deepEqual([...apiBots(w.model.usages)], [hexOf(BOT, 32)]);
  },
);

scenario(
  "a-usage-of-null-or-one-that-does-not-read-takes-the-bots-usage-away",
  ["BotStateTests.testAUsageOfNullOrOneThatDoesNotReadTakesTheBotsUsageAway"],
  (w) => {
    w.event("usage", usageEffect(BOT, limits({ at: 5_000, session: 40, cost: 1 })));
    w.event("usage", usageEffect(BOT, null));
    assert.equal(w.model.usages.size, 0);
    w.event("usage", usageEffect(BOT, limits({ at: 5_000, session: 40 })));
    w.event("usage", usageEffect(BOT, { at: "now" }));
    assert.equal(w.model.usages.size, 0, "a value that is no usage");
    w.event("usage", usageEffect(BOT, limits({ at: 5_000, session: 40 })));
    w.event("usage", { do: "usage", usage: limits({ at: 1, session: 1 }) });
    assert.equal(
      w.model.usages.get(hexOf(BOT, 32))?.at,
      5_000,
      "an effect that names no bot is dropped",
    );
  },
);

scenario(
  "a-footers-usage-is-the-threads-and-no-box-and-deleting-the-thread-changes-no-box",
  ["BotStateTests.testAFootersUsageIsTheThreadsAndNoBoxAndDeletingTheThreadChangesNoBox"],
  (w) => {
    w.event("usage", usageEffect(BOT, limits({ at: 5_000, session: 40 })));
    const root = prompt(w, "go");
    start(w, root);
    const footer = w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, {
        say: "footer",
        markdown: "1s",
        usage: { at: 9_000, session: { percent: 99, resetsAt: null }, week: null, cost: 3 },
      }),
    });
    assert.equal(
      windows(w.model.usages).get(hexOf(BOT, 32))?.at,
      5_000,
      "the box is the bot's own report",
    );
    assert.equal(apiBots(w.model.usages).size, 0);
    assert.equal(thread(w, root)?.costUsage?.cost, 3, "the thread's line keeps its footer");
    w.take(w.deletion([root, footer]));
    assert.equal(thread(w, root), undefined);
    assert.equal(
      windows(w.model.usages).get(hexOf(BOT, 32))?.at,
      5_000,
      "deleting threads changes no box",
    );
  },
);

// MARK: BindControlTests, a bind answer per bot and the hidden control `/bind`

const bindWord = (w: World, text = "/bind /srv/code/demo", to = BOT) =>
  w.deliver({ kind: 2, from: ALICE, json: { text, control: true }, to });

/** The bot's answer to a `/bind`: a notice that carries the bind field, `applied` unless it is `null`. */
function bindAnswerTo(
  w: World,
  to: Ref,
  o: {
    from?: number;
    folder?: string;
    state?: string;
    applied?: boolean | null;
    markdown?: string;
  } = {},
) {
  const applied = o.applied === undefined ? true : o.applied;
  w.deliver({
    kind: 1,
    from: o.from ?? BOT,
    json: {
      say: "notice",
      markdown: o.markdown ?? "Bound this channel to `/srv/code/demo`.",
      bind: {
        folder: o.folder ?? "/srv/code/demo",
        state: o.state ?? "usable",
        ...(applied !== null && { applied }),
      },
    },
    re: to,
  });
}

scenario(
  "each-bot-of-a-channel-keeps-its-own-bind-answer",
  ["BindControlTests.testEachBotOfAChannelKeepsItsOwnBindAnswer"],
  (w) => {
    own(w);
    bindAnswerTo(w, bindWord(w));
    bindAnswerTo(w, bindWord(w, "/bind /srv/code/other", OTHER_BOT), {
      from: OTHER_BOT,
      folder: "/srv/code/other",
      state: "missing",
    });
    assert.deepEqual(bound(w)?.bind, { folder: "/srv/code/demo", state: "usable", applied: true });
    assert.deepEqual(bound(w, OTHER_BOT)?.bind, {
      folder: "/srv/code/other",
      state: "missing",
      applied: true,
    });
    assert.equal(ch(w).bound.size, 2);
  },
);

scenario(
  "a-visible-prompts-answer-is-kept-under-the-bot-that-wrote-it",
  ["BindControlTests.testAVisiblePromptsAnswerIsKeptUnderTheBotThatWroteIt"],
  (w) => {
    const root = w.deliver({
      kind: 2,
      from: ALICE,
      json: { text: "/bind /srv/code/demo" },
      to: BOT,
    });
    bindAnswerTo(w, root);
    assert.equal(bound(w)?.bind.folder, "/srv/code/demo");
    assert.equal(ch(w).bound.size, 1);
    assert.deepEqual(ch(w).timeline, [], "hidden as before");
  },
);

scenario(
  "a-newer-answer-of-the-same-bot-replaces-its-older-one-and-leaves-the-others",
  ["BindControlTests.testANewerAnswerOfTheSameBotReplacesItsOlderOneAndLeavesTheOthers"],
  (w) => {
    own(w);
    bindAnswerTo(w, bindWord(w));
    bindAnswerTo(w, bindWord(w, "/bind /srv/code/b", OTHER_BOT), {
      from: OTHER_BOT,
      folder: "/srv/code/b",
    });
    bindAnswerTo(w, bindWord(w, "/bind /srv/code/c"), { folder: "/srv/code/c" });
    assert.equal(bound(w)?.bind.folder, "/srv/code/c");
    assert.equal(bound(w, OTHER_BOT)?.bind.folder, "/srv/code/b");
  },
);

scenario(
  "the-answer-to-a-control-bind-is-read-and-not-drawn-and-nor-is-the-prompt",
  ["BindControlTests.testTheAnswerToAControlBindIsReadAndNotDrawnAndNorIsThePrompt"],
  (w) => {
    own(w);
    bindAnswerTo(w, bindWord(w));
    assert.equal(bound(w)?.text, "Bound this channel to `/srv/code/demo`.");
    assert.deepEqual(ch(w).timeline, [], "neither the word nor its answer is a row");
    assert.equal(ch(w).threads.size, 0);
  },
);

scenario(
  "an-answer-with-no-bind-field-is-drawn-as-a-refused-word-and-changes-nothing",
  ["BindControlTests.testAnAnswerWithNoBindFieldIsDrawnAsARefusedWordAndChangesNothing"],
  (w) => {
    own(w);
    const word = bindWord(w);
    w.deliver({
      kind: 1,
      from: BOT,
      json: { say: "notice", markdown: "That folder is not under the allowed root." },
      re: word,
    });
    assert.equal(ch(w).bound.size, 0);
    assert.equal(ch(w).timeline.length, 1, "the refusal stands in the channel");
  },
);

scenario(
  "a-refusal-carrying-the-folder-is-drawn-and-still-bound",
  ["BindControlTests.testARefusalCarryingTheFolderIsDrawnAndStillBound"],
  (w) => {
    own(w);
    bindAnswerTo(w, bindWord(w), {
      folder: "/srv/code/old",
      applied: false,
      markdown: "That folder is not under the allowed root.",
    });
    assert.deepEqual(bound(w)?.bind, { folder: "/srv/code/old", state: "usable", applied: false });
    assert.equal(ch(w).timeline.length, 1, "applied false is a refused word: drawn");
  },
);

scenario(
  "an-answer-with-no-applied-from-an-older-bot-is-drawn-and-still-bound",
  ["BindControlTests.testAnAnswerWithNoAppliedFromAnOlderBotIsDrawnAndStillBound"],
  (w) => {
    own(w);
    bindAnswerTo(w, bindWord(w), { applied: null });
    assert.equal(bound(w)?.bind.folder, "/srv/code/demo");
    assert.equal(ch(w).timeline.length, 1, "no applied is no confirmation");
  },
);

scenario(
  "an-applied-answer-of-a-folder-that-is-not-usable-is-drawn-and-still-bound",
  ["BindControlTests.testAnAppliedAnswerOfAFolderThatIsNotUsableIsDrawnAndStillBound"],
  (w) => {
    own(w);
    // Three bots, one answer each, so that one case holds every state of the folder.
    ["untrusted", "missing", "unreadable"].forEach((folderState, i) => {
      const bot = 20 + i;
      bindAnswerTo(w, bindWord(w, "/bind /srv/code/demo", bot), {
        from: bot,
        state: folderState,
        applied: true,
      });
      assert.equal(bound(w, bot)?.bind.state, folderState);
      assert.equal(ch(w).timeline.length, i + 1, `${folderState}: drawn`);
    });
  },
);

scenario(
  "an-applied-usable-answer-has-no-row-at-all",
  ["BindControlTests.testAnAppliedUsableAnswerHasNoRowAtAll"],
  (w) => {
    own(w);
    bindAnswerTo(w, bindWord(w), { applied: true });
    assert.deepEqual(ch(w).timeline, []);
  },
);

scenario(
  "the-later-pieces-of-a-hidden-answer-are-hidden-with-it",
  ["BindControlTests.testTheLaterPiecesOfAHiddenAnswerAreHiddenWithIt"],
  (w) => {
    own(w);
    const word = bindWord(w);
    bindAnswerTo(w, word);
    w.deliver({
      kind: 1,
      from: BOT,
      json: { say: "notice", markdown: "more of the same text" },
      re: word,
    });
    assert.deepEqual(ch(w).timeline, []);
    w.deliver({
      kind: 1,
      from: OTHER_BOT,
      json: { say: "notice", markdown: "another bot's line" },
      re: word,
    });
    assert.equal(ch(w).timeline.length, 1, "only the bot the word went to has its pieces hidden");
  },
);

scenario(
  "the-later-pieces-of-a-drawn-answer-are-drawn",
  ["BindControlTests.testTheLaterPiecesOfADrawnAnswerAreDrawn"],
  (w) => {
    own(w);
    const word = bindWord(w);
    bindAnswerTo(w, word, { applied: false });
    w.deliver({
      kind: 1,
      from: BOT,
      json: { say: "notice", markdown: "more of the same text" },
      re: word,
    });
    assert.equal(ch(w).timeline.length, 2);
  },
);

scenario(
  "only-the-bot-the-control-went-to-answers-it",
  ["BindControlTests.testOnlyTheBotTheControlWentToAnswersIt"],
  (w) => {
    own(w);
    bindAnswerTo(w, bindWord(w), { from: OTHER_BOT });
    assert.equal(ch(w).bound.size, 0, "another bot's field answers no one's word");
    assert.equal(ch(w).timeline.length, 1, "it is drawn as any notice");
  },
);

scenario(
  "a-bind-is-no-word-of-the-defaults",
  ["BindControlTests.testABindIsNoWordOfTheDefaults"],
  (w) => {
    own(w);
    const bind = bindWord(w);
    w.deliver({ kind: 2, from: ALICE, json: { text: "/model opus", control: true }, to: BOT });
    bindAnswerTo(w, bind);
    assert.equal(ch(w).defaultsAnswered.size, 0, "and its answer answers no word of the defaults");
    assert.equal(defaultsOf(w), undefined);
  },
);

scenario(
  "a-bind-answer-carries-applied-from-the-bot",
  ["BindControlTests.testABindAnswerCarriesAppliedFromTheBot"],
  (w) => {
    own(w);
    bindAnswerTo(w, bindWord(w), { applied: false });
    assert.equal(bound(w)?.bind.applied, false);
    bindAnswerTo(w, bindWord(w), { applied: null });
    assert.equal(bound(w)?.bind.applied, undefined, "an older bot writes none");
  },
);

scenario(
  "every-name-kind-opens-as-a-naming-body-and-is-never-a-row",
  ["BindControlTests.testEveryNameKindOpensAsANamingBodyAndIsNeverARow"],
  (w) => {
    for (const kind of [14, 15, 16, 17])
      w.deliver({ kind, from: ALICE, json: kind === 17 ? { sections: [] } : { name: "docs" } });
    assert.deepEqual(
      ch(w).messages.map((m) => m.body.is),
      ["naming", "naming", "naming", "naming"],
    );
    assert.deepEqual(ch(w).timeline, [], "no kind is a row of the channel");
    assert.equal(ch(w).threads.size, 0);
  },
);

scenario(
  "a-name-kind-that-did-not-open-is-still-unreadable",
  ["BindControlTests.testANameKindThatDidNotOpenIsStillUnreadable"],
  (w) => {
    w.deliver({ kind: 14, from: ALICE, json: null });
    assert.equal(ch(w).messages.at(-1)?.body.is, "unreadable");
    w.deliver({ kind: 18, from: ALICE, json: { name: "x" } });
    assert.equal(ch(w).messages.at(-1)?.body.is, "unreadable", "a kind past 17 is not a name");
  },
);

// MARK: PanelReadingTests, a panel's request and its answers

const ABOUT = { channel: "ab".repeat(32) };

/** The reader's own devices are alice's, as the screens hand them to the model. */
const owned = (w: World) => w.setOwnDevices([ALICE]);

const panelRequest = (
  w: World,
  o: { from?: number; panel?: unknown; open?: unknown; extra?: Record<string, unknown> } = {},
) =>
  w.deliver({
    kind: 2,
    from: o.from ?? ALICE,
    json: {
      text: "/files",
      open: o.open === undefined ? true : o.open,
      panel: o.panel === undefined ? "files" : o.panel,
      about: ABOUT,
      ...o.extra,
    },
    to: BOT,
  });

const panelOf = (w: World, ref: Ref) => ch(w).panels.get(key(ref));

scenario(
  "an-own-devices-request-is-hidden-and-kept-in-the-panel-store-alone",
  ["PanelReadingTests.testAnOwnDevicesRequestIsHiddenAndKeptInThePanelStoreAlone"],
  (w) => {
    owned(w);
    const ref = panelRequest(w);
    assert.equal(ch(w).threads.size, 0, "no thread of its own");
    assert.deepEqual(ch(w).timeline, [], "nothing drawn");
    assert.equal(panelOf(w, ref)?.answer.is, "sent");
    assert.equal(panelOf(w, ref)?.prompt.panel, "files");
    assert.equal(ch(w).opens.get(key(ref)), undefined, "though it carries `open`, it is no click");
  },
);

scenario(
  "another-senders-request-is-hidden-too",
  ["PanelReadingTests.testAnotherSendersRequestIsHiddenToo"],
  (w) => {
    owned(w);
    const ref = panelRequest(w, { from: 9 });
    assert.equal(ch(w).threads.size, 0);
    assert.deepEqual(ch(w).timeline, [], "unlike a click, which a member's app draws as a prompt");
    assert.equal(panelOf(w, ref), undefined, "but it fills no panel");
    assert.equal(ch(w).opens.get(key(ref)), undefined);
  },
);

scenario(
  "a-request-with-no-open-flag-is-hidden-as-well",
  ["PanelReadingTests.testARequestWithNoOpenFlagIsHiddenAsWell"],
  (w) => {
    owned(w);
    const ref = panelRequest(w, { open: false });
    assert.deepEqual(ch(w).timeline, []);
    assert.notEqual(panelOf(w, ref), undefined);
  },
);

scenario("only-a-string-names-a-panel", ["PanelReadingTests.testOnlyAStringNamesAPanel"], (w) => {
  owned(w);
  for (const panel of [1, true, ["files"]]) panelRequest(w, { panel, open: false });
  assert.equal(ch(w).timeline.length, 3, "each is a prompt of the channel");
  assert.equal(ch(w).panels.size, 0);
});

scenario(
  "an-unknown-panel-name-is-hidden-too",
  ["PanelReadingTests.testAnUnknownPanelNameIsHiddenToo"],
  (w) => {
    owned(w);
    const ref = panelRequest(w, { panel: "later" });
    assert.deepEqual(ch(w).timeline, [], "a newer app's panel is not drawn by this one");
    assert.equal(panelOf(w, ref)?.prompt.panel, "later");
  },
);

scenario(
  "the-answers-of-the-bot-the-request-went-to-fill-the-panel-and-are-hidden",
  ["PanelReadingTests.testTheAnswersOfTheBotTheRequestWentToFillThePanelAndAreHidden"],
  (w) => {
    owned(w);
    const ref = panelRequest(w);
    w.deliver({ kind: 3, from: BOT, json: {}, re: ref });
    assert.equal(panelOf(w, ref)?.answer.is, "started");
    w.deliver({
      kind: 5,
      from: BOT,
      json: { markdown: "", panel: "files" },
      re: ref,
      files: [fileView(7, "files.json", "application/json", 12)],
    });
    const answer = panelOf(w, ref)?.answer;
    assert.equal(answer?.is === "file" && answer.file.name, "files.json");
    assert.deepEqual(ch(w).timeline, []);
    assert.equal(ch(w).threads.size, 0, "no answer opens a thread");
  },
);

scenario(
  "the-request-keeps-every-message-the-bot-sent-to-it",
  ["PanelReadingTests.testTheRequestKeepsEveryMessageTheBotSentToIt"],
  (w) => {
    owned(w);
    const ref = panelRequest(w);
    const started = w.deliver({ kind: 3, from: BOT, json: {}, re: ref });
    const answered = w.deliver({
      kind: 5,
      from: BOT,
      json: { markdown: "This channel has no folder." },
      re: ref,
    });
    w.deliver({ kind: 5, from: 8, json: { markdown: "x" }, re: ref });
    assert.deepEqual(panelOf(w, ref)?.replies, [started, answered]);
  },
);

scenario(
  "a-refusal-without-a-blob-is-the-answer",
  ["PanelReadingTests.testARefusalWithoutABlobIsTheAnswer"],
  (w) => {
    owned(w);
    const ref = panelRequest(w);
    w.deliver({ kind: 5, from: BOT, json: { markdown: "This channel has no folder." }, re: ref });
    assert.deepEqual(panelOf(w, ref)?.answer, {
      is: "refused",
      text: "This channel has no folder.",
    });
    assert.ok(ch(w).timeline.length === 0 && ch(w).threads.size === 0);
  },
);

scenario(
  "every-kind-from-three-to-seven-is-hidden-and-another-bot-fills-nothing",
  ["PanelReadingTests.testEveryKindFromThreeToSevenIsHiddenAndAnotherBotFillsNothing"],
  (w) => {
    owned(w);
    const ref = panelRequest(w);
    for (const kind of [3, 4, 5, 6, 7])
      w.deliver({ kind, from: 8, json: { markdown: "x" }, re: ref });
    assert.equal(
      panelOf(w, ref)?.answer.is,
      "sent",
      "another bot of the channel cannot fill the owner's panel",
    );
    assert.ok(ch(w).timeline.length === 0 && ch(w).threads.size === 0, "and none of them is drawn");
    w.deliver({ kind: 3, from: BOT, json: {}, re: ref });
    assert.equal(panelOf(w, ref)?.answer.is, "started");
  },
);

scenario(
  "an-answer-read-before-its-prompt-fills-the-panel-when-the-prompt-arrives",
  ["PanelReadingTests.testAnAnswerReadBeforeItsPromptFillsThePanelWhenThePromptArrives"],
  (w) => {
    owned(w);
    const name = hexOf(5, 16);
    const ref = { device: hexOf(ALICE, 32), name };
    // Paged history: the newer page is read first, the prompt comes later from an older page and a lower position.
    w.deliver({
      kind: 5,
      from: BOT,
      json: { markdown: "This channel has no folder." },
      re: ref,
      at: 20,
    });
    assert.ok(
      ch(w).timeline.length === 0 && ch(w).threads.size === 0,
      "the answer alone draws nothing",
    );
    w.deliver({
      kind: 2,
      from: ALICE,
      json: { text: "/files", open: true, panel: "files", about: ABOUT },
      to: BOT,
      at: 5,
      name,
    });
    assert.deepEqual(panelOf(w, ref)?.answer, {
      is: "refused",
      text: "This channel has no folder.",
    });
    assert.ok(ch(w).timeline.length === 0 && ch(w).threads.size === 0);
  },
);

scenario(
  "every-kind-from-three-to-seven-carrying-a-thread-is-hidden-too",
  ["PanelReadingTests.testEveryKindFromThreeToSevenCarryingAThreadIsHiddenToo"],
  (w) => {
    owned(w);
    const ref = panelRequest(w);
    // A message with a `thread` field opens that thread when it is read (kind 4, a part, is the one the rule once left out).
    for (const kind of [3, 4, 5, 6, 7])
      w.deliver({ kind, from: BOT, json: { markdown: "x", thread: "cd".repeat(48) }, re: ref });
    assert.equal(ch(w).threads.size, 0, "none of them opens or fills a thread");
    assert.deepEqual(ch(w).timeline, []);
  },
);

scenario(
  "a-request-of-a-member-whose-thread-prompt-the-bot-started-fills-no-panel",
  ["PanelReadingTests.testARequestOfAMemberWhoseThreadPromptTheBotStartedFillsNoPanel"],
  (w) => {
    owned(w);
    const root = w.deliver({ kind: 2, from: 9, json: { text: "hello" }, to: BOT });
    start(w, root);
    const ref = w.deliver({
      kind: 2,
      from: 9,
      json: { text: "/files", open: true, panel: "files", about: ABOUT, thread: key(root) },
      to: BOT,
    });
    assert.equal(panelOf(w, ref), undefined, "a thread owner is no own device");
    w.deliver({ kind: 5, from: BOT, json: { markdown: "x" }, re: ref });
    assert.equal(panelOf(w, ref), undefined);
    assert.equal(
      ch(w).timeline.length,
      1,
      "the member's root alone; the request and its answer are hidden",
    );
  },
);

scenario(
  "the-answers-to-another-senders-request-are-hidden-and-kept-nowhere",
  ["PanelReadingTests.testTheAnswersToAnotherSendersRequestAreHiddenAndKeptNowhere"],
  (w) => {
    owned(w);
    const ref = panelRequest(w, { from: 9 });
    w.deliver({ kind: 5, from: BOT, json: { markdown: "This channel has no folder." }, re: ref });
    assert.ok(ch(w).timeline.length === 0 && ch(w).threads.size === 0);
    assert.equal(panelOf(w, ref), undefined);
  },
);

scenario(
  "a-request-leaves-an-open-thread-and-its-conversation-as-they-are",
  ["PanelReadingTests.testARequestLeavesAnOpenThreadAndItsConversationAsTheyAre"],
  (w) => {
    owned(w);
    const root = prompt(w, "read it");
    start(w, root);
    const ref = panelRequest(w);
    w.deliver({ kind: 5, from: BOT, json: { markdown: "x" }, re: ref });
    assert.equal(ch(w).threads.size, 1);
    assert.equal(ch(w).timeline.length, 1, "the conversation holds its own prompt alone");
  },
);

// MARK: invariant 1 at the channel level, by name (who counts as an own bot, an own device, a prompt's owner or the bot a request went to)

const MEMBER = 9;

scenario(
  "invariant-1-a-kind-eight-counts-only-from-the-owners-own-bots",
  [
    "Conversation.swift 380-387: a bot's state of the channel (kind 8) is read only from the person's own bots",
  ],
  (w) => {
    w.setOwnBots([BOT]);
    w.deliver({
      kind: 8,
      from: OTHER_BOT,
      json: state({ folder: "/srv/code/theirs", github: true }),
    });
    assert.equal(
      ch(w).bound.size + ch(w).defaults.size + ch(w).github.size,
      0,
      "a bot of another person",
    );
    w.deliver({ kind: 8, from: ALICE, json: state({ folder: "/srv/code/alice" }) });
    assert.equal(ch(w).bound.size, 0, "a device that is no bot, even the owner's");
    w.deliver({ kind: 8, from: BOT, json: state({ folder: "/srv/code/mine", github: true }) });
    assert.equal(bound(w)?.bind.folder, "/srv/code/mine");
    w.setOwnBots([OTHER_BOT]);
    assert.deepEqual(
      [...ch(w).bound.keys()],
      [hexOf(OTHER_BOT, 32)],
      "the log changed: the state of a bot it no longer names is read for nothing",
    );
    w.setOwnBots([BOT, OTHER_BOT]);
    assert.equal(ch(w).bound.size, 2, "and read again when it names both");
  },
);

scenario(
  "invariant-1-a-control-counts-only-from-an-own-device-or-a-prompts-owner",
  [
    "Conversation.swift 388, 500-503: a control, a click and a sent word count only from an own device or a device whose prompt the thread's bot started",
  ],
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const word = (from: number, text: string) =>
      w.deliver({ kind: 2, from, json: { text, control: true, thread: key(root) }, to: BOT });
    const strangers = word(STRANGER, "/model opus");
    assert.ok(
      thread(w, root)?.items.some((i) => i.item === "message" && i.key === key(strangers)),
      "a stranger's word is a prompt of the thread",
    );
    const member = w.deliver({
      kind: 2,
      from: MEMBER,
      json: { text: "hello", thread: key(root) },
      to: BOT,
    });
    start(w, member); // the bot started the member's prompt: the member is an owner of this thread
    const owners = word(MEMBER, "/effort low");
    assert.ok(
      !thread(w, root)?.items.some((i) => i.item === "message" && i.key === key(owners)),
      "a prompt's owner's word is a control",
    );
    own(w);
    const own1 = word(ALICE, "/plan on");
    assert.ok(
      !thread(w, root)?.items.some((i) => i.item === "message" && i.key === key(own1)),
      "an own device's word is a control",
    );
    assert.deepEqual(
      [...(thread(w, root)?.sentWords.keys() ?? [])].sort(),
      [key(owners), key(own1)].sort(),
    );
    // A click from the prompt's owner counts as a click; one from a stranger is a prompt.
    const click = (from: number) =>
      w.deliver({
        kind: 2,
        from,
        json: { thread: key(root), text: "/open /a", open: true },
        to: BOT,
      });
    const clicked = click(MEMBER);
    const refused = click(STRANGER);
    assert.notEqual(ch(w).opens.get(key(clicked)), undefined);
    assert.equal(ch(w).opens.get(key(refused)), undefined);
  },
);

scenario(
  "invariant-1-a-panels-answers-count-only-from-the-bot-it-went-to",
  [
    "Conversation.swift 430-433: a panel's answers (kinds 3 to 7) are read only from the bot the request went to",
  ],
  (w) => {
    owned(w);
    const ref = panelRequest(w);
    w.deliver({ kind: 5, from: OTHER_BOT, json: { markdown: "from another bot" }, re: ref });
    assert.equal(panelOf(w, ref)?.answer.is, "sent");
    assert.equal(panelOf(w, ref)?.replies.length, 0, "and the message is no reply of the request");
    w.deliver({ kind: 5, from: BOT, json: { markdown: "from the bot" }, re: ref });
    assert.deepEqual(panelOf(w, ref)?.answer, { is: "refused", text: "from the bot" });
    // A click's answers follow the same rule.
    const s = fileScene(w);
    const click = s.click();
    w.deliver({
      kind: 5,
      from: OTHER_BOT,
      json: inThread(s.session, { markdown: "no" }),
      re: click,
    });
    assert.equal(ch(w).opens.get(key(click))?.answer.is, "sent");
  },
);

scenario(
  "invariant-1-a-reply-is-a-verdict-for-the-bot-only-from-an-own-device-or-a-prompts-owner-to-the-session-bot",
  [
    "Conversation.swift 493-495: a reply counts for a verdict only from an owner's device, to the session's bot",
  ],
  (w) => {
    own(w);
    const root = prompt(w, "go");
    start(w, root);
    const request = ask(w, root, "permission");
    const reply = (from: number, to: number) =>
      w.deliver({
        kind: 10,
        from,
        json: { answer: { type: "permission", allow: true } },
        to,
        re: request,
      });
    const stranger = reply(STRANGER, BOT);
    assert.equal(ch(w).replies.size, 0, "a stranger's reply is no reply");
    const wrongBot = reply(ALICE, OTHER_BOT);
    assert.equal(ch(w).replies.size, 0, "a reply to another bot is none either");
    const mine = reply(ALICE, BOT);
    assert.deepEqual([...ch(w).replies.keys()], [key(mine)]);
    w.deliver({ kind: 5, from: BOT, json: inThread(root, { markdown: "" }), re: stranger });
    assert.equal(
      thread(w, root)?.requests.get(key(request))?.is,
      "replied",
      "the bot's verdict on a reply that counted for nothing changes nothing",
    );
    w.deliver({ kind: 5, from: BOT, json: inThread(root, { markdown: "" }), re: wrongBot });
    assert.equal(thread(w, root)?.requests.get(key(request))?.is, "replied");
    w.deliver({ kind: 5, from: BOT, json: inThread(root, { markdown: "" }), re: mine });
    assert.equal(thread(w, root)?.requests.get(key(request))?.is, "answered");
  },
);

// MARK: the devices change, rebuilds, several threads and channels, erased channels

scenario(
  "a-reply-from-a-device-that-becomes-own-counts-once-the-channel-is-read-again",
  ["plan 4: a thread with a reply from a device that becomes own: the request's status changes"],
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const request = ask(w, root, "permission");
    w.deliver({
      kind: 10,
      from: 6,
      json: { answer: { type: "permission", allow: true } },
      to: BOT,
      re: request,
    });
    assert.equal(
      thread(w, root)?.requests.get(key(request))?.is,
      "open",
      "device 6 is no own device and the bot started none of its prompts",
    );
    w.setOwnDevices([6]);
    assert.equal(
      thread(w, root)?.requests.get(key(request))?.is,
      "replied",
      "read again with the new sets",
    );
    w.setOwnDevices([]);
    assert.equal(
      thread(w, root)?.requests.get(key(request))?.is,
      "open",
      "and again when the device leaves the log",
    );
  },
);

scenario(
  "two-threads-and-two-channels-keep-their-own-state",
  [
    "Conversation.swift 929-951: each channel folds on its own; two threads of a channel interleave",
  ],
  (w) => {
    const first = prompt(w, "first");
    const second = prompt(w, "second");
    start(w, first);
    w.deliver({
      kind: 4,
      from: BOT,
      json: inThread(first, { markdown: "A. " }),
      re: refOfBytes(BOT, 0xa1),
    });
    w.deliver({
      kind: 4,
      from: BOT,
      json: inThread(second, { markdown: "B. " }),
      re: refOfBytes(BOT, 0xb2),
    });
    w.deliver({
      kind: 4,
      from: BOT,
      json: inThread(first, { markdown: "C." }),
      re: refOfBytes(BOT, 0xa1),
    });
    start(w, second);
    assert.equal(ch(w).threads.size, 2);
    assert.deepEqual(
      [...ch(w).threads.values()].map((t) => t.items.length),
      [1, 1],
    );
    // A message of another channel moves nothing here.
    w.raw({
      ...w.view({ kind: 2, from: ALICE, json: { text: "elsewhere" }, to: BOT }, 60),
      channel: filled(7, 32),
    });
    assert.equal(w.model.channels.size, 2);
    assert.equal(ch(w).messages.length, 7);
    assert.equal(sessions(ch(w)).length, 2);
  },
);

scenario(
  "a-message-after-a-channels-deletion-makes-the-channel-again-and-it-stays-erased",
  ["Conversation.swift 941, 956-959: a channel deleted and read again"],
  (w) => {
    prompt(w, "one");
    w.take(w.deletion([], "channel"));
    prompt(w, "two");
    assert.equal(ch(w).messages.length, 1);
    assert.deepEqual([...w.model.erased], [CHANNEL]);
    w.take(
      w.view({ kind: 2, from: ALICE, json: { text: "waits for a rebuild" }, to: BOT }, 5),
      w.deletion([], "channel"),
    );
    assert.equal(
      w.model.channels.get(CHANNEL),
      undefined,
      "a channel deletion in the batch takes the message waiting to rebuild it",
    );
  },
);

scenario(
  "a-message-that-changes-nothing-and-a-view-that-does-not-read-leave-the-model-as-it-was",
  [
    "plan 2.1 and 4: a value of an unexpected shape is skipped, never thrown; a delivery that changes nothing keeps the model",
  ],
  (w) => {
    prompt(w, "one");
    const before = w.model;
    w.raw(
      null,
      7,
      "text",
      [],
      { do: "message" },
      { do: "deletion" },
      { do: "deletion", channel: "no" },
    );
    assert.equal(w.model, before);
    w.setOwnDevices([]);
    assert.equal(w.model, before, "the same sets change nothing");
    w.event("names", {
      do: "names",
      names: [
        null,
        3,
        { kind: "14" },
        { kind: 14 },
        { kind: 99, target: filled(1, 32), name: "x" },
      ],
    });
    w.event("arrangement", null);
    w.event("profile-write", 7);
    w.event("profile", { do: "profile", bot: "no" });
    w.event("usage", { do: "usage" });
    w.event("dropped", { channel: "no" });
    assert.equal(w.model.channels, before.channels, "none of them touched a channel");
  },
);

scenario(
  "the-arrangement-keeps-the-sections-the-panels-channel-and-the-flags",
  [
    "Conversation.swift 841-859: sections read field by field, a section without a string id or name skipped, a channel id that is no hex skipped",
  ],
  (w) => {
    const [a, b] = [hexOf(1, 32), hexOf(2, 32)];
    w.event("arrangement", {
      do: "arrangement",
      sections: [
        { id: "s1", name: "Work", channels: [a, "zz", b.toUpperCase(), 5, "abc"], parent: null },
        { id: "s2", name: "Deep", channels: [], parent: "s1" },
        { id: 3, name: "no id", channels: [] },
        { id: "s4", channels: [] },
      ],
      panels: hexOf(9, 32),
      current: true,
      behind: 1,
      notApplied: true,
    });
    assert.deepEqual(
      w.model.arrangement.sections?.map((s) => [s.id, s.channels.length, s.parent]),
      [
        ["s1", 2, undefined],
        ["s2", 0, "s1"],
      ],
    );
    assert.equal(w.model.arrangement.panels, hexOf(9, 32));
    assert.equal(w.model.arrangement.behind, false, "a flag is true only for a JSON true");
    w.event("arrangement", {
      do: "arrangement",
      sections: null,
      panels: "xyz",
      current: false,
      behind: true,
      notApplied: false,
    });
    assert.equal(w.model.arrangement.sections, undefined);
    assert.equal(
      w.model.arrangement.panels,
      undefined,
      "a Panels channel that is no hex is skipped",
    );
    // The Panels channel is no channel of the person's, whatever its name.
    w.event("names", told(named(14, filled(9, 32), "hidden panels")));
    w.event("arrangement", {
      do: "arrangement",
      sections: [],
      panels: hexOf(9, 32),
      current: true,
      behind: false,
      notApplied: false,
    });
    assert.equal(channelNames(w.model).has(hexOf(9, 32)), false);
  },
);

scenario(
  "the-names-effect-skips-an-entry-that-does-not-read-and-keeps-the-others",
  ["Conversation.swift 802-815: names of kinds 14, 15 (with icon), 16, others skipped"],
  (w) => {
    w.event("names", {
      do: "names",
      names: [
        named(14, filled(1, 32), "docs"),
        { kind: 14, target: "no", name: "bad target" },
        { target: filled(2, 32), name: "no kind" },
        named(17, filled(3, 32), "another kind"),
        named(14, filled(4, 32), 7),
        named(16, filled(5, 32), ""),
      ],
    });
    assert.deepEqual([...w.model.names.channels], [[hexOf(1, 32), "docs"]]);
    assert.deepEqual([...w.model.names.devices], [[hexOf(5, 32), ""]]);
  },
);

scenario(
  "the-bot-names-and-avatars-of-the-pairing-store-replace-the-held-ones",
  ["Conversation.swift 1008-1018: setBotNames and setBotAvatars"],
  (w) => {
    w.setBotNames({ [hexOf(BOT, 32)]: "mini" });
    w.setBotAvatars({ [hexOf(BOT, 32)]: new Uint8Array([1, 2]) });
    w.setBotNames({ [hexOf(BOT, 32)]: "mini" });
    w.setBotNames({});
    assert.equal(w.model.botNames.size, 0);
    assert.deepEqual([...(w.model.botAvatars.get(hexOf(BOT, 32)) ?? [])], [1, 2]);
  },
);

scenario(
  "a-deletion-of-messages-takes-the-message-waiting-to-rebuild-and-reads-the-channel-again",
  [
    "Conversation.swift 962-966: a deletion filters what waits for a rebuild and reads the channel again",
  ],
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const late = w.deliver({ kind: 1, from: ALICE, json: { markdown: "late" }, at: 40 });
    w.take(w.view({ kind: 1, from: ALICE, json: { markdown: "older" } }, 15), w.deletion([late]));
    assert.deepEqual(
      ch(w).messages.map((m) => m.position),
      [10, 11, 15],
      "the older message joined, the late one went",
    );
    assert.equal(messageAt(ch(w), 15)?.position, 15);
    assert.equal(messageAt(ch(w), 16), undefined);
  },
);

scenario(
  "a-bot-line-answering-a-top-level-prompt-with-a-bind-field-takes-the-prompt-out-of-the-timeline",
  ["Conversation.swift 449-460: takeLine, answers(line:), and the bind field of the line"],
  (w) => {
    const root = prompt(w, "anything");
    const other = prompt(w, "other");
    w.deliver({
      kind: 1,
      from: BOT,
      json: {
        say: "notice",
        markdown: "Bound.",
        bind: { folder: "/srv/code/x", state: "usable" },
        defaults: DEFAULTS_B,
      },
      re: root,
    });
    assert.deepEqual(ch(w).timeline, [11], "the prompt it answers is hidden, the other stays");
    assert.equal(bound(w)?.bind.folder, "/srv/code/x");
    assert.equal(defaultsOf(w)?.model, "b");
    assert.equal(thread(w, root)?.settlement, "no-session");
    assert.equal(thread(w, other)?.settlement, undefined);
  },
);

// MARK: branches the mutants of channel.ts showed the cases above did not reach (Swift's own lines, recorded)

scenario(
  "a-click-the-bot-started-is-cut-or-not-read-and-an-answer-with-a-text-is-a-refusal",
  ["Conversation.swift 411-436: the answers of the bot to a click, from sent or from started"],
  (w) => {
    const s = fileScene(w);
    own(w);
    const [cut, unread, texted] = [s.click(), s.click(), s.click()];
    for (const click of [cut, unread, texted])
      w.deliver({ kind: 3, from: BOT, json: {}, re: click });
    w.deliver({ kind: 6, from: BOT, json: {}, re: cut });
    w.deliver({ kind: 7, from: BOT, json: {}, re: unread });
    w.deliver({
      kind: 5,
      from: BOT,
      json: inThread(s.session, { markdown: "Not found." }),
      re: texted,
      files: [s.file()],
    });
    assert.equal(ch(w).opens.get(key(cut))?.answer.is, "cut", "a started click can be cut");
    assert.equal(ch(w).opens.get(key(unread))?.answer.is, "not-read");
    assert.equal(
      ch(w).opens.get(key(texted))?.answer.is,
      "refused",
      "a file with a text is a refusal",
    );
  },
);

scenario(
  "a-text-that-names-a-click-or-a-panel-request-is-no-answer-and-is-drawn",
  ["Conversation.swift 411-436: only the bot's kinds 3 to 7 answer a click or a panel request"],
  (w) => {
    const s = fileScene(w);
    own(w);
    const click = s.click();
    w.deliver({ kind: 1, from: BOT, json: { markdown: "Just a text." }, re: click });
    assert.equal(ch(w).opens.get(key(click))?.answer.is, "sent");
    const request = panelRequest(w);
    w.deliver({ kind: 1, from: BOT, json: { markdown: "Another text." }, re: request });
    assert.equal(panelOf(w, request)?.answer.is, "sent");
    assert.equal(
      ch(w).timeline.length,
      3,
      "the session's prompt, and each text a message of the channel",
    );
  },
);

scenario(
  "a-bind-word-sent-in-a-thread-is-no-bind-control-of-the-channel",
  ["Conversation.swift 388-401: only a top-level `/bind` names the bot its answer is read from"],
  (w) => {
    own(w);
    const root = session(w);
    const word = control(w, "/bind /srv/code/demo", { root });
    w.deliver({
      kind: 1,
      from: BOT,
      json: {
        say: "notice",
        markdown: "Bound.",
        bind: { folder: "/srv/code/demo", state: "usable", applied: true },
      },
      re: word,
    });
    assert.equal(ch(w).bindControls.size, 0);
    assert.equal(ch(w).bound.size, 0);
  },
);

scenario(
  "an-answer-that-names-a-thread-does-not-answer-a-word-at-the-top",
  ["Conversation.swift 402-412: the answer to a top-level word is a message of no thread"],
  (w) => {
    own(w);
    const word = control(w, "/model opus");
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(word, { say: "notice", markdown: "Changed.", defaults: OPUS_PLAN }),
      re: word,
    });
    assert.equal(ch(w).defaultsAnswered.size, 0);
    assert.equal(defaultsOf(w), undefined);
  },
);

scenario(
  "a-text-that-names-a-reply-is-no-verdict",
  ["Conversation.swift 493-499: only the bot's kinds 3 to 7 give the verdict on a reply"],
  (w) => {
    own(w);
    const root = prompt(w, "go");
    start(w, root);
    const request = ask(w, root, "permission");
    const answer = w.deliver({
      kind: 10,
      from: ALICE,
      json: { answer: PERMISSION },
      to: BOT,
      re: request,
    });
    w.deliver({ kind: 1, from: BOT, json: inThread(root, { markdown: "x" }), re: answer });
    assert.equal(thread(w, root)?.requests.get(key(request))?.is, "replied");
  },
);

scenario(
  "a-part-of-the-bot-is-no-answer-to-a-click-and-no-verdict-on-a-reply",
  [
    "Conversation.swift 493-499: only the bot's kinds 3, 5, 6 and 7 answer a click or give the verdict on a reply",
  ],
  (w) => {
    own(w);
    const s = fileScene(w);
    const click = s.click();
    w.deliver({ kind: 4, from: BOT, json: inThread(s.session, { markdown: "a part" }), re: click });
    assert.equal(ch(w).opens.get(key(click))?.answer.is, "sent", "a part is no answer to a click");
    const request = ask(w, s.session, "permission");
    const reply = w.deliver({
      kind: 10,
      from: ALICE,
      json: { answer: PERMISSION },
      to: BOT,
      re: request,
    });
    w.deliver({ kind: 4, from: BOT, json: inThread(s.session, { markdown: "x" }), re: reply });
    assert.equal(thread(w, s.session)?.requests.get(key(request))?.is, "replied");
  },
);

scenario(
  "the-bot-of-a-thread-that-came-in-the-batch-of-the-withdrawal-is-a-bot-of-the-channel",
  [
    "Conversation.swift 744-749: only a bot of the channel takes back a text of its own, by what the batch has read so far",
  ],
  (w) => {
    // A line names a thread whose opening prompt is not read yet (it is the message at position 12): the thread exists, with no bot.
    const root = refOfBytes(ALICE, 12);
    w.deliver({ kind: 1, from: BOT, json: inThread(root, { markdown: "early" }) });
    assert.equal(thread(w, root)?.bot, undefined);
    // One batch: the opening prompt to the bot, a notice of the bot (position 13), and its withdrawal.
    w.take(
      w.view({ kind: 2, from: ALICE, json: { text: "go" }, to: BOT }, 12),
      w.view({ kind: 1, from: BOT, json: { say: "notice", markdown: "a notice" } }, 13),
      w.view({ kind: 11, from: BOT, json: { withdrawn: true }, re: refOfBytes(BOT, 13) }, 14),
    );
    assert.equal(thread(w, root)?.bot, bytes(BOT), "the opening prompt gave the thread its bot");
    assert.deepEqual(ch(w).timeline, [12], "the notice left the timeline");
  },
);

scenario(
  "an-edit-that-does-not-withdraw-leaves-the-text-and-a-session-text-or-a-prompt-is-never-withdrawn",
  ["Conversation.swift 461-466, 744-749: what the bot's withdrawal takes out of the timeline"],
  (w) => {
    prompt(w, "go"); // a bot the channel knows
    const notice = w.deliver({
      kind: 1,
      from: BOT,
      json: { say: "notice", markdown: "A notice." },
    });
    w.deliver({ kind: 11, from: BOT, json: { markdown: "A notice, rewritten." }, re: notice });
    assert.ok(ch(w).timeline.includes(11), "a rewrite is no withdrawal");
    const footer = w.deliver({ kind: 1, from: BOT, json: { say: "footer", markdown: "3s" } });
    w.deliver({ kind: 11, from: BOT, json: { withdrawn: true }, re: footer });
    const theirs = w.deliver({
      kind: 2,
      from: BOT,
      json: { text: "a prompt of the bot" },
      to: OTHER_BOT,
    });
    w.deliver({ kind: 11, from: BOT, json: { withdrawn: true }, re: theirs });
    w.deliver({ kind: 11, from: BOT, json: { withdrawn: true }, re: notice });
    assert.ok(!ch(w).timeline.includes(11), "the notice itself leaves");
  },
);

scenario(
  "a-file-message-of-the-channel-is-a-row-of-its-list",
  ["Conversation.swift 292-340: a file message stands in the channel's list, or in its thread"],
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    w.deliver({ kind: 1, from: BOT, json: { say: "file", title: "notes.md" } });
    w.deliver({ kind: 1, from: BOT, json: inThread(root, { say: "file", title: "other.md" }) });
    assert.equal(ch(w).timeline.length, 2, "the root and the file with no thread");
    assert.equal(ch(w).messages.length, 4);
  },
);

scenario(
  "a-batch-whose-later-message-is-out-of-order-reads-the-channel-again-in-position-order",
  [
    "Conversation.swift 929-951: a message at a place already passed in the batch that made the channel",
  ],
  (w) => {
    w.take(
      w.view({ kind: 1, from: ALICE, json: { markdown: "a" } }, 10),
      w.view({ kind: 1, from: ALICE, json: { markdown: "c" } }, 13),
      w.view({ kind: 1, from: ALICE, json: { markdown: "b" } }, 12),
    );
    assert.deepEqual(
      ch(w).messages.map((m) => m.position),
      [10, 12, 13],
    );
  },
);

scenario(
  "a-line-that-is-no-text-carries-no-defaults-and-no-bind-answer",
  [
    "Conversation.swift 402-428: the defaults and the bind of an answer are read from its text alone",
  ],
  (w) => {
    own(w);
    const word = control(w, "/model opus");
    w.deliver({
      kind: 1,
      from: BOT,
      json: { say: "file", title: "notes.md", defaults: OPUS_PLAN },
      re: word,
    });
    const bind = bindWord(w);
    w.deliver({
      kind: 1,
      from: BOT,
      json: {
        say: "image",
        line: hexOf(5, 16),
        bind: { folder: "/srv/code/demo", state: "usable", applied: true },
      },
      re: bind,
    });
    assert.equal(defaultsOf(w), undefined);
    assert.equal(ch(w).bound.size, 0);
  },
);

// MARK: what the mutants of reading.ts showed no case reached (Swift's own lines, recorded)

scenario(
  "a-message-and-the-deletion-that-covers-it-in-one-batch",
  [
    "Conversation.swift 929-966: the views of one batch are taken in order, a deletion after the message it covers",
  ],
  (w) => {
    const first = w.view({ kind: 1, from: ALICE, json: { markdown: "kept" } }, 10);
    const second = w.view({ kind: 1, from: ALICE, json: { markdown: "gone" } }, 11);
    w.take(first, second, w.deletion([{ device: hexOf(ALICE, 32), name: hexOf(11, 16) }]));
    assert.deepEqual(
      ch(w).messages.map((m) => m.position),
      [10],
    );
    const third = w.view({ kind: 1, from: ALICE, json: { markdown: "after" } }, 12);
    w.take(third, w.deletion([{ device: hexOf(ALICE, 32), name: hexOf(10, 16) }]));
    assert.deepEqual(
      ch(w).messages.map((m) => m.position),
      [12],
    );
  },
);

scenario(
  "a-message-and-the-deletion-of-its-channel-in-one-batch",
  ["Conversation.swift 956-959: a channel deleted in the batch that made it is gone and erased"],
  (w) => {
    w.take(
      w.view({ kind: 1, from: ALICE, json: { markdown: "x" } }, 10),
      w.deletion([], "channel"),
    );
    assert.equal(w.model.channels.size, 0);
    assert.deepEqual([...w.model.erased], [hexOf(1, 32)]);
  },
);

scenario(
  "the-profile-write-flags-and-a-pending-entry-without-a-name",
  ["Conversation.swift 819-835: each flag of the profile-write state, and an entry that is none"],
  (w) => {
    w.event("names", told(named(15, filled(2, 32), "Ada")));
    w.event(
      "profile-write",
      written({ current: true, behind: true, base: false, notApplied: true }),
    );
    assert.equal(w.model.profileShown.current, true);
    w.event(
      "profile-write",
      written({
        current: false,
        behind: false,
        base: true,
        notApplied: false,
        pending: { name: 5 },
      }),
    );
    assert.equal(w.model.profileShown.name, "Ada", "an entry with no name is none");
    w.event(
      "profile-write",
      written({ current: false, behind: false, base: false, notApplied: true, pending: null }),
    );
    assert.equal(w.model.profileShown.notApplied, true);
  },
);

scenario(
  "a-name-kind-with-a-fraction-and-the-arrangement-flags-one-by-one",
  [
    "Conversation.swift 802-815, 841-859: a kind is taken as the number it is, a flag only as a JSON true",
  ],
  (w) => {
    w.event("names", told(named(14.5, filled(1, 32), "half")));
    w.event("arrangement", {
      do: "arrangement",
      sections: [],
      current: true,
      behind: false,
      notApplied: false,
    });
    w.event("arrangement", {
      do: "arrangement",
      sections: [],
      current: false,
      behind: true,
      notApplied: false,
    });
    w.event("arrangement", {
      do: "arrangement",
      sections: [],
      current: false,
      behind: false,
      notApplied: true,
    });
    w.event("arrangement", {
      do: "arrangement",
      sections: [],
      current: 1,
      behind: "true",
      notApplied: {},
    });
  },
);

scenario(
  "a-profile-is-read-field-by-field-and-skipped-when-it-has-no-bot-or-no-name",
  ["Conversation.swift 861-905: a profile read field by field, skipped with no bot or no name"],
  (w) => {
    tellProfile(w, {
      icon: new Uint8Array([7, 8]),
      account: { name: "Ada", plan: "Max" },
      folders: ["a", 3, "b", null],
      models: [],
    });
    assert.deepEqual(profileOf(w)?.folders, ["a", "b"]);
    w.event("profile", { do: "profile", bot: "no", profile: { name: "nobody" } });
    w.event("profile", { do: "profile", bot: filled(BOB, 32), profile: { models: [] } });
    assert.equal(w.model.profiles.size, 1, "a profile with no bot, or with no name, shows none");
    w.event("profile", { do: "profile", bot: filled(BOT, 32), profile: { models: [] } });
    assert.equal(profileOf(w), undefined, "and one that loses its name takes the bot's away");
  },
);

scenario(
  "a-pending-profile-entry-with-a-picture-is-the-profile-shown",
  ["Conversation.swift 819-835: the entry this device is writing, its picture included"],
  (w) => {
    w.event("names", told(named(15, filled(2, 32), "Ada", { icon: new Uint8Array([9]) })));
    w.event("profile-write", written({ pending: { name: "Ada L", icon: new Uint8Array([4, 5]) } }));
    assert.equal(w.model.profileShown.name, "Ada L");
    assert.deepEqual([...(w.model.profileShown.icon ?? [])], [4, 5]);
  },
);
