/**
 * The change requests and issues of a thread's register and when the code host is asked about
 * them (code host design of 2026-12-24, 5.2 to 5.4), over the plain host, real git and the fake
 * clock: no test waits for a time.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, type TestContext, test } from "node:test";
import type { ItemState, ItemWrite, Place } from "../../../src/code-host/seam.ts";
import { HostReads } from "../../../src/core/work/reads.ts";
import { setWriter } from "../../../src/log.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { git, shimGit } from "../../support/git-layouts.ts";
import { PLAIN_PATH } from "../../support/plain-host.ts";
import { commit, terminal, until } from "./shell.ts";
import { A, B, BASE, CHANNEL, FORMATS, head, World } from "./world.ts";

const LIMIT = { timeout: 120_000 };
const PLACE: Place = { host: "plain.example", path: PLAIN_PATH };
const DAY = 24 * 60 * 60;

const write = (number: number, did: ItemWrite["did"], kind: ItemWrite["kind"] = "change") => ({
  place: PLACE,
  kind,
  number,
  did,
});

const answer = (number: number, more: Partial<ItemState> = {}): ItemState => ({
  place: PLACE,
  kind: "change",
  number,
  title: "secret-title",
  url: "https://plain.example/secret-address",
  state: "open",
  ...more,
});

/** A channel bound to a repository of the plain host, with the two threads open. */
function bound(format: (typeof FORMATS)[number] = "files") {
  const world = new World(format);
  const repo = world.repo("app", { hosted: true });
  world.open(repo, A, B);
  return { world, repo };
}

/** A command of `thread` that makes `writes`, the host answering `found`. */
async function wrote(
  world: World,
  repo: string,
  writes: readonly ItemWrite[],
  found: readonly ItemState[],
  thread = A,
): Promise<void> {
  world.host.written = writes;
  world.host.found = { ok: found };
  await world.ran(thread, "plain-cli do it", repo);
}

/** The numbers asked by each read from the one at `from`. */
const asked = (world: World, from = 0): number[][] =>
  world.host.reads.slice(from).map(({ refs }) => refs.map(({ number }) => number));

/** Holds the host's answers until the latch is set. */
function hold(world: World): AsyncEvent {
  const release = new AsyncEvent();
  world.host.holding = release.wait();
  return release;
}

const failed = { failed: "signed-out", sentence: "Sign in to Plain." } as const;

describe("a command's writes", () => {
  test("are recorded with their place, and the thread's items read at once", LIMIT, async () => {
    const { world, repo } = bound();
    await wrote(world, repo, [write(5, "opened")], [answer(5)]);
    assert.deepEqual(world.repositories(), [
      {
        folder: repo,
        place: PLACE,
        commits: [],
        items: [
          { kind: "change", number: 5, did: ["opened"], open: true, touched: BASE, eventAt: BASE },
        ],
      },
    ]);
    assert.deepEqual(world.host.lines, [
      { command: "plain-cli do it", output: "", failed: false, place: PLACE },
    ]);
    assert.deepEqual(asked(world), [[5]]);
    const run = world.host.reads[0]?.run;
    assert.equal(run?.folder, world.stateDir);
    assert.equal(run?.signal?.aborted, false);
  });

  test("are asked of the host only for a line that runs its program", LIMIT, async () => {
    const { world, repo } = bound();
    let looked = 0;
    world.onLookup = () => {
      looked += 1;
    };
    await world.ran(A, "echo plain-cli; git status 'plain-cli do'", repo);
    assert.equal(world.host.lines.length, 0);
    assert.equal(looked, 0);
    await world.ran(A, "cd x && /opt/bin/plain-cli do it", repo, "printed", true);
    assert.equal(world.host.lines.length, 1);
    assert.equal(world.host.lines[0]?.failed, true);
  });

  test("in no repository the agent trusts have no place and no folder", LIMIT, async () => {
    const { world, repo } = bound();
    world.untrusted.add(repo);
    await wrote(world, repo, [write(5, "commented")], []);
    assert.equal(world.host.lines[0]?.place, null);
    assert.equal(world.repositories()[0]?.folder, null);
  });

  test("keep each deed once, in the order of the commands", LIMIT, async () => {
    const { world, repo } = bound();
    world.host.found = { ok: [answer(5)] };
    for (const did of ["opened", "commented", "edited", "commented"] as const) {
      world.host.written = [write(5, did)];
      await world.ran(A, "plain-cli do it", repo);
    }
    assert.deepEqual(world.items()[0]?.did, ["opened", "commented", "edited"]);
  });

  test("put nothing but references on disk", LIMIT, async () => {
    const { world, repo } = bound();
    world.host.written = [write(5, "commented")];
    world.host.found = { ok: [answer(5, { reviewDecision: "APPROVED", approvals: 1 })] };
    await world.ran(A, "plain-cli comment 5 --body secret-body", repo, "secret-output");
    const stored = readFileSync(world.path, "utf8");
    assert.equal(world.items().length, 1);
    for (const secret of ["secret-", "comment 5", "APPROVED"]) {
      assert.ok(!stored.includes(secret), secret);
    }
  });

  test("leave the items with their repository when its origin names another", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, commit("a"), repo);
    const hash = head(repo);
    await wrote(world, repo, [write(5, "commented")], [answer(5, { head: hash })]);
    assert.equal(world.recorded(hash)?.change, 5);
    git(repo, "config", "remote.origin.url", "https://plain.example/group/sub/other.git");
    await world.sh(A, commit("b"), repo);
    assert.deepEqual(
      world.repositories().map(({ folder, place, commits, items }) => ({
        folder,
        path: place?.path,
        commits: commits.map(({ change }) => change),
        items: items.map(({ number }) => number),
      })),
      [
        { folder: repo, path: "group/sub/other", commits: [undefined, undefined], items: [] },
        { folder: null, path: PLAIN_PATH, commits: [], items: [5] },
      ],
    );
  });

  test("named from elsewhere join the repository once it has a commit", LIMIT, async () => {
    const { world, repo } = bound();
    world.host.written = [write(5, "commented")];
    world.host.found = { ok: [answer(5)] };
    await world.ran(A, "plain-cli do it", world.root);
    assert.equal(world.repositories()[0]?.folder, null);
    await world.sh(A, commit("a"), repo);
    assert.deepEqual(
      world
        .repositories()
        .map(({ folder, commits, items }) => [folder, commits.length, items.length]),
      [[repo, 1, 1]],
    );
  });

  test("name one item, of the answer's kind, where numbers are shared", LIMIT, async () => {
    const { world, repo } = bound();
    world.host.sharedNumbers = true;
    // A command of issues on a number that is a change request's.
    await wrote(world, repo, [write(5, "commented", "issue")], [answer(5)]);
    assert.equal(world.items()[0]?.kind, "change");
    await wrote(world, repo, [write(5, "edited", "issue")], [answer(5)]);
    assert.deepEqual(
      world.items().map(({ kind, did }) => [kind, did]),
      [["change", ["commented", "edited"]]],
    );
  });

  test("name two items where the two have their own numbers", LIMIT, async () => {
    const { world, repo } = bound();
    await wrote(
      world,
      repo,
      [write(5, "commented", "issue"), write(5, "commented")],
      [answer(5), answer(5, { kind: "issue" })],
    );
    assert.deepEqual(
      world
        .items()
        .map(({ kind }) => kind)
        .toSorted(),
      ["change", "issue"],
    );
  });
});

describe("the host's state", () => {
  test("drops a claim it contradicts, and the item with no other", LIMIT, async () => {
    const { world, repo } = bound();
    await wrote(world, repo, [write(5, "opened"), write(5, "merged")], [answer(5)]);
    assert.deepEqual(world.items()[0]?.did, ["opened"]);
    assert.equal(world.items()[0]?.unchecked, undefined);
    await wrote(world, repo, [write(6, "closed")], [answer(5), answer(6)]);
    assert.deepEqual(
      world.items().map(({ number }) => number),
      [5],
    );
    assert.equal(world.state.thread(CHANNEL, A.thread)?.register?.itemsTotal, 1);
  });

  test("keeps what it does not contradict", LIMIT, async () => {
    const { world, repo } = bound();
    await wrote(world, repo, [write(5, "closed"), write(5, "reopened")], [answer(5)]);
    await wrote(world, repo, [write(6, "merged")], [answer(6, { state: "merged" })]);
    await wrote(world, repo, [write(7, "closed")], [answer(7, { state: "closed" })]);
    assert.deepEqual(
      world.items().map(({ number, did, open, merged }) => [number, did, open, merged]),
      [
        [5, ["closed", "reopened"], true, undefined],
        [6, ["merged"], false, true],
        [7, ["closed"], false, undefined],
      ],
    );
  });

  test("that leaves an item out says nothing of it", LIMIT, async () => {
    const { world, repo } = bound();
    await wrote(world, repo, [write(5, "commented")], []);
    assert.equal(world.items()[0]?.open, true);
    await world.clock.advance(600);
    await world.recorder.settled();
    assert.deepEqual(asked(world), [[5], [5]]);
  });

  test("that fails leaves the last one with its time, written once", LIMIT, async () => {
    const { world, repo } = bound();
    await wrote(world, repo, [write(5, "commented")], [answer(5)]);
    world.host.found = failed;
    await world.clock.advance(600);
    await world.recorder.settled();
    assert.equal(world.repositories()[0]?.stale, BASE);
    assert.equal(world.items()[0]?.open, true);
    const stored = readFileSync(world.path, "utf8");
    await world.clock.advance(600);
    await world.recorder.settled();
    assert.equal(world.host.reads.length, 3);
    assert.equal(readFileSync(world.path, "utf8"), stored);
    // A bot started again has no time of its own, and keeps the one written.
    await world.recorder.stop();
    await world.restart();
    await world.clock.advance(600);
    await world.recorder.settled();
    assert.equal(world.host.reads.length, 4);
    assert.equal(world.repositories()[0]?.stale, BASE);
    world.host.found = { ok: [answer(5)] };
    await world.clock.advance(600);
    await world.recorder.settled();
    assert.equal(world.repositories()[0]?.stale, undefined);
  });

  test("never read has no time when it first fails", LIMIT, async () => {
    const { world, repo } = bound();
    world.host.written = [write(5, "commented")];
    world.host.found = failed;
    await world.ran(A, "plain-cli do it", repo);
    assert.equal(world.repositories()[0]?.stale, null);
  });
});

