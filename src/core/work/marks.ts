/**
 * The thread's mark (code host design of 2026-12-24, 5.1): a Unix socket for each thread, and the
 * variables that make every git process of the thread's shell report its Trace2 events to it. A
 * worker thread reads the sockets (`trace-worker.ts`). A socket's name derives from the instance
 * and the thread, so a process that outlives a restart cannot report to another thread.
 */
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readdirSync, rmdirSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Worker } from "node:worker_threads";
import type { ShellVariables } from "../../agent/seam.ts";
import type { ThreadRef } from "../../chat/seam.ts";
import { getLogger } from "../../log.ts";
import { isPrivate } from "../../private-folder.ts";
import { sibling } from "../../sibling.ts";
import { errorName } from "../../values.ts";
import { configDirOf, DEFAULT_INSTANCE, isConfigDirName } from "../instance.ts";
import { SOCKET_PATH_LIMIT } from "../lock.ts";
import { resolvePath } from "../paths.ts";
import { threadKey } from "../suggestions.ts";
import type { FromWorker, GitProcess, ToWorker } from "./trace-events.ts";

const logger = getLogger("pardner.core.work");

export type ThreadMark = ShellVariables;

/** The folder of the threads' scripts in the state directory, and the name of each. */
const SCRIPTS = "shell";
const SCRIPT = /^[0-9a-f]{16}\.sh$/;
/** How many times in a row the reader may stop with no socket listening before it is left stopped. */
const STARTS = 3;
const READER = sibling(import.meta.url, "trace-worker");

export interface MarksOptions {
  /** The instance's state directory. */
  readonly stateDir: string;
  /** Where the sockets' folder is made when the state directory is too deep; `/tmp`. */
  readonly shortDir?: string;
  readonly spawn?: (url: URL) => Worker;
}

interface Entry {
  readonly thread: ThreadRef;
  readonly path: string;
  /** Resolves to whether the socket listens; a new one after the reader stopped. */
  listening: Promise<boolean>;
  /** Set while `listening` waits. */
  answer: ((listens: boolean) => void) | null;
}

const digest = (value: string): string => createHash("sha256").update(value).digest("hex");

function isSocket(path: string): boolean {
  try {
    return lstatSync(path).isSocket();
  } catch {
    return false;
  }
}

/** Removes the entries of `folder` named as `left`; none when there is no folder yet. */
function empty(folder: string, left: RegExp): void {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return;
  }
  for (const name of names) {
    if (!left.test(name)) continue;
    try {
      rmSync(join(folder, name), { force: true });
    } catch {
      // No file: the next `listen` on its path says so.
    }
  }
}

/**
 * Whether `path` names a thread's script in the configuration folder of some instance of `home`,
 * that folder reached through a link or not.
 */
export function isThreadScript(path: string, home: string): boolean {
  const scripts = dirname(path);
  if (basename(scripts) !== SCRIPTS || !SCRIPT.test(basename(path))) return false;
  const configs = dirname(configDirOf(DEFAULT_INSTANCE, home));
  try {
    const folder = resolvePath(dirname(scripts));
    return readdirSync(configs).some(
      (name) => isConfigDirName(name) && resolvePath(join(configs, name)) === folder,
    );
  } catch {
    return false;
  }
}

export class ThreadMarks {
  /** Told each git process of a thread that can have changed a repository, in the order they ended. */
  onProcess: (thread: ThreadRef, process: GitProcess) => void = () => {};
  readonly #folder: string;
  /** In the state directory, never in the short folder. */
  readonly #scripts: string;
  /** Whether the sockets' folder is the short one, which goes with the daemon. */
  readonly #short: boolean;
  readonly #spawn: (url: URL) => Worker;
  readonly #entries = new Map<string, Entry>();
  readonly #drains = new Map<string, () => void>();
  #worker: Worker | null = null;
  #stops = 0;
  #refused = false;
  #closed = false;

