/**
 * A session's goal (`/goal`) and its stop hooks, read off the entries of its transcript
 * (`transcript.ts`).
 *
 * The query's stream says when a goal is set (the command's `Goal set:` text) and when a check
 * fails (a `Stop hook feedback` user record), never when one is achieved or cleared, and
 * `active_goal`, which `sdk.d.ts` declares, never reaches it (measured 2026-10-20, SDK 0.3.304,
 * and 2026-10-29, SDK 0.3.312). The terminal reads a `goal_status` attachment for each change,
 * which only the transcript holds. Its format is not documented: the shape below was read off
 * real entries, recorded in `test/fixtures/sdk/goal-lifecycle-store.json` (as a session store
 * received them, which mirrors the transcript line for line).
 *
 * The transcript also carries the one account of what the owner's stop hooks said at a turn's
 * end, which the terminal draws from it: the `stop_hook_summary` entry. The stream says at most a
 * refusal's words (a `Stop hook feedback` user record), never how many hooks ran, an added context
 * or why a hook stopped the session (measured 2026-10-27, SDK 0.3.310,
 * `test/fixtures/sdk/stop-hook-block-store.json`). With `includeHookEvents` it reports each
 * command hook, never a goal's own prompt hook, so it cannot count them (measured 2026-10-29).
 *
 * Every other hook outcome is an `attachment` entry too, with the id of the call it ran for
 * (`hook_non_blocking_error`, and `hook_blocking_error` for a PostToolUse hook that exits 2), which
 * the stream's own hook events never name (measured 2026-12-19, Claude Code 2.1.352, on persisted
 * sessions, `test/fixtures/sdk/hook-failures-store.json`).
 */

import { isRecord } from "../../values.ts";
import type { GoalChange, SavedMessage, SessionEvent } from "../seam.ts";
import { integer, string, words } from "./wire.ts";

/**
 * The command, without the slash, that drops a session's goal: it answers `Goal cleared:
 * <condition>`, or `No goal set` (measured 2026-10-20, Claude Code 2.1.304).
 */
export const GOAL_CLEAR = "goal clear";

/**
 * A `goal_status` attachment as a change, or null for any other entry. `sentinel` marks the
 * entries of the command: the goal set (`met` false) and the goal cleared (`met` true). Without
 * it, `met` false is a check that failed and `met` true the goal achieved, with its counts.
 */
export function goalChange(entry: unknown): GoalChange | null {
  if (!isRecord(entry) || entry.type !== "attachment" || !isRecord(entry.attachment)) return null;
  const status = entry.attachment;
  const condition = words(status.condition);
  if (status.type !== "goal_status" || condition === null || typeof status.met !== "boolean") {
    return null;
  }
  if (status.sentinel === true) return { state: status.met ? "cleared" : "set", condition };
  if (!status.met) return { state: "not_met", condition };
  return {
    state: "achieved",
    condition,
    turns: integer(status.iterations),
    durationMs: integer(status.durationMs),
    tokens: integer(status.tokens),
  };
}

/** The strings of `value` that say something, when it is a list; `[]` otherwise. */
function sayings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(words).filter((said) => said !== null) : [];
}

/**
 * A `stop_hook_summary` entry as the event, or null for any other entry and for a summary that
 * says nothing. Claude Code writes one after every Stop with output, a goal's check included, with
 * no error, no added context and nothing stopped (measured 2026-10-27 on real transcripts): the
 * terminal draws a summary only with one of the three, and so does this. The count leaves out the
 * daemon's own Stop callback, which a terminal session does not run and the entry lists as
 * `callback`.
 */
export function stopHookSummary(entry: unknown): SessionEvent | null {
  if (!isRecord(entry) || entry.type !== "system" || entry.subtype !== "stop_hook_summary") {
    return null;
  }
  const count = integer(entry.hookCount);
  const errors = sayings(entry.hookErrors);
  const context = sayings(entry.hookAdditionalContext);
  const stopped = entry.preventedContinuation === true;
  if (count === null || (errors.length === 0 && context.length === 0 && !stopped)) return null;
  const callbacks = Array.isArray(entry.hookInfos)
    ? entry.hookInfos.filter((info) => isRecord(info) && info.command === "callback").length
    : 0;
  return {
    type: "stop_hooks_ran",
    hooks: Math.max(count - callbacks, 0),
    stopReason: stopped ? words(entry.stopReason) : null,
    errors,
    context,
  };
}

type HookFailed = Extract<SessionEvent, { type: "hook_failed" }>;

// What a non-blocking failure's stderr opens with (recorded 2.1.352): the owner's words follow.
const NON_BLOCKING = "Failed with non-blocking status code: ";
// A hook that said nothing: the exit code is all there is to say (a blocking record names none, and blocking is 2).
const NO_OUTPUT = (code: number) => `No output (exit code ${code})`;
// A PreToolUse hook that exits 2 writes no record; its call's failed result says it (recorded in the stream, 2.1.352).
const PRE_TOOL_BLOCKED = /^(PreToolUse:\S+) hook error: \[[\s\S]*?\]: ([\s\S]*)$/;

