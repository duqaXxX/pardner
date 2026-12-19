/**
 * `desktop/build/release-app.ts` (app release in CI design, sections 2, 3 and 7) against a runner of the test's own: no `gh`,
 * `git`, `ditto`, `plutil`, `codesign` or `security` runs, no GitHub is reached and no Keychain is read. The keys and their folder
 * are made here. Each refusal is a test, and each checks that nothing was written to GitHub and, where the design puts it before,
 * that the artifact was not downloaded, the attestation not checked and the passphrase not read. Every scenario also checks that
 * the passphrase is in no argument, no log line and no message.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, truncateSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { makeSigningKey } from "../../../desktop/build/app-signing-key.ts";
import {
  parseUpdateKeys,
  type ReleaseDeps,
  type Run,
  releaseApp,
  versionIsAbove,
  windowRecheck,
} from "../../../desktop/build/release-app.ts";
import { MAX_SIZE, openManifest } from "../../../desktop/main/app-manifest.ts";
import { RELEASE_IDENTIFIER } from "../../../desktop/main/app-updater.ts";
import { tempDirSync } from "../../support/temp.ts";

const PASSPHRASE = ["scratch", "passphrase", "of", "the", "test"].join("-");
const SHA = "a1".repeat(20);
const keyFolder = tempDirSync("pardner-test-release-keys-");
const current = makeSigningKey(keyFolder, "current", PASSPHRASE);
const next = makeSigningKey(keyFolder, "next", PASSPHRASE);
const other = makeSigningKey(keyFolder, "other", PASSPHRASE);

const keysSource = (keys: readonly string[]) =>
  `export const UPDATE_KEYS: readonly string[] = [\n${keys.map((key) => `  "${key}",\n`).join("")}];\n`;

interface World {
  version: string;
  onMain: number;
  /** What `gh run list` answers for the npm workflow, `release.yml`. */
  runs: unknown;
  /** What it answers for `release-app.yml`. */
  appRuns: unknown;
  releases: unknown[];
  pkg: unknown;
  tagKeys: readonly string[];
  /** The previous release's file: its keys, `null` for a tag without the file. */
  previous: readonly string[] | null;
  keyPath: string;
  /** What the Keychain item holds. */
  passphrase: string;
  windowOpen: boolean;
  /** The answers of the window recheck, in order; the last one repeats. */
  recheck: boolean[];
  arch: string;
  /** Commands (by their start) that end with code 1. */
  failing: string[];
  zipBytes: number;
  /** The files of the downloaded artifact, `undefined` for the one zip named by the version. */
  files: string[] | undefined;
  /** The top level of the unzipped bundle folder. */
  entries: string[];
  identifier: string;
  bundleVersion: string;
}

const world = (over: Partial<World> = {}): World => ({
  version: "0.19.0",
  onMain: 0,
  runs: [{ status: "completed", conclusion: "success" }],
  appRuns: [{ databaseId: 4242, status: "completed", conclusion: "success" }],
  releases: [],
  pkg: { version: "0.19.0", pardner: { requires: { app: { bot: "0.18.0", relay: "0.17.0" } } } },
  tagKeys: [current.publicKey, next.publicKey],
  previous: null,
  keyPath: current.path,
  passphrase: PASSPHRASE,
  windowOpen: true,
  recheck: [true],
  arch: "arm64",
  failing: [],
  zipBytes: 4096,
  files: undefined,
  entries: ["Pardner.app"],
  identifier: RELEASE_IDENTIFIER,
  bundleVersion: "0.19.0",
  ...over,
});

