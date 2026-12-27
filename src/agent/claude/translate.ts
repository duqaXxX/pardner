/**
 * Claude Code's wire records into the daemon's session events.
 *
 * A record is one object as the CLI wrote it, which the Agent SDK's `query()` yields unchanged.
 * Each is read as `unknown` and narrowed field by field. What is read here is what the renderer
 * and the session need off the SDK's messages, so the core decides from events and never from a
 * wire record.
 *
 * Four things need memory across records, and `Translator` keeps them for one session: which
 * messages a stream announced, since Claude Code sends a streamed text again whole; which
 * prompts the daemon sent, since a prompt comes back as a user record; whether a compaction
 * is under way, since the status record that ends one says so only to who knows it started; and
 * the input of a file's call while the model writes it, which comes in pieces.
 */

import { strip } from "../../text.ts";
import { isRecord, records } from "../../values.ts";
import type {
  AgentState,
  CallImage,
  DiffHunk,
  FileChange,
  ModelTokens,
  SessionEvent,
  TaskKind,
  TaskOutcome,
  TurnEnding,
} from "../seam.ts";
import { mcpVerb } from "./mcp.ts";
import { TOOLS } from "./tools.ts";
import { ISO_WITH_ZONE } from "./usage-structured.ts";
import { integer, number, string, strings, type WireRecord, words } from "./wire.ts";
import { WrittenPath } from "./written-path.ts";

// Each task_type (measured on Claude Code 2.1.280: `local_bash` for a background command,
// `local_agent` for a subagent). A type not listed is a task of no kind the daemon names.
export const TASK_KINDS: ReadonlyMap<string, TaskKind> = new Map([
  ["local_agent", "subagent"],
  ["local_bash", "command"],
]);
// The Python package's `TERMINAL_TASK_STATUSES` (claude-agent-sdk 0.2.165), which the TypeScript
// package does not export: a task can end with a `task_updated` of one of these and no
// notification.
const TERMINAL_TASK_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "failed",
  "stopped",
  "killed",
]);

/**
 * The seam's outcome for the SDK's task status: the four terminal words are the seam's own. A
 * notification carrying any other word still announces an end (a task that goes on sends none),
 * so it maps to `completed`: an end with no failure claimed, as the daemon always read it.
 */
function outcomeOf(reported: string): TaskOutcome {
  return TERMINAL_TASK_STATUSES.has(reported) ? (reported as TaskOutcome) : "completed";
}
const INTERRUPTED: ReadonlySet<string> = new Set(["aborted_streaming", "aborted_tools"]);
const AUTHENTICATION_FAILED = "authentication_failed";
// The signs a line of a `structuredPatch` hunk opens with; the backslash is
// `\ No newline at end of file`, about the line above.
const SIGNS: ReadonlySet<string> = new Set(["-", "+", " ", "\\"]);

/** What one session's translation remembers from one record to the next. */
interface Memory {
  /** The ids of the prompts the daemon sent. */
  readonly sent: Set<string>;
  /** The effort each Agent call that passed one asked for, by call id, until its task starts or the call ends. */
  readonly efforts: Map<string, string>;
  /** The ids of the messages a `message_start` announced: their text is written from its deltas. */
  readonly streamed: Set<string>;
  /** The top-level stream is writing a message. */
  open: boolean;
  /** The top-level call of a file whose input is being written, until its path is read; `index` is its block's. */
  preparing: Preparing | null;
  /** A top-level `message_start` carried no id: the ids tell nothing. */
  unnamed: boolean;
  compacting: boolean;
  /**
   * The task each run started, by run id: the notification folded into a turn names the run
   * (`SDKMessageOrigin.runId`), the core names tasks. An entry goes when its notification is
   * read; the oldest go past RUNS_KEPT.
   */
  readonly runs: Map<string, string>;
  /** The subagents started in the background: their notification says their words. */
  readonly agents: Set<string>;
  /** The calls whose start was emitted and whose end was not: the ones a request may name. */
  readonly called: Set<string>;
  /** The ids of the calls whose start was emitted, ended or not; the oldest go past RUNS_KEPT. */
  readonly seen: Set<string>;
  /**
   * The id of the wakeup Claude Code started last and has not ended (a scheduled task's run), null
   * when the last command it started was no wakeup: a result while it runs is the agent's when it
   * names no prompt the daemon sent (#270).
   */
  woken: string | null;
  /** The names of the MCP servers the last `init` listed: a call's tool name carries them normalized. */
  servers: string[];
}

/** A call that writes a file, as `content_block_start` announced it. */
interface Preparing {
  readonly index: unknown;
  readonly callId: string;
  readonly toolName: string;
  readonly path: WrittenPath;
}

// What an effort level looks like.
const EFFORT_WORD = /^[\w-]{1,32}$/;

// Runs remembered for a notification that may never be folded (one a turn of its own reports).
const RUNS_KEPT = 200;

type Handler = (memory: Memory, record: WireRecord) => SessionEvent[];

/**
 * A record's kind: its `type`, with the `subtype` of a `system` record and the event type of a
 * `stream_event`. Null for what is no record.
 */
export function kindOf(record: unknown): string | null {
  if (!isRecord(record)) return null;
  const type = string(record.type);
  if (type === null) return null;
  if (type === "system") return `system:${string(record.subtype) ?? ""}`;
  if (type === "stream_event") {
    return `stream_event:${isRecord(record.event) ? (string(record.event.type) ?? "") : ""}`;
  }
  return type;
}