describe("the timed reads", () => {
  test("do not run with nothing open", LIMIT, async () => {
    const { world, repo } = bound();
    assert.equal(world.clock.sleeping, 0);
    await wrote(world, repo, [write(5, "opened")], [answer(5, { state: "merged" })]);
    await world.clock.advance(3600);
    await world.recorder.settled();
    assert.equal(world.host.reads.length, 1);
    assert.equal(world.clock.sleeping, 0);
  });

  test("read an open item every ten minutes, for thirty days", LIMIT, async () => {
    const { world, repo } = bound();
    await wrote(world, repo, [write(5, "commented")], [answer(5)]);
    await world.clock.advance(599);
    assert.equal(world.host.reads.length, 1);
    await world.clock.advance(1);
    await world.recorder.settled();
    assert.equal(world.host.reads.length, 2);
    await world.clock.advance(31 * DAY);
    await world.recorder.settled();
    await world.clock.advance(3600);
    assert.equal(world.host.reads.length, 2);
    assert.equal(world.clock.sleeping, 0);
  });

  /** The seconds after the start at which the host was read, stepping a minute at a time. */
  async function minutes(world: World, until_: number): Promise<number[]> {
    const at: number[] = [];
    while (world.clock.now < until_) {
      const before = world.host.reads.length;
      await world.clock.advance(60);
      await world.recorder.settled();
      if (world.host.reads.length > before) at.push(world.clock.now);
    }
    return at;
  }

  test("read a request just opened every minute for five minutes", LIMIT, async () => {
    const { world, repo } = bound();
    await wrote(world, repo, [write(5, "opened")], [answer(5)]);
    assert.deepEqual(await minutes(world, 720), [60, 120, 180, 240, 300, 600]);
  });

  test("go on every minute while its checks are pending, for two hours", LIMIT, async () => {
    const { world, repo } = bound();
    const checks = { failing: 0, pending: 1, passed: 0, all: 1 };
    await wrote(world, repo, [write(5, "made ready")], [answer(5, { checks })]);
    const at = await minutes(world, 420);
    assert.deepEqual(at, [60, 120, 180, 240, 300, 360, 420]);
    await world.clock.advance(7200 - world.clock.now);
    await world.recorder.settled();
    // Past the two hours the ten minutes' read alone goes on.
    assert.deepEqual(await minutes(world, 7800), [7800]);
  });

  test("start over at a push for a request the thread opened, and no other", LIMIT, async () => {
    const { world, repo } = bound();
    const both = [answer(5), answer(6)];
    await wrote(world, repo, [write(5, "opened"), write(6, "commented")], both);
    await world.clock.advance(600);
    await world.recorder.settled();
    await world.sh(A, "git push -q origin main:feat", repo);
    assert.deepEqual(
      world.items().map(({ eventAt, touched }) => [eventAt, touched]),
      [
        [BASE + 600, BASE + 600],
        [undefined, BASE],
      ],
    );
    const before = world.host.reads.length;
    await world.clock.advance(60);
    await world.recorder.settled();
    assert.equal(world.host.reads.length, before + 1);
  });

  test("start over at a push for a request that holds a commit of the thread", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
    await wrote(world, repo, [write(7, "commented")], [answer(7, { head: head(repo) })]);
    await world.clock.advance(600);
    await world.recorder.settled();
    await world.sh(A, `${commit("b")}; git push -q origin feat`, repo);
    assert.equal(world.items()[0]?.eventAt, BASE + 600);
  });

  test("ask once for the items two threads have, with one request", LIMIT, async () => {
    const { world, repo } = bound();
    await wrote(world, repo, [write(5, "commented")], [answer(5)]);
    await wrote(world, repo, [write(5, "commented"), write(6, "commented")], [answer(5)], B);
    const before = world.host.reads.length;
    world.host.found = { ok: [answer(5, { state: "closed" }), answer(6)] };
    await world.clock.advance(600);
    await world.recorder.settled();
    assert.deepEqual(asked(world, before), [[5, 5, 6]]);
    assert.equal(world.items(A)[0]?.open, false);
    assert.deepEqual(
      world.items(B).map(({ open }) => open),
      [false, true],
    );
  });

  test("start again from the register after a restart", LIMIT, async () => {
    const { world, repo } = bound();
    await wrote(world, repo, [write(5, "opened")], [answer(5)]);
    await world.recorder.stop();
    assert.equal(world.clock.sleeping, 0);
    await world.restart();
    await world.clock.advance(60);
    await world.recorder.settled();
    assert.deepEqual(asked(world, 1), [[5]]);
  });
});

describe("while a read is out", () => {
  test("what a command writes is judged by the read that follows it", LIMIT, async () => {
    const { world, repo } = bound();
    const release = hold(world);
    world.host.written = [write(5, "commented")];
    world.host.found = { ok: [answer(5)] };
    world.recorder.ran(A, "plain-cli do it", "", false, repo);
    await until(() => world.host.reads.length === 1, "the first read");
    world.host.written = [write(5, "closed")];
    world.host.found = { ok: [answer(5, { state: "closed" })] };
    world.recorder.ran(A, "plain-cli do it", "", false, repo);
    await until(() => world.items()[0]?.unchecked !== undefined, "the second write");
    release.set();
    await world.recorder.settled();
    assert.equal(world.host.reads.length, 2);
    assert.deepEqual(world.items()[0]?.did, ["commented", "closed"]);
    assert.equal(world.items()[0]?.open, false);
  });

  /** A read of the item of `A` that the host has not answered. */
  async function out(world: World, repo: string): Promise<AsyncEvent> {
    const release = hold(world);
    world.host.written = [write(5, "commented")];
    world.host.found = { ok: [answer(5, { state: "closed" })] };
    world.recorder.ran(A, "plain-cli do it", "", false, repo);
    await until(() => world.host.reads.length === 1, "the read");
    return release;
  }

  test("a thread deleted ends the read", LIMIT, async () => {
    const { world, repo } = bound();
    const release = await out(world, repo);
    world.state.removeThread(CHANNEL, A.thread);
    assert.equal(world.host.reads[0]?.run.signal?.aborted, true);
    release.set();
    await world.recorder.settled();
    assert.equal(world.state.thread(CHANNEL, A.thread), null);
    // The timer finds nothing at its next turn, and none follows.
    await world.clock.advance(600);
    assert.equal(world.host.reads.length, 1);
    assert.equal(world.clock.sleeping, 0);
  });

  test("a channel unbound keeps its threads' registers and takes the answer", LIMIT, async () => {
    const { world, repo } = bound();
    const release = await out(world, repo);
    world.state.unbind(CHANNEL);
    release.set();
    await world.recorder.settled();
    assert.equal(world.items()[0]?.open, false);
  });

  test("a stop ends it, with the timers, and nothing is written after", LIMIT, async () => {
    const { world, repo } = bound();
    const release = await out(world, repo);
    await world.recorder.stop();
    assert.equal(world.host.reads[0]?.run.signal?.aborted, true);
    assert.equal(world.clock.sleeping, 0);
    const stored = readFileSync(world.path, "utf8");
    release.set();
    await world.recorder.settled();
    assert.equal(readFileSync(world.path, "utf8"), stored);
  });
});

test("a read takes the stale mark from the repositories it gave, and no other", LIMIT, async () => {
  const { world, repo } = bound();
  const other: Place = { ...PLACE, path: "group/sub/other" };
  const writes = [write(5, "commented"), { ...write(6, "commented"), place: other }];
  await wrote(world, repo, writes, [answer(5), answer(6, { place: other })]);
  world.host.found = failed;
  await world.clock.advance(600);
  await world.recorder.settled();
  assert.deepEqual(
    world.repositories().map(({ stale }) => stale),
    [BASE, BASE],
  );
  // The next read is of one repository alone.
  world.host.found = { ok: [answer(5)] };
  world.recorder.listed(PLACE, { changes: [], issues: [] });
  await world.recorder.settled();
  assert.deepEqual(
    world.repositories().map(({ stale }) => stale),
    [undefined, BASE],
  );
  world.host.found = { ok: [answer(5), answer(6, { place: other })] };
  await world.clock.advance(600);
  await world.recorder.settled();
  assert.deepEqual(
    world.repositories().map(({ stale }) => stale),
    [undefined, undefined],
  );
});

