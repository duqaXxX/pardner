/**
 * The scenarios the parity oracle folds: each is a Swift test of the reading model that fits R2a (every view belongs to the one thread the
 * first message opens, see `reading-fold.ts`), written as the test writes it and with the test's own assertions where the page's thread can
 * answer them. The steps a scenario takes are its case (`cases/`); the Swift recorder folds them with `ReadingModel` (`expected/`) and
 * `parity.test.ts` folds them with the page's model and compares. What does not fit waits for R2b (`PORTED.md` in the report).
 */
import assert from "node:assert/strict";
import type { Ref } from "../../../../desktop/pages/shared/reading/ids.ts";
import type { Message } from "../../../../desktop/pages/shared/reading/message.ts";
import {
  type AnswerGroup,
  awaitsBot,
  entries,
  isWord,
  lineState,
  openLines,
  queued,
  reasonOf,
  shownOf,
  showsSummary,
  type Thread,
  textOf,
  threadState,
  unsettledNote,
  type WorkLine,
} from "../../../../desktop/pages/shared/reading/thread.ts";
import { fileView, hexOf } from "../fixtures.ts";
import { ReadingFold } from "./reading-fold.ts";
import { ALICE, BOT, type Case, refOfBytes, World } from "./world.ts";

export interface Scenario {
  /** The case's file name, without `.json`. */
  name: string;
  /** The Swift tests it is made from, `Class.testName`; a part of one when the name of the scenario says so. */
  from: string[];
  run: (w: World) => void;
}

export const OTHER = 4;
export const BOB = 5;
export const MAC = 6;
export const STRANGER = 7;

export const key = (ref: Ref): string => ref.device + ref.name;
export const bytes = (id: number) => hexOf(id, 32);

/** A prompt of alice's to the bot, which opens a thread. */
export const prompt = (
  w: World,
  s: string,
  extra: Record<string, unknown> = {},
  time?: number,
): Ref =>
  w.deliver({ kind: 2, from: ALICE, json: { text: s, ...extra }, to: BOT, ...(time && { time }) });

/** What a message in thread `root` writes in its content. */
export const inThread = (root: Ref, fields: Record<string, unknown> = {}) => ({
  thread: key(root),
  ...fields,
});

export const start = (w: World, re: Ref, time?: number, from = BOT) =>
  w.deliver({ kind: 3, from, json: {}, re, ...(time && { time }) });

const messages = (t: Thread): Message[] =>
  t.items.filter((i): i is Message => i.item === "message");
const answers = (t: Thread): AnswerGroup[] =>
  t.items.filter((i): i is AnswerGroup => i.item === "answer");
const lines = (t: Thread): WorkLine[] => t.items.filter((i): i is WorkLine => i.item === "line");
const status = (t: Thread, ref: Ref) => t.prompts.get(key(ref));
const request = (t: Thread, ref: Ref) => t.requests.get(key(ref));
const hasMessage = (t: Thread, ref: Ref) => messages(t).some((m) => m.key === key(ref));
const hasAnswer = (t: Thread, markdown: string) => answers(t).some((a) => a.markdown === markdown);

/** A kind 9 request of the bot in thread `root`. */
export const ask = (w: World, root: Ref, type: string, title = "Allow?", re = root): Ref =>
  w.deliver({
    kind: 9,
    from: BOT,
    json: inThread(root, { title, request: { type } }),
    re,
  });

export const PERMISSION = { type: "permission", allow: true };

/** A session with a request and the owner's reply to it; the reply carries no `thread`, as the app's does not. */
export function replied(
  w: World,
  type = "permission",
  answer: Record<string, unknown> = PERMISSION,
) {
  const root = prompt(w, "go");
  start(w, root);
  const req = ask(w, root, type);
  const reply = w.deliver({ kind: 10, from: ALICE, json: { answer }, to: BOT, re: req });
  return { root, request: req, reply };
}

const SETUP = {
  type: "setup",
  selection: { model: "default", effort: "default", bypass: false },
};

/** The body of a line's text or edit: a `TaskUpdate` as the bot writes it. */
export const update = (title: string, o: Record<string, unknown> = {}) => ({
  title,
  status: "in_progress",
  details: null,
  output: null,
  task: false,
  message: false,
  calls: 0,
  preview: null,
  startedAt: null,
  ...o,
});

export const diffPreview = (body = "+🟩 1 new\n-🟥 1 old") => ({
  title: "Update(notes.txt)",
  summary: "Added 1 line, removed 1 line",
  body,
  language: "diff",
  plain: false,
  record: false,
});

/** A running session of alice's bot with one prompt, and what it needs to write lines under it (`Turn` of LinesTests). */
export function turn(w: World) {
  const root = prompt(w, "fix the tests");
  start(w, root);
  const parts = refOfBytes(BOT, 0xaa);
  return {
    root,
    parts,
    line: (u: Record<string, unknown>, o: { from?: number; re?: Ref | null } = {}) =>
      w.deliver({
        kind: 1,
        from: o.from ?? BOT,
        json: inThread(root, { say: "task", task: u }),
        ...(o.re !== null && { re: o.re ?? root }),
      }),
    edit: (line: Ref, u: Record<string, unknown>, from = BOT) =>
      w.deliver({ kind: 11, from, json: inThread(root, { task: u }), re: line }),
    part: (markdown: string) =>
      w.deliver({ kind: 4, from: BOT, json: inThread(root, { markdown }), re: parts }),
    answer: (markdown: string) =>
      w.deliver({
        kind: 5,
        from: BOT,
        json: inThread(root, { markdown }),
        re: root,
        name: parts.name,
      }),
  };
}

export const scenarios: Scenario[] = [];
export const scenario = (name: string, from: string[], run: (w: World) => void) =>
  scenarios.push({ name, from, run });

// MARK: ConversationTests, a thread between a prompt and its bot

scenario(
  "a-prompt-opens-a-session-that-runs-then-is-answered",
  ["ConversationTests.testAPromptOpensASessionThatRunsThenIsAnswered"],
  (w) => {
    const root = prompt(w, "fix the tests");
    assert.equal(w.t.bot, bytes(BOT));
    assert.equal(threadState(w.t), "idle");
    start(w, root);
    assert.equal(threadState(w.t), "running");
    const parts = refOfBytes(BOT, 0xaa);
    w.deliver({ kind: 4, from: BOT, json: inThread(root, { markdown: "Running " }), re: parts });
    w.deliver({ kind: 4, from: BOT, json: inThread(root, { markdown: "the tests." }), re: parts });
    assert.equal(answers(w.t).at(-1)?.markdown, "Running the tests.", "drawn as it is written");
    assert.equal(answers(w.t).at(-1)?.done, false);
    w.deliver({
      kind: 5,
      from: BOT,
      json: inThread(root, { markdown: "Running the tests. All pass." }),
      re: root,
      name: parts.name,
    });
    assert.equal(answers(w.t).at(-1)?.markdown, "Running the tests. All pass.");
    assert.equal(answers(w.t).at(-1)?.done, true);
    assert.equal(w.t.items.length, 1, "the parts and the answer are one item");
    assert.equal(status(w.t, root), "answered");
    assert.equal(threadState(w.t), "idle");
  },
);

scenario(
  "an-answer-carries-the-time-of-its-first-part",
  ["ConversationTests.testAnAnswerCarriesTheTimeOfItsFirstPart"],
  (w) => {
    const root = prompt(w, "fix the tests", {}, 1_700_000_000_000);
    start(w, root, 1_700_000_001_000);
    const parts = refOfBytes(BOT, 0xaa);
    const part = (markdown: string, time: number) =>
      w.deliver({ kind: 4, from: BOT, json: inThread(root, { markdown }), re: parts, time });
    part("Running ", 1_700_000_002_000);
    part("the tests.", 1_700_090_000_000);
    w.deliver({
      kind: 5,
      from: BOT,
      json: inThread(root, { markdown: "Running the tests." }),
      re: root,
      name: parts.name,
      time: 1_700_090_001_000,
    });
    assert.equal(answers(w.t).at(-1)?.time, 1_700_000_002_000, "the first part's time");
  },
);

scenario(
  "the-owners-message-in-the-thread-and-a-question-that-waits",
  ["ConversationTests.testTheOwnersMessageInTheThreadAndAQuestionThatWaits"],
  (w) => {
    const root = prompt(w, "deploy");
    const next = w.deliver({
      kind: 2,
      from: ALICE,
      json: inThread(root, { text: "and the docs" }),
      to: BOT,
    });
    assert.equal(status(w.t, next), "sent");
    start(w, next); // the bot started alice's prompt: her reply counts
    const req = ask(w, root, "permission", "Allow Bash?");
    assert.equal(threadState(w.t), "waiting");
    w.deliver({
      kind: 10,
      from: ALICE,
      json: inThread(root, { answer: PERMISSION }),
      to: BOT,
      re: req,
    });
    assert.equal(request(w.t, req)?.is, "replied");
    assert.equal(threadState(w.t), "running", "answered, the turn goes on");
  },
);

scenario(
  "an-edit-withdraws-or-rewrites-a-request",
  ["ConversationTests.testAnEditWithdrawsOrRewritesARequest"],
  (w) => {
    const root = prompt(w, "go");
    const a = ask(w, root, "setup", "Setup");
    const b = ask(w, root, "hold", "Hold");
    w.deliver({ kind: 11, from: BOT, json: inThread(root, { withdrawn: true }), re: a });
    w.deliver({ kind: 11, from: BOT, json: inThread(root, { markdown: "Sent." }), re: b });
    assert.equal(request(w.t, a)?.is, "withdrawn");
    assert.deepEqual(request(w.t, b), { is: "rewritten", markdown: "Sent." });
    assert.equal(threadState(w.t), "idle");
  },
);

scenario(
  "the-bots-withdrawal-of-its-notice-takes-the-notice-out-of-the-thread-part",
  [
    "ConversationTests.testTheBotsWithdrawalOfItsNoticeTakesTheNoticeOutOfTheThread (the notice under the thread; the line under the prompt waits for R2b)",
  ],
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const notice = w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, { say: "notice", markdown: "restart waits" }),
    });
    const after = w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, { say: "say", markdown: "after" }),
    });
    const refs = () => messages(w.t).map((m) => m.key);
    assert.deepEqual(refs(), [key(notice), key(after)]);
    w.deliver({ kind: 11, from: BOT, json: inThread(root, { withdrawn: true }), re: notice });
    assert.deepEqual(refs(), [key(after)], "the notice's row is gone, the others stay");
  },
);

scenario(
  "a-withdrawal-changes-nothing-for-another-senders-message-or-an-answer",
  ["ConversationTests.testAWithdrawalChangesNothingForAnotherSendersMessageOrAnAnswer"],
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const hers = w.deliver({
      kind: 1,
      from: ALICE,
      json: inThread(root, { markdown: "a word of hers" }),
    });
    const answer = refOfBytes(BOT, 0xaa);
    w.deliver({ kind: 4, from: BOT, json: inThread(root, { markdown: "the answer" }), re: answer });
    const before = w.t.items.length;
    w.deliver({ kind: 11, from: BOT, json: inThread(root, { withdrawn: true }), re: hers });
    w.deliver({ kind: 11, from: BOT, json: inThread(root, { withdrawn: true }), re: answer });
    assert.equal(w.t.items.length, before, "another sender's message and an answer stay");
    // Her own withdrawal of her own message is no bot's: nothing either.
    w.deliver({ kind: 11, from: ALICE, json: inThread(root, { withdrawn: true }), re: hers });
    assert.equal(w.t.items.length, before);
  },
);