function parentOf(record: WireRecord): string | null {
  return words(record.parent_tool_use_id);
}

// Stream events: the Claude API's streaming events, passed through unparsed.

function messageStart(memory: Memory, record: WireRecord): SessionEvent[] {
  const event = isRecord(record.event) ? record.event : {};
  const messageId = isRecord(event.message) ? string(event.message.id) : null;
  const parentCallId = parentOf(record);
  if (parentCallId === null) {
    memory.open = true;
    memory.preparing = null;
  }
  if (messageId !== null) memory.streamed.add(messageId);
  else if (parentCallId === null) memory.unnamed = true;
  return [{ type: "message_started", parentCallId }];
}

function messageStop(memory: Memory, record: WireRecord): SessionEvent[] {
  const parentCallId = parentOf(record);
  if (parentCallId === null) memory.open = false;
  return [{ type: "message_ended", parentCallId }];
}

/** The call `block` starts, when its tool writes a file (`ToolVocabulary.writes`); else null. */
function preparingOf(index: unknown, block: WireRecord): Preparing | null {
  if (block.type !== "tool_use") return null;
  const callId = string(block.id);
  const toolName = string(block.name);
  if (callId === null || toolName === null || !Object.hasOwn(TOOLS.writes, toolName)) return null;
  return { index, callId, toolName, path: new WrittenPath(TOOLS.writes[toolName] as string) };
}

// A subagent's text never reaches a reply, so no text event carries a parent call. Its calls' inputs are not read
// as they are written either: the step of a thread is its session's own.
function contentBlockStart(memory: Memory, record: WireRecord): SessionEvent[] {
  const event = isRecord(record.event) ? record.event : {};
  if (parentOf(record) !== null || !isRecord(event.content_block)) return [];
  memory.preparing = preparingOf(event.index, event.content_block);
  return event.content_block.type === "text" ? [{ type: "text_started" }] : [];
}

/** The next piece of the input being prepared: the call, once, as soon as its path is whole. */
function inputDelta(memory: Memory, index: unknown, piece: string): SessionEvent[] {
  const preparing = memory.preparing;
  if (preparing === null || preparing.index !== index) return [];
  const path = preparing.path.take(piece);
  if (path === undefined) return [];
  memory.preparing = null;
  const { callId, toolName } = preparing;
  return path === null ? [] : [{ type: "call_preparing", callId, toolName, path }];
}

function contentBlockDelta(memory: Memory, record: WireRecord): SessionEvent[] {
  const event = isRecord(record.event) ? record.event : {};
  if (!isRecord(event.delta) || parentOf(record) !== null) return [];
  if (event.delta.type === "input_json_delta") {
    const piece = words(event.delta.partial_json);
    return piece === null ? [] : inputDelta(memory, event.index, piece);
  }
  if (event.delta.type !== "text_delta") return [];
  const text = words(event.delta.text);
  return text === null ? [] : [{ type: "text_delta", text }];
}

// Messages.

/** The text of a message's text blocks, joined and trimmed. */
function wordsOf(blocks: readonly WireRecord[]): string {
  return strip(
    blocks
      .filter((block) => block.type === "text")
      .map((block) => string(block.text) ?? "")
      .join(""),
  );
}

/**
 * Whether a message's text reached the core through no stream event. At the top level, never
 * while a streamed message is unfinished (its text may be this one's, sent again whole after a
 * failed stream, which no recording shows) or once a stream named no id.
 */
function unannounced(memory: Memory, messageId: string) {
  return !memory.streamed.has(messageId) && !memory.open && !memory.unnamed;
}

/**
 * The effort a launch asked of its agent, or null. A level is a word (`AgentInput.effort`: low,
 * medium, high, xhigh, max): the input is the model's own, so what is no word is dropped, and a
 * line stays small.
 */
export function askedEffort(input: Readonly<Record<string, unknown>>): string | null {
  const effort = words(input.effort);
  return effort !== null && EFFORT_WORD.test(effort) ? effort : null;
}

function callStarted(
  memory: Memory,
  block: WireRecord,
  parentCallId: string | null,
): SessionEvent[] {
  const callId = string(block.id);
  const toolName = string(block.name);
  if (callId === null || toolName === null) return [];
  const input = isRecord(block.input) ? block.input : {};
  const verb = mcpVerb(toolName, memory.servers);
  // The only place the effort of an agent is told: no message of its own carries it (measured
  // 2026-12-19, SDK 0.3.352, `agent-effort`).
  const effort = TOOLS.launchers.includes(toolName) ? askedEffort(input) : null;
  if (effort !== null) memory.efforts.set(callId, effort);
  return [
    { type: "call_started", callId, toolName, input, parentCallId, ...(verb !== null && { verb }) },
  ];
}

// The SDK wraps the words of a failed call in this tag (recorded: `edit-write.jsonl`,
// `subagent-message-bypass.jsonl`); the terminal shows the words alone (Claude Code 2.1.321,
// measured 2026-11-10, #163). Only a whole wrapper is stripped, and only when it holds words.
const TOOL_USE_ERROR = /^<tool_use_error>([\s\S]*)<\/tool_use_error>\s*$/;

function unwrapped(text: string): string {
  const inner = TOOL_USE_ERROR.exec(text)?.[1];
  return inner === undefined || inner.trim() === "" ? text : inner;
}

