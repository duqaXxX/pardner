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
import { FolderWatch, SETTLE_SECONDS } from "../../src/core/folder-watch.ts";
import { DARWIN } from "../relay/process-support.ts";
import { realWorkDone } from "../support/settle.ts";

const made: string[] = [];
function scratch(): string {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "pardner-test-watch-")));
  made.push(directory);
  return directory;
}
after(() => {
  for (const directory of made) rmSync(directory, { recursive: true, force: true });
});

/** Every path a watch has given its listener and `delivered` has not forgotten since. */
const heard = new Set<string>();
const realWatch = fs.watch;
const listening = mock.method(fs, "watch", ((
  path: string,
  options: fs.WatchOptions,
  listener: (event: fs.WatchEventType, name: string | null) => void,
) =>
  realWatch(path, options, (event, name) => {
    listener(event, name as string | null);
    heard.add(join(path, String(name)));
  })) as typeof realWatch);
syncBuiltinESMExports();
after(() => {
  listening.mock.restore();
  syncBuiltinESMExports();
});

type Wait = { seconds: number; release: () => void };

function steps() {
  const sleeps: Wait[] = [];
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

async function until(done: () => boolean, failure = "waited for what never came"): Promise<void> {
  for (
    const end = Date.now() + 60_000;
    !done();
    await new Promise((resolve) => setTimeout(resolve, 20))
  )
    assert.ok(Date.now() < end, failure);
}

let markers = 0;

/**
 * Waits until a watch has heard of a hidden file written now in `directory` (it starts no scan)
 * and of each path of `changed` under it, then until no file call is pending (a callback of the
 * test that waits on a timer is not waited for). Apple documents that event ids increase, not that
 * events come in the order of the changes: that order was measured (none out of order in 1000
 * rounds of changes and 278 replays in 400 trials, macOS 27.3, 2026-12-26), so a test also names the
 * paths of its changes. They are forgotten once heard: a later call waits for them anew. A write
 * made as a second watch opens can be lost (libuv makes its one stream anew for it; measured on
 * macOS 27.3, 2026-12-26), so the hidden file is written until it is heard.
 */
async function delivered(directory: string, ...changed: string[]): Promise<void> {
  markers += 1;
  const marker = join(directory, `.marker-${markers}`);
  const paths = changed.map((path) => join(directory, path));
  await until(
    () => {
      if (heard.has(marker)) return paths.every((path) => heard.has(path));
      writeFileSync(marker, "x");
      return false;
    },
    `no watch heard of all of ${[marker, ...paths].join(", ")}`,
  );
  await realWorkDone();
  for (const path of paths) heard.delete(path);
}

/**
 * Releases each settling wait asked for by the time each hidden file is heard; a retry's wait
 * stays. A few rounds are enough for the changes made before the call: a source that asks for a
 * wait at every hidden file would otherwise go round for ever.
 */
async function settled(sleeps: Wait[], ...watched: string[]): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    for (const directory of watched) await delivered(directory);
    const at = sleeps.findIndex((wait) => wait.seconds === SETTLE_SECONDS);
    if (at < 0) return;
    sleeps.splice(at, 1)[0]?.release();
  }
  assert.fail("the file written to see the changes through keeps asking for a wait");
}

/**
 * FSEvents also gives a watch that has just opened the changes made a moment before (measured on
 * macOS: Node 26.5.1, 2026-12-01; Node 26.15.1, 2026-12-26), so the first scan can be followed by
 * one more for them. A test lets that scan pass and starts counting from there, forgetting what
 * was heard: a path of the setup may be changed again. No path is required here, since the replay
 * does not always come: this wait rests on the measured order alone.
 */