scenario(
  "a-withdrawal-of-a-text-is-no-reply-one-thread",
  [
    "ConversationTests.testAWithdrawalOfATextIsNoReplyAndMovesNoSession (the thread's own last reply; the sessions' order waits for R2b)",
  ],
  (w) => {
    const first = prompt(w, "first");
    start(w, first);
    const notice = w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(first, { say: "notice", markdown: "restart waits" }),
    });
    const lastReply = w.t.lastReply;
    // The restart withdraws every session's notice at once, later than any reply: it makes no session newer.
    w.deliver({
      kind: 11,
      from: BOT,
      json: inThread(first, { withdrawn: true }),
      re: notice,
      time: 1_700_000_900_000,
    });
    assert.equal(w.t.items.length, 0);
    assert.equal(w.t.lastReply, lastReply, "the withdrawal is not a reply");
  },
);

scenario(
  "a-withdrawn-request-still-reads-withdrawn-beside-a-text-that-is-withdrawn-too",
  ["ConversationTests.testAWithdrawnRequestStillReadsWithdrawnBesideATextThatIsWithdrawnToo"],
  (w) => {
    const root = prompt(w, "go");
    const req = ask(w, root, "hold", "Hold");
    const notice = w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, { say: "notice", markdown: "restart waits" }),
    });
    w.deliver({ kind: 11, from: BOT, json: inThread(root, { withdrawn: true }), re: req });
    assert.equal(request(w.t, req)?.is, "withdrawn");
    assert.equal(w.t.items.length, 2, "the withdrawn request's card and the notice stay");
    w.deliver({ kind: 11, from: BOT, json: inThread(root, { withdrawn: true }), re: notice });
    assert.equal(
      request(w.t, req)?.is,
      "withdrawn",
      "the notice's withdrawal leaves the request as it was",
    );
    assert.equal(w.t.items.length, 1);
  },
);

scenario(
  "a-cut-and-a-not-read-end-the-prompt",
  ["ConversationTests.testACutAndANotReadEndThePrompt"],
  (w) => {
    const root = prompt(w, "one");
    start(w, root);
    w.deliver({ kind: 6, from: BOT, json: {}, re: root });
    const other = w.deliver({
      kind: 2,
      from: ALICE,
      json: inThread(root, { text: "two" }),
      to: BOT,
    });
    w.deliver({ kind: 7, from: BOT, json: {}, re: other });
    assert.equal(status(w.t, root), "cut");
    assert.equal(status(w.t, other), "not-read");
    assert.equal(threadState(w.t), "idle");
  },
);

scenario(
  "the-start-of-a-prompt-is-kept-with-its-time",
  ["ConversationTests.testTheStartOfAPromptIsKeptWithItsTime"],
  (w) => {
    const root = prompt(w, "one", {}, 1_700_000_000_000);
    assert.equal(w.t.started.size, 0, "sent, not started");
    start(w, root, 1_700_000_005_000);
    assert.equal(
      w.t.started.get(key(root)),
      1_700_000_005_000,
      "the bot's start, not the prompt's send",
    );
    w.deliver({ kind: 6, from: BOT, json: {}, re: root, time: 1_700_000_009_000 });
    assert.equal(status(w.t, root), "cut");
    assert.equal(w.t.started.get(key(root)), 1_700_000_005_000, "a cut keeps it");
  },
);

scenario(
  "each-prompt-keeps-its-own-start-and-a-start-of-another-bot-is-no-start",
  ["ConversationTests.testEachPromptKeepsItsOwnStartAndAStartOfAnotherBotIsNoStart"],
  (w) => {
    const root = prompt(w, "one", {}, 1_700_000_000_000);
    start(w, root, 1_700_000_001_000);
    w.deliver({
      kind: 5,
      from: BOT,
      json: inThread(root, { markdown: "Done." }),
      re: root,
      time: 1_700_000_002_000,
    });
    const second = w.deliver({
      kind: 2,
      from: ALICE,
      json: inThread(root, { text: "two" }),
      to: BOT,
      time: 1_700_000_010_000,
    });
    start(w, second, 1_700_000_011_000, 7);
    assert.deepEqual(
      [...w.t.started.keys()],
      [key(root)],
      "only the session's bot starts a prompt",
    );
    start(w, second, 1_700_000_012_000);
    assert.equal(w.t.started.get(key(second)), 1_700_000_012_000);
    assert.equal(w.t.started.get(key(root)), 1_700_000_001_000, "answered, its start stays");
  },
);

scenario(
  "a-session-whose-newest-prompt-is-sent-is-idle-with-that-prompt-sent",
  ["ConversationTests.testASessionWhoseNewestPromptIsSentIsIdleWithThatPromptSent"],
  (w) => {
    const root = prompt(w, "one");
    start(w, root);
    w.deliver({ kind: 5, from: BOT, json: inThread(root, { markdown: "Done." }), re: root });
    const next = w.deliver({
      kind: 2,
      from: ALICE,
      json: inThread(root, { text: "two" }),
      to: BOT,
    });
    assert.deepEqual(
      [...w.t.prompts],
      [
        [key(root), "answered"],
        [key(next), "sent"],
      ],
    );
    assert.equal(threadState(w.t), "idle");
  },
);

scenario(
  "an-answer-that-never-lands-leaves-its-parts-shown",
  ["ConversationTests.testAnAnswerThatNeverLandsLeavesItsPartsShown"],
  (w) => {
    const root = prompt(w, "long");
    start(w, root);
    w.deliver({
      kind: 4,
      from: BOT,
      json: inThread(root, { markdown: "part one" }),
      re: refOfBytes(BOT, 0xbb),
    });
    assert.equal(answers(w.t).at(-1)?.markdown, "part one");
    assert.equal(threadState(w.t), "running");
  },
);

scenario(
  "a-thread-between-people-is-no-session",
  ["ConversationTests.testMessagesBetweenPeopleAndTheBotsTexts (the thread between people)"],
  (w) => {
    const hello = w.deliver({ kind: 1, from: ALICE, json: { markdown: "hello" } });
    w.deliver({
      kind: 1,
      from: ALICE,
      json: inThread(hello, { markdown: "a reply in its thread" }),
    });
    assert.equal(w.t.bot, undefined, "a thread between people is no session");
    assert.equal(w.t.items.length, 1);
  },
);

scenario(
  "the-bots-notice-in-its-prompts-thread",
  ["ConversationTests.testMessagesBetweenPeopleAndTheBotsTexts (the bot's notice)"],
  (w) => {
    const root = prompt(w, "x");
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, { say: "notice", markdown: "Bound to ~/code" }),
    });
    const notice = messages(w.t).at(-1);
    assert.deepEqual(notice?.body, { is: "text", markdown: "Bound to ~/code", say: "notice" });
  },
);

scenario(
  "only-the-sessions-bot-moves-its-prompts-and-only-its-owner-answers",
  ["ConversationTests.testOnlyTheSessionsBotMovesItsPromptsAndOnlyItsOwnerAnswers"],
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    w.deliver({ kind: 6, from: OTHER, json: {}, re: root }); // another bot of the channel
    assert.equal(status(w.t, root), "running", "another bot cuts nothing here");
    const req = ask(w, root, "permission");
    w.deliver({
      kind: 10,
      from: BOB,
      json: inThread(root, { answer: PERMISSION }),
      to: BOT,
      re: req,
    });
    assert.equal(request(w.t, req)?.is, "open", "the bot takes its owner's reply alone");
    assert.equal(threadState(w.t), "waiting");
    w.deliver({
      kind: 10,
      from: ALICE,
      json: inThread(root, { answer: PERMISSION }),
      to: BOT,
      re: req,
    });
    assert.equal(request(w.t, req)?.is, "replied");
  },
);

scenario(
  "an-empty-answer-keeps-what-its-parts-showed",
  ["ConversationTests.testAnEmptyAnswerKeepsWhatItsPartsShowed"],
  (w) => {
    const root = prompt(w, "go");
    const parts = refOfBytes(BOT, 0xcc);
    w.deliver({ kind: 4, from: BOT, json: inThread(root, { markdown: "shown" }), re: parts });
    w.deliver({
      kind: 5,
      from: BOT,
      json: inThread(root, { markdown: "" }),
      re: root,
      name: parts.name,
    });
    assert.equal(answers(w.t).at(-1)?.markdown, "shown");
    assert.equal(answers(w.t).at(-1)?.done, true);
  },
);

scenario(
  "an-unreadable-body-whose-thread-reads-stays-in-its-thread",
  ["ConversationTests.testAnUnreadableBodyWhoseThreadReadsStaysInItsThread"],
  (w) => {
    const root = prompt(w, "go");
    w.deliver({
      kind: 9,
      from: BOT,
      json: inThread(root, { title: "bad", request: "not an object" }),
      re: root,
    });
    assert.equal(messages(w.t).at(-1)?.body.is, "unreadable");
  },
);

scenario(
  "a-prompt-awaits-the-bot-until-it-starts-or-answers",
  ["ConversationTests.testAPromptAwaitsTheBotUntilItStartsOrAnswers"],
  (w) => {
    const root = prompt(w, "one");
    const second = w.deliver({
      kind: 2,
      from: ALICE,
      json: inThread(root, { text: "two" }),
      to: BOT,
    });
    assert.equal(awaitsBot(w.t, root), true, "sent, no sign of the bot");
    assert.equal(awaitsBot(w.t, second), true);
    start(w, root);
    assert.equal(awaitsBot(w.t, root), false, "the bot started it");
    assert.equal(awaitsBot(w.t, second), true, "behind the one that runs, not started");
    w.deliver({ kind: 5, from: BOT, json: inThread(root, { markdown: "done" }), re: root });
    start(w, second);
    assert.equal(awaitsBot(w.t, second), false);
    assert.equal(awaitsBot(w.t, refOfBytes(ALICE, 0xee)), false, "no prompt of the thread");
  },
);

scenario(
  "a-word-prompt-the-bot-answered-with-a-tell-text-never-awaits-the-bot",
  ["ConversationTests.testAWordPromptTheBotAnsweredWithATellTextNeverAwaitsTheBot"],
  (w) => {
    const root = prompt(w, "one");
    start(w, root);
    w.deliver({ kind: 5, from: BOT, json: inThread(root, { markdown: "done" }), re: root });
    const word = w.deliver({
      kind: 2,
      from: ALICE,
      json: inThread(root, { text: "@bot /model opus" }),
      to: BOT,
    });
    assert.equal(awaitsBot(w.t, word), true, "no sign of the bot after it yet");
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, { say: "tell", markdown: "Model set to opus." }),
    });
    assert.equal(status(w.t, word), "sent", "a word gets no start and no answer of its own");
    assert.equal(awaitsBot(w.t, word), false, "the bot's text came after it");
    const next = w.deliver({
      kind: 2,
      from: ALICE,
      json: inThread(root, { text: "two" }),
      to: BOT,
    });
    assert.equal(
      awaitsBot(w.t, next),
      true,
      "an item of the bot before a prompt says nothing of it",
    );
    assert.equal(awaitsBot(w.t, word), false);
  },
);

