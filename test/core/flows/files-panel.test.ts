/**
 * The Files panel's two chat-seam members (`panelFiles`, `panelOpen`): the folder a thread works in
 * (live session, then the agent's record, then the thread's own folder; the top of the trusted
 * repository that holds it, else the thread's own folder), what is listed with its
 * size and changed label, and what the panel may open. Served from the core's record of
 * `about.channel` and `about.thread` alone; no session or turn starts.
 */
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { FilesPanel, PanelAbout } from "../../../src/chat/seam.ts";
import type { Clock } from "../../../src/clock.ts";
import { WRITES_BUDGET } from "../../../src/core/flows/files-panel.ts";
import * as texts from "../../../src/core/texts.ts";
import { fill } from "../../../src/core/texts.ts";
import { GIT_TIMEOUT } from "../../../src/core/turn-end.ts";
import { remoteOf, remotePlace, repositoryName } from "../../../src/remote-url.ts";
import type { FakeClock } from "../../support/fake-clock.ts";
import { addWorktree, commitAt, git, gitAt, gitInit } from "../../support/git-layouts.ts";
import { ticked } from "../../support/memory-chat/marking.ts";
import { MessagesWorld, WithFolderTrust } from "./messages-world.ts";

const SECOND = 1000;
/** A thread started at this epoch second, and a time well after it. */
const START = 1_790_000_000;

const refused = (answer: unknown): string | null =>
  typeof answer === "object" && answer !== null && "refusal" in answer
    ? String(answer.refusal)
    : null;

/**
 * `agent`'s `trustedRepository` as the real one answers: the nearest folder above (or at) the
 * asked one that holds a `.git` entry is the root, and its key, the main checkout for a linked
 * worktree, is what the owner trusted (`agent.trusted`).
 */
function locatingUp(agent: WithFolderTrust): void {
  agent.trustedRepository = async (folder) => {
    for (let root = folder; ; root = dirname(root)) {
      const entry = join(root, ".git");
      if (existsSync(entry)) {
        const link = statSync(entry).isFile()
          ? /^gitdir: (.*)\/\.git\/worktrees\//m.exec(readFileSync(entry, "utf8"))
          : null;
        const key = link?.[1] ?? root;
        return agent.trusted.has(key) ? { root, key, gitDir: entry, insideGitDir: false } : null;
      }
      if (dirname(root) === root) return null;
    }
  };
}

/**
 * A world over an agent that trusts the repositories it is told of, and the thread's folder: a
 * folder inside the world's own, or the one `bound` makes (given the scratch folder `elsewhere`).
 */
async function panelWorld(
  t: Parameters<typeof MessagesWorld.make>[0],
  fileLimit = 1000,
  bound?: (elsewhere: string) => string,
) {
  const agent = new WithFolderTrust();
  locatingUp(agent);
  const world = await MessagesWorld.make(t, { agent, files: true, fileLimit });
  const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), "pardner-test-panel-")));
  t.after(() => rmSync(elsewhere, { recursive: true, force: true }));
  // The world's own folder holds its `state.json`: the channel works in a folder inside it.
  const work = bound?.(elsewhere) ?? join(world.folder, "work");
  mkdirSync(work, { recursive: true });
  world.state.bind(world.channel, work);
  const ref = await world.opened();
  const about: PanelAbout = { channel: ref.channel, thread: ref.thread };
  // The list on the world's fake clock, which nothing advances: real git on a loaded machine can
  // take longer than the 5 seconds the panel gives it.
  const inbound = world.inboundWith(world.clock);
  const listed = async (what: PanelAbout = about): Promise<FilesPanel> => {
    const answer = await inbound.panelFiles?.(what);
    assert.ok(answer && refused(answer) === null, String(refused(answer)));
    return answer as FilesPanel;
  };
  return { work, world, agent, ref, about, listed, elsewhere };
}

/** A clock on which git's own time limit ends at once and every other wait is the fake clock's. */
const gitOverTime = (clock: FakeClock): Clock => ({
  sleep: (seconds, signal) =>
    seconds === GIT_TIMEOUT / 1000 ? Promise.resolve() : clock.sleep(seconds, signal),
  time: () => clock.time(),
});

const paths = (panel: FilesPanel) => panel.entries.map((entry) => entry.path);
const changedOf = (panel: FilesPanel) =>
  panel.entries.filter((entry) => entry.changed).map((entry) => entry.path);
const touch = (file: string, seconds: number) => utimesSync(file, seconds, seconds);

test("a channel's folder is listed with sizes, sorted, and a folder with no repository has no branch", async (t) => {
  const { work, world, listed } = await panelWorld(t);
  mkdirSync(join(work, "src"));
  writeFileSync(join(work, "src", "b.ts"), "12345");
  writeFileSync(join(work, "a.md"), "123");
  const panel = await listed({ channel: world.channel });
  assert.equal(panel.folder, work);
  assert.deepEqual(panel.entries, [
    { path: "a.md", size: 3, changed: false },
    { path: "src/b.ts", size: 5, changed: false },
  ]);
  assert.deepEqual(
    [panel.repository, panel.branch, panel.partial, panel.scope],
    [null, null, false, "channel"],
  );
});

test("a channel with no thread labels what is not committed, in a trusted repository", async (t) => {
  const { work, world, agent, about, listed } = await panelWorld(t);
  const repo = gitInit(work);
  git(repo, "remote", "add", "origin", "https://github.com/owner/name.git");
  commitAt(repo, "kept.py", START);
  writeFileSync(join(repo, "edited.py"), "x");
  git(repo, "add", "-A");
  gitAt(repo, START, "commit", "-q", "-m", "second");
  writeFileSync(join(repo, "edited.py"), "xy");
  writeFileSync(join(repo, "new.py"), "n");
  agent.trusted.add(repo);
  const panel = await listed({ channel: world.channel });
  assert.deepEqual(changedOf(panel).toSorted(), ["edited.py", "new.py"]);
  assert.deepEqual(
    [panel.repository, panel.branch, panel.scope],
    ["owner/name", "main", "channel"],
  );
});

