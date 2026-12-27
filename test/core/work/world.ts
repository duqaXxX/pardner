/**
 * Scratch repositories with real git, the marks of real sockets and a recorder over them, for the
 * tests of a thread's register. A command of a thread is a shell script with that thread's
 * variables; the owner's is the same with none (`shell.ts`).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { after } from "node:test";
import type { AgentBackend, Repository } from "../../../src/agent/seam.ts";
import type { ChatProvider, ThreadGit, ThreadRef } from "../../../src/chat/seam.ts";
import { StateStore } from "../../../src/core/state.ts";
import { makesCommit } from "../../../src/core/work/git.ts";
import { ThreadMarks } from "../../../src/core/work/marks.ts";
import { WorkRecorder } from "../../../src/core/work/recorder.ts";
import type { RepositoryWork } from "../../../src/core/work/register.ts";
import { FakeClock } from "../../support/fake-clock.ts";
import { git, gitEnv } from "../../support/git-layouts.ts";
import { NO_SYNC } from "../../support/no-sync.ts";
import { PlainAgent } from "../../support/plain-agent.ts";
import { PLAIN_REMOTE, PlainHost } from "../../support/plain-host.ts";
import { STATE_MODULES } from "../../support/state-modules.ts";
import { shortTempDirSync, tempDirSync } from "../../support/temp.ts";
import { anHourAgo, commit, type Running, shell, terminal } from "./shell.ts";

export const FORMATS = ["files", "reftable"] as const;
export type Format = (typeof FORMATS)[number];

/** The time of a world whose clock has not moved, in seconds since the epoch. */
export const BASE = 1_800_000_000;

export const CHANNEL = "chan-1";
export const A: ThreadRef = { channel: CHANNEL, thread: "thread-1" };
export const B: ThreadRef = { channel: CHANNEL, thread: "thread-2" };

