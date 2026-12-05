/**
 * `ChatInbound.panelCommit`: one commit of the channel's repository read with real git in scratch
 * repositories (never a stub of the code under test): its head, its files and their diffs, the three
 * bounds, the refusals and the runs' exact arguments. The design is `2026-12-04-commit-window-design.md`
 * (section 3 and the tests of section 6); the git cases were probed by its reviewers on git 2.54.0.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import type { GithubCommitDetail, PanelAbout } from "../../../src/chat/seam.ts";
import {
  type CommitReads,
  commitDetail,
  LIST_BYTES,
  PATCH_BYTES,
} from "../../../src/core/flows/commit-detail.ts";
import * as texts from "../../../src/core/texts.ts";
import { named } from "../../../src/core/texts.ts";
import { setWriter } from "../../../src/log.ts";
import { git, gitEnv, gitInit } from "../../support/git-layouts.ts";
import { MessagesWorld, PLAIN_NAMES, WithFolderTrust } from "./messages-world.ts";

const SECOND = 1000;
const refused = (answer: unknown): string | null =>
  typeof answer === "object" && answer !== null && "refusal" in answer
    ? String(answer.refusal)
    : null;

/** The nearest folder at or above the asked one with a `.git`, trusted when `agent` says so. */
function locatingUp(agent: WithFolderTrust): void {
  agent.trustedRepository = async (folder) => {
    for (let root = folder; ; root = dirname(root)) {
      const entry = join(root, ".git");
      if (existsSync(entry)) {
        return agent.trusted.has(root)
          ? { root, key: root, gitDir: entry, insideGitDir: false }
          : null;
      }
      if (dirname(root) === root) return null;
    }
  };
}

/** `git` for `PATH`: every call appended to one log (one write each), and `show` held for ever when `hang` names a marker file. */
function spyGit(t: TestContext, hang?: string) {
  const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  const dir = mkdtempSync(join(tmpdir(), "pardner-spy-git-"));
  const log = join(dir, "calls");
  writeFileSync(log, "");
  const held =
    hang === undefined
      ? ""
      : `for a in "$@"; do [ "$a" = show ] && { : > ${hang}; exec sleep 600; }; done\n`;
  writeFileSync(
    join(dir, "git"),
    `#!/bin/sh\nIFS=$(printf '\\037'); printf '%s\\n' "$*" >> ${log}\nunset IFS\n${held}exec ${real} "$@"\n`,
  );
  chmodSync(join(dir, "git"), 0o755);
  const earlier = process.env.PATH;
  process.env.PATH = `${dir}:${earlier}`;
  t.after(() => {
    process.env.PATH = earlier;
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    /** The arguments of each call the daemon's `runGit` made, after the `-c core.fsmonitor=false --git-dir <dir>` it puts first. */
    calls: (): string[][] =>
      readFileSync(log, "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => line.split("\u001f"))
        .filter(
          (args) =>
            args[0] === "-c" && args[1] === "core.fsmonitor=false" && args[2] === "--git-dir",
        )
        .map((args) => args.slice(4)),
  };
}

/** `git` for `PATH` that runs `rule` (shell) first: the rule may exit or print in place of git, else git runs as it is. */
function shimGit(t: TestContext, rule: string) {
  const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  const dir = mkdtempSync(join(tmpdir(), "pardner-shim-git-"));
  writeFileSync(join(dir, "git"), `#!/bin/sh\n${rule}\nexec ${real} "$@"\n`);
  chmodSync(join(dir, "git"), 0o755);
  const earlier = process.env.PATH;
  process.env.PATH = `${dir}:${earlier}`;
  t.after(() => {
    process.env.PATH = earlier;
    rmSync(dir, { recursive: true, force: true });
  });
}

/** The lines the daemon's log gets while the test runs. */
function logLines(t: TestContext): string[] {
  const lines: string[] = [];
  const earlier = setWriter((line) => lines.push(line));
  t.after(() => setWriter(earlier));
  return lines;
}

async function commitWorld(t: TestContext) {
  const agent = new WithFolderTrust();
  locatingUp(agent);
  const world = await MessagesWorld.make(t, { agent, diff: true, fileLimit: 10_000_000 });
  const work = join(world.folder, "work");
  mkdirSync(work, { recursive: true });
  world.state.bind(world.channel, work);
  const about: PanelAbout = { channel: world.channel };
  const inbound = world.inboundWith(world.clock);
  gitInit(work);
  git(work, "remote", "add", "origin", "https://github.com/alice/demo.git");
  // The owner's global hook that asks a branch's commits for a `PR:` trailer is no part of these repositories.
  git(work, "config", "hook.pr-trailer.enabled", "false");
  // A commit of thousands of files starts a detached `git maintenance run --auto`, which writes into the folder the test removes.
  git(work, "config", "maintenance.auto", "false");
  agent.trusted.add(work);
  const write = (name: string, content: string | Buffer) => {
    mkdirSync(dirname(join(work, name)), { recursive: true });
    writeFileSync(join(work, name), content);
  };
  const commit = (message = "change") => {
    git(work, "add", "-A");
    git(work, "commit", "-q", "--allow-empty", "-m", message);
    return git(work, "rev-parse", "HEAD");
  };
  const read = async (sha: string): Promise<GithubCommitDetail> => {
    const answer = await inbound.panelCommit?.(about, sha);
    assert.ok(answer);
    assert.equal(refused(answer), null);
    return answer as GithubCommitDetail;
  };
  const ask = async (sha: string) => {
    const answer = await inbound.panelCommit?.(about, sha);
    assert.ok(answer);
    return answer;
  };
  return { world, agent, work, about, inbound, write, commit, read, ask };
}

/** A commit object written by hand: its header lines (`author`, `gpgsig`) as given, on `tree`. */
function rawCommit(
  work: string,
  header: string[],
  message: string,
  tree = git(work, "rev-parse", "HEAD^{tree}"),
  encoding: BufferEncoding = "utf8",
): string {
  const body = `tree ${tree}\n${header.join("\n")}\n\n${message}\n`;
  return execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], {
    cwd: work,
    env: gitEnv(),
    input: Buffer.from(body, encoding),
    encoding: "utf8",
  }).trim();
}

