import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { after, test } from "node:test";
import {
  bindableFolders,
  compareFolders,
  FOLDER_ROWS,
  foldersWithin,
  listedFolders,
  TRUST_BATCH,
} from "../../src/core/folders.ts";

/** The chat's limit of the list: the core holds none (the relay's is the protocol's 500). */
const LISTED_FOLDERS = 500;
const LIST = { limit: LISTED_FOLDERS };

const NEEDS_PERMISSIONS = {
  skip:
    (process.platform === "win32" || process.getuid?.() === 0) &&
    "permission bits mean nothing on Windows, and root reads what a mode forbids",
};

const made: string[] = [];

function scratch(): string {
  const directory = mkdtempSync(join(tmpdir(), "pardner-test-folders-"));
  made.push(directory);
  return directory;
}

after(() => {
  for (const directory of made) rmSync(directory, { recursive: true, force: true });
});

async function trustedUnlessNamedUntrusted(directory: string): Promise<boolean> {
  return !basename(directory).includes("untrusted");
}

function tree(root: string, ...paths: string[]): void {
  for (const path of paths) mkdirSync(join(root, path), { recursive: true });
}

/** The listed folders relative to `root`, with `/` separators: the root is ".". */
function relatives(root: string, folders: string[]): string[] {
  return folders.map((folder) => relative(root, folder).split("\\").join("/") || ".");
}

test("lists trusted folders three levels deep in path order", async () => {
  const root = scratch();
  tree(root, "b/one/third/fourth", "a", "b/two", "b/untrusted", "c-untrusted/inner", ".hidden");
  const found = await bindableFolders(root, trustedUnlessNamedUntrusted);
  // A trusted folder inside an untrusted one still starts a session, so it is listed.
  const listed = [".", "a", "b", "b/one", "b/two", "c-untrusted/inner", "b/one/third"];
  assert.deepEqual(relatives(root, found), listed);
});

test("never descends into a git repository", async () => {
  // A repository is one project: its src/ and tests/ are not folders to bind on their own.
  const root = scratch();
  tree(root, "repo/.git", "repo/src", "worktree/src", "plain/sub");
  writeFileSync(join(root, "worktree", ".git"), "gitdir: elsewhere\n"); // a worktree's .git
  const found = await bindableFolders(root, trustedUnlessNamedUntrusted);
  assert.deepEqual(relatives(root, found).toSorted(), [
    ".",
    "plain",
    "plain/sub",
    "repo",
    "worktree",
  ]);
});

test("skips a symlink that would lead outside", async () => {
  const base = scratch();
  const root = join(base, "root");
  tree(base, "root/app", "outside");
  symlinkSync(join(base, "outside"), join(root, "link"));
  const found = await bindableFolders(root, trustedUnlessNamedUntrusted);
  assert.deepEqual(found, [root, join(root, "app")]);
});

test("stops one past the rows shown", async () => {
  const root = scratch();
  const checked: string[] = [];

  async function counting(directory: string): Promise<boolean> {
    checked.push(directory);
    return true;
  }

  tree(
    root,
    ...Array.from({ length: FOLDER_ROWS + 10 }, (_, i) => `f${String(i).padStart(2, "0")}`),
  );
  const found = await bindableFolders(root, counting);
  assert.equal(found.length, FOLDER_ROWS + 1);
  assert.ok(checked.length < FOLDER_ROWS + 1 + TRUST_BATCH); // the batch that crossed the line, at most
});

// The rows a provider builds from these folders (a bind button each, more folders than rows, no trusted
// folder, the root as written) are the chat provider's, tested under `test/chat/`.

test("the root is listed and a repository root alone", async () => {
  const root = scratch();
  tree(root, ".git", "src", "tests");
  assert.deepEqual(await bindableFolders(root, trustedUnlessNamedUntrusted), [root]);
});