/**
 * The text of a tool result: a string, or the text parts of a list a line each. Null for anything
 * else, a single object (the advisor's result) included: its type name is no output. A failed
 * call's words come without the SDK's `tool_use_error` tag.
 */
export function resultText(content: unknown, isError: boolean): string | null {
  const text = (value: string) => (isError ? unwrapped(value) : value);
  if (typeof content === "string") return text(content);
  if (Array.isArray(content)) {
    return text(
      records(content)
        .map((part) => string(part.text) ?? "")
        .join("\n"),
    );
  }
  return null;
}

/**
 * The images of a tool result: each part of a list with `type: "image"` and a base64 source of an
 * `image/` type (recorded: `read-image.jsonl`, SDK 0.3.330). Any other source (a URL, a file id) gives
 * nothing. `tool_use_result` is not read: the block is the same for every tool.
 */
function resultImages(content: unknown): CallImage[] {
  if (!Array.isArray(content)) return [];
  const images: CallImage[] = [];
  for (const part of records(content)) {
    const source = isRecord(part.source) ? part.source : null;
    if (part.type !== "image" || source === null || source.type !== "base64") continue;
    const mediaType = string(source.media_type);
    const data = string(source.data);
    if (mediaType === null || data === null || !mediaType.startsWith("image/")) continue;
    images.push({ mediaType, data: Uint8Array.from(Buffer.from(data, "base64")) });
  }
  return images;
}

// What a result that is not all a command printed holds (Claude Code 2.1.356). Its start, where the
// result was too large for the model and stands as a preview, saved to a file or not; or a line of
// its own, where the middle was cut out, or the end left off by the shell tool or its output file.
const PREVIEW = /^(?:<persisted-output>|<truncated-output>)\n/;
const CUT =
  /^(?:\.\.\. \[\d+ characters truncated\] \.\.\.|(?:\.\.\. )?\[output truncated[^\]\n]*\]|\[output omitted[^\]\n]*\])$/m;

/** Whether `output`, a call's result, says that it is not all the call printed. */
const isCut = (output: string): boolean => PREVIEW.test(output) || CUT.test(output);

function callEnded(
  block: WireRecord,
  parentCallId: string | null,
  isError: boolean,
  change: FileChange | null,
  model: string | null = null,
  background = false,
): SessionEvent[] {
  const callId = string(block.tool_use_id);
  if (callId === null) return [];
  const output = resultText(block.content, isError);
  return [
    {
      type: "call_ended",
      callId,
      isError,
      output,
      ...(output !== null && isCut(output) && { cut: true as const }),
      images: resultImages(block.content),
      fileChange: change,
      model,
      parentCallId,
      ...(background && { background: true }),
    },
  ];
}

/**
 * A subagent's run as `AgentBackend.agentRecord` takes it, `<session id>/<task id>`; null when
 * either is missing. The task id is also the `agent_id` of the subagent's messages and the name
 * of its record file.
 */
export function runOf(sessionId: unknown, agentId: unknown): string | null {
  const session = words(sessionId);
  const agent = words(agentId);
  return session === null || agent === null ? null : `${session}/${agent}`;
}

/** The calls of a subagent's message, each naming its run (`agent_id`, `sdk.d.ts` 0.3.352). */
function inRun(record: WireRecord, events: SessionEvent[]): SessionEvent[] {
  const run = runOf(record.session_id, record.agent_id);
  if (run === null) return events;
  return events.map((event) =>
    event.type === "call_started" || event.type === "call_ended" ? { ...event, run } : event,
  );
}

function assistant(memory: Memory, record: WireRecord): SessionEvent[] {
  const message = isRecord(record.message) ? record.message : {};
  if (!Array.isArray(message.content)) return [];
  const blocks = records(message.content);
  const parentCallId = parentOf(record);
  const text = wordsOf(blocks);
  if (record.error !== undefined && record.error !== null) {
    // Claude Code wrote this message itself, about a request of its own that failed: its words
    // name the failure and what to do next, and nothing else in it is a call or an answer. In
    // the recorded 529 they come in this message with no stream event of their own.
    const category = String(record.error);
    const kind = category === AUTHENTICATION_FAILED ? "authentication" : "other";
    return [{ type: "agent_error", kind, category, text, parentCallId }];
  }
  const events: SessionEvent[] = [];
  const messageId = string(message.id);
  if (
    text !== "" &&
    parentCallId === null &&
    messageId !== null &&
    unannounced(memory, messageId)
  ) {
    // Text no stream event announced is a command's own output (`Goal set: …` before a goal's
    // first inner turn, recorded: `goal.jsonl`). A subagent's is left out: no reply shows it.
    events.push({ type: "text", text });
  }
  for (const block of blocks) {
    if (block.type === "tool_use" || block.type === "server_tool_use") {
      events.push(...callStarted(memory, block, parentCallId));
    } else if (block.type === "tool_result") {
      events.push(...callEnded(block, parentCallId, block.is_error === true, null));
    } else if (block.type === "advisor_tool_result") {
      // The one server tool result read, as the Python SDK's `parse_message` keeps this one
      // alone (claude-agent-sdk 0.2.165). It carries no error flag.
      events.push(...callEnded(block, parentCallId, false, null));
    }
  }
  return inRun(record, events);
}

