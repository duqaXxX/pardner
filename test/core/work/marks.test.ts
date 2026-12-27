/**
 * The thread's mark: the sockets, their folder, the reader on its own thread and what its failure,
 * its end and a frozen main thread do to git. Real git in scratch repositories.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { Worker } from "node:worker_threads";
import type { ThreadRef } from "../../../src/chat/seam.ts";
import { isThreadScript, type ThreadMark, ThreadMarks } from "../../../src/core/work/marks.ts";
import type { GitProcess } from "../../../src/core/work/trace-events.ts";
import { git, gitEnv } from "../../support/git-layouts.ts";
import { shortTempDirSync, tempDirSync } from "../../support/temp.ts";
import { commit, held, holdScript, release, send, shell, terminal, until } from "./shell.ts";

const LIMIT = { timeout: 60_000 };
const A: ThreadRef = { channel: "chan-1", thread: "thread-1" };
const B: ThreadRef = { channel: "chan-1", thread: "thread-2" };

interface Rig {
  readonly root: string;
  readonly repo: string;
  readonly marks: ThreadMarks;
  /** What the reader told, in order. */
  readonly told: { readonly thread: ThreadRef; readonly process: GitProcess }[];
  readonly workers: Worker[];
  /** The thread's variables; fails the test when it gets no mark. */
  env(thread: ThreadRef): Promise<Record<string, string>>;
  /** The `commit` processes of `thread` told so far. */
  commits(thread: ThreadRef): number;
}

function rig(t: TestContext, options: { stateDir?: string; shortDir?: string } = {}): Rig {
  const root = shortTempDirSync("pt-");
  const repo = join(root, "repo");
  git(root, "init", "-q", "-b", "main", repo);
  const stateDir = options.stateDir ?? join(root, "state");
  mkdirSync(stateDir, { recursive: true });
  const workers: Worker[] = [];
  const marks = new ThreadMarks({
    stateDir,
    ...(options.shortDir !== undefined && { shortDir: options.shortDir }),
    spawn: (url) => {
      const worker = new Worker(url);
      workers.push(worker);
      return worker;
    },
  });
  const told: Rig["told"] = [];
  marks.onProcess = (thread, process) => told.push({ thread, process });
  t.after(() => marks.close());
  return {
    root,
    repo,
    marks,
    told,
    workers,
    async env(thread) {
      const mark = await marks.mark(thread);
      assert.ok(mark, "no mark");
      return mark.values;
    },
    commits: (thread) =>
      told.filter((each) => each.thread === thread && each.process.command === "commit").length,
  };
}

const socketOf = (mark: ThreadMark | null): string =>
  (mark?.values.GIT_TRACE2_EVENT ?? "").replace(/^af_unix:stream:/, "");

/** Runs `script` as the thread of `env`, and fails unless it ends with 0 and prints nothing. */
async function silently(script: string, cwd: string, env: Record<string, string>): Promise<void> {
  assert.deepEqual(await shell(script, cwd, env).done, { code: 0, stderr: "" });
}

test("a thread's variables name its own socket and the smallest stream", LIMIT, async (t) => {
  const made = rig(t);
  const mark = await made.marks.mark(A);
  assert.ok(mark);
  const socket = socketOf(mark);
  assert.deepEqual(mark.values, {
    GIT_TRACE2_EVENT: `af_unix:stream:${socket}`,
    GIT_TRACE2_EVENT_NESTING: "1",
    GIT_TRACE2_EVENT_BRIEF: "1",
    GIT_TRACE2_DST_DEBUG: "0",
    GIT_TRACE2_CONFIG_PARAMS: "pardner.nothing",
    GIT_TRACE2_ENV_VARS: "PARDNER_NOTHING",
  });
  assert.equal(dirname(socket), join(made.root, "state", "trace"));
  assert.equal(statSync(dirname(socket)).mode & 0o777, 0o700);
  assert.equal(statSync(dirname(mark.script)).mode & 0o777, 0o700);
  assert.equal(dirname(mark.script), join(made.root, "state", "shell"));
  assert.ok(statSync(socket).isSocket(), "the socket listens before the mark is given");
  assert.equal(socketOf(await made.marks.mark(A)), socket);
  assert.notEqual(socketOf(await made.marks.mark(B)), socket);
  // Its name is of the thread, so that a process of an earlier run reports to no other one.
  await made.marks.close();
  const again = new ThreadMarks({ stateDir: join(made.root, "state") });
  t.after(() => again.close());
  assert.equal(socketOf(await again.mark(A)), socket);
});