test("higher levels fill the rows first", async () => {
  // A folder with many subfolders must not hide the projects beside it. The first FOLDER_ROWS
  // folders of the list are the ones that become rows.
  const root = scratch();
  tree(
    root,
    ...Array.from(
      { length: FOLDER_ROWS + 5 },
      (_, i) => `archive/old${String(i).padStart(2, "0")}`,
    ),
    "work",
  );
  const found = await bindableFolders(root, trustedUnlessNamedUntrusted);
  const shown = relatives(root, found.slice(0, FOLDER_ROWS));
  assert.ok(shown.includes("work"));
});

test("an unreadable folder is skipped, not fatal", NEEDS_PERMISSIONS, async () => {
  const root = scratch();
  tree(root, "locked", "open");
  chmodSync(join(root, "locked"), 0o600); // listable name, but no stat inside it
  let found: string[];
  try {
    found = await bindableFolders(root, trustedUnlessNamedUntrusted);
  } finally {
    chmodSync(join(root, "locked"), 0o700);
  }
  assert.ok(found.includes(join(root, "open")));
});

test("trust is checked a batch at a time", async () => {
  // Each check runs git: in sequence, a root with many untrusted folders is slow to list.
  const root = scratch();
  let running = 0;
  let most = 0;

  async function slow(_directory: string): Promise<boolean> {
    running += 1;
    most = Math.max(most, running);
    await new Promise((resolve) => setTimeout(resolve, 10));
    running -= 1;
    return false;
  }

  tree(
    root,
    ...Array.from({ length: 3 * TRUST_BATCH }, (_, i) => `f${String(i).padStart(2, "0")}`),
  );
  assert.deepEqual(await bindableFolders(root, slow), []);
  assert.equal(most, TRUST_BATCH);
});

test("an unreadable root is an error, not an empty list", NEEDS_PERMISSIONS, async () => {
  // An empty list would tell the owner to trust folders; the real cause is the root.
  const base = scratch();
  const root = join(base, "root");
  tree(base, "root/a");
  chmodSync(root, 0o000);
  try {
    await assert.rejects(bindableFolders(root, trustedUnlessNamedUntrusted), { code: "EACCES" });
  } finally {
    chmodSync(root, 0o700);
  }
});

test("the profile's list: relative paths, alphabetical, the root and the fourth level left out", async () => {
  const root = scratch();
  tree(root, "b/one/third/fourth", "a", "Z", "b-x", "b/two", "c-untrusted/inner", ".hidden");
  const found = await listedFolders(root, trustedUnlessNamedUntrusted, LIST);
  // Alphabetical, capitals with their letters: "a" before "b" before "b-x" and its own children
  // ("b/one" follows "b-x" by code point), "Z" last.
  assert.deepEqual(found, [
    "a",
    "b",
    "b-x",
    "b/one",
    "b/one/third",
    "b/two",
    "c-untrusted/inner",
    "Z",
  ]);
});

test("the profile's list orders names without regard to case, ties by code point, and the cut follows that order", async () => {
  const root = scratch();
  tree(root, "Zeta", "alpha", "beta", "\u00c9clair", "zulu");
  const all = await listedFolders(root, trustedUnlessNamedUntrusted, LIST);
  assert.deepEqual(all, ["alpha", "beta", "Zeta", "zulu", "\u00c9clair"]);
  // An accented letter is past `z` by code point, as it is without its case.
  const cut = await listedFolders(root, trustedUnlessNamedUntrusted, { limit: 3 });
  assert.deepEqual(cut, ["alpha", "beta", "Zeta"]);
  // Names a case-sensitive filesystem holds side by side: ties by code point.
  assert.deepEqual(["alpha", "Alpha", "ALPHA"].toSorted(compareFolders), [
    "ALPHA",
    "Alpha",
    "alpha",
  ]);
});

