/**
 * What the session tests share: the recordings cut into the scenes several files replay, and
 * the way into a session's private state.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { AgentSession, PromptContent, SessionEvent } from "../../../../src/agent/seam.ts";
import type {
  Activity,
  Reply,
  RunningList,
  StatusOptions,
  TaskUpdate,
} from "../../../../src/chat/seam.ts";
import type { TurnRenderer } from "../../../../src/core/reply/renderer.ts";
import type { Approvals } from "../../../../src/core/requests.ts";
import { logger } from "../../../../src/core/sessions/place.ts";
import { ReportWait } from "../../../../src/core/sessions/report-wait.ts";
import type { ThreadSession } from "../../../../src/core/sessions/session.ts";
import type { Event, Mutex, Task } from "../../../../src/core/sessions/tasks.ts";
import type { ActiveTurn, Turn } from "../../../../src/core/sessions/turn.ts";
import { FIXTURES, type JsonObject } from "../../../support/fixtures.ts";
import type { MemoryChatOptions } from "../../../support/memory-chat.ts";
import {
  type Harness,
  type Item,
  isRecord,
  isSystem,
  recordOf,
  sdkMessages,
  splitTurns,
} from "../../../support/sessions.ts";

/** A session's private state, by the names the class gives it, those of a part under the part. */
export interface Inside {
  meter: { effortSetting: string | null; closingContext: unknown; refreshUsage(): void };
  prompts: { taken: Turn | null; sent: Turn[]; sentTurns: Turn[] };
  client: AgentSession | null;
  active: ActiveTurn | null;
  reports: {
    readonly reporting: boolean;
    held: unknown[];
    taskReplies: Map<string, TurnRenderer>;
    ended: Array<readonly [string, { readonly text: string; readonly card: unknown }]>;
    opening: Array<readonly [string, { readonly text: string; readonly card: unknown }]> | null;
    unreported: Map<string, number>;
    stopped: Set<string>;
    settled: Event;
    injectedExpected: boolean;
    notificationWaits: boolean;
    reportDue: boolean;
    expiry: Task | null;
    expiring: Set<Task>;
    runningTaskIds(): string[];
    runningReplies(): ReadonlyMap<string, TurnRenderer>;
    showRunning(): void;
    sweepClosedOut(
      signal?: AbortSignal,
      options?: { readonly unreported?: boolean },
    ): Promise<void>;
    stopTaskReplies(): Promise<void>;
    expectInjectedTurn(): void;
    endTask(event: SessionEvent, facts: { stopped: boolean; waiting: boolean }): unknown;
  };
  book: {
    tasks: Map<string, readonly [string, string]>;
    agentCalls: Map<string, string>;
    steps: Map<string, unknown>;
    runningList(shown: ReadonlyMap<string, TurnRenderer>): RunningList | null;
  };
  unlanded: Set<Reply>;
  errorStanding: boolean;
  interrupting: boolean;
  compacting: boolean;
  idleExpiry: Task | null;
  worker: Task | null;
  reader: Task | null;
  connectLock: Mutex;
  replyOf: WeakMap<TurnRenderer, Reply>;
  whoseTurn(worded: boolean): Turn | null;
  dropClient(): Promise<void>;
  abandon(line: string, options?: object): Promise<boolean>;
  awaitLanding(reply: Reply): Promise<void>;
  idleTimerCheck(): void;
  reactDoneIfIdle(signal?: AbortSignal): Promise<void>;
  feedEndNotes(renderer: TurnRenderer): Promise<void>;
}

export function inside(session: ThreadSession): Inside {
  return session as unknown as Inside;
}

/** The list of what still runs, as the session would draw it now. */
export function runningList(session: ThreadSession): RunningList | null {
  const at = inside(session);
  return at.book.runningList(at.reports.runningReplies());
}

/** The ids of the requests waiting for the owner. */
export function pending(approvals: Approvals): string[] {
  return [...(approvals as unknown as { entries: Map<string, unknown> }).entries.keys()];
}

/** A turn's prompt text, for a test that reads what was queued. */
export function promptOf(turn: Turn): PromptContent {
  return turn.prompt;
}