const lines = (count: number, tag: string) =>
  Array.from({ length: count }, (_, n) => `line-${String(n).padStart(5, "0")}-${tag}`).join("\n") +
  "\n";

test("a root commit shows every file as added, with its head, and a later one only what it changed", async (t) => {
  const { write, commit, read } = await commitWorld(t);
  write("a.txt", "one\ntwo\n");
  const root = await read(commit("the root"));
  assert.deepEqual(root.parents, []);
  assert.equal(root.message, "the root");
  assert.equal(root.messageCut, false);
  assert.deepEqual([root.author, root.committer], ["alice", "alice"]);
  assert.match(root.authorDate, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-Z]/);
  assert.deepEqual(root.files, [
    {
      path: "a.txt",
      status: "A",
      added: 2,
      removed: 0,
      binary: false,
      hunks: "@@ -0,0 +1,2 @@\n+one\n+two",
      cut: false,
    },
  ]);
  assert.equal(root.filesCut, false);
  write("a.txt", "one\nTWO\n");
  write("b.txt", "b\n");
  const second = await read(commit("two files\n\nA body line.\nAnother.\n"));
  assert.equal(second.message, "two files\n\nA body line.\nAnother.");
  assert.deepEqual(second.parents, [root.sha]);
  assert.deepEqual(
    second.files.map((f) => [f.path, f.status, f.added, f.removed]),
    [
      ["a.txt", "M", 1, 1],
      ["b.txt", "A", 1, 0],
    ],
  );
  assert.equal(second.files[0]?.hunks, "@@ -1,2 +1,2 @@\n one\n-two\n+TWO");
});

test("a merge shows its own changes against the first parent, an empty commit shows no file", async (t) => {
  const { work, write, commit, read } = await commitWorld(t);
  write("base.txt", "base\n");
  commit("base");
  git(work, "switch", "-q", "-c", "side");
  write("side.txt", "side\n");
  commit("side");
  git(work, "switch", "-q", "main");
  write("main.txt", "main\n");
  commit("main");
  git(work, "merge", "-q", "--no-ff", "-m", "merge side", "side");
  const merge = await read(git(work, "rev-parse", "HEAD"));
  assert.equal(merge.parents.length, 2);
  assert.deepEqual(
    merge.files.map((f) => [f.path, f.status]),
    [["side.txt", "A"]],
  );
  const empty = await read(commit("nothing"));
  assert.deepEqual(empty.files, []);
  assert.equal(empty.filesCut, false);
});

test("a rename is one entry with both names, with its edit when it has one, and none when it has not", async (t) => {
  const { work, write, commit, read } = await commitWorld(t);
  const body = lines(30, "x");
  write("old.txt", body);
  write("same.txt", body.replace("line-00003", "other-00003").replace("-x", "-y"));
  commit("base");
  git(work, "mv", "old.txt", "new.txt");
  const pure = await read(commit("pure rename"));
  assert.deepEqual(pure.files, [
    {
      path: "new.txt",
      oldPath: "old.txt",
      status: "R",
      added: 0,
      removed: 0,
      binary: false,
      hunks: "",
      cut: false,
    },
  ]);
  git(work, "mv", "new.txt", "moved.txt");
  write("moved.txt", body.replace("line-00010-x", "line-00010-EDITED"));
  const edited = await read(commit("rename with an edit"));
  const [file] = edited.files;
  assert.deepEqual([file?.path, file?.oldPath, file?.status], ["moved.txt", "new.txt", "R"]);
  assert.deepEqual([file?.added, file?.removed], [1, 1]);
  assert.match(file?.hunks ?? "", /^@@ .*\n(?:.*\n)*\+line-00010-EDITED/);
});

test("a binary file has its mark and no diff, and the file after it keeps its own", async (t) => {
  const { write, commit, read } = await commitWorld(t);
  write("a.bin", Buffer.from([0, 1, 2, 3, 0, 255]));
  write("z.txt", "z\n");
  const detail = await read(commit("binary"));
  assert.deepEqual(
    detail.files.map((f) => [f.path, f.binary, f.added, f.removed, f.hunks]),
    [
      ["a.bin", true, 0, 0, ""],
      ["z.txt", false, 1, 0, "@@ -0,0 +1 @@\n+z"],
    ],
  );
});

