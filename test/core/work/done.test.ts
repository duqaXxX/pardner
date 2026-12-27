/**
 * What a thread is told to have done on git and on a code host (code host design of 2026-12-24, 5.4), over the plain host, real git
 * and the fake clock: composed from the register after each change of it, each answer of a host and each check of the channel's
 * repositories.
 */
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { SessionEvent } from "../../../src/agent/seam.ts";
import type { DoneItem, ThreadDone } from "../../../src/chat/seam.ts";
import type { ItemState, ItemWrite, Place } from "../../../src/code-host/seam.ts";
import {
  ITEMS_KEPT,
  type RecordedCommit,
  type RecordedItem,
  type Register,
} from "../../../src/core/work/register.ts";
import { git } from "../../support/git-layouts.ts";
import { PLAIN_PATH } from "../../support/plain-host.ts";
import { commit, until } from "./shell.ts";
import { A, B, BASE, CHANNEL, head, World } from "./world.ts";

const LIMIT = { timeout: 120_000 };
const PLACE: Place = { host: "plain.example", path: PLAIN_PATH };
const HOST = { name: "Plain", change: "change request", sign: "!" };
/** A head commit the repository does not hold. */
const TIP = "f".repeat(40);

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
  title: `Title ${number}`,
  url: `https://plain.example/group/sub/project/-/merge_requests/${number}`,
  state: "open",
  ...more,
});