scenario(
  "a-text-of-another-sender-after-a-prompt-does-not-make-it-taken",
  ["ConversationTests.testATextOfAnotherSenderAfterAPromptDoesNotMakeItTaken"],
  (w) => {
    const root = prompt(w, "one");
    start(w, root);
    w.deliver({ kind: 5, from: BOT, json: inThread(root, { markdown: "done" }), re: root });
    const next = w.deliver({
      kind: 2,
      from: ALICE,
      json: inThread(root, { text: "two" }),
      to: BOT,
    });
    w.deliver({ kind: 1, from: ALICE, json: inThread(root, { markdown: "a note of mine" }) });
    assert.equal(awaitsBot(w.t, next), true);
  },
);

scenario(
  "a-root-the-bot-settled-never-awaits-even-when-its-own-start-and-answer-are-not-on-the-page",
  [
    "ConversationTests.testARootTheBotSettledNeverAwaitsEvenWhenItsOwnStartAndAnswerAreNotOnThePage",
  ],
  (w) => {
    const root = prompt(w, "old");
    w.deliver({
      kind: 4,
      from: BOT,
      json: inThread(root, { markdown: "a later part" }),
      re: refOfBytes(BOT, 0xaa),
    });
    assert.equal(status(w.t, root), "sent", "nothing on this page started or answered the root");
    assert.notEqual(w.t.settlement, undefined);
    assert.equal(awaitsBot(w.t, root), false);
    const follow = w.deliver({
      kind: 2,
      from: ALICE,
      json: inThread(root, { text: "new" }),
      to: BOT,
    });
    assert.equal(
      awaitsBot(w.t, follow),
      true,
      "a prompt of an open thread is judged by its own status alone",
    );
  },
);

scenario(
  "a-prompt-is-queued-while-an-earlier-prompt-of-the-thread-runs",
  ["ConversationTests.testAPromptIsQueuedWhileAnEarlierPromptOfTheThreadRuns"],
  (w) => {
    const root = prompt(w, "one");
    start(w, root);
    const second = w.deliver({
      kind: 2,
      from: ALICE,
      json: inThread(root, { text: "two" }),
      to: BOT,
    });
    const third = w.deliver({
      kind: 2,
      from: ALICE,
      json: inThread(root, { text: "three" }),
      to: BOT,
    });
    const queuedNow = () => queued(w.t);
    assert.equal(queuedNow().has(key(root)), false, "the one that runs is not queued");
    assert.equal(queuedNow().has(key(second)), true);
    assert.equal(queuedNow().has(key(third)), true);
    start(w, second); // the bot starts every prompt it reads, a queued one too
    assert.equal(status(w.t, second), "running");
    assert.equal(queuedNow().has(key(second)), true, "running by its start, still behind the root");
    w.deliver({ kind: 5, from: BOT, json: inThread(root, { markdown: "done one" }), re: root });
    assert.equal(queuedNow().has(key(second)), false, "the earlier prompt ended on its answer");
    assert.equal(queuedNow().has(key(third)), true, "now behind the second, which runs");
    w.deliver({ kind: 7, from: BOT, json: {}, re: second });
    assert.equal(queuedNow().has(key(third)), false, "nothing before it runs any more");
  },
);

// MARK: ConversationTests, what the bot says to the owner's reply

scenario(
  "a-reason-on-a-reply-is-drawn-on-its-request-and-makes-no-thread-item",
  ["ConversationTests.testAReasonOnAReplyIsDrawnOnItsRequestAndMakesNoThreadItem"],
  (w) => {
    const s = replied(w);
    assert.equal(request(w.t, s.request)?.is, "replied");
    const count = w.t.items.length;
    // A refusal can carry `thread: ""`: only `re` finds its place.
    w.deliver({
      kind: 5,
      from: BOT,
      json: { thread: "", markdown: "The bot is no longer waiting for this answer." },
      re: s.reply,
    });
    assert.equal(w.t.items.length, count, "a verdict is no thread item");
    assert.equal(request(w.t, s.request)?.is, "open", "the request still waits");
    assert.equal(threadState(w.t), "waiting");
    assert.equal(
      reasonOf(w.t, s.request, bytes(ALICE)),
      "The bot is no longer waiting for this answer.",
    );
    assert.equal(
      reasonOf(w.t, s.request, bytes(7)),
      undefined,
      "the card shows this device's reply's reason",
    );
    assert.equal(status(w.t, s.root), "running", "no prompt moved");
  },
);

scenario(
  "another-bots-verdict-on-a-reply-is-ignored",
  ["ConversationTests.testAnotherBotsVerdictOnAReplyIsIgnored"],
  (w) => {
    const s = replied(w);
    w.deliver({ kind: 5, from: OTHER, json: { thread: key(s.root), markdown: "" }, re: s.reply });
    w.deliver({
      kind: 5,
      from: OTHER,
      json: { thread: key(s.root), markdown: "not me" },
      re: s.reply,
    });
    w.deliver({ kind: 7, from: OTHER, json: {}, re: s.reply });
    assert.equal(request(w.t, s.request)?.is, "replied");
    assert.equal(reasonOf(w.t, s.request, bytes(ALICE)), undefined);
    assert.equal(answers(w.t).length, 0);
  },
);

scenario(
  "the-bots-empty-verdict-answers-a-request-whatever-came-before",
  ["ConversationTests.testTheBotsEmptyVerdictAnswersARequestWhateverCameBefore"],
  (w) => {
    const s = replied(w);
    // The bot's real order: the core withdraws the accepted request, then the module writes the empty kind 5.
    w.deliver({ kind: 11, from: BOT, json: inThread(s.root, { withdrawn: true }), re: s.request });
    assert.equal(request(w.t, s.request)?.is, "withdrawn");
    w.deliver({ kind: 5, from: BOT, json: { thread: "", markdown: "" }, re: s.reply });
    assert.equal(request(w.t, s.request)?.is, "answered");
    w.deliver({ kind: 11, from: BOT, json: inThread(s.root, { withdrawn: true }), re: s.request });
    assert.equal(request(w.t, s.request)?.is, "answered", "a withdrawal never takes it back");
  },
);

scenario(
  "a-rewritten-request-keeps-its-text-over-the-verdict-written-after-it",
  ["ConversationTests.testARewrittenRequestKeepsItsTextOverTheVerdict (the verdict first)"],
  (w) => {
    const s = replied(w, "setup", SETUP);
    w.deliver({ kind: 5, from: BOT, json: { thread: "", markdown: "" }, re: s.reply });
    assert.equal(request(w.t, s.request)?.is, "answered");
    w.deliver({
      kind: 11,
      from: BOT,
      json: inThread(s.root, { markdown: "Set: default" }),
      re: s.request,
    });
    assert.deepEqual(request(w.t, s.request), { is: "rewritten", markdown: "Set: default" });
  },
);

scenario(
  "a-rewritten-request-keeps-its-text-over-the-verdict-written-before-it",
  ["ConversationTests.testARewrittenRequestKeepsItsTextOverTheVerdict (the rewrite first)"],
  (w) => {
    const s = replied(w, "setup", SETUP);
    w.deliver({
      kind: 11,
      from: BOT,
      json: inThread(s.root, { markdown: "Set: default" }),
      re: s.request,
    });
    w.deliver({ kind: 5, from: BOT, json: { thread: "", markdown: "" }, re: s.reply });
    assert.deepEqual(request(w.t, s.request), { is: "rewritten", markdown: "Set: default" });
  },
);

scenario(
  "a-request-with-no-accepted-reply-stays-withdrawn",
  ["ConversationTests.testARequestWithNoAcceptedReplyStaysWithdrawn"],
  (w) => {
    const s = replied(w);
    w.deliver({
      kind: 5,
      from: BOT,
      json: { thread: "", markdown: "could not read" },
      re: s.reply,
    });
    w.deliver({ kind: 11, from: BOT, json: inThread(s.root, { withdrawn: true }), re: s.request });
    assert.equal(request(w.t, s.request)?.is, "withdrawn");
    assert.equal(
      reasonOf(w.t, s.request, bytes(ALICE)),
      undefined,
      "a status other than open wins over a reason",
    );
  },
);

scenario(
  "a-start-a-cut-and-a-not-read-on-a-reply-move-no-prompt",
  ["ConversationTests.testAStartACutAndANotReadOnAReplyMoveNoPrompt"],
  (w) => {
    const s = replied(w);
    start(w, s.reply);
    assert.equal(request(w.t, s.request)?.is, "replied", "a start is no verdict");
    assert.equal(reasonOf(w.t, s.request, bytes(ALICE)), undefined);
    w.deliver({ kind: 6, from: BOT, json: {}, re: s.reply });
    assert.equal(status(w.t, s.root), "running");
    assert.equal(request(w.t, s.request)?.is, "open");
    assert.equal(reasonOf(w.t, s.request, bytes(ALICE)), "The bot did not take this answer.");
    w.deliver({ kind: 7, from: BOT, json: {}, re: s.reply });
    assert.equal(status(w.t, s.root), "running");
    assert.equal(reasonOf(w.t, s.request, bytes(ALICE)), "The bot could not read this answer.");
  },
);

scenario(
  "an-answer-to-a-prompt-is-still-its-answer",
  ["ConversationTests.testAnAnswerToAPromptIsStillItsAnswer"],
  (w) => {
    const s = replied(w);
    w.deliver({ kind: 5, from: BOT, json: inThread(s.root, { markdown: "done" }), re: s.root });
    assert.equal(status(w.t, s.root), "answered");
    assert.equal(answers(w.t).length, 1);
  },
);

scenario(
  "a-strangers-reply-gets-no-verdict-even-when-it-names-the-bot",
  ["ConversationTests.testAStrangersReplyGetsNoVerdictEvenWhenItNamesTheBot"],
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const req = ask(w, root, "permission");
    const reply = w.deliver({
      kind: 10,
      from: 8,
      json: { answer: PERMISSION },
      to: BOT,
      re: req,
    });
    w.deliver({ kind: 5, from: BOT, json: { thread: "", markdown: "" }, re: reply });
    assert.equal(request(w.t, req)?.is, "open", "neither replied nor answered");
  },
);

scenario(
  "a-reply-to-another-bot-gets-no-verdict",
  ["ConversationTests.testAReplyToAnotherBotGetsNoVerdict"],
  (w) => {
    const s = replied(w);
    const reply = w.deliver({
      kind: 10,
      from: ALICE,
      json: { answer: PERMISSION },
      to: OTHER,
      re: s.request,
    });
    w.deliver({ kind: 5, from: OTHER, json: { thread: "", markdown: "" }, re: reply });
    assert.equal(
      request(w.t, s.request)?.is,
      "replied",
      "only the first reply, to the session's bot, counted",
    );
  },
);