async function replayed(seen: { reports: unknown[]; sleeps: Wait[] }, ...watched: string[]) {
  await settled(seen.sleeps, ...watched);
  seen.reports.splice(0);
  heard.clear();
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
      await replayed({ reports, sleeps }, root);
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
    await replayed({ reports, sleeps }, root);
    const names = Array.from({ length: 100 }, (_, i) => `f${String(i).padStart(3, "0")}`);
    for (const name of names) mkdirSync(join(root, name));
    await until(() => sleeps.length === 1);
    await delivered(root, ...names); // the whole burst is in
    assert.equal(sleeps.length, 1, "one wait for the whole burst");
    sleeps.shift()?.release();
    await until(() => reports.length === 1);
    assert.equal(reports[0]?.length, 100);
    await delivered(root);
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
    await replayed({ reports, sleeps }, root);
    mkdirSync(join(root, "a"));
    await until(() => sleeps.length === 1);
    mkdirSync(join(root, "b")); // during the wait
    await delivered(root, "b"); // b's event comes before the wait ends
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
      await replayed({ reports, sleeps }, root);
      mkdirSync(join(root, "a", "b", "c", "d"));
      mkdirSync(join(root, "repo", "src"));
      mkdirSync(join(root, ".cache"));
      writeFileSync(join(root, "repo", "src", "file.txt"), "x");
      await delivered(root, "a/b/c/d", "repo/src", "repo/src/file.txt", ".cache");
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
      await replayed({ reports, sleeps }, root);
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
      await replayed({ reports, sleeps }, root, home);
      writeFileSync(join(home, "other.txt"), "x");
      await delivered(home, "other.txt");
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
    // The watches are closed, so one of the test's own tells when the system has given the change.
    const witness = fs.watch(root, { recursive: true, persistent: false }, () => {});
    try {
      await delivered(root); // the witness is listening
      mkdirSync(join(root, "b"));
      await delivered(root, "b");
    } finally {
      witness.close();
    }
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
      await replayed({ reports, sleeps }, root, home);
      scans = 0;
      rewrite("one.tmp"); // the agent rewrites the record for its own reasons
      await until(() => sleeps.length === 1);
      sleeps.shift()?.release();
      await delivered(home, "one.tmp", ".claude.json");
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
    await replayed({ reports, sleeps }, root, home);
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
      await replayed({ reports, sleeps }, root);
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
      await delivered(root, "a/b/c/d", "a/b/c/d/.git");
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
      await replayed({ reports, sleeps }, root);
      writeFileSync(join(root, "a", "notes.txt"), "y");
      writeFileSync(join(root, "a", "b", "notes.txt"), "x");
      writeFileSync(join(root, "top.txt"), "x");
      await delivered(root, "a/notes.txt", "a/b/notes.txt", "top.txt");
      assert.equal(sleeps.length, 0, "files are no folders");
      // An editor's atomic save: a temporary file written, then renamed over the file.
      writeFileSync(join(root, "a", "notes.txt.tmp"), "z");
      renameSync(join(root, "a", "notes.txt.tmp"), join(root, "a", "notes.txt"));
      await delivered(root, "a/notes.txt.tmp", "a/notes.txt");
      assert.equal(sleeps.length, 0, "a temporary name that goes is no folder that went");
      rmSync(join(root, "a", "notes.txt"));
      await delivered(root, "a/notes.txt");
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
      await replayed({ reports, sleeps }, root);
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
        await replayed({ reports, sleeps }, root);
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
      // The watch opens anew, and may be given the changes made a moment before.
      while (!reports.some((list) => list?.join() === "a,b")) {
        await until(() => sleeps.length > 0 || reports.some((list) => list?.join() === "a,b"));
        sleeps.shift()?.release();
      }
      await replayed({ reports, sleeps }, root);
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
    const real = fs.watch;
    let broken = true;
    const opened = mock.method(fs, "watch", ((...args: Parameters<typeof real>) => {
      const recursive = (args[1] as { recursive?: boolean } | undefined)?.recursive === true;
      if (!recursive && broken) throw new Error("the system gave no watch");
      return real(...args);
    }) as typeof real);
    syncBuiltinESMExports();
    let print = "one";
    const { watch, reports, sleeps } = watching(root, { record, fingerprint: async () => print });
    try {
      await until(() => reports.length === 1);
      // The root's watch may be given what the test made a moment ago: those scans pass first.
      await settled(sleeps, root);
      const told = reports.length;
      await until(() => sleeps.length === 1);
      assert.equal(sleeps[0]?.seconds, 60);
      broken = false;
      sleeps.shift()?.release();
      await until(() => sleeps.length === 1); // the settling wait the retry asks for
      assert.equal(sleeps[0]?.seconds, 5);
      sleeps.shift()?.release();
      await settled(sleeps, home); // heard by the record's watch: it is open
      assert.equal(reports.length, told, "the root's tree and the trusted set are as they were");
      print = "two";
      writeFileSync(`${record}.tmp`, "{}");
      renameSync(`${record}.tmp`, record);
      while (reports.length === told) {
        await until(() => sleeps.length > 0 || reports.length > told);
        sleeps.shift()?.release();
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
    const { watch, reports, sleeps } = watching(root, { record, fingerprint: async () => "same" });
    try {
      await until(() => reports.length === 1);
      assert.equal(reports[0], null);
      await settled(sleeps, home); // what the record's watch was given of the test's own write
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
  let reads = 0;
  let changed = false;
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
      if (!changed) return "one";
      if (reads === 1) await new Promise<void>((resolve) => (release = resolve));
      return "two";
    },
  });
  try {
    await until(() => reports.length === 1);
    await replayed({ reports, sleeps }, root, home);
    reads = 0;
    checks = 0;
    changed = true;
    writeFileSync(`${record}.tmp`, "{}");
    renameSync(`${record}.tmp`, record);
    await until(() => sleeps.length === 1);
    sleeps.shift()?.release();
    await until(() => release !== undefined);
    const stopped = watch.stop();
    release?.();
    await stopped;
    assert.equal(checks, 0, "no scan began after the stop");
    assert.equal(reads, 1, "not even its fingerprint was read again");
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
      // The root's watch may be given what the test made a moment ago: those scans pass first.
      await settled(sleeps, root);
      const read = reads;
      for (let retry = 0; retry < 3; retry += 1) {
        await until(() => sleeps.length === 1);
        assert.equal(sleeps[0]?.seconds, 60);
        sleeps.shift()?.release();
        await until(() => sleeps.length === 1);
        assert.equal(sleeps[0]?.seconds, 5);
        sleeps.shift()?.release();
      }
      // The last settling wait is taken in the turn that asks for the next retry.
      await until(() => sleeps.length === 1);
      await realWorkDone();
      assert.equal(
        reads,
        read,
        "the agent's warning about a missing record is not asked for again",
      );
      mkdirSync(directory);
      await until(() => sleeps.length === 1);
      sleeps.shift()?.release();
      await until(() => sleeps.length === 1);
      sleeps.shift()?.release();
      await until(() => reads === read + 1);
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
    await replayed({ reports, sleeps }, root);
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
    await replayed({ reports, sleeps }, root);
    writeFileSync(join(root, "a", "notes.txt.tmp"), "z");
    renameSync(join(root, "a", "notes.txt.tmp"), join(root, "a", "notes.txt"));
    await delivered(root, "a/notes.txt.tmp", "a/notes.txt");
    assert.equal(sleeps.length, 0, "a file saved under the root is no folder change");
  } finally {
    await watch.stop();
  }
});