test("a repository is stale since its own last read, not another's", LIMIT, async () => {
  const { world, repo } = bound();
  const other: Place = { ...PLACE, path: "group/sub/other" };
  const writes = [write(5, "commented"), { ...write(6, "commented"), place: other }];
  await wrote(world, repo, writes, [answer(5), answer(6, { place: other })]);
  await world.clock.advance(100);
  world.host.found = { ok: [answer(5)] };
  world.recorder.listed(PLACE, { changes: [], issues: [] });
  await world.recorder.settled();
  world.host.found = failed;
  await world.clock.advance(500);
  await world.recorder.settled();
  assert.deepEqual(
    world.repositories().map(({ stale }) => stale),
    [BASE + 100, BASE],
  );
});

test("a thread deleted leaves no head of its items behind", LIMIT, async () => {
  const { world, repo } = bound();
  await world.sh(B, `git switch -qc feat; ${commit("b")}`, repo);
  const earlier = head(repo);
  await world.sh(A, commit("a"), repo);
  await wrote(world, repo, [write(5, "commented")], [answer(5, { head: head(repo) })]);
  world.state.removeThread(CHANNEL, A.thread);
  // The same number named again: what the host said for the deleted thread is gone.
  await wrote(world, repo, [write(5, "commented")], [], B);
  await world.sh(B, commit("c"), repo);
  assert.equal(world.recorded(earlier, B)?.change, undefined);
});

test("a command whose output was cut is read as one that failed", LIMIT, async () => {
  const { world, repo } = bound();
  for (const [callId, cut] of [
    ["1", false],
    ["2", true],
  ] as const) {
    const input = { line: "plain-cli do it" };
    const started = { type: "call_started", callId, toolName: "run", input };
    world.recorder.note(A, started as never, repo);
    const ended = { type: "call_ended", callId, output: "a preview", isError: false };
    world.recorder.note(A, { ...ended, ...(cut && { cut }) } as never, repo);
    await world.recorder.settled();
  }
  assert.deepEqual(
    world.host.lines.map(({ failed }) => failed),
    [false, true],
  );
});

const found = (number: number, branch: string, at: string, fork = false) => ({
  number,
  branch,
  head: at,
  fork,
});

describe("requests, links and lookups", () => {
  test("a request is judged by the pushed commits of its branch alone", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, `${commit("a")}; git push -q origin main`, repo);
    // A request of the branch `feat`, whose head holds the commit of `main` and none of `feat`.
    world.host.branchChanges = { ok: [found(4, "feat", head(repo))] };
    await world.sh(A, `git switch -qc feat; ${commit("b")}; git push -q origin feat`, repo);
    assert.deepEqual(world.host.lookups.at(-1)?.branches.toSorted(), ["feat", "main"]);
    assert.deepEqual(world.items(), []);
  });

  /** Returns what makes the next run of git that lists commits for a link fail, and that one alone. */
  function failsOnce(t: TestContext, world: World): () => void {
    const flag = join(world.root, "fail");
    shimGit(
      t,
      `case " $* " in *" rev-list --no-walk "*) if rm "${flag}" 2>/dev/null; then exit 128; fi;; esac`,
    );
    return () => writeFileSync(flag, "");
  }

  test("a link that fails loses no lookup", LIMIT, async (t) => {
    const { world, repo } = bound();
    await wrote(world, repo, [write(3, "commented")], [answer(3, { head: head(repo) })]);
    const fail = failsOnce(t, world);
    // Both readings: what the first one learnt, the second would not ask git again.
    fail();
    await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
    fail();
    await world.sh(A, "git push -q origin feat", repo);
    assert.equal(existsSync(join(world.root, "fail")), false, "the failure was not used");
    assert.deepEqual(world.host.lookups[0]?.branches, ["feat"]);
  });

  test("a link of one thread that fails leaves the others theirs", LIMIT, async (t) => {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
    const first = head(repo);
    await world.sh(B, commit("b"), repo);
    const second = head(repo);
    const answers = [answer(9, { head: second })];
    await wrote(world, repo, [write(9, "commented")], answers);
    assert.equal(world.recorded(first)?.change, 9);
    await world.sh(B, commit("c"), repo);
    const fail = failsOnce(t, world);
    // The new head has the commits of both placed again, A's first.
    world.host.found = { ok: [answer(9, { head: head(repo) })] };
    const release = hold(world);
    world.host.written = [write(9, "commented")];
    world.recorder.ran(B, "plain-cli do it", "", false, repo);
    await until(() => world.host.reads.length === 2, "the read");
    fail();
    release.set();
    await world.recorder.settled();
    assert.equal(existsSync(join(world.root, "fail")), false, "the failure was not used");
    assert.equal(world.recorded(second, B)?.change, 9);
  });

  test("of equal heads, a request closed without a merge gives way", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
    const hash = head(repo);
    const writes = [write(1, "opened"), write(2, "opened")];
    await wrote(world, repo, writes, [answer(1, { head: hash }), answer(2, { head: hash })]);
    assert.equal(world.recorded(hash)?.change, 1);
    for (const [closed, other, state] of [
      [1, 2, "merged"],
      [2, 1, "open"],
    ] as const) {
      // No head moved: the states alone say which keeps the commit.
      const states = [
        answer(closed, { state: "closed", head: hash }),
        answer(other, { state, head: hash }),
      ];
      await wrote(world, repo, writes, states);
      assert.equal(world.recorded(hash)?.change, other, state);
    }
  });

  test("a closed request not read since a restart gives way too", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}; ${commit("b")}`, repo);
    const [first, last] = [head(repo, "HEAD~1"), head(repo)];
    await wrote(world, repo, [write(1, "opened")], [answer(1, { head: last })]);
    await wrote(world, repo, [write(1, "closed")], [answer(1, { state: "closed", head: last })]);
    await world.restart();
    // A closed request is not read again, so its head is not known any more.
    await wrote(world, repo, [write(2, "opened")], [answer(2, { head: last })]);
    assert.deepEqual(asked(world).at(-1), [2]);
    const changes = () => [first, last].map((hash) => world.recorded(hash)?.change);
    assert.deepEqual(changes(), [2, 2]);
    // Squashed, its branch deleted: the commits stand under the one that was merged.
    await world.sh(A, "git switch -q main; git branch -qD feat", repo);
    await wrote(world, repo, [write(2, "merged")], [answer(2, { state: "merged", head: last })]);
    assert.deepEqual(changes(), [2, 2]);
  });

  test("a closed request with no head known keeps what no other head shows", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
    const own = head(repo);
    await wrote(world, repo, [write(1, "opened")], [answer(1, { head: own })]);
    await wrote(world, repo, [write(1, "closed")], [answer(1, { state: "closed", head: own })]);
    await world.restart();
    // Another request, whose head comes after it, and which the host does not list it in.
    terminal(commit("theirs"), repo);
    const theirs = head(repo);
    world.host.commitsOf = () => [theirs];
    await wrote(world, repo, [write(2, "commented")], [answer(2, { head: theirs })]);
    assert.equal(world.recorded(own)?.change, 1);
    // One that lists it has it: closed without a merge, the first wins over no live one.
    world.host.commitsOf = () => [own, theirs];
    terminal(commit("more"), repo);
    await wrote(world, repo, [write(2, "commented")], [answer(2, { head: head(repo) })]);
    assert.equal(world.recorded(own)?.change, 2);
  });

  test(
    "a request with no head known gives way to no closed one, nor while open",
    LIMIT,
    async () => {
      for (const state of ["closed", "open"] as const) {
        const { world, repo } = bound();
        await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
        const own = head(repo);
        await wrote(world, repo, [write(1, "opened")], [answer(1, { state, head: own })]);
        assert.equal(world.recorded(own)?.change, 1);
        await world.restart();
        // The answer leaves the first out.
        await wrote(world, repo, [write(2, "commented")], [answer(2, { state, head: own })]);
        assert.equal(world.recorded(own)?.change, 1, state);
      }
    },
  );

  test("a request found later has the time it was found", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}; git push -q origin feat`, repo);
    await world.clock.advance(600);
    world.host.branchChanges = { ok: [found(9, "feat", head(repo))] };
    world.host.found = { ok: [answer(9, { head: head(repo) })] };
    // A script opened it in a later command of the turn.
    world.recorder.note(A, { type: "turn_ended" } as never, repo);
    await world.recorder.settled();
    assert.deepEqual(
      world.items().map(({ touched, eventAt }) => [touched, eventAt]),
      [[BASE + 600, BASE + 600]],
    );
    const before = world.host.reads.length;
    await world.clock.advance(60);
    await world.recorder.settled();
    assert.equal(world.host.reads.length, before + 1);
  });

  test("a lookup that fails at a turn's end leaves the others to run", LIMIT, async (t) => {
    const { world, repo } = bound();
    const other = world.repo("other", { hosted: true });
    await world.sh(A, `git switch -qc feat-one; ${commit("a")}; git push -q origin feat-one`, repo);
    await world.sh(
      A,
      `git switch -qc feat-two; ${commit("b")}; git push -q origin feat-two`,
      other,
    );
    const before = world.host.lookups.length;
    shimGit(t, `case "$*" in *refs/remotes/origin/feat-one*) exit 128;; esac`);
    world.recorder.note(A, { type: "turn_ended" } as never, repo);
    await world.recorder.settled();
    assert.deepEqual(
      world.host.lookups.slice(before).map(({ branches }) => branches),
      [["feat-two"]],
    );
  });
});

