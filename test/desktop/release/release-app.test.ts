/**
 * `desktop/build/release-app.ts` (self-update design, section 7) against a runner of the test's own: no `gh`, `git`, `npm`,
 * `ditto` or `codesign` runs, and no GitHub is reached. The keys and their folder are made here. Each refusal is a test, and each
 * checks that nothing was written to GitHub and, where the design puts it before, that the packing never started.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeSigningKey } from "../../../desktop/build/app-signing-key.ts";
import {
  parseUpdateKeys,
  type ReleaseDeps,
  type Run,
  releaseApp,
  versionIsAbove,
} from "../../../desktop/build/release-app.ts";
import { MAX_SIZE, openManifest } from "../../../desktop/main/app-manifest.ts";
import { tempDirSync } from "../../support/temp.ts";

const PASSPHRASE = ["scratch", "passphrase", "of", "the", "test"].join("-");
const SHA = "a1".repeat(20);
const keyFolder = tempDirSync("pardner-release-keys-");
const current = makeSigningKey(keyFolder, "current", PASSPHRASE);
const next = makeSigningKey(keyFolder, "next", PASSPHRASE);
const other = makeSigningKey(keyFolder, "other", PASSPHRASE);

const keysSource = (keys: readonly string[]) =>
  `export const UPDATE_KEYS: readonly string[] = [\n${keys.map((key) => `  "${key}",\n`).join("")}];\n`;

interface World {
  version: string;
  onMain: number;
  runs: unknown;
  releases: unknown[];
  pkg: unknown;
  tagKeys: readonly string[];
  /** The previous release's file: its keys, `null` for a tag without the file. */
  previous: readonly string[] | null;
  dirty: string;
  keyPath: string;
  passphrase: string;
  windowOpen: boolean;
  /** Whether stdin is a terminal. */
  interactive: boolean;
  /** What the prompt rejects with (a cancelled prompt), if anything. */
  askFails: string | undefined;
  arch: string;
  /** Commands (by their start) that end with code 1. */
  failing: string[];
  zipBytes: number;
}

const world = (over: Partial<World> = {}): World => ({
  version: "0.19.0",
  onMain: 0,
  runs: [{ status: "completed", conclusion: "success" }],
  releases: [],
  pkg: { version: "0.19.0", pardner: { requires: { app: { bot: "0.18.0", relay: "0.17.0" } } } },
  tagKeys: [current.publicKey, next.publicKey],
  previous: null,
  dirty: "",
  keyPath: current.path,
  passphrase: PASSPHRASE,
  windowOpen: true,
  interactive: true,
  askFails: undefined,
  arch: "arm64",
  failing: [],
  zipBytes: 4096,
  ...over,
});

