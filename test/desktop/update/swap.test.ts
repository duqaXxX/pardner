/**
 * The swap helper, its spawn, the result file and the launch cleanup (`desktop/main/app-swap.ts`, self-update design, section 7 step 5
 * and the paragraph after it). The helper's text runs for real in `/bin/sh` on scratch folders under the temp folder, with empty folders
 * as bundles, as `actions/scripts/2026-12-12-app-self-update-proofs/test-swap-shc.sh` did: a bundle is told from another by a marker
 * folder under `Contents`. `/usr/bin/codesign` and `/usr/bin/open` are replaced by scripts of the test's own, since the real `codesign`
 * refuses an empty folder and the real `open` would open one. This folder also runs on Electron's Node.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import {
  cleanUp,
  SWAP_TEXT,
  spawnSwap,
  startAppUpdate,
  takeResult,
} from "../../../desktop/main/app-swap.ts";
import {
  OLD,
  RELEASE_IDENTIFIER,
  RESULT,
  STAGING,
  UPDATES,
} from "../../../desktop/main/app-updater.ts";
import { tempDirSync } from "../../support/temp.ts";

const mac = process.platform === "darwin";
const root = tempDirSync("pardner-test-swap-");
// The cases that make a folder read-only leave it so: it is made writable again before the folders are removed.
after(() => {
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) chmodSync(join(entry.parentPath, entry.name), 0o755);
  }
});

let counter = 0;
const scratch = () => {
  const folder = join(root, `case-${counter++}`);
  mkdirSync(folder);
  return folder;
};

/** A pid that has ended. */
const deadPid = () => spawnSync("/usr/bin/true").pid;

const count = (text: string, part: string) => text.split(part).length - 1;

/** The helper's text with the two programs it names by absolute path replaced; each is named exactly once, so each is replaced once. */
function fakes(folder: string, codesign = '[ -d "$2/Contents/Signed" ]'): string {
  assert.equal(count(SWAP_TEXT, "/usr/bin/codesign"), 1);
  assert.equal(count(SWAP_TEXT, "/usr/bin/open"), 1);
  writeFileSync(join(folder, "codesign"), `#!/bin/sh\n${codesign}\n`, { mode: 0o755 });
  writeFileSync(
    join(folder, "open"),
    `#!/bin/sh\necho "open $1 -> $(ls "$1/Contents" 2>/dev/null | tr '\\n' ' ')" >> "${join(folder, "open.log")}"\n`,
    { mode: 0o755 },
  );
  const text = SWAP_TEXT.replace("/usr/bin/codesign", join(folder, "codesign")).replace(
    "/usr/bin/open",
    join(folder, "open"),
  );
  assert.ok(!text.includes("/usr/bin/"), "no real program is left in the text that runs");
  return text;
}

interface Layout {
  folder: string;
  apps: string;
  bundle: string;
  staged: string;
  old: string;
  result: string;
}

function layout(folder: string): Layout {
  const apps = join(folder, "apps");
  const bundle = join(apps, "Pardner.app");
  const staged = join(apps, STAGING, "Pardner.app");
  mkdirSync(join(bundle, "Contents", "Running"), { recursive: true });
  mkdirSync(join(staged, "Contents", "New"), { recursive: true });
  mkdirSync(join(staged, "Contents", "Signed"));
  mkdirSync(join(folder, UPDATES));
  return {
    folder,
    apps,
    bundle,
    staged,
    old: join(apps, OLD),
    result: join(folder, UPDATES, RESULT),
  };
}

const helper = (l: Layout, pid: number | string, text = fakes(l.folder)) =>
  spawnSync("/bin/sh", ["-c", text, "swap", String(pid), l.bundle, l.staged, l.old, l.result], {
    // The folder is the working directory, so that a command substitution in a path would write there and nowhere else.
    cwd: l.folder,
    timeout: 20_000,
    killSignal: "SIGKILL",
  });

const markers = (path: string) =>
  existsSync(join(path, "Contents"))
    ? readdirSync(join(path, "Contents")).filter((name) => name !== "Signed")
    : [];
const opens = (l: Layout) =>
  existsSync(join(l.folder, "open.log"))
    ? readFileSync(join(l.folder, "open.log"), "utf8").trim().split("\n")
    : [];

