/**
 * Where a card stands, in the plan's order, and what one press does to its entry: the cases after a reply.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { cardHeading } from "../../../app/pages/requests/cards/card.ts";
import { SEND_FAILED } from "../../../app/pages/requests/cards/not-sent.ts";
import {
  type CardState,
  cardState,
  noteListed,
  press,
  sendEnded,
} from "../../../app/pages/requests/cards/state.ts";
import { head } from "../../../src/protocol/items.ts";
import { hexOf } from "../reading/fixtures.ts";
import { BOT, bash, item, permission, session } from "./rig.ts";

const queued = (name: number) => ({ is: "queued" as const, name: hexOf(name, 16) });

const notes = (state: CardState) => {
  assert.ok(state.is === "open", `the card is ${state.is}`);
  return state.notes;
};

const words = (state: CardState) => {
  assert.ok(state.is === "ended", `the card is ${state.is}`);
  return state.words;
};

test("testOneReplyPerCard", () => {
  const card = session(permission);
  assert.ok(card.press());
  assert.equal(card.press(), false, "a second press does nothing while the first is on its way");
  assert.equal(card.press("secondary"), false);
  const state = card.state;
  assert.ok(state.is === "sending");
  assert.equal(press(card.world, state.controls?.primary.answer), undefined);
  assert.equal(card.sent.length, 1);
  assert.equal(card.state.is, "sending");
  card.entry = sendEnded(card.entry, queued(4));
  assert.equal(card.state.is, "sending", "queued, the outbox has not listed it yet");
  assert.equal(card.press(), false);
});

test("a button with no answer is pressed to no effect: the card would send nothing and stay sending", () => {
  const card = session(permission);
  assert.equal(press(card.world, undefined), undefined);
});

test("a card that sends keeps its buttons, drawn disabled by the view, and says so", () => {
  const card = session(permission);
  card.press();
  const state = card.state;
  assert.ok(state.is === "sending");
  assert.equal(state.line, "Sending…");
  assert.equal(state.controls?.primary.title, "Allow");
});

test("in flight ends when the outbox has listed the name, so the buttons never come back between", () => {
  const card = session(permission);
  card.press("primary", queued(4));
  card.entry = noteListed(card.world);
  assert.deepEqual(card.entry.send, { is: "queued", name: hexOf(4, 16), listed: false });
  card.outbox([item(4)]);
  assert.equal(card.state.is, "sending");
  card.entry = noteListed(card.world);
  assert.deepEqual(card.entry.send, { is: "queued", name: hexOf(4, 16), listed: true });
  assert.equal(noteListed(card.world), card.entry, "a name already noted changes nothing");
  // The connection ends: the outbox view empties and the buttons show again until the replay (accepted case of the plan).
  card.outbox([]);
  assert.deepEqual(notes(card.state), []);
});

test("an outbox listing before the call answered leaves the card sending", () => {
  const card = session(permission);
  card.press();
  card.outbox([item(4)]);
  assert.equal(card.state.is, "sending");
  card.entry = sendEnded(card.entry, queued(4));
  assert.equal(card.state.is, "sending");
});

test("a decision read back says the answer, before the outcome and after it", () => {
  const card = session(permission);
  card.press("primary", queued(4));
  card.outbox([item(4)]);
  card.reply();
  assert.equal(words(card.state), "Allowed", "read back, no outcome yet");
  card.outcome();
  card.outbox([]);
  assert.equal(words(card.state), "Allowed");
});

/** A question's answer as a card sends it. */
const given = (answers: Record<string, string | string[]> | null) => ({
  type: "question",
  answers,
  notes: {},
});