// A report of a command is the agent's own words (recorded: `The background command completed
// successfully ...`): the command's line says its end, with no end text of the bot (#166). An
// agent's end is its summary line (`Agent "..." finished`) or, with a card, the card alone, where
// it ended.
export const REPORT =
  /^(?:[✓✗] Agent "|The background command completed |\[complete\] Message from )/m;

/**
 * The edits that closed a background command's line (#166): the command's end shows there, so a test
 * that finds no end text first checks that the line says it. An agent's line and its card are not a
 * command's, and close on their own.
 */
export function closedLines(h: Harness): TaskUpdate[] {
  return h.room
    .calls("task")
    .map((call) => call.args[0] as TaskUpdate)
    .filter(
      (update) =>
        update.task === true &&
        !update.agent &&
        !update.message &&
        ["complete", "error"].includes(update.status),
    );
}

/** A reply of Claude Code's own turn about a background task (not the owner's). */
export function isReport(reply: string): boolean {
  return REPORT.test(reply);
}

function indexWhere(items: readonly Item[], test: (item: Item) => boolean, from = 0): number {
  const at = items.findIndex((item, index) => index >= from && test(item));
  if (at === -1) throw new Error("the recording holds no such record");
  return at;
}

function turnsOf(items: readonly Item[], count: number): Item[][] {
  const turns = splitTurns(items);
  if (turns.length < count) throw new Error(`the recording holds ${turns.length} turns`);
  return turns;
}

/**
 * The recorded background run: the owner's turn, the notification that arrives while idle, and
 * the turn the CLI injects to report it.
 */
export function splitBackground(
  items: readonly Item[] = sdkMessages("background"),
): [first: Item[], notice: Item[], injected: Item[]] {
  const [first, later] = turnsOf(items, 2) as [Item[], Item[]];
  const start = indexWhere(later, (item) => isSystem(item, "init"));
  return [first, later.slice(0, start), later.slice(start)];
}

/**
 * The recorded subagent that runs two long commands: the owner's turn, what the main stream
 * carries while the agent works (each command's own task, then the agent's), the report turn,
 * and the index in the middle part where each notification ends.
 */
export function splitNestedCommand(): [
  first: Item[],
  work: Item[],
  report: Item[],
  ends: number[],
] {
  const [first, later] = turnsOf(sdkMessages("subagent-nested-command"), 2) as [Item[], Item[]];
  const start = indexWhere(later, (item) => isSystem(item, "init"));
  const work = later.slice(0, start);
  const ends = work.flatMap((item, index) => (isSystem(item, "task_notification") ? [index] : []));
  return [first, work, later.slice(start), ends];
}

/**
 * The recorded subagent whose command outlives it: the owner's turn; what the main stream
 * carries until the agent's first end; the report turn; the command's end and the agent's
 * second start and end; the second report turn.
 */
export function splitNestedBackground(): [
  first: Item[],
  work: Item[],
  report: Item[],
  later: Item[],
  second: Item[],
] {
  const [first, middle, third] = turnsOf(sdkMessages("subagent-nested-background"), 3) as [
    Item[],
    Item[],
    Item[],
  ];
  const start = indexWhere(middle, (item) => isSystem(item, "init"));
  const again = indexWhere(third, (item) => isSystem(item, "init"));
  return [
    first,
    middle.slice(0, start),
    middle.slice(start),
    third.slice(0, again),
    third.slice(again),
  ];
}

/**
 * The same recorded background run as `splitBackground`, with its task and tool ids changed so
 * a second one can run alongside the first with no id collision.
 */
export function renamedBackground(): [first: Item[], notice: Item[], injected: Item[]] {
  const raw = readFileSync(join(FIXTURES, "sdk", "background.jsonl"), "utf8")
    .replaceAll("bny2rux7d", "bc41other")
    .replaceAll("toolu_01LiZwhcy5g12fYSVLgAq5TS", "toolu_01OTHERxxxxxxxxxxxxxxxxx");
  const items = raw
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => ({ record: JSON.parse(line) as JsonObject }))
    .filter((item) => !isRecord(item, "command_lifecycle") && !isRecord(item, "tool_progress"));
  return splitBackground(items);
}