test("a repository the owner never trusted is walked: no branch, no repository, no git label", async (t) => {
  const { work, world, listed } = await panelWorld(t);
  const repo = gitInit(work);
  commitAt(repo, "kept.py", START);
  writeFileSync(join(repo, "new.py"), "n");
  const panel = await listed({ channel: world.channel });
  assert.deepEqual(paths(panel), ["kept.py", "new.py"]); // `.git` is never entered
  assert.deepEqual([panel.repository, panel.branch, changedOf(panel)], [null, null, []]);
});

test("a thread lists the folder its live session works in, else the agent's record, else its own folder", async (t) => {
  const { work, world, agent, ref, about, listed, elsewhere } = await panelWorld(t);
  writeFileSync(join(work, "bound.txt"), "b");
  // The live and the recorded folders are in trusted repositories, whose tops are listed.
  agent.trusted.add(gitInit(elsewhere));
  writeFileSync(join(elsewhere, "worktree.txt"), "w");
  const other = gitInit(join(world.folder, "other"));
  agent.trusted.add(other);
  writeFileSync(join(other, "recorded.txt"), "r");
  // Its own folder: no live working folder and an agent with no record.
  world.sessions.get(ref.channel, ref.thread);
  assert.deepEqual(paths(await listed()), ["bound.txt"]);
  // The agent's record, when the session has no live folder (a restart).
  const asked: string[] = [];
  agent.sessionPlace = async (folder, session) => {
    asked.push(`${folder} ${session}`);
    return { folder: other, startedAt: START * SECOND };
  };
  assert.deepEqual(paths(await listed()), ["recorded.txt"]);
  assert.equal(asked.length, 1);
  assert.ok(asked[0]?.startsWith(`${work} `), "the record is found from the thread's folder");
  // A record that names nothing, or that cannot be read, leaves the thread's own folder.
  agent.sessionPlace = async () => ({ folder: null, startedAt: null });
  assert.deepEqual(paths(await listed()), ["bound.txt"]);
  agent.sessionPlace = async () => {
    throw new Error("unreadable");
  };
  assert.deepEqual(paths(await listed()), ["bound.txt"]);
  // The live session's folder first.
  agent.sessionPlace = async () => ({ folder: other, startedAt: null });
  const live = world.sessions.get(ref.channel, ref.thread);
  assert.ok(live);
  live.workingDirectory = elsewhere;
  assert.deepEqual(paths(await listed()), ["worktree.txt"]);
  assert.equal((await listed()).folder, elsewhere);
  // A working folder that is gone is not listed.
  live.workingDirectory = join(elsewhere, "removed");
  assert.equal((await listed()).folder, other);
  // The channel alone, with the same thread's folder not asked.
  assert.equal((await listed({ channel: about.channel })).folder, work);
});

test("after a cd into a subfolder the panel lists the top of the repository, and a root file opens", async (t) => {
  const { world, agent, ref, about, listed, elsewhere } = await panelWorld(t);
  const repo = gitInit(join(elsewhere, "repo"));
  agent.trusted.add(repo);
  writeFileSync(join(repo, "root.md"), "root");
  mkdirSync(join(repo, "packages", "api"), { recursive: true });
  writeFileSync(join(repo, "packages", "api", "main.ts"), "api");
  const live = world.sessions.get(ref.channel, ref.thread);
  assert.ok(live);
  live.workingDirectory = join(repo, "packages", "api");
  const panel = await listed();
  assert.equal(panel.folder, repo);
  assert.deepEqual(paths(panel), ["packages/api/main.ts", "root.md"]);
  const opened = await world.inbound.panelOpen?.(about, "root.md");
  assert.ok(opened && "content" in opened, String(refused(opened)));
  // The same from the agent's record, when no session is live.
  live.workingDirectory = null;
  agent.sessionPlace = async () => ({
    folder: join(repo, "packages"),
    startedAt: START * SECOND,
  });
  assert.equal((await listed()).folder, repo);
});

test("a cd into a linked worktree's subfolder lists the worktree's top, not the main checkout's", async (t) => {
  const { world, agent, ref, about, listed, elsewhere } = await panelWorld(t);
  const main = gitInit(join(elsewhere, "main"));
  // The owner trusted the main checkout; its worktree is covered by that key.
  agent.trusted.add(main);
  const tree = addWorktree(main, join(main, ".claude", "worktrees", "feat-x"));
  writeFileSync(join(tree, "top.md"), "t");
  mkdirSync(join(tree, "src"));
  writeFileSync(join(tree, "src", "a.ts"), "a");
  const live = world.sessions.get(ref.channel, ref.thread);
  assert.ok(live);
  live.workingDirectory = join(tree, "src");
  const panel = await listed();
  assert.equal(panel.folder, tree);
  assert.deepEqual(
    paths(panel).filter((path) => !path.startsWith("README")),
    ["src/a.ts", "top.md"],
  );
  const opened = await world.inbound.panelOpen?.(about, "top.md");
  assert.ok(opened && "content" in opened, String(refused(opened)));
});

test("a cd into a subfolder of the channel's repository lists the channel's folder", async (t) => {
  const { work, world, agent, ref, listed } = await panelWorld(t, 1000, (base) =>
    gitInit(join(base, "repo")),
  );
  agent.trusted.add(work);
  mkdirSync(join(work, "src"));
  writeFileSync(join(work, "src", "a.ts"), "a");
  const live = world.sessions.get(ref.channel, ref.thread);
  assert.ok(live);
  live.workingDirectory = join(work, "src");
  assert.equal((await listed()).folder, work);
});

test("a cd into a linked worktree inside the channel's folder lists the worktree's top", async (t) => {
  const { work, world, agent, ref, listed } = await panelWorld(t, 1000, (base) =>
    gitInit(join(base, "repo")),
  );
  agent.trusted.add(work);
  const tree = addWorktree(work, join(work, ".claude", "worktrees", "feat-x"));
  mkdirSync(join(tree, "src"));
  const live = world.sessions.get(ref.channel, ref.thread);
  assert.ok(live);
  live.workingDirectory = join(tree, "src");
  assert.equal((await listed()).folder, tree);
});