test("what an earlier run left in the folders is removed at the start", LIMIT, async (t) => {
  const root = shortTempDirSync("pt-");
  const sockets = join(root, "state", "trace");
  const scripts = join(root, "state", "shell");
  mkdirSync(sockets, { recursive: true, mode: 0o700 });
  mkdirSync(scripts, { recursive: true, mode: 0o700 });
  writeFileSync(join(sockets, "0123456789abcdef.sock"), "");
  // The script of a thread deleted since: nothing else removes it.
  writeFileSync(join(scripts, "0123456789abcdef.sh"), "export A='1'\n");
  const marks = new ThreadMarks({ stateDir: join(root, "state") });
  t.after(() => marks.close());
  assert.deepEqual(readdirSync(sockets), []);
  assert.deepEqual(readdirSync(scripts), []);
});

test(
  "an entry of an earlier run that cannot be removed keeps none of the others",
  LIMIT,
  async (t) => {
    const root = shortTempDirSync("pt-");
    const sockets = join(root, "state", "trace");
    const scripts = join(root, "state", "shell");
    // A folder of the name of a socket or of a script, listed before the files.
    mkdirSync(join(sockets, "0000000000000000.sock"), { recursive: true, mode: 0o700 });
    mkdirSync(join(scripts, "0000000000000000.sh"), { recursive: true, mode: 0o700 });
    writeFileSync(join(sockets, "0123456789abcdef.sock"), "");
    writeFileSync(join(scripts, "0123456789abcdef.sh"), "export A='1'\n");
    const marks = new ThreadMarks({ stateDir: join(root, "state") });
    t.after(() => marks.close());
    assert.deepEqual(readdirSync(sockets), ["0000000000000000.sock"]);
    assert.deepEqual(readdirSync(scripts), ["0000000000000000.sh"]);
  },
);

test(
  "what a thread's command writes to its socket stops neither the reader nor another thread",
  LIMIT,
  async (t) => {
    const made = rig(t);
    const socket = socketOf(await made.marks.mark(A));
    const b = await made.env(B);
    for (const line of [
      '{"event":"start","argv":["git",{"toString":1}]}',
      '{"event":"child_start","child_id":{"toString":1}}',
      '{"event":"def_repo","worktree":{"toString":1}}',
      `${"[".repeat(100_000)}`,
    ]) {
      await send(socket, `${line}\n`);
    }
    await silently(commit("b"), made.repo, b);
    await made.marks.drain();
    assert.equal(made.commits(B), 1);
    assert.equal(made.workers.length, 1, "the reader that started is the one that reads");
  },
);

test(
  "a socket whose file is gone, or is no socket, listens again at the next mark",
  LIMIT,
  async (t) => {
    const made = rig(t);
    const first = await made.marks.mark(A);
    assert.ok(first);
    const socket = socketOf(first);
    const replaced = (put: () => void) => () => {
      rmSync(socket);
      put();
    };
    for (const [name, spoil] of [
      ["removed", replaced(() => {})],
      ["a file", replaced(() => writeFileSync(socket, ""))],
      ["a link to nothing", replaced(() => symlinkSync(join(made.root, "none"), socket))],
      ["its folder removed", () => rmSync(dirname(socket), { recursive: true })],
    ] as const) {
      spoil();
      // Two ask at once, as a `!command` beside a session's start: one listening serves both.
      const marks = await Promise.all([made.marks.mark(A), made.marks.mark(A)]);
      assert.deepEqual(marks, [first, first], name);
      assert.ok(statSync(socket).isSocket(), name);
      const before = made.commits(A);
      await silently(commit(name.replaceAll(" ", "-")), made.repo, first.values);
      await made.marks.drain();
      assert.equal(made.commits(A), before + 1, name);
    }
    assert.equal(made.workers.length, 1);
  },
);

test("a folder where a socket should be marks that thread alone as unmarked", LIMIT, async (t) => {
  t.mock.method(process.stderr, "write", () => true);
  const made = rig(t);
  const socket = socketOf(await made.marks.mark(A));
  const b = await made.env(B);
  rmSync(socket);
  mkdirSync(socket);
  assert.equal(await made.marks.mark(A), null);
  await silently(commit("b"), made.repo, b);
  await made.marks.drain();
  assert.equal(made.commits(B), 1);
  assert.equal(made.workers.length, 1);
});