function hunkOf(value: unknown): DiffHunk | null {
  if (!isRecord(value)) return null;
  const oldStart = integer(value.oldStart);
  const newStart = integer(value.newStart);
  if (oldStart === null || newStart === null || !Array.isArray(value.lines)) return null;
  const lines: string[] = [];
  for (const line of value.lines) {
    if (typeof line !== "string" || !SIGNS.has(line.charAt(0))) return null;
    lines.push(line);
  }
  return { oldStart, newStart, lines };
}

function hunksOf(patch: unknown): DiffHunk[] | null {
  if (!Array.isArray(patch)) return null;
  const hunks: DiffHunk[] = [];
  for (const entry of patch) {
    const hunk = hunkOf(entry);
    if (hunk === null) return null;
    hunks.push(hunk);
  }
  return hunks;
}

/**
 * What an `Edit` or a `Write` did to a file, from `tool_use_result`: a shape the SDK types as
 * `unknown` and does not document, measured on Claude Code 2.1.283 (2026-09-27,
 * `test/fixtures/sdk/edit-write.jsonl`). Any other shape gives null, and the core shows the
 * call's generic line.
 */
export function fileChange(result: unknown): FileChange | null {
  if (!isRecord(result)) return null;
  const path = string(result.filePath);
  if (path === null) return null;
  const hunks = hunksOf(result.structuredPatch);
  if (result.type === "create") {
    const content = string(result.content);
    if (content === null) return null;
    return { path, kind: "created", hunks: hunks ?? [], content };
  }
  if (hunks === null || hunks.length === 0) return null;
  return { path, kind: "edited", hunks, content: null };
}

/**
 * The model an Agent call's agent ran on, from `resolvedModel` of the call's `tool_use_result`
 * (the SDK's `AgentOutput`, SDK 0.3.300; measured on `subagent`, `subagent-foreground` and
 * `background-forms`), whatever the main thread's: the head of an agent names it always. Null for
 * any other result and when the result names none.
 */
export function agentModel(result: unknown): string | null {
  return isRecord(result) ? words(result.resolvedModel) : null;
}

/**
 * Whether a `Bash` result says its command goes on in the background, started there or moved there
 * (`BashOutput.backgroundTaskId`, `sdk-tools.d.ts` of SDK 0.3.352; recorded: `background.jsonl`).
 */
export function backgrounded(result: unknown): boolean {
  return isRecord(result) && words(result.backgroundTaskId) !== null;
}

// Refusals. A fallback of "local" scope (a subagent, a side question, a fork) leaves the
// session's model alone; an absent scope is an older CLI's, and means the session's.
// `direction` is not read: `sdk.d.ts` 0.3.304 says "revert" and "sticky" are no longer emitted,
// so every fallback emitted is a "retry".
function refusalFallback(_memory: Memory, record: WireRecord): SessionEvent[] {
  const originalModel = words(record.original_model);
  const fallbackModel = words(record.fallback_model);
  if (originalModel === null || fallbackModel === null) return [];
  const retracted = Array.isArray(record.retracted_message_uuids)
    ? record.retracted_message_uuids.length > 0
    : false;
  const events: SessionEvent[] = [
    {
      type: "model_refused",
      text: string(record.content) ?? "",
      originalModel,
      category: words(record.api_refusal_category),
      retracted,
    },
  ];
  if (record.scope !== "local") events.push({ type: "model_changed", model: fallbackModel });
  return events;
}

function refusalNoFallback(_memory: Memory, record: WireRecord): SessionEvent[] {
  const originalModel = words(record.original_model);
  if (originalModel === null) return [];
  return [
    {
      type: "model_refused",
      text: string(record.content) ?? "",
      originalModel,
      category: words(record.api_refusal_category),
      retracted: false,
    },
  ];
}

