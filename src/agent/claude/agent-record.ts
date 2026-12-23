/**
 * A subagent's record, `<session>/subagents/agent-<task id>.jsonl`, read as the core draws it. The
 * format is not documented: what is read here was measured on CLI 2.1.352 (2026-12-23) and the
 * probe checks it at every SDK release (P54). `toolUseResult` is the exception: the SDK's own
 * records keep none for Bash, Edit, Write or Agent, so what it adds (line numbers, a nested
 * agent's model) is read where it is there. The SDK's `getSubagentMessages` is not used: it
 * returns only what follows the last compaction.
 */
import { watch } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { blank } from "../../text.ts";
import { isRecord, records } from "../../values.ts";
import type { AgentRecord, FileChange, RecordEntry } from "../seam.ts";
import { projectFolder } from "./listing.ts";
import { mcpVerb } from "./mcp.ts";
import { TOOLS } from "./tools.ts";
import { entriesOf } from "./touched.ts";
import {
  agentModel,
  askedEffort,
  backgrounded,
  fileChange,
  resultText,
  runOf,
} from "./translate.ts";
import { number, string, type WireRecord, words } from "./wire.ts";

// Nothing of a run reaches the file system but a session's id and an agent's, in these shapes.
const RUN = /^([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/([A-Za-z0-9_-]{1,64})$/i;
// What a message to an agent that has ended comes wrapped in (339 records, 2026-12-23); one sent
// while it runs holds the caller's words alone. Only a whole wrapper is taken off.
const TOLD =
  /^The coordinator sent a message while you were working:\n([\s\S]*)\n\nAddress this before completing your current task\.$/;
// How a subagent sends its report back in auto mode: the report, not a step of its work.
const HANDBACK = "SubagentHandback";
// The model named on a message Claude Code wrote itself (a failed request's words).
const NO_MODEL = "<synthetic>";
// A launch's answer names the agent it started; the last mention is the answer's own.
const LAUNCHED_ID = /agentId: ([A-Za-z0-9_-]{1,64})/g;
const LAUNCHED_TEXT = "Async agent launched successfully.";

type Call = Extract<RecordEntry, { type: "call" }>;
type Writable<T> = { -readonly [K in keyof T]: T[K] };

/** The lines of one side of an edit, each signed; none for an empty side. */
function signed(sign: "-" | "+", text: string): string[] {
  return text === ""
    ? []
    : text
        .replace(/\n$/, "")
        .split("\n")
        .map((line) => `${sign}${line}`);
}

/**
 * What a call did to a file: the patch its result holds, else, the record holding none for most
 * edits, its old text as removed lines and its new one as added, with no line numbers.
 */
function changeOf(call: Call, result: unknown): FileChange | null {
  const patched = fileChange(result);
  if (patched !== null) return patched;
  const { file_path: path, old_string: old, new_string: fresh, content, replace_all } = call.input;
  if (typeof path !== "string") return null;
  if (call.toolName === "Write" && typeof content === "string") {
    return { path, kind: "created", hunks: [], content };
  }
  if (call.toolName !== "Edit" || typeof old !== "string" || typeof fresh !== "string") return null;
  const lines = [...signed("-", old), ...signed("+", fresh)];
  if (lines.length === 0) return null;
  return {
    path,
    kind: "edited",
    hunks: [{ oldStart: 0, newStart: 0, lines, unnumbered: true }],
    content: null,
    ...(replace_all === true && { uncounted: true }),
  };
}

function headOf(input: Readonly<Record<string, unknown>>): NonNullable<Call["agent"]> {
  return {
    name: string(input.description) ?? "",
    type: words(input.subagent_type),
    effort: askedEffort(input),
    run: null,
  };
}

/** A record taken one entry at a time. */
class Reading {
  readonly entries: RecordEntry[] = [];
  /** The agents the calls started, by call, for the runs the record names. */
  readonly launched = new Map<Writable<Call>, string>();
  readonly #calls = new Map<string, Writable<Call>>();
  // A request's usage repeats on each entry of its message: counted once, by the message's id.
  readonly #tokens = new Map<string, number>();
  // The session's MCP servers, which a call's name carries normalized (`mcpVerb`).
  readonly #servers: readonly string[];
  #prompted = false;
  #start: number | null = null;
  #end: number | null = null;
  #model: string | null = null;
  #effort: string | null = null;
  #folder: string | null = null;

  constructor(servers: readonly string[]) {
    this.#servers = servers;
  }

  take(entry: unknown): void {
    if (!isRecord(entry)) return;
    if (entry.type === "attachment") this.#queued(entry.attachment);
    if (entry.type !== "user" && entry.type !== "assistant") return;
    const at = Date.parse(string(entry.timestamp) ?? "");
    if (!Number.isNaN(at)) {
      this.#start ??= at;
      this.#end = at;
    }
    this.#folder ??= words(entry.cwd);
    if (!isRecord(entry.message)) return;
    if (entry.type === "user") this.#user(entry, entry.message.content);
    else this.#assistant(entry, entry.message);
  }

  /** An instruction sent while the agent runs is kept as an attachment, not as a user's message. */
  #queued(attachment: unknown): void {
    if (!isRecord(attachment) || attachment.type !== "queued_command") return;
    if (!isRecord(attachment.origin) || attachment.origin.kind !== "coordinator") return;
    this.#say("instruction", resultText(attachment.prompt, false));
  }

  #say(type: "prompt" | "instruction" | "text", text: string | null, report = false): void {
    if (text !== null && !blank(text)) {
      this.entries.push({ type, text, ...(report && { report: true }) });
    }
  }

  /**
   * The first message is the prompt, injected words or not. Of the later ones only the caller's
   * are kept: a summary of a compaction, a notification and a reminder are Claude Code's.
   */
  #user(entry: WireRecord, content: unknown): void {
    const results = Array.isArray(content)
      ? records(content).filter((block) => block.type === "tool_result")
      : [];
    if (results.length > 0) {
      // One `toolUseResult` per message: it belongs to a result only when it is alone.
      const own = results.length === 1 ? entry.toolUseResult : undefined;
      for (const block of results) this.#result(block, own);
      return;
    }
    const text = resultText(content, false);
    if (!this.#prompted) {
      this.#prompted = true;
      this.#say("prompt", text);
    } else if (isRecord(entry.origin) && entry.origin.kind === "coordinator") {
      this.#say("instruction", text === null ? null : (TOLD.exec(text)?.[1] ?? text));
    }
  }

  #assistant(entry: WireRecord, message: WireRecord): void {
    const id = words(message.id);
    const usage = isRecord(message.usage) ? message.usage : null;
    if (id !== null && usage !== null) {
      this.#tokens.set(
        id,
        (number(usage.input_tokens) ?? 0) +
          (number(usage.cache_creation_input_tokens) ?? 0) +
          (number(usage.cache_read_input_tokens) ?? 0) +
          (number(usage.output_tokens) ?? 0),
      );
    }
    const model = words(message.model);
    if (model !== null && model !== NO_MODEL) this.#model = model;
    this.#effort = words(entry.effort) ?? this.#effort;
    if (!Array.isArray(message.content)) return;
    for (const block of records(message.content)) {
      if (block.type === "text") this.#say("text", string(block.text));
      else if (block.type === "tool_use" || block.type === "server_tool_use") this.#call(block);
      else if (block.type === "advisor_tool_result") this.#result(block, undefined);
    }
  }

  #call(block: WireRecord): void {
    const callId = string(block.id);
    const toolName = string(block.name);
    if (callId === null || toolName === null) return;
    const input = isRecord(block.input) ? block.input : {};
    if (toolName === HANDBACK) {
      this.#say("text", string(input.message), true);
      return;
    }
    const verb = mcpVerb(toolName, this.#servers);
    const call: Writable<Call> = {
      type: "call",
      callId,
      toolName,
      input,
      ...(verb !== null && { verb }),
      result: null,
      ...(input.run_in_background === true && { background: true }),
      ...(TOOLS.launchers.includes(toolName) && { agent: headOf(input) }),
    };
    this.#calls.set(callId, call);
    this.entries.push(call);
  }

  #result(block: WireRecord, own: unknown): void {
    const call = this.#calls.get(string(block.tool_use_id) ?? "");
    if (call === undefined) return;
    const isError = block.is_error === true;
    const output = resultText(block.content, isError);
    const said = isRecord(own) ? own : {};
    call.result = {
      isError,
      output,
      fileChange: isError ? null : changeOf(call, own),
      model: agentModel(own),
    };
    if (backgrounded(own) || said.status === "async_launched") call.background = true;
    if (call.agent === undefined) return;
    if (output?.startsWith(LAUNCHED_TEXT)) call.background = true;
    const agent = words(said.agentId) ?? [...(output ?? "").matchAll(LAUNCHED_ID)].at(-1)?.[1];
    if (agent !== undefined) this.launched.set(call, agent);
  }

  record(): AgentRecord {
    let tokens = 0;
    for (const count of this.#tokens.values()) tokens += count;
    return {
      entries: this.entries,
      tokens,
      start: this.#start,
      end: this.#end,
      model: this.#model,
      effort: this.#effort,
      folder: this.#folder,
    };
  }
}