/** One case: the word, which bundle is in place, and that no bundle is nested in another, one `open` and no half-written result. */
function expectEnd(l: Layout, word: string, inPlace: string) {
  assert.equal(readFileSync(l.result, "utf8"), word);
  assert.deepEqual(markers(l.bundle), [inPlace]);
  const nested = readdirSync(l.bundle, { recursive: true, encoding: "utf8" }).filter(
    (name) => name.endsWith(".app") || name.endsWith(OLD),
  );
  assert.deepEqual(nested, [], "no bundle inside the bundle in place");
  assert.equal(opens(l).length, 1, "the bundle in place is opened once");
  assert.ok(opens(l)[0]?.startsWith(`open ${l.bundle}`));
  assert.ok(!existsSync(`${l.result}.tmp`));
}

describe("the helper's text, as the app runs it", { skip: !mac }, () => {
  test("a clean swap: the new bundle is in place, the old one is kept aside, the staged one is gone", () => {
    const l = layout(scratch());
    assert.equal(helper(l, deadPid()).status, 0);
    expectEnd(l, "done", "New");
    assert.deepEqual(markers(l.old), ["Running"]);
    assert.ok(!existsSync(l.staged));
  });

  test("a stale old bundle is removed first, and is not nested into", () => {
    const l = layout(scratch());
    mkdirSync(join(l.old, "Contents", "Stale"), { recursive: true });
    helper(l, deadPid());
    expectEnd(l, "done", "New");
    assert.deepEqual(markers(l.old), ["Running"]);
  });

  test("a stale old bundle and no staged bundle: the old one is put back", () => {
    const l = layout(scratch());
    mkdirSync(join(l.old, "Contents", "Stale"), { recursive: true });
    rmSync(join(l.apps, STAGING), { recursive: true });
    helper(l, deadPid());
    expectEnd(l, "restored", "Running");
  });

  test("no staged bundle: the second move fails and the first is undone", () => {
    const l = layout(scratch());
    rmSync(join(l.apps, STAGING), { recursive: true });
    helper(l, deadPid());
    expectEnd(l, "restored", "Running");
    assert.ok(!existsSync(l.old));
  });

  test("a staged bundle that fails `codesign -v`: the undo does not nest the old bundle in the new one", () => {
    const l = layout(scratch());
    rmSync(join(l.staged, "Contents", "Signed"), { recursive: true });
    helper(l, deadPid());
    expectEnd(l, "restored", "Running");
    assert.deepEqual(markers(l.staged), ["New"], "the refused bundle is where it came from");
    assert.ok(!existsSync(l.old));
  });

  test("a folder that cannot be written: permission, nothing moved, and the app is still opened", () => {
    const l = layout(scratch());
    chmodSync(l.apps, 0o555);
    helper(l, deadPid());
    expectEnd(l, "permission", "Running");
    assert.ok(existsSync(l.staged));
  });

  test("a stale old bundle that cannot be removed: blocked, and the app is still opened", () => {
    const l = layout(scratch());
    mkdirSync(join(l.old, "Contents", "Stale"), { recursive: true });
    chmodSync(l.apps, 0o555);
    helper(l, deadPid());
    expectEnd(l, "blocked", "Running");
    assert.ok(existsSync(l.old), "the stale bundle's folder could not be removed");
  });

  test("an undo that fails too: lost, the new bundle that failed `codesign` is still opened", () => {
    const l = layout(scratch());
    // The check fails and, as it ends, the folder turns read-only: the undo's move cannot be made.
    const text = fakes(l.folder, `chmod 555 "$(dirname "$2")"; exit 1`);
    helper(l, deadPid(), text);
    expectEnd(l, "lost", "New");
    assert.deepEqual(markers(l.old), ["Running"], "the old bundle is where the first move put it");
  });

  test("a path with spaces, quotes and a command substitution is only data", () => {
    const folder = scratch();
    const l = layout(folder);
    const odd = join(l.apps, `it's $(touch pwned) \`touch pwned\` "x" *`);
    mkdirSync(odd);
    const moved: Layout = { ...l, bundle: join(odd, "Pardner.app") };
    mkdirSync(join(moved.bundle, "Contents", "Running"), { recursive: true });
    helper(moved, deadPid());
    expectEnd(moved, "done", "New");
    assert.ok(!existsSync(join(folder, "pwned")));
  });

  test("it waits for the app's pid to end before it moves anything", async () => {
    const l = layout(scratch());
    const app = spawn("/bin/sleep", ["60"]);
    const running = helper_(l, app.pid as number);
    try {
      // A bundle that is still in place after the helper had time to run says it waited; the wait cannot make the test fail.
      await new Promise((resolve) => setTimeout(resolve, 700));
      assert.deepEqual(markers(l.bundle), ["Running"]);
      assert.ok(!existsSync(l.result));
      app.kill("SIGKILL");
      await running.done;
      expectEnd(l, "done", "New");
    } finally {
      app.kill("SIGKILL");
      running.child.kill("SIGKILL");
    }
  });
});