function user(memory: Memory, record: WireRecord): SessionEvent[] {
  const promptId = string(record.uuid);
  if (promptId !== null && memory.sent.has(promptId)) {
    // The replay of a prompt this session sent (`replay-user-messages`): it shows nothing. A
    // uuid that names no prompt of ours (a resumed session's, a command's output) is none.
    return [{ type: "prompt_taken", promptId }];
  }
  // A background subagent hands its report back as a message from a peer that names its task
  // (`SDKMessageOrigin`, kind `peer`, `senderTaskId`), and the agent answers it in a turn of
  // its own: measured 2026-10-10 on Claude Code 2.1.294 and 2.1.296 with the owner's setting
  // sources loaded (`test/fixtures/sdk/subagent-handback.jsonl`). A peer with no task of this
  // session (another session's message) says nothing about a task's report.
  const origin = isRecord(record.origin) ? record.origin : {};
  const sender = origin.kind === "peer" ? string(origin.senderTaskId) : null;
  if (sender !== null) {
    const started: SessionEvent = { type: "report_started", taskId: sender };
    // The subagent's report reaches the parent the same way as a message sent while it runs
    // (recorded 2026-11-01 on 2.1.316, `subagent-message-{bypass,auto}.jsonl`) and is told by
    // `origin.handback`, which `sdk.d.ts` 0.3.316 does not declare: measured on 2.1.296
    // (`subagent-handback.jsonl`) and 2.1.316 (`subagent-message-auto.jsonl`). The pinned SDK's
    // bundled CLI is the only one that runs, and probe claim P41 fails a release that drops it. `name` is the subagent's type, the terminal's `@name`.
    const from = words(origin.name);
    const text = words(origin.body);
    if (origin.handback === true || from === null || text === null) return [started];
    return [started, { type: "subagent_message", from, text }];
  }
  // Another of the owner's sessions wrote (`SendMessage`): the record is replayed, its envelope
  // stripped into `body`, for a turn it opens from idle and inside a running one (recorded
  // 2026-10-28, `peer-message.jsonl`, `peer-message-in-turn.jsonl`). A record whose wire is not
  // one envelope has no `body`: nothing shows. Told apart from a subagent of this session by the
  // absence of `senderTaskId` alone, which `sdk.d.ts` 0.3.312 promises only for a background
  // subagent; no recording holds another in-process sender.
  const body = origin.kind === "peer" ? string(origin.body) : null;
  if (body !== null) return [{ type: "peer_message", text: body }];
  // A task's notification folded into the running turn is replayed with the run it reports
  // (recorded 2026-10-15, `task-end-in-turn-folded`); one a turn of its own reports is not
  // (`task-end-in-turn-unfolded`), nor is a Monitor's line, which names no run.
  const runId = origin.kind === "task-notification" ? string(origin.runId) : null;
  const folded = runId === null ? undefined : memory.runs.get(runId);
  if (runId !== null && folded !== undefined) {
    memory.runs.delete(runId);
    return [{ type: "notification_folded", taskId: folded }];
  }
  const message = isRecord(record.message) ? record.message : {};
  if (!Array.isArray(message.content)) return [];
  const blocks = records(message.content);
  const parentCallId = parentOf(record);
  // One `tool_use_result` per message: it belongs to a result only when it is alone.
  const results = blocks.filter((block) => block.type === "tool_result");
  const change = results.length === 1 ? fileChange(record.tool_use_result) : null;
  const model = results.length === 1 ? agentModel(record.tool_use_result) : null;
  const background = results.length === 1 && backgrounded(record.tool_use_result);
  const events: SessionEvent[] = [];
  for (const block of blocks) {
    if (block.type === "tool_use") events.push(...callStarted(memory, block, parentCallId));
    else if (block.type === "tool_result") {
      const isError = block.is_error === true;
      events.push(...callEnded(block, parentCallId, isError, change, model, background));
    }
  }
  return inRun(record, events);
}

// System records.

function init(memory: Memory, record: WireRecord): SessionEvent[] {
  memory.servers = records(record.mcp_servers).flatMap((server) => string(server.name) ?? []);
  return [
    {
      type: "session_started",
      sessionId: string(record.session_id),
      agentVersion: string(record.claude_code_version),
    },
  ];
}

function status(memory: Memory, record: WireRecord): SessionEvent[] {
  const events: SessionEvent[] = [];
  // Claude Code reports the permission mode after a change (measured after each
  // `set_permission_mode`).
  const mode = string(record.permissionMode);
  if (mode !== null) events.push({ type: "mode_changed", mode });
  // A compaction opens with `status` `compacting` and ends 14 to 37 seconds later in the
  // recordings (2026-10-08, CLI 2.1.292) with a `status` record that carries `compact_result`.
  // The record that reports a permission mode carries neither, so one that arrives meanwhile
  // ends nothing.
  const reported = record.status ?? null;
  const compacting =
    reported === "compacting" ||
    (memory.compacting && reported === null && !Object.hasOwn(record, "compact_result"));
  if (compacting !== memory.compacting) {
    memory.compacting = compacting;
    events.push(compacting ? { type: "compaction_started" } : { type: "compaction_ended" });
  }
  return events;
}

// `running` comes 0.5 seconds after a prompt and 0.07 seconds after the notification of a
// background command, about a second before the turn's `message_start`; `idle` right after a
// turn's result, an interrupted one too, and only after the report of a background subagent,
// with none in between (recorded 2026-10-14, CLI 2.1.296: `session-state-shell`,
// `session-state-agent`, `session-state-approval`).
const AGENT_STATES: ReadonlyMap<string, AgentState> = new Map([
  ["running", "working"],
  ["requires_action", "waiting"],
  ["idle", "idle"],
]);

function sessionState(_memory: Memory, record: WireRecord): SessionEvent[] {
  const state = AGENT_STATES.get(string(record.state) ?? "");
  return state === undefined ? [] : [{ type: "state_changed", state }];
}

/** The SDK's level of live background tasks. An `ambient` entry is no activity (sdk.d.ts 0.3.351). */
function tasksLive(_memory: Memory, record: WireRecord): SessionEvent[] {
  if (!Array.isArray(record.tasks)) return [];
  const taskIds = records(record.tasks).flatMap((task) => {
    const taskId = string(task.task_id);
    return taskId === null || task.ambient === true ? [] : [taskId];
  });
  return [{ type: "tasks_live", taskIds }];
}

/** The agent's guess at the next prompt; one with no text shows nothing. */
function promptSuggestion(_memory: Memory, record: WireRecord): SessionEvent[] {
  const text = strip(string(record.suggestion) ?? "");
  return text === "" ? [] : [{ type: "next_prompt", text }];
}

function compactBoundary(_memory: Memory, record: WireRecord): SessionEvent[] {
  const metadata = isRecord(record.compact_metadata) ? record.compact_metadata : {};
  return [
    {
      type: "compacted",
      tokensBefore: integer(metadata.pre_tokens),
      tokensAfter: integer(metadata.post_tokens),
    },
  ];
}

/** The effort the call asked for, taken once: a call that never ends leaves nothing behind. */
function effortOf(memory: Memory, call: string | null): string | null {
  if (call === null) return null;
  const effort = memory.efforts.get(call) ?? null;
  memory.efforts.delete(call);
  return effort;
}