  constructor({ stateDir, shortDir = "/tmp", spawn }: MarksOptions) {
    // As the system names it, which is how a sandbox matches a socket's path.
    const state = resolvePath(stateDir);
    const own = join(state, "trace");
    // git takes a longer path without a word, and reports nowhere.
    this.#short = Buffer.byteLength(join(own, `${"0".repeat(16)}.sock`)) >= SOCKET_PATH_LIMIT;
    this.#folder = this.#short
      ? join(resolvePath(shortDir), `pardner-${digest(state).slice(0, 12)}`)
      : own;
    this.#scripts = join(state, SCRIPTS);
    this.#spawn = spawn ?? ((url) => new Worker(url, { execArgv: [] }));
    // What an earlier run left: nothing else removes the script of a thread deleted since.
    if (isPrivate(this.#folder)) empty(this.#folder, /\.sock$/);
    empty(this.#scripts, SCRIPT);
  }

  /**
   * The variables of `thread`, its socket listening; null when the thread cannot be marked, which
   * is logged, and then what its git does is not recorded.
   */
  async mark(thread: ThreadRef): Promise<ThreadMark | null> {
    if (this.#closed || !this.#prepared()) return null;
    const id = digest(threadKey(thread)).slice(0, 16);
    let entry = this.#entries.get(id);
    if (entry === undefined) {
      entry = {
        thread,
        path: join(this.#folder, `${id}.sock`),
        listening: Promise.resolve(false),
        answer: null,
      };
      this.#entries.set(id, entry);
      this.#listen(id, entry);
    } else if (entry.answer === null && !isSocket(entry.path)) {
      // Its file was removed or replaced while the daemon ran: git would find nobody there.
      this.#listen(id, entry);
    }
    if (!(await entry.listening) || this.#closed) return null;
    return {
      values: {
        GIT_TRACE2_EVENT: `af_unix:stream:${entry.path}`,
        // The smallest stream git documents.
        GIT_TRACE2_EVENT_NESTING: "1",
        GIT_TRACE2_EVENT_BRIEF: "1",
        // No warning on git's stderr when nobody listens.
        GIT_TRACE2_DST_DEBUG: "0",
        // Names that match nothing, so that a user's Trace2 settings send no values here.
        GIT_TRACE2_CONFIG_PARAMS: "pardner.nothing",
        GIT_TRACE2_ENV_VARS: "PARDNER_NOTHING",
      },
      socket: entry.path,
      script: join(this.#scripts, `${id}.sh`),
    };
  }

  /** Resolves once what git wrote to the sockets before this call has been told. */
  async drain(): Promise<void> {
    const worker = this.#worker;
    if (worker === null) return;
    const token = randomUUID();
    await new Promise<void>((done) => {
      this.#drains.set(token, () => {
        this.#drains.delete(token);
        this.#idle();
        done();
      });
      this.#post(worker, { type: "sync", token });
    });
  }

  /** Stops the reader and removes the sockets: git then runs as without the mark. */
  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    const worker = this.#worker;
    this.#worker = null;
    this.#release();
    // The end of the reader removes its sockets.
    await worker?.terminate();
    this.#entries.clear();
    if (this.#short) {
      try {
        rmdirSync(this.#folder);
      } catch {
        // Not empty, or never made.
      }
    }
  }

  /** The folders, made again before each `listen`: a socket's folder can be removed meanwhile. */
  #prepared(): boolean {
    try {
      mkdirSync(this.#scripts, { recursive: true, mode: 0o700 });
      chmodSync(this.#scripts, 0o700);
      mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
      // `/tmp` is everyone's.
      if (isPrivate(this.#folder)) return true;
    } catch (error) {
      if (!this.#refused) logger.warning(`no thread is marked: ${errorName(error)}`);
      this.#refused = true;
      return false;
    }
    if (!this.#refused) {
      logger.warning(`no thread is marked: ${this.#folder} is not a folder of this account alone`);
    }
    this.#refused = true;
    return false;
  }

  #listen(id: string, entry: Entry): void {
    // One that waits keeps its promise: whoever asked for the mark is answered by the new reader.
    if (entry.answer === null) {
      entry.listening = new Promise((done) => {
        entry.answer = (listens) => {
          entry.answer = null;
          done(listens);
        };
      });
    }
    const worker = this.#worker ?? this.#start();
    if (worker === null) {
      this.#entries.delete(id);
      entry.answer?.(false);
      return;
    }
    this.#post(worker, { type: "listen", id, path: entry.path });
  }

  #post(worker: Worker, message: ToWorker): void {
    // The process waits for what was asked, and for nothing else of the reader's.
    worker.ref();
    worker.postMessage(message);
  }

  #idle(): void {
    if (this.#drains.size === 0 && [...this.#entries.values()].every((each) => !each.answer)) {
      this.#worker?.unref();
    }
  }

  #start(): Worker | null {
    try {
      const worker = this.#spawn(READER);
      worker.on("message", (message: FromWorker) => this.#told(message));
      worker.on("error", (error) => {
        logger.warning(`the reader of git's traces failed: ${errorName(error)}`);
      });
      worker.on("exit", () => this.#exited(worker));
      this.#worker = worker;
      return worker;
    } catch (error) {
      logger.warning(`the reader of git's traces did not start: ${errorName(error)}`);
      return null;
    }
  }

  #told(message: FromWorker): void {
    if (message.type === "synced") {
      this.#drains.get(message.token)?.();
      return;
    }
    const entry = this.#entries.get(message.id);
    if (entry === undefined) return;
    if (message.type === "process") {
      this.onProcess(entry.thread, message.process);
      return;
    }
    if (message.type === "listening") {
      this.#stops = 0;
    } else {
      logger.warning(`a thread is not marked: its socket did not listen (${message.code})`);
      this.#entries.delete(message.id);
    }
    entry.answer?.(message.type === "listening");
    this.#idle();
  }

  /** The reader stopped by itself: another listens again on every socket. */
  #exited(worker: Worker): void {
    if (this.#closed || worker !== this.#worker) return;
    this.#worker = null;
    logger.warning("the reader of git's traces stopped");
    this.#stops += 1;
    if (this.#stops >= STARTS) {
      // The next mark asked for tries again.
      this.#stops = 0;
      this.#release();
      this.#entries.clear();
      return;
    }
    for (const done of this.#drains.values()) done();
    for (const [id, entry] of this.#entries) this.#listen(id, entry);
  }

  /** Answers whoever waits that there is nothing to wait for. */
  #release(): void {
    for (const entry of this.#entries.values()) entry.answer?.(false);
    for (const done of this.#drains.values()) done();
  }
}