/** What was asked of the host about the commits of its change requests, from the question at `from`. */
const listed = (world: World, from = 0) =>
  world.host.listings
    .slice(from)
    .map(({ sought }) => sought.map(({ number, commits }) => [number, ...commits]));

describe("the commits a change request holds", () => {
  test("are those the host lists, not all its head comes after", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, `${commit("a")}; git push -q origin main`, repo);
    const mine = head(repo);
    terminal(`git switch -qc other; ${commit("theirs")}; git push -q origin other`, repo);
    const theirs = head(repo);
    // A colleague's request, on a branch cut after the thread pushed to the default one.
    await wrote(world, repo, [write(12, "commented")], [answer(12, { head: theirs })]);
    assert.equal(world.recorded(mine)?.change, undefined);
    assert.deepEqual(listed(world), [[[12, mine]]]);
    const run = world.host.listings[0]?.run;
    assert.deepEqual([world.host.listings[0]?.place, run?.folder], [PLACE, world.stateDir]);
  });

  test("decide whether a request found by a branch is the thread's", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc work; ${commit("a")}; git push -q origin HEAD:main`, repo);
    terminal(`git switch -qc other; ${commit("theirs")}; git push -q origin other`, repo);
    const theirs = head(repo);
    terminal(
      `git switch -q main; git merge -q --ff-only work; ${commit("m1")}; ${commit("m2")}; git push -q origin main`,
      repo,
    );
    // The branch nearest to the thread's commit is now the colleague's.
    world.host.branchChanges = { ok: [found(12, "other", theirs)] };
    world.host.found = { ok: [answer(12, { head: theirs })] };
    world.recorder.note(A, { type: "turn_ended" } as never, repo);
    await world.recorder.settled();
    assert.deepEqual(world.host.lookups.at(-1)?.branches, ["other"]);
    assert.deepEqual(world.items(), []);
  });

  test("are asked only of the requests that can hold one, and once a head", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
    const first = head(repo);
    const other = head(repo, "main");
    const writes = [write(1, "opened"), write(2, "commented")];
    await wrote(world, repo, writes, [answer(1, { head: first }), answer(2, { head: other })]);
    // git shows that the second one, whose head is before the commit, holds none.
    assert.deepEqual(listed(world), [[[1, first]]]);
    // The same head, a reading of the repository and a timed read: nothing new to ask.
    await world.sh(A, "git branch other", repo);
    await world.clock.advance(600);
    await world.recorder.settled();
    assert.equal(world.host.listings.length, 1);
    // A commit the request does not have yet is not asked of it.
    await world.sh(A, commit("b"), repo);
    const second = head(repo);
    assert.equal(world.host.listings.length, 1);
    assert.equal(world.recorded(second)?.change, undefined);
    world.host.found = { ok: [answer(1, { head: second }), answer(2, { head: other })] };
    await world.clock.advance(600);
    await world.recorder.settled();
    assert.deepEqual(listed(world, 1), [[[1, first, second]]]);
    assert.equal(world.recorded(second)?.change, 1);
  });

  test("are asked again when the request asks to change another branch", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}; ${commit("b")}`, repo);
    const [first, last] = [head(repo, "HEAD~1"), head(repo)];
    await wrote(world, repo, [write(1, "opened")], [answer(1, { head: last, base: "main" })]);
    assert.equal(world.recorded(first)?.change, 1);
    world.host.commitsOf = () => [last];
    world.host.found = { ok: [answer(1, { head: last, base: "dev" })] };
    // The next read alone: every ten minutes git is read whatever it says.
    await world.clock.advance(60);
    await world.recorder.settled();
    assert.equal(world.recorded(first)?.change, undefined);
    assert.equal(world.recorded(last)?.change, 1);
  });

  test(
    "are asked for a head the repository lacks: the pushed ones, and its own",
    LIMIT,
    async () => {
      const { world, repo } = bound();
      await world.sh(A, `git switch -qc feat; ${commit("a")}; git push -q origin feat`, repo);
      const pushed = head(repo);
      await world.sh(A, commit("b"), repo);
      // The branch was updated on the web, and nobody fetched it.
      world.host.commitsOf = () => [pushed];
      await wrote(world, repo, [write(1, "opened")], [answer(1, { head: "f".repeat(40) })]);
      assert.deepEqual(listed(world), [[[1, pushed]]]);
      assert.equal(world.recorded(pushed)?.change, 1);
      // One whose list no longer has it loses it.
      world.host.commitsOf = () => ["e".repeat(40)];
      await wrote(world, repo, [write(1, "edited")], [answer(1, { head: "e".repeat(40) })]);
      assert.equal(world.recorded(pushed)?.change, undefined);
    },
  );

  test("a request closed without a merge wins over no other", LIMIT, async () => {
    for (const state of ["open", "merged"] as const) {
      const { world, repo } = bound();
      await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
      const own = head(repo);
      const closed = answer(1, { state: "closed", head: own });
      await wrote(world, repo, [write(1, "opened")], [closed]);
      // Alone, the closed one has it.
      assert.equal(world.recorded(own)?.change, 1);
      await world.sh(A, commit("b"), repo);
      // Its head is before the other's, which made it the nearest one.
      const live = answer(2, { state, head: head(repo) });
      await wrote(world, repo, [write(2, "opened")], [closed, live]);
      assert.equal(world.recorded(own)?.change, 2, state);
      assert.equal(world.recorded(head(repo))?.change, 2, state);
    }
  });

  test("a merged request keeps its commits, squashed or rebased", LIMIT, async () => {
    for (const merge of [
      "git merge -q --squash feat; git commit -qm squashed",
      "git commit -q --allow-empty -m other; git cherry-pick feat~1 feat",
    ]) {
      const { world, repo } = bound();
      await world.sh(A, `git switch -qc feat; ${commit("a")}; ${commit("b")}`, repo);
      const own = [head(repo, "HEAD~1"), head(repo)];
      await world.sh(A, "git push -q origin feat", repo);
      await wrote(world, repo, [write(1, "opened")], [answer(1, { head: own[1] as string })]);
      const changes = () => own.map((hash) => world.recorded(hash)?.change);
      assert.deepEqual(changes(), [1, 1]);
      // On the web, and the branch deleted here and there.
      terminal(
        `git switch -q main; ${merge}; git push -q origin main :feat; git branch -qD feat`,
        repo,
      );
      const merged = [answer(1, { state: "merged", head: own[1] as string })];
      await wrote(world, repo, [write(1, "merged")], merged);
      assert.deepEqual(changes(), [1, 1], merge);
      assert.equal(world.items()[0]?.merged, true);
      // A bot started again asks for its title, and with it which commits it holds.
      await world.restart();
      world.recorder.tellAll();
      await world.recorder.settled();
      await world.sh(A, "git branch other", repo);
      assert.deepEqual(changes(), [1, 1], merge);
      assert.deepEqual(world.told.get(A.thread)?.commits, 2);
    }
  });

  test("stay as they are while the host does not say, and are asked again", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
    const first = head(repo);
    await wrote(world, repo, [write(1, "opened")], [answer(1, { head: first })]);
    await world.sh(A, commit("b"), repo);
    const second = head(repo);
    const asked_ = world.host.listings.length;
    world.host.listing = { failed: "timed-out", sentence: "No network." };
    await wrote(world, repo, [write(1, "edited")], [answer(1, { head: second })]);
    assert.equal(world.recorded(first)?.change, 1);
    assert.equal(world.recorded(second)?.change, undefined);
    // Once: a failure starts no other question on its own.
    assert.equal(world.host.listings.length, asked_ + 1);
    // One it leaves out is a request it does not tell of.
    world.host.listing = { ok: [] };
    await world.sh(A, "git branch other", repo);
    assert.equal(world.recorded(first)?.change, 1);
    assert.equal(world.host.listings.length, asked_ + 2);
    world.host.listing = null;
    await world.clock.advance(600);
    await world.recorder.settled();
    assert.equal(world.recorded(second)?.change, 1);
  });

  test("a closed request takes no commit while an open one may hold it", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
    const own = head(repo);
    world.host.listing = { ok: [{ number: 1, commits: [own] }] };
    const answers = [answer(1, { state: "closed", head: own }), answer(2, { head: own })];
    await wrote(world, repo, [write(1, "opened"), write(2, "opened")], answers);
    assert.equal(world.recorded(own)?.change, undefined);
    world.host.listing = null;
    await world.sh(A, "git branch other", repo);
    assert.equal(world.recorded(own)?.change, 2);
  });

  /** Holds the host's next answer of the commits it lists until the latch is set, then gives `answers`. */
  function listsLate(world: World, answers: typeof world.host.listing): AsyncEvent {
    const release = new AsyncEvent();
    const plain = world.host.commitsHeld.bind(world.host);
    world.host.commitsHeld = async (...question) => {
      const said = plain(...question);
      await release.wait();
      return answers ?? said;
    };
    return release;
  }

  test("a question that is out is not asked again meanwhile", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
    const own = head(repo);
    const release = listsLate(world, { failed: "timed-out", sentence: "No answer." });
    world.host.written = [write(1, "opened")];
    world.host.found = { ok: [answer(1, { head: own })] };
    world.recorder.ran(A, "plain-cli do it", "", false, repo);
    await until(() => world.host.listings.length === 1, "the question");
    // A reading places the commits after it recorded them: the last one may do it once the answer
    // is there, and ask again. The three before it have done it while the question was out.
    for (const count of [1, 2, 3, 4]) {
      await (await world.start(B, commit(`b${count}`), repo)).done;
      await until(() => world.hashes(B).length === count, "the reading");
    }
    release.set();
    await world.recorder.settled();
    assert.ok(world.host.listings.length <= 2, `${world.host.listings.length} questions`);
  });

  test("two lookups of one push ask for its commits once", LIMIT, async (t) => {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
    const own = head(repo);
    world.host.branchChanges = { ok: [found(4, "feat", own)] };
    world.host.found = { ok: [answer(4, { head: own })] };
    const release = listsLate(world, null);
    const looks = t.mock.method(HostReads.prototype, "changes");
    const lists = t.mock.method(HostReads.prototype, "list");
    // Both lookups are waiting at the host before either has its commits to ask about.
    const first = new AsyncEvent();
    const plain = world.host.changesOf.bind(world.host);
    world.host.changesOf = async (...question) => {
      const said = await plain(...question);
      await first.wait();
      return said;
    };
    await (await world.start(A, "git push -q origin feat", repo)).done;
    await until(() => world.host.lookups.length === 1, "the first lookup");
    world.recorder.note(A, { type: "turn_ended" } as never, repo);
    await until(() => looks.mock.callCount() === 2, "the second lookup");
    first.set();
    await until(() => lists.mock.callCount() === 2, "the second question");
    release.set();
    await world.recorder.settled();
    assert.deepEqual(listed(world), [[[4, own]]]);
    assert.equal(world.recorded(own)?.change, 4);
  });

  test("of requests whose heads went apart, a commit keeps the one it has", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
    const own = head(repo);
    terminal(
      `git switch -qc one; ${commit("one")}; git switch -qc two feat; ${commit("two")}`,
      repo,
    );
    const [one, two] = [head(repo, "one"), head(repo, "two")];
    await wrote(world, repo, [write(2, "opened")], [answer(2, { head: two })]);
    assert.equal(world.recorded(own)?.change, 2);
    const both = [answer(1, { head: one }), answer(2, { head: two })];
    await wrote(world, repo, [write(1, "opened")], both);
    assert.equal(world.recorded(own)?.change, 2);
  });

  test("a question of many threads is one", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
    const first = head(repo);
    await world.sh(B, commit("b"), repo);
    const second = head(repo);
    const answers = [answer(1, { head: second })];
    await wrote(world, repo, [write(1, "commented")], answers, B);
    const before = world.host.listings.length;
    await wrote(world, repo, [write(1, "commented")], answers);
    assert.deepEqual(listed(world, before), [[[1, first]]]);
    await world.restart();
    await world.clock.advance(600);
    await world.recorder.settled();
    assert.deepEqual(listed(world, before + 1), [[[1, first, second]]]);
  });

  const down = { failed: "timed-out", sentence: "No answer." } as const;

  /** A thread's pushed commit and a request of it found merged, its one question unanswered. */
  async function mergedUnasked() {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}; git push -q origin feat`, repo);
    const own = head(repo);
    world.host.listing = down;
    const merged = [answer(1, { state: "merged", head: own })];
    await wrote(world, repo, [write(1, "opened"), write(1, "merged")], merged);
    assert.equal(world.recorded(own)?.change, undefined);
    assert.equal(world.host.listings.length, 1);
    return { world, repo, own };
  }

  /** Lets `seconds` pass, and what they start end. */
  async function pass(world: World, seconds: number): Promise<void> {
    await world.clock.advance(seconds);
    await world.recorder.settled();
  }

  test("left unanswered, are asked again every ten minutes until answered", LIMIT, async () => {
    const { world, own } = await mergedUnasked();
    for (const questions of [2, 3]) {
      await pass(world, 600);
      assert.equal(world.host.listings.length, questions);
    }
    world.host.listing = null;
    await pass(world, 600);
    assert.equal(world.recorded(own)?.change, 1);
    await pass(world, 600);
    assert.equal(world.host.listings.length, 4);
    // Its state is final: no read of it beside the one that followed its command.
    assert.equal(world.host.reads.length, 1);
  });

  test("left unanswered, are asked no more after thirty days untouched", LIMIT, async () => {
    const { world } = await mergedUnasked();
    await pass(world, 31 * DAY);
    const questions = world.host.listings.length;
    await pass(world, 600);
    await pass(world, 600);
    assert.equal(world.host.listings.length, questions);
  });

  test("of a merged request are asked after a restart too", LIMIT, async () => {
    const { world, own } = await mergedUnasked();
    await world.restart();
    world.host.listing = null;
    await pass(world, 600);
    assert.equal(world.recorded(own)?.change, 1);
    await pass(world, 600);
    // Read once for its head, and no more once every pushed commit is under a request.
    assert.deepEqual(asked(world, 1), [[1]]);
    await world.restart();
    await pass(world, 600);
    assert.deepEqual(asked(world, 2), []);
  });

  test("answered to a branch's lookup are written at once", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}; git push -q origin feat`, repo);
    const own = head(repo);
    world.host.listing = down;
    await wrote(world, repo, [write(1, "opened")], [answer(1, { head: own })]);
    world.host.listing = null;
    world.host.branchChanges = { ok: [found(1, "feat", own)] };
    world.recorder.note(A, { type: "turn_ended" } as never, repo);
    await world.recorder.settled();
    assert.equal(world.recorded(own)?.change, 1);
  });

  test("that come up while a question is out are asked all the same", LIMIT, async (t) => {
    const { world, repo } = bound();
    // B's request is merged, and at a head nobody fetched: the pushed commits are asked of it.
    const merged = answer(2, { state: "merged", head: "f".repeat(40) });
    await wrote(world, repo, [write(2, "merged")], [merged], B);
    await world.sh(B, commit("b"), repo);
    const second = head(repo);
    await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
    const first = head(repo);
    const plain = world.host.commitsHeld.bind(world.host);
    let out = false;
    world.host.commitsHeld = async (_place, _sought, run) => {
      world.host.commitsHeld = plain;
      out = true;
      await new Promise((resolve) => run.signal?.addEventListener("abort", resolve));
      return down;
    };
    world.host.written = [write(1, "opened")];
    world.host.found = { ok: [answer(1, { head: first })] };
    world.recorder.ran(A, "plain-cli do it", "", false, repo);
    await until(() => out, "the question");
    // B's commit is pushed by one process of git, so by one reading, which looks it up once it
    // has linked the commits.
    const push = `git update-ref refs/remotes/origin/other ${second}`;
    const looks = t.mock.method(HostReads.prototype, "changes");
    await (await world.start(B, push, repo)).done;
    await until(() => looks.mock.callCount() === 1, "the reading");
    world.host.commitsOf = () => [second];
    // The thread that asked is gone, and its question with it.
    world.state.removeThread(CHANNEL, A.thread);
    await world.recorder.settled();
    await pass(world, 600);
    assert.equal(world.recorded(second, B)?.change, 2);
  });

  test("past the end of a cut list change no link, and are asked once a head", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
    const first = head(repo);
    await wrote(world, repo, [write(1, "opened")], [answer(1, { head: first })]);
    assert.equal(world.recorded(first)?.change, 1);
    await world.sh(A, commit("b"), repo);
    const second = head(repo);
    const links = () => [world.recorded(first)?.change, world.recorded(second)?.change];
    world.host.listing = { ok: [{ number: 1, commits: [], cut: true }] };
    const open = answer(1, { head: second });
    await wrote(world, repo, [write(1, "edited")], [open]);
    const questions = world.host.listings.length;
    // Neither the one it had nor the one that is new: it is not told.
    assert.deepEqual(links(), [1, undefined]);
    await world.sh(A, "git branch other", repo);
    await pass(world, 600);
    assert.equal(world.host.listings.length, questions);
    // A closed one that holds them takes neither while the cut one may.
    const closed = answer(2, { state: "closed", head: second });
    world.host.listing = { ok: [{ number: 2, commits: [first, second] }] };
    await wrote(world, repo, [write(2, "commented")], [open, closed]);
    assert.deepEqual(links(), [1, undefined]);
    world.host.listing = null;
    await world.sh(A, commit("c"), repo);
    await wrote(world, repo, [write(1, "edited")], [answer(1, { head: head(repo) }), closed]);
    assert.equal(world.recorded(second)?.change, 1);
  });

  test("unanswered are logged once a host, until one is answered", LIMIT, async (t) => {
    const lines: string[] = [];
    const previous = setWriter((line) => lines.push(line));
    t.after(() => setWriter(previous));
    const { world, repo } = await mergedUnasked();
    const warned = () => lines.filter((line) => line.includes("could not read the commits"));
    await pass(world, 600);
    assert.equal(warned().length, 1, lines.join("\n"));
    assert.match(warned()[0] ?? "", /on Plain: timed-out$/);
    world.host.listing = null;
    await pass(world, 600);
    world.host.listing = down;
    await world.sh(A, `${commit("b")}; git push -q origin feat`, repo);
    const next = head(repo);
    await wrote(world, repo, [write(3, "opened")], [answer(3, { head: next })]);
    assert.equal(warned().length, 2, lines.join("\n"));
  });

  test("of a request the host has not read keep a closed one from them", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
    const own = head(repo);
    world.host.statesAtOnce = 1;
    const plain = world.host.states.bind(world.host);
    world.host.states = async (refs, run) => {
      const said = await plain(refs, run);
      return refs[0]?.number === 2 ? down : said;
    };
    const closed = answer(1, { state: "closed", head: own });
    await wrote(world, repo, [write(1, "opened"), write(2, "opened")], [closed]);
    assert.equal(world.recorded(own)?.change, undefined);
  });

  test("of a request not read since a restart leave it its commits", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
    const own = head(repo);
    const closed = answer(1, { state: "closed", head: own });
    const live = answer(2, { head: own });
    await wrote(world, repo, [write(1, "opened"), write(2, "opened")], [closed, live]);
    assert.equal(world.recorded(own)?.change, 2);
    await world.restart();
    // The open one's read fails; a command names the closed one, which is read and holds it.
    world.host.statesAtOnce = 1;
    const plain = world.host.states.bind(world.host);
    world.host.states = async (refs, run) => {
      const said = await plain(refs, run);
      return refs[0]?.number === 2 ? down : said;
    };
    await wrote(world, repo, [write(1, "reopened")], [closed]);
    assert.equal(world.recorded(own)?.change, 2);
  });

  test(
    "a stop, or the threads that wait for it gone, ends a question that is out",
    LIMIT,
    async () => {
      for (const end of ["stop", "delete"] as const) {
        const { world, repo } = bound();
        await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
        const own = head(repo);
        let signal: AbortSignal | undefined;
        world.host.commitsHeld = async (_place, _sought, run) => {
          signal = run.signal;
          await new Promise((resolve) => signal?.addEventListener("abort", resolve));
          return { ok: [{ number: 1, commits: [own] }] };
        };
        world.host.written = [write(1, "opened")];
        world.host.found = { ok: [answer(1, { head: own })] };
        world.recorder.ran(A, "plain-cli do it", "", false, repo);
        await until(() => signal !== undefined, "the question");
        if (end === "delete") {
          // A reading of git waits for no host.
          await (await world.start(B, commit("b"), repo)).done;
          await until(() => world.hashes(B).length === 1, "the reading");
          world.state.removeThread(CHANNEL, A.thread);
          await world.recorder.settled();
        } else await world.recorder.stop();
        assert.equal(signal?.aborted, true, end);
        assert.equal(world.recorded(own)?.change, undefined, end);
      }
    },
  );
});