scenario(
  "an-own-device-that-never-prompted-here",
  ["ConversationTests.testAnOwnDeviceThatNeverPromptedHere (the device known first)"],
  (w) => {
    w.setOwnDevices([MAC]);
    const root = prompt(w, "go");
    start(w, root);
    const req = ask(w, root, "permission");
    const reply = w.deliver({
      kind: 10,
      from: MAC,
      json: { answer: PERMISSION },
      to: BOT,
      re: req,
    });
    assert.equal(request(w.t, req)?.is, "replied", "a second Mac cannot reply twice");
    w.deliver({ kind: 5, from: BOT, json: { thread: "", markdown: "" }, re: reply });
    assert.equal(request(w.t, req)?.is, "answered");
  },
);

scenario(
  "an-own-device-learned-after-the-messages",
  [
    "ConversationTests.testAnOwnDeviceThatNeverPromptedHere (the device learned later: the thread is read again)",
  ],
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const req = ask(w, root, "permission");
    w.deliver({ kind: 10, from: MAC, json: { answer: PERMISSION }, to: BOT, re: req });
    assert.equal(request(w.t, req)?.is, "open");
    w.setOwnDevices([MAC]);
    assert.equal(request(w.t, req)?.is, "replied");
  },
);

scenario(
  "the-owners-replies-are-no-thread-items",
  ["ConversationTests.testTheOwnersRepliesAreNoThreadItems"],
  (w) => {
    replied(w);
    assert.equal(
      messages(w.t).some((m) => m.kind === 10),
      false,
    );
  },
);

scenario(
  "a-verdict-moves-the-sessions-last-reply",
  ["ConversationTests.testAVerdictMovesTheSessionsLastReply"],
  (w) => {
    const s = replied(w);
    const before = w.t.lastReply ?? 0;
    w.deliver({
      kind: 5,
      from: BOT,
      json: { thread: "", markdown: "" },
      re: s.reply,
      time: 1_800_000_000_000,
    });
    assert.ok((w.t.lastReply ?? 0) > before);
  },
);

// MARK: ConversationTests, the owner's own words and what settles a prompt

scenario(
  "a-flag-that-is-not-a-boolean-is-no-control",
  ["ConversationTests.testAFlagThatIsNotABooleanIsNoControl"],
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    for (const flag of [1, "true", 0]) {
      const p = w.deliver({
        kind: 2,
        from: ALICE,
        json: inThread(root, { text: "/stop", control: flag }),
        to: BOT,
      });
      const held = messages(w.t).find((m) => m.key === key(p));
      assert.equal(held?.control, false, `${flag}`);
    }
  },
);

scenario(
  "a-prompt-with-the-flag-and-text-that-is-no-word-is-drawn-with-its-whole-turn",
  [
    "ConversationTests.testAPromptWithTheFlagFromAnotherSenderOrWithOtherTextIsDrawnWithItsWholeTurn (the owner's device with other text)",
  ],
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const odd = w.deliver({
      kind: 2,
      from: ALICE,
      json: inThread(root, { text: "rm everything", control: true }),
      to: BOT,
    });
    w.deliver({ kind: 5, from: BOT, json: inThread(root, { markdown: "done" }), re: odd });
    assert.equal(hasMessage(w.t, odd), true);
    assert.equal(hasAnswer(w.t, "done"), true);
  },
);

scenario(
  "a-stop-typed-by-the-owner-is-still-drawn-with-its-answer",
  ["ConversationTests.testAStopTypedByTheOwnerIsStillDrawnWithItsAnswer"],
  (w) => {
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
      json: inThread(root, { text: "/stop" }),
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
    assert.equal(
      messages(w.t).some((m) => m.body.is === "prompt" && m.body.text === "/stop"),
      true,
    );
    assert.equal(hasAnswer(w.t, "Stopped."), true);
  },
);

scenario(
  "an-answer-that-says-no-session-settles-a-word-with-no-line",
  ["ConversationTests.testAnAnswerThatSaysNoSessionSettlesAWordWithNoLine"],
  (w) => {
    const root = prompt(w, "/stop");
    start(w, root);
    w.deliver({
      kind: 5,
      from: BOT,
      json: inThread(root, { markdown: "", session: false }),
      re: root,
    });
    assert.equal(w.t.settlement, "no-session");
    assert.equal(w.t.items.length, 0);
    assert.equal(status(w.t, root), "answered");
  },
);

scenario(
  "an-answer-without-the-flag-settles-a-session",
  [
    "ConversationTests.testAnAnswerWithoutTheFlagAndASetupRequestAndAPartSettleASession (the answer)",
  ],
  (w) => {
    const resumed = prompt(w, "/resume old");
    w.deliver({ kind: 5, from: BOT, json: inThread(resumed, { markdown: "" }), re: resumed });
    assert.equal(w.t.settlement, "session");
  },
);

scenario(
  "a-setup-request-settles-a-session",
  [
    "ConversationTests.testAnAnswerWithoutTheFlagAndASetupRequestAndAPartSettleASession (the setup request)",
  ],
  (w) => {
    const asked = prompt(w, "go");
    ask(w, asked, "setup", "Setup", asked);
    assert.equal(w.t.settlement, "session");
  },
);

scenario(
  "a-part-settles-a-session",
  ["ConversationTests.testAnAnswerWithoutTheFlagAndASetupRequestAndAPartSettleASession (the part)"],
  (w) => {
    const streamed = prompt(w, "go on");
    w.deliver({
      kind: 4,
      from: BOT,
      json: inThread(streamed, { markdown: "Working" }),
      re: refOfBytes(BOT, 0xcc),
    });
    assert.equal(w.t.settlement, "session");
  },
);

scenario(
  "a-bots-text-in-the-prompts-own-thread-is-a-session-sign",
  ["ConversationTests.testABotsTextInThePromptsOwnThreadIsASessionSign"],
  (w) => {
    const root = prompt(w, "x");
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, { say: "notice", markdown: "Set: model default" }),
    });
    assert.equal(w.t.settlement, "session");
  },
);

scenario(
  "the-first-sign-wins-a-setup-request-before-a-cancelled-answer",
  [
    "ConversationTests.testTheFirstSignWinsInPositionOrderAndNeverChanges (the setup request first; the line first waits for R2b)",
  ],
  (w) => {
    const cancelled = prompt(w, "go");
    ask(w, cancelled, "setup", "Setup", cancelled);
    w.deliver({
      kind: 5,
      from: BOT,
      json: inThread(cancelled, { markdown: "", session: false }),
      re: cancelled,
    });
    assert.equal(w.t.settlement, "session");
  },
);

scenario(
  "a-cut-settles-nothing",
  [
    "ConversationTests.testACutSettlesNothingAndANotReadBeforeAnySignIsNotRun (the cut and the late part)",
  ],
  (w) => {
    const died = prompt(w, "one");
    start(w, died);
    w.deliver({ kind: 6, from: BOT, json: {}, re: died });
    assert.equal(
      w.t.settlement,
      undefined,
      "a run that died after it started is no prompt that never ran",
    );
    assert.equal(status(w.t, died), "cut");
    assert.equal(unsettledNote(w.t, died), "Interrupted");
    assert.equal(showsSummary(w.t, 2), true, "its thread can be opened");
    w.deliver({
      kind: 4,
      from: BOT,
      json: inThread(died, { markdown: "late" }),
      re: refOfBytes(BOT, 0xbb),
    });
    assert.equal(w.t.settlement, "session", "a later sign decides");
  },
);

scenario(
  "a-not-read-before-any-sign-is-not-run",
  ["ConversationTests.testACutSettlesNothingAndANotReadBeforeAnySignIsNotRun (the not-read)"],
  (w) => {
    const unread = prompt(w, "two");
    w.deliver({ kind: 7, from: BOT, json: {}, re: unread });
    assert.equal(w.t.settlement, "not-run");
    assert.equal(isWord(w.t), true);
    assert.equal(showsSummary(w.t, 2), false);
  },
);

scenario(
  "a-tell-then-an-answer-without-the-flag-is-still-a-session",
  [
    "ConversationTests.testATellInAnUnsettledWordsThreadIsNoSessionSign (the run; the word's line waits for R2b)",
  ],
  (w) => {
    const run = prompt(w, "fix it");
    w.deliver({ kind: 1, from: BOT, json: inThread(run, { say: "tell", markdown: "A refusal." }) });
    assert.equal(
      w.t.settlement,
      undefined,
      "the bot's answer to a Stop typed in the thread is no sign",
    );
    w.deliver({ kind: 5, from: BOT, json: inThread(run, { markdown: "done" }), re: run });
    assert.equal(w.t.settlement, "session");
  },
);

// MARK: LinesTests

scenario(
  "a-line-opens-under-its-prompt-and-its-edits-follow-its-status-output-and-preview",
  ["LinesTests.testALineOpensUnderItsPromptAndItsEditsFollowItsStatusOutputAndPreview"],
  (w) => {
    const t = turn(w);
    const ref = t.line(update("Run: make test", { startedAt: 1_700_000_100_000 }));
    assert.equal(lines(w.t).length, 1);
    assert.equal(lines(w.t)[0]?.fields.title, "Run: make test");
    assert.equal(lines(w.t)[0]?.fields.status, "in_progress");
    assert.deepEqual(lines(w.t)[0]?.prompt, t.root);
    assert.equal(lines(w.t)[0]?.fields.startedAt, 1_700_000_100_000);
    t.edit(ref, update("Run: make test", { status: "error", startedAt: 1_700_000_100_000 }));
    assert.equal(lines(w.t)[0]?.fields.status, "error");
    assert.equal(lines(w.t)[0]?.fields.output, undefined);
    t.edit(
      ref,
      update("Run: make test", {
        status: "error",
        output: "1 test failed",
        startedAt: 1_700_000_100_000,
      }),
    );
    assert.equal(lines(w.t)[0]?.fields.output, "1 test failed");
    t.edit(ref, update("Edit: notes.txt", { status: "complete", preview: diffPreview() }));
    assert.equal(lines(w.t)[0]?.fields.preview?.summary, "Added 1 line, removed 1 line");
    assert.equal(lines(w.t)[0]?.fields.preview?.language, "diff");
    assert.equal(lines(w.t).length, 1, "an edit is no new entry");
    assert.equal(w.t.items.length, 1);
    assert.equal(w.t.settlement, "session", "a line is a sign of a session");
  },
);

scenario(
  "a-line-reads-every-field-of-the-task-update",
  ["LinesTests.testALineReadsEveryFieldOfTheTaskUpdate"],
  (w) => {
    const t = turn(w);
    t.line(
      update("Agent: look", {
        details: "3 calls",
        output: "done",
        task: true,
        message: true,
        calls: 3,
      }),
    );
    const fields = lines(w.t)[0]?.fields;
    assert.deepEqual([fields?.details, fields?.output], ["3 calls", "done"]);
    assert.equal(fields?.task, true);
    assert.equal(fields?.message, true);
    assert.equal(fields?.calls, 3);
    assert.equal(fields?.startedAt, undefined);
    assert.equal(fields?.preview, undefined);
  },
);

scenario(
  "an-agent-is-read-when-it-is-a-string-and-nothing-otherwise",
  ["LinesTests.testAnAgentIsReadWhenItIsAStringAndNilOtherwise"],
  (w) => {
    const t = turn(w);
    t.line(update("Agent(look)", { task: true, agent: "look at the tests" }));
    t.line(update("Agent(older bot)", { task: true })); // an older bot never sends the field
    t.line(update("Agent(wrong)", { task: true, agent: 3 }));
    t.line(update("Agent(null)", { task: true, agent: null }));
    assert.deepEqual(
      lines(w.t).map((l) => l.fields.agent),
      ["look at the tests", undefined, undefined, undefined],
    );
  },
);