async function isFile(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isFile() === true;
}

/**
 * The session and agent `run` names, and where the records of that session's subagents are under
 * `folder`'s project; null for a string of another shape or a folder with no project.
 */
async function located(projects: string, folder: string, run: string) {
  const named = RUN.exec(run);
  if (named === null) return null;
  const [, session = "", agent = ""] = named;
  const project = await projectFolder(folder, projects);
  if (project === null) return null;
  const subagents = join(project, session, "subagents");
  const recordOf = (id: string) => join(subagents, `agent-${id}.jsonl`);
  return { session, agent, recordOf };
}

/**
 * `AgentBackend.watchAgentRecord` over the records under `projects`. The record file itself is
 * watched: on macOS a directory watch loses writes while another directory watch of the process
 * opens or closes (measured 2026-12-23: 30 of 40 appends told, a file watch 40 of 40). Every event
 * tells, whatever its kind; a watch that fails closes and tells too, so that a new one is opened.
 */
export async function watchAgentRecord(
  projects: string,
  folder: string,
  run: string,
  changed: () => void,
): Promise<(() => void) | null> {
  const at = await located(projects, folder, run);
  if (at === null) return null;
  try {
    const watcher = watch(at.recordOf(at.agent), { persistent: false }, () => changed());
    watcher.on("error", () => {
      watcher.close();
      changed();
    });
    // libuv 1.52.1 registers a file's watch with the kernel only when the loop next polls, and a write made before is never
    // told. Two turns pass one poll wherever `watch` was called from (measured 2026-12-23 on Node 26.15.1, from an I/O
    // callback: 0 of 25 told with one `setImmediate`, 25 of 25 with two). libuv's `v1.x` registers at once
    // (`uv__fs_event_arm`), so the wait goes with a Node that carries that.
    await setImmediate();
    await setImmediate();
    return () => watcher.close();
  } catch {
    // No record yet, or no watch to be had: the run's events still read it.
    return null;
  }
}

/**
 * `AgentBackend.agentRecord` over the records under `projects`. `servers` holds the MCP servers'
 * names by session id; a session it lacks names a server as its calls write it.
 */
export async function agentRecord(
  projects: string,
  folder: string,
  run: string,
  servers: ReadonlyMap<string, readonly string[]> = new Map(),
): Promise<AgentRecord | null> {
  const at = await located(projects, folder, run);
  if (at === null) return null;
  const { session, agent, recordOf } = at;
  const reading = new Reading(servers.get(session) ?? []);
  try {
    for await (const entry of entriesOf(recordOf(agent))) reading.take(entry);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  for (const [call, id] of reading.launched) {
    if (call.agent === undefined || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) continue;
    call.agent = (await isFile(recordOf(id)))
      ? { ...call.agent, run: runOf(session, id) }
      : { ...call.agent, awaited: true };
  }
  return reading.record();
}
