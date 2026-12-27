/**
 * What is kept of one git process's Trace2 stream. The streams under `test/fixtures/git/` are
 * recorded from git 2.54.0 with the variables a thread gets, their paths and ids scrubbed.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { type GitProcess, ProcessStream } from "../../../src/core/work/trace-events.ts";

const recorded = (name: string): string =>
  readFileSync(new URL(`../../fixtures/git/${name}.jsonl`, import.meta.url), "utf8");

const lines = (name: string): string[] => recorded(name).split("\n").filter(Boolean);

/** The time of the line of `name` that holds the event `event`. */
const timeOf = (name: string, event: string): number =>
  Date.parse(
    JSON.parse(lines(name).find((line) => line.includes(`"event":"${event}"`)) ?? "").time,
  );

/** What `text`, fed whole, gives: at its end, or when the connection closes at `closedAt`. */
function kept(text: string, closedAt = 0): GitProcess | null {
  const stream = new ProcessStream();
  return stream.read(text) ?? stream.closed(closedAt);
}

/** The stream of `name` up to the line that first holds `part`, that line included. */
function upTo(name: string, part: string): string {
  const all = lines(name);
  const at = all.findIndex((line) => line.includes(part));
  assert.notEqual(at, -1, part);
  return `${all.slice(0, at + 1).join("\n")}\n`;
}

const COMMIT = "commit-with-post-commit";

test("a commit: its command, worktree, times and exit code, and nothing of its arguments", () => {
  const found = kept(recorded(COMMIT));
  assert.deepEqual(found, {
    command: "commit",
    hierarchy: "commit",
    worktree: "/repos/app",
    start: timeOf(COMMIT, "version"),
    end: timeOf(COMMIT, "atexit"),
    code: 0,
    interrupted: false,
  });
  assert.ok(!JSON.stringify(found).includes("subject"));
});

test("a stream arrives in any pieces", () => {
  const stream = new ProcessStream();
  const text = recorded(COMMIT);
  const found: GitProcess[] = [];
  for (let at = 0; at < text.length; at += 7) {
    const done = stream.read(text.slice(at, at + 7));
    if (done !== null) found.push(done);
  }
  assert.deepEqual(found, [kept(text)]);
});

test("a second atexit on the same connection says nothing more, nor does its close", () => {
  // `maintenance run --detach` sends `exit` and `atexit` twice; a hook's leftover holds it open.
  const stream = new ProcessStream();
  assert.notEqual(stream.read(recorded(COMMIT)), null);
  assert.equal(stream.read(recorded(COMMIT)), null);
  assert.equal(stream.closed(1), null);
});

test("killed in its pre-commit hook: no exit code, and the commit was never written", () => {
  assert.partialDeepStrictEqual(kept(recorded("commit-killed-in-pre-commit"), 5_000), {
    command: "commit",
    end: 5_000,
    code: null,
    interrupted: true,
  });
});

test("killed once a child it does not write after was running: its commit may be there", () => {
  for (const part of ['"child_class":"hook"', '"argv":["git","maintenance"']) {
    const found = kept(upTo(COMMIT, part), 5_000);
    assert.partialDeepStrictEqual(found, { code: null, interrupted: false }, part);
  }
  // A `post-rewrite` hook runs after the commit of an amend, as `post-commit` does.
  const rewrite = upTo(COMMIT, '"child_class":"hook"').replace("post-commit", "post-rewrite");
  assert.partialDeepStrictEqual(kept(rewrite, 5_000), { interrupted: false });
});

test("killed while the editor or the signing program ran: the commit was never written", () => {
  const open = upTo("commit-killed-in-pre-commit", '"child_class":"hook"');
  for (const child of ['"child_class":"editor"', '"child_class":"?","argv":["gpg","-bsau"]']) {
    const text = open.replace('"child_class":"hook","hook_name":"pre-commit"', child);
    assert.notEqual(text, open);
    assert.partialDeepStrictEqual(kept(text, 5_000), { interrupted: true }, child);
  }
});

test("a child that ended, or that git does not wait for, does not interrupt", () => {
  const fsmonitor = upTo("commit-with-fsmonitor", '"event":"child_exit"');
  assert.partialDeepStrictEqual(kept(fsmonitor, 5_000), { interrupted: false });
  // `child_ready`: a child left running, which gets no `child_exit` (git's api-trace2).
  const ready = fsmonitor.replace('"event":"child_exit"', '"event":"child_ready"');
  assert.partialDeepStrictEqual(kept(ready, 5_000), { interrupted: false });
});

test("a command that can change no repository is not told, and no more of it is read", () => {
  for (const name of ["status", "remote-list"]) {
    const stream = new ProcessStream();
    const all = lines(name);
    const named = all.findIndex((line) => line.includes('"event":"cmd_name"'));
    assert.equal(stream.read(`${all.slice(0, named + 1).join("\n")}\n`), null);
    assert.equal(stream.done, true, name);
    assert.equal(stream.read(`${all.slice(named + 1).join("\n")}\n`), null);
    assert.equal(stream.closed(1), null);
  }
});

test("a push, and a remote that writes the list of remotes, are told", () => {
  assert.partialDeepStrictEqual(kept(recorded("push")), {
    command: "push",
    worktree: "/repos/app",
  });
  assert.partialDeepStrictEqual(kept(recorded("remote-add")), { command: "remote", code: 0 });
});