test("a thread's script is known by its path, in the folder of any instance", LIMIT, async (t) => {
  const home = realpathSync(shortTempDirSync("ph-"));
  const config = join(home, ".config");
  assert.equal(
    isThreadScript(join(config, "pardner", "shell", `${"0".repeat(16)}.sh`), home),
    false,
  );
  for (const folder of ["pardner", "pardner-dev", "other", "pardner_x"]) {
    mkdirSync(join(config, folder), { recursive: true });
  }
  const marks = new ThreadMarks({ stateDir: join(config, "pardner-dev") });
  t.after(() => marks.close());
  const script = (await marks.mark(A))?.script ?? "";
  assert.equal(isThreadScript(script, home), true);
  const name = "0123456789abcdef.sh";
  assert.equal(isThreadScript(join(config, "pardner", "shell", name), home), true);
  for (const theirs of [
    join(config, "other", "shell", name),
    join(config, "pardner_x", "shell", name),
    join(home, "pardner", "shell", name),
    join(config, "pardner", "scripts", name),
    join(config, "pardner", "shell", "setup.sh"),
    join(config, "pardner", "env.sh"),
    "env.sh",
    "",
  ]) {
    assert.equal(isThreadScript(theirs, home), false, theirs);
  }
  // A configuration folder that is a link: the script is named by where it leads.
  const target = join(home, "dotfiles", "bot");
  mkdirSync(target, { recursive: true });
  symlinkSync(target, join(config, "pardner-linked"));
  assert.equal(isThreadScript(join(target, "shell", name), home), true);
  // A loop of links is no folder of anyone's, and says nothing.
  symlinkSync(join(home, "loop-b"), join(home, "loop-a"));
  symlinkSync(join(home, "loop-a"), join(home, "loop-b"));
  assert.equal(isThreadScript(join(home, "loop-a", "shell", name), home), false);
});

test("git reports to the socket of its thread alone, and a terminal to none", LIMIT, async (t) => {
  const made = rig(t);
  await silently(commit("a"), made.repo, await made.env(A));
  terminal(commit("own"), made.repo);
  await silently(commit("b"), made.repo, await made.env(B));
  await made.marks.drain();
  assert.deepEqual(
    made.told.map(({ thread, process }) => [thread, process.command, process.code]),
    [
      [A, "commit", 0],
      [B, "commit", 0],
    ],
  );
  assert.equal(made.told[0]?.process.worktree, made.repo);
});

test("a state folder too deep for a socket's path uses the short folder", LIMIT, async (t) => {
  const short = shortTempDirSync("ps-");
  const root = realpathSync(tempDirSync("pardner-test-marks-"));
  const deep = join(root, "d".repeat(60), "e".repeat(60));
  const made = rig(t, { stateDir: deep, shortDir: short });
  const mark = await made.marks.mark(A);
  const socket = socketOf(mark);
  assert.equal(dirname(dirname(socket)), short);
  assert.ok(Buffer.byteLength(socket) <= 103, socket);
  assert.equal(statSync(dirname(socket)).mode & 0o777, 0o700);
  // The script stays in the state folder.
  assert.equal(dirname(mark?.script ?? ""), join(deep, "shell"));
  await silently(commit("a"), made.repo, mark?.values ?? {});
  await made.marks.drain();
  assert.equal(made.commits(A), 1);
});

test(
  "a folder that others can read, or that is a link, marks no thread and is logged",
  LIMIT,
  async (t) => {
    const logged = t.mock.method(process.stderr, "write", () => true);
    const deep = () =>
      join(realpathSync(tempDirSync("pardner-test-marks-")), "d".repeat(60), "e".repeat(60));
    for (const spoil of [
      (folder: string) => {
        mkdirSync(folder);
        chmodSync(folder, 0o755);
      },
      (folder: string) => symlinkSync(shortTempDirSync("ps-"), folder),
      (folder: string) => writeFileSync(folder, ""),
    ]) {
      const short = shortTempDirSync("ps-");
      const stateDir = deep();
      // The folder's name, as a first instance of the same state folder gets it.
      const probe = rig(t, { stateDir, shortDir: short });
      const folder = dirname(socketOf(await probe.marks.mark(A)));
      await probe.marks.close();
      spoil(folder);
      const made = rig(t, { stateDir, shortDir: short });
      assert.equal(await made.marks.mark(A), null);
      assert.equal(await made.marks.mark(B), null);
    }
    assert.ok(logged.mock.callCount() > 0);
  },
);