const unanswered = { failed: "timed-out", sentence: "No answer." } as const;

/** Ends a turn of thread A, and what that starts. */
async function turnEnd(world: World, repo: string): Promise<void> {
  world.recorder.note(A, { type: "turn_ended" } as never, repo);
  await world.recorder.settled();
}

/** Lets `seconds` pass, and what they start end. */
async function later(world: World, seconds: number): Promise<void> {
  await world.clock.advance(seconds);
  await world.recorder.settled();
}

describe("a request found by a branch while the host gives no answer", () => {
  /** A pushed commit, then its request opened elsewhere: the host answers for it once `back`. */
  async function opened(silent: "commits" | "lookup") {
    const { world, repo } = bound();
    await world.sh(A, `git switch -qc feat; ${commit("a")}; git push -q origin feat`, repo);
    const own = head(repo);
    await turnEnd(world, repo);
    const found = { ok: [{ number: 1, branch: "feat", head: own, fork: false }] };
    world.host.branchChanges = silent === "lookup" ? unanswered : found;
    world.host.listing = silent === "commits" ? unanswered : null;
    world.host.found = { ok: [answer(1, { head: own })] };
    const back = () => {
      world.host.branchChanges = found;
      world.host.listing = null;
    };
    return { world, repo, own, back };
  }

  for (const silent of ["commits", "lookup"] as const) {
    test(`is looked for every ten minutes after both turn ends (${silent})`, LIMIT, async () => {
      const { world, repo, own, back } = await opened(silent);
      await turnEnd(world, repo);
      await turnEnd(world, repo);
      const tried = world.host.lookups.length;
      // One try each ten minutes: a silent host starts no other.
      await later(world, 600);
      await later(world, 600);
      assert.equal(world.host.lookups.length, tried + 2);
      back();
      await later(world, 600);
      assert.equal(world.recorded(own)?.change, 1);
      const done = world.host.lookups.length;
      await later(world, 600);
      await turnEnd(world, repo);
      assert.equal(world.host.lookups.length, done);
    });
  }

  test("is kept while its last lookup is out, whenever an earlier one ends", LIMIT, async (t) => {
    const { world, repo } = bound();
    const asked = t.mock.method(HostReads.prototype, "changes");
    const plain = world.host.changesOf.bind(world.host);
    const [first, last] = [new AsyncEvent(), new AsyncEvent()];
    let calls = 0;
    world.host.changesOf = async (...question) => {
      calls += 1;
      const call = calls;
      const said = plain(...question);
      if (call === 1) await first.wait();
      if (call !== 3) return said;
      await last.wait();
      return unanswered;
    };
    const push = `git switch -qc feat; ${commit("a")}; git push -q origin feat`;
    await (await world.start(A, push, repo)).done;
    await until(() => calls === 1, "the push's lookup");
    for (const count of [2, 3]) {
      world.recorder.note(A, { type: "turn_ended" } as never, repo);
      // One at a time, so that the host is asked in the order they started.
      await until(() => asked.mock.callCount() === count, "the turn's lookup");
    }
    first.set();
    // The earlier ones have ended, and the last is at the host.
    await until(() => calls === 3, "the last lookup");
    last.set();
    await world.recorder.settled();
    const own = head(repo);
    world.host.branchChanges = { ok: [{ number: 1, branch: "feat", head: own, fork: false }] };
    world.host.found = { ok: [answer(1, { head: own })] };
    await later(world, 600);
    assert.equal(world.recorded(own)?.change, 1);
  });

  test("takes what its last lookup was told, whenever an earlier one ends", LIMIT, async (t) => {
    const { world, repo } = bound();
    // One lookup waits its turn at the host behind another: counted as the recorder asks.
    const asked = t.mock.method(HostReads.prototype, "changes");
    const plain = world.host.changesOf.bind(world.host);
    const first = new AsyncEvent();
    let calls = 0;
    world.host.changesOf = async (...question) => {
      calls += 1;
      const call = calls;
      const said = await plain(...question);
      if (call === 3) return unanswered;
      if (call !== 1) return said;
      await first.wait();
      // An old request of the branch, so the first lookup still has its commits to ask about.
      return { ok: [{ number: 9, branch: "feat", head: head(repo), fork: false }] };
    };
    world.host.listing = { ok: [{ number: 9, commits: [] }] };
    const push = `git switch -qc feat; ${commit("a")}; git push -q origin feat`;
    await (await world.start(A, push, repo)).done;
    await until(() => calls === 1, "the push's lookup");
    for (const count of [2, 3]) {
      world.recorder.note(A, { type: "turn_ended" } as never, repo);
      // One at a time, so that the host is asked in the order they started.
      await until(() => asked.mock.callCount() === count, "the turn's lookup");
    }
    first.set();
    await world.recorder.settled();
    assert.deepEqual([calls, world.host.listings.length], [3, 1]);
    const own = head(repo);
    world.host.listing = null;
    world.host.branchChanges = { ok: [{ number: 1, branch: "feat", head: own, fork: false }] };
    world.host.found = { ok: [answer(1, { head: own })] };
    await later(world, 600);
    assert.equal(world.recorded(own)?.change, 1);
  });

  /** A lookup of thread A that the host holds, and one of thread B behind it. */
  async function waiting(t: TestContext) {
    const { world, repo } = bound();
    const asked = t.mock.method(HostReads.prototype, "changes");
    const plain = world.host.changesOf.bind(world.host);
    const release = new AsyncEvent();
    world.host.changesOf = async (...question) => {
      const said = await plain(...question);
      await release.wait();
      return said;
    };
    for (const [thread, branch] of [
      [A, "one"],
      [B, "two"],
    ] as const) {
      const push = `git switch -qc ${branch}; ${commit(branch)}; git push -q origin ${branch}`;
      await (await world.start(thread, push, repo)).done;
      await until(() => asked.mock.callCount() === (thread === A ? 1 : 2), "the lookup");
    }
    return { world, release };
  }

  test("is asked of a host one at a time", LIMIT, async (t) => {
    const { world, release } = await waiting(t);
    assert.equal(world.host.lookups.length, 1);
    release.set();
    await world.recorder.settled();
    assert.deepEqual(
      world.host.lookups.map(({ branches }) => branches),
      [["one"], ["two"]],
    );
  });

  test("waiting its turn is not asked for a deleted thread, or after a stop", LIMIT, async (t) => {
    for (const end of ["delete", "stop"] as const) {
      const { world, release } = await waiting(t);
      if (end === "delete") world.state.removeThread(CHANNEL, B.thread);
      else await world.recorder.stop();
      release.set();
      await world.recorder.settled();
      assert.equal(world.host.lookups.length, 1, end);
    }
  });

  test("is looked for at a later turn end too", LIMIT, async () => {
    const { world, repo, own, back } = await opened("commits");
    await turnEnd(world, repo);
    await turnEnd(world, repo);
    back();
    await turnEnd(world, repo);
    assert.equal(world.recorded(own)?.change, 1);
  });

  test("is looked for no more thirty days after the push, or with its thread", LIMIT, async () => {
    for (const end of ["days", "delete"] as const) {
      const { world, repo } = await opened("lookup");
      await turnEnd(world, repo);
      await turnEnd(world, repo);
      if (end === "days") await later(world, 31 * DAY);
      else {
        world.state.removeThread(CHANNEL, A.thread);
        await world.recorder.settled();
      }
      const tried = world.host.lookups.length;
      await later(world, 600);
      await later(world, 600);
      await turnEnd(world, repo);
      assert.equal(world.host.lookups.length, tried, end);
      assert.equal(world.clock.sleeping, 0, end);
    }
  });
});