scenario(
  "a-task-update-that-does-not-read-is-an-unreadable-message",
  ["LinesTests.testATaskUpdateThatDoesNotReadIsAnUnreadableMessage"],
  (w) => {
    const t = turn(w);
    t.line({ title: "no status" });
    t.line(update("bad status", { status: "weird" }));
    assert.equal(lines(w.t).length, 0);
    const all = entries(w.t);
    assert.equal(all.length, 1);
    assert.equal(all[0]?.is === "unreadable" && all[0].count, 2);
  },
);

scenario(
  "a-line-stays-open-past-its-prompts-answer",
  ["LinesTests.testALineStaysOpenPastItsPromptsAnswer"],
  (w) => {
    const t = turn(w);
    t.line(update("a", { startedAt: 1_700_000_100_000 }));
    t.line(update("b"));
    t.line(update("c", { status: "pending" }));
    t.line(update("d", { status: "complete" }));
    const states = () => lines(w.t).map((l) => lineState(w.t, l));
    assert.deepEqual(states(), [
      { is: "running", since: 1_700_000_100_000 },
      { is: "running" },
      { is: "waiting" },
      { is: "written" },
    ]);
    t.answer("Done.");
    assert.deepEqual(states(), [
      { is: "running", since: 1_700_000_100_000 },
      { is: "running" },
      { is: "waiting" },
      { is: "written" },
    ]);
  },
);

scenario(
  "a-line-with-no-prompt-reads-as-one-of-an-answered-prompt",
  ["LinesTests.testALineWithNoPromptReadsAsOneOfAnAnsweredPrompt"],
  (w) => {
    const t = turn(w);
    t.line(update("a", { startedAt: 1_700_000_100_000 }), { re: null });
    t.line(update("b", { status: "pending" }), { re: null });
    assert.equal(lines(w.t)[0]?.prompt, undefined);
    assert.deepEqual(lineState(w.t, lines(w.t)[0] as WorkLine), {
      is: "running",
      since: 1_700_000_100_000,
    });
    assert.deepEqual(lineState(w.t, lines(w.t)[1] as WorkLine), { is: "waiting" });
  },
);

scenario(
  "a-thread-with-an-open-line-runs-after-its-prompt-is-answered",
  ["LinesTests.testAThreadWithAnOpenLineRunsAfterItsPromptIsAnswered"],
  (w) => {
    const t = turn(w);
    const task = t.line(update("Agent(look)", { startedAt: 1_700_000_100_000, task: true }));
    t.line(update("Read(a.ts)"));
    t.answer("Done.");
    assert.equal(threadState(w.t), "running", "the prompt is answered, two lines are open");
    assert.deepEqual(
      openLines(w.t).map((l) => l.fields.title),
      ["Agent(look)", "Read(a.ts)"],
      "oldest first",
    );
    t.edit(task, update("Agent(look)", { status: "complete", task: true }));
    assert.equal(threadState(w.t), "running", "one line is still open");
    assert.deepEqual(
      openLines(w.t).map((l) => l.fields.title),
      ["Read(a.ts)"],
    );
  },
);

scenario(
  "a-thread-is-idle-once-its-lines-are-closed",
  ["LinesTests.testAThreadIsIdleOnceItsLinesAreClosedAndAWaitingRequestStillWins (closed)"],
  (w) => {
    const t = turn(w);
    const ref = t.line(update("Run: make", { task: true }));
    t.answer("Done.");
    assert.equal(threadState(w.t), "running");
    t.edit(ref, update("Run: make", { status: "complete", task: true }));
    assert.equal(threadState(w.t), "idle");
    assert.equal(openLines(w.t).length, 0);
  },
);

scenario(
  "an-interrupted-line-is-not-open",
  ["LinesTests.testAThreadIsIdleOnceItsLinesAreClosedAndAWaitingRequestStillWins (cut)"],
  (w) => {
    const t = turn(w);
    t.line(update("a", { task: true }));
    w.deliver({ kind: 6, from: BOT, json: {}, re: t.root });
    assert.equal(threadState(w.t), "idle", "an interrupted line is not open");
  },
);

scenario(
  "a-waiting-request-still-wins-over-an-open-line",
  ["LinesTests.testAThreadIsIdleOnceItsLinesAreClosedAndAWaitingRequestStillWins (asking)"],
  (w) => {
    const t = turn(w);
    t.line(update("Agent(x)", { task: true }));
    t.answer("Done.");
    ask(w, t.root, "permission", "Allow Edit?");
    assert.equal(threadState(w.t), "waiting");
  },
);

scenario(
  "a-line-of-a-cut-prompt-is-interrupted",
  ["LinesTests.testALineOfACutOrUnreadPromptIsInterrupted (cut)"],
  (w) => {
    const t = turn(w);
    t.line(update("a"));
    t.line(update("b", { status: "pending" }));
    t.line(update("c", { status: "error" }));
    w.deliver({ kind: 6, from: BOT, json: {}, re: t.root });
    const states = lines(w.t).map((l) => lineState(w.t, l).is);
    assert.deepEqual(
      states,
      ["interrupted", "interrupted", "written"],
      "a closed line stays as written",
    );
  },
);

scenario(
  "a-line-of-an-unread-prompt-is-interrupted",
  ["LinesTests.testALineOfACutOrUnreadPromptIsInterrupted (unread)"],
  (w) => {
    const t = turn(w);
    t.line(update("a"));
    w.deliver({ kind: 7, from: BOT, json: {}, re: t.root });
    assert.equal(lineState(w.t, lines(w.t)[0] as WorkLine).is, "interrupted");
  },
);

scenario(
  "a-line-of-a-prompt-that-is-not-in-this-thread-is-interrupted",
  ["LinesTests.testALineOfACutOrUnreadPromptIsInterrupted (elsewhere)"],
  (w) => {
    const t = turn(w);
    t.line(update("a"), { re: refOfBytes(BOT, 0x77) });
    assert.equal(
      lineState(w.t, lines(w.t)[0] as WorkLine).is,
      "interrupted",
      "its prompt is not one of this thread",
    );
  },
);

scenario(
  "only-the-sessions-bot-writes-lines-and-edits",
  ["LinesTests.testOnlyTheSessionsBotWritesLinesAndEdits"],
  (w) => {
    const t = turn(w);
    t.line(update("not mine"), { from: STRANGER });
    assert.equal(lines(w.t).length, 0);
    const ref = t.line(update("mine"));
    t.edit(ref, update("hijacked", { status: "complete" }), STRANGER);
    assert.equal(lines(w.t)[0]?.fields.title, "mine");
    assert.equal(lines(w.t)[0]?.fields.status, "in_progress");
    t.edit(ref, update("mine", { status: "complete", output: "ok" }), ALICE);
    assert.equal(
      lines(w.t)[0]?.fields.status,
      "in_progress",
      "the owner's edit is no line's edit either",
    );
  },
);

scenario(
  "an-edit-of-a-line-the-app-does-not-hold-changes-nothing",
  ["LinesTests.testAnEditOfALineTheAppDoesNotHoldChangesNothing"],
  (w) => {
    const t = turn(w);
    const before = w.t.items;
    t.edit(refOfBytes(BOT, 0x55), update("ghost", { status: "complete" }));
    assert.deepEqual(w.t.items, before);
    assert.equal(lines(w.t).length, 0);
  },
);

scenario(
  "text-a-line-and-more-text-keep-the-order-they-were-written-in",
  ["LinesTests.testTextALineAndMoreTextKeepTheOrderTheyWereWrittenIn"],
  (w) => {
    const t = turn(w);
    t.part("Looking at ");
    t.part("the test. ");
    t.line(update("Read: a.ts", { status: "complete" }));
    t.part("It reads a file. ");
    t.line(update("Run: make", { status: "complete" }));
    t.line(update("Run: make test", { status: "complete" }));
    t.part("Done.");
    const shape = w.t.items.map((i) =>
      i.item === "answer"
        ? `text:${i.markdown}`
        : i.item === "line"
          ? `line:${i.fields.title}`
          : "message",
    );
    assert.deepEqual(shape, [
      "text:Looking at the test. ",
      "line:Read: a.ts",
      "text:It reads a file. ",
      "line:Run: make",
      "line:Run: make test",
      "text:Done.",
    ]);
    assert.deepEqual(
      answers(w.t).map((a) => a.continues),
      [false, true, true],
    );
    assert.deepEqual(
      answers(w.t).map((a) => a.last),
      [false, false, true],
      "Writing stands on the last segment alone",
    );
    assert.equal(
      answers(w.t).every((a) => !a.done),
      true,
    );
  },
);

scenario(
  "a-segment-draws-no-line-ends-at-its-edges",
  ["LinesTests.testASegmentDrawsNoLineEndsAtItsEdges"],
  (w) => {
    const t = turn(w);
    t.part("Looking.");
    t.line(update("Run: sleep 60", { status: "complete" }));
    t.part("\n\nBash(Sleep)\n  Running in background\n\n");
    t.line(update("Run: ls", { status: "complete" }));
    t.part("\n\nDone.\n");
    assert.deepEqual(answers(w.t).map(shownOf), [
      "Looking.",
      "Bash(Sleep)\n  Running in background",
      "Done.",
    ]);
    assert.deepEqual(
      answers(w.t).map((a) => a.markdown),
      ["Looking.", "\n\nBash(Sleep)\n  Running in background\n\n", "\n\nDone.\n"],
    );
  },
);

scenario(
  "a-segment-edge-after-a-crlf-pair-and-a-line-end-with-a-mark",
  [
    "LinesTests.testASegmentDrawsNoLineEndsAtItsEdges (a CR LF pair is one line end; a mark after a line end is a character of its own)",
  ],
  (w) => {
    const t = turn(w);
    t.part("\r\n\n\u0301text\r\n\r\n");
    assert.equal(shownOf(answers(w.t)[0] as AnswerGroup), "\u0301text");
  },
);

scenario(
  "the-answer-marks-every-segment-done-and-keeps-them-when-they-add-up-to-it",
  ["LinesTests.testTheAnswerMarksEverySegmentDoneAndKeepsThemWhenTheyAddUpToIt"],
  (w) => {
    const t = turn(w);
    t.part("One. ");
    t.line(update("Read: a.ts", { status: "complete" }));
    t.part("Two.");
    t.answer("One. Two.");
    assert.equal(w.t.items.length, 3);
    assert.deepEqual(
      answers(w.t).map((a) => a.markdown),
      ["One. ", "Two."],
    );
    assert.equal(
      answers(w.t).every((a) => a.done),
      true,
    );
    assert.equal(status(w.t, t.root), "answered");
  },
);

