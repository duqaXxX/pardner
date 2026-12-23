/**
 * The content of a call's line: its title, what its start and its end put on it, and the words it
 * folds by. A reply's lines (`TurnRenderer`) and the steps of an agent's view (`recordedLine`)
 * are both built here, so that titles, fold words and cuts are written once.
 */
import type { FileChange, RecordEntry } from "../../agent/seam.ts";
import type { Preview, StepKind, TaskStatus, TaskUpdate } from "../../chat/seam.ts";
import { blank } from "../../text.ts";
import { TASK_WORDS } from "../sessions/constants.ts";
import * as texts from "../texts.ts";
import { type Detail, detailOutput, type Previews } from "./previews.ts";
import { oneLine, STOPPED, splitLines, TITLE_LIMIT } from "./words.ts";

export const OUTPUT_LIMIT = 200;
/** The longest first line of a failed command's result that is its exit code, so that the last line joins it. */
const FAILURE_HEAD_LIMIT = 40;

type FoldWords = NonNullable<TaskUpdate["fold"]>;

// The words of a kind for a tool the module words nothing for; any other reads `Called {n} tool(s)`.
const KIND_FOLDS: Readonly<Partial<Record<StepKind, FoldWords>>> = {
  skill: texts.SKILLS_USED,
  agent: texts.AGENTS_STARTED,
  write: texts.FILES_WRITTEN,
};

/** A line of `id` with every field at its empty value but those `fields` give. */
export function line(
  id: string,
  title: string,
  status: TaskStatus,
  fields: Partial<TaskUpdate> = {},
): TaskUpdate {
  return {
    id,
    title,
    status,
    details: null,
    output: null,
    name: "",
    task: false,
    message: false,
    agent: null,
    calls: 0,
    preview: null,
    folded: null,
    startedAt: null,
    ...fields,
  };
}

/** `Name: first non-empty string argument`, whatever the tool; `verb`, the agent's words for it, stands for the name. */
export function taskTitle(
  name: string,
  input: Readonly<Record<string, unknown>>,
  verb = name,
): string {
  for (const value of Object.values(input)) {
    if (typeof value === "string" && !blank(value)) {
      return oneLine(`${verb}: ${value}`, TITLE_LIMIT);
    }
  }
  return verb;
}

/** A result's text as a line of its call: its first line that says something, or null. */
export function resultSummary(output: string | null): string | null {
  if (output === null) return null;
  const first = splitLines(output).find((text) => !blank(text)) ?? "";
  return oneLine(first, OUTPUT_LIMIT) || null;
}

/**
 * A failed command's result as its line says it: the first line, which holds the exit code, then the last line it printed, where the
 * error usually is. A result of one line, or whose first line is longer than an exit code's (a refusal's sentence), is its first line.
 */
export function failureSummary(output: string | null): string | null {
  if (output === null) return null;
  const said = splitLines(output).filter((text) => !blank(text));
  const first = said[0];
  const last = said.at(-1);
  if (first === undefined || last === undefined || said.length < 2) return resultSummary(output);
  const head = oneLine(first, OUTPUT_LIMIT);
  if (Array.from(head).length > FAILURE_HEAD_LIMIT) return resultSummary(output);
  return `${head} · ${oneLine(last, OUTPUT_LIMIT - Array.from(head).length - 3)}`;
}

/** A line's `detail` field with `output` added to what it holds, or no field when it holds nothing. */
export function detailed(detail: Detail | undefined, output: string | null): Partial<TaskUpdate> {
  if (output !== null) return { detail: { ...detail, output } };
  return detail === undefined ? {} : { detail };
}

/** What a call's start puts on its line: its title, the file it names and the input its step keeps. */
export function callStart(
  previews: Previews,
  call: {
    readonly toolName: string;
    readonly input: Readonly<Record<string, unknown>>;
    readonly verb?: string;
  },
): { readonly title: string; readonly fields: Partial<TaskUpdate> } {
  const title =
    previews.described(call.toolName, call.input) ??
    taskTitle(call.toolName, call.input, call.verb);
  const file = previews.file(call.toolName, call.input);
  const input = previews.detailInput(call.toolName, call.input);
  return {
    title,
    fields: {
      ...(file !== null && { path: file }),
      ...(input !== null && { detail: input }),
    },
  };
}

/** What a call's result says of it, as a `call_ended` or a record holds it. */
export interface CallResult {
  readonly isError: boolean;
  readonly output: string | null;
  readonly fileChange: FileChange | null;
}

/**
 * What a call's step keeps of its end: the result as far as its kind keeps one, `Stopped` for a
 * call the owner's stop cut, as the line says it (`saidOutput`); null when it keeps nothing.
 */
export function keptResult(
  previews: Previews,
  tool: string,
  result: CallResult,
  stopped: boolean,
): string | null {
  const keeps = previews.keepsResult(tool);
  if (keeps === "none" || (keeps === "failure" && !result.isError)) return null;
  if (result.isError && stopped) return STOPPED;
  return detailOutput(result.output, result.isError);
}