test("an owed question of a second clone's commits reads that clone", LIMIT, async () => {
  const { world, repo } = bound();
  const two = world.repo("app2", { hosted: true });
  // The item is recorded under the first clone, the commits asked about in the second.
  await world.sh(A, commit("x"), repo);
  await wrote(world, repo, [write(1, "commented")], [answer(1, { head: "e".repeat(40) })]);
  world.host.listing = unanswered;
  await world.sh(A, `git switch -qc feat; ${commit("a")}`, two);
  const own = head(two);
  const merged = [answer(1, { state: "merged", head: own })];
  await wrote(world, two, [write(1, "merged")], merged);
  await world.sh(A, "git push -q origin feat", two);
  assert.equal(world.recorded(own)?.change, undefined);
  world.host.listing = null;
  await later(world, 600);
  assert.equal(world.recorded(own)?.change, 1);
});

describe("the stale mark", () => {
  /** The host refuses every read that asks for one of `refused`. */
  function refuses(world: World): Set<number> {
    const refused = new Set<number>();
    const plain = world.host.states.bind(world.host);
    world.host.states = async (refs, run) => {
      const said = await plain(refs, run);
      return refs.some(({ number }) => refused.has(number)) ? unanswered : said;
    };
    return refused;
  }

  test("and the last-read time stay through a read of closed titles", LIMIT, async () => {
    const { world, repo } = bound();
    const refused = refuses(world);
    world.host.statesAtOnce = 1;
    const closed = [answer(6, { state: "closed" }), answer(7, { state: "closed" })];
    const writes = [5, 6, 7].map((number) => write(number, "commented"));
    await wrote(world, repo, writes, [answer(5), ...closed]);
    await world.recorder.stop();
    await world.restart();
    refused.add(6).add(7);
    world.told.clear();
    world.recorder.tellAll();
    await world.recorder.settled();
    await later(world, 600);
    refused.delete(6);
    await world.clock.advance(100);
    let from = world.host.reads.length;
    await turnEnd(world, repo);
    assert.deepEqual(asked(world, from), [[6], [7]]);
    refused.add(5);
    await later(world, 500);
    assert.equal(world.repositories()[0]?.stale, BASE + 600);
    refused.delete(7);
    from = world.host.reads.length;
    await turnEnd(world, repo);
    assert.deepEqual(asked(world, from), [[7]]);
    assert.equal(world.repositories()[0]?.stale, BASE + 600);
  });

  test("leaves a repository whose last item to ask about is deleted", LIMIT, async () => {
    const { world, repo } = bound();
    await wrote(world, repo, [write(5, "commented")], [answer(5)]);
    world.host.found = failed;
    await later(world, 600);
    assert.equal(world.repositories()[0]?.stale, BASE);
    world.host.written = [write(5, "deleted")];
    await world.ran(A, "plain-cli do it", repo);
    assert.equal(world.repositories()[0]?.stale, undefined);
  });

  test("leaves a repository whose items the limit dropped", LIMIT, async () => {
    const { world, repo } = bound();
    await world.sh(A, commit("a"), repo);
    await wrote(world, repo, [write(100, "commented")], [answer(100)]);
    world.host.found = failed;
    await later(world, 600);
    assert.equal(world.repositories()[0]?.stale, BASE);
    const away: Place = { ...PLACE, path: "group/sub/other" };
    const newer = Array.from({ length: 50 }, (_, at) => ({
      ...write(at + 1, "commented"),
      place: away,
    }));
    await wrote(world, repo, newer, []);
    const first = world.repositories()[0];
    assert.deepEqual([first?.items, first?.stale], [[], undefined]);
  });

  test("is read off old items every ten minutes until the host answers", LIMIT, async () => {
    const { world, repo } = bound();
    const away: Place = { ...PLACE, path: "group/sub/other" };
    const all = [answer(3, { place: away }), answer(1)];
    await wrote(world, repo, [{ ...write(3, "commented"), place: away }], all);
    await later(world, 31 * DAY);
    world.host.found = unanswered;
    world.host.written = [write(1, "commented")];
    await world.ran(A, "plain-cli do it", repo);
    world.host.found = { ok: all };
    await later(world, 600);
    assert.deepEqual(
      world.repositories().map(({ stale }) => stale),
      [undefined, undefined],
    );
  });

  test("set by the app's lists on old items starts the ten minutes", LIMIT, async () => {
    const { world, repo } = bound();
    await wrote(world, repo, [write(5, "commented")], [answer(5)]);
    await later(world, 31 * DAY);
    await later(world, 600);
    assert.equal(world.clock.sleeping, 0);
    world.host.found = unanswered;
    world.recorder.listed(PLACE, { changes: [], issues: [] });
    await world.recorder.settled();
    assert.equal(world.repositories()[0]?.stale, BASE);
    world.host.found = { ok: [answer(5)] };
    await later(world, 600);
    assert.equal(world.repositories()[0]?.stale, undefined);
    // The tick under way had armed the next one: it reads nothing and is the last.
    const reads = world.host.reads.length;
    await later(world, 600);
    assert.deepEqual([world.host.reads.length, world.clock.sleeping], [reads, 0]);
  });
});