/**
 * The recorded background command of `session-state-shell.jsonl` (CLI 2.1.296), split as
 * `splitBackground` splits its own. Its end comes in the order the SDK promises for the set of
 * live tasks: the terminal `task_updated`, the `task_notification`, then the set without the task.
 */
export function splitShell(
  items: readonly Item[] = sdkMessages("session-state-shell"),
): [first: Item[], notice: Item[], injected: Item[]] {
  return splitBackground(items);
}

/** The same recording with its task, run and call ids changed, so a second one can run beside it. */
export function renamedShell(): [first: Item[], notice: Item[], injected: Item[]] {
  const raw = readFileSync(join(FIXTURES, "sdk", "session-state-shell.jsonl"), "utf8")
    .replaceAll("barbmqsk1", "bc41other")
    .replaceAll("0mv7dy8jc-7d4a943c", "0mv7dy8jc-0ther000")
    .replaceAll("toolu_01EW2531ZDptrHYYHXJxmz55", "toolu_01OTHERxxxxxxxxxxxxxxxxx");
  const items = raw
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => ({ record: JSON.parse(line) as JsonObject }))
    .filter((item) => !isRecord(item, "command_lifecycle") && !isRecord(item, "tool_progress"));
  return splitShell(items);
}

/** Whether the item is a user message that carries a tool's result. */
export function isToolResult(item: Item): boolean {
  const record = recordOf(item);
  if (record === null || record.type !== "user") return false;
  const message = record.message as JsonObject | undefined;
  const content = message?.content;
  return (
    Array.isArray(content) &&
    content.some(
      (block) =>
        typeof block === "object" &&
        block !== null &&
        !Array.isArray(block) &&
        block.type === "tool_result",
    )
  );
}

/**
 * The recorded subagent whose command outlives it, reordered as when the owner's turn goes on
 * working meanwhile: the turn up to the end of the agent's work; the end of the
 * command the agent left running; the turn's last text and its result. Only the order is
 * arranged by hand; every record is recorded.
 */
export function nestedBackgroundEndingMidTurn(): [head: Item[], commandEnd: Item[], tail: Item[]] {
  const [first, work, , later] = splitNestedBackground();
  const launched = indexWhere(first, isToolResult);
  const commandEnd = indexWhere(later, (item) => isSystem(item, "task_notification"));
  return [
    [...first.slice(0, launched + 1), ...work],
    later.slice(0, commandEnd + 1),
    first.slice(launched + 1),
  ];
}

/** The first record of that `system` subtype in a script, as a plain object. */
export function systemRecord(items: readonly Item[], subtype: string): JsonObject {
  const record = recordOf(items[indexWhere(items, (item) => isSystem(item, subtype))]);
  if (record === null) throw new Error("not a record");
  return record;
}

function contentOf(item: Item | undefined): unknown {
  const message = recordOf(item)?.message;
  return typeof message === "object" && message !== null && !Array.isArray(message)
    ? message.content
    : undefined;
}

/** The id of the first tool call an assistant message makes, or null when it makes none. */
export function toolUseOf(item: Item | undefined): string | null {
  const content = contentOf(item);
  if (!isRecord(item, "assistant") || !Array.isArray(content)) return null;
  for (const block of content) {
    if (typeof block === "object" && block !== null && !Array.isArray(block)) {
      if (block.type === "tool_use" && typeof block.id === "string") return block.id;
    }
  }
  return null;
}

/** An assistant message of the conversation itself (no parent call) that makes a tool call. */
export function isTopLevelCall(item: Item | undefined): boolean {
  return toolUseOf(item) !== null && (recordOf(item)?.parent_tool_use_id ?? null) === null;
}

/** The replay of a prompt: a user message whose content is plain text. */
export function isReplay(item: Item | undefined): boolean {
  return isRecord(item, "user") && typeof contentOf(item) === "string";
}

const TASK_SUBTYPES = ["task_started", "task_progress", "task_notification", "task_updated"];

/** `isinstance(m, sessions.TASK_MESSAGES)`. */
export function isTaskRecord(item: Item | undefined): boolean {
  return TASK_SUBTYPES.some((subtype) => isSystem(item, subtype));
}