test("which `remote` writes is read from its arguments, whatever stands before them", () => {
  const add = recorded("remote-add");
  const argv = /"argv":\[[^\]]*\]/.exec(add)?.[0];
  assert.ok(argv);
  const told = (words: string[]) =>
    kept(add.replace(argv, `"argv":${JSON.stringify(words)}`)) !== null;
  for (const words of [
    ["git", "remote", "add", "o", "u"],
    [
      "/usr/bin/git",
      "-C",
      "remote",
      "-c",
      "a=b",
      "--git-dir",
      "x",
      "remote",
      "-v",
      "add",
      "o",
      "u",
    ],
    ["git", "--no-pager", "remote", "rename", "a", "b"],
    ["git", "remote", "rm", "o"],
    ["git", "remote", "remove", "o"],
    ["git", "remote", "set-url", "o", "u"],
  ]) {
    assert.equal(told(words), true, words.join(" "));
  }
  for (const words of [
    ["git", "remote"],
    ["git", "remote", "show", "add"],
    ["git", "remote", "get-url", "origin"],
    ["git", "remote", "update"],
    ["git", "-C", "add", "remote", "prune", "o"],
  ]) {
    assert.equal(told(words), false, words.join(" "));
  }
});

test("init and clone are told whatever their arguments", () => {
  for (const name of ["init", "clone"]) {
    const text = recorded("remote-add")
      .replace('"name":"remote","hierarchy":"remote"', `"name":"${name}","hierarchy":"${name}"`)
      .replace('"remote","add"', `"${name}"`);
    assert.partialDeepStrictEqual(kept(text), { command: name }, name);
  }
});

test("a line that is no event of git's is left out", () => {
  const text = `not json\n[1]\nnull\n${recorded(COMMIT)}`;
  assert.deepEqual(kept(text), kept(recorded(COMMIT)));
  // A process that says no command is nothing to read.
  assert.equal(kept(upTo(COMMIT, '"event":"start"'), 5_000), null);
});

// The stream is input: a command of the thread can write to its socket what git never says.
test("an argument that is no string writes no remote, and breaks nothing", () => {
  const add = recorded("remote-add");
  const argv = /"argv":\[[^\]]*\]/.exec(add)?.[0] ?? "";
  for (const words of ['["git",{"toString":1}]', '["git","remote","add",{"toString":1}]', "[1]"]) {
    assert.equal(kept(add.replace(argv, `"argv":${words}`)), null, words);
  }
});

test("what a read throws ends that stream alone, with nothing told", () => {
  const stream = new ProcessStream();
  assert.equal(stream.read(upTo(COMMIT, '"event":"cmd_name"')), null);
  assert.equal(stream.read(null as unknown as string), null);
  assert.equal(stream.done, true);
  assert.equal(stream.closed(1), null);
});

test("only a number names a child, and only so many children are kept", () => {
  const start = upTo(COMMIT, '"event":"cmd_name"');
  const child = (id: unknown, event = "child_start") =>
    `${JSON.stringify({ event, child_id: id, child_class: "?" })}\n`;
  const closedAfter = (text: string) => kept(start + text, 5_000)?.interrupted;
  assert.equal(closedAfter(child(0)), true, "control: a child still running interrupts");
  for (const id of ["0", null, { toString: 1 }, "x".repeat(500_000)]) {
    assert.equal(closedAfter(child(id)), false, "not a number");
  }
  // One more than is kept: once those kept have ended, the one dropped is not waited for.
  const ids = Array.from({ length: 65 }, (_, id) => id);
  const ended = ids.slice(0, 64).map((id) => child(id, "child_exit"));
  assert.equal(closedAfter(ids.map((id) => child(id)).join("") + ended.join("")), false);
  assert.equal(
    closedAfter(
      ids
        .slice(0, 64)
        .map((id) => child(id))
        .join("") + ended.slice(1).join(""),
    ),
    true,
  );
});

test("a worktree or a hierarchy longer than a path can be drops the stream", () => {
  const limit = process.platform === "linux" ? 4096 : 1024;
  const at = (worktree: string) =>
    kept(recorded(COMMIT).replace('"worktree":"/repos/app"', `"worktree":"${worktree}"`));
  // The limit counts bytes, the byte that ends a path included.
  const longest = `/${"a".repeat(limit - 2)}`;
  assert.equal(at(longest)?.worktree, longest);
  assert.equal(at(`${longest}a`), null);
  assert.equal(at(`/${"é".repeat(limit / 2)}`), null);
  const nested = recorded(COMMIT).replace(
    '"hierarchy":"commit"',
    `"hierarchy":"${"a/".repeat(limit)}commit"`,
  );
  assert.equal(kept(nested), null);
});

test("a process with no start or no end that is a time is not told", () => {
  const all = recorded(COMMIT);
  const unversioned = all.replace('"event":"version"', '"event":"other"');
  assert.equal(kept(unversioned), null);
  assert.equal(
    kept(upTo(COMMIT, '"event":"cmd_name"').replace('"version"', '"other"'), 5_000),
    null,
  );
  const badEnd = all.replaceAll(/("event":"atexit"[^\n]*"time":")[^"]*"/g, '$1never"');
  assert.notEqual(badEnd, all);
  assert.equal(kept(badEnd), null);
});
