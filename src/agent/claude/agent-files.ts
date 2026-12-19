/**
 * The files subagents write their own records to, read for the hooks that failed on their calls.
 *
 * A subagent's calls are not in the session's transcript: Claude Code writes them, and the hook
 * outcomes of those calls, to `<session>/subagents/agent-<task_id>.jsonl`, in the same shape as
 * the main file, under the same `entrypoint` (measured 2026-12-19 on 2.1.352, probe session and
 * `test/fixtures/sdk/hook-failures-store.json`). The `toolUseID` of such a record is a call the
 * stream delivered with the `parent_tool_use_id` of the Agent call, so a failure lands on its
 * agent's head. The stream keeps delivering a background agent's records after the turn's result.
 *
 * Each subagent task has one `Transcript`, which keeps its own offset, partial line and file. A
 * record that names an agent reads that agent's file alone, up to where it reached as the record
 * came: a hook's record is written with the agent's own call, which the stream reports under that
 * agent. The task's end reads once more and drops the reader, and nothing is kept past the
 * session (invariant 3).
 *
 * A task continued by a message (`SendMessage`) starts again under the message's call, while its
 * records keep naming the Agent call that first started it (recorded:
 * `report-turn-agent-resume.jsonl`). A reader answers to every call its task started under, and
 * the ids outlive the reader's drop, so that the task's next start finds the first one.
 */
import { statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { getLogger } from "../../log.ts";
import { errorName, isRecord } from "../../values.ts";
import type { SessionEvent } from "../seam.ts";
import { hookEvents } from "./goals.ts";
import { Transcript } from "./transcript.ts";
import { TASK_KINDS } from "./translate.ts";
import { words } from "./wire.ts";

export const logger = getLogger("pardner.agent.claude.agent-files");

// Readers remembered for tasks whose end never came: the oldest go.
const RUNS_KEPT = 200;

/** One subagent's reader. */
interface AgentFile {
  readonly task: string;
  /** The ids of the calls the task started under: what the agent's own records name as their parent. */
  readonly calls: Set<string>;
  /** How many times the task started: an end that read before a newer start leaves the reader. */
  starts: number;
  readonly transcript: Transcript;
  /** The last read failed: the next failure is not logged again. */
  failed: boolean;
}

/** What one record of the stream reads from an agent's file, taken as the record comes. */
export interface AgentMark {
  readonly file: AgentFile;
  readonly until: number | null;
  readonly starts: number;
}

export class AgentFiles {
  readonly #main: Transcript;
  readonly #files = new Map<string, AgentFile>();
  // The calls each task started under, past the drop of its reader (a continued task needs the first).
  readonly #calls = new Map<string, Set<string>>();

  /** The readers of the subagents of the session whose transcript is `main`. */
  constructor(main: Transcript) {
    this.#main = main;
  }

  /**
   * Where `record`'s agent's file reached now, null for a record that names no agent that runs. A
   * subagent's `task_started` makes its reader first, at the file's size if it exists already
   * (what a continued agent wrote before is not told again) and at 0 if not.
   */
  take(record: unknown): AgentMark | null {
    if (!isRecord(record) || record.type === "stream_event") return null;
    const system = record.type === "system" ? record.subtype : null;
    if (system === "task_started") this.#start(record);
    const parent = words(record.parent_tool_use_id);
    const task = words(record.task_id);
    const file =
      parent !== null
        ? [...this.#files.values()].find((each) => each.calls.has(parent))
        : system === "task_notification" || system === "task_updated"
          ? this.#files.get(task ?? "")
          : undefined;
    return file === undefined ? null : { file, until: file.transcript.mark(), starts: file.starts };
  }

  /** The failures `mark`'s file holds up to where it reached; never rejects. */
  async read({ file, until }: AgentMark): Promise<SessionEvent[]> {
    try {
      const events = hookEvents(await file.transcript.read(until));
      file.failed = false;
      return events;
    } catch (error) {
      // A failure that lasts is logged once, and ends nothing: the file is read again at the next record.
      if (!file.failed) logger.error(`could not read a subagent's transcript: ${errorName(error)}`);
      file.failed = true;
      return [];
    }
  }

  /** The task ended: its reader goes, unless the task has started again since (it keeps the reader). */
  ended({ file, starts }: AgentMark): void {
    if (file.starts === starts && this.#files.get(file.task) === file)
      this.#files.delete(file.task);
  }

  #start(record: Record<string, unknown>): void {
    const task = words(record.task_id);
    const main = this.#main.path;
    if (task === null || main === null) return;
    if (TASK_KINDS.get(words(record.task_type) ?? "") !== "subagent") return;
    const call = words(record.tool_use_id);
    // The set is the reader's too: a start under another call adds to what a reader answers to.
    // A kept reader's own set comes first: `#calls` may have dropped its task since it started.
    const kept = this.#files.get(task);
    const calls = kept?.calls ?? this.#calls.get(task) ?? new Set<string>();
    if (call !== null) calls.add(call);
    this.#calls.delete(task);
    this.#calls.set(task, calls);
    this.#bounded(this.#calls);
    if (kept !== undefined) {
      // A task that starts again while its reader runs keeps it, and what it has read.
      kept.starts += 1;
      this.#files.delete(task);
      this.#files.set(task, kept);
      return;
    }
    const session = `agent-${task}`;
    // The main file's current path: a main file found elsewhere carries its agents' files with it.
    const folder = (path: string) => join(dirname(path), basename(path, ".jsonl"), "subagents");
    const find = async (name: string) => {
      const now = this.#main.path;
      return now === null ? null : join(folder(now), `${name}.jsonl`);
    };
    let offset = 0;
    try {
      offset = statSync(join(folder(main), `${session}.jsonl`)).size;
    } catch {
      // Not written yet: read from its start when it is.
    }
    const transcript = new Transcript(find, { session, project: folder(main), offset });
    // Without a path the first `mark()` is null, and a task whose only read is its end would lose what it holds.
    transcript.locate(session);
    this.#files.set(task, { task, calls, starts: 1, transcript, failed: false });
    this.#bounded(this.#files);
  }

  /** `map` without its oldest entries past `RUNS_KEPT`. */
  #bounded(map: Map<string, unknown>): void {
    for (const kept of map.keys()) {
      if (map.size <= RUNS_KEPT) break;
      map.delete(kept);
    }
  }
}