/** Runs `releaseApp` on `w`; returns what was called, whether it threw, and the root it worked in. */
async function release(w: World, tag = `v${w.version}`, leftover = false) {
  const root = tempDirSync("pardner-release-root-");
  if (leftover)
    mkdirSync(join(root, ".claude", "worktrees", `release-${tag}`), { recursive: true });
  const calls: string[] = [];
  const files = new Map<string, Buffer>();
  const asked: number[] = [];
  const reply = (stdout = "", code = 0) => ({
    code,
    stdout,
    stderr: code === 0 ? "" : "fake failure",
  });
  const run: Run = (file, args) => {
    const line = [file, ...args].join(" ");
    calls.push(line);
    if (w.failing.some((start) => line.startsWith(start))) return reply("", 1);
    if (line.startsWith("git rev-parse")) return reply(`${SHA}\n`);
    if (line.startsWith("git fetch")) return reply();
    if (line.startsWith("git merge-base")) return reply("", w.onMain);
    if (line.startsWith("gh run list")) return reply(JSON.stringify(w.runs));
    if (line.startsWith("gh release list")) return reply(JSON.stringify(w.releases));
    if (line === `git show ${tag}:package.json`) return reply(JSON.stringify(w.pkg));
    if (line === `git show ${tag}:desktop/main/update-keys.ts`) return reply(keysSource(w.tagKeys));
    const previous = w.releases.map((r) => (r as { tagName: string }).tagName);
    if (line.startsWith("git show ") && previous.some((p) => line.startsWith(`git show ${p}:`)))
      return w.previous === null ? reply("", 128) : reply(keysSource(w.previous));
    if (line.startsWith("git worktree add")) {
      mkdirSync(args[3] as string, { recursive: true });
      return reply();
    }
    if (line.startsWith("git worktree remove")) {
      rmSync(args[3] as string, { recursive: true, force: true });
      return reply();
    }
    if (line.startsWith("git status")) return reply(w.dirty);
    if (args[1] === "release" || line.startsWith("npm") || line.startsWith("/usr/bin/codesign"))
      return reply();
    if (args.at(-2) === "release") {
      mkdirSync(join(args.at(-1) as string, "Pardner.app"), { recursive: true });
      return reply();
    }
    if (line.startsWith("/usr/bin/ditto")) {
      const zip = args.at(-1) as string;
      writeFileSync(zip, "");
      truncateSync(zip, w.zipBytes);
      return reply();
    }
    if (line.startsWith("gh release upload")) {
      for (const path of args.filter((arg) => arg.startsWith("/")))
        files.set(path.split("/").at(-1) as string, readFileSync(path));
      return reply();
    }
    return reply();
  };
  const deps: ReleaseDeps = {
    run,
    askPassphrase: async () => {
      asked.push(calls.length);
      if (w.askFails !== undefined) throw new Error(w.askFails);
      return w.passphrase;
    },
    root,
    keyPath: w.keyPath,
    windowOpen: w.windowOpen,
    interactive: w.interactive,
    platform: "darwin",
    arch: w.arch,
    log: () => {},
  };
  let failure: Error | undefined;
  try {
    await releaseApp(tag, deps);
  } catch (error) {
    failure = error as Error;
  }
  return { calls, files, asked, failure, root };
}

const writes = (calls: string[]) =>
  calls.filter((call) => /^gh release (create|upload|edit|delete)/.test(call));
const packed = (calls: string[]) =>
  calls.some((call) => / release \S+$/.test(call) && call.includes("pack.ts"));

/** A refusal: it threw what `message` says, wrote nothing to GitHub, and (when `early`) ran no `npm`, no pack and asked no passphrase. */
async function refuses(w: World, message: RegExp, early = true, tag?: string, leftover = false) {
  const done = await release(w, tag, leftover);
  assert.ok(done.failure, "the script went on");
  assert.match(done.failure.message, message);
  assert.deepEqual(writes(done.calls), []);
  if (early) {
    assert.ok(!done.calls.some((call) => call.startsWith("npm")), "npm ran");
    assert.ok(!packed(done.calls), "the app was packed");
    assert.deepEqual(done.asked, []);
    assert.ok(
      !done.calls.some((call) => call.startsWith("git worktree add")),
      "a worktree was made",
    );
  }
  return done;
}