test("a file named with a quote and a newline keeps its name, and its diff stays with it", async (t) => {
  const { write, commit, read } = await commitWorld(t);
  const odd = 'a"b\nc.txt';
  write(odd, "odd\n");
  write("z.txt", "z\n");
  const detail = await read(commit("odd name"));
  assert.deepEqual(
    detail.files.map((f) => [f.path, f.hunks]),
    [
      [odd, "@@ -0,0 +1 @@\n+odd"],
      ["z.txt", "@@ -0,0 +1 @@\n+z"],
    ],
  );
});

test("a typechange is one entry with both chunks, removal first, and the next file's diff is its own", async (t) => {
  const { work, write, commit, read } = await commitWorld(t);
  symlinkSync("target", join(work, "m"));
  write("z.txt", "z\n");
  commit("link");
  unlinkSync(join(work, "m"));
  write("m", "now a file\n");
  write("z.txt", "z\nzz\n");
  const detail = await read(commit("typechange"));
  assert.deepEqual(
    detail.files.map((f) => [f.path, f.status]),
    [
      ["m", "T"],
      ["z.txt", "M"],
    ],
  );
  const hunks = detail.files[0]?.hunks ?? "";
  assert.ok(
    hunks.indexOf("-target") >= 0 && hunks.indexOf("-target") < hunks.indexOf("+now a file"),
  );
  assert.equal(detail.files[1]?.hunks, "@@ -1 +1,2 @@\n z\n+zz");
});

test("a submodule change is one entry with its own lines even when the repository's config says diff.submodule=log", async (t) => {
  const { work, write, commit, read } = await commitWorld(t);
  const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), "pardner-sub-")));
  t.after(() => rmSync(elsewhere, { recursive: true, force: true }));
  const sub = join(elsewhere, "sub");
  gitInit(sub);
  git(sub, "commit", "-q", "--allow-empty", "-m", "s1");
  git(work, "submodule", "add", "-q", sub, "sub");
  write("a.txt", "a\n");
  commit("with a submodule");
  git(work, "config", "diff.submodule", "log");
  git(join(work, "sub"), "commit", "-q", "--allow-empty", "-m", "s2");
  write("z.txt", "z\n");
  const detail = await read(commit("bump"));
  assert.deepEqual(
    detail.files.map((f) => [f.path, f.status]),
    [
      ["sub", "M"],
      ["z.txt", "A"],
    ],
  );
  assert.match(detail.files[0]?.hunks ?? "", /\+Subproject commit /);
  assert.equal(detail.files[1]?.hunks, "@@ -0,0 +1 @@\n+z");
});

test("an empty file added or deleted has no diff and keeps its status", async (t) => {
  const { write, commit, work, read } = await commitWorld(t);
  write("empty.txt", "");
  const added = await read(commit("empty added"));
  assert.deepEqual(
    added.files.map((f) => [f.path, f.status, f.hunks, f.binary]),
    [["empty.txt", "A", "", false]],
  );
  unlinkSync(join(work, "empty.txt"));
  const deleted = await read(commit("empty deleted"));
  assert.deepEqual(
    deleted.files.map((f) => [f.path, f.status, f.hunks]),
    [["empty.txt", "D", ""]],
  );
});

test("a unit separator in an author's name moves no later field of the head", async (t) => {
  const { work, write, commit, read } = await commitWorld(t);
  write("a.txt", "a\n");
  commit("base");
  const sha = rawCommit(
    work,
    [
      `parent ${git(work, "rev-parse", "HEAD")}`,
      "author Ev\u001fil <e@example.com> 1700000000 +0000",
      "committer Bo\u001fb <c@example.com> 1700000060 +0000",
    ],
    "subject\n\nbody",
  );
  const detail = await read(sha);
  assert.deepEqual(
    [detail.author, detail.authorDate, detail.committer, detail.committerDate],
    ["Ev\u001fil", "2023-11-14T22:13:20Z", "Bo\u001fb", "2023-11-14T22:14:20Z"],
  );
  assert.equal(detail.message, "subject\n\nbody");
});

test("non-ASCII text comes through, a message in another encoding is read as UTF-8", async (t) => {
  const { work, write, commit, read } = await commitWorld(t);
  write("café.txt", "naïve 🙂\n");
  const utf8 = await read(commit("café"));
  assert.equal(utf8.message, "café");
  assert.deepEqual(
    utf8.files.map((f) => [f.path, f.hunks]),
    [["café.txt", "@@ -0,0 +1 @@\n+naïve 🙂"]],
  );
  // Latin-1 bytes under an `encoding` header, as a repository with `i18n.commitEncoding` writes them.
  const latin = rawCommit(
    work,
    [
      `parent ${git(work, "rev-parse", "HEAD")}`,
      "author a <a@e> 1700000000 +0000",
      "committer a <a@e> 1700000000 +0000",
      "encoding ISO-8859-1",
    ],
    "caf\u00e9 au lait",
    undefined,
    "latin1",
  );
  assert.equal((await read(latin)).message, "café au lait");
});