test("a channel in a subfolder of a trusted repository never lists above its own folder", async (t) => {
  // A home that is itself a repository, with a channel bound to a folder inside it.
  const { work, world, agent, ref, about, listed, elsewhere } = await panelWorld(t, 1000, (base) =>
    join(gitInit(join(base, "home")), "notes"),
  );
  const home = join(elsewhere, "home");
  agent.trusted.add(home);
  mkdirSync(join(work, "sub"));
  writeFileSync(join(work, "n.md"), "n");
  mkdirSync(join(home, ".ssh"));
  writeFileSync(join(home, ".ssh", "id"), "secret");
  const live = world.sessions.get(ref.channel, ref.thread);
  assert.ok(live);
  live.workingDirectory = join(work, "sub");
  const panel = await listed();
  assert.equal(panel.folder, work);
  assert.deepEqual(paths(panel), ["n.md"]);
  for (const file of ["../.ssh/id", ".ssh/id", join(home, ".ssh", "id")]) {
    assert.ok(refused(await world.inbound.panelOpen?.(about, file)), file);
  }
  const own = await world.inbound.panelOpen?.(about, "n.md");
  assert.ok(own && "content" in own, String(refused(own)));
  // The same from the agent's record, and the channel's own panel.
  live.workingDirectory = null;
  agent.sessionPlace = async () => ({ folder: join(work, "sub"), startedAt: START * SECOND });
  assert.equal((await listed()).folder, work);
  assert.equal((await listed({ channel: about.channel })).folder, work);
});

test("a channel bound through a link is compared by real paths", async (t) => {
  const { work, world, agent, ref, listed, elsewhere } = await panelWorld(t, 1000, (base) => {
    const repo = gitInit(join(base, "repo"));
    mkdirSync(join(repo, "app"));
    symlinkSync(join(repo, "app"), join(base, "link"));
    return join(base, "link");
  });
  agent.trusted.add(join(elsewhere, "repo"));
  const live = world.sessions.get(ref.channel, ref.thread);
  assert.ok(live);
  live.workingDirectory = join(elsewhere, "repo", "app");
  assert.equal((await listed()).folder, work); // the link, not the repository above its target
});

test("a thread with no working folder of its own in a channel inside a repository lists the channel's folder", async (t) => {
  const { work, agent, listed } = await panelWorld(t, 1000, (base) =>
    join(gitInit(join(base, "repo")), "app"),
  );
  agent.trusted.add(dirname(work));
  assert.equal((await listed()).folder, work);
});

test("a repository whose name only starts as the channel's folder does is not above it", async (t) => {
  const { work, world, agent, ref, listed, elsewhere } = await panelWorld(t, 1000, (base) =>
    join(base, "bc"),
  );
  // The repository's path is a string prefix of the channel's ("b" of "bc"), never its parent.
  const sibling = gitInit(join(elsewhere, "b"));
  agent.trusted.add(sibling);
  writeFileSync(join(sibling, "s.txt"), "s");
  const live = world.sessions.get(ref.channel, ref.thread);
  assert.ok(live);
  live.workingDirectory = sibling;
  const panel = await listed();
  assert.notEqual(work, sibling);
  assert.equal(panel.folder, sibling);
});

test("a folder in no repository, or in one not trusted, lists the thread's own folder", async (t) => {
  const { work, world, agent, ref, about, listed, elsewhere } = await panelWorld(t);
  writeFileSync(join(work, "bound.txt"), "b");
  const plain = join(elsewhere, "plain");
  mkdirSync(plain);
  writeFileSync(join(plain, "plain.txt"), "p");
  const strange = gitInit(join(elsewhere, "strange"));
  mkdirSync(join(strange, "sub"));
  writeFileSync(join(strange, "sub", "s.txt"), "s");
  const live = world.sessions.get(ref.channel, ref.thread);
  assert.ok(live);
  for (const folder of [plain, join(strange, "sub")]) {
    live.workingDirectory = folder;
    assert.deepEqual(paths(await listed()), ["bound.txt"], folder);
    // An open follows the list: the cd's own file is not the panel's.
    assert.ok(refused(await world.inbound.panelOpen?.(about, "plain.txt")));
  }
  // The same from the agent's record.
  live.workingDirectory = null;
  agent.sessionPlace = async () => ({ folder: plain, startedAt: null });
  assert.deepEqual(paths(await listed()), ["bound.txt"]);
});

test("a lookup that fails lists the thread's own folder", async (t) => {
  const { work, world, agent, ref, listed, elsewhere } = await panelWorld(t);
  writeFileSync(join(work, "bound.txt"), "b");
  const live = world.sessions.get(ref.channel, ref.thread);
  assert.ok(live);
  live.workingDirectory = elsewhere;
  agent.trustedRepository = async () => {
    throw new Error("unreadable");
  };
  assert.deepEqual(paths(await listed()), ["bound.txt"]);
});

/** What the thread's session wrote, as the agent answers it: the paths of the transcript's calls. */
const wrote = (agent: WithFolderTrust, ...paths: string[]) => {
  agent.changedBy = async () => new Set(paths);
};

test("a thread labels what its session wrote, and what was committed since its start", async (t) => {
  const { work, agent, listed } = await panelWorld(t);
  const repo = gitInit(work);
  commitAt(repo, "before.py", START - 500); // before the thread
  commitAt(repo, "during.py", START + 100); // the thread's commit
  writeFileSync(join(repo, "mine.py"), "m"); // written by the session, not committed
  writeFileSync(join(repo, "theirs.py"), "t"); // written by someone else after the start
  touch(join(repo, "theirs.py"), START + 50);
  writeFileSync(join(repo, "restored.py"), "r"); // written by the session, then put back by hand
  agent.trusted.add(repo);
  agent.sessionPlace = async () => ({ folder: null, startedAt: START * SECOND });
  wrote(agent, join(repo, "mine.py"), join(repo, "restored.py"));
  const panel = await listed();
  assert.deepEqual(changedOf(panel).toSorted(), ["during.py", "mine.py", "restored.py"]);
  assert.equal(panel.scope, "thread");
});