/** What a call's line says of its end: the agent's words, but not its rejection of a call the owner's stop cut. */
export function saidOutput(result: CallResult, command: boolean, stopped: boolean): string | null {
  if (result.isError && stopped) return STOPPED;
  return result.isError && command ? failureSummary(result.output) : resultSummary(result.output);
}

/**
 * What a call's end puts on its line: its status, its words and its preview, and the detail of a
 * call with no preview. `detail` is what the line held of it, `command` says its failure reads
 * with its last line, `background` that its result is a launch text no step keeps, `stopped` that
 * the owner's stop cut it, `answer` a preview made before the result came.
 */
export function endedCall(
  previews: Previews,
  tool: string,
  detail: Detail | undefined,
  result: CallResult,
  end: {
    readonly cwd: string | null;
    readonly command: boolean;
    readonly background: boolean;
    readonly stopped: boolean;
    readonly answer: Preview | null;
  },
): Partial<TaskUpdate> {
  const shown = result.isError
    ? null
    : (end.answer ?? previews.preview(tool, result.fileChange, end.cwd));
  return {
    // A preview is its call's detail, and a record is no step.
    ...(shown === null &&
      detailed(detail, end.background ? null : keptResult(previews, tool, result, end.stopped))),
    status: result.isError ? "error" : "complete",
    output: saidOutput(result, end.command, end.stopped),
    preview: shown,
  };
}

/**
 * `entry` with the words and the kind its step folds by: those it carries, else the module's
 * words for its tool, else the daemon's for its kind, else `Called {n} tool(s)`; data to the
 * chat, which words nothing itself and folds a finished line alone. An open line carries them
 * too: a chat draws it by its kind, and a line closed from what was written (a restart) still
 * folds. A question's record is no step, and a line of no tool (a compaction's, a hook's card)
 * has only what it carries.
 */
export function worded(previews: Previews, entry: TaskUpdate): TaskUpdate {
  if (entry.preview?.record === true) {
    const { fold: _fold, kind: _kind, ...rest } = entry;
    return rest;
  }
  if (entry.name === "") return entry;
  const kind = entry.kind ?? previews.kindOf(entry.name) ?? undefined;
  const fold =
    entry.fold ??
    previews.foldWords(entry.name) ??
    (kind && KIND_FOLDS[kind]) ??
    texts.TOOLS_CALLED;
  return { ...entry, fold, ...(kind !== undefined && { kind }) };
}

/**
 * The fields of an agent's line beside its task: its type, always (the generic word when the
 * agent names none, so that its presence says the bot is a newer one), the effort its call asked
 * for and the run its window asks by.
 */
export function agentHead(agent: {
  readonly name: string;
  readonly type: string | null;
  readonly effort: string | null;
  readonly run?: string | null | undefined;
}): Partial<TaskUpdate> {
  return {
    agent: agent.name,
    agentType: agent.type ?? TASK_WORDS.subagent[1],
    ...(agent.effort !== null && { effort: agent.effort }),
    ...(agent.run != null && { run: agent.run }),
  };
}

/** A line's content as a chat carries it, with no clock: a record's step has none. */
export type RecordedLine = Omit<TaskUpdate, "id" | "name" | "folded">;

/**
 * The line of a call of a subagent's record, as the thread would have drawn it at its end. `over`:
 * a call with no result will get none (the run has ended, or its caller has spoken since).
 */
export function recordedLine(
  previews: Previews,
  call: Extract<RecordEntry, { type: "call" }>,
  at: {
    readonly cwd: string | null;
    readonly over: boolean;
    readonly modelName: (id: string) => string;
  },
): RecordedLine {
  const { title, fields } = callStart(previews, call);
  const command = previews.commandLine(call.toolName, call.input);
  const { agent, result } = call;
  const background = call.background === true;
  let entry = line(call.callId, title, "in_progress", {
    name: call.toolName,
    ...(command !== null && { details: command }),
    ...fields,
    ...(background && { background }),
    ...(agent !== undefined && { task: true, ...agentHead(agent) }),
  });
  if (result !== null) {
    const { detail, ...held } = entry;
    entry = {
      ...held,
      ...(agent !== undefined && result.model !== null && { model: at.modelName(result.model) }),
      ...endedCall(previews, call.toolName, detail, result, {
        cwd: at.cwd,
        command: command !== null,
        background,
        stopped: false,
        answer: null,
      }),
    };
    // A launch's answer names a path of the bot's machine: no words of the work.
    if (background && !result.isError) entry = { ...entry, output: null };
  } else if (at.over) entry = { ...entry, status: "error", output: STOPPED };
  const { id: _id, name: _name, folded: _folded, ...content } = worded(previews, entry);
  return content;
}