test("a release: checks, worktree, pack, zip, signature; the draft is made, filled and published last", async () => {
  const w = world();
  const done = await release(w);
  assert.equal(done.failure, undefined, done.failure?.message);
  const calls = done.calls;
  const at = (start: string) => calls.findIndex((call) => call.startsWith(start));
  for (const start of [
    "git rev-parse",
    "git merge-base",
    "gh run list",
    "gh release list",
    "git worktree add",
    "npm ci",
    "npm run electron:fetch",
    "git status",
  ])
    assert.ok(at(start) >= 0, start);
  assert.ok(at("gh release list") < at("git worktree add"));
  assert.ok(
    at("npm ci") < at("npm run electron:fetch") && at("npm run electron:fetch") < at("git status"),
  );
  const create = at("gh release create");
  const upload = at("gh release upload");
  const edit = at("gh release edit");
  assert.ok(create > at("git status") && create < upload && upload < edit);
  assert.equal(
    edit,
    calls.findLastIndex((call) => call.startsWith("gh ")),
    "publishing is the last gh call",
  );
  assert.match(calls[create] as string, /--draft/);
  assert.match(calls[edit] as string, /--draft=false --latest/);
  assert.match(calls[calls.length - 1] as string, /^git worktree remove/);
  assert.ok(
    calls.every((call) => !call.includes(PASSPHRASE)),
    "the passphrase is in no command",
  );
  // The gh calls name the repository.
  assert.ok(
    calls
      .filter((call) => call.startsWith("gh "))
      .every((call) => call.includes("--repo duqaXxX/pardner")),
  );
  // What was uploaded: the zip, and a manifest the app's own function opens under the tag's keys.
  const manifest = done.files.get("app-manifest-arm64.bin") as Buffer;
  const zip = done.files.get("Pardner-0.19.0-arm64.zip") as Buffer;
  const opened = openManifest(manifest, w.tagKeys);
  assert.ok(opened.ok);
  assert.equal(opened.manifest.version, "0.19.0");
  assert.equal(opened.manifest.size, zip.length);
  assert.equal(
    Buffer.from(opened.manifest.sha256).toString("hex"),
    createHash("sha256").update(zip).digest("hex"),
  );
  assert.equal(opened.manifest.botMin, "0.18.0");
  assert.equal(opened.manifest.relayMin, "0.17.0");
  assert.equal(done.asked.length, 1);
  assert.equal(existsSync(join(done.root, ".claude", "worktrees", "release-v0.19.0")), false);
});

test("a release with no minimums declares empty ones", async () => {
  const done = await release(world({ pkg: { version: "0.19.0" } }));
  assert.equal(done.failure, undefined, done.failure?.message);
  const opened = openManifest(done.files.get("app-manifest-arm64.bin") as Buffer, [
    current.publicKey,
  ]);
  assert.ok(opened.ok);
  assert.deepEqual([opened.manifest.botMin, opened.manifest.relayMin], ["", ""]);
});

test("outside the publish window nothing runs", async () => {
  const done = await refuses(world({ windowOpen: false }), /publish window/);
  assert.deepEqual(done.calls, []);
});

test("a name that is not v<major>.<minor>.<patch> and an Intel Mac refuse before any command", async () => {
  for (const tag of [
    "0.19.0",
    "v0.19",
    "v0.19.0-rc.1",
    "v0.19.0 x",
    "v0.19.0\n",
    "v01.2.3",
    "--help",
    "",
  ])
    assert.deepEqual((await refuses(world(), /tag/, true, tag)).calls, [], JSON.stringify(tag));
  assert.deepEqual((await refuses(world({ arch: "x64" }), /arm64/)).calls, []);
});

test("a tag that does not exist, and one that is not on main, refuse", async () => {
  await refuses(world({ failing: ["git rev-parse"] }), /rev-parse|tag/);
  await refuses(world({ onMain: 1 }), /not on main/);
  // Any other failure of the ancestry check is not read as "on main".
  await refuses(world({ onMain: 128 }), /merge-base/);
  await refuses(world({ failing: ["git fetch"] }), /fetch/);
});

test("a Release run that is not a success, or none, refuses", async () => {
  const ok = { status: "completed", conclusion: "success" };
  const cases: unknown[] = [
    [],
    [{ status: "completed", conclusion: "failure" }],
    [{ status: "in_progress", conclusion: "" }],
    [{ status: "completed", conclusion: "cancelled" }],
    [ok, { status: "completed", conclusion: "failure" }],
    {},
    "success",
  ];
  for (const runs of cases) await refuses(world({ runs }), /Release run/);
  await refuses(world({ failing: ["gh run list"] }), /gh run list/);
});