scenario(
  "the-answer-replaces-the-segments-when-they-differ-from-it",
  ["LinesTests.testTheAnswerReplacesTheSegmentsWhenTheyDifferFromIt"],
  (w) => {
    const t = turn(w);
    t.part("One. ");
    const ref = t.line(update("Read: a.ts"));
    t.part("Two.");
    t.answer("One. A part never queued. Two.");
    assert.deepEqual(
      answers(w.t).map((a) => a.markdown),
      ["One. A part never queued. Two."],
    );
    assert.equal(answers(w.t)[0]?.done, true);
    assert.equal(answers(w.t)[0]?.last, true);
    assert.deepEqual(
      w.t.items.map((i) => i.item),
      ["answer", "line"],
      "the block stands first, the line stays",
    );
    t.edit(ref, update("Read: a.ts", { status: "complete" }));
    assert.equal(
      lines(w.t)[0]?.fields.status,
      "complete",
      "an edit still finds its line after the removal",
    );
  },
);

scenario(
  "an-empty-answer-keeps-the-segments",
  ["LinesTests.testAnEmptyAnswerKeepsTheSegments"],
  (w) => {
    const t = turn(w);
    t.part("One.");
    t.line(update("a", { status: "complete" }));
    t.part("Two.");
    t.answer("");
    assert.deepEqual(
      answers(w.t).map((a) => a.markdown),
      ["One.", "Two."],
    );
    assert.equal(
      answers(w.t).every((a) => a.done),
      true,
    );
  },
);

scenario(
  "an-answer-with-no-parts-is-one-done-block",
  ["LinesTests.testAnAnswerWithNoPartsIsOneDoneBlock"],
  (w) => {
    const t = turn(w);
    t.line(update("a", { status: "complete" }));
    t.answer("Whole.");
    assert.deepEqual(
      answers(w.t).map((a) => a.markdown),
      ["Whole."],
    );
    assert.equal(answers(w.t)[0]?.done, true);
    assert.equal(answers(w.t)[0]?.continues, false);
  },
);

scenario(
  "an-edit-finds-its-line-among-hundreds-by-the-dictionary",
  ["LinesTests.testAnEditFindsItsLineAmongHundredsByTheDictionary"],
  (w) => {
    const t = turn(w);
    const refs = Array.from({ length: 200 }, (_, i) => t.line(update(`call ${i}`)));
    t.edit(refs[100] as Ref, update("call 100", { status: "complete", output: "ok" }));
    t.edit(refs[199] as Ref, update("call 199", { status: "error", output: "no" }));
    assert.equal(lines(w.t)[100]?.fields.status, "complete");
    assert.equal(lines(w.t)[199]?.fields.output, "no");
    assert.equal(lines(w.t)[101]?.fields.status, "in_progress");
  },
);

scenario(
  "copying-an-answer-gives-all-its-segments",
  ["LinesTests.testCopyingAnAnswerGivesAllItsSegments"],
  (w) => {
    const t = turn(w);
    t.part("One. ");
    t.line(update("a", { status: "complete" }));
    t.part("Two.");
    const [first, second] = answers(w.t) as [AnswerGroup, AnswerGroup];
    assert.equal(textOf(w.t, first), "One. Two.");
    assert.equal(textOf(w.t, second), "One. Two.");
    t.answer("One. Two. Three.");
    assert.equal(textOf(w.t, answers(w.t)[0] as AnswerGroup), "One. Two. Three.");
  },
);

// MARK: LineImagesTests

/** The images of a call's result, and the line they belong to (`Scene` of LineImagesTests). */
export function scene(w: World) {
  const session = prompt(w, "take a screenshot");
  start(w, session);
  const file = (name = "image-1.png", byte = 7) => fileView(byte, name, "image/png", 113);
  return {
    session,
    file,
    line: (title = "Read(shot.png)") =>
      w.deliver({
        kind: 1,
        from: BOT,
        json: inThread(session, {
          say: "task",
          task: update(title, { status: "complete" }),
        }),
        re: session,
      }),
    image: (line: Ref, o: { from?: number; files?: ReturnType<typeof fileView>[] } = {}) =>
      w.deliver({
        kind: 1,
        from: o.from ?? BOT,
        json: inThread(session, { say: "image", line: line.name }),
        files: o.files ?? [fileView(7, "image-1.png", "image/png", 113)],
      }),
  };
}

scenario(
  "the-images-of-a-line-are-kept-under-it-and-are-no-item",
  ["LineImagesTests.testTheImagesOfALineAreKeptUnderItAndAreNoItem"],
  (w) => {
    const s = scene(w);
    const line = s.line();
    const before = w.t.items.length;
    s.image(line, { files: [s.file("image-1.png", 7), s.file("image-2.png", 8)] });
    assert.equal(w.t.items.length, before, "no item");
    const kept = w.t.images.get(key(line));
    assert.deepEqual(
      kept?.map((f) => f.name),
      ["image-1.png", "image-2.png"],
    );
    assert.deepEqual(
      kept?.map((f) => f.blob),
      [hexOf(7, 32), hexOf(8, 32)],
    );
    assert.deepEqual(
      kept?.map((f) => f.type),
      ["image/png", "image/png"],
    );
  },
);

scenario(
  "an-image-that-lands-after-later-lines-and-the-works-end-is-found-by-its-line",
  ["LineImagesTests.testAnImageThatLandsAfterLaterLinesAndTheWorksEndIsFoundByItsLine"],
  (w) => {
    const s = scene(w);
    const first = s.line("Read(a.png)");
    s.line("Bash(ls)");
    w.deliver({
      kind: 5,
      from: BOT,
      json: inThread(s.session, { markdown: "Done." }),
      re: s.session,
    });
    s.image(first);
    assert.notEqual(w.t.images.get(key(first)), undefined);
    assert.equal(w.t.items.length, 3, "two lines and the answer");
  },
);

scenario(
  "an-image-never-clears-the-hint-nor-moves-the-last-reply",
  ["LineImagesTests.testItNeverClearsTheHintNorMovesTheLastReply"],
  (w) => {
    const s = scene(w);
    const line = s.line();
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(s.session, { say: "next", next: "run the tests" }),
    });
    assert.equal(w.t.hint, "run the tests");
    const last = w.t.lastReply;
    s.image(line);
    assert.equal(w.t.hint, "run the tests");
    assert.equal(w.t.lastReply, last);
  },
);

scenario(
  "an-image-of-an-unknown-line-is-kept-under-that-name-and-matches-no-line",
  ["LineImagesTests.testAnImageOfAnUnknownLineIsKeptUnderThatNameAndMatchesNoLine"],
  (w) => {
    const s = scene(w);
    const line = s.line();
    const ghost = refOfBytes(BOT, 0xee);
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(s.session, { say: "image", line: ghost.name }),
      files: [s.file()],
    });
    assert.equal(w.t.images.get(key(line)), undefined, "the line it was not for has none");
    assert.equal(w.t.items.length, 1, "no item for it");
    for (const l of lines(w.t)) assert.equal(w.t.images.get(key(l.ref)), undefined);
  },
);

scenario(
  "an-image-text-from-anyone-but-the-threads-bot-is-nothing",
  ["LineImagesTests.testAnImageTextFromAnyoneButTheThreadsBotIsNothing"],
  (w) => {
    const s = scene(w);
    const line = s.line();
    s.image(line, { from: 9 });
    assert.equal(w.t.images.get(key(line)), undefined);
    assert.equal(w.t.items.length, 1);
  },
);

scenario(
  "an-image-text-with-no-file-or-no-readable-line-keeps-nothing",
  ["LineImagesTests.testAnImageTextWithNoFileOrNoReadableLineKeepsNothing"],
  (w) => {
    const s = scene(w);
    const line = s.line();
    s.image(line, { files: [] });
    assert.equal(w.t.images.get(key(line)), undefined, "no file");
    for (const bad of ["zz", "11", 5])
      w.deliver({
        kind: 1,
        from: BOT,
        json: inThread(s.session, { say: "image", line: bad }),
        files: [s.file()],
      });
    assert.equal(w.t.images.size, 0);
  },
);

scenario(
  "an-image-text-again-replaces-the-lines-files-and-other-lines-keep-theirs",
  ["LineImagesTests.testAnImageTextAgainReplacesTheLinesFilesAndOtherLinesKeepTheirs"],
  (w) => {
    const s = scene(w);
    const one = s.line("Read(a.png)");
    const two = s.line("Read(b.png)");
    s.image(one, { files: [s.file("image-1.png", 1)] });
    s.image(two, { files: [s.file("image-1.png", 2)] });
    s.image(one, { files: [s.file("image-1.png", 3)] });
    assert.equal(w.t.images.get(key(one))?.[0]?.blob, hexOf(3, 32));
    assert.equal(w.t.images.get(key(two))?.[0]?.blob, hexOf(2, 32));
  },
);

// MARK: invariant 1, by name: who counts as the session's bot or as the owner decides what a thread shows

/** One message of each kind that counts only from the session's bot, written by `from`. */
const everyKindOfTheBot = (w: World, root: Ref, from: number) => {
  const parts = refOfBytes(BOT, 0xaa);
  start(w, root, undefined, from);
  w.deliver({
    kind: 4,
    from,
    json: inThread(root, { markdown: "part" }),
    re: refOfBytes(from, 0xaa),
  });
  w.deliver({
    kind: 5,
    from,
    json: inThread(root, { markdown: "answer" }),
    re: root,
    name: parts.name,
  });
  w.deliver({
    kind: 9,
    from,
    json: inThread(root, { title: "Allow?", request: { type: "permission" } }),
    re: root,
  });
  w.deliver({
    kind: 1,
    from,
    json: inThread(root, { say: "task", task: update("call") }),
    re: root,
  });
  w.deliver({ kind: 1, from, json: inThread(root, { say: "title", markdown: "A title" }) });
  w.deliver({
    kind: 1,
    from,
    json: inThread(root, { say: "footer", markdown: "1m", session: "a line" }),
  });
  w.deliver({ kind: 1, from, json: inThread(root, { say: "next", next: "a guess" }) });
  w.deliver({ kind: 6, from, json: {}, re: root });
  w.deliver({ kind: 7, from, json: {}, re: root });
};

scenario(
  "invariant-1-a-start-a-part-an-answer-a-request-a-line-a-title-a-footer-a-cut-from-another-bot-change-nothing",
  [
    "Conversation.swift 517-518: a start, cut, not-read, answer, part, request, edit, line count only from the session's bot",
  ],
  (w) => {
    const root = prompt(w, "go");
    everyKindOfTheBot(w, root, OTHER);
    assert.equal(w.t.settlement, undefined, "no sign of the session's bot");
    assert.equal(w.t.lastReply, undefined);
    assert.equal(w.t.sessionTitle, undefined);
    assert.equal(w.t.session, undefined);
    assert.equal(w.t.hint, undefined);
    assert.equal(w.t.started.size, 0);
    assert.equal(w.t.requests.size, 0);
    assert.equal(lines(w.t).length + answers(w.t).length, 0);
    assert.equal(status(w.t, root), "sent");
    assert.equal(w.t.owners.size, 0);
  },
);

scenario(
  "invariant-1-the-same-kinds-from-the-sessions-bot-do-count",
  [
    "Conversation.swift 517-518 (the same messages from the session's bot, to see what the other bot's change nothing of)",
  ],
  (w) => {
    const root = prompt(w, "go");
    everyKindOfTheBot(w, root, BOT);
    assert.equal(w.t.settlement, "session");
    assert.notEqual(w.t.lastReply, undefined);
    assert.equal(w.t.sessionTitle, "A title");
    assert.equal(w.t.session, "a line");
    assert.equal(status(w.t, root), "not-read");
    assert.equal(w.t.requests.size, 1);
  },
);

