/**
 * A `gh` that is a script in a scratch folder put first on `PATH`, so the code under test runs the
 * real `execFile` path with no network and no token. What it does is chosen per subcommand (`pr`,
 * `issue`, or `*`), or per its first two arguments joined by a space (`api graphql`) when that is
 * more exact: its stdout, stderr and exit code (late when asked), a hang, or an endless stream; every call is
 * recorded with its argv, its working folder, its stdin and the variables the tests look at.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { tempDirSync } from "./temp.ts";

/** What the fake does for a subcommand. */
export interface Behavior {
  stdout?: string;
  stderr?: string;
  code?: number;
  /** Never ends: the call writes its pid to `pids` and waits. */
  hang?: boolean;
  /** Writes without end on that stream. */
  flood?: "stdout" | "stderr";
  /** `flood`s only a call with an argument that holds this text; any other gets the answer. */
  floodWith?: string;
  /** Ends at once, without reading its stdin. */
  skipStdin?: boolean;
  /** Milliseconds between the call being recorded and its answer, so a test can hold one run open while another ends. */
  delay?: number;
  /** What its calls after the first get, one each in their order; the last one goes on. */
  next?: Behavior[];
}

/** One call of the fake. */
export interface Call {
  args: string[];
  cwd: string;
  stdin: string;
  env: Record<string, string | null>;
}

const SCRIPT = (dir: string) => `#!${process.execPath}
const fs = require("node:fs");
const dir = ${JSON.stringify(dir)};
const args = process.argv.slice(2);
const behaviors = JSON.parse(fs.readFileSync(dir + "/behavior.json", "utf8"));
const first = behaviors[args.slice(0, 2).join(" ")] ?? behaviors[args[0]] ?? behaviors["*"] ?? {};
let b = first;
if (first.next) {
  // The calls behave as one after another: a test that sets this runs none side by side.
  const file = dir + "/count";
  const count = fs.existsSync(file) ? Number(fs.readFileSync(file, "utf8")) : 0;
  fs.writeFileSync(file, String(count + 1));
  if (count > 0) b = first.next[Math.min(count, first.next.length) - 1];
}
const finish = (stdin) => {
  const names = ["GH_REPO", "GIT_DIR", "GH_PROMPT_DISABLED"];
  const env = Object.fromEntries(names.map((n) => [n, process.env[n] ?? null]));
  // The pid first: a test that sees the call can rely on the pid being there.
  if (b.hang) fs.appendFileSync(dir + "/pids", process.pid + "\\n");
  fs.appendFileSync(dir + "/calls.jsonl", JSON.stringify({ args, cwd: process.cwd(), stdin, env }) + "\\n");
  if (b.hang) {
    setInterval(() => {}, 1000);
    return;
  }
  if (b.flood && (!b.floodWith || args.some((arg) => arg.includes(b.floodWith)))) {
    const chunk = "x".repeat(65536);
    const stream = process[b.flood];
    const write = () => { while (stream.write(chunk)); stream.once("drain", write); };
    write();
    return;
  }
  const answer = () => {
    if (b.stderr) process.stderr.write(b.stderr);
    if (b.stdout) process.stdout.write(b.stdout);
    process.exitCode = b.code ?? 0;
  };
  if (b.delay) setTimeout(answer, b.delay);
  else answer();
};
if (b.skipStdin || args[0] !== "issue") finish("");
else {
  let data = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => (data += c));
  process.stdin.on("end", () => finish(data));
}
`;

export interface FakeGh {
  readonly dir: string;
  /** Sets what the fake does for each subcommand named (`*` for any other). */
  behave(behaviors: Record<string, Behavior>): void;
  calls(): Call[];
  /** The pid of every hanging call, in the order they started. */
  pids(): number[];
}

/** Puts a fake `gh` first on `PATH` for the test; the path is restored when it ends. */
export function fakeGh(t: TestContext, behaviors: Record<string, Behavior> = {}): FakeGh {
  const dir = tempDirSync("pardner-test-fake-gh-");
  const bin = join(dir, "gh");
  writeFileSync(bin, SCRIPT(dir));
  chmodSync(bin, 0o755);
  const earlier = process.env.PATH;
  process.env.PATH = `${dir}:${earlier}`;
  t.after(() => {
    process.env.PATH = earlier;
  });
  const fake: FakeGh = {
    dir,
    behave(next) {
      rmSync(join(dir, "count"), { force: true });
      writeFileSync(join(dir, "behavior.json"), JSON.stringify(next));
    },
    calls() {
      const file = join(dir, "calls.jsonl");
      if (!existsSync(file)) return [];
      return readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line) as Call);
    },
    pids() {
      const file = join(dir, "pids");
      if (!existsSync(file)) return [];
      return readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map(Number);
    },
  };
  fake.behave(behaviors);
  return fake;
}

/** A `PATH` with no `gh` on it and the machine's `git`, for the test's length. */
export function withoutGh(t: TestContext): void {
  const earlier = process.env.PATH;
  const dir = tempDirSync("pardner-test-no-gh-");
  const git = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  const quoted = `'${git.replaceAll("'", "'\\''")}'`;
  writeFileSync(join(dir, "git"), `#!/bin/sh\nexec ${quoted} "$@"\n`);
  chmodSync(join(dir, "git"), 0o755);
  process.env.PATH = dir;
  t.after(() => {
    process.env.PATH = earlier;
  });
}