function taskStarted(memory: Memory, record: WireRecord): SessionEvent[] {
  const taskId = string(record.task_id);
  const description = string(record.description);
  if (taskId === null || description === null) return [];
  // Absent for a task this process did not register (`SDKTaskStartedMessage.run_id`).
  const runId = string(record.run_id);
  if (runId !== null) {
    memory.runs.set(runId, taskId);
    for (const kept of memory.runs.keys()) {
      if (memory.runs.size <= RUNS_KEPT) break;
      memory.runs.delete(kept);
    }
  }
  const taskType = words(record.task_type);
  const call = words(record.tool_use_id);
  // A subagent the call waits for (a skill run in a fork) ends with no words of its own: its
  // summary is the command it ran (`skill-fork-command`).
  if (TASK_KINDS.get(taskType ?? "") === "subagent" && record.is_backgrounded === true) {
    memory.agents.add(taskId);
    for (const kept of memory.agents) {
      if (memory.agents.size <= RUNS_KEPT) break;
      memory.agents.delete(kept);
    }
  }
  const kind = TASK_KINDS.get(taskType ?? "") ?? "other";
  const run = kind === "subagent" ? runOf(record.session_id, taskId) : null;
  return [
    {
      type: "task_started",
      taskId,
      ...(run !== null && { run }),
      kind,
      taskType,
      description,
      callId: call,
      agentType: words(record.subagent_type),
      effort: effortOf(memory, call),
      background: typeof record.is_backgrounded === "boolean" ? record.is_backgrounded : null,
      parentTaskId: words(record.parent_task_id),
    },
  ];
}

function taskProgress(_memory: Memory, record: WireRecord): SessionEvent[] {
  const taskId = string(record.task_id);
  const description = string(record.description);
  if (taskId === null || description === null) return [];
  return [{ type: "task_progress", taskId, description, callId: words(record.tool_use_id) }];
}

function taskUpdated(_memory: Memory, record: WireRecord): SessionEvent[] {
  // Terminal task completion sometimes arrives only as a `task_updated` patch, with no
  // notification (Python SDK, `parse_message`): the status is the patch's, when it has one.
  const patch = isRecord(record.patch) ? record.patch : {};
  const reported = string(patch.status);
  return [
    {
      type: "task_updated",
      taskId: string(record.task_id) ?? "",
      status:
        reported !== null && TERMINAL_TASK_STATUSES.has(reported) ? outcomeOf(reported) : null,
      terminal: reported !== null && TERMINAL_TASK_STATUSES.has(reported),
    },
  ];
}

function taskNotification(memory: Memory, record: WireRecord): SessionEvent[] {
  const taskId = string(record.task_id);
  const reported = string(record.status);
  const summary = string(record.summary);
  if (taskId === null || reported === null || summary === null) return [];
  const usage = isRecord(record.usage) ? record.usage : {};
  // The replay of a folded notification names the run, which the task's start recorded: a task
  // whose run this process never saw cannot be named (`SDKTaskStartedMessage.run_id`). Nor can a
  // stopped one, which gets no notification of its own (`SDKMessageOrigin.runId`): a Monitor
  // past its deadline reaches the turn as one of its lines, with no run (recorded 2026-10-20,
  // `monitor-expired-in-turn`), and no stopped task of the other recordings
  // (`interrupt`, `stop-close-resume`, `background-forms`) has its end replayed with its run.
  const runId = string(record.run_id);
  // A subagent's words: with a hand-back (auto mode, `SubagentHandback`), the report apart from
  // the summary, which is then a note for Claude ("This agent's report was delivered to you as a
  // message ..."); with none (bypass), the summary itself. A run that did not complete gives no
  // report: its summary is an error or the task's description, and a hand-back of it stays in its
  // record, not in the thread. `handback_report` is not
  // in `sdk.d.ts` 0.3.309: measured in `subagent-handback` (2.1.296) and on 2.1.309 on
  // 2026-10-24, in both modes. A task this process did not see start is no known subagent.
  // A hand-back with no text says nothing: its summary is still the note, never the words.
  const handBack = isRecord(record.handback_report) ? record.handback_report : null;
  const handedBack = handBack === null ? null : words(handBack.text);
  const status = outcomeOf(reported);
  const said = handBack === null ? words(summary) : handedBack;
  const own = status === "completed" ? said : null;
  const report = memory.agents.has(taskId) ? own : null;
  return [
    {
      type: "task_ended",
      taskId,
      status,
      summary,
      durationMs: number(usage.duration_ms),
      calls: integer(usage.tool_uses),
      callId: words(record.tool_use_id),
      report,
      reportSent: report !== null && handedBack !== null,
      foldNamed: reported !== "stopped" && runId !== null && memory.runs.has(runId),
    },
  ];
}

// The rest.

function rateLimit(): SessionEvent[] {
  return [{ type: "limits_changed" }];
}

function tokensOf(usage: unknown): Record<string, ModelTokens> {
  const tokens: Record<string, ModelTokens> = {};
  if (!isRecord(usage)) return tokens;
  for (const [model, counts] of Object.entries(usage)) {
    if (!isRecord(counts)) continue;
    // A count a model does not report (no cache, say) counts as none.
    tokens[model] = {
      input: number(counts.inputTokens) ?? 0,
      output: number(counts.outputTokens) ?? 0,
      cacheRead: number(counts.cacheReadInputTokens) ?? 0,
      cacheCreation: number(counts.cacheCreationInputTokens) ?? 0,
    };
  }
  return tokens;
}