/**
 * A recorded turn that ends with another result text, as a command's output would; `command`
 * replaces the command the result names (`local_command`) when given.
 */
export function withResult(turn: readonly Item[], result: string, command?: string): Item[] {
  const last = recordOf(turn.at(-1));
  assert.ok(last !== null && isRecord(turn.at(-1), "result"));
  const named = command === undefined ? last : { ...last, local_command: command };
  return [...turn.slice(0, -1), { record: { ...named, result } }];
}

/** Until a turn is running and has shown the call. */
export async function commandRuns(
  h: Harness,
  session: ThreadSession,
  callId: string,
): Promise<void> {
  await h.until(() => inside(session).active?.renderer.owns(callId) ?? false);
}

export function assertNothingRuns(h: Harness, session: ThreadSession): void {
  assert.equal(session.busy, false);
  assert.equal(inside(session).prompts.sent.length, 0);
  assert.equal(session.restartReady, true);
  assert.equal(session.restartHold, "");
  assert.deepEqual(h.manager.restartHolds(), []);
  assert.equal(inside(session).interrupting, false);
}

export async function assertStopHasNothingToStop(
  h: Harness,
  session: ThreadSession,
): Promise<void> {
  const interrupts = h.clients[0]?.interrupts;
  assert.equal(await session.stop(), false);
  assert.equal(h.clients[0]?.interrupts, interrupts);
  assertNothingRuns(h, session);
}

/**
 * Whether each reply, in the order they were made, shows a turn-end message now. The memory chat draws the
 * turn-end message in the reply as the line with the session's folder.
 */
export function turnEnds(h: Harness): boolean[] {
  return h.room
    .written(h.channel)
    .filter((message) => message.kind === "reply")
    .map((message) => message.text.includes(h.tmpPath));
}

/** How many replies the daemon has opened in the thread. */
export function replyCount(h: Harness): number {
  return h.room.written(h.channel).filter((message) => message.kind === "reply").length;
}

/** The statuses the root was told to show, in order: the memory chat's record of `showStatus`. */
export function rootStatuses(h: Harness): string[] {
  return h.room.calls("showStatus").map((call) => String(call.args[0]));
}

/** The statuses the owner was told of (`showStatus` with `notify`), in order. */
export function notified(h: Harness): string[] {
  return h.room
    .calls("showStatus")
    .filter((call) => (call.args[1] as StatusOptions | undefined)?.notify === true)
    .map((call) => String(call.args[0]));
}

/**
 * What the thread's activity line was told to say, in order: the kind, or "" for none. A call
 * that repeats the line is no change of it, and is read once.
 */
export function activityKinds(h: Harness): string[] {
  return h.room
    .calls("showActivity")
    .map((call) => (call.args[0] as Activity | null)?.kind ?? "")
    .filter((kind, index, kinds) => index === 0 || kind !== kinds[index - 1]);
}

/**
 * `items` with the replay of the prompt (the user message of plain text) carrying `uuid`. The
 * daemon makes its own id for each prompt it sends, so the recorded one cannot match.
 */
export function acknowledged(items: readonly Item[], uuid: string): Item[] {
  return items.map((item) => {
    const record = recordOf(item);
    return record !== null && isReplay(item) ? { record: { ...record, uuid } } : item;
  });
}

/** Submit a prompt and wait until the session has sent it to the agent. */
export async function send(h: Harness, session: ThreadSession, text: PromptContent): Promise<Turn> {
  const sent = h.clients[0]?.sent.length ?? 0;
  const turn = await session.submit(text);
  await h.until(() => h.clients[0]?.sent.length === sent + 1);
  return turn;
}

/** Deliver `items` as the stream does, the replay of the last prompt sent in them. */
export function play(h: Harness, items: readonly Item[]): void {
  const last = h.clients[0]?.sent.at(-1);
  if (last === undefined) throw new Error("no prompt was sent");
  h.clients[0]?.inject(acknowledged(items, last.id));
}

/** The words of every reply, one after the other. */
export function said(h: Harness): string {
  return h.replies().join("\n");
}

/**
 * The lines the sessions log at `level` from here on. Restored when the test ends.
 */