/** Runs `releaseApp` on `w`; returns what was called, whether it threw, and the folders the fake made. */
async function release(w: World, tag = `v${w.version}`) {
  const root = tempDirSync("pardner-test-release-root-");
  const calls: string[] = [];
  const argvs: string[][] = [];
  const files = new Map<string, Buffer>();
  const logs: string[] = [];
  const folders: string[] = [];
  let rechecks = 0;
  const reply = (stdout = "", code = 0) => ({
    code,
    stdout,
    stderr: code === 0 ? "" : "fake failure",
  });
  const run: Run = (file, args) => {
    const line = [file, ...args].join(" ");
    calls.push(line);
    argvs.push([file, ...args]);
    if (w.failing.some((start) => line.startsWith(start))) return reply("", 1);
    if (line.startsWith("git rev-parse")) return reply(`${SHA}\n`);
    if (line.startsWith("git fetch")) return reply();
    if (line.startsWith("git merge-base")) return reply("", w.onMain);
    if (line.startsWith("gh run list"))
      return reply(
        JSON.stringify(line.includes("--workflow release-app.yml") ? w.appRuns : w.runs),
      );
    if (line.startsWith("gh release list")) return reply(JSON.stringify(w.releases));
    if (line === `git show ${tag}:package.json`) return reply(JSON.stringify(w.pkg));
    if (line === `git show ${tag}:desktop/main/update-keys.ts`) return reply(keysSource(w.tagKeys));
    const previous = w.releases.map((r) => (r as { tagName: string }).tagName);
    if (line.startsWith("git show ") && previous.some((p) => line.startsWith(`git show ${p}:`)))
      return w.previous === null ? reply("", 128) : reply(keysSource(w.previous));
    if (line.startsWith("gh run download")) {
      const folder = args[args.indexOf("--dir") + 1] as string;
      folders.push(folder);
      for (const name of w.files ?? [`Pardner-${w.version}-arm64.zip`]) {
        const file = join(folder, name);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, "");
        truncateSync(file, w.zipBytes);
      }
      return reply();
    }
    if (line.startsWith("/usr/bin/ditto")) {
      const dest = args.at(-1) as string;
      folders.push(dest);
      for (const entry of w.entries) mkdirSync(join(dest, entry), { recursive: true });
      return reply();
    }
    if (line.startsWith("/usr/bin/plutil"))
      return reply(`${args[1] === "CFBundleIdentifier" ? w.identifier : w.bundleVersion}\n`);
    if (line.startsWith("/usr/bin/security")) return reply(`${w.passphrase}\n`);
    if (line.startsWith("gh release upload")) {
      for (const path of args.filter((arg) => arg.startsWith("/")))
        files.set(path.split("/").at(-1) as string, readFileSync(path));
      return reply();
    }
    return reply();
  };
  const deps: ReleaseDeps = {
    run,
    root,
    keyPath: w.keyPath,
    windowOpen: w.windowOpen,
    windowStillOpen: () => {
      const answer = w.recheck[Math.min(rechecks, w.recheck.length - 1)] as boolean;
      rechecks += 1;
      return answer;
    },
    platform: "darwin",
    arch: w.arch,
    log: (line) => logs.push(line),
  };
  let failure: Error | undefined;
  try {
    await releaseApp(tag, deps);
  } catch (error) {
    failure = error as Error;
  }
  // The passphrase is read from the Keychain and used; it is in no argument, no log line and no message, in any scenario.
  for (const secret of [PASSPHRASE, w.passphrase].filter((text) => text !== ""))
    for (const text of [...calls, ...logs, failure?.message ?? ""])
      assert.ok(!text.includes(secret), "the passphrase leaked");
  // Every scratch folder the run made is gone, whatever happened.
  for (const folder of folders) assert.equal(existsSync(folder), false, folder);
  return { calls, argvs, files, logs, failure, root, rechecks, folders };
}

const writes = (calls: string[]) =>
  calls.filter((call) => /^gh release (create|upload|edit|delete)/.test(call));
const started = (calls: string[], what: string) => calls.some((call) => call.startsWith(what));
/** What a refusal before the zip is trusted must not have run. */
const TRUSTED = ["gh run download", "gh attestation", "/usr/bin/ditto", "/usr/bin/security"];

/** A refusal: it threw what `message` says and wrote nothing to GitHub; when `early`, it also downloaded, verified and read nothing. */
async function refuses(w: World, message: RegExp, early = true, tag?: string) {
  const done = await release(w, tag);
  assert.ok(done.failure, "the script went on");
  assert.match(done.failure.message, message);
  assert.deepEqual(writes(done.calls), []);
  assert.equal(done.rechecks === 0 || !early, true, "the window was asked again");
  if (early) for (const what of TRUSTED) assert.ok(!started(done.calls, what), what);
  return done;
}