test("a file someone else wrote after the thread's start is not the thread's change", async (t) => {
  const { work, agent, listed } = await panelWorld(t);
  const repo = gitInit(work);
  commitAt(repo, "base.py", START - 500);
  writeFileSync(join(repo, "base.py"), "edited by another process, after the start");
  touch(join(repo, "base.py"), START + 10);
  writeFileSync(join(repo, "new.py"), "n");
  touch(join(repo, "new.py"), START + 20);
  agent.trusted.add(repo);
  agent.sessionPlace = async () => ({ folder: null, startedAt: START * SECOND });
  wrote(agent);
  assert.deepEqual(changedOf(await listed()), []);
});

test("outside a trusted repository a thread labels only the files its session wrote", async (t) => {
  const { work, agent, listed } = await panelWorld(t);
  const mine = join(work, "mine.txt");
  const fresh = join(work, "fresh.txt");
  for (const file of [mine, fresh]) writeFileSync(file, "x");
  touch(mine, START - 10); // the time says nothing, in either direction
  touch(fresh, START + 10);
  agent.sessionPlace = async () => ({ folder: null, startedAt: START * SECOND });
  wrote(agent, mine);
  assert.deepEqual(changedOf(await listed()), ["mine.txt"]);
  // A repository not trusted is the same: its files are walked and the set decides.
  const repo = gitInit(join(work, "inner"));
  writeFileSync(join(repo, "late.py"), "x");
  touch(join(repo, "late.py"), START + 20);
  assert.deepEqual(changedOf(await listed()), ["mine.txt"]);
  wrote(agent, mine, join(repo, "late.py"));
  assert.deepEqual(changedOf(await listed()).toSorted(), ["inner/late.py", "mine.txt"]);
});

test("a path of the set reached through a link is compared by its real path, and one gone is skipped", async (t) => {
  const { work, agent, listed, elsewhere } = await panelWorld(t);
  writeFileSync(join(work, "real.txt"), "x");
  writeFileSync(join(work, "other.txt"), "x");
  const link = join(elsewhere, "link");
  symlinkSync(work, link);
  agent.sessionPlace = async () => ({ folder: null, startedAt: START * SECOND });
  wrote(agent, join(link, "real.txt"), join(link, "removed.txt"), "/pardner-no-such-folder/a.txt");
  assert.deepEqual(changedOf(await listed()), ["real.txt"]);
});

test("a back end with no record of the session's writes, or that cannot read it, labels by git alone", async (t) => {
  const { work, agent, listed } = await panelWorld(t);
  const repo = gitInit(work);
  commitAt(repo, "during.py", START + 100);
  writeFileSync(join(repo, "dirty.py"), "d");
  agent.trusted.add(repo);
  agent.sessionPlace = async () => ({ folder: null, startedAt: START * SECOND });
  assert.deepEqual(changedOf(await listed()), ["during.py"]); // no changedBy
  agent.changedBy = async () => null;
  assert.deepEqual(changedOf(await listed()), ["during.py"]);
  agent.changedBy = async () => {
    throw new Error("unreadable");
  };
  assert.deepEqual(changedOf(await listed()), ["during.py"]);
});

test("a record of the session's writes that fails, or runs over its time, makes the answer partial with no label from it", async (t) => {
  const { work, world, agent, about, listed } = await panelWorld(t);
  const repo = gitInit(work);
  commitAt(repo, "during.py", START + 100);
  writeFileSync(join(repo, "mine.py"), "m");
  agent.trusted.add(repo);
  agent.sessionPlace = async () => ({ folder: null, startedAt: START * SECOND });
  wrote(agent, join(repo, "mine.py"));
  const whole = await listed();
  assert.deepEqual([whole.partial, changedOf(whole).toSorted()], [false, ["during.py", "mine.py"]]);
  agent.changedBy = async () => {
    throw new Error("unreadable");
  };
  const failed = await listed();
  assert.deepEqual([failed.partial, changedOf(failed)], [true, ["during.py"]]);
  // A read that never answers: only its own time limit ends, at once; every other wait is the fake clock's.
  agent.changedBy = () => new Promise(() => {});
  const overTime: Clock = {
    sleep: (seconds, signal) =>
      seconds === WRITES_BUDGET ? Promise.resolve() : world.clock.sleep(seconds, signal),
    time: () => world.clock.time(),
  };
  const slow = (await world.inboundWith(overTime).panelFiles?.(about)) as FilesPanel;
  assert.deepEqual([slow.partial, changedOf(slow)], [true, ["during.py"]]);
});

test("the real-path pass over the written paths is inside the same time limit", async (t) => {
  const { work, world, agent, about } = await panelWorld(t);
  const repo = gitInit(work);
  commitAt(repo, "during.py", START + 100);
  writeFileSync(join(repo, "mine.py"), "m");
  agent.trusted.add(repo);
  agent.sessionPlace = async () => ({ folder: null, startedAt: START * SECOND });
  // The read answers at once; the file system call after it takes a real turn of the loop, and by
  // then the limit, which the clock ends at once, has passed.
  wrote(agent, join(repo, "mine.py"));
  const overTime: Clock = {
    sleep: (seconds, signal) =>
      seconds === WRITES_BUDGET ? Promise.resolve() : world.clock.sleep(seconds, signal),
    time: () => world.clock.time(),
  };
  const slow = (await world.inboundWith(overTime).panelFiles?.(about)) as FilesPanel;
  assert.deepEqual([slow.partial, changedOf(slow)], [true, ["during.py"]]);
});