test("a question answered in part is logged once, and starts no log over", LIMIT, async (t) => {
  const lines: string[] = [];
  const previous = setWriter((line) => lines.push(line));
  t.after(() => setWriter(previous));
  const { world, repo } = bound();
  await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
  const own = head(repo);
  world.host.listing = { ok: [{ number: 1, commits: [] }], unread: "timed-out" };
  const answers = [answer(1, { head: own }), answer(2, { head: own })];
  await wrote(world, repo, [write(1, "opened"), write(2, "opened")], answers);
  await later(world, 600);
  await later(world, 600);
  const warned = lines.filter((line) => line.includes("could not read the commits"));
  assert.ok(world.host.listings.length >= 3);
  assert.equal(warned.length, 1, lines.join("\n"));
  assert.match(warned[0] ?? "", /on Plain: timed-out$/);
});

describe("a read of more items than the host answers at once", () => {
  const many = [1, 2, 3, 4, 5].map((number) => write(number, "commented"));
  const all = many.map(({ number }) => answer(number, { state: "closed" }));

  /** The host answers the calls of `states` with `answers`, in their order. */
  function answers(world: World, ...calls: (typeof world.host.found)[]): void {
    const { host } = world;
    host.statesAtOnce = 2;
    const plain = host.states.bind(host);
    host.states = async (refs, run) => {
      host.found = calls.shift() ?? { ok: all };
      return plain(refs, run);
    };
  }

  test("is a call for each batch, an item in one alone", LIMIT, async () => {
    const { world, repo } = bound();
    await wrote(world, repo, many, []);
    await wrote(world, repo, [write(2, "commented")], [], B);
    const before = world.host.reads.length;
    answers(world);
    await world.clock.advance(600);
    await world.recorder.settled();
    assert.deepEqual(asked(world, before), [[1, 2, 2], [3, 4], [5]]);
    assert.ok([...world.items(), ...world.items(B)].every(({ open }) => !open));
  });

  test("applies the batches that answer beside one that fails", LIMIT, async () => {
    const { world, repo } = bound();
    const away: Place = { ...PLACE, path: "group/sub/other" };
    const writes = many.map((each) => (each.number === 3 ? { ...each, place: away } : each));
    await wrote(world, repo, writes, []);
    const before = world.host.reads.length;
    const reply = { ok: all.filter(({ number }) => number !== 3) };
    // The items go by repository: 1, 2, then 4, 5, then 3.
    answers(world, reply, { failed: "timed-out", sentence: "No answer." }, reply);
    await world.clock.advance(600);
    await world.recorder.settled();
    assert.deepEqual(asked(world, before), [[1, 2], [4, 5], [3]]);
    assert.deepEqual(
      world.items().map(({ number, open }) => [number, open]),
      [
        [1, false],
        [2, false],
        [4, true],
        [5, true],
        [3, true],
      ],
    );
    // The time is of the last read that gave them, and the other repository is not behind.
    assert.deepEqual(
      world.repositories().map(({ stale }) => stale),
      [BASE, undefined],
    );
    // The next read gives them.
    await world.clock.advance(600);
    await world.recorder.settled();
    assert.deepEqual(asked(world, before + 3), [[4, 5], [3]]);
    assert.ok(world.items().every(({ number, open }) => number === 3 || !open));
    assert.equal(world.repositories()[0]?.stale, undefined);
  });

  test("leaves a repository stale while its batch goes on failing", LIMIT, async () => {
    const { world, repo } = bound();
    const away: Place = { ...PLACE, path: "group/sub/other" };
    world.host.statesAtOnce = 1;
    const plain = world.host.states.bind(world.host);
    world.host.states = async (refs, run) => {
      const said = await plain(refs, run);
      return refs[0]?.place.path === away.path
        ? { failed: "timed-out", sentence: "No answer." }
        : said;
    };
    // Item 1 is read every minute, item 3 of the other repository every ten.
    await wrote(world, repo, [{ ...write(3, "commented"), place: away }], []);
    const pending = answer(1, { checks: { failing: 0, pending: 1, passed: 0, all: 1 } });
    await wrote(world, repo, [write(1, "opened")], [pending]);
    for (let minute = 1; minute <= 22; minute += 1) {
      await world.clock.advance(60);
      await world.recorder.settled();
      const stale = world.repositories().find(({ place }) => place?.path === away.path)?.stale;
      assert.notEqual(stale, undefined, `after ${minute} minutes`);
    }
  });

  test("asks no more of a host that is signed out", LIMIT, async () => {
    const { world, repo } = bound();
    await wrote(world, repo, many, []);
    const before = world.host.reads.length;
    answers(world, failed);
    await world.clock.advance(600);
    await world.recorder.settled();
    assert.deepEqual(asked(world, before), [[1, 2]]);
    assert.equal(world.repositories()[0]?.stale, BASE);
  });

  test("asks for the titles of a batch that fails with no loop", LIMIT, async () => {
    const { world, repo } = bound();
    await wrote(world, repo, many, all);
    await world.restart();
    // The chat has lost what it was told, and with it the titles of the closed items.
    world.told.clear();
    const before = world.host.reads.length;
    const down = { failed: "timed-out", sentence: "No answer." } as const;
    answers(world, { ok: all }, down, { ok: all });
    world.recorder.tellAll();
    await world.recorder.settled();
    assert.deepEqual(asked(world, before), [[1, 2], [3, 4], [5]]);
    // Their state is final: nothing of the repository is behind.
    assert.equal(world.repositories()[0]?.stale, undefined);
    // A turn's end asks for them again.
    world.recorder.note(A, { type: "turn_ended" } as never, repo);
    await world.recorder.settled();
    assert.deepEqual(asked(world, before + 3), [[3, 4]]);
  });

  test("leaves out the items of a thread deleted meanwhile", LIMIT, async () => {
    const { world, repo } = bound();
    await wrote(world, repo, many.slice(0, 2), []);
    await wrote(world, repo, many.slice(2), [], B);
    const before = world.host.reads.length;
    world.host.statesAtOnce = 2;
    const release = hold(world);
    await world.clock.advance(600);
    await until(() => world.host.reads.length > before, "the first batch");
    world.state.removeThread(CHANNEL, B.thread);
    release.set();
    await world.recorder.settled();
    assert.deepEqual(asked(world, before), [[1, 2]]);
  });
});