test("a message of 1 MiB is cut at 64 KiB and says so; one under the cap is whole", async (t) => {
  const { work, write, commit, read } = await commitWorld(t);
  write("a.txt", "a\n");
  const big = `${"word ".repeat(4)}\n${"0123456789abcdef".repeat(64 * 1024)}`;
  const file = join(realpathSync(mkdtempSync(join(tmpdir(), "pardner-message-"))), "message");
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  writeFileSync(file, big);
  git(work, "add", "-A");
  git(work, "commit", "-q", "-F", file);
  const sha = git(work, "rev-parse", "HEAD");
  const detail = await read(sha);
  assert.equal(detail.messageCut, true);
  assert.ok(Buffer.byteLength(detail.message) <= 64 * 1024);
  assert.ok(detail.message.startsWith("word word word word\n0123456789abcdef"));
  assert.equal(detail.files.length, 1, "the files are read though the message is cut");
  write("b.txt", "b\n");
  const small = await read(commit("m".repeat(60 * 1024)));
  assert.equal(small.messageCut, false);
  assert.equal(small.message.length, 60 * 1024);
});

test("a file of 100 KiB keeps its first 64 KiB on whole lines and is cut", async (t) => {
  const { write, commit, read } = await commitWorld(t);
  write("big.txt", lines(4000, "abcdefghijklmnop"));
  write("small.txt", "s\n");
  const detail = await read(commit("big file"));
  const [big, small] = detail.files;
  assert.equal(big?.cut, true);
  const hunks = big?.hunks ?? "";
  assert.ok(Buffer.byteLength(hunks) <= 64 * 1024);
  assert.ok(Buffer.byteLength(hunks) > 64 * 1024 - 100, "it keeps what fits");
  for (const line of hunks.split("\n").slice(1)) {
    assert.match(line, /^\+line-\d{5}-abcdefghijklmnop$/, "only whole lines");
  }
  assert.deepEqual([big?.added, big?.removed], [4000, 0], "the counts are of the whole file");
  assert.equal(small?.hunks, "@@ -0,0 +1 @@\n+s");
  assert.equal(small?.cut, false);
});

test("a patch over 512 KiB in all leaves the later files with no diff and the file it fell in cut on whole lines", async (t) => {
  const { write, commit, read } = await commitWorld(t);
  for (let n = 0; n < 12; n++)
    write(`f${String(n).padStart(2, "0")}.txt`, lines(4000, "abcdefghijklmnop"));
  const detail = await read(commit("twelve big files"));
  assert.equal(detail.files.length, 12);
  const withDiff = detail.files.filter((f) => f.hunks !== null);
  assert.ok(withDiff.length >= 4 && withDiff.length < 12, `files with a diff: ${withDiff.length}`);
  for (const file of withDiff) {
    assert.equal(file.cut, true);
    for (const line of (file.hunks ?? "").split("\n").slice(1)) {
      assert.match(line, /^\+line-\d{5}-abcdefghijklmnop$/);
    }
  }
  const last = detail.files.at(-1);
  assert.deepEqual([last?.hunks, last?.cut], [null, false]);
  assert.deepEqual([last?.added, last?.removed], [4000, 0], "the counts stay");
  // The files after the cut one are in order: no diff of one is another's.
  const nulls = detail.files.map((f) => f.hunks === null);
  assert.deepEqual(
    nulls,
    [...nulls].sort((a, b) => Number(a) - Number(b)),
  );
});

test("300 files are all shown, 301 are cut at 300 and say so", async (t) => {
  const { write, commit, read } = await commitWorld(t);
  for (let n = 0; n < 300; n++) write(`d/f${String(n).padStart(3, "0")}.txt`, `${n}\n`);
  const exact = await read(commit("300"));
  assert.equal(exact.files.length, 300);
  assert.equal(exact.filesCut, false);
  assert.equal(exact.files[299]?.hunks, "@@ -0,0 +1 @@\n+299");
  for (let n = 0; n < 301; n++) write(`e/f${String(n).padStart(3, "0")}.txt`, `${n}\n`);
  const over = await read(commit("301"));
  assert.equal(over.files.length, 300);
  assert.equal(over.filesCut, true);
});

test("a commit of 5,000 files with paths of about 33 characters shows 300 files: the raw list is capped, the numstat list is whole", async (t) => {
  const { write, commit, read } = await commitWorld(t);
  for (let n = 1; n <= 5000; n++) write(`src/components/widgets/file-${n}.ts`, `${n}\n`);
  const detail = await read(commit("import"));
  assert.equal(detail.files.length, 300);
  assert.equal(detail.filesCut, true);
  assert.ok(detail.files.every((f) => f.hunks?.startsWith("@@ ")));
});

/** A raw record, as `git show --raw -z` writes one. */
const rawRecord = (path: string) => `:000000 100644 0000000 1234567 A\0${path}\0`;
const numRecord = (path: string) => `1\t0\t${path}\0`;
const SHA = "a".repeat(40);
const head = [SHA, "", "n", "2023-01-01T00:00:00Z", "n", "2023-01-01T00:00:00Z", "msg"].join("\0");
/** A run's output as `readGit` gives it: whole, or killed at its cap. */
const full = (text: string) => ({ text, capped: false });
const cutAt = (text: string) => ({ text, capped: true });
const A_PATCH =
  "diff --git a/a b/a\nnew file mode 100644\n--- /dev/null\n+++ b/a\n@@ -0,0 +1 @@\n+a\n";