/** A channel bound to a repository of the plain host, with the two threads open. */
function bound() {
  const world = new World("files");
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

const last = (world: World, thread = A): ThreadDone => {
  const done = world.told.get(thread.thread);
  assert.ok(done, "nothing told");
  return done;
};
const items = (world: World, thread = A): DoneItem[] =>
  last(world, thread).repositories.flatMap((repository) => repository.items);

test(
  "a commit is told with its subject, branch and time, and pushed once a remote holds it",
  LIMIT,
  async () => {
    const { world, repo } = bound();
    await world.sh(A, commit("a", "Retry a failed payment"), repo);
    const sha = head(repo);
    const time = Number(git(repo, "log", "-1", "--format=%ct")) * 1000;
    assert.deepEqual(last(world), {
      commits: 1,
      items: 0,
      issues: 0,
      repositories: [
        {
          name: PLAIN_PATH,
          domain: "plain.example",
          host: HOST,
          panel: true,
          commits: [{ sha, subject: "Retry a failed payment", branch: "main", time }],
          items: [],
        },
      ],
    });
    assert.equal(world.tells.at(-1)?.opened, true);
    await world.sh(A, "git push -q origin main", repo);
    assert.equal(last(world).repositories[0]?.commits[0]?.pushed, true);
    // The subject is told and never stored (invariant 3).
    assert.ok(!readFileSync(world.path, "utf8").includes("Retry a failed payment"));
    // The other thread did nothing.
    assert.equal(world.told.get(B.thread), undefined);
  },
);

test(
  "an item is told with what the host says of it, and is the thread's own when opened",
  LIMIT,
  async () => {
    const { world, repo } = bound();
    const checks = { failing: 0, pending: 2, passed: 1, all: 3 };
    await wrote(
      world,
      repo,
      [write(5, "opened"), write(6, "commented"), write(7, "closed", "issue")],
      [
        answer(5, { head: TIP, checks, reviewDecision: "APPROVED", approvals: 2 }),
        answer(6, { reviewDecision: "", checks: { failing: 0, pending: 0, passed: 0, all: 0 } }),
        answer(7, { kind: "issue", state: "closed" }),
      ],
    );
    // The read the writes asked for brings the titles: the telling asks for none.
    assert.equal(world.host.reads.length, 1);
    assert.equal(last(world).items, 3);
    assert.equal(last(world).issues, 1);
    const told = new Map(items(world).map((item) => [item.number, item]));
    assert.deepEqual(told.get(5), {
      kind: "change",
      number: 5,
      did: ["opened"],
      state: "open",
      title: "Title 5",
      url: "https://plain.example/group/sub/project/-/merge_requests/5",
      own: true,
      head: TIP,
      checks,
      review: "APPROVED",
      approvals: 2,
    });
    // One it only commented on is not its own, and no check at all says nothing.
    assert.equal(told.get(6)?.own, undefined);
    assert.equal(told.get(6)?.review, undefined);
    assert.equal(told.get(7)?.state, "closed");
    assert.equal(told.get(7)?.own, undefined);
  },
);

test("a change request that holds one of the thread's commits is its own", LIMIT, async () => {
  const { world, repo } = bound();
  await world.sh(A, `git switch -qc topic; ${commit("a")}`, repo);
  world.host.branchChanges = { ok: [] };
  await wrote(world, repo, [write(5, "commented")], [answer(5, { head: head(repo) })]);
  await until(() => items(world)[0]?.own === true, "own by its commit");
  assert.equal(last(world).repositories[0]?.commits[0]?.change, 5);
});

test("a request is not the thread's own by a commit the view does not show", LIMIT, async () => {
  const { world, repo } = bound();
  const linked = (change: number, held: boolean): RecordedCommit => ({
    hash: String(change).repeat(40),
    branch: "topic",
    time: BASE + change,
    pushed: true,
    held,
    change,
  });
  const commented = (number: number, merged = false): RecordedItem => ({
    kind: "change",
    number,
    did: ["commented"],
    open: !merged,
    ...(merged && { merged }),
    touched: BASE + number,
  });
  world.state.setRegisters([
    [
      CHANNEL,
      A.thread,
      {
        repositories: [
          {
            folder: repo,
            place: PLACE,
            // No branch holds the commits of 5 and 7; the merge of 7 has its commit shown all the same.
            commits: [linked(5, false), linked(6, true), linked(7, false)],
            items: [commented(5), commented(6), commented(7, true)],
          },
        ],
        total: 3,
        itemsTotal: 3,
      },
    ],
  ]);
  await world.recorder.settled();
  assert.deepEqual(
    Object.fromEntries(items(world).map(({ number, own }) => [number, own === true])),
    { 5: false, 6: true, 7: true },
  );
});

test(
  "a host answer that changes a check alone is told, and an unchanged one leaves what was told",
  LIMIT,
  async () => {
    const { world, repo } = bound();
    const pending = { failing: 0, pending: 1, passed: 0, all: 1 };
    await wrote(world, repo, [write(5, "opened")], [answer(5, { checks: pending })]);
    const register = readFileSync(world.path, "utf8");
    world.host.found = {
      ok: [answer(5, { checks: { failing: 1, pending: 0, passed: 0, all: 1 } })],
    };
    world.clock.advance(61);
    await until(() => items(world)[0]?.checks?.failing === 1, "the new checks told");
    assert.equal(readFileSync(world.path, "utf8"), register);
    // A new head alone is told too: the app tells the end of checks once for each head.
    world.host.found = {
      ok: [answer(5, { head: TIP, checks: { failing: 1, pending: 0, passed: 0, all: 1 } })],
    };
    world.clock.advance(601);
    await until(() => items(world)[0]?.head === TIP, "the new head told");
  },
);

test("the end of a head's checks is told to the thread as the host says it", LIMIT, async () => {
  const { world, repo } = bound();
  const checks = { failing: 0, pending: 0, passed: 1, all: 1, endedAt: 1_800_000_000_000 };
  await wrote(world, repo, [write(5, "opened")], [answer(5, { checks })]);
  assert.deepEqual(items(world)[0]?.checks, checks);
});

test(
  "a repository of the channel's subfolder is served with its name, another is not",
  LIMIT,
  async () => {
    const world = new World("files");
    const channel = join(world.root, "projects");
    mkdirSync(channel);
    const repo = world.repo(join("projects", "web"), { hosted: true });
    const other = world.repo("elsewhere");
    world.open(channel, A);
    await world.sh(A, commit("a"), repo);
    await world.sh(A, commit("b"), other);
    const [web, elsewhere] = last(world).repositories;
    assert.equal(web?.panel, true);
    assert.equal(web?.subfolder, "web");
    assert.equal(elsewhere?.name, "elsewhere");
    assert.equal(elsewhere?.panel, undefined);
    assert.equal(elsewhere?.host, undefined);
  },
);

test(
  "a repository with no code host is one the view serves: the channel's own clone, or a subfolder's",
  LIMIT,
  async () => {
    const world = new World("files");
    const channel = join(world.root, "projects");
    mkdirSync(channel);
    // One with a bare `origin` on disk, one with none, and one of a host no module knows.
    const path = world.repo(join("projects", "path"));
    const lone = world.repo(join("projects", "lone"), { origin: false });
    const lab = world.repo(join("projects", "lab"));
    git(lab, "config", "remote.origin.pushurl", git(lab, "remote", "get-url", "origin"));
    git(lab, "config", "remote.origin.url", "https://elsewhere.example/x/y.git");
    const other = world.repo("elsewhere");
    world.open(channel, A);
    // A file of its own for each, or two commits of one second would be one commit.
    for (const [at, repo] of [path, lone, lab, other].entries()) {
      await world.sh(A, commit(`a${at}`), repo);
    }
    const told = Object.fromEntries(
      last(world).repositories.map(({ name, panel, subfolder, host }) => [
        name,
        [panel, subfolder, host],
      ]),
    );
    assert.deepEqual(told, {
      path: [true, "path", undefined],
      lone: [true, "lone", undefined],
      "x/y": [true, "lab", undefined],
      elsewhere: [undefined, undefined, undefined],
    });
  },
);

test(
  "a channel bound to a repository with no code host serves it, and not another clone of it",
  LIMIT,
  async () => {
    const world = new World("files");
    const repo = world.repo("app", { origin: false });
    const clone = join(world.root, "clone");
    git(world.root, "clone", "-q", repo, clone);
    world.open(repo, A, B);
    await world.sh(A, commit("a"), repo);
    await world.sh(B, commit("b"), clone);
    assert.deepEqual(
      [last(world).repositories[0]?.panel, last(world).repositories[0]?.subfolder],
      [true, undefined],
    );
    // The clone's `origin` is a path, so no host: its commits are not in the channel's own clone.
    assert.equal(last(world, B).repositories[0]?.name, "clone");
    assert.equal(last(world, B).repositories[0]?.panel, undefined);
  },
);

test(
  "a check of the channel's repositories says again which of them the panel serves",
  LIMIT,
  async () => {
    const { world, repo } = bound();
    await world.sh(A, commit("a"), repo);
    assert.equal(last(world).repositories[0]?.panel, true);
    await world.sh(A, "git remote set-url origin https://elsewhere.example/x/y.git", repo);
    await until(() => last(world).repositories[0]?.panel === undefined, "no longer served");
    // The next commit records the repository under its new `origin`: served again, with no host.
    await world.sh(A, commit("b"), repo);
    const moved = last(world).repositories[0];
    assert.deepEqual([moved?.name, moved?.panel, moved?.host], ["x/y", true, undefined]);
  },
);

test(
  "after a restart the titles and subjects told before stay, and a title nobody holds is asked at the start",
  LIMIT,
  async () => {
    const { world, repo } = bound();
    await world.sh(A, commit("a", "Retry a failed payment"), repo);
    await wrote(world, repo, [write(5, "merged")], [answer(5, { state: "merged", head: TIP })]);
    assert.equal(items(world)[0]?.title, "Title 5");
    await world.restart();
    world.host.found = { ok: [] };
    const reads = world.host.reads.length;
    world.recorder.tellAll();
    await world.recorder.settled();
    // Read back: the titles and subjects stay, and a merged request is asked of nobody.
    assert.equal(items(world)[0]?.title, "Title 5");
    assert.equal(items(world)[0]?.head, TIP);
    assert.equal(last(world).repositories[0]?.commits[0]?.subject, "Retry a failed payment");
    assert.equal(world.host.reads.length, reads);
    assert.equal(world.tells.at(-1)?.opened, false);

    // With nothing read back, the start asks the host for the title.
    world.told.clear();
    world.recorder.tellAll();
    await world.recorder.settled();
    assert.equal(world.host.reads.length, reads + 1);
    assert.equal(items(world)[0]?.title, undefined);

    await world.restart();
    world.told.clear();
    world.host.found = { ok: [answer(5, { state: "merged" })] };
    world.recorder.tellAll();
    await world.recorder.settled();
    assert.equal(items(world)[0]?.title, "Title 5");
  },
);

test(
  "a host that refuses a read is told as stale, with the time of its last answer",
  LIMIT,
  async () => {
    const { world, repo } = bound();
    await wrote(world, repo, [write(5, "opened")], [answer(5, { checks: undefined })]);
    world.host.found = { failed: "signed-out", sentence: "Sign in to Plain." };
    world.clock.advance(601);
    await until(() => last(world).repositories[0]?.stale !== undefined, "stale");
    assert.deepEqual(last(world).repositories[0]?.stale, { at: BASE * 1000 });
    assert.equal(items(world)[0]?.title, "Title 5");
  },
);

/** A register of `commits` commits and `changes` items, never read from git or a host. */
function register(folder: string, commits: number, changes: number): Register {
  return {
    repositories: [
      {
        folder,
        place: PLACE,
        commits: Array.from(
          { length: commits },
          (_, i): RecordedCommit => ({
            hash: i.toString(16).padStart(40, "0"),
            branch: null,
            time: BASE + i,
            pushed: false,
            held: i !== 0,
          }),
        ),
        items: Array.from(
          { length: changes },
          (_, i): RecordedItem => ({
            kind: i < 3 ? "issue" : "change",
            number: i + 1,
            did: ["commented"],
            open: true,
            touched: BASE + i,
          }),
        ),
      },
    ],
    total: commits + 20,
    itemsTotal: changes + 4,
  };
}

test("the newest 30 commits and 30 items are told, with the counts of all", LIMIT, async () => {
  const { world, repo } = bound();
  world.state.setRegisters([[CHANNEL, A.thread, register(repo, 40, 35)]]);
  await world.recorder.settled();
  const done = last(world);
  // All recorded less the one no branch holds; all the items recorded; the issues among those kept.
  assert.deepEqual([done.commits, done.items, done.issues], [59, 39, 3]);
  const [repository] = done.repositories;
  assert.equal(repository?.commits.length, 30);
  assert.equal(repository?.commits[0]?.time, (BASE + 39) * 1000);
  assert.equal(repository?.commits.at(-1)?.time, (BASE + 10) * 1000);
  assert.equal(repository?.items.length, 30);
  assert.equal(repository?.items[0]?.number, 35);
});

test(
  "a long subject and title are cut, and a thread with nothing recorded is told nothing",
  LIMIT,
  async () => {
    const { world, repo } = bound();
    world.recorder.tellAll();
    await world.recorder.settled();
    assert.deepEqual(world.tells, []);
    await world.sh(A, commit("a", "é".repeat(500)), repo);
    await wrote(
      world,
      repo,
      [write(5, "opened")],
      [answer(5, { title: `two\nlines ${"x".repeat(500)}` })],
    );
    assert.equal([...(last(world).repositories[0]?.commits[0]?.subject ?? "")].length, 200);
    const title = items(world)[0]?.title ?? "";
    assert.equal([...title].length, 200);
    assert.ok(title.startsWith("two lines x"));
    // What was told and is gone is told as gone.
    world.state.setRegisters([[CHANNEL, A.thread, { repositories: [], total: 0, itemsTotal: 0 }]]);
    await world.recorder.settled();
    assert.deepEqual(last(world), { commits: 0, items: 0, issues: 0, repositories: [] });
  },
);

test(
  "more than 30 commits of one second: the newest 30 are told, newest first",
  LIMIT,
  async () => {
    const { world, repo } = bound();
    const commits = Array.from({ length: 35 }, (_, i) => ({
      hash: (i + 1).toString(16).padStart(40, "0"),
      branch: "main",
      time: BASE,
      pushed: false,
      held: true,
    }));
    world.state.setRegisters([
      [
        CHANNEL,
        A.thread,
        {
          repositories: [{ folder: repo, place: PLACE, commits, items: [] }],
          total: 35,
          itemsTotal: 0,
        },
      ],
    ]);
    await world.recorder.settled();
    assert.deepEqual(
      last(world).repositories[0]?.commits.map(({ sha }) => Number.parseInt(sha, 16)),
      Array.from({ length: 30 }, (_, i) => 35 - i),
    );
  },
);

test("the commits of one command are told newest first", LIMIT, async () => {
  const { world, repo } = bound();
  await world.sh(A, "git switch -qc topic", repo);
  await world.sh(A, `${commit("a", "one")}; ${commit("b", "two")}; ${commit("c", "three")}`, repo);
  assert.deepEqual(
    last(world).repositories[0]?.commits.map(({ subject }) => subject),
    ["three", "two", "one"],
  );
});

test("a subject keeps its accents whatever i18n.logOutputEncoding says", LIMIT, async () => {
  const { world, repo } = bound();
  git(repo, "config", "i18n.logOutputEncoding", "ISO-8859-1");
  await world.sh(A, commit("a", "Perché no"), repo);
  assert.equal(last(world).repositories[0]?.commits[0]?.subject, "Perché no");
});

test(
  "a title whose read fails is asked again, and marks nothing stale with nothing else to read",
  LIMIT,
  async () => {
    const { world, repo } = bound();
    await wrote(world, repo, [write(5, "merged")], [answer(5, { state: "merged" })]);
    await world.restart();
    world.told.clear();
    world.host.found = { failed: "timed-out", sentence: "No network." };
    world.recorder.tellAll();
    await world.recorder.settled();
    assert.equal(last(world).repositories[0]?.stale, undefined);
    assert.equal(world.repositories()[0]?.stale, undefined);
    assert.equal(items(world)[0]?.title, undefined);

    world.host.found = { ok: [answer(5, { state: "merged" })] };
    const reads = world.host.reads.length;
    world.recorder.note(A, { type: "turn_ended" } as SessionEvent, repo);
    await world.recorder.settled();
    assert.equal(items(world)[0]?.title, "Title 5");
    // Answered: not asked again.
    world.recorder.note(A, { type: "turn_ended" } as SessionEvent, repo);
    await world.recorder.settled();
    assert.equal(world.host.reads.length, reads + 1);
  },
);

test("a title that failed is asked again once the host answers another read", LIMIT, async () => {
  const { world, repo } = bound();
  await wrote(world, repo, [write(5, "merged")], [answer(5, { state: "merged" })]);
  await world.restart();
  world.told.clear();
  world.host.found = { failed: "timed-out", sentence: "No network." };
  world.recorder.tellAll();
  await world.recorder.settled();
  // Another thread's write is read: the host is back, and the one that failed is asked with it.
  const reads = world.host.reads.length;
  await wrote(world, repo, [write(6, "opened")], [answer(5, { state: "merged" }), answer(6)], B);
  const asked = world.host.reads.slice(reads).flatMap(({ refs }) => refs.map((ref) => ref.number));
  assert.deepEqual(asked, [6, 5]);
  assert.equal(items(world)[0]?.title, "Title 5");
});

test(
  "the issues counted are of the same items as the total, past the most kept",
  LIMIT,
  async () => {
    const { world, repo } = bound();
    // The first recorded of one time are the first dropped: five issues.
    const numbers = Array.from({ length: ITEMS_KEPT + 5 }, (_, i) => i + 1);
    await wrote(
      world,
      repo,
      numbers.map((number) => write(number, "commented", number <= 6 ? "issue" : "change")),
      numbers.map((number) => answer(number, { kind: number <= 6 ? "issue" : "change" })),
    );
    assert.equal(world.items().length, ITEMS_KEPT);
    assert.deepEqual([last(world).items, last(world).issues], [ITEMS_KEPT + 5, 6]);
    // Read back from disk, the count stays.
    await world.restart();
    world.told.clear();
    world.host.found = { ok: [] };
    world.recorder.tellAll();
    await world.recorder.settled();
    assert.deepEqual([last(world).items, last(world).issues], [ITEMS_KEPT + 5, 6]);
  },
);

test(
  "repositories of one path on two hosts keep each its own titles and addresses",
  LIMIT,
  async () => {
    const { world, repo } = bound();
    const item: RecordedItem = {
      kind: "change",
      number: 5,
      did: ["commented"],
      open: false,
      touched: BASE,
    };
    const at = (host: string, folder: string | null) => ({
      folder,
      place: { host, path: PLAIN_PATH },
      commits: [],
      items: [item],
    });
    await wrote(world, repo, [write(5, "commented")], [answer(5)]);
    const registered = (touched: number): Register => ({
      repositories: [
        at("plain.example", repo),
        { ...at("other.example", null), items: [{ ...item, touched }] },
      ],
      total: 0,
      itemsTotal: 2,
    });
    world.state.setRegisters([[CHANNEL, A.thread, registered(BASE)]]);
    await world.recorder.settled();
    // Told again: what was told before of one repository is not taken for the other.
    world.state.setRegisters([[CHANNEL, A.thread, registered(BASE + 1)]]);
    await world.recorder.settled();
    assert.deepEqual(
      last(world).repositories.map(({ domain, items }) => [domain, items[0]?.title, items[0]?.url]),
      [
        ["plain.example", "Title 5", answer(5).url],
        ["other.example", undefined, undefined],
      ],
    );
  },
);

test(
  "a walk of the channel's folder that fails keeps what was told, and is walked again",
  LIMIT,
  async () => {
    const { world, repo } = bound();
    await world.sh(A, commit("a"), repo);
    assert.equal(last(world).repositories[0]?.panel, true);
    git(repo, "config", "remote.origin.url", "https://elsewhere.example/x/y.git");
    world.onLookup = () => {
      throw new Error("EIO");
    };
    world.recorder.repositoriesChanged(CHANNEL);
    await world.recorder.settled();
    assert.equal(last(world).repositories[0]?.panel, true);

    // With no new check asked for: the failed walk was not kept.
    world.onLookup = () => {};
    world.state.setRegisters([[CHANNEL, A.thread, register(repo, 2, 0)]]);
    await world.recorder.settled();
    assert.equal(last(world).repositories[0]?.panel, undefined);
  },
);

test(
  "a walk that fails after the channel moved keeps nothing of the folder before",
  LIMIT,
  async () => {
    const { world, repo } = bound();
    await world.sh(A, commit("a"), repo);
    await world.sh(B, commit("b"), repo);
    assert.equal(last(world).repositories[0]?.panel, true);
    world.state.bind(CHANNEL, world.repo("other"));
    world.onLookup = () => {
      throw new Error("EIO");
    };
    world.recorder.repositoriesChanged(CHANNEL);
    await world.recorder.settled();
    assert.equal(last(world).repositories[0]?.panel, undefined);
    assert.equal(last(world, B).repositories[0]?.panel, undefined);
  },
);

test(
  "a subfolder's repository keeps what was told when the channel's folder cannot be listed",
  LIMIT,
  async () => {
    const world = new World("files");
    const channel = join(world.root, "projects");
    mkdirSync(channel);
    const repo = world.repo(join("projects", "web"), { hosted: true });
    world.open(channel, A);
    await world.sh(A, commit("a"), repo);
    assert.equal(last(world).repositories[0]?.subfolder, "web");
    // Entered and not listed: the repository below is still read, and the walk fails.
    chmodSync(channel, 0o100);
    try {
      world.recorder.repositoriesChanged(CHANNEL);
      await world.recorder.settled();
    } finally {
      chmodSync(channel, 0o755);
    }
    const [told] = last(world).repositories;
    assert.deepEqual([told?.panel, told?.subfolder], [true, "web"]);
  },
);