test("the app's lists leave only the open items they lack to be read", LIMIT, async () => {
  const { world, repo } = bound();
  await wrote(
    world,
    repo,
    [write(5, "commented"), write(6, "commented"), write(7, "commented", "issue")],
    [answer(5), answer(6), answer(7, { kind: "issue" })],
  );
  const before = world.host.reads.length;
  world.recorder.listed(PLACE, { changes: [5], issues: [] });
  await world.recorder.settled();
  // A list that could not be read says nothing of its items.
  world.recorder.listed(PLACE, { changes: [6], issues: null });
  await world.recorder.settled();
  world.recorder.listed({ ...PLACE, path: "group/sub/other" }, { changes: [], issues: [] });
  await world.recorder.settled();
  assert.deepEqual(asked(world, before), [[6, 7], [5]]);
});

for (const format of FORMATS) {
  describe(`the change request of a pushed branch (${format})`, () => {
    /** A commit of `A` on a branch of its own, not pushed. */
    async function committed(format_ = format) {
      const { world, repo } = bound(format_);
      await world.sh(A, `git switch -qc feat; ${commit("a")}`, repo);
      return { world, repo, hash: head(repo) };
    }

    test("is found by the branch and its commits are under it", LIMIT, async () => {
      const { world, repo, hash } = await committed();
      world.host.branchChanges = { ok: [found(9, "feat", hash)] };
      world.host.found = { ok: [answer(9, { head: hash })] };
      assert.equal(world.host.lookups.length, 0, "no commit is pushed yet");
      await world.sh(A, "git push -q origin feat", repo);
      assert.deepEqual(world.host.lookups[0]?.branches, ["feat"]);
      assert.deepEqual(world.host.lookups[0]?.place, PLACE);
      assert.deepEqual(world.items(), [
        { kind: "change", number: 9, did: [], open: true, touched: BASE, eventAt: BASE },
      ]);
      assert.equal(world.recorded(hash)?.change, 9);
    });

    test("is looked for at the end of that turn and of the next", LIMIT, async () => {
      const { world, repo } = await committed();
      await world.sh(A, "git push -q origin feat", repo);
      for (let turn = 0; turn < 3; turn += 1) {
        world.recorder.note(A, { type: "turn_ended" } as never, repo);
        await world.recorder.settled();
      }
      assert.equal(world.host.lookups.length, 3);
    });

    test("is under the branch of origin that holds it, by another name too", LIMIT, async () => {
      const { world, repo } = await committed();
      await world.sh(A, "git push -q origin feat:other-name", repo);
      assert.deepEqual(world.host.lookups[0]?.branches, ["other-name"]);
    });

    test("is neither a fork's, nor another branch's, nor one of other commits", LIMIT, async () => {
      const { world, repo, hash } = await committed();
      world.host.branchChanges = {
        ok: [
          found(1, "feat", hash, true),
          found(2, "old", hash),
          // An old request of a branch of that name: its head is before the thread's commit.
          found(3, "feat", head(repo, "main")),
          found(4, "feat", "0".repeat(40)),
        ],
      };
      await world.sh(A, "git push -q origin feat", repo);
      assert.equal(world.host.lookups.length, 1);
      assert.deepEqual(world.items(), []);
    });

    test("loses a commit its new head no longer holds", LIMIT, async () => {
      const { world, repo, hash } = await committed();
      await wrote(world, repo, [write(9, "opened")], [answer(9, { head: hash })]);
      world.host.found = { ok: [answer(9, { head: head(repo, "main") })] };
      await world.clock.advance(600);
      await world.recorder.settled();
      assert.equal(world.recorded(hash)?.change, undefined);
    });

    test("is told apart from an issue of its number", LIMIT, async () => {
      const { world, repo, hash } = await committed();
      const writes = [write(9, "opened"), write(9, "commented", "issue")];
      const found_ = [answer(9, { head: hash }), answer(9, { kind: "issue" })];
      await wrote(world, repo, writes, found_);
      assert.equal(world.recorded(hash)?.change, 9);
    });

    test("that another thread has read places a thread's commits at once", LIMIT, async () => {
      const { world, repo, hash } = await committed();
      await wrote(world, repo, [write(9, "commented")], [answer(9, { head: hash })], B);
      await wrote(world, repo, [write(9, "commented")], [answer(9, { head: hash })]);
      assert.equal(world.recorded(hash)?.change, 9);
    });

    test("of several, is the one the others' heads come after", LIMIT, async () => {
      const { world, repo, hash } = await committed();
      await world.sh(A, commit("b"), repo);
      const second = head(repo);
      const writes = [write(1, "opened"), write(2, "opened")];
      await wrote(world, repo, writes, [answer(1, { head: second }), answer(2, { head: hash })]);
      assert.equal(world.recorded(hash)?.change, 2);
      assert.equal(world.recorded(second)?.change, 1);
    });

    test("keeps its commits once merged, its branch deleted", LIMIT, async () => {
      const { world, repo, hash } = await committed();
      await wrote(world, repo, [write(9, "opened")], [answer(9, { head: hash })]);
      assert.equal(world.recorded(hash)?.change, 9);
      git(repo, "switch", "-q", "main");
      git(repo, "branch", "-qD", "feat");
      // A head the repository does not hold leaves the link as it is.
      world.host.found = { ok: [answer(9, { head: "f".repeat(40) })] };
      await world.clock.advance(600);
      await world.recorder.settled();
      assert.equal(world.recorded(hash)?.change, 9);
      world.host.found = { ok: [answer(9, { state: "merged", head: hash })] };
      await world.clock.advance(600);
      await world.recorder.settled();
      assert.equal(world.recorded(hash)?.change, 9);
      assert.equal(world.recorded(hash)?.held, false);
      assert.equal(world.items()[0]?.merged, true);
    });
  });
}