/** The repository holding `folder` as git names it, a linked worktree included. */
export async function lookup(folder: string): Promise<Repository | null> {
  try {
    const [root, gitDir, common] = execFileSync(
      "git",
      ["rev-parse", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"],
      { cwd: folder, env: gitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    )
      .trim()
      .split("\n") as [string, string, string];
    const shared = common.startsWith("/") ? common : join(folder, common);
    return {
      root,
      // A linked worktree's main checkout; else its own folder, a separate git directory included.
      key: basename(shared) === ".git" ? dirname(realpathSync(shared)) : root,
      gitDir,
      insideGitDir: false,
    };
  } catch {
    return null;
  }
}

export const head = (cwd: string, rev = "HEAD"): string => git(cwd, "rev-parse", rev);

/** The entries of the log of `HEAD` of `folder` that made a commit, the oldest first. */
export function commitsLogged(folder: string): { hash: string; reason: string }[] {
  return git(folder, "reflog", "show", "--no-show-signature", "--format=%H%x1f%gs", "HEAD", "--")
    .split("\n")
    .toReversed()
    .flatMap((line) => {
      const [hash, reason] = line.split("\u001f");
      return hash !== undefined && reason !== undefined && makesCommit(reason)
        ? [{ hash, reason }]
        : [];
    });
}

const worlds: World[] = [];
after(async () => {
  for (const world of worlds) await world.marks.close();
});

export class World {
  readonly format: Format;
  readonly root = realpathSync(tempDirSync("pardner-test-work-"));
  readonly clock = new FakeClock();
  /** Every check of a channel's repository the recorder asked for. */
  readonly checked: [channel: string, check: boolean][] = [];
  /** Every word of what a thread did, in order, and the last of each thread by its id. */
  readonly tells: { ref: ThreadRef; git: ThreadGit; opened: boolean }[] = [];
  readonly told = new Map<string, ThreadGit>();
  /** Folders the agent does not trust, with all they hold. */
  readonly untrusted = new Set<string>();
  /** The chat of the next recorder, for a test that brings its own; else one that keeps what it is told in `tells`. */
  chat: ChatProvider | null = null;
  /** While true, the agent's lookup answers nothing. */
  stall = false;
  /** While set, the agent's lookup answers only once it resolves. */
  gate: Promise<void> | null = null;
  /** Told each folder the agent's lookup is asked about, for a test that acts during a reading. */
  onLookup: (folder: string) => void = () => {};
  readonly host = new PlainHost();
  /** The repositories of the plain host. */
  readonly #hosted: string[] = [];
  readonly path = join(this.root, "state.json");
  /** The daemon's state directory, short enough for its sockets. */
  readonly stateDir = shortTempDirSync("pt-");
  state: StateStore;
  marks: ThreadMarks;
  recorder: WorkRecorder;

  constructor(format: Format) {
    this.format = format;
    this.state = this.#store();
    this.marks = this.#marks();
    this.recorder = this.#recorder();
    this.host.commitsOf = (number) => this.#listed(number);
    worlds.push(this);
  }

  /**
   * What the host lists of the change request `number`, whose head it last gave: the commits that
   * head has and `main` of `origin` has not. Null with no head, or one no repository here holds.
   */
  #listed(number: number): string[] | null {
    const { found, branchChanges } = this.host;
    const heads = [
      ...("ok" in found ? found.ok.filter(({ kind }) => kind === "change") : []),
      ...("ok" in branchChanges ? branchChanges.ok : []),
    ];
    const at = heads.find((each) => each.number === number && each.head !== undefined)?.head;
    for (const folder of at === undefined ? [] : this.#hosted) {
      try {
        const out = git(folder, "rev-list", at as string, "--not", "refs/remotes/origin/main");
        return out === "" ? null : out.split("\n");
      } catch {} // a head of another repository
    }
    return null;
  }

  #store(): StateStore {
    return new StateStore(this.path, { modules: STATE_MODULES, sync: NO_SYNC });
  }

  #marks(): ThreadMarks {
    return new ThreadMarks({ stateDir: this.stateDir });
  }

  #recorder(): WorkRecorder {
    const agent: AgentBackend = new PlainAgent({
      trust: {
        repository: async (folder) => {
          this.onLookup(folder);
          if (this.stall) return new Promise<never>(() => {});
          await this.gate;
          return lookup(folder);
        },
        trusted: (folder) =>
          ![...this.untrusted].some((each) => `${folder}/`.startsWith(`${each}/`)),
      },
    });
    return new WorkRecorder({
      agent,
      chat:
        this.chat ??
        ({
          botState: {
            channelChanged: (channel: string, check: boolean) =>
              this.checked.push([channel, check]),
          },
          threadWork: {
            told: (ref: ThreadRef) => this.told.get(ref.thread),
            tell: async (ref: ThreadRef, threadGit: ThreadGit, opened: boolean) => {
              this.tells.push({ ref, git: threadGit, opened });
              this.told.set(ref.thread, threadGit);
            },
          },
        } as unknown as ChatProvider),
      state: this.state,
      clock: this.clock,
      hosts: [this.host],
      marks: this.marks,
      stateDir: this.stateDir,
      now: () => (BASE + this.clock.now) * 1000,
    });
  }

  /** The bot starts again: the state read from disk, and nothing else kept. */
  async restart(): Promise<void> {
    await this.marks.close();
    this.state = this.#store();
    this.marks = this.#marks();
    this.recorder = this.#recorder();
  }

  /** Binds the channel to `folder` and opens the threads in it. */
  open(folder: string, ...threads: ThreadRef[]): void {
    this.state.bind(CHANNEL, folder);
    for (const { channel, thread } of threads.length === 0 ? [A] : threads) {
      this.state.openThread(channel, thread);
    }
  }

  /**
   * A repository with one commit on `main`, and a bare `origin` that holds it unless `origin` is
   * false. A `hosted` one names the plain host in its `origin` and pushes to the bare one.
   */
  repo(
    name: string,
    {
      origin = true,
      hosted = false,
    }: { readonly origin?: boolean; readonly hosted?: boolean } = {},
  ): string {
    const folder = join(this.root, name);
    git(this.root, "init", "-q", `--ref-format=${this.format}`, "-b", "main", folder);
    terminal(commit("first"), folder, anHourAgo());
    if (origin) {
      const bare = join(this.root, `${name}-origin.git`);
      git(this.root, "init", "-q", "--bare", `--ref-format=${this.format}`, "-b", "main", bare);
      git(folder, "remote", "add", "origin", bare);
      git(folder, "push", "-q", "origin", "main");
      if (hosted) {
        git(folder, "config", "remote.origin.url", PLAIN_REMOTE);
        git(folder, "config", "remote.origin.pushurl", bare);
        this.#hosted.push(folder);
      }
    }
    return folder;
  }

  /** The variables of `thread`, over `extra`. */
  async variables(
    thread: ThreadRef,
    extra: Record<string, string> = {},
  ): Promise<Record<string, string>> {
    const mark = await this.recorder.mark(thread);
    assert.ok(mark, "no mark");
    return { ...mark.values, ...extra };
  }

  /** Starts `script` as a command of `thread` in `folder`. */
  async start(
    thread: ThreadRef,
    script: string,
    folder: string,
    env: Record<string, string> = {},
  ): Promise<Running> {
    return shell(script, folder, await this.variables(thread, env));
  }

  /**
   * One whole command of `thread`, run from `folder`, and what it did read. It must succeed,
   * unless `fails` says it stops.
   */
  async sh(
    thread: ThreadRef,
    script: string,
    folder: string,
    { env, fails }: { readonly env?: Record<string, string>; readonly fails?: true } = {},
  ): Promise<void> {
    const { code, stderr } = await (await this.start(thread, script, folder, env)).done;
    if (fails === true) assert.notEqual(code, 0, script);
    else assert.equal(code, 0, `${script}\n${stderr}`);
    await this.recorder.settled();
  }

  /** A command of `thread` that a session ran in `folder`, with what it printed, and what it did read. */
  async ran(
    thread: ThreadRef,
    command: string,
    folder: string,
    output = "",
    failed = false,
  ): Promise<void> {
    this.recorder.ran(thread, command, output, failed, folder);
    await this.recorder.settled();
  }

  repositories(thread: ThreadRef = A): readonly RepositoryWork[] {
    return this.state.thread(thread.channel, thread.thread)?.register?.repositories ?? [];
  }

  /** The hashes the register of `thread` holds, of every repository. */
  hashes(thread: ThreadRef = A): string[] {
    return this.repositories(thread).flatMap(({ commits }) => commits.map(({ hash }) => hash));
  }

  /** The items the register of `thread` holds, of every repository. */
  items(thread: ThreadRef = A) {
    return this.repositories(thread).flatMap(({ items }) => items);
  }

  /** What the register of `thread` says of the commit `hash`. */
  recorded(hash: string, thread: ThreadRef = A) {
    return this.repositories(thread)
      .flatMap(({ commits }) => commits)
      .find((each) => each.hash === hash);
  }

  /** A second worktree of `repo` on a branch of its own name. */
  worktree(repo: string, branch: string): string {
    const folder = join(this.root, `wt-${branch.replaceAll("/", "-")}`);
    git(repo, "worktree", "add", "-q", "-b", branch, folder);
    return folder;
  }

  /** Writes `name` in `folder` with `text`. */
  write(folder: string, name: string, text: string): void {
    writeFileSync(join(folder, name), text);
  }
}
