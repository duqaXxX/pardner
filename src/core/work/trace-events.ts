/**
 * git's Trace2 event stream, as far as a thread's register needs it (code host design of
 * 2026-12-24, 5.1): of each process its command and the commands above it, its worktree, its start,
 * its end and its exit code. Everything else is dropped as it is read, since `argv` holds commit
 * messages and an `error` event holds subjects. The stream is input: a shell command can write to
 * the socket itself.
 */
import { skipFlags } from "../../shell-commands.ts";
import { isRecord, isStrings, stringOrNull } from "../../values.ts";

/** The commands whose end can have made commits. */
export const COMMIT_COMMANDS: ReadonlySet<string> = new Set([
  "commit",
  "merge",
  "pull",
  "rebase",
  "cherry-pick",
  "revert",
  "am",
]);
/** Those that can have moved a branch, or have published one. */
const REF_COMMANDS: ReadonlySet<string> = new Set([
  "push",
  "fetch",
  "branch",
  "reset",
  "switch",
  "checkout",
  "update-ref",
]);
/**
 * The commands after which the channel's repository is checked again; a `remote` is one only when it
 * writes the list of remotes.
 */
export const REPOSITORY_COMMANDS: ReadonlySet<string> = new Set(["remote", "init", "clone"]);
/** The `remote` subcommands that write the list of remotes. */
const REMOTE_WRITES: ReadonlySet<string> = new Set(["add", "rename", "rm", "remove", "set-url"]);
/** git's own options that take the next argument for their value (git(1)). */
const VALUE_OPTIONS: ReadonlySet<string> = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--config-env",
]);
/** `git remote`'s own options take none. */
const NO_VALUES: ReadonlySet<string> = new Set();
/** The children git starts once a commit is written: a process killed while one ran had made it. */
const AFTER_THE_COMMIT: ReadonlySet<string> = new Set(["post-commit", "post-rewrite"]);
/** A line longer than this is no event kept here, and is not held in memory. */
const LINE_LIMIT = 1024 * 1024;
/**
 * `PATH_MAX` of this system, the closing NUL included: what names a longer work tree names no
 * folder. A reply line's `PATH_ROOM` is another limit: a room in the line, the same on every system.
 */
const PATH_LIMIT = process.platform === "linux" ? 4096 : 1024;
/** The most children of one process kept at once: git starts a few. */
const CHILDREN_KEPT = 64;

/** What is kept of one git process that can have changed a repository. */
export interface GitProcess {
  readonly command: string;
  /** The command and those that ran it, as `pull/merge`. */
  readonly hierarchy: string;
  /** Its work tree; null where git reported none. */
  readonly worktree: string | null;
  /** Milliseconds since the epoch. */
  readonly start: number;
  readonly end: number;
  /** Null for a process that was killed. */
  readonly code: number | null;
  /** It was killed while git waited for something that comes before the commit is written. */
  readonly interrupted: boolean;
}

/** What the reader on its own thread is told. */
export type ToWorker =
  | { readonly type: "listen"; readonly id: string; readonly path: string }
  | { readonly type: "sync"; readonly token: string };

/** What it answers, and tells of. */
export type FromWorker =
  | { readonly type: "listening"; readonly id: string }
  | { readonly type: "failed"; readonly id: string; readonly code: string }
  | { readonly type: "process"; readonly id: string; readonly process: GitProcess }
  | { readonly type: "synced"; readonly token: string };

/** Whether a `git remote` of these arguments writes the list of remotes. */
function writesRemotes(argv: readonly string[]): boolean {
  const words = argv.slice(1);
  const remote = skipFlags(words, 0, VALUE_OPTIONS);
  // The options of `remote` itself stand before the subcommand.
  return REMOTE_WRITES.has(words[skipFlags(words, remote + 1, NO_VALUES)] ?? "");
}

const time = (value: unknown): number => Date.parse(stringOrNull(value) ?? "");