const ANSWERED: [unknown, unknown, string][] = [
  [permission, { type: "permission", allow: true }, "Allowed"],
  [permission, { type: "permission", allow: false }, "Denied"],
  [question(), given({ "Which?": "b", "Why?": "x" }), "Answered: b; x"],
  [
    question(),
    given({ "Which?": "own", "Why?": ["x", "y\u{202E}"] }),
    "Answered: own; x, y[U+202E]",
  ],
  [question(), given(null), "Skipped"],
  [question(), given({}), "Answered"],
  [{ type: "shell", command: "ls", folder: "docs" }, { type: "shell", run: true }, "Ran"],
  [{ type: "shell", command: "ls", folder: "docs" }, { type: "shell", run: false }, "Not run"],
  [{ type: "hold", link: "l" }, { type: "hold", send: true }, "Sent anyway"],
  [{ type: "hold", link: "l" }, { type: "hold", send: false }, "Not sent"],
  [{ type: "terminal", state: "open" }, { type: "terminal", go: true }, "Sent here"],
  [{ type: "terminal", state: "busy" }, { type: "terminal", go: false }, "Not sent"],
];

function question() {
  return {
    type: "question",
    questions: [
      { text: "Which?", options: [] },
      { text: "Why?", multiSelect: true, options: [] },
    ],
  };
}

test("testAnAnsweredCardSaysWhatWasAnswered", () => {
  for (const [request, answer, said] of ANSWERED) {
    const card = session(request);
    card.reply(answer);
    assert.equal(words(card.state), said, "the reply on its way says it already");
    card.outcome();
    assert.equal(words(card.state), said);
  }
});

test("a decision that does not read leaves the request to be answered again", () => {
  for (const answer of [
    { type: "permission", allow: "yes" },
    { type: "question", answers: ["x"] },
    { type: "a later word" },
  ]) {
    const card = session(permission);
    card.reply(answer);
    assert.deepEqual(notes(card.state), [], JSON.stringify(answer));
  }
});

test("testAnEndedPermissionHasItsVerdictAndTheCommandItAsked", () => {
  for (const allow of [true, false]) {
    const card = session({
      ...bash({ command: "mkdir deny-test\u{200B}" }),
      toolName: "B\u{200B}",
    });
    card.reply({ type: "permission", allow });
    card.outcome();
    const state = card.state;
    assert.ok(state.is === "ended");
    assert.deepEqual(state.permission, {
      allowed: allow,
      tool: "B[U+200B]",
      subject: "mkdir deny-test[U+200B]",
    });
    assert.equal(cardHeading(card.request, true), "Allow Edit?", "the bot's title once more");
    assert.equal(cardHeading(card.request, false), "Allow this command?");
  }
  const lines = session(bash({ command: "cd build\nrm -rf *" }));
  lines.reply({ type: "permission", allow: true });
  lines.outcome();
  assert.equal(
    lines.state.is === "ended" && lines.state.permission?.subject,
    "cd build \u21b5 rm -rf *",
    "its one line shows where each line of the command starts",
  );
  const neither = session({ type: "permission", toolName: "T", input: {} });
  neither.reply();
  neither.outcome();
  assert.deepEqual(neither.state.is === "ended" && neither.state.permission, {
    allowed: true,
    tool: "T",
  });
  const terminal = session({ type: "terminal", state: "open", command: "claude --resume 7" });
  terminal.reply({ type: "terminal", go: true });
  terminal.outcome();
  assert.equal(terminal.state.is === "ended" && terminal.state.permission, undefined);
});

test("an ended command is written as it was on the card that was answered", () => {
  const card = session(bash({ command: "ls x\u{202F}#\ry" }));
  card.reply();
  card.outcome();
  assert.equal(
    card.state.is === "ended" && card.state.permission?.subject,
    "ls x[U+202F]#[U+000D]y",
  );
});

test("an ended permission shows where each line of its file's name starts", () => {
  const card = session({ ...permission, input: { file_path: "a\n/etc/x" } });
  card.reply();
  card.outcome();
  assert.equal(card.state.is === "ended" && card.state.permission?.subject, "a \u21b5 /etc/x");
});

test("an ended permission writes its file from the channel's bound folder", () => {
  const card = session({
    ...permission,
    input: { file_path: "/srv/example/project/src/a.md" },
  });
  card.reply();
  card.outcome();
  const subject = () => card.state.is === "ended" && card.state.permission?.subject;
  assert.equal(subject(), "/srv/example/project/src/a.md");
  // The bot's state of the channel, in the shape of `message.test.ts`: the folder it is bound to.
  const state = {
    folder: "/srv/example/project",
    state: "usable",
    defaults: { model: "opus", effort: "high", mode: "plan" },
    working: [],
  };
  card.deliver("channel", BOT, state, 8);
  assert.equal(subject(), "src/a.md", "the folder can change under a card");
});