scenario(
  "invariant-1-a-reply-counts-only-from-a-device-whose-prompt-the-bot-started",
  [
    "Conversation.swift 282, 605-609: a device whose prompt the bot started here counts, one whose prompt it did not start does not",
  ],
  (w) => {
    const root = prompt(w, "go"); // alice's prompt
    const bobs = w.deliver({
      kind: 2,
      from: BOB,
      json: inThread(root, { text: "me too" }),
      to: BOT,
    });
    start(w, root); // the bot started alice's prompt, not bob's
    const req = ask(w, root, "permission");
    w.deliver({ kind: 10, from: BOB, json: { answer: PERMISSION }, to: BOT, re: req });
    assert.equal(request(w.t, req)?.is, "open", "bob's prompt was sent, not started");
    start(w, bobs);
    w.deliver({ kind: 10, from: BOB, json: { answer: PERMISSION }, to: BOT, re: req });
    assert.equal(
      request(w.t, req)?.is,
      "replied",
      "the bot started bob's prompt: his reply counts",
    );
    assert.deepEqual([...w.t.owners].sort(), [bytes(ALICE), bytes(BOB)]);
  },
);

scenario(
  "invariant-1-a-reply-counts-from-an-own-device-and-not-from-one-the-person-removed",
  [
    "Conversation.swift 282, 605-609: the person's own devices count whether or not they prompted here",
  ],
  (w) => {
    w.setOwnDevices([MAC]);
    const root = prompt(w, "go");
    start(w, root);
    const req = ask(w, root, "permission");
    w.deliver({ kind: 10, from: MAC, json: { answer: PERMISSION }, to: BOT, re: req });
    assert.equal(request(w.t, req)?.is, "replied");
    w.setOwnDevices([]); // the device leaves the person's log: the thread is read again, its reply stops counting
    assert.equal(request(w.t, req)?.is, "open");
    assert.equal(w.t.replied.size, 0);
  },
);

scenario(
  "invariant-1-a-reply-from-a-stranger-or-to-another-bot-gets-no-verdict-and-the-bots-start-of-its-own-prompt-does-not-make-it-an-owner",
  [
    "Conversation.swift 605-609 and Channel.fold 493-495: the reply counts for a verdict only from an owner's device, to the session's bot",
  ],
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const req = ask(w, root, "permission");
    const strangers = w.deliver({
      kind: 10,
      from: STRANGER,
      json: { answer: PERMISSION },
      to: BOT,
      re: req,
    });
    const toOther = w.deliver({
      kind: 10,
      from: ALICE,
      json: { answer: PERMISSION },
      to: OTHER,
      re: req,
    });
    // The verdicts that would answer them find no reply on record.
    w.deliver({ kind: 5, from: BOT, json: { thread: "", markdown: "" }, re: strangers });
    assert.equal(
      request(w.t, req)?.is,
      "replied",
      "only alice's reply, to the session's bot, counted",
    );
    w.deliver({ kind: 5, from: BOT, json: { thread: "", markdown: "" }, re: toOther });
    assert.equal(
      request(w.t, req)?.is,
      "replied",
      "the verdict to a reply sent to another bot is no verdict",
    );
    assert.equal(w.t.replied.get(key(req))?.taken, false);
  },
);

scenario(
  "invariant-1-a-line-and-a-line-edit-count-only-from-the-sessions-bot",
  ["Conversation.swift 517-518, 615-624: a line and its edit count only from the session's bot"],
  (w) => {
    const t = turn(w);
    const mine = t.line(update("mine"));
    t.line(update("a person's"), { from: ALICE });
    t.line(update("another bot's"), { from: OTHER });
    t.edit(mine, update("mine", { status: "complete" }), ALICE);
    t.edit(mine, update("mine", { status: "error" }), OTHER);
    assert.deepEqual(
      lines(w.t).map((l) => l.fields.title),
      ["mine"],
    );
    assert.equal(lines(w.t)[0]?.fields.status, "in_progress");
  },
);

scenario(
  "invariant-1-a-withdrawal-and-an-image-count-only-from-the-sessions-bot",
  [
    "Conversation.swift 546-550, 625-628: a withdrawal of a text and an image count only from the session's bot",
  ],
  (w) => {
    const s = scene(w);
    const line = s.line();
    const notice = w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(s.session, { say: "notice", markdown: "a notice" }),
    });
    s.image(line, { from: OTHER });
    w.deliver({
      kind: 11,
      from: OTHER,
      json: inThread(s.session, { withdrawn: true }),
      re: notice,
    });
    assert.equal(hasMessage(w.t, notice), true, "another sender's withdrawal takes nothing");
    assert.equal(w.t.images.size, 0, "another sender's image is nothing");
  },
);

scenario(
  "invariant-1-a-text-between-people-with-no-bot-has-no-session-and-a-reply-from-an-own-device-in-it-has-nothing-to-answer",
  [
    "Conversation.swift 168, 282: the bot of a thread is the root's mention only when the root is a prompt",
  ],
  (w) => {
    w.setOwnDevices([ALICE]);
    const hello = w.deliver({ kind: 1, from: ALICE, json: { markdown: "hello" } });
    start(w, hello); // a start of nobody's: the thread has no bot, so no prompt to start
    assert.equal(w.t.bot, undefined);
    assert.equal(w.t.started.size, 0);
    assert.equal(isWord(w.t), false);
  },
);

// MARK: what the Swift tests of the thread leave to other classes (hint, title, work's end), recorded so that the oracle reaches them

const RUN_WORDS = "Running scheduled task";

const NOT_TESTED =
  "Conversation.swift 519-525, 629-641: no test of ConversationTests; the hint, title and work's end are read by SessionTextContentTests and RunAndHintTests";

scenario(
  "a-hint-goes-when-a-later-item-comes-but-not-for-a-works-end-or-a-title",
  [NOT_TESTED],
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const guess = (next: string) =>
      w.deliver({ kind: 1, from: BOT, json: inThread(root, { say: "next", next }) });
    w.deliver({ kind: 5, from: BOT, json: inThread(root, { markdown: "Done." }), re: root });
    guess("run the tests");
    assert.equal(w.t.hint, "run the tests", "the guess follows the bot's answer");
    w.deliver({ kind: 1, from: BOT, json: inThread(root, { say: "footer", markdown: "2m" }) });
    assert.equal(w.t.hint, "run the tests", "a work's end lets it stand");
    w.deliver({ kind: 1, from: BOT, json: inThread(root, { say: "title", markdown: "A title" }) });
    assert.equal(w.t.hint, "run the tests", "a title too");
    // The bot's run line carries its words (`src/chat/relay/provider.ts`, `scheduledRun`).
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, { say: "run", at: 1_700_000_000_000, markdown: RUN_WORDS }),
    });
    assert.equal(w.t.hint, undefined, "a run line is an item of its own: the guess goes");
    guess("again");
    w.deliver({ kind: 1, from: BOT, json: inThread(root, { say: "say", markdown: "more" }) });
    assert.equal(w.t.hint, undefined, "a text of the bot after it");
  },
);

scenario("a-guess-made-before-a-prompt-already-in-the-thread-is-stale", [NOT_TESTED], (w) => {
  const root = prompt(w, "go");
  start(w, root);
  w.deliver({ kind: 1, from: BOT, json: inThread(root, { say: "next", next: "a guess" }) });
  assert.equal(w.t.hint, "a guess", "the root is no item: nothing stands before the guess");
  const second = w.deliver({
    kind: 2,
    from: ALICE,
    json: inThread(root, { text: "two" }),
    to: BOT,
  });
  w.deliver({ kind: 1, from: BOT, json: inThread(root, { say: "next", next: "a stale guess" }) });
  assert.equal(w.t.hint, undefined, "the person's prompt is the newest item");
  w.deliver({ kind: 1, from: BOT, json: inThread(root, { say: "footer", markdown: "1m" }) });
  w.deliver({ kind: 1, from: BOT, json: inThread(root, { say: "next", next: "still stale" }) });
  assert.equal(w.t.hint, undefined, "a work's end after the prompt is passed over");
  start(w, second);
  w.deliver({ kind: 1, from: BOT, json: inThread(root, { say: "notice", markdown: "words" }) });
  w.deliver({ kind: 1, from: BOT, json: inThread(root, { say: "next", next: "a fresh guess" }) });
  assert.equal(w.t.hint, "a fresh guess", "a text of the bot came after the prompt");
});

scenario("a-title-is-no-reply", [NOT_TESTED], (w) => {
  const root = prompt(w, "go");
  start(w, root, 1_700_000_005_000);
  w.deliver({
    kind: 1,
    from: BOT,
    json: inThread(root, { say: "title", markdown: "A title" }),
    time: 1_700_000_900_000,
  });
  assert.equal(w.t.sessionTitle, "A title");
  assert.equal(w.t.lastReply, 1_700_000_005_000, "a title is no reply");
  w.deliver({
    kind: 1,
    from: BOT,
    json: inThread(root, { say: "title", markdown: "" }),
    time: 1_700_000_950_000,
  });
  assert.equal(w.t.sessionTitle, "A title", "an empty title leaves it");
  assert.equal(w.t.lastReply, 1_700_000_005_000);
});

scenario("the-thread-keeps-the-newest-usage-that-carries-a-cost", [NOT_TESTED], (w) => {
  const root = prompt(w, "go");
  start(w, root);
  const footer = (at: number, cost?: number, session?: string) =>
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, {
        say: "footer",
        markdown: "1m",
        usage: { at, ...(cost !== undefined && { cost }), session: { percent: 5, resetsAt: null } },
        ...(session && { session }),
      }),
    });
  footer(2_000, 1.5, "first line");
  assert.equal(w.t.costUsage?.cost, 1.5);
  footer(1_000, 9.9);
  assert.equal(w.t.costUsage?.cost, 1.5, "an older usage does not replace it");
  footer(3_000);
  assert.equal(w.t.costUsage?.at, 2_000, "a usage with no cost is not the thread's line");
  footer(3_000, 2.5, "second line");
  assert.equal(w.t.costUsage?.cost, 2.5);
  assert.equal(w.t.session, "second line");
});

scenario(
  "the-settings-a-bot-line-reports-are-kept-from-the-session-bot-alone",
  [NOT_TESTED],
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const settings = (model: string) => ({ model, effort: "high", mode: "normal", bypass: false });
    w.deliver({
      kind: 1,
      from: OTHER,
      json: inThread(root, { say: "notice", markdown: "x", settings: settings("not-mine") }),
    });
    assert.equal(w.t.settings === undefined, true);
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, { say: "notice", markdown: "x", settings: settings("opus") }),
    });
    assert.equal(w.t.settings?.choice.model, "opus");
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, { say: "notice", markdown: "no settings" }),
    });
    assert.equal(w.t.settings?.choice.model, "opus", "a line with none leaves it");
  },
);