/** A refusal after the artifact came: nothing was signed, so the passphrase was not read and nothing was published. */
async function refusesUntrusted(w: World, message: RegExp, notRun: string[]) {
  const done = await refuses(w, message, false);
  for (const what of ["/usr/bin/security", ...notRun]) assert.ok(!started(done.calls, what), what);
  assert.equal(done.rechecks, 0);
  return done;
}

test("a release: checks, download, attestation, bundle, signature; the draft is made, filled and published last", async () => {
  const w = world();
  const done = await release(w);
  assert.equal(done.failure, undefined, done.failure?.message);
  const calls = done.calls;
  const at = (start: string) => calls.findIndex((call) => call.startsWith(start));
  const order = [
    "git rev-parse",
    "git merge-base",
    "gh run list --workflow release.yml",
    "gh release list",
    "gh run list --workflow release-app.yml",
    "gh run download",
    "gh attestation verify",
    "/usr/bin/ditto -x -k",
    "/usr/bin/plutil",
    "/usr/bin/codesign",
    "/usr/bin/security",
    "gh release create",
    "gh release upload",
    "gh release edit",
  ];
  const places = order.map(at);
  assert.ok(
    places.every((place, index) => place >= 0 && place > (places[index - 1] ?? -1)),
    `the steps ran out of order: ${places}`,
  );
  assert.equal(
    at("gh release edit"),
    calls.findLastIndex((call) => call.startsWith("gh ")),
    "publishing is the last gh call",
  );
  assert.equal(at("gh release edit"), calls.length - 1, "nothing runs after the publication");
  assert.equal(calls.filter((call) => call.startsWith("gh release edit")).length, 1);
  assert.match(calls[at("gh release create")] as string, /--draft/);
  assert.match(calls[at("gh release edit")] as string, /--draft=false --latest/);
  // The publication carries the draft's own title: a `gh` wrapper that reads the text a command publishes refuses an edit with none.
  const titleOf = (head: string) => {
    const argv = done.argvs.find((each) => each.slice(0, 3).join(" ") === head);
    const at = argv?.indexOf("--title") ?? -1;
    return at < 0 ? undefined : argv?.[at + 1];
  };
  assert.equal(titleOf("gh release create"), `v${w.version}`);
  assert.equal(titleOf("gh release edit"), `v${w.version}`);
  // The download is named by the run and the tag, into a folder under the temp directory.
  const download = done.argvs.find((argv) => argv.slice(0, 3).join(" ") === "gh run download");
  assert.deepEqual(download?.slice(0, 6), [
    "gh",
    "run",
    "download",
    "4242",
    "--name",
    "pardner-app-v0.19.0",
  ]);
  // The Keychain is read by `security`, with the item named and nothing else: no account, no value in an argument.
  assert.deepEqual(
    done.argvs.find((argv) => argv[0] === "/usr/bin/security"),
    ["/usr/bin/security", "find-generic-password", "-s", "pardner-release-passphrase", "-w"],
  );
  // The gh calls name the repository.
  assert.ok(
    calls
      .filter((call) => call.startsWith("gh "))
      .every((call) => call.includes("--repo duqaXxX/pardner")),
  );
  // The window was asked again twice: before the draft, and before the publication.
  assert.equal(done.rechecks, 2);
  // What was uploaded: the zip under the script's own name, and a manifest the app's own function opens under the tag's keys.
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
});