test("a withdrawn request says so, whatever reply was on its way", () => {
  const card = session(permission);
  card.reply();
  card.outcome({ withdrawn: true });
  assert.deepEqual(card.state, { is: "ended", words: "Withdrawn" });
});

test("a rewritten request says the bot's words, as prose", () => {
  const card = session(permission);
  card.outcome({ markdown: "Set\u{202E}: x" }, 6);
  assert.equal(words(card.state), "Set[U+202E]: x");
});

test("testNotSentAndNotDeliveredShowAndTheControlsComeBack", () => {
  const card = session(permission);
  card.press("primary", { is: "ended" });
  assert.deepEqual(notes(card.state), [
    "Not sent.",
    "Pardner is not connected. Try again in a moment.",
  ]);
  assert.ok(card.press("primary", queued(4)));
  assert.equal(card.state.is, "sending", "the failed attempt's note goes with the next one");
  card.outbox([item(4, "refused")], [item(4, "refused")]);
  assert.deepEqual(notes(card.state), ["Not delivered."]);
  card.entry = noteListed(card.world);
  card.outbox([], [item(4, "refused")]);
  assert.deepEqual(notes(card.state), ["Not delivered."]);
  assert.ok(card.press("primary", queued(6)));
  assert.equal(card.state.is, "sending");
  // The earlier attempt's item stays in `undelivered`: it is set aside, whatever comes of this one.
  card.outbox([], [item(4, "refused")]);
  assert.equal(card.state.is, "sending");
});

test("a refused reply says the relay's reason, naming the device it is on", () => {
  const card = session(permission);
  card.outbox([], [{ ...item(4, "refused"), code: 8 }]);
  assert.deepEqual(notes(card.state), ["Not delivered.", "It is too large."]);
  card.outbox([], [{ ...item(4, "refused"), code: 5 }]);
  assert.deepEqual(notes(card.state), ["Not delivered.", "This Mac is no longer in the channel."]);
  assert.deepEqual(notes(cardState({ ...card.world, device: "iPhone" })), [
    "Not delivered.",
    "This iPhone is no longer in the channel.",
  ]);
});

test("a retry sets aside the items of attempts the entry never knew", () => {
  const card = session(permission);
  card.outbox([], [item(9, "refused")]);
  assert.deepEqual(notes(card.state), ["Not delivered."]);
  assert.ok(card.press("primary", { is: "not-saved" }));
  assert.deepEqual(notes(card.state), [
    "Not sent.",
    "Pardner could not save the message. Try again.",
  ]);
  assert.ok(card.press("primary", queued(4)));
  card.entry = noteListed(card.world);
  assert.deepEqual(card.entry.send, { is: "queued", name: hexOf(4, 16), listed: false });
});

test("a call that throws says so, and the controls come back", () => {
  const card = session(permission);
  card.press();
  card.entry = sendEnded(card.entry, undefined);
  assert.deepEqual(notes(card.state), ["Not sent.", SEND_FAILED]);
  assert.ok(card.press());
});

test("testAReplyInTheOutboxAfterARestartShowsSending", () => {
  const card = session(permission);
  card.outbox([item(4, "sent")]);
  assert.equal(card.state.is, "sending");
  assert.equal(card.press(), false);
  card.outbox([]);
  assert.deepEqual(notes(card.state), []);
});

test("only a reply to this request holds its card", () => {
  const card = session(permission);
  const elsewhere = { ...item(4), re: { device: hexOf(BOT, 32), name: hexOf(9, 16) } };
  const prompt = { ...item(5), ...head("prompt") };
  card.outbox([elsewhere, prompt], [{ ...elsewhere, state: "refused" }]);
  assert.deepEqual(notes(card.state), []);
});