test("a user's own Trace2 target gets nothing from a thread's git", LIMIT, async (t) => {
  const made = rig(t);
  const target = join(made.root, "their-trace");
  const config = join(made.root, "gitconfig");
  writeFileSync(config, `[trace2]\n\teventTarget = ${target}\n`);
  const env = { ...(await made.env(A)), GIT_CONFIG_GLOBAL: config };
  await silently(commit("a"), made.repo, env);
  assert.equal(existsSync(target), false);
  await made.marks.drain();
  assert.equal(made.commits(A), 1);
});

test("a main thread that is busy stops no git of a thread", LIMIT, async (t) => {
  const made = rig(t);
  const env = gitEnv(await made.env(A));
  const done = join(made.root, "done");
  // A message of 100 KB: more than a socket holds for a reader that does not read.
  const message = join(made.root, "message");
  writeFileSync(message, `subject\n\n${"long line of the body\n".repeat(5_000)}`);
  const script = `echo a > a; git add a; git commit -qF '${message}'; echo again >> a; git add a; git commit -qm "$(head -c 100000 '${message}')"; touch '${done}'`;
  const child = spawn("/bin/sh", ["-ec", script], {
    cwd: made.repo,
    env,
    stdio: "ignore",
    detached: true,
  });
  t.after(() => {
    try {
      process.kill(-(child.pid as number), "SIGKILL");
    } catch {
      // Ended.
    }
  });
  // This thread reads nothing until git is over: the wait never goes back to the event loop.
  const still = new Int32Array(new SharedArrayBuffer(4));
  const deadline = Date.now() + 30_000;
  while (!existsSync(done) && Date.now() < deadline) Atomics.wait(still, 0, 0, 20);
  assert.ok(existsSync(done), "git waited for the main thread");
  await made.marks.drain();
  assert.equal(made.commits(A), 2);
});

test("a reader that fails is started again on every socket", LIMIT, async (t) => {
  const logged: string[] = [];
  t.mock.method(process.stderr, "write", (text: string) => logged.push(String(text)) > 0);
  const made = rig(t);
  const a = await made.env(A);
  const b = await made.env(B);
  await made.workers[0]?.terminate();
  await until(() => made.workers.length === 2, "a new reader");
  // The mark of a thread is the same: its socket listens again.
  assert.deepEqual(await made.env(A), a);
  await silently(commit("a"), made.repo, a);
  await silently(commit("b"), made.repo, b);
  await made.marks.drain();
  assert.deepEqual([made.commits(A), made.commits(B)], [1, 1]);
  assert.ok(logged.join("").includes("reader"), logged.join(""));
  assert.ok(!logged.join("").includes("commit -qm"), "nothing of a command is logged");
});

test("a reader that cannot start is given up, not started for ever", LIMIT, async (t) => {
  t.mock.method(process.stderr, "write", () => true);
  const root = realpathSync(tempDirSync("pardner-test-marks-"));
  let started = 0;
  const marks = new ThreadMarks({
    stateDir: root,
    spawn: () => {
      started += 1;
      return new Worker("process.exit(1)", { eval: true });
    },
  });
  t.after(() => marks.close());
  assert.equal(await marks.mark(A), null);
  const first = started;
  assert.ok(first > 1 && first < 10, `${first} starts`);
  // The next mark asked for tries again.
  assert.equal(await marks.mark(A), null);
  assert.ok(started > first);
});

test("a reader that is gone leaves git as without the mark", LIMIT, async (t) => {
  const made = rig(t);
  const env = await made.env(A);
  const socket = socketOf(await made.marks.mark(A));
  await made.marks.close();
  assert.equal(existsSync(socket), false);
  await silently(`${commit("a")}; git log -1 >/dev/null; git status >/dev/null`, made.repo, env);
  assert.equal(made.told.length, 0);
  // Closed for good.
  assert.equal(await made.marks.mark(A), null);
});

test("closing while git is held by its hook lets it end", LIMIT, async (t) => {
  const made = rig(t);
  holdScript(join(made.repo, ".git/hooks/post-commit"));
  const hold = tempDirSync("pardner-test-hold-");
  const running = shell(commit("a"), made.repo, { ...(await made.env(A)), HOLD: hold });
  await held(hold);
  await made.marks.close();
  release(hold);
  assert.equal((await running.done).code, 0);
  assert.equal(readFileSync(join(made.repo, "a"), "utf8"), "a\n");
});
