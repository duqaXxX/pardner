/**
 * Where a card stands, in the plan's order, and what one press does to its entry: the cases after a reply.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { cardHeading } from "../../../app/pages/requests/cards/card.ts";
import { SEND_FAILED } from "../../../app/pages/requests/cards/not-sent.ts";
import {
  type CardState,
  noteListed,
  press,
  sendEnded,
} from "../../../app/pages/requests/cards/state.ts";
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

test("testAReplyReadBackBeforeTheOutboxListedItStillLetsAReasonShow", () => {
  const card = session(permission);
  card.press("primary", queued(4));
  const reply = card.reply();
  assert.equal(words(card.state), "Allowed", "read back, no verdict yet");
  card.verdict(reply, "The bot could not take\u{202E} this answer.");
  assert.deepEqual(notes(card.state), ["The bot could not take[U+202E] this answer."]);
});

test("testTheBotsReasonIsDrawnAndTheControlsComeBack", () => {
  const card = session(permission);
  card.press("primary", queued(4));
  card.outbox([item(4)]);
  const reply = card.reply();
  assert.equal(card.state.is, "ended", "the status wins over the outbox");
  card.verdict(reply, "The bot could not take this answer.");
  assert.deepEqual(
    notes(card.state),
    ["The bot could not take this answer."],
    "a reply read back and still listed is not on its way",
  );
  card.outbox([]);
  assert.deepEqual(notes(card.state), ["The bot could not take this answer."]);
  assert.ok(card.press("primary", queued(6)), "the owner can answer again");
  assert.equal(card.state.is, "sending", "the old reason is not shown meanwhile");
  assert.equal(card.sent.length, 2);
});

test("a bot's reason shows only on the device that replied", () => {
  const card = session(permission);
  card.verdict(card.reply(), "No.");
  const here = card.devices;
  assert.ok(here);
  card.devices = {
    ...here,
    rows: here.rows.map((r) => (r.kind === "app" ? { ...r, id: "0f".repeat(32) } : r)),
  };
  assert.deepEqual(notes(card.state), []);
});

test("testAnEmptyVerdictAnswersTheCardAndTheStatusWinsOverAReason", () => {
  const card = session(permission);
  card.press();
  const reply = card.reply();
  card.verdict(reply, "No.");
  card.deliver(11, BOT, { withdrawn: true }, 6, { re: [BOT, 3] });
  assert.equal(words(card.state), "Withdrawn", "a status other than open wins over a reason");
  card.verdict(reply, "", 7);
  assert.equal(card.state.is, "ended");
});

const ANSWERED: [unknown, unknown, string][] = [
  [permission, { type: "permission", allow: true }, "Allowed"],
  [permission, { type: "permission", allow: false }, "Denied"],
  [permission, { type: "permission", allow: "yes" }, "Answered"],
  [question(), { type: "question", answers: { "Which?": "b", "Why?": "x" } }, "Answered: b; x"],
  [
    question(),
    { type: "question", answers: { "Which?": "own", "Why?": ["x", "y\u{202E}"] } },
    "Answered: own; x, y[U+202E]",
  ],
  [question(), { type: "question", answers: null }, "Skipped"],
  [question(), { type: "question", answers: {} }, "Answered"],
  // An array is no answers by question text, even to a question whose text is an index.
  [
    { type: "question", questions: [{ text: "0", options: [] }] },
    { type: "question", answers: ["x"] },
    "Answered",
  ],
  [{ type: "shell", command: "ls", folder: "docs" }, { run: true }, "Ran"],
  [{ type: "shell", command: "ls", folder: "docs" }, { run: false }, "Not run"],
  [{ type: "hold", link: "l" }, { send: true }, "Sent anyway"],
  [{ type: "hold", link: "l" }, { send: false }, "Not sent"],
  [{ type: "terminal", state: "open" }, { go: true }, "Sent here"],
  [{ type: "terminal", state: "busy" }, { go: false }, "Not sent"],
  // A setup, which an older bot asks: this device cannot read it.
  [{ type: "setup" }, { type: "setup" }, "Answered"],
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
    const reply = card.reply(answer);
    assert.equal(words(card.state), said, "the reply on its way says it already");
    card.verdict(reply, "");
    assert.equal(words(card.state), said);
  }
});

test("testAnEndedPermissionHasItsVerdictAndTheCommandItAsked", () => {
  for (const allow of [true, false]) {
    const card = session({
      ...bash({ command: "mkdir deny-test\u{200B}" }),
      toolName: "B\u{200B}",
    });
    card.verdict(card.reply({ type: "permission", allow }), "");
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
  lines.verdict(lines.reply({ type: "permission", allow: true }), "");
  assert.equal(
    lines.state.is === "ended" && lines.state.permission?.subject,
    "cd build \u21b5 rm -rf *",
    "its one line shows where each line of the command starts",
  );
  const neither = session({ type: "permission", toolName: "T", input: {} });
  neither.verdict(neither.reply(), "");
  assert.deepEqual(neither.state.is === "ended" && neither.state.permission, {
    allowed: true,
    tool: "T",
  });
  const terminal = session({ type: "terminal", state: "open", command: "claude --resume 7" });
  terminal.verdict(terminal.reply({ go: true }), "");
  assert.equal(terminal.state.is === "ended" && terminal.state.permission, undefined);
});

test("an ended command is written as it was on the card that was answered", () => {
  const card = session(bash({ command: "ls x\u{202F}#\ry" }));
  card.verdict(card.reply(), "");
  assert.equal(
    card.state.is === "ended" && card.state.permission?.subject,
    "ls x[U+202F]#[U+000D]y",
  );
});

test("an ended permission shows where each line of its file's name starts", () => {
  const card = session({ ...permission, input: { file_path: "a\n/etc/x" } });
  card.verdict(card.reply(), "");
  assert.equal(card.state.is === "ended" && card.state.permission?.subject, "a \u21b5 /etc/x");
});

test("an ended permission writes its file from the channel's bound folder", () => {
  const card = session({
    ...permission,
    input: { file_path: "/srv/example/project/src/a.md" },
  });
  card.verdict(card.reply(), "");
  const subject = () => card.state.is === "ended" && card.state.permission?.subject;
  assert.equal(subject(), "/srv/example/project/src/a.md");
  // The bot's state of the channel, in the shape of `message.test.ts`: the folder it is bound to.
  const state = {
    folder: "/srv/example/project",
    state: "usable",
    defaults: { model: "opus", effort: "high", mode: "plan" },
    working: [],
  };
  card.deliver(8, BOT, state, 8);
  assert.equal(subject(), "src/a.md", "the folder can change under a card");
});

test("testARefusedReplyIsNotTheAnswer", () => {
  const card = session(permission);
  card.verdict(card.reply(), "No.");
  card.deliver(11, BOT, { answered: true }, 6, { re: [BOT, 3] });
  assert.equal(words(card.state), "Answered", "the bot took no reply of the owner's");
});

test("testARefusedReplyIsNotTheAnswerWhateverCameFirst", () => {
  const card = session(permission);
  const reply = card.reply();
  card.deliver(11, BOT, { answered: true }, 5, { re: [BOT, 3] });
  assert.equal(words(card.state), "Answered");
  card.verdict(reply, "No.", 6);
  assert.equal(words(card.state), "Answered");
});

test("a withdrawn request says so, whatever reply was on its way", () => {
  const card = session(permission);
  card.reply();
  card.deliver(11, BOT, { withdrawn: true }, 5, { re: [BOT, 3] });
  assert.deepEqual(card.state, { is: "ended", words: "Withdrawn" });
});

test("a rewritten request says the bot's words, as prose", () => {
  const card = session(permission);
  card.deliver(11, BOT, { markdown: "Set\u{202E}: x" }, 6, { re: [BOT, 3] });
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
  card.reply(undefined, 6);
  const reply: [number, number] = [1, 6];
  card.verdict(reply, "No.", 7);
  assert.deepEqual(notes(card.state), ["No."]);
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
  const prompt = { ...item(5), kind: 2 };
  card.outbox([elsewhere, prompt], [{ ...elsewhere, state: "refused" }]);
  assert.deepEqual(notes(card.state), []);
});