test("the profile's list leaves out what the chat does not accept before it counts toward the limit", async () => {
  const root = scratch();
  tree(root, "a\u0001bad", "b", "c", "d");
  const checked: string[] = [];
  const found = await listedFolders(
    root,
    async (folder) => {
      checked.push(basename(folder));
      return true;
    },
    { limit: 2, accepts: (folder) => !folder.includes("\u0001") },
  );
  assert.deepEqual(found, ["b", "c"], "the unreadable name takes no place of the limit");
  assert.ok(!checked.includes("a\u0001bad"), "and no trust check");
});

test("the profile's list stops between trust batches when its signal aborts", async () => {
  const root = scratch();
  tree(root, ...Array.from({ length: 80 }, (_, i) => `f${String(i).padStart(2, "0")}`));
  const stop = new AbortController();
  let checks = 0;
  const trusted = async () => {
    checks += 1;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return false;
  };
  const listing = listedFolders(root, trusted, LIST, stop.signal);
  const rejected = assert.rejects(listing, { name: "AbortError" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  stop.abort();
  await rejected;
  assert.ok(checks < 80, `${checks} checks ran after the abort`);
  await assert.rejects(listedFolders(root, trusted, LIST, stop.signal), { name: "AbortError" });
});

test("the profile's list never descends into a git repository", async () => {
  const root = scratch();
  tree(root, "repo/.git", "repo/src", "plain/sub");
  assert.deepEqual(await listedFolders(root, trustedUnlessNamedUntrusted, LIST), [
    "plain",
    "plain/sub",
    "repo",
  ]);
});

test("the profile's list holds the first 500 in alphabetical order and checks no more than it needs", async () => {
  const root = scratch();
  const names = Array.from(
    { length: LISTED_FOLDERS + 100 },
    (_, i) => `f${String(i).padStart(3, "0")}`,
  );
  tree(root, ...names.toReversed());
  const checked: string[] = [];
  const found = await listedFolders(
    root,
    async (folder) => {
      checked.push(folder);
      return true;
    },
    LIST,
  );
  assert.equal(found.length, LISTED_FOLDERS);
  assert.deepEqual(found, names.slice(0, LISTED_FOLDERS));
  assert.ok(checked.length < LISTED_FOLDERS + TRUST_BATCH);
});

test("the profile's list: an untrusted folder is no entry and takes no place of the 500", async () => {
  const root = scratch();
  tree(
    root,
    "a-untrusted",
    ...Array.from({ length: LISTED_FOLDERS }, (_, i) => `f${String(i).padStart(3, "0")}`),
  );
  const found = await listedFolders(root, trustedUnlessNamedUntrusted, LIST);
  assert.equal(found.length, LISTED_FOLDERS);
  assert.ok(!found.includes("a-untrusted"));
});

test("the profile's list: an empty root gives an empty list, a missing root rejects", async () => {
  const root = scratch();
  assert.deepEqual(await listedFolders(root, trustedUnlessNamedUntrusted, LIST), []);
  await assert.rejects(listedFolders(join(root, "gone"), trustedUnlessNamedUntrusted, LIST), {
    code: "ENOENT",
  });
});

test("the profile's list keeps names with spaces, dots and accents as they are", async () => {
  const root = scratch();
  tree(root, "my app/v1.2", "caf\u00e9");
  assert.deepEqual(await listedFolders(root, trustedUnlessNamedUntrusted, LIST), [
    "caf\u00e9",
    "my app",
    "my app/v1.2",
  ]);
});

test("the walk stops between folders when its signal aborts, and the list tells what it walked", async () => {
  const root = scratch();
  tree(root, "a/b", "c");
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(foldersWithin(root, 3, stop.signal), { name: "AbortError" });
  await assert.rejects(listedFolders(root, trustedUnlessNamedUntrusted, LIST, stop.signal), {
    name: "AbortError",
  });
  let walked: readonly string[] = [];
  await listedFolders(root, trustedUnlessNamedUntrusted, LIST, undefined, (found) => {
    walked = found;
  });
  assert.deepEqual(relatives(root, [...walked]), [".", "a", "c", "a/b"]);
});
