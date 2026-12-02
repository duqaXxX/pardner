/**
 * Where a background command's end text comes when the thread's order is the relay's (#186, relay
 * reply-last design 1): the report opens with the end text unless it renders into the reply that
 * holds the command's line and nothing is drawn below that reply's newest row. The memory chat's
 * `relayRows` mode answers `Reply.last` as the relay chat does, so these tests see what the live
 * chat does (the first hand tests of #186 passed on the memory chat and failed live, which always
 * answered `last` true). Replayed from `background`, with the run ids and the replayed
 * notification of the live stream.
 */
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { DAEMON, type MemoryChatOptions, OWNER, SOMEONE } from "../../../support/memory-chat.ts";
import {
  type Harness,
  type Item,
  memoryHarnessFor,
  recordOf,
  sdkMessages,
} from "../../../support/sessions.ts";
import {
  acknowledged,
  eachChat,
  inside,
  isReplay,
  isReport,
  onRelayRows,
  play,
  send,
  splitBackground,
  withResult,
} from "./helpers.ts";

const DONE_TEXT = /✓ Background command "[^"]*" completed \(exit code 0\)/;
const RUN = "0mx5aij8r-0b16b3a3";

/** The records of a task that name its run, as the CLI does. */
function withRun(item: Item): Item {
  const record = recordOf(item);
  const named = ["task_started", "task_updated", "task_notification"].includes(
    String(record?.subtype),
  );
  return record !== null && named ? { record: { ...record, run_id: RUN } } : item;
}

/** The replay of the notification, as the transcript shows the report turn opening. */
const REPLAY: Item = {
  record: {
    type: "user",
    message: {
      role: "user",
      content: "<task-notification>\n<status>completed</status>\n</task-notification>",
    },
    session_id: "93f0c865-cbfb-4117-963b-cbcd8c9be267",
    parent_tool_use_id: null,
    uuid: "0980b1fd-d872-455b-a951-f249d9643401",
    timestamp: "2026-12-01T22:51:19.090Z",
    isReplay: true,
    origin: { kind: "task-notification", producer: "session-task", runId: RUN },
  },
};

/** The end texts the replies carry: the command's own words, said once or not at all. */
const said = (replies: readonly string[]) => replies.filter((reply) => DONE_TEXT.test(reply));

/** Inserts `extra` right after the init record of the report turn. */
function afterInit(turn: readonly Item[], extra: readonly Item[]): Item[] {
  const at = turn.findIndex((item) => recordOf(item)?.subtype === "init");
  return [...turn.slice(0, at + 1), ...extra, ...turn.slice(at + 1)];
}

/** The turn `tools` records with no call: the init, the answer, the result. */
function textOnly(): Item[] {
  return sdkMessages("tools").filter((item) => {
    const record = recordOf(item);
    if (record === null) return true;
    const content = (record.message as { content?: Array<{ type?: string }> } | undefined)?.content;
    const kinds = Array.isArray(content) ? content.map((c) => c.type) : [];
    return !(
      (record.type === "assistant" && kinds.includes("tool_use")) ||
      (record.type === "user" && kinds.includes("tool_result"))
    );
  });
}

for (const [name, replay, plain] of [
  ["run ids on the task records", false, false],
  ["run ids and the replayed notification opening the report turn", true, false],
  ["run ids, the replay and an owner's turn with no call", true, true],
] as const) {
  eachChat(
    `${name}: the report lands in the reply of the owner's later message, with the end text once`,
    async (t, chat) => {
      const [first, notice, injected] = splitBackground();
      const owner = plain ? textOnly() : sdkMessages("tools");
      const h = memoryHarnessFor(t, {}, chat)({ turns: [first.map(withRun), owner] });
      const session = h.session();
      await (await session.submit("start it")).done.wait();
      const asked = await send(h, session, "and now this");
      play(h, owner);
      await asked.done.wait();
      const report = withResult(injected, "THE REPORT");
      h.clients[0]?.inject([
        ...notice.map(withRun),
        ...(replay ? afterInit(report, [REPLAY]) : report),
      ]);
      await h.until(() => h.replies().some(isReport));
      await h.idle();
      assert.equal(said(h.replies()).length, 1, h.replies().join("\n---\n"));
    },
  );
}