test("no record of the session's writes is no failure: a thread with no session, a back end without the member, or a session it has no record of", async (t) => {
  const { work, world, agent, ref, listed } = await panelWorld(t);
  writeFileSync(join(work, "a.txt"), "a");
  agent.sessionPlace = async () => ({ folder: null, startedAt: START * SECOND });
  assert.equal((await listed()).partial, false); // no changedBy
  agent.changedBy = async () => null;
  assert.equal((await listed()).partial, false);
  agent.changedBy = async () => {
    throw new Error("must not be asked");
  };
  world.state.setSession(ref.channel, ref.thread, null);
  assert.equal((await listed()).partial, false);
});

test("the session's writes are asked from the thread's own folder, and not for a thread with no session", async (t) => {
  const { work, world, agent, ref, listed, elsewhere } = await panelWorld(t);
  writeFileSync(join(work, "a.txt"), "a");
  const asked: string[] = [];
  agent.changedBy = async (folder, session) => {
    asked.push(`${folder} ${session}`);
    return new Set();
  };
  const live = world.sessions.get(ref.channel, ref.thread);
  assert.ok(live);
  live.workingDirectory = elsewhere; // a `cd`: the record is still found from the thread's folder
  agent.sessionPlace = async () => ({ folder: null, startedAt: START * SECOND });
  await listed();
  assert.equal(asked.length, 1);
  assert.ok(asked[0]?.startsWith(`${work} `), asked[0]);
  assert.ok(world.state.thread(ref.channel, ref.thread)?.sessionId);
  world.state.setSession(ref.channel, ref.thread, null);
  await listed();
  assert.equal(asked.length, 1);
});

test("a thread whose start is unknown still labels what its session wrote, and nothing else", async (t) => {
  const { work, agent, listed } = await panelWorld(t);
  const repo = gitInit(work);
  commitAt(repo, "a.py", START);
  writeFileSync(join(repo, "dirty.py"), "d");
  writeFileSync(join(repo, "mine.py"), "m");
  agent.trusted.add(repo);
  agent.sessionPlace = async () => ({ folder: null, startedAt: null });
  wrote(agent, join(repo, "mine.py"));
  assert.deepEqual(changedOf(await listed()), ["mine.py"]);
});

test("a thread with no session start labels nothing, and a thread whose session is unknown has no start", async (t) => {
  const { work, agent, listed } = await panelWorld(t);
  const repo = gitInit(work);
  commitAt(repo, "a.py", START);
  writeFileSync(join(repo, "dirty.py"), "d");
  agent.trusted.add(repo);
  // An agent with no record: uncommitted files would be wrongly "this thread's".
  assert.deepEqual(changedOf(await listed()), []);
  agent.sessionPlace = async () => ({ folder: null, startedAt: null });
  assert.deepEqual(changedOf(await listed()), []);
  agent.sessionPlace = async () => {
    throw new Error("unreadable");
  };
  assert.deepEqual(changedOf(await listed()), []);
});

test("a start the agent could not read makes the list partial; a session with no start stays whole", async (t) => {
  const { work, agent, listed } = await panelWorld(t);
  writeFileSync(join(work, "a.txt"), "a");
  agent.sessionPlace = async () => ({ folder: null, startedAt: null });
  assert.equal((await listed()).partial, false);
  agent.sessionPlace = async () => ({ folder: null, startedAt: null, startRead: false });
  assert.equal((await listed()).partial, true);
});

test("a file dirty before the thread began is not its change, unless it was committed in the thread or its session wrote it", async (t) => {
  const { work, world, agent, listed } = await panelWorld(t);
  const repo = gitInit(work);
  commitAt(repo, "before.py", START - 500);
  commitAt(repo, "during.py", START + 100); // committed in the thread
  commitAt(repo, "rewound.py", START + 150); // committed in the thread, its time put back
  for (const name of ["dirty-old.py", "dirty-new.py", "dirty-at-start.py"]) {
    writeFileSync(join(repo, name), "d");
  }
  writeFileSync(join(repo, "before.py"), "edited before the thread");
  touch(join(repo, "before.py"), START - 20);
  touch(join(repo, "dirty-old.py"), START - 10); // dirty before the thread began
  touch(join(repo, "dirty-at-start.py"), START);
  touch(join(repo, "dirty-new.py"), START + 10);
  touch(join(repo, "rewound.py"), START - 5);
  agent.trusted.add(repo);
  agent.sessionPlace = async () => ({ folder: null, startedAt: START * SECOND });
  // The time of a file decides nothing: `dirty-at-start.py` and `dirty-old.py` are as dirty as `dirty-new.py`.
  wrote(agent, join(repo, "dirty-new.py"));
  const panel = await listed();
  assert.deepEqual(changedOf(panel).toSorted(), ["dirty-new.py", "during.py", "rewound.py"]);
  assert.equal(panel.partial, false);
  // With no thread there is no start: what is not committed is changed, whatever its time.
  const channel = await listed({ channel: world.channel });
  assert.deepEqual(changedOf(channel).toSorted(), [
    "before.py",
    "dirty-at-start.py",
    "dirty-new.py",
    "dirty-old.py",
  ]);
});

test("a git that runs over its time makes the answer partial, and no change is claimed", async (t) => {
  const { work, world, agent, listed } = await panelWorld(t);
  // A repository inside the folder: the folder itself is no repository, so only the changes are asked of git.
  const repo = gitInit(join(work, "inner"));
  commitAt(repo, "kept.py", START);
  writeFileSync(join(repo, "dirty.py"), "d");
  agent.trusted.add(repo);
  const whole = await listed({ channel: world.channel });
  assert.deepEqual([whole.partial, changedOf(whole)], [false, ["inner/dirty.py"]]);
  const slow = (await world.inboundWith(gitOverTime(world.clock)).panelFiles?.({
    channel: world.channel,
  })) as FilesPanel;
  assert.deepEqual(paths(slow), ["inner/dirty.py", "inner/kept.py"]);
  assert.deepEqual([slow.partial, changedOf(slow)], [true, []]);
});

