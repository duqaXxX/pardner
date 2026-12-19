/**
 * The watch that keeps the profile's folder list current (session settings design 3.8): a real
 * `fs.watch` on a scratch root, a clock the test releases by hand.
 */
import assert from "node:assert/strict";
import fs, {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, mock, test } from "node:test";
import type { Clock } from "../../src/clock.ts";
import { FolderWatch } from "../../src/core/folder-watch.ts";
import { DARWIN } from "../relay/process-support.ts";

const made: string[] = [];
function scratch(): string {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "pardner-test-watch-")));
  made.push(directory);
  return directory;
}
after(() => {
  for (const directory of made) rmSync(directory, { recursive: true, force: true });
});

function steps() {
  const sleeps: { seconds: number; release: () => void }[] = [];
  const clock: Clock = {
    time: () => 0,
    sleep: (seconds, signal) =>
      new Promise((resolve, reject) => {
        sleeps.push({ seconds, release: resolve });
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
  };
  return { sleeps, clock };
}

async function until(done: () => boolean): Promise<void> {
  for (
    const end = Date.now() + 60_000;
    !done();
    await new Promise((resolve) => setTimeout(resolve, 20))
  )
    assert.ok(Date.now() < end, "waited for what never came");
}

const quiet = () => new Promise((resolve) => setTimeout(resolve, 1500));

/**
 * FSEvents replays the changes of the last second or so to a watch that has just opened (measured
 * on macOS, Node 26.5.1, 2026-12-01): the first scan is followed by one more for them. A test
 * lets that scan pass and starts counting from there.
 */
async function replayed(seen: { reports: unknown[]; sleeps: { release: () => void }[] }) {
  await quiet();
  while (seen.sleeps.length > 0) {
    seen.sleeps.shift()?.release();
    await quiet();
  }
  seen.reports.splice(0);
}

function watching(
  root: string,
  over: {
    record?: string | null;
    trusted?: (folder: string) => Promise<boolean>;
    fingerprint?: () => Promise<string>;
  } = {},
) {
  const reports: (readonly string[] | null)[] = [];
  const { sleeps, clock } = steps();
  const watch = new FolderWatch({
    root,
    record: over.record ?? null,
    trusted: over.trusted ?? (async () => true),
    limit: 500,
    ...(over.fingerprint ? { fingerprint: over.fingerprint } : {}),
    report: (folders) => reports.push(folders),
    clock,
  });
  watch.start();
  return { watch, reports, sleeps };
}

test(
  "the first scan is told at once; a folder made and removed is told again after the settling wait",
  DARWIN,
  async () => {
    const root = scratch();
    mkdirSync(join(root, "a"));
    const { watch, reports, sleeps } = watching(root);
    try {
      await until(() => reports.length === 1);
      assert.deepEqual(reports[0], ["a"]);
      await replayed({ reports, sleeps });
      mkdirSync(join(root, "b", "c"), { recursive: true });
      await until(() => sleeps.length === 1);
      assert.equal(reports.length, 0, "nothing is told before the wait ends");
      sleeps.shift()?.release();
      await until(() => reports.length === 1);
      assert.deepEqual(reports[0], ["a", "b", "b/c"]);
      rmSync(join(root, "b"), { recursive: true });
      await until(() => sleeps.length === 1);
      sleeps.shift()?.release();
      await until(() => reports.length === 2);
      assert.deepEqual(reports[1], ["a"]);
    } finally {
      await watch.stop();
    }
  },
);

test("a burst of changes is one scan", DARWIN, async () => {
  const root = scratch();
  const { watch, reports, sleeps } = watching(root);
  try {
    await until(() => reports.length === 1);
    await replayed({ reports, sleeps });
    for (let i = 0; i < 100; i += 1) mkdirSync(join(root, `f${String(i).padStart(3, "0")}`));
    await until(() => sleeps.length === 1);
    await quiet();
    assert.equal(sleeps.length, 1, "one wait for the whole burst");
    sleeps.shift()?.release();
    await until(() => reports.length === 1);
    assert.equal(reports[0]?.length, 100);
    await quiet();
    assert.equal(sleeps.length, 0, "the burst's later events were folded into that scan");
    assert.equal(reports.length, 1);
  } finally {
    await watch.stop();
  }
});

test("a change made during the wait or the scan is scanned once more", DARWIN, async () => {
  const root = scratch();
  const { watch, reports, sleeps } = watching(root);
  try {
    await until(() => reports.length === 1);
    await replayed({ reports, sleeps });
    mkdirSync(join(root, "a"));
    await until(() => sleeps.length === 1);
    mkdirSync(join(root, "b")); // during the wait
    await quiet();
    sleeps.shift()?.release();
    await until(() => reports.length === 1);
    assert.deepEqual(reports[0], ["a", "b"], "the scan reads the tree when the wait ends");
  } finally {
    await watch.stop();
  }
});

test(
  "what the list never holds starts no scan: a fourth level, inside a repository, a hidden folder",
  DARWIN,
  async () => {
    const root = scratch();
    mkdirSync(join(root, "a", "b", "c"), { recursive: true });
    mkdirSync(join(root, "repo", ".git"), { recursive: true });
    const { watch, reports, sleeps } = watching(root);
    try {
      await until(() => reports.length === 1);
      await replayed({ reports, sleeps });
      mkdirSync(join(root, "a", "b", "c", "d"));
      mkdirSync(join(root, "repo", "src"));
      mkdirSync(join(root, ".cache"));
      writeFileSync(join(root, "repo", "src", "file.txt"), "x");
      await quiet();
      assert.equal(sleeps.length, 0);
      mkdirSync(join(root, "a", "b", "third"));
      await until(() => sleeps.length === 1); // depth 3: listed
    } finally {
      await watch.stop();
    }
  },
);

test(
  "a folder that becomes a repository is scanned again, and so is one that stops being one",
  DARWIN,
  async () => {
    const root = scratch();
    mkdirSync(join(root, "p", "sub"), { recursive: true });
    const { watch, reports, sleeps } = watching(root);
    try {
      await until(() => reports.length === 1);
      assert.deepEqual(reports[0], ["p", "p/sub"]);
      await replayed({ reports, sleeps });
      mkdirSync(join(root, "p", ".git"));
      await until(() => sleeps.length === 1);
      sleeps.shift()?.release();
      await until(() => reports.length === 1);
      assert.deepEqual(reports[0], ["p"], "a repository's subfolders belong to it");
      rmSync(join(root, "p", ".git"), { recursive: true });
      await until(() => sleeps.length === 1);
      sleeps.shift()?.release();
      await until(() => reports.length === 2);
      assert.deepEqual(reports[1], ["p", "p/sub"]);
    } finally {
      await watch.stop();
    }
  },
);

test(
  "an unreadable root is told as null and tried again after the retry wait, whether it was never there or is deleted while the bot runs",
  DARWIN,
  async () => {
    const base = scratch();
    const root = join(base, "root");
    const { watch, reports, sleeps } = watching(root);
    try {
      await until(() => reports.length === 1);
      assert.equal(reports[0], null);
      await until(() => sleeps.length === 1);
      assert.equal(sleeps[0]?.seconds, 60, "a retry, a minute on");
      mkdirSync(join(root, "a"), { recursive: true });
      sleeps.shift()?.release(); // the retry
      await until(() => sleeps.length === 1); // the settling wait that a change then asks for
      assert.equal(sleeps[0]?.seconds, 5);
      sleeps.shift()?.release();
      await until(() => reports.length === 2);
      assert.deepEqual(reports[1], ["a"]);
      rmSync(root, { recursive: true });
      await until(() => sleeps.length === 1);
      sleeps.shift()?.release();
      await until(() => reports.at(-1) === null);
      await until(() => sleeps.length === 1);
      assert.equal(sleeps[0]?.seconds, 60);
      mkdirSync(join(root, "again"), { recursive: true });
      sleeps.shift()?.release();
      await until(() => sleeps.length === 1);
      sleeps.shift()?.release();
      await until(() => reports.at(-1)?.[0] === "again");
      mkdirSync(join(root, "later"));
      await until(() => sleeps.length === 1); // the watch on the new root works
    } finally {
      await watch.stop();
    }
  },
);

test(
  "a folder the agent trusts later is told when its record is replaced, and other files beside the record are not",
  DARWIN,
  async () => {
    const root = scratch();
    const home = scratch();
    mkdirSync(join(root, "a"));
    mkdirSync(join(root, "b"));
    const record = join(home, ".claude.json");
    writeFileSync(record, "{}");
    const trusted = new Set<string>([join(root, "a")]);
    const { watch, reports, sleeps } = watching(root, {
      record,
      trusted: async (folder) => trusted.has(folder),
    });
    try {
      await until(() => reports.length === 1);
      assert.deepEqual(reports[0], ["a"]);
      await replayed({ reports, sleeps });
      writeFileSync(join(home, "other.txt"), "x");
      await quiet();
      assert.equal(sleeps.length, 0, "a file that is not the record");
      trusted.add(join(root, "b"));
      writeFileSync(`${record}.tmp`, "{}");
      renameSync(`${record}.tmp`, record); // an atomic replacement, as Claude Code writes it
      await until(() => sleeps.length === 1);
      sleeps.shift()?.release();
      await until(() => reports.length === 1);
      assert.deepEqual(reports[0], ["a", "b"]);
      trusted.add(join(root, "c")); // no folder named c: nothing to list
      const again = join(home, "again.tmp");
      writeFileSync(again, "{}");
      renameSync(again, record); // and a second replacement, which a watch on the file would miss
      await until(() => sleeps.length === 1);
    } finally {
      await watch.stop();
    }
  },
);

test("a scan that throws is told as null, not raised", DARWIN, async () => {
  const root = scratch();
  mkdirSync(join(root, "a"));
  const { watch, reports } = watching(root, {
    trusted: async () => {
      throw new Error("a record nobody can read");
    },
  });
  try {
    await until(() => reports.length === 1);
    assert.equal(reports[0], null);
  } finally {
    await watch.stop();
  }
});

test(
  "stop ends the watch: nothing is told after it, the waits are dropped, and a stop before the first scan is clean",
  DARWIN,
  async () => {
    const root = scratch();
    const { watch, reports, sleeps } = watching(root);
    await until(() => reports.length === 1);
    mkdirSync(join(root, "a"));
    await until(() => sleeps.length === 1);
    await watch.stop();
    sleeps.shift()?.release();
    mkdirSync(join(root, "b"));
    await quiet();
    assert.equal(reports.length, 1);
    assert.equal(sleeps.length, 0);
    await watch.stop(); // twice is the same

    const early = watching(scratch());
    await early.watch.stop();
    assert.ok(early.reports.length <= 1);
  },
);

test(
  "stop returns at once while a scan of a large root is still checking trust",
  DARWIN,
  async () => {
    const root = scratch();
    for (let i = 0; i < 80; i += 1) mkdirSync(join(root, `f${String(i).padStart(2, "0")}`));
    // Each check takes 250 ms, as a scan with a long record of trust does per batch.
    let checks = 0;
    const { watch, reports } = watching(root, {
      trusted: async () => {
        checks += 1;
        await new Promise((resolve) => setTimeout(resolve, 250));
        return false;
      },
    });
    await until(() => checks > 0);
    const began = performance.now();
    await watch.stop();
    const took = performance.now() - began;
    assert.equal(reports.length, 0, "a stopped scan tells nothing");
    assert.ok(took < 1000, `stop took ${took.toFixed(0)} ms: it waited for the remaining checks`);
    assert.ok(checks <= 2 * 8, `${checks} checks ran`);
  },
);

test(
  "a rewrite of the record that changes no trust starts no scan; one that changes it does; a change of the root beside it still does",
  DARWIN,
  async () => {
    const root = scratch();
    const home = scratch();
    mkdirSync(join(root, "a"));
    mkdirSync(join(root, "b"));
    const record = join(home, ".claude.json");
    writeFileSync(record, "{}");
    const trusted = new Set<string>([join(root, "a")]);
    let print = "one";
    let scans = 0;
    const { watch, reports, sleeps } = watching(root, {
      record,
      trusted: async (folder) => {
        if (folder === join(root, "a")) scans += 1;
        return trusted.has(folder);
      },
      fingerprint: async () => print,
    });
    const rewrite = (name: string) => {
      writeFileSync(join(home, name), "{}");
      renameSync(join(home, name), record);
    };
    try {
      await until(() => reports.length === 1);
      await replayed({ reports, sleeps });
      scans = 0;
      rewrite("one.tmp"); // the agent rewrites the record for its own reasons
      await until(() => sleeps.length === 1);
      sleeps.shift()?.release();
      await quiet();
      assert.equal(scans, 0, "the trusted set is unchanged: no scan");
      assert.equal(reports.length, 0);
      trusted.add(join(root, "b"));
      print = "two";
      rewrite("two.tmp");
      await until(() => sleeps.length === 1);
      sleeps.shift()?.release();
      await until(() => reports.length === 1);
      assert.deepEqual(reports[0], ["a", "b"]);
      // The record rewritten with no change and a folder made in the same wait: the folder decides.
      rewrite("three.tmp");
      mkdirSync(join(root, "c"));
      trusted.add(join(root, "c"));
      // The two events reach the watch in either order, and the folder's passes an async check
      // first: it may fold into the wait the record's began, or start the next. Each wait is
      // released as it comes, until the scan it leads to is told.
      await until(() => {
        sleeps.shift()?.release();
        return reports.length === 2;
      });
      assert.deepEqual(reports[1], ["a", "b", "c"]);
    } finally {
      await watch.stop();
    }
  },
);

test("a fingerprint that cannot be read counts as a change", DARWIN, async () => {
  const root = scratch();
  const home = scratch();
  mkdirSync(join(root, "a"));
  const record = join(home, ".claude.json");
  writeFileSync(record, "{}");
  const { watch, reports, sleeps } = watching(root, {
    record,
    fingerprint: async () => {
      throw new Error("the record is unreadable");
    },
  });
  try {
    await until(() => reports.length === 1);
    await replayed({ reports, sleeps });
    writeFileSync(`${record}.tmp`, "{}");
    renameSync(`${record}.tmp`, record);
    await until(() => sleeps.length === 1);
    sleeps.shift()?.release();
    await until(() => reports.length === 1);
  } finally {
    await watch.stop();
  }
});

test(
  "a .git made or removed in a folder of the third level starts a scan: the folder then needs its own trust",
  DARWIN,
  async () => {
    const root = scratch();
    mkdirSync(join(root, "a", "b", "c"), { recursive: true });
    const { watch, reports, sleeps } = watching(root);
    try {
      await until(() => reports.length === 1);
      await replayed({ reports, sleeps });
      mkdirSync(join(root, "a", "b", "c", ".git"));
      await until(() => sleeps.length === 1);
      sleeps.shift()?.release();
      await until(() => reports.length === 1);
      rmSync(join(root, "a", "b", "c", ".git"), { recursive: true });
      await until(() => sleeps.length === 1);
      sleeps.shift()?.release();
      await until(() => reports.length === 2);
      // A .git inside the fourth level is of no folder the list holds.
      mkdirSync(join(root, "a", "b", "c", "d", ".git"), { recursive: true });
      await quiet();
      assert.equal(sleeps.length, 0);
    } finally {
      await watch.stop();
    }
  },
);

test(
  "a file written, saved atomically or deleted starts no scan; a .git file (a worktree's) does",
  DARWIN,
  async () => {
    const root = scratch();
    mkdirSync(join(root, "a", "b"), { recursive: true });
    writeFileSync(join(root, "a", "notes.txt"), "x");
    const { watch, reports, sleeps } = watching(root);
    try {
      await until(() => reports.length === 1);
      await replayed({ reports, sleeps });
      writeFileSync(join(root, "a", "notes.txt"), "y");
      writeFileSync(join(root, "a", "b", "notes.txt"), "x");
      writeFileSync(join(root, "top.txt"), "x");
      await quiet();
      assert.equal(sleeps.length, 0, "files are no folders");
      // An editor's atomic save: a temporary file written, then renamed over the file.
      writeFileSync(join(root, "a", "notes.txt.tmp"), "z");
      renameSync(join(root, "a", "notes.txt.tmp"), join(root, "a", "notes.txt"));
      await quiet();
      assert.equal(sleeps.length, 0, "a temporary name that goes is no folder that went");
      rmSync(join(root, "a", "notes.txt"));
      await quiet();
      assert.equal(sleeps.length, 0, "a deleted file was no folder");
      writeFileSync(join(root, "a", "b", ".git"), "gitdir: elsewhere");
      await until(() => sleeps.length === 1);
    } finally {
      await watch.stop();
    }
  },
);

test(
  "a listed folder deleted, or replaced by a symlink or a file, starts a scan",
  DARWIN,
  async () => {
    const root = scratch();
    const elsewhere = scratch();
    for (const name of ["gone", "linked", "filed"])
      mkdirSync(join(root, name, "sub"), { recursive: true });
    const { watch, reports, sleeps } = watching(root);
    try {
      await until(() => reports.length === 1);
      assert.equal(reports[0]?.length, 6);
      await replayed({ reports, sleeps });
      for (const [name, change] of [
        ["gone", () => {}],
        ["linked", () => symlinkSync(elsewhere, join(root, "linked"))],
        ["filed", () => writeFileSync(join(root, "filed"), "x")],
      ] as const) {
        rmSync(join(root, name), { recursive: true });
        change();
        await until(() => sleeps.length > 0);
        sleeps.shift()?.release();
        await until(() => reports.length > 0);
        const list = reports.at(-1);
        assert.ok(!list?.some((path) => path === name || path.startsWith(`${name}/`)), name);
        await replayed({ reports, sleeps });
      }
    } finally {
      await watch.stop();
    }
  },
);

test(
  "a root watch that could not open while the scans succeed is opened again after the retry wait",
  DARWIN,
  async () => {
    const root = scratch();
    mkdirSync(join(root, "a"));
    const real = fs.watch;
    let calls = 0;
    const opened = mock.method(fs, "watch", ((...args: Parameters<typeof real>) => {
      calls += 1;
      if (calls === 1) throw new Error("the system gave no watch");
      return real(...args);
    }) as typeof real);
    syncBuiltinESMExports();
    const { watch, reports, sleeps } = watching(root);
    try {
      await until(() => reports.length === 1);
      assert.deepEqual(reports[0], ["a"]);
      await until(() => sleeps.length === 1);
      assert.equal(sleeps[0]?.seconds, 60, "a retry, a minute on");
      mkdirSync(join(root, "b"));
      sleeps.shift()?.release();
      // The watch opens anew (and may replay the last second's changes, which a wait settles).
      while (!reports.some((list) => list?.join() === "a,b")) {
        await until(() => sleeps.length > 0 || reports.some((list) => list?.join() === "a,b"));
        sleeps.shift()?.release();
        await quiet();
      }
      reports.splice(0);
      sleeps.splice(0);
      mkdirSync(join(root, "c"));
      await until(() => sleeps.length > 0); // the watch works now
    } finally {
      await watch.stop();
      opened.mock.restore();
      syncBuiltinESMExports();
    }
  },
);

test(
  "a watch of the record that could not open is opened again after the retry wait, and costs no scan while the trusted set is the same",
  DARWIN,
  async () => {
    const root = scratch();
    const home = scratch();
    mkdirSync(join(root, "a"));
    const record = join(home, ".claude.json");
    writeFileSync(record, "{}");
    // FSEvents replays the last second to a new watch: what the test made waits it out.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const real = fs.watch;
    let failed = false;
    const opened = mock.method(fs, "watch", ((...args: Parameters<typeof real>) => {
      const recursive = (args[1] as { recursive?: boolean } | undefined)?.recursive === true;
      if (!recursive && !failed) {
        failed = true;
        throw new Error("the system gave no watch");
      }
      return real(...args);
    }) as typeof real);
    syncBuiltinESMExports();
    let print = "one";
    const { watch, reports, sleeps } = watching(root, { record, fingerprint: async () => print });
    try {
      await until(() => reports.length === 1);
      await until(() => sleeps.length === 1);
      assert.equal(sleeps[0]?.seconds, 60);
      sleeps.shift()?.release();
      await until(() => sleeps.length === 1); // the settling wait the retry asks for
      assert.equal(sleeps[0]?.seconds, 5);
      sleeps.shift()?.release();
      await quiet();
      assert.equal(reports.length, 1, "the root's tree and the trusted set are as they were");
      print = "two";
      writeFileSync(`${record}.tmp`, "{}");
      renameSync(`${record}.tmp`, record);
      while (reports.length < 2) {
        await until(() => sleeps.length > 0 || reports.length >= 2);
        sleeps.shift()?.release();
        await quiet();
      }
    } finally {
      await watch.stop();
      opened.mock.restore();
      syncBuiltinESMExports();
    }
  },
);

test(
  "a record rewrite with the same trusted set, during the wait after a failed scan, still leads to the root being scanned",
  DARWIN,
  async () => {
    const base = scratch();
    const home = scratch();
    const root = join(base, "root");
    const record = join(home, ".claude.json");
    writeFileSync(record, "{}");
    await new Promise((resolve) => setTimeout(resolve, 1500)); // the replay of what the test made
    const { watch, reports, sleeps } = watching(root, { record, fingerprint: async () => "same" });
    try {
      await until(() => reports.length === 1);
      assert.equal(reports[0], null);
      await until(() => sleeps.length === 1);
      assert.equal(sleeps[0]?.seconds, 60, "the retry wait is running");
      // The record is rewritten during it, and the root is back by the time the change settles.
      writeFileSync(`${record}.tmp`, "{}");
      renameSync(`${record}.tmp`, record);
      await until(() => sleeps.length === 2);
      mkdirSync(join(root, "a"), { recursive: true });
      const settle = sleeps.find((wait) => wait.seconds === 5);
      assert.ok(settle);
      sleeps.splice(sleeps.indexOf(settle), 1);
      settle.release();
      await until(() => reports.length === 2);
      assert.deepEqual(reports[1], ["a"], "the list is no longer unknown");
    } finally {
      await watch.stop();
    }
  },
);

test("a stop while the fingerprint is being read starts no scan", DARWIN, async () => {
  const root = scratch();
  const home = scratch();
  mkdirSync(join(root, "a"));
  const record = join(home, ".claude.json");
  writeFileSync(record, "{}");
  await new Promise((resolve) => setTimeout(resolve, 1500)); // the replay of what the test made
  let reads = 0;
  let checks = 0;
  let release: (() => void) | undefined;
  const { watch, reports, sleeps } = watching(root, {
    record,
    trusted: async () => {
      checks += 1;
      return true;
    },
    fingerprint: async () => {
      reads += 1;
      if (reads === 2) await new Promise<void>((resolve) => (release = resolve));
      return reads === 1 ? "one" : "two";
    },
  });
  try {
    await until(() => reports.length === 1);
    await replayed({ reports, sleeps });
    checks = 0;
    writeFileSync(`${record}.tmp`, "{}");
    renameSync(`${record}.tmp`, record);
    await until(() => sleeps.length === 1);
    sleeps.shift()?.release();
    await until(() => release !== undefined);
    const stopped = watch.stop();
    release?.();
    await stopped;
    assert.equal(checks, 0, "no scan began after the stop");
    assert.equal(reads, 2, "not even its fingerprint was read again");
    assert.equal(reports.length, 0);
  } finally {
    release?.();
    await watch.stop();
  }
});

test(
  "a record whose directory is not there is not read again at every retry, and is when the directory comes",
  DARWIN,
  async () => {
    const root = scratch();
    const home = scratch();
    mkdirSync(join(root, "a"));
    const directory = join(home, "config");
    const record = join(directory, ".claude.json");
    await new Promise((resolve) => setTimeout(resolve, 1500)); // the replay of what the test made
    let reads = 0;
    const { watch, reports, sleeps } = watching(root, {
      record,
      fingerprint: async () => {
        reads += 1;
        return "same";
      },
    });
    try {
      await until(() => reports.length === 1);
      assert.equal(reads, 1, "the scan reads it");
      for (let retry = 0; retry < 3; retry += 1) {
        await until(() => sleeps.length === 1);
        assert.equal(sleeps[0]?.seconds, 60);
        sleeps.shift()?.release();
        await until(() => sleeps.length === 1);
        assert.equal(sleeps[0]?.seconds, 5);
        sleeps.shift()?.release();
        await quiet();
      }
      assert.equal(reads, 1, "the agent's warning about a missing record is not asked for again");
      mkdirSync(directory);
      await until(() => sleeps.length === 1);
      sleeps.shift()?.release();
      await until(() => sleeps.length === 1);
      sleeps.shift()?.release();
      await until(() => reads === 2);
    } finally {
      await watch.stop();
    }
  },
);

test("the root replaced by a rename and an empty folder is scanned again", DARWIN, async () => {
  const base = scratch();
  const root = join(base, "root");
  mkdirSync(join(root, "a"), { recursive: true });
  const { watch, reports, sleeps } = watching(root);
  try {
    await until(() => reports.length === 1);
    assert.deepEqual(reports[0], ["a"]);
    await replayed({ reports, sleeps });
    renameSync(root, join(base, "old"));
    mkdirSync(root);
    await until(() => sleeps.length === 1);
    sleeps.shift()?.release();
    await until(() => reports.length === 1);
    assert.deepEqual(reports[0], [], "the replaced root's folders are gone from the list");
  } finally {
    await watch.stop();
  }
});

test("a symlinked root: an atomic save of a file starts no scan", DARWIN, async () => {
  const real = scratch();
  const root = join(scratch(), "root");
  mkdirSync(join(real, "a"));
  writeFileSync(join(real, "a", "notes.txt"), "x");
  symlinkSync(real, root);
  const { watch, reports, sleeps } = watching(root);
  try {
    await until(() => reports.length === 1);
    await replayed({ reports, sleeps });
    writeFileSync(join(root, "a", "notes.txt.tmp"), "z");
    renameSync(join(root, "a", "notes.txt.tmp"), join(root, "a", "notes.txt"));
    await quiet();
    assert.equal(sleeps.length, 0, "a file saved under the root is no folder change");
  } finally {
    await watch.stop();
  }
});