export function logged(t: TestContext, level: "info" | "warning" | "error"): string[] {
  const lines: string[] = [];
  t.mock.method(logger, level, (line: string) => {
    lines.push(line);
  });
  return lines;
}

/**
 * A task's end with another status. The status of a `task_updated` record is in its patch, a
 * notification's is its own; any other item is left as it is.
 */
export function withTaskStatus(item: Item, status: string): Item {
  const record = recordOf(item);
  if (record === null) return item;
  if (isSystem(item, "task_updated")) {
    const patch = (record.patch ?? {}) as JsonObject;
    return { record: { ...record, patch: { ...patch, status } } };
  }
  return isSystem(item, "task_notification") ? { record: { ...record, status } } : item;
}

/** The first task a recording starts, as its `task_started` record. */
export function startedOf(name: string): Item {
  const messages = sdkMessages(name);
  return messages[indexWhere(messages, (item) => isSystem(item, "task_started"))] as Item;
}

/** A recorded turn cut where its background task starts: what came before, and the rest. */
export function splitAtTaskStart(turn: readonly Item[]): [before: Item[], after: Item[]] {
  const at = indexWhere(turn, (item) => isSystem(item, "task_started"));
  return [turn.slice(0, at), turn.slice(at)];
}

/**
 * The recorded end of a background task, as `stop_task` makes it: a `killed` task_updated and a
 * `stopped` notification (SDK 0.2.160 `stop_task` docstring).
 */
export function stoppedEnd(notice: readonly Item[]): Item[] {
  return notice.map((item) =>
    withTaskStatus(item, isSystem(item, "task_updated") ? "killed" : "stopped"),
  );
}

/**
 * Counts how often a session starts waiting for a report turn, by wrapping `expectInjectedTurn`
 * for every session of the test.
 */
export function expectedTurns(t: TestContext): { entered: number } {
  const counted = { entered: 0 };
  const original = ReportWait.prototype.expectInjectedTurn;
  t.mock.method(ReportWait.prototype, "expectInjectedTurn", function (this: ReportWait) {
    counted.entered += 1;
    original.call(this);
  });
  return counted;
}

/**
 * Plays the recorded subagent up to its first report turn's end, with its command still
 * running. Returns that command's task id and the records still to come.
 */
export async function nestedBackgroundRunning(
  h: Harness,
  session: ThreadSession,
): Promise<[command: string, tail: Item[], reportTwo: Item[]]> {
  const [, work, report, tail, reportTwo] = splitNestedBackground();
  await (await session.submit("start it")).done.wait();
  h.clients[0]?.inject(work);
  h.clients[0]?.inject(report);
  return [String(systemRecord(work, "task_started").task_id), tail, reportTwo];
}

/** `cards` without the cards of subagents' words, which a background subagent's end adds. */
export function toolCards<T extends { title?: unknown }>(cards: readonly T[]): T[] {
  return cards.filter((card) => !String(card.title).startsWith("Message from "));
}

/** The titles of the cards of subagents' words among `cards`. */
export function messageTitles(cards: readonly { title?: unknown }[]): string[] {
  return cards
    .map((card) => String(card.title))
    .filter((title) => title.startsWith("Message from "));
}

/**
 * `body` as two tests: on the memory chat, whose `Reply.last` says what sits below a reply message,
 * and on the memory chat that follows the relay's order (`MemoryChatOptions.relayRows`), where a reply
 * is its rows and everything written in the thread counts. A rule that reads `last` to know what the
 * owner sees must hold on both (#186). `chat` goes to `memoryHarnessFor` as its third argument.
 */
export function eachChat(
  name: string,
  body: (t: TestContext, chat: MemoryChatOptions) => Promise<void>,
): void {
  test(name, (t) => body(t, {}));
  test(`${name} [relay rows]`, (t) => body(t, { relayRows: true }));
}

/** `body` as one test on the memory chat that follows the relay's order, for a case the memory chat's own `last` cannot show. */
export function onRelayRows(
  name: string,
  body: (t: TestContext, chat: MemoryChatOptions) => Promise<void>,
): void {
  test(`${name} [relay rows]`, (t) => body(t, { relayRows: true }));
}