/** The failure of `hook` with everything it `said`, the line being the last that says something. */
function failure(hook: string, callId: string | null, said: string, code: number): HookFailed {
  const text = said.trim() === "" ? NO_OUTPUT(code) : said.trimEnd();
  const line = text.split(/\r?\n/).findLast((each) => each.trim() !== "") ?? text;
  return { type: "hook_failed", hook, callId, line: line.trim(), text };
}

/**
 * A `hook_non_blocking_error` or `hook_blocking_error` attachment as the failure it records, or
 * null for any other entry. A Stop hook's is left to its summary (`stopHookSummary`), which says
 * an exit 1 once.
 */
function hookFailure(entry: unknown): HookFailed | null {
  if (!isRecord(entry) || entry.type !== "attachment" || !isRecord(entry.attachment)) return null;
  const record = entry.attachment;
  const hook = words(record.hookName);
  if (hook === null || record.hookEvent === "Stop") return null;
  const call = words(record.toolUseID);
  if (record.type === "hook_non_blocking_error") {
    const stderr = string(record.stderr);
    if (stderr === null) return null;
    const said = stderr.startsWith(NON_BLOCKING) ? stderr.slice(NON_BLOCKING.length) : stderr;
    return failure(hook, call, said, integer(record.exitCode) ?? 1);
  }
  if (record.type !== "hook_blocking_error" || !isRecord(record.blockingError)) return null;
  // The words are `[<command>]: <stderr>`.
  const raw = string(record.blockingError.blockingError);
  const command = string(record.blockingError.command);
  if (raw === null) return null;
  const lead = `[${command}]: `;
  return failure(
    hook,
    call,
    command !== null && raw.startsWith(lead) ? raw.slice(lead.length) : raw,
    2,
  );
}

/** The PreToolUse hooks that blocked the calls whose failed results `entry` holds (an agent's file). */
function blockedCalls(entry: unknown): HookFailed[] {
  if (!isRecord(entry) || entry.type !== "user" || !isRecord(entry.message)) return [];
  const content = entry.message.content;
  if (!Array.isArray(content)) return [];
  const blocked: HookFailed[] = [];
  for (const block of content) {
    if (!isRecord(block) || block.type !== "tool_result" || block.is_error !== true) continue;
    const call = words(block.tool_use_id);
    const said = typeof block.content === "string" ? PRE_TOOL_BLOCKED.exec(block.content) : null;
    if (call !== null && said?.[1] !== undefined && said[2] !== undefined)
      blocked.push(failure(said[1], call, said[2], 2));
  }
  return blocked;
}

/**
 * A user or assistant entry of the conversation as the message it saves, or null for any other
 * entry. Each carries its `uuid` and an ISO `timestamp`, as on disk (read off the entries of
 * `test/fixtures/sdk/message-store.json`, recorded 2026-10-27, SDK 0.3.310).
 */
export function savedMessage(entry: unknown): SavedMessage | null {
  if (!isRecord(entry) || (entry.type !== "user" && entry.type !== "assistant")) return null;
  if (typeof entry.uuid !== "string" || typeof entry.timestamp !== "string") return null;
  const at = Date.parse(entry.timestamp);
  return Number.isNaN(at) ? null : { id: entry.uuid, at };
}

/**
 * The events of entries the session's process wrote to its main transcript, in order: each goal
 * change, each account of the stop hooks and each hook that failed, then the last message among them (what `turnsAfter`
 * reads after), when there is one.
 */
export function transcriptEvents(entries: readonly unknown[]): SessionEvent[] {
  const events: SessionEvent[] = [];
  let saved: SavedMessage | null = null;
  for (const entry of entries) {
    const goal = goalChange(entry);
    if (goal !== null) events.push({ type: "goal_changed", goal });
    const hooks = stopHookSummary(entry);
    if (hooks !== null) events.push(hooks);
    const failed = hookFailure(entry);
    if (failed !== null) events.push(failed);
    saved = savedMessage(entry) ?? saved;
  }
  if (saved !== null) events.push({ type: "message_saved", message: saved });
  return events;
}

/**
 * The hook failures of the entries a subagent wrote to its own file, in order. Its entries are its
 * own conversation's, never the session's goal or messages, so nothing else is read; a PreToolUse
 * hook that exited 2 is told by its call's failed result, since it leaves no record of its own.
 */
export function hookEvents(entries: readonly unknown[]): SessionEvent[] {
  return entries.flatMap((entry) => {
    const failed = hookFailure(entry);
    return failed === null ? blockedCalls(entry) : [failed];
  });
}
