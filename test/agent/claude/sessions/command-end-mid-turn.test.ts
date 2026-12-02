/**
 * A command that ends while the owner's later turn runs in another reply (#186). The command's
 * line, in the first reply, says its end; the report lands in the reply of the running turn
 * (the turn took the notification) or in one a report turn opens (it did not), so that reply
 * says the end first, once. The records are `background` with the run id the CLI gives a task
 * (`task_started.run_id`, `task_notification.run_id`) and, for the folded case, the user record
 * `monitor-ended-in-turn` shows for a notification the turn took (`origin.runId`).
 */
import assert from "node:assert/strict";
import {
  type Item,
  isResult,
  memoryHarnessFor,
  recordOf,
  sdkMessages,
} from "../../../support/sessions.ts";
import {
  acknowledged,
  eachChat,
  isReport,
  play,
  send,
  splitBackground,
  withResult,
} from "./helpers.ts";

const DONE_TEXT = /✓ Background command "[^"]*" completed \(exit code 0\)/;
const RUN = "0mvgkpfpx-a71e879d";

/** The records of a task that name its run, as the CLI does. */
function withRun(item: Item): Item {
  const record = recordOf(item);
  const named = ["task_started", "task_updated", "task_notification"].includes(
    String(record?.subtype),
  );
  return record !== null && named ? { record: { ...record, run_id: RUN } } : item;
}

/** The notification of the command, folded into the turn that runs. */
const FOLDED: Item = {
  record: {
    type: "user",
    message: {
      role: "user",
      content: "<task-notification>\n<status>completed</status>\n</task-notification>",
    },
    session_id: "93f0c865-cbfb-4117-963b-cbcd8c9be267",
    parent_tool_use_id: null,
    uuid: "0980b1fd-d872-455b-a951-f249d9643401",
    timestamp: "2026-10-20T11:01:48.755Z",
    isReplay: true,
    origin: { kind: "task-notification", producer: "session-task", runId: RUN },
  },
};

function count(replies: readonly string[]): number {
  return replies.filter((reply) => DONE_TEXT.test(reply)).length;
}

eachChat(
  "a command that ends in a later turn that does not take it: the report turn opens with the end text",
  async (t, chat) => {
    const [first, notice, injected] = splitBackground();
    const h = memoryHarnessFor(t, {}, chat)({ turns: [first.map(withRun)] });
    const session = h.session();
    await (await session.submit("start it")).done.wait();
    const asked = await send(h, session, "and now this");
    const tools = sdkMessages("tools");
    const at = tools.findIndex(isResult);
    // The notification arrives while the owner's turn runs, before its result.
    play(h, [...tools.slice(0, at), ...notice.map(withRun), ...tools.slice(at)]);
    await asked.done.wait();
    h.clients[0]?.inject(withResult(injected, "THE REPORT"));
    await h.until(() => h.replies().some(isReport));
    await h.idle();
    const replies = h.replies();
    const where = replies.findIndex(isReport);
    assert.ok(where > 0, "the report lands in a reply other than the line's");
    // The report renders into the reply that rests for it, below that reply's own words.
    assert.match(
      replies[where] ?? "",
      new RegExp(`${DONE_TEXT.source}\n\nThe background command completed`),
      "the end text is right above the agent's report",
    );
    assert.equal(count(replies), 1, `the end text is said once: ${replies.join("\n---\n")}`);
  },
);

eachChat(
  "a command that ends in a later turn that takes it: that turn's reply says the end once",
  async (t, chat) => {
    const [first, notice] = splitBackground();
    const h = memoryHarnessFor(t, {}, chat)({ turns: [first.map(withRun)] });
    const session = h.session();
    await (await session.submit("start it")).done.wait();
    const asked = await send(h, session, "and now this");
    const tools = sdkMessages("tools");
    const at = tools.findIndex(isResult);
    // The fold is no replay of the owner's prompt, which `play` would give the prompt's id.
    const id = h.clients[0]?.sent.at(-1)?.id ?? "";
    h.clients[0]?.inject([
      ...acknowledged(tools.slice(0, at), id),
      ...notice.map(withRun),
      FOLDED,
      ...tools.slice(at),
    ]);
    await asked.done.wait();
    await h.idle();
    const replies = h.replies();
    assert.ok(!DONE_TEXT.test(replies[0] ?? ""), "the line's reply says nothing: its line does");
    assert.match(replies[1] ?? "", DONE_TEXT, "the reply of the turn that took it says the end");
    assert.equal(count(replies), 1, `the end text is said once: ${replies.join("\n---\n")}`);
  },
);

eachChat(
  "an agent that does not name what it folds: the turn that ran says the end once",
  async (t, chat) => {
    const [first, notice] = splitBackground();
    const h = memoryHarnessFor(t, {}, chat)({ turns: [first] });
    h.backend.capabilities = { ...h.backend.capabilities, foldedNotifications: false };
    const session = h.session();
    await (await session.submit("start it")).done.wait();
    const asked = await send(h, session, "and now this");
    const tools = sdkMessages("tools");
    const at = tools.findIndex(isResult);
    play(h, [...tools.slice(0, at), ...notice, ...tools.slice(at)]);
    await asked.done.wait();
    await h.idle();
    const replies = h.replies();
    assert.ok(!DONE_TEXT.test(replies[0] ?? ""), "the line's reply says nothing: its line does");
    assert.match(replies[1] ?? "", DONE_TEXT, "the reply of the turn the task ended in says it");
    assert.equal(count(replies), 1, `the end text is said once: ${replies.join("\n---\n")}`);
  },
);