test("an existing release for the tag, a draft or a published one, refuses and names it", async () => {
  const other_ = { tagName: "v0.18.0", isDraft: false, isLatest: true };
  for (const isDraft of [true, false]) {
    const w = world({ releases: [other_, { tagName: "v0.19.0", isDraft, isLatest: false }] });
    const done = await refuses(w, isDraft ? /draft.*delete/s : /already/);
    assert.ok(
      !done.calls.some((call) => call.startsWith("git show")),
      "the tag's files were read first",
    );
  }
  await refuses(world({ releases: "nonsense" as unknown as unknown[] }), /gh release list/);
  await refuses(
    world({
      releases: new Array(1000).fill({ tagName: "v0.0.1", isDraft: false, isLatest: false }),
    }),
    /1000/,
  );
});

test("the package's version must be the tag's, and its declaration must read", async () => {
  await refuses(world({ pkg: { version: "0.19.1" } }), /version/);
  await refuses(
    world({ pkg: { version: "0.19.0", pardner: { requires: "x" } } }),
    /requires|declaration/,
  );
  await refuses(
    world({ pkg: { version: "0.19.0", pardner: { requires: { app: { bot: "1.0.0" } } } } }),
    /requires|declaration/,
  );
  await refuses(world({ pkg: "not an object" }), /package.json/);
});

test("a minimum that the signed manifest cannot hold refuses before any worktree, naming the field", async () => {
  const pkg = (app: Record<string, string>) => ({
    version: "0.19.0",
    pardner: { requires: { app } },
  });
  // A pre-release reads in the declaration and is refused by the manifest's encoder: it is caught before the pack, not after.
  const bot = await refuses(world({ pkg: pkg({ bot: "0.18.0-rc.1" }) }), /bot minimum/);
  assert.match(bot.failure?.message ?? "", /0\.18\.0-rc\.1/);
  await refuses(world({ pkg: pkg({ bot: "0.18.0", relay: "0.17.0-1" }) }), /relay minimum/);
  // Nothing was asked of GitHub's releases before it: the declaration is read first.
  assert.ok(!bot.calls.some((call) => call.startsWith("git show v0.19.0:desktop")));
});

test("versionIsAbove compares x.y.z by number, and an equal or lower version is not above", () => {
  for (const [version, previous, above] of [
    ["0.19.0", "0.18.0", true],
    ["0.10.0", "0.9.0", true],
    ["1.0.0", "0.99.99", true],
    ["0.0.2", "0.0.1", true],
    ["0.19.0", "0.19.0", false],
    ["0.18.9", "0.19.0", false],
    ["0.9.0", "0.10.0", false],
    ["0.19.0", "1.0.0", false],
    ["0.19.1", "0.20.0", false],
  ] as const)
    assert.equal(versionIsAbove(version, previous), above, `${version} over ${previous}`);
});

test("a tag below the latest release refuses before any worktree, naming both; a higher one and a first release are fine", async () => {
  const latest = (tagName: string) => ({ tagName, isDraft: false, isLatest: true });
  for (const [tag, previous] of [
    ["v0.19.0", "v0.20.0"],
    ["v0.9.0", "v0.10.0"],
    ["v0.19.0", "v1.0.0"],
  ] as const) {
    const done = await refuses(
      world({
        version: tag.slice(1),
        pkg: { version: tag.slice(1) },
        releases: [latest(previous)],
        previous: [current.publicKey],
      }),
      /not above/,
    );
    assert.ok(done.failure?.message.includes(tag) && done.failure.message.includes(previous));
  }
  for (const previous of ["v0.18.0", "v0.9.9", "v0.0.1"]) {
    const done = await release(
      world({ releases: [latest(previous)], previous: [current.publicKey] }),
    );
    assert.equal(done.failure, undefined, done.failure?.message);
  }
  // No previous release: nothing to compare with.
  const first = await release(world());
  assert.equal(first.failure, undefined, first.failure?.message);
});

test("a latest release whose tag is not v<major>.<minor>.<patch> refuses before git reads it", async () => {
  for (const tagName of ["--output=x", "v0.18.0-rc.1", "v0.18", "main", "v0.18.0\n", "v0.18.0:x"]) {
    const done = await refuses(
      world({
        releases: [{ tagName, isDraft: false, isLatest: true }],
        previous: [current.publicKey],
      }),
      /latest release/,
    );
    assert.ok(
      !done.calls.some((call) => call.startsWith(`git show ${tagName}`)),
      JSON.stringify(tagName),
    );
  }
});