/**
 * The uuids of the prompts a result answered: `user_message_uuids`, else `user_message_uuid`
 * (`sdk.d.ts` 0.3.321: the list is absent from older producers, and the one uuid names only the
 * last prompt of several the turn ran together). Measured on 2.1.321 (2026-11-10): a prompt's
 * turn, a command's (`/compact`) and one an interrupt cut before its first step echo the prompt's
 * uuid; a scheduled job's run echoes none.
 */
function answersOf(record: WireRecord): string[] {
  const list = strings(record.user_message_uuids);
  if (list.length > 0) return list;
  const one = string(record.user_message_uuid);
  return one === null ? [] : [one];
}

function endingOf(record: WireRecord): TurnEnding {
  const reason = string(record.terminal_reason);
  if (reason !== null && INTERRUPTED.has(reason)) return "interrupted";
  return record.is_error === true ? "error" : "done";
}

// The outputs of `/effort` and `/model`, measured on Claude Code 2.1.280 (2026-09-23) and 2.1.301
// (2026-10-16); the "with X effort" form is the one ccstatusline reads from transcripts.
const EFFORT_OUTPUT = /^(?:Set effort level to|Effort level set to) ([a-z0-9-]+)/i;
const MODEL_OUTPUT = /^Set model to\b(?:.*? with ([a-z0-9-]+) effort)?/is;

/**
 * The effort a result's command set. `/effort` and `/model` run no Stop hook (2.1.280) and no
 * message carries the level, so it is read from the output, and only from the result that names
 * the command in `local_command`: the text of any other turn is the model's. The result of a
 * command that changed nothing (a failure, a read) gives no event; a model change that names no
 * effort gives a null level.
 */
export function effortChanged(record: WireRecord): SessionEvent[] {
  const command = string(record.local_command);
  const output = strip(string(record.result) ?? "");
  if (command === "effort") {
    const set = EFFORT_OUTPUT.exec(output);
    return set ? [{ type: "effort_changed", level: (set[1] as string).toLowerCase() }] : [];
  }
  if (command === "model") {
    const set = MODEL_OUTPUT.exec(output);
    return set ? [{ type: "effort_changed", level: set[1]?.toLowerCase() ?? null }] : [];
  }
  return [];
}

function result(memory: Memory, record: WireRecord): SessionEvent[] {
  // The stream's memory is a turn's: an interrupted stream has no `message_stop`, and the next
  // turn must not read as still inside it.
  memory.streamed.clear();
  memory.open = false;
  memory.preparing = null;
  memory.unnamed = false;
  memory.compacting = false;
  // Claude Code started the turn itself (a task notification, say) when the origin names
  // anything but the owner: none or `human` is the owner's own prompt. A scheduled run's result
  // carries no origin; its start said it was a wakeup, and it names no prompt unless it took one
  // in, which keeps it the owner's.
  const origin = isRecord(record.origin) ? string(record.origin.kind) : null;
  const answers = answersOf(record);
  const woken = memory.woken !== null && !answers.some((id) => memory.sent.has(id));
  return [
    ...effortChanged(record),
    {
      type: "turn_ended",
      sessionId: words(record.session_id),
      startedBy: (origin === null || origin === "human") && !woken ? "owner" : "agent",
      finalText: string(record.result),
      ending: endingOf(record),
      // 0 for the turn a task's notification gets once its report was already handed back.
      steps: typeof record.num_turns === "number" ? record.num_turns : null,
      answers,
      tokens: tokensOf(record.modelUsage),
      cost: costOf(record),
      ...credentialEnd(record),
    },
  ];
}

/**
 * The end of the login's refresh chain (`credential_expires_at`, `sdk.d.ts` 0.3.346), as the
 * field of a turn's end. A date counts only when ISO 8601 with a zone reads as a safe integer of
 * 1970 or later: `T25:00:00Z` matches the pattern and parses to NaN, which JSON writes as null
 * and the profile's codec refuses, and a date before 1970 is one the codec would refuse too.
 */
function credentialEnd(record: WireRecord): { credentialEndsAt?: number } {
  const date = string(record.credential_expires_at);
  if (date === null || !ISO_WITH_ZONE.test(date)) return {};
  const at = Date.parse(date);
  return Number.isSafeInteger(at) && at >= 0 ? { credentialEndsAt: at } : {};
}

/**
 * The session's running estimate, `total_cost_usd` (`sdk.d.ts` 0.3.330: "an estimate, not a
 * billing statement"). A result that carries a `startup_failure_reason`, or that ends in an error
 * with a total of 0, may carry zeroed values (`:6275`), and a 0 would replace the running total
 * the core keeps: null for both.
 */
function costOf(record: WireRecord): number | null {
  const cost = number(record.total_cost_usd);
  if (cost === null || string(record.startup_failure_reason) !== null) return null;
  return record.is_error === true && cost === 0 ? null : cost;
}

/**
 * Each command Claude Code starts says whether it is a wakeup it ran by itself: a scheduled
 * task's run carries `wakeup_source` (`schedule_wakeup` for a CronCreate job), a prompt none
 * (recorded 2026-11-13, Claude Code 2.1.322, `scheduled-run.jsonl`; the record is in no
 * declaration of `sdk.d.ts`, whose declared markers of a scheduled run never arrive). A wakeup's
 * start says so as an event, before the run's first record. Every start overwrites what the last
 * one said, and the wakeup's own end forgets it: not its result, which may come after the start
 * of the next command. The other states give no event.
 */