/** The helper started and left to run, for a test that acts while it waits. */
function helper_(l: Layout, pid: number): { child: ChildProcess; done: Promise<void> } {
  const child = spawn(
    "/bin/sh",
    ["-c", fakes(l.folder), "swap", String(pid), l.bundle, l.staged, l.old, l.result],
    { stdio: "ignore" },
  );
  return { child, done: new Promise((resolve) => child.once("exit", () => resolve())) };
}

/** A child process as the test sees it: it says when it started or failed, and whether it was let go of. */
function fakeSpawn() {
  const calls: unknown[][] = [];
  const child = Object.assign(new EventEmitter(), {
    unreferenced: false,
    unref() {
      child.unreferenced = true;
    },
  });
  const spawnFake = ((...args: unknown[]) => {
    calls.push(args);
    return child;
  }) as unknown as typeof spawn;
  return { calls, child, spawnFake };
}

describe("spawnSwap", () => {
  const paths = { bundle: "/a/App.app", staged: "/a/.s/App.app", old: "/a/.o", result: "/d/r" };

  test("starts /bin/sh with the text and the five arguments, detached, and lets go of it once it runs", async () => {
    const { calls, child, spawnFake } = fakeSpawn();
    const done = spawnSwap(paths, 4242, spawnFake);
    assert.deepEqual(calls, [
      [
        "/bin/sh",
        ["-c", SWAP_TEXT, "swap", "4242", "/a/App.app", "/a/.s/App.app", "/a/.o", "/d/r"],
        { detached: true, stdio: "ignore" },
      ],
    ]);
    child.emit("spawn");
    await done;
    assert.ok(child.unreferenced);
  });

  test("a process that could not start rejects: the app must not quit with no helper", async () => {
    const { child, spawnFake } = fakeSpawn();
    const done = spawnSwap(paths, 1, spawnFake);
    child.emit("error", new Error("spawn /bin/sh ENOENT"));
    await assert.rejects(done, /ENOENT/);
    assert.ok(!child.unreferenced);
  });

  test("the text holds no path of the app: every folder it moves comes as an argument", () => {
    for (const part of ["/Applications", "/Users", "Pardner", ".pardner", "updates"]) {
      assert.ok(!SWAP_TEXT.includes(part), part);
    }
  });
});

describe("the result file", () => {
  test("a word is read once, and the file is deleted", async () => {
    const data = scratch();
    mkdirSync(join(data, UPDATES));
    writeFileSync(join(data, UPDATES, RESULT), "restored");
    assert.equal(await takeResult(data), "restored");
    assert.ok(!existsSync(join(data, UPDATES, RESULT)));
    assert.equal(await takeResult(data), undefined);
  });

  test("a file that holds none of the five words, or more than one, says nothing and is deleted too", async () => {
    for (const text of ["", "done\n", "done restored", "DONE", "x".repeat(10_000)]) {
      const data = scratch();
      mkdirSync(join(data, UPDATES));
      writeFileSync(join(data, UPDATES, RESULT), text);
      assert.equal(await takeResult(data), undefined, text.slice(0, 20));
      assert.ok(!existsSync(join(data, UPDATES, RESULT)));
    }
  });

  test("no file, and no updates folder, say nothing", async () => {
    assert.equal(await takeResult(scratch()), undefined);
  });
});

/** A release app's folder and its data folder, with what an update leaves in both and what it must not touch. */
function leftovers(folder: string) {
  const apps = join(folder, "apps");
  const data = join(folder, "data");
  const bundle = join(apps, "Pardner.app");
  for (const dir of [
    join(bundle, "Contents"),
    join(apps, OLD, "Contents"),
    join(apps, STAGING, "Pardner.app"),
    join(apps, "Other.app", "Contents"),
    join(data, UPDATES, "0123456789abcdef"),
  ])
    mkdirSync(dir, { recursive: true });
  writeFileSync(join(data, UPDATES, "stray.zip"), "x");
  writeFileSync(join(data, UPDATES, RESULT), "done");
  writeFileSync(join(data, "prefs.json"), "{}");
  return { apps, data, bundle };
}