test("a raw read capped inside a record drops that record and pairs the rest with the numstat read", () => {
  const names = Array.from({ length: 5000 }, (_, n) => `src/components/widgets/file-${n}.ts`);
  const whole = names.map(rawRecord).join("");
  const cut = whole.slice(0, LIST_BYTES + 10);
  const detail = commitDetail(SHA, {
    head: full(head),
    raw: cutAt(cut),
    numstat: cutAt(names.map(numRecord).join("").slice(0, 100)),
    patch: cutAt(""),
  });
  // Both reads are cut here, so the paired entries are the whole records the shorter has.
  assert.ok(detail !== null);
  assert.equal(detail.filesCut, true);
  assert.equal(detail.files.length, 2, "two whole numstat records in 100 bytes");
  assert.deepEqual(
    detail.files.map((f) => f.path),
    names.slice(0, 2),
  );
});

test("a capped read with no whole record is not read, and nor are two whole reads of different record counts", () => {
  const long = `${"x".repeat(LIST_BYTES + 5)}`;
  const reads = (patch: Partial<CommitReads>): CommitReads => ({
    head: full(head),
    raw: full(rawRecord("a")),
    numstat: full(numRecord("a")),
    patch: full(A_PATCH),
    ...patch,
  });
  assert.ok(commitDetail(SHA, reads({})) !== null);
  assert.equal(
    commitDetail(SHA, reads({ raw: cutAt(`:000000 100644 0000000 1234567 A\0${long}`) })),
    null,
  );
  assert.equal(commitDetail(SHA, reads({ numstat: cutAt(long) })), null);
  assert.equal(commitDetail(SHA, reads({ numstat: full(numRecord("a") + numRecord("b")) })), null);
  assert.equal(
    commitDetail(SHA, reads({ head: full(head.replace(SHA, "b".repeat(40))) })),
    null,
    "%H differs",
  );
  assert.equal(commitDetail(SHA, reads({ head: full(`${SHA}\0\0n`) })), null, "a field is missing");
  assert.equal(commitDetail(SHA, reads({ patch: null })), null);
});

test("a patch that git printed whole must be used up by the files: more or fewer chunks than the names imply is not one commit", () => {
  const two = rawRecord("a") + rawRecord("b");
  const twoCounts = numRecord("a") + numRecord("b");
  const typechange = ":120000 100644 1234567 7654321 T\0l\0";
  const reads = (patch: string, raw = two, numstat = twoCounts) => ({
    head: full(head),
    raw: full(raw),
    numstat: full(numstat),
    patch: full(patch),
  });
  const chunk = (name: string) => `diff --git a/${name} b/${name}\n@@ -0,0 +1 @@\n+x\n`;
  assert.ok(commitDetail(SHA, reads(chunk("a") + chunk("b"))) !== null, "two names, two chunks");
  assert.equal(commitDetail(SHA, reads(chunk("a"))), null, "a chunk short");
  assert.equal(
    commitDetail(SHA, reads(chunk("a") + chunk("b") + chunk("c"))),
    null,
    "a chunk over",
  );
  assert.equal(commitDetail(SHA, reads("")), null, "no chunk at all");
  assert.ok(commitDetail(SHA, reads(chunk("l") + chunk("l"), typechange, numRecord("l"))) !== null);
  assert.equal(
    commitDetail(SHA, reads(chunk("l"), typechange, numRecord("l"))),
    null,
    "a typechange is two chunks",
  );
  // A capped patch ends inside its last chunk: fewer chunks than names is how it looks.
  assert.ok(
    commitDetail(SHA, { ...reads(""), patch: cutAt(chunk("a")) }) !== null,
    "a capped patch may stop short",
  );
  // A capped raw list holds fewer names than the patch's chunks, never more.
  assert.ok(
    commitDetail(SHA, { ...reads(chunk("a") + chunk("b") + chunk("c")), raw: cutAt(two) }) !== null,
    "a capped raw list, a whole patch of more files",
  );
  assert.equal(
    commitDetail(SHA, { ...reads(chunk("a")), raw: cutAt(two) }),
    null,
    "a whole patch with fewer chunks than the whole names of a capped list",
  );
});

test("a patch read that ends before the last file's first hunk leaves that file with no diff, not an empty one", () => {
  const whole =
    "diff --git a/a b/a\nnew file mode 100644\n--- /dev/null\n+++ b/a\n@@ -0,0 +1 @@\n+a\n";
  // The second chunk is only header lines, the last of them cut by the cap.
  const patch = `${whole}diff --git a/b b/b\nindex ${"x".repeat(PATCH_BYTES)}`;
  const detail = commitDetail(SHA, {
    head: full(head),
    raw: full(rawRecord("a") + rawRecord("b")),
    numstat: full(numRecord("a") + numRecord("b")),
    patch: cutAt(patch),
  });
  assert.deepEqual(
    detail?.files.map((f) => [f.path, f.hunks, f.cut]),
    [
      ["a", "@@ -0,0 +1 @@\n+a", false],
      ["b", null, false],
    ],
  );
});

test("a hash that is not 40 to 64 lowercase hex characters is refused, and no git runs", async (t) => {
  const spy = spyGit(t);
  const { ask } = await commitWorld(t);
  for (const bad of [
    "",
    "abc",
    "a".repeat(39),
    "a".repeat(65),
    "A".repeat(40),
    `-${"a".repeat(39)}`,
    `${"a".repeat(40)}^{tree}`,
    `${"a".repeat(40)} --output=x`,
    "g".repeat(40),
  ]) {
    assert.equal(refused(await ask(bad)), texts.COMMIT_NOT_A_COMMIT, JSON.stringify(bad));
  }
  assert.deepEqual(spy.calls(), []);
});

