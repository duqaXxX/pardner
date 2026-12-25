import assert from "node:assert/strict";
import { test } from "node:test";
import type { Question, QuestionAnswer } from "../../src/agent/seam.ts";
import { APPROVE, Approvals, DENY, toAnswer } from "../../src/core/requests.ts";
import { DENY_MESSAGE, SKIP_MESSAGE } from "../../src/core/texts.ts";
import { CHANNEL, OTHER_CHANNEL, OTHER_THREAD, THREAD } from "../support/ids.ts";

const TWO: readonly Question[] = [
  {
    text: "Colour?",
    header: "Colour",
    options: [
      { label: "red", description: "Warm", preview: null },
      { label: "blue", description: null, preview: null },
    ],
    multiSelect: false,
  },
  {
    text: "Sizes?",
    header: "Sizes",
    options: [
      { label: "s", description: null, preview: null },
      { label: "l", description: null, preview: null },
    ],
    multiSelect: true,
  },
];

test("resolve only in the same channel and thread and only once", async () => {
  const approvals = new Approvals();
  const [approvalId, pending] = approvals.open(CHANNEL, THREAD, "Bash: ls");
  assert.equal(approvals.resolve(approvalId, OTHER_CHANNEL, THREAD, APPROVE), null);
  assert.equal(approvals.resolve(approvalId, CHANNEL, OTHER_THREAD, APPROVE), null);
  assert.equal(approvals.resolve(approvalId, CHANNEL, THREAD, APPROVE), pending);
  assert.deepEqual(await pending.decision, { allow: true });
  assert.equal(approvals.resolve(approvalId, CHANNEL, THREAD, DENY), null);
});

test("deny all releases every pending request of the same thread", async () => {
  const approvals = new Approvals();
  const [, a] = approvals.open(CHANNEL, THREAD, "a");
  const [, b] = approvals.open(CHANNEL, THREAD, "b");
  const [, otherThread] = approvals.open(CHANNEL, OTHER_THREAD, "c");
  const [, otherChannel] = approvals.open(OTHER_CHANNEL, THREAD, "d");
  const [, question] = approvals.open(CHANNEL, THREAD, "q", TWO);
  const denied = approvals.denyAll(CHANNEL, THREAD);
  assert.deepEqual(new Set(denied.map((p) => p.title)), new Set(["a", "b", "q"]));
  assert.deepEqual(await a.decision, { allow: false, message: DENY_MESSAGE });
  assert.deepEqual(await b.decision, { allow: false, message: DENY_MESSAGE });
  // A question is told it was dismissed, as the Skip button tells it.
  assert.deepEqual(await question.decision, { answered: false, message: SKIP_MESSAGE });
  assert.equal(otherThread.decided, false);
  assert.equal(otherChannel.decided, false);
});

test("pending in reads a thread s requests without resolving them", () => {
  const approvals = new Approvals();
  const [aId, a] = approvals.open(CHANNEL, THREAD, "a");
  const [, otherThread] = approvals.open(CHANNEL, OTHER_THREAD, "c");
  approvals.posted(aId, "ts-a");
  const seen = approvals.pendingIn(CHANNEL, THREAD);
  assert.deepEqual(new Set(seen.map((p) => [p.title, p.messageId].join("|"))), new Set(["a|ts-a"]));
  assert.equal(a.decided, false);
  assert.equal(otherThread.decided, false);
  // A no-op read: the same request is still there, and still answerable, afterward.
  assert.deepEqual(
    new Set(approvals.pendingIn(CHANNEL, THREAD).map((p) => p.title)),
    new Set(["a"]),
  );
  assert.equal(approvals.resolve(aId, CHANNEL, THREAD, APPROVE), a);
});

test("ids are unguessable and unique", () => {
  const approvals = new Approvals();
  const ids = new Set(Array.from({ length: 100 }, () => approvals.open(CHANNEL, THREAD, "t")[0]));
  assert.equal(ids.size, 100);
  assert.ok([...ids].every((id) => id.length >= 16));
});

test("the owner's decision becomes the seam's answer", () => {
  assert.deepEqual(toAnswer(APPROVE, null), { allow: true });
  assert.deepEqual(toAnswer(DENY, null), {
    allow: false,
    message: DENY_MESSAGE,
  });
  const answered = toAnswer(
    { kind: "answer", answers: { Q: "A" }, notes: {} },
    TWO,
  ) as QuestionAnswer;
  assert.deepEqual(answered, { answered: true, answers: { Q: "A" }, notes: {} });
  // Skip on a question names the dismissal, not the denial.
  assert.deepEqual(toAnswer(DENY, TWO), { answered: false, message: SKIP_MESSAGE });
});

test("a request decided before its message is known says so", () => {
  const approvals = new Approvals();
  const [approvalId] = approvals.open(CHANNEL, THREAD, "Bash: ls");
  approvals.denyAll(CHANNEL, THREAD); // /stop while the request was being posted
  assert.equal(approvals.posted(approvalId, "msg-1"), false);
  const [liveId, pending] = approvals.open(CHANNEL, THREAD, "Bash: ls");
  assert.equal(approvals.posted(liveId, "msg-2"), true);
  assert.equal(pending.messageId, "msg-2");
});

// The bookkeeping of the pending requests.

test("a discarded request is gone", () => {
  const approvals = new Approvals();
  const [approvalId, pending] = approvals.open(CHANNEL, THREAD, "a");
  assert.equal(approvals.get(approvalId), pending);
  approvals.discard(approvalId);
  assert.equal(approvals.get(approvalId), null);
  assert.equal(approvals.resolve(approvalId, CHANNEL, THREAD, APPROVE), null);
});

test("a resolved request is removed and its answer is the seam s", async () => {
  const approvals = new Approvals();
  const [approvalId, pending] = approvals.open(CHANNEL, THREAD, "q", TWO);
  approvals.resolve(approvalId, CHANNEL, THREAD, {
    kind: "answer",
    answers: { "Colour?": "red" },
    notes: {},
  });
  assert.equal(approvals.get(approvalId), null);
  assert.equal(pending.decided, true);
  assert.deepEqual(await pending.decision, {
    answered: true,
    answers: { "Colour?": "red" },
    notes: {},
  });
});