function commandLifecycle(memory: Memory, record: WireRecord): SessionEvent[] {
  const id = string(record.command_uuid);
  if (record.state === "started") {
    const woken = (string(record.wakeup_source) ?? "") !== "";
    memory.woken = woken ? id : null;
    return woken ? [{ type: "scheduled_run_started" }] : [];
  }
  if ((record.state === "completed" || record.state === "cancelled") && id === memory.woken) {
    memory.woken = null;
  }
  return [];
}

const HANDLERS = {
  assistant,
  command_lifecycle: commandLifecycle,
  prompt_suggestion: promptSuggestion,
  rate_limit_event: rateLimit,
  result,
  "stream_event:content_block_delta": contentBlockDelta,
  "stream_event:content_block_start": contentBlockStart,
  "stream_event:message_start": messageStart,
  "stream_event:message_stop": messageStop,
  "system:background_tasks_changed": tasksLive,
  "system:compact_boundary": compactBoundary,
  "system:init": init,
  "system:model_refusal_fallback": refusalFallback,
  "system:model_refusal_no_fallback": refusalNoFallback,
  "system:session_state_changed": sessionState,
  "system:status": status,
  "system:task_notification": taskNotification,
  "system:task_progress": taskProgress,
  "system:task_started": taskStarted,
  "system:task_updated": taskUpdated,
  user,
} as const satisfies Record<string, Handler>;

/** The kinds of record that can give an event. */
export const TRANSLATED_KINDS: readonly string[] = Object.keys(HANDLERS);

/**
 * The recorded kinds that give no event: nothing in the reply depends on them. A kind in neither
 * list is new, and `test/agent/claude/translate.test.ts` fails on the
 * recording that carries it.
 */
export const UNREAD_KINDS: readonly string[] = [
  // `/clear`: the new session id comes with the `init` that follows.
  "conversation_reset",
  // The end of a content block and a message's stop reason: neither shows anything.
  "stream_event:content_block_stop",
  "stream_event:message_delta",
  // A request being retried: the message about the failure follows when the retries run out.
  "system:api_retry",
  // The CLI's report, as it exits, of a write the disk refused: `ClaudeSession.close` reads it.
  "system:session_writes_lost",
  // The terminal's toast that points to its own detail (`Stop hook error occurred · ctrl+o to
  // see`, recorded 2026-10-27): the reply says that detail, from the transcript.
  "system:notification",
  // A hook starting (`SessionStart:resume`, recorded 2026-10-29): its output reaches the model, and
  // nothing of it is for the owner.
  "system:hook_started",
  // A hook's answer (`SessionStart:startup`, recorded 2026-11-24, `read-image.jsonl`): the same.
  "system:hook_response",
  "system:thinking_tokens",
  // A subagent's heartbeat while its call runs.
  "tool_progress",
];

function handlerOf(kind: string | null): Handler | null {
  return kind !== null && Object.hasOwn(HANDLERS, kind)
    ? HANDLERS[kind as keyof typeof HANDLERS]
    : null;
}

/**
 * One session's translator, as a class: it has two entry points over one memory (`translate`
 * for what arrives, `promptSent` for what leaves), and the session wrapper holds exactly one
 * for as long as its process lives.
 */
export class Translator {
  readonly #memory: Memory = {
    sent: new Set(),
    efforts: new Map(),
    streamed: new Set(),
    open: false,
    preparing: null,
    unnamed: false,
    compacting: false,
    runs: new Map(),
    agents: new Set(),
    called: new Set(),
    seen: new Set(),
    woken: null,
    servers: [],
  };

  /** The daemon is sending a prompt under `promptId`: its replay will be `prompt_taken`. */
  promptSent(promptId: string): void {
    this.#memory.sent.add(promptId);
  }

  /**
   * The events one record gives, in the order the reply acts on them. A record of a kind the
   * daemon does not read, or of none it knows, gives none.
   */
  translate(record: unknown): SessionEvent[] {
    const handler = handlerOf(kindOf(record));
    const events = handler !== null && isRecord(record) ? handler(this.#memory, record) : [];
    for (const event of events) {
      if (event.type === "call_started") {
        this.#memory.called.add(event.callId);
        this.#memory.seen.add(event.callId);
        for (const kept of this.#memory.seen) {
          if (this.#memory.seen.size <= RUNS_KEPT) break;
          this.#memory.seen.delete(kept);
        }
      } else if (event.type === "call_ended") {
        this.#memory.called.delete(event.callId);
        this.#memory.efforts.delete(event.callId);
      }
    }
    return events;
  }

  /** The names of the MCP servers the last `init` listed. */
  get servers(): readonly string[] {
    return this.#memory.servers;
  }

  /** The terminal's words for a call to `toolName`, or null (`mcpVerb`), by the servers of the last `init`. */
  verbOf(toolName: string): string | null {
    return mcpVerb(toolName, this.#memory.servers);
  }

  /** Whether a `call_started` of `callId` has been emitted and its `call_ended` has not. */
  started(callId: string): boolean {
    return this.#memory.called.has(callId);
  }

  /** Whether a `call_started` of `callId` has been emitted, its `call_ended` too or not. */
  known(callId: string): boolean {
    return this.#memory.seen.has(callId);
  }
}