test("a blob's hash and an absent hash are not found, though a file of the work tree is named like the revision", async (t) => {
  const { work, write, commit, ask } = await commitWorld(t);
  write("a.txt", "a\n");
  commit("base");
  const absent = "0123456789abcdef0123456789abcdef01234567";
  write(`${absent}^{commit}`, "planted\n");
  commit("planted");
  assert.equal(refused(await ask(absent)), texts.COMMIT_NOT_FOUND);
  const blob = git(work, "rev-parse", "HEAD:a.txt");
  assert.equal(refused(await ask(blob)), texts.COMMIT_NOT_FOUND);
  assert.equal(refused(await ask("0".repeat(64))), texts.COMMIT_NOT_FOUND, "a 64-character hash");
});

test("a commit is read though a file of the work tree is named like its revision, which git would call ambiguous without --", async (t) => {
  const { write, commit, read } = await commitWorld(t);
  write("a.txt", "a\n");
  const sha = commit("one");
  write(`${sha}^{commit}`, "planted\n");
  const detail = await read(sha);
  assert.deepEqual(
    detail.files.map((f) => f.path),
    ["a.txt"],
  );
});

test("the runs are the design's: five of them, each with --no-lazy-fetch first, the revision and -- last", async (t) => {
  const spy = spyGit(t);
  const { write, commit, read } = await commitWorld(t);
  write("a.txt", "a\n");
  const sha = commit("one");
  const before = spy.calls().length;
  await read(sha);
  const runs = spy
    .calls()
    .slice(before)
    .filter((args) => args[0] === "--no-lazy-fetch");
  assert.equal(runs.length, 5);
  const rev = `${sha}^{commit}`;
  const lazy = "--no-lazy-fetch";
  const files = [
    "-z",
    "--root",
    "-M",
    "--format=",
    "--diff-merges=first-parent",
    "--submodule=short",
    "--no-show-signature",
  ];
  const expected = [
    [lazy, "rev-parse", "--verify", "--quiet", rev, "--"],
    [
      lazy,
      "show",
      "-s",
      "--no-show-signature",
      "--encoding=UTF-8",
      "--format=%H%x00%P%x00%an%x00%aI%x00%cn%x00%cI%x00%B",
      rev,
      "--",
    ],
    [lazy, "show", "--raw", ...files, rev, "--"],
    [lazy, "show", "--numstat", ...files, rev, "--"],
    [
      lazy,
      "show",
      "--patch",
      "--root",
      "-M",
      "--format=",
      "--diff-merges=first-parent",
      "--submodule=short",
      "--no-color",
      "--no-textconv",
      "--no-ext-diff",
      "--no-show-signature",
      "--unified=3",
      rev,
      "--",
    ],
  ];
  const key = (args: string[]) => args.join("\u0000");
  assert.deepEqual(runs.map(key).sort(), expected.map(key).sort());
});

test("a repository the owner never trusted runs no git at all", async (t) => {
  const spy = spyGit(t);
  const { agent, work, write, commit, ask } = await commitWorld(t);
  write("a.txt", "a\n");
  const sha = commit("one");
  agent.trusted.delete(work);
  const before = spy.calls().length;
  assert.equal(refused(await ask(sha)), named(texts.GITHUB_UNTRUSTED, PLAIN_NAMES));
  assert.equal(spy.calls().length, before, "not even a rev-parse");
});

test("a folder with no GitHub remote, and a channel with no folder, are refused before the commit is read", async (t) => {
  const spy = spyGit(t);
  const { world, inbound, work, write, commit, ask } = await commitWorld(t);
  write("a.txt", "a\n");
  const sha = commit("one");
  git(work, "remote", "set-url", "origin", "https://gitlab.com/alice/demo.git");
  assert.equal(refused(await ask(sha)), texts.GITHUB_NO_REMOTE);
  assert.ok(spy.calls().every((args) => !args.includes("show") && !args.includes("rev-parse")));
  assert.equal(
    refused(await inbound.panelCommit?.({ channel: "ab".repeat(16) }, sha)),
    texts.PANEL_NO_FOLDER,
  );
  assert.equal(world.state.unbind(world.channel), true);
  assert.equal(refused(await ask(sha)), texts.PANEL_NO_FOLDER);
});