test("a tag with no key, with a key that is not P-256 or with more than two refuses", async () => {
  await refuses(world({ tagKeys: [] }), /no key/);
  await refuses(world({ tagKeys: ["AAAA"] }), /key/);
  await refuses(
    world({ tagKeys: [current.publicKey, next.publicKey, other.publicKey] }),
    /more than two/,
  );
  await refuses(world({ tagKeys: [current.publicKey, current.publicKey] }), /twice/);
});

test("a signing key the previous release lacks refuses; one it carries, in either place, is fine", async () => {
  const latest = { tagName: "v0.18.0", isDraft: false, isLatest: true };
  const releases = [latest];
  // R1 carried A and B; R3's first key C is carried by neither: the check that asked for any carried key let this through.
  await refuses(world({ releases, previous: [other.publicKey, next.publicKey] }), /does not carry/);
  // Only the tag's second key is carried: the script signs with the first key alone.
  await refuses(world({ releases, previous: [next.publicKey] }), /does not carry/);
  await refuses(world({ releases, previous: [] }), /does not carry|no key/);
  await refuses(world({ releases, previous: null }), /v0\.18\.0/);
  for (const previous of [[current.publicKey], [other.publicKey, current.publicKey]]) {
    const done = await release(world({ releases, previous }));
    assert.equal(done.failure, undefined, done.failure?.message);
  }
  // Published releases and none of them the latest: the script cannot tell which apps will update from.
  await refuses(
    world({ releases: [{ tagName: "v0.18.0", isDraft: false, isLatest: false }] }),
    /latest/,
  );
  // A draft of another version is not a release an app can update from.
  const done = await release(
    world({ releases: [{ tagName: "v0.18.9", isDraft: true, isLatest: false }] }),
  );
  assert.equal(done.failure, undefined, done.failure?.message);
});

test("a dirty tree refuses before the pack, and the worktree is removed", async () => {
  const done = await refuses(world({ dirty: " M package.json\n" }), /not clean/, false);
  assert.ok(!packed(done.calls));
  assert.ok(done.calls.some((call) => call.startsWith("git worktree remove")));
  assert.deepEqual(done.asked, []);
});

test("a worktree left from an earlier run refuses, and is not removed", async () => {
  const done = await refuses(world(), /exists/, true, undefined, true);
  assert.ok(existsSync(join(done.root, ".claude", "worktrees", "release-v0.19.0")));
});

test("a failed install, fetch, pack or check of the app ends the run with no write to GitHub, and the worktree goes", async () => {
  for (const failing of [
    "npm ci",
    "npm run electron:fetch",
    process.execPath,
    "/usr/bin/codesign",
    "/usr/bin/ditto",
  ]) {
    const done = await refuses(world({ failing: [failing] }), /./, false);
    assert.ok(
      done.calls.some((call) => call.startsWith("git worktree remove")),
      failing,
    );
    assert.deepEqual(done.asked, [], failing);
  }
});

test("an empty zip and one above 1 GiB are refused before the passphrase is asked", async () => {
  for (const zipBytes of [0, MAX_SIZE + 1]) {
    const done = await refuses(world({ zipBytes }), /1 GiB/, false);
    assert.deepEqual(done.asked, []);
  }
});

test("a wrong passphrase and a key that is not the tag's first key refuse before the draft", async () => {
  const noKey = await refuses(world({ passphrase: `${PASSPHRASE}x` }), /wrong passphrase/, false);
  assert.equal(noKey.asked.length, 1);
  assert.match(noKey.failure?.message ?? "", /signing key/);
  // `next` opens, but the tag's first key is `current`: only the first key signs.
  await refuses(world({ keyPath: next.path }), /first key/, false);
  await refuses(world({ keyPath: other.path }), /first key/, false);
});