scenario(
  "invariant-1-a-request-withdrawn-or-answered-by-another-sender-stays-open",
  ["Conversation.swift 610-614: an edit of a request counts only from the session's bot"],
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const req = ask(w, root, "permission");
    w.deliver({ kind: 11, from: OTHER, json: inThread(root, { withdrawn: true }), re: req });
    w.deliver({ kind: 11, from: ALICE, json: inThread(root, { answered: true }), re: req });
    w.deliver({ kind: 11, from: OTHER, json: inThread(root, { markdown: "rewritten" }), re: req });
    assert.equal(request(w.t, req)?.is, "open");
    w.deliver({ kind: 11, from: BOT, json: inThread(root, { answered: true }), re: req });
    assert.equal(request(w.t, req)?.is, "answered");
  },
);

scenario(
  "a-request-answered-elsewhere-drops-a-reply-the-bot-has-not-taken",
  ["Conversation.swift 613-614: no test of ConversationTests; the request's card reads it"],
  (w) => {
    const s = replied(w);
    assert.equal(w.t.replied.get(key(s.request))?.taken, false);
    w.deliver({ kind: 11, from: BOT, json: inThread(s.root, { answered: true }), re: s.request });
    assert.equal(request(w.t, s.request)?.is, "answered");
    assert.equal(w.t.replied.size, 0, "a reply the bot has not taken does not stand for it");
  },
);

scenario(
  "a-request-answered-elsewhere-keeps-a-reply-the-bot-took",
  ["Conversation.swift 613-614: no test of ConversationTests; the request's card reads it"],
  (w) => {
    const s = replied(w);
    w.deliver({ kind: 5, from: BOT, json: { thread: "", markdown: "" }, re: s.reply });
    w.deliver({ kind: 11, from: BOT, json: inThread(s.root, { answered: true }), re: s.request });
    assert.equal(w.t.replied.get(key(s.request))?.taken, true);
  },
);

scenario(
  "the-bots-messages-that-name-no-prompt-or-another-device-change-nothing-but-its-last-reply",
  [
    "Conversation.swift 556-575, 610-624: a message with no `re`, or a part whose `re` is not the bot's own, as a hostile or older bot writes it",
  ],
  (w) => {
    const root = prompt(w, "go");
    start(w, root, 1_700_000_001_000);
    const before = w.t.items.length;
    w.deliver({ kind: 3, from: BOT, json: {}, time: 1_700_000_100_000 }); // a start that names nothing
    w.deliver({ kind: 6, from: BOT, json: {}, time: 1_700_000_200_000 });
    w.deliver({ kind: 7, from: BOT, json: {}, time: 1_700_000_300_000 });
    w.deliver({
      kind: 5,
      from: BOT,
      json: inThread(root, { markdown: "" }),
      time: 1_700_000_400_000,
    });
    w.deliver({
      kind: 11,
      from: BOT,
      json: inThread(root, { withdrawn: true }),
      time: 1_700_000_500_000,
    });
    // A part that names an answer of another device is no part of the session's bot.
    w.deliver({
      kind: 4,
      from: BOT,
      json: inThread(root, { markdown: "x" }),
      re: refOfBytes(OTHER, 0xaa),
    });
    w.deliver({ kind: 4, from: BOT, json: inThread(root, { markdown: "y" }) });
    assert.equal(w.t.items.length, before);
    assert.equal(status(w.t, root), "running");
    assert.equal(
      w.t.lastReply,
      1_700_000_400_000,
      "an answer that names nothing is still a reply of the bot; an edit that names no request is none",
    );
  },
);

scenario(
  "a-request-delivered-twice-opens-again-and-draws-twice",
  [
    "Conversation.swift 602-604: a request of the bot opens its status and adds its card, whatever came before",
  ],
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const req = ask(w, root, "permission");
    w.deliver({ kind: 11, from: BOT, json: inThread(root, { withdrawn: true }), re: req });
    assert.equal(request(w.t, req)?.is, "withdrawn");
    // The same name again, at a later position (a relay that gave it twice): the status opens again, and the card is drawn twice.
    w.deliver({
      kind: 9,
      from: BOT,
      json: inThread(root, { title: "Allow?", request: { type: "permission" } }),
      re: root,
      name: req.name,
    });
    assert.equal(request(w.t, req)?.is, "open");
    assert.equal(messages(w.t).filter((m) => m.key === key(req)).length, 2);
  },
);

// MARK: the branches the review of round 1 found no case reaching, recorded so that the oracle does (the Swift app has no test of them)

const unreached = (what: string) => [
  `Conversation.swift: ${what}; no Swift test reaches it, the review of R2a (round 1) recorded it`,
];

scenario(
  "a-file-row-is-a-message-of-the-thread-with-its-file",
  ["FileContentTests.testAFileRowIsAMessageOfTheThreadWithItsFile"],
  (w) => {
    const root = prompt(w, "read it");
    start(w, root);
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, { say: "file", title: "notes.md" }),
      files: [fileView(7, "notes.md", "application/octet-stream", 12)],
    });
    const row = messages(w.t).at(-1);
    assert.deepEqual(row?.body, { is: "file", title: "notes.md" });
    assert.equal(row?.files[0]?.size, 12);
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, {
        say: "tell",
        title: "notes.md",
        markdown: "notes.md could not be sent.",
      }),
    });
    const lost = messages(w.t).at(-1);
    assert.deepEqual(lost?.body, {
      is: "text",
      markdown: "notes.md could not be sent.",
      say: "tell",
    });
  },
);

scenario(
  "a-run-line-with-its-markdown-is-an-item-and-clears-the-guess-after-a-prompt",
  unreached("the scheduled run's line as the bot writes it, with its `markdown`"),
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const run = (at: number) =>
      w.deliver({
        kind: 1,
        from: BOT,
        json: inThread(root, { say: "run", at, markdown: RUN_WORDS }),
      });
    run(1_700_000_000_000);
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, { say: "next", next: "after the run line" }),
    });
    w.deliver({ kind: 2, from: ALICE, json: inThread(root, { text: "two" }), to: BOT });
    run(1_700_000_001_000);
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, { say: "next", next: "guess after prompt and run line" }),
    });
  },
);

scenario(
  "a-footer-with-no-duration-is-the-works-end-all-the-same",
  unreached("a footer whose markdown is empty, then one with a duration"),
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, { say: "footer", markdown: "", session: "Claude Max" }),
    });
    w.deliver({ kind: 1, from: BOT, json: inThread(root, { say: "footer", markdown: "3m" }) });
  },
);

scenario(
  "a-file-row-of-another-sender-is-the-first-sign-of-no-session-and-the-bots-is-an-item",
  unreached("a file row from a sender that is not the bot, before and after the bot's"),
  (w) => {
    const root = prompt(w, "go");
    w.deliver({ kind: 1, from: OTHER, json: inThread(root, { say: "file", title: "other.txt" }) });
    w.deliver({ kind: 1, from: BOT, json: inThread(root, { say: "file", title: "a.txt" }) });
    w.deliver({ kind: 1, from: ALICE, json: inThread(root, { say: "file", title: "b.txt" }) });
  },
);

scenario(
  "a-part-of-only-line-ends-is-no-text",
  unreached("an answer part whose markdown is line ends alone"),
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    w.deliver({
      kind: 4,
      from: BOT,
      json: inThread(root, { markdown: "\n\r\n" }),
      re: refOfBytes(BOT, 0xaa),
    });
  },
);

scenario(
  "a-footer-or-title-of-a-non-bot-clears-the-guess",
  unreached("a footer and a title from a sender that is not the bot, after a guess"),
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    w.deliver({ kind: 1, from: BOT, json: inThread(root, { say: "next", next: "a guess" }) });
    w.deliver({ kind: 1, from: OTHER, json: inThread(root, { say: "footer", markdown: "1m" }) });
    w.deliver({ kind: 1, from: BOT, json: inThread(root, { say: "next", next: "a guess 2" }) });
    w.deliver({ kind: 1, from: ALICE, json: inThread(root, { say: "title", markdown: "t" }) });
  },
);

scenario(
  "an-answer-delivered-twice-is-one-answer-and-an-empty-one-after-it-changes-nothing",
  unreached("the same kind 5 twice, then an empty one of the same name"),
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const parts = refOfBytes(BOT, 0xaa);
    w.deliver({ kind: 4, from: BOT, json: inThread(root, { markdown: "hel" }), re: parts });
    const done = (markdown: string) =>
      w.deliver({
        kind: 5,
        from: BOT,
        json: inThread(root, { markdown }),
        re: root,
        name: parts.name,
      });
    done("hello");
    done("hello");
    done("");
  },
);

scenario(
  "an-answer-equal-to-its-parts-by-canonical-equivalence-keeps-the-parts",
  unreached("parts written decomposed (e and U+0301), then an answer written composed (U+00E9)"),
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const parts = refOfBytes(BOT, 0xaa);
    w.deliver({ kind: 4, from: BOT, json: inThread(root, { markdown: "cafe\u0301" }), re: parts });
    w.deliver({
      kind: 5,
      from: BOT,
      json: inThread(root, { markdown: "caf\u00e9" }),
      re: root,
      name: parts.name,
    });
  },
);

scenario(
  "a-non-bots-settings-text-changes-no-settings",
  unreached("a text with a `settings` field from a sender that is not the bot"),
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const settings = (model: string) => ({
      model,
      effort: "default",
      mode: "normal",
      bypass: false,
    });
    w.deliver({
      kind: 1,
      from: OTHER,
      json: inThread(root, { say: "notice", markdown: "x", settings: settings("evil") }),
    });
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, { say: "notice", markdown: "y", settings: settings("opus") }),
    });
  },
);

scenario(
  "a-late-verdict-of-an-older-reply-leaves-the-standing-one",
  unreached("the verdict of a reply that a newer reply of the same request replaced"),
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    const req = ask(w, root, "permission");
    const answer = (allow: boolean) =>
      w.deliver({
        kind: 10,
        from: ALICE,
        json: { answer: { type: "permission", allow } },
        to: BOT,
        re: req,
      });
    const first = answer(true);
    w.deliver({ kind: 6, from: BOT, json: {}, re: first });
    const second = answer(false);
    w.deliver({ kind: 7, from: BOT, json: {}, re: first });
    w.deliver({ kind: 5, from: BOT, json: { markdown: "" }, re: second });
  },
);

scenario(
  "the-bots-times-out-of-order-keep-the-newest-last-reply",
  unreached("two texts of the bot, the later one carrying the earlier time"),
  (w) => {
    const root = prompt(w, "go");
    start(w, root);
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, { say: "notice", markdown: "late" }),
      time: 1_800_000_000_000,
    });
    w.deliver({
      kind: 1,
      from: BOT,
      json: inThread(root, { say: "notice", markdown: "early" }),
      time: 1_700_000_000_000,
    });
  },
);

/** The case a scenario makes, and the page's thread after each of its steps. */
export function play(scenario: Scenario): { made: Case; fold: ReadingFold } {
  const fold = new ReadingFold();
  const w = new World(fold);
  scenario.run(w);
  return { made: { name: scenario.name, from: scenario.from, steps: w.steps }, fold };
}

/** The case a scenario makes: the steps it takes in a fresh world. */
export const caseOf = (s: Scenario): Case => play(s).made;