test("a commit that takes too long is refused with the sentence for it, when the clock passes the 20 seconds", async (t) => {
  const marker = join(realpathSync(mkdtempSync(join(tmpdir(), "pardner-hang-"))), "started");
  t.after(() => rmSync(dirname(marker), { recursive: true, force: true }));
  const { world, inbound, about, write, commit } = await commitWorld(t);
  write("a.txt", "a\n");
  const sha = commit("one");
  spyGit(t, marker);
  const lines = logLines(t);
  const pending = inbound.panelCommit?.(about, sha);
  const deadline = Date.now() + 20 * SECOND;
  while (!existsSync(marker)) {
    assert.ok(Date.now() < deadline, "a show started");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await world.clock.advance(20);
  assert.equal(refused(await pending), texts.COMMIT_UNREAD);
  assert.deepEqual(
    lines
      .filter((line) => line.includes("could not read a commit"))
      .map((l) => l.replace(/^.*?WARNING /, "")),
    ["pardner.core.flows: could not read a commit: timed out"],
  );
});

test("a partial clone whose blobs are missing is refused and fetches nothing", async (t) => {
  const { world, agent, ask } = await commitWorld(t);
  const base = realpathSync(mkdtempSync(join(tmpdir(), "pardner-partial-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const origin = join(base, "origin");
  gitInit(origin);
  writeFileSync(join(origin, "a.txt"), "a\n");
  git(origin, "add", "-A");
  git(origin, "commit", "-q", "-m", "one");
  writeFileSync(join(origin, "a.txt"), "a\nb\n");
  git(origin, "add", "-A");
  git(origin, "commit", "-q", "-m", "two");
  git(origin, "config", "uploadpack.allowFilter", "true");
  const clone = join(base, "clone");
  // The promisor remote is a local path: a fetch that slipped through would succeed, and show in the count.
  git(
    base,
    "clone",
    "-q",
    "--filter=blob:none",
    "--no-checkout",
    "-o",
    "promisor",
    `file://${origin}`,
    clone,
  );
  git(clone, "remote", "add", "origin", "https://github.com/alice/demo.git");
  agent.trusted.add(clone);
  world.state.bind(world.channel, clone);
  const missing = () =>
    git(clone, "rev-list", "--objects", "--missing=print", "--all")
      .split("\n")
      .filter((line) => line.startsWith("?")).length;
  const before = missing();
  assert.ok(before > 0, "the clone lacks its blobs");
  const sha = git(clone, "rev-parse", "HEAD");
  assert.equal(refused(await ask(sha)), texts.COMMIT_UNREAD);
  assert.equal(missing(), before);
});

test("a repository's own configuration starts nothing: no external diff, textconv driver or signature check", async (t) => {
  const { work, write, commit, read } = await commitWorld(t);
  const marks = realpathSync(mkdtempSync(join(tmpdir(), "pardner-marks-")));
  t.after(() => rmSync(marks, { recursive: true, force: true }));
  const script = join(marks, "mark.sh");
  writeFileSync(
    script,
    `#!/bin/sh\necho "$0 $*" >> ${join(marks, "MARK")}\ncat "$1" 2>/dev/null\nexit 0\n`,
  );
  chmodSync(script, 0o755);
  write("x.t", "1\n");
  write("y.txt", "1\n");
  write(".gitattributes", "*.t diff=mk\n*.txt diff=ext\n");
  commit("base");
  write("x.t", "2\n");
  write("y.txt", "2\n");
  const parent = git(work, "rev-parse", "HEAD");
  // A commit that carries a signature header, so that `--show-signature` would run the gpg program.
  git(work, "add", "-A");
  const signed = rawCommit(
    work,
    [
      `parent ${parent}`,
      "author a <a@e> 1700000000 +0000",
      "committer a <a@e> 1700000000 +0000",
      "gpgsig -----BEGIN PGP SIGNATURE-----",
      " ",
      " abc",
      " -----END PGP SIGNATURE-----",
    ],
    "signed",
    git(work, "write-tree"),
  );
  git(work, "config", "diff.external", script);
  git(work, "config", "diff.mk.textconv", script);
  git(work, "config", "diff.ext.command", script);
  git(work, "config", "gpg.program", script);
  git(work, "config", "log.showSignature", "true");
  git(work, "config", "core.fsmonitor", script);
  const detail = await read(signed);
  assert.deepEqual(
    detail.files.map((f) => f.path),
    ["x.t", "y.txt"],
  );
  assert.equal(existsSync(join(marks, "MARK")), false, "no configured program ran");
});

test("the same commit read twice gives the same answer", async (t) => {
  const { write, commit, read } = await commitWorld(t);
  write("a.txt", "a\n");
  const sha = commit("one");
  assert.deepEqual(await read(sha), await read(sha));
});

test("a Latin-1 file in a patch git printed whole does not mark the next file's diff cut", async (t) => {
  const { write, commit, read } = await commitWorld(t);
  // 1,900 lines of 100 Latin-1 bytes: about 190 KiB, under the 512 KiB cap, but 3 bytes each once decoded.
  const line = Buffer.concat([Buffer.alloc(100, 0xe9), Buffer.from("\n")]);
  write("latin.txt", Buffer.concat(Array.from({ length: 1900 }, () => line)));
  write("z.txt", "z\n");
  const detail = await read(commit("latin"));
  const z = detail.files.find((f) => f.path === "z.txt");
  assert.equal(z?.hunks, "@@ -0,0 +1 @@\n+z");
  assert.equal(z?.cut, false);
});

test("a 30 KiB message of Latin-1 bytes that git printed whole is not cut", async (t) => {
  const { work, write, read } = await commitWorld(t);
  write("a.txt", "a\n");
  git(work, "add", "-A");
  const message = Buffer.concat([
    Buffer.from("subject\n\n"),
    Buffer.alloc(30 * 1024, 0xe9),
    Buffer.from("\n"),
  ]);
  const sha = execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], {
    cwd: work,
    env: gitEnv(),
    input: Buffer.concat([
      Buffer.from(
        `tree ${git(work, "write-tree")}\nauthor a <a@e> 1700000000 +0000\ncommitter a <a@e> 1700000000 +0000\n\n`,
      ),
      message,
    ]),
    encoding: "utf8",
  }).trim();
  assert.equal((await read(sha)).messageCut, false);
});

test("a 100 KiB message of Latin-1 bytes is cut and keeps about 64 KiB of raw bytes, not a third", async (t) => {
  const { work, write, read } = await commitWorld(t);
  write("a.txt", "a\n");
  git(work, "add", "-A");
  const sha = execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], {
    cwd: work,
    env: gitEnv(),
    input: Buffer.concat([
      Buffer.from(
        `tree ${git(work, "write-tree")}\nauthor a <a@e> 1700000000 +0000\ncommitter a <a@e> 1700000000 +0000\n\n`,
      ),
      Buffer.from("subject\n\n"),
      Buffer.alloc(100 * 1024, 0xe9),
      Buffer.from("\n"),
    ]),
    encoding: "utf8",
  }).trim();
  const detail = await read(sha);
  assert.equal(detail.messageCut, true);
  // Each raw byte is one character once decoded: the cap bounded the raw bytes, so about 64 KiB of them show.
  assert.ok(detail.message.length >= 60 * 1024, `shows ${detail.message.length} characters`);
});