test("a missing key file, a folder in its place and a stdin that is no terminal refuse before any worktree or command of git", async () => {
  for (const keyPath of [join(keyFolder, "missing.pem"), keyFolder]) {
    const done = await refuses(world({ keyPath }), /signing key/);
    assert.deepEqual(done.calls, [], keyPath);
  }
  const noTerminal = await refuses(world({ interactive: false }), /terminal/);
  assert.deepEqual(noTerminal.calls, []);
});

test("a prompt that fails keeps its own message, and is not called a wrong passphrase", async () => {
  const done = await refuses(world({ askFails: "cancelled" }), /cancelled/, false);
  assert.ok(!/wrong passphrase/.test(done.failure?.message ?? ""));
  assert.ok(done.calls.some((call) => call.startsWith("git worktree remove")));
});

test("a failed draft or upload ends before the publication, and says which draft to delete", async () => {
  for (const failing of ["gh release create", "gh release upload"]) {
    const done = await release(world({ failing: [failing] }));
    assert.ok(done.failure);
    assert.ok(!done.calls.some((call) => call.startsWith("gh release edit")), failing);
    if (failing === "gh release upload")
      assert.match(done.failure.message, /gh release delete v0\.19\.0/);
  }
  const done = await release(world({ failing: ["gh release edit"] }));
  assert.match(done.failure?.message ?? "", /gh release delete v0\.19\.0|publish/);
});

test("the key lines are read from a tag's file by their text, never by running it", () => {
  const a =
    "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE//8Mvs/6Mm7CT3WYr1oJY+rdwT1f90fwS/RU667+SQvP/drFCfgL1ucwJXradydHPvbmoNJumazn371QySZNrDEg==";
  assert.deepEqual(parseUpdateKeys(keysSource([])), []);
  assert.deepEqual(parseUpdateKeys(keysSource([a, current.publicKey])), [a, current.publicKey]);
  // One leading block comment, then the declaration; a `//` or `/*` inside a literal is part of the key; a trailing comma and no type are fine.
  const text = `/** the list: a * and a / and a /* inside */\nexport const UPDATE_KEYS: readonly string[] = [\n  "${a}",\n  "${current.publicKey}",\n];\n`;
  assert.deepEqual(parseUpdateKeys(text), [a, current.publicKey]);
  assert.deepEqual(parseUpdateKeys(`export const UPDATE_KEYS = ["${a}"]`), [a]);
  for (const bad of [
    "export const OTHER = [];",
    `export const UPDATE_KEYS: readonly string[] = [${JSON.stringify("a b")}];`,
    `export const UPDATE_KEYS: readonly string[] = [ "${a}" + "${a}" ];`,
    `export const UPDATE_KEYS: readonly string[] = [ ...MORE, "${a}" ];`,
    `export const UPDATE_KEYS: readonly string[] = [ \`${a}\` ];`,
    `export const UPDATE_KEYS: readonly string[] = load();`,
  ])
    assert.throws(() => parseUpdateKeys(bad), /UPDATE_KEYS|key/, bad);
});