describe("the launch cleanup", () => {
  test("removes everything in updates/ but the result file, and the old bundle and the staging folder beside the app", async () => {
    const { apps, data, bundle } = leftovers(scratch());
    await cleanUp(bundle, data);
    assert.deepEqual(readdirSync(join(data, UPDATES)), [RESULT]);
    assert.ok(!existsSync(join(apps, OLD)));
    assert.ok(!existsSync(join(apps, STAGING)));
    // What is not the update's stays: the app, another app beside it, the data folder's own files.
    assert.ok(existsSync(join(bundle, "Contents")));
    assert.ok(existsSync(join(apps, "Other.app", "Contents")));
    assert.ok(existsSync(join(data, "prefs.json")));
  });

  test("runs with nothing to remove, and leaves what it cannot remove for the next launch", async () => {
    const empty = scratch();
    await cleanUp(join(empty, "apps", "Pardner.app"), join(empty, "data"));
    const { apps, data, bundle } = leftovers(scratch());
    mkdirSync(join(apps, OLD, "locked"), { recursive: true });
    writeFileSync(join(apps, OLD, "locked", "file"), "x");
    chmodSync(join(apps, OLD, "locked"), 0o555);
    await cleanUp(bundle, data);
    assert.ok(existsSync(join(apps, OLD)));
    assert.ok(!existsSync(join(apps, STAGING)), "the rest was still removed");
    chmodSync(join(apps, OLD, "locked"), 0o755);
  });
});

describe("the launch of the app's update", () => {
  const deps = (folder: string, identifier: string) => {
    const states: unknown[] = [];
    return {
      states,
      deps: {
        identifier,
        bundle: join(folder, "apps", "Pardner.app"),
        userData: join(folder, "data"),
        keys: [],
        fetch: (() => {
          throw new Error("no network in this test");
        }) as typeof fetch,
        arch: "arm64",
        swap: () => {},
        publish: (state: unknown) => states.push(state),
        run: async (_file: string, args: readonly string[]) =>
          args.includes("CFBundleShortVersionString") ? "0.19.0\n" : "",
      },
    };
  };

  test("the development app has no updater and deletes nothing, though a release app's leftovers sit beside it", async () => {
    const folder = scratch();
    const { apps, data } = leftovers(folder);
    const { deps: dev, states } = deps(folder, `${RELEASE_IDENTIFIER}.dev`);
    assert.equal(await startAppUpdate(dev), undefined);
    assert.ok(existsSync(join(apps, OLD)));
    assert.ok(existsSync(join(apps, STAGING)));
    assert.ok(existsSync(join(data, UPDATES, "stray.zip")));
    assert.ok(existsSync(join(data, UPDATES, RESULT)), "its word stays for the release app");
    assert.deepEqual(states, []);
  });

  test("the release app cleans up, reads the word once and shows `Updated to` the running version", async () => {
    const folder = scratch();
    const { apps, data } = leftovers(folder);
    const { deps: release, states } = deps(folder, RELEASE_IDENTIFIER);
    const updater = await startAppUpdate(release);
    assert.ok(updater);
    assert.ok(!existsSync(join(apps, OLD)));
    assert.deepEqual(readdirSync(join(data, UPDATES)), []);
    assert.equal(updater.get().done, "0.19.0");
    assert.equal(states.length, 1);
    // A second launch has no word: "Updated to" is said once.
    const again = await startAppUpdate(release);
    assert.equal(again?.get().done, undefined);
  });

  test("a release launch with no word still tells its state once, so that About shows the keys, or the lack of any", async () => {
    const folder = scratch();
    leftovers(folder);
    rmSync(join(folder, "data", UPDATES, RESULT));
    const { deps: release, states } = deps(folder, RELEASE_IDENTIFIER);
    await startAppUpdate(release);
    assert.deepEqual(states, [{ keys: [], working: false }]);
  });

  test("a swap that did not install is told as its word, and the version is not said to be updated", async () => {
    for (const word of ["blocked", "permission", "restored", "lost"] as const) {
      const folder = scratch();
      const { data } = leftovers(folder);
      writeFileSync(join(data, UPDATES, RESULT), word);
      const updater = await startAppUpdate(deps(folder, RELEASE_IDENTIFIER).deps);
      assert.equal(updater?.get().swap, word);
      assert.equal(updater?.get().done, undefined);
    }
  });
});