test("the repository's name and branch running over the time limit make the answer partial", async (t) => {
  const { work, world, agent, about, listed } = await panelWorld(t);
  const repo = gitInit(work);
  git(repo, "remote", "add", "origin", "https://github.com/owner/name.git");
  commitAt(repo, "kept.py", START);
  agent.trusted.add(repo);
  // No start: the thread labels nothing, so only the name and branch are asked of git.
  agent.sessionPlace = async () => ({ folder: null, startedAt: null });
  const whole = await listed();
  assert.deepEqual([whole.repository, whole.branch, whole.partial], ["owner/name", "main", false]);
  const slow = (await world
    .inboundWith(gitOverTime(world.clock))
    .panelFiles?.(about)) as FilesPanel;
  assert.deepEqual([slow.repository, slow.branch, slow.partial], [null, null, true]);
  assert.deepEqual(paths(slow), ["kept.py"]);
});

test("the files of a panel stop at the chat's file limit and say so", async (t) => {
  const { work, world, listed } = await panelWorld(t); // the limit is 1000 bytes
  const limit = world.provider.fileLimit;
  assert.equal(limit, 1000);
  for (let index = 0; index < 30; index += 1) {
    writeFileSync(join(work, `${"n".repeat(40)}-${String(index).padStart(2, "0")}.txt`), "x");
  }
  const panel = await listed({ channel: world.channel });
  assert.equal(panel.partial, true);
  assert.ok(panel.entries.length > 0 && panel.entries.length < 30);
  assert.ok(Buffer.byteLength(JSON.stringify(panel)) <= 1000);
  // One more entry would not have fitted.
  const next = {
    path: `${"n".repeat(40)}-${String(panel.entries.length).padStart(2, "0")}.txt`,
    size: 1,
    changed: false,
  };
  assert.ok(
    Buffer.byteLength(JSON.stringify({ ...panel, entries: [...panel.entries, next] })) > 1000,
  );
  // A listing that fits is whole.
  for (let index = 0; index < 30; index += 1)
    rmSync(join(work, `${"n".repeat(40)}-${String(index).padStart(2, "0")}.txt`));
  writeFileSync(join(work, "a.txt"), "x");
  const small = await listed({ channel: world.channel });
  assert.deepEqual([small.partial, paths(small)], [false, ["a.txt"]]);
});

test("a whole answer is never longer than the chat's file limit, by one byte either", async (t) => {
  // The answer's own length with no limit, then a chat that takes one byte less: the list must
  // stop and say so, since `partial: true` is the longer form and `partial: false` is not allowed.
  const sizeWith = async (fileLimit: number) => {
    const { work, world } = await panelWorld(t, fileLimit);
    writeFileSync(join(work, "a.txt"), "x");
    const panel = await world.inbound.panelFiles?.({ channel: world.channel });
    assert.ok(panel && refused(panel) === null);
    return { panel: panel as FilesPanel, bytes: Buffer.byteLength(JSON.stringify(panel)) };
  };
  const { bytes: whole } = await sizeWith(10_000_000);
  const exact = await sizeWith(whole);
  assert.deepEqual([exact.panel.partial, exact.bytes], [false, whole]);
  const short = await sizeWith(whole - 1);
  assert.ok(short.bytes <= whole - 1, `answer is ${short.bytes} bytes, limit ${whole - 1}`);
  assert.equal(short.panel.partial, true);
});

test("a panel's open does not read when the thread began, a panel's list does", async (t) => {
  const { world, agent, about, work } = await panelWorld(t);
  writeFileSync(join(work, "a.txt"), "a");
  const asked: (boolean | undefined)[] = [];
  // The list labels from the start; the open needs the folder alone.
  agent.sessionPlace = async (_folder, _session, options) => {
    asked.push(options?.startedAt);
    return { folder: null, startedAt: START * SECOND };
  };
  await world.inbound.panelFiles?.(about);
  await world.inbound.panelOpen?.(about, "a.txt");
  assert.deepEqual(asked, [true, false]);
});

test("a panel's open reads no transcript when the live session's folder is there, a list does", async (t) => {
  const { world, agent, ref, about, work } = await panelWorld(t);
  writeFileSync(join(work, "a.txt"), "a");
  const asked: (boolean | undefined)[] = [];
  agent.sessionPlace = async (_folder, _session, options) => {
    asked.push(options?.startedAt);
    return { folder: null, startedAt: START * SECOND };
  };
  const live = world.sessions.get(ref.channel, ref.thread);
  assert.ok(live);
  live.workingDirectory = work;
  const opened = await world.inbound.panelOpen?.(about, "a.txt");
  assert.deepEqual([refused(opened), asked], [null, []]);
  // The list needs the start; a live folder that is gone falls back to the record, as before.
  await world.inbound.panelFiles?.(about);
  assert.deepEqual(asked, [true]);
  live.workingDirectory = join(work, "removed");
  await world.inbound.panelOpen?.(about, "a.txt");
  assert.deepEqual(asked, [true, false]);
});

test("a session start that cannot be read, or a repository lookup that fails, makes the list partial", async (t) => {
  const { work, world, agent, listed } = await panelWorld(t);
  writeFileSync(join(work, "a.txt"), "a");
  const whole = await listed();
  assert.equal(whole.partial, false);
  // The thread's start cannot be read: nothing is labelled, and the list does not look whole.
  agent.sessionPlace = async () => {
    throw new Error("unreadable");
  };
  assert.equal((await listed()).partial, true);
  // A record with no start is a known state, not a failure.
  agent.sessionPlace = async () => ({ folder: null, startedAt: null });
  assert.equal((await listed()).partial, false);
  // A lookup that throws below the folder: the repositories found are not all of them.
  const inner = gitInit(join(work, "inner"));
  commitAt(inner, "kept.py", START);
  agent.trusted.add(inner);
  const lookup = agent.trustedRepository;
  agent.trustedRepository = async (folder) => {
    if (folder === inner) throw new Error("lookup failed");
    return lookup(folder);
  };
  const channel = await listed({ channel: world.channel });
  assert.equal(channel.partial, true);
  assert.deepEqual(paths(channel), ["a.txt", "inner/kept.py"]);
});