test("a file list of non-UTF-8 names that git printed whole does not set filesCut", async (t) => {
  const { work, write, commit, read } = await commitWorld(t);
  write("a.txt", "a\n");
  commit("base");
  const blob = git(work, "rev-parse", "HEAD:a.txt");
  // 120 paths of about 1,000 bytes of 0xE9 (in 4 components): the raw list is under its cap, 3 times that decoded.
  const entries: Buffer[] = [];
  for (let n = 0; n < 120; n++) {
    const part = Buffer.alloc(250, 0xe9);
    const path = Buffer.concat([
      part,
      Buffer.from("/"),
      part,
      Buffer.from("/"),
      part,
      Buffer.from("/"),
      part,
      Buffer.from(`-${n}`),
    ]);
    entries.push(Buffer.concat([Buffer.from(`100644 ${blob}\t`), path, Buffer.from("\0")]));
  }
  execFileSync("git", ["update-index", "-z", "--index-info"], {
    cwd: work,
    env: gitEnv(),
    input: Buffer.concat(entries),
  });
  execFileSync("git", ["commit", "-q", "-m", "names"], { cwd: work, env: gitEnv() });
  const detail = await read(git(work, "rev-parse", "HEAD"));
  assert.equal(detail.files.length, 120);
  assert.equal(detail.filesCut, false);
});

test("a root commit shows its files though log.showRoot is false", async (t) => {
  const { work, write, commit, read } = await commitWorld(t);
  write("a.txt", "a\n");
  const sha = commit("root");
  git(work, "config", "log.showRoot", "false");
  const detail = await read(sha);
  assert.deepEqual(
    detail.files.map((f) => [f.path, f.status, f.added, f.hunks]),
    [["a.txt", "A", 1, "@@ -0,0 +1 @@\n+a"]],
  );
});

test("a git that refuses --no-lazy-fetch (exit 129) is unread, never not found", async (t) => {
  const { write, commit, ask } = await commitWorld(t);
  write("a.txt", "a\n");
  const sha = commit("one");
  shimGit(t, 'for a in "$@"; do [ "$a" = --no-lazy-fetch ] && exit 129; done');
  assert.equal(refused(await ask(sha)), texts.COMMIT_UNREAD);
});

test("the hash of an annotated tag is not found: it is no commit's hash", async (t) => {
  const { work, write, commit, ask } = await commitWorld(t);
  write("a.txt", "a\n");
  const sha = commit("one");
  git(work, "tag", "-a", "-m", "release", "v1");
  const tag = git(work, "rev-parse", "v1");
  assert.notEqual(tag, sha);
  assert.equal(refused(await ask(tag)), texts.COMMIT_NOT_FOUND);
});

test("a refusal after the runs logs its class and nothing of the commit", async (t) => {
  const { write, commit, ask } = await commitWorld(t);
  write("secret-name.txt", "secret content\n");
  const sha = commit("secret subject");
  const lines = logLines(t);
  const warned = () => lines.filter((line) => line.includes("could not read a commit"));
  shimGit(t, 'for a in "$@"; do [ "$a" = --raw ] && exit 128; done');
  assert.equal(refused(await ask(sha)), texts.COMMIT_UNREAD);
  assert.equal(warned().length, 1);
  assert.match(
    warned()[0] ?? "",
    /WARNING pardner\.core\.flows: could not read a commit: raw failed$/,
  );
});

test("a head that is not the commit asked logs 'unpairable'", async (t) => {
  const { write, commit, ask } = await commitWorld(t);
  write("a.txt", "a\n");
  const sha = commit("one");
  const lines = logLines(t);
  shimGit(t, `for a in "$@"; do [ "$a" = -s ] && { printf 'x\\0\\0\\0\\0\\0\\0m'; exit 0; }; done`);
  assert.equal(refused(await ask(sha)), texts.COMMIT_UNREAD);
  assert.deepEqual(
    lines
      .filter((line) => line.includes("could not read a commit"))
      .map((l) => l.replace(/^.*?WARNING /, "")),
    ["pardner.core.flows: could not read a commit: unpairable"],
  );
});