/** A command that ends with something written below the reply that holds its line. */
async function endedBelow(t: TestContext, chat: MemoryChatOptions, below: (h: Harness) => unknown) {
  const [first, notice, injected] = splitBackground();
  const h = memoryHarnessFor(t, {}, chat)({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await below(h);
  h.clients[0]?.inject([...notice, ...injected]);
  await h.until(() => h.replies().some(isReport));
  await h.idle();
  return h.replies();
}

// Case 3: what the daemon writes in the thread sits below the line's reply as well.
const daemonWords: [string, (h: Harness) => unknown][] = [
  ["a notice", (h) => h.room.write(h.channel, h.thread, DAEMON, "a notice", "notice")],
  ["a request card", (h) => h.room.write(h.channel, h.thread, DAEMON, "a request", "request")],
  ["a reference", (h) => h.room.write(h.channel, h.thread, DAEMON, "a word", "reference")],
];
for (const [word, write] of daemonWords) {
  onRelayRows(
    `${word} of the daemon below the line's reply: the report opens with the end text`,
    async (t, chat) => {
      const replies = await endedBelow(t, chat, write);
      assert.equal(said(replies).length, 1, replies.join("\n---\n"));
      assert.ok(!DONE_TEXT.test(replies[0] ?? ""), "the reply that holds the line says nothing");
      assert.match(replies.at(-1) ?? "", new RegExp(`^${DONE_TEXT.source}`));
    },
  );
}

// Case 4: another person's message sits below it.
onRelayRows(
  "another person's message below the line's reply: the report opens with the end text",
  async (t, chat) => {
    const replies = await endedBelow(t, chat, (h) => {
      h.room.write(h.channel, h.thread, SOMEONE, "a message of another person", "message");
    });
    assert.equal(said(replies).length, 1, replies.join("\n---\n"));
    assert.ok(!DONE_TEXT.test(replies[0] ?? ""));
  },
);

// Case 5: the owner's message counts as soon as it is read, whether or not a reply opened for it
// (it waits for the confirmation of a `!command`, a hold or a terminal), so the report opens with the end text.
eachChat(
  "the owner's message that no reply was opened for sits below the line's reply: the end text",
  async (t, chat) => {
    const replies = await endedBelow(t, chat, (h) => {
      h.room.write(
        h.channel,
        h.thread,
        OWNER,
        "a message that waits for a confirmation",
        "message",
      );
    });
    assert.equal(said(replies).length, 1, replies.join("\n---\n"));
    assert.ok(!DONE_TEXT.test(replies[0] ?? ""));
  },
);

/**
 * A prompt the running turn takes in (`prompt_taken`): the reply opened for it is never written, and
 * the turn goes on in the reply it had. `head` is what the turn writes before the owner does, `tail`
 * what follows the taken prompt (the command's start comes in one of the two); the command's report
 * is the turn after, into the reply the first turn wrote.
 */
async function takenPrompt(
  t: TestContext,
  chat: MemoryChatOptions,
  parts: (turn: Item[]) => { head: Item[]; tail: Item[] },
) {
  const [first, notice, injected] = splitBackground();
  const { head, tail } = parts(first);
  const replay = sdkMessages("prompt-replay-during-tool").filter(isReplay);
  // The replay of a prompt taken into a running turn (CLI 2.1.286).
  const taken = replay.find((item) => JSON.stringify(item).includes("PINEAPPLE")) as Item;
  assert.ok(taken !== undefined);
  const h = memoryHarnessFor(t, {}, chat)({});
  const session = h.session();
  const t1 = await send(h, session, "start it");
  h.clients[0]?.inject(head.filter((item) => !isReplay(item)));
  await h.until(() => h.replies().length > 0);
  const t2 = await send(h, session, "and now this");
  h.clients[0]?.inject(acknowledged([taken], h.clients[0]?.sent.at(-1)?.id ?? ""));
  await h.idle();
  h.clients[0]?.inject(tail.filter((item) => !isReplay(item)));
  await t1.done.wait();
  await t2.done.wait();
  await h.until(() => inside(session).active === null);
  await h.idle();
  h.clients[0]?.inject([...notice, ...withResult(injected, "THE REPORT")]);
  await h.until(() =>
    h.replies().some((reply) => reply.includes("The background command completed")),
  );
  await h.idle();
  return h.replies();
}

// Case 6: the prompt is taken into the running turn, and the line is written after the owner's message:
// the line's reply is the newest, the report renders into it, and the line says the end in sight. The memory chat's
// own reply is one message, written before the owner's: it cannot show a line written after him, so only the
// relay's order is asserted (there the report is the turn's reply, in the same reply as the line).
onRelayRows(
  "a prompt taken in before the command's line is written, which then sits after it: no end text",
  async (t, chat) => {
    const replies = await takenPrompt(t, chat, (first) => ({
      // Two calls of the `tools` turn run into the reply first; the command's start comes after the owner's message.
      head: sdkMessages("tools").slice(0, 58),
      tail: first.slice(2),
    }));
    assert.equal(said(replies).length, 0, replies.join("\n---\n"));
  },
);

// Case 7 (accepted): the line was written before the owner's message, and the same reply writes more
// below it. `last` is per reply, so the report renders into that reply with no end text although
// its line sits above the owner's message. The memory chat's own `last` (a reply is one message
// that never moves) says the reverse, so only the relay's order is asserted.
onRelayRows(
  "a prompt taken in after the line, the reply writing below it: no end text (accepted)",
  async (t, chat) => {
    const replies = await takenPrompt(t, chat, (first) => ({
      head: first.slice(0, 30),
      tail: first.slice(30),
    }));
    assert.equal(said(replies).length, 0, replies.join("\n---\n"));
  },
);