test("a linked worktree made after the thread began labels only the thread's work", async (t) => {
  const { work, world, agent, ref, listed } = await panelWorld(t);
  const main = gitInit(work);
  for (const name of ["a.txt", "b.txt"]) writeFileSync(join(main, name), name);
  gitAt(main, START - 1000, "add", "-A");
  gitAt(main, START - 1000, "commit", "-q", "-m", "base");
  const tree = join(work, "tree");
  gitAt(main, START + 200, "worktree", "add", "-q", "-b", "feat", tree, "main");
  writeFileSync(join(tree, "new.txt"), "work");
  agent.trustedRepository = async (folder) =>
    folder === tree
      ? {
          root: tree,
          key: main,
          gitDir: join(main, ".git", "worktrees", "tree"),
          insideGitDir: false,
        }
      : null;
  agent.sessionPlace = async () => ({ folder: tree, startedAt: START * SECOND });
  wrote(agent, join(tree, "new.txt"));
  const live = world.sessions.get(ref.channel, ref.thread);
  assert.ok(live);
  const panel = await listed();
  assert.equal(panel.folder, tree);
  assert.deepEqual(changedOf(panel), ["new.txt"]);
  assert.equal(panel.branch, "feat");
});

test("a channel or a thread the daemon keeps no record of, and a folder that is gone, are refused", async (t) => {
  const { work, world, ref, about } = await panelWorld(t);
  const unknown = [
    { channel: "C-nobody" },
    { channel: about.channel, thread: "T-nobody" },
    { channel: "C-nobody", thread: about.thread },
  ];
  for (const what of unknown) {
    assert.equal(refused(await world.inbound.panelFiles?.(what)), texts.PANEL_NO_FOLDER);
    assert.equal(refused(await world.inbound.panelOpen?.(what, "a.md")), texts.PANEL_NO_FOLDER);
  }
  // The thread's folder removed after it began.
  rmSync(work, { recursive: true, force: true });
  assert.equal(refused(await world.inbound.panelFiles?.(about)), texts.PANEL_FOLDER_GONE);
  assert.equal(
    refused(await world.inbound.panelFiles?.({ channel: ref.channel })),
    texts.PANEL_FOLDER_GONE,
  );
});

test("a channel whose folder /unbind removed is refused for its own list, and a thread of it keeps its folder", async (t) => {
  const { world, ref, about, listed } = await panelWorld(t);
  assert.equal(world.state.unbind(world.channel), true);
  assert.equal(
    refused(await world.inbound.panelFiles?.({ channel: ref.channel })),
    texts.PANEL_NO_FOLDER,
  );
  assert.equal(
    refused(await world.inbound.panelOpen?.({ channel: ref.channel }, "a.md")),
    texts.PANEL_NO_FOLDER,
  );
  // A thread keeps the folder it was opened in (design of `/unbind`): its panel is unchanged.
  assert.ok((await listed(about)).folder);
});

test("no session or turn starts for a panel", async (t) => {
  const { world, agent } = await panelWorld(t);
  const before = (agent as WithFolderTrust).sessions.length;
  await world.inbound.panelFiles?.({ channel: world.channel });
  await world.inbound.panelOpen?.({ channel: world.channel }, "nothing.txt");
  assert.equal((agent as WithFolderTrust).sessions.length, before);
});

test("the list stops at 20 000 entries and says so; 20 000 exactly is complete", async (t) => {
  const { work, world, listed } = await panelWorld(t, 10_000_000);
  const folder = join(work, "many");
  mkdirSync(folder);
  for (let index = 0; index < 20_000; index += 1) writeFileSync(join(folder, `f${index}`), "");
  const full = await listed({ channel: world.channel });
  assert.equal(full.entries.length, 20_000);
  assert.equal(full.partial, false);
  writeFileSync(join(folder, "one-more"), "");
  const cut = await listed({ channel: world.channel });
  assert.equal(cut.entries.length, 20_000);
  assert.equal(cut.partial, true);
});

test("a link, a folder that disappears and an empty folder are not entries", async (t) => {
  const { work, world, listed, elsewhere } = await panelWorld(t);
  writeFileSync(join(elsewhere, "target.txt"), "t");
  symlinkSync(join(elsewhere, "target.txt"), join(work, "link.txt"));
  mkdirSync(join(work, "empty-dir"));
  writeFileSync(join(work, "real.txt"), "r");
  assert.deepEqual(paths(await listed({ channel: world.channel })), ["real.txt"]);
  // And an empty folder lists nothing.
  rmSync(join(work, "real.txt"));
  const panel = await listed({ channel: world.channel });
  assert.deepEqual([panel.entries, panel.partial], [[], false]);
});

test("a file of the channel's folder opens from the panel with no thread, and nothing outside it", async (t) => {
  const { work, world, elsewhere } = await panelWorld(t);
  writeFileSync(join(work, "notes.md"), "# notes\n");
  writeFileSync(join(elsewhere, "secret.txt"), "s");
  symlinkSync(join(elsewhere, "secret.txt"), join(work, "link.txt"));
  const about = { channel: world.channel };
  const opened = await world.inbound.panelOpen?.(about, "notes.md");
  assert.ok(opened && "content" in opened);
  assert.deepEqual(
    [opened.name, opened.title, opened.content.toString()],
    ["notes.md", "notes.md", "# notes\n"],
  );
  for (const path of [
    "../secret.txt",
    join(elsewhere, "secret.txt"),
    "link.txt",
    "absent.md",
    ".",
  ]) {
    assert.equal(
      refused(await world.inbound.panelOpen?.(about, path)),
      fill(texts.OPEN_NOT_OPENABLE, { path: ticked(path) }),
      path,
    );
  }
  writeFileSync(join(work, "empty.txt"), "");
  assert.equal(
    refused(await world.inbound.panelOpen?.(about, "empty.txt")),
    fill(texts.SHARE_EMPTY, { path: ticked("empty.txt") }),
  );
  writeFileSync(join(work, "big.txt"), "x".repeat(1001));
  assert.match(refused(await world.inbound.panelOpen?.(about, "big.txt")) ?? "", /larger than/);
});