/** One connection to a socket: the stream of one git process, read a piece at a time. */
export class ProcessStream {
  #rest = "";
  /** The rest of a line past `LINE_LIMIT` is being thrown away. */
  #skipping = false;
  #command: string | null = null;
  #hierarchy = "";
  #worktree: string | null = null;
  #start = Number.NaN;
  #writesRemotes = false;
  /** The children that have not ended and come before the commit is written, by their number. */
  readonly #children = new Set<number>();
  #done = false;

  /** Nothing more of this stream is wanted: it was told, or its command changes nothing. */
  get done(): boolean {
    return this.#done;
  }

  /**
   * The next piece of the stream: the process, once, when its end is in it. Whatever it throws ends
   * this stream alone: the reader is every thread's.
   */
  read(chunk: string): GitProcess | null {
    try {
      return this.#read(chunk);
    } catch {
      this.#done = true;
      return null;
    }
  }

  #read(chunk: string): GitProcess | null {
    if (this.#done) return null;
    const pieces = chunk.split("\n");
    const last = pieces.pop() as string;
    for (const piece of pieces) {
      const line = this.#skipping ? "" : this.#rest + piece;
      this.#rest = "";
      this.#skipping = false;
      const found = this.#line(line);
      if (found !== null || this.#done) return found;
    }
    if (!this.#skipping) this.#rest += last;
    if (this.#rest.length > LINE_LIMIT) {
      this.#rest = "";
      this.#skipping = true;
    }
    return null;
  }

  /** The connection closed at `at`: a process that said no end was killed. */
  closed(at: number): GitProcess | null {
    return this.#done ? null : this.#told(at, null, this.#children.size > 0);
  }

  #told(end: number, code: number | null, interrupted: boolean): GitProcess | null {
    this.#done = true;
    this.#rest = "";
    // With no times there is nothing to look for in a log.
    if (this.#command === null || !Number.isFinite(this.#start) || !Number.isFinite(end)) {
      return null;
    }
    return {
      command: this.#command,
      hierarchy: this.#hierarchy,
      worktree: this.#worktree,
      start: this.#start,
      end,
      code,
      interrupted,
    };
  }

  #line(line: string): GitProcess | null {
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      return null;
    }
    if (!isRecord(event)) return null;
    switch (event.event) {
      case "version":
        this.#start = time(event.time);
        break;
      case "start":
        this.#writesRemotes = isStrings(event.argv) && writesRemotes(event.argv);
        break;
      case "def_repo":
        this.#worktree ??= this.#bounded(stringOrNull(event.worktree));
        break;
      case "cmd_name": {
        const name = stringOrNull(event.name) ?? "";
        const changes =
          COMMIT_COMMANDS.has(name) ||
          REF_COMMANDS.has(name) ||
          (REPOSITORY_COMMANDS.has(name) && (name !== "remote" || this.#writesRemotes));
        if (!changes) {
          this.#done = true;
          break;
        }
        this.#command = name;
        this.#hierarchy = this.#bounded(stringOrNull(event.hierarchy)) ?? name;
        break;
      }
      case "child_start": {
        const after =
          (event.child_class === "hook" &&
            AFTER_THE_COMMIT.has(stringOrNull(event.hook_name) ?? "")) ||
          (Array.isArray(event.argv) && event.argv[1] === "maintenance");
        const id = event.child_id;
        if (!after && typeof id === "number" && this.#children.size < CHILDREN_KEPT) {
          this.#children.add(id);
        }
        break;
      }
      // `child_ready`: a child left running, which gets no `child_exit`.
      case "child_exit":
      case "child_ready":
        if (typeof event.child_id === "number") this.#children.delete(event.child_id);
        break;
      case "atexit":
        return this.#told(
          time(event.time),
          typeof event.code === "number" ? event.code : null,
          false,
        );
    }
    return null;
  }

  /** `value`, unless it is longer than a path can be: that stream is not git's, and is dropped. */
  #bounded(value: string | null): string | null {
    if (value === null || Buffer.byteLength(value) < PATH_LIMIT) return value;
    this.#done = true;
    return null;
  }
}