// R7 of the design's ledger: a fake that answers 0 to any `attestation verify` stays green when a flag is dropped. This one pins
// the whole argument list, so each of the five flags (and the zip's place, and the values) turns it red.
test("the attestation check is made with exactly these arguments: the repository, the workflow, the tag, its commit, no self-hosted runner", async () => {
  const done = await release(world());
  assert.equal(done.failure, undefined, done.failure?.message);
  const verify = done.argvs.filter(
    (argv) => argv.slice(0, 3).join(" ") === "gh attestation verify",
  );
  assert.equal(verify.length, 1);
  const zip = (verify[0] as string[])[3] as string;
  assert.match(zip, /\/Pardner-0\.19\.0-arm64\.zip$/);
  assert.deepEqual(verify[0], [
    "gh",
    "attestation",
    "verify",
    zip,
    "--repo",
    "duqaXxX/pardner",
    "--signer-workflow",
    "duqaXxX/pardner/.github/workflows/release-app.yml",
    "--source-ref",
    "refs/tags/v0.19.0",
    "--source-digest",
    SHA,
    "--deny-self-hosted-runners",
  ]);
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

test("a minimum that the signed manifest cannot hold refuses before the download, naming the field", async () => {
  const pkg = (app: Record<string, string>) => ({
    version: "0.19.0",
    pardner: { requires: { app } },
  });
  // A pre-release reads in the declaration and is refused by the manifest's encoder: it is caught before the download, not after.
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

test("a tag below the latest release refuses before the download, naming both; a higher one and a first release are fine", async () => {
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

test("a missing key file and a folder in its place refuse before any command", async () => {
  for (const keyPath of [join(keyFolder, "missing.pem"), keyFolder]) {
    const done = await refuses(world({ keyPath }), /signing key/);
    assert.deepEqual(done.calls, [], keyPath);
  }
});

test("the Release app run must be one, completed and a success, with a readable id; else nothing is downloaded", async () => {
  const ok = { databaseId: 4242, status: "completed", conclusion: "success" };
  const cases: unknown[] = [
    [],
    [{ ...ok, conclusion: "failure" }],
    [{ ...ok, status: "in_progress", conclusion: "" }],
    [{ ...ok, conclusion: "cancelled" }],
    [ok, { ...ok, databaseId: 4243 }],
    [ok, { ...ok, conclusion: "failure" }],
    [{ status: "completed", conclusion: "success" }],
    [{ ...ok, databaseId: "4242" }],
    [{ ...ok, databaseId: 0 }],
    [{ ...ok, databaseId: 1.5 }],
    {},
    "success",
  ];
  for (const appRuns of cases) await refuses(world({ appRuns }), /Release app run|readable id/);
  await refuses(world({ failing: ["gh run list --workflow release-app.yml"] }), /gh run list/);
});

test("an artifact that does not download, or is not exactly the one zip, refuses before the attestation", async () => {
  const zip = "Pardner-0.19.0-arm64.zip";
  await refusesUntrusted(world({ failing: ["gh run download"] }), /gh run download/, [
    "gh attestation",
    "/usr/bin/ditto",
  ]);
  for (const files of [
    [],
    [zip, "Pardner-0.19.0-arm64-copy.zip"],
    [zip, "notes.txt"],
    ["Pardner-0.19.1-arm64.zip"],
    ["Pardner-0.19.0-x64.zip"],
    [`${zip}.txt`],
  ])
    await refusesUntrusted(world({ files }), /exactly one file/, [
      "gh attestation",
      "/usr/bin/ditto",
    ]);
  // A folder level that gh may add is no reason to refuse: the one file is still the one file.
  const nested = await release(world({ files: [`pardner-app-v0.19.0/${zip}`] }));
  assert.equal(nested.failure, undefined, nested.failure?.message);
});

test("an empty zip and one above 1 GiB are refused before the attestation and the passphrase", async () => {
  for (const zipBytes of [0, MAX_SIZE + 1])
    await refusesUntrusted(world({ zipBytes }), /1 GiB/, ["gh attestation", "/usr/bin/ditto"]);
  // The limits themselves are in.
  const one = await release(world({ zipBytes: 1 }));
  assert.equal(one.failure, undefined, one.failure?.message);
});

test("a failed attestation stops the release before the zip is opened, the key read or anything written", async () => {
  const done = await refusesUntrusted(
    world({ failing: ["gh attestation verify"] }),
    /gh attestation verify/,
    ["/usr/bin/ditto", "/usr/bin/codesign"],
  );
  assert.ok(started(done.calls, "gh attestation verify"));
});

test("a bundle that is not the app's, in identifier, version, signature or shape, stops the release before the key is read", async () => {
  const cases: [Partial<World>, RegExp][] = [
    [{ identifier: "io.github.duqaxxx.pardner.desktop.dev" }, /identifier/],
    [{ identifier: "" }, /identifier/],
    [{ bundleVersion: "0.19.1" }, /version/],
    [{ bundleVersion: "0.19.0-rc.1" }, /version/],
    [{ failing: ["/usr/bin/codesign"] }, /codesign/],
    [{ failing: ["/usr/bin/plutil"] }, /plutil/],
    [{ failing: ["/usr/bin/ditto"] }, /ditto/],
    [{ entries: [] }, /alone/],
    [{ entries: ["Other.app"] }, /alone/],
    [{ entries: ["Pardner.app", "extra"] }, /alone/],
  ];
  for (const [over, message] of cases)
    await refusesUntrusted(world(over), message, [
      ...(over.failing?.[0] === "/usr/bin/ditto" ? ["/usr/bin/plutil"] : []),
    ]);
});

test("a Keychain that cannot be read, an empty item, a wrong passphrase and a key that is not the tag's first refuse before the draft", async () => {
  const noRead = await refuses(world({ failing: ["/usr/bin/security"] }), /Keychain/, false);
  assert.ok(started(noRead.calls, "/usr/bin/security"));
  assert.match(noRead.failure?.message ?? "", /exited 1/);
  await refuses(world({ passphrase: "" }), /Keychain/, false);
  const wrong = await refuses(world({ passphrase: `${PASSPHRASE}x` }), /wrong passphrase/, false);
  assert.match(wrong.failure?.message ?? "", /signing key/);
  // `next` opens, but the tag's first key is `current`: only the first key signs.
  await refuses(world({ keyPath: next.path }), /first key/, false);
  await refuses(world({ keyPath: other.path }), /first key/, false);
  for (const done of [noRead, wrong]) assert.equal(done.rechecks, 0);
});

test("a window that closed before the draft makes no release and no upload; one that closed after it publishes nothing", async () => {
  const before = await release(world({ recheck: [false] }));
  assert.match(before.failure?.message ?? "", /window closed before the draft/);
  assert.deepEqual(writes(before.calls), []);
  assert.equal(before.rechecks, 1);
  // The second look is right before the publishing call: the draft exists, so the message names it, and no `edit` ran.
  const after = await release(world({ recheck: [true, false] }));
  assert.match(after.failure?.message ?? "", /window closed while the draft was filled/);
  assert.match(after.failure?.message ?? "", /gh release delete v0\.19\.0/);
  assert.equal(after.rechecks, 2);
  assert.ok(started(after.calls, "gh release upload"));
  assert.ok(!started(after.calls, "gh release edit"));
  // The look is between the last upload and the publication, nowhere else.
  const gh = after.calls.filter((call) => call.startsWith("gh "));
  assert.match(gh.at(-1) as string, /^gh release upload/);
});

test("the window recheck runs the wrapper's program, reads its exit, and says so when none is named", () => {
  const seen: string[][] = [];
  const answering =
    (code: number): Run =>
    (file, args) => {
      seen.push([file, ...args]);
      return { code, stdout: "", stderr: "" };
    };
  assert.equal(windowRecheck("/wrapper/check", answering(0))(), true);
  assert.equal(windowRecheck("/wrapper/check", answering(1))(), false);
  assert.deepEqual(seen, [["/wrapper/check"], ["/wrapper/check"]]);
  for (const none of [undefined, ""])
    assert.throws(
      () => windowRecheck(none, answering(0))(),
      /PARDNER_RELEASE_WINDOW_CHECK/,
      "a missing program is not read as a closed window",
    );
});

test("a failed draft, upload or publication ends the run and says which draft to delete", async () => {
  for (const failing of ["gh release create", "gh release upload"]) {
    const done = await release(world({ failing: [failing] }));
    assert.ok(done.failure);
    assert.ok(!done.calls.some((call) => call.startsWith("gh release edit")), failing);
    assert.match(done.failure.message, /gh release delete v0\.19\.0/);
  }
  const done = await release(world({ failing: ["gh release edit"] }));
  assert.match(done.failure?.message ?? "", /gh release delete v0\.19\.0/);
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
  const folder = tempDirSync("pardner-test-keys-decoys-");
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
  const folder = tempDirSync("pardner-test-keys-file-");
  const file = join(folder, "update-keys.ts");
  writeFileSync(file, keysSource([current.publicKey, next.publicKey]));
  const imported = await import(file);
  assert.deepEqual(parseUpdateKeys(keysSource([current.publicKey, next.publicKey])), [
    ...imported.UPDATE_KEYS,
  ]);
});