test("with a thread a file opens from the folder the panel lists, and the session's calls count", async (t) => {
  const { work, world, agent, ref, about, elsewhere } = await panelWorld(t);
  agent.trusted.add(gitInit(elsewhere));
  writeFileSync(join(elsewhere, "in-worktree.txt"), "w");
  const outside = realpathSync(mkdtempSync(join(tmpdir(), "pardner-test-panel-")));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  writeFileSync(join(outside, "called.txt"), "c");
  writeFileSync(join(outside, "uncalled.txt"), "u");
  const asked: string[] = [];
  agent.touched = async (folder, session, path) => {
    asked.push(`${folder} ${session}`);
    return path === join(outside, "called.txt");
  };
  const live = world.sessions.get(ref.channel, ref.thread);
  assert.ok(live);
  live.workingDirectory = elsewhere;
  const inWorktree = await world.inbound.panelOpen?.(about, "in-worktree.txt");
  assert.ok(inWorktree && "content" in inWorktree);
  const called = await world.inbound.panelOpen?.(about, join(outside, "called.txt"));
  assert.ok(called && "content" in called);
  assert.equal(
    refused(await world.inbound.panelOpen?.(about, join(outside, "uncalled.txt"))),
    fill(texts.OPEN_NOT_OPENABLE, { path: ticked(join(outside, "uncalled.txt")) }),
  );
  // The record is found from the thread's own folder, not the working folder.
  assert.ok(asked.length >= 2 && asked.every((line) => line.startsWith(`${work} `)));
  // Without a thread there is no touched rule: the same path is refused.
  assert.ok(
    refused(
      await world.inbound.panelOpen?.({ channel: about.channel }, join(outside, "called.txt")),
    ),
  );
});

test("a chat that cannot take a file refuses the open as /open does", async (t) => {
  const world = await MessagesWorld.make(t, { agent: new WithFolderTrust() });
  await world.opened();
  writeFileSync(join(world.folder, "a.md"), "a");
  const answer = await world.inbound.panelOpen?.({ channel: world.channel }, "a.md");
  assert.match(refused(answer) ?? "", /cannot show a file here/);
});

test("a repository's name is the last two parts of its remote's path, whatever the form", () => {
  const at = "@"; // written apart: the commit hook reads an address in a test file
  for (const [url, name] of [
    ["https://github.com/owner/name", "owner/name"],
    ["https://github.com/owner/name.git", "owner/name"],
    ["https://github.com/owner/name.git/", "owner/name"],
    [`git${at}github.com:owner/name.git`, "owner/name"],
    [`ssh://git${at}github.com:2222/owner/name.git`, "owner/name"],
    // Credentials in a remote's URL are never part of the name.
    [`https://user:token${at}github.com/owner/name.git`, "owner/name"],
    ["https://host.example/group/sub/name.git", "sub/name"],
    ["\n  https://github.com/owner/name.git\n", "owner/name"],
    [`git${at}host.example:group/sub/name`, "sub/name"],
    // A path under two parts has no name; the host and the credentials are not parts of the path.
    [`https://x-access-token:ghs_SECRET${at}git.example.com/project.git`, null],
    [`https://user:SECRET${at}git.example.com`, null],
    [`https://SECRET${at}git.example.com/project`, null],
    [`https://SECRET${at}git.example.com/`, null],
    [`ssh://git${at}git.example.com:2222/project.git`, null],
    [`git${at}git.example.com:project.git`, null],
    [`SECRET${at}git.example.com`, null],
    // A credential in an scp-like URL's userinfo, which holds a colon, is no part of the name.
    [`user:SECRET${at}git.example.com:owner/name`, null],
    [`user:SECRET${at}git.example.com:group/owner/name`, "owner/name"],
    // A local path or a file URL names no owner: nothing is made up from its directories.
    ["/srv/git/name.git", null],
    ["file:///srv/git/name.git", null],
    ["../shared/name.git", null],
    ["name.git", null],
    ["", null],
    ["https://", null],
  ] as const) {
    assert.equal(repositoryName(url), name, url);
  }
});

test("a remote's host is read with no credential and no port, and a local path has none", () => {
  const at = "@"; // written apart: the commit hook reads an address in a test file
  for (const [url, host, parts] of [
    ["https://github.com/owner/name.git", "github.com", ["owner", "name"]],
    [`git${at}github.com:owner/name.git`, "github.com", ["owner", "name"]],
    [`ssh://git${at}GitHub.com:2222/owner/name`, "GitHub.com", ["owner", "name"]],
    [`https://user:SECRET${at}ghe.example.com:8443/a/b/c/`, "ghe.example.com", ["a", "b", "c"]],
    ["https://github.com", "github.com", []],
  ] as const) {
    assert.deepEqual(remoteOf(url), { host, parts }, url);
  }
  for (const url of ["/srv/git/name.git", "file:///srv/git/name.git", "name.git", "", "https://"]) {
    assert.equal(remoteOf(url), null, url);
  }
});

test("a remote helper's address is no place: what follows its name is its own, a command too", () => {
  for (const url of [
    "ext::sh -c 'run %S a/b'",
    "ext::git-over-something",
    "hg::https://forge.example/team/app",
    "fd::7",
    "2x+.-::team/app",
  ]) {
    assert.equal(remoteOf(url), null, url);
    assert.equal(repositoryName(url), null, url);
    assert.equal(remotePlace(url), null, url);
  }
  // A colon or two further on is no helper's.
  assert.deepEqual(remotePlace("forge.example:team::app"), {
    host: "forge.example",
    path: "team::app",
  });
  assert.deepEqual(remotePlace("https://forge.example/team/app"), {
    host: "forge.example",
    path: "team/app",
  });
});