test("a text that names UPDATE_KEYS twice, or whose list is not at the start of a line, is refused: a decoy is never read", async () => {
  const [a, b] = [current.publicKey, next.publicKey];
  const real = `export const UPDATE_KEYS: readonly string[] = [\n  "${b}",\n];\n`;
  const NOT_IMPORTED: Record<string, true> = {
    "an expression after the list, reverse": true,
    "an expression after the list, concat": true,
    "an elision": true,
    "two commas": true,
    "a suffix on the name": true,
    "a comment inside the list": true,
    "a second block comment first": true,
    "a single quote and an open comment": true,
    "a statement after the declaration": true,
  };
  const decoys: Record<string, string> = {
    "template literal": `const note = \`UPDATE_KEYS = ["${a}"]\`;\n${real}void note;\n`,
    "single quotes": `const note = 'UPDATE_KEYS = ["${a}"]';\n${real}void note;\n`,
    "template hiding the real list as a comment": `const a = \`/*\`;\nexport const UPDATE_KEYS: readonly string[] = ["${b}"];\nconst b = \`*/\`;\nexport const OTHER = 1; // UPDATE_KEYS\nvoid a; void b;\n`,
    "template hiding the real list, a decoy after it": `const a = \`/*\`;\n${real}const b = \`*/\nexport const UPDATE_KEYS = ["${a}"];\n\`;\nvoid a; void b;\n`,
    "the name in a comment": `// UPDATE_KEYS are the keys\n${real}`,
    "an escaped identifier beside a template decoy": `const note = \`\nexport const UPDATE_KEYS: readonly string[] = ["${a}"];\n\`;\nexport const UPDATE\\u005FKEYS: readonly string[] = ["${b}"];\nvoid note;\n`,
    "the list twice": `${real}${real}`,
    "the list inside a line": `const x = 1; export const UPDATE_KEYS: readonly string[] = ["${a}"];\n`,
    "an expression after the list, reverse": `export const UPDATE_KEYS: readonly string[] = ["${a}", "${b}"].reverse();\n`,
    "an expression after the list, concat": `export const UPDATE_KEYS: readonly string[] = ["${a}"].concat(["${b}"]);\n`,
    "an elision": `export const UPDATE_KEYS: readonly string[] = [,"${a}"];\n`,
    "two commas": `export const UPDATE_KEYS: readonly string[] = ["${a}",,"${b}"];\n`,
    "a suffix on the name": `export const UPDATE_KEYS$: readonly string[] = ["${a}"];\n`,
    "a comment inside the list": `export const UPDATE_KEYS: readonly string[] = [ /* x */ "${a}" ];\n`,
    "a second block comment first": `/* a */\n/* b */\n${real}`,
    "a single quote and an open comment": `const q = '"'; /* " ;\n${real}/* */\n`,
    "a statement after the declaration": `${real}export const OTHER = 1;\n`,
  };
  const folder = tempDirSync("pardner-keys-decoys-");
  let n = 0;
  for (const [name, source] of Object.entries(decoys)) {
    assert.throws(() => parseUpdateKeys(source), /UPDATE_KEYS/, name);
    // Each decoy that is a module of its own gives the app a list the old parser would have read differently.
    // The parser refuses these whatever an import makes of them (the proofs are in the ledger, F10 to F10c), so no import is tried.
    if (name === "the list twice" || name in NOT_IMPORTED) continue;
    const file = join(folder, `decoy-${n++}.ts`);
    writeFileSync(file, source);
    assert.ok(Array.isArray((await import(file)).UPDATE_KEYS), name);
  }
  // The same list alone is read.
  assert.deepEqual(parseUpdateKeys(real), [b]);
});

test("a long run of spaces that ends in a stray character is refused fast: no quadratic backtracking", () => {
  const spaces = " ".repeat(128 * 1024);
  for (const text of [
    `export const UPDATE_KEYS = ["AAAA"${spaces}x`,
    `export const UPDATE_KEYS = ["AAAA"]${spaces}x`,
  ]) {
    const started = performance.now();
    assert.throws(() => parseUpdateKeys(text), /UPDATE_KEYS/);
    // 7.7 s before the separators were folded into groups of their own, under 1 ms after: the bound sits far from both.
    assert.ok(performance.now() - started < 1000);
  }
});

test("the shipped file is read the way an import reads it", async () => {
  const shipped = await import("../../../desktop/main/update-keys.ts");
  const source = readFileSync(
    join(import.meta.dirname, "..", "..", "..", "desktop", "main", "update-keys.ts"),
    "utf8",
  );
  assert.deepEqual(parseUpdateKeys(source), [...shipped.UPDATE_KEYS]);
  // And a file of the same shape with keys in it.
  const folder = tempDirSync("pardner-keys-file-");
  const file = join(folder, "update-keys.ts");
  writeFileSync(file, keysSource([current.publicKey, next.publicKey]));
  const imported = await import(file);
  assert.deepEqual(parseUpdateKeys(keysSource([current.publicKey, next.publicKey])), [
    ...imported.UPDATE_KEYS,
  ]);
});
