/**
 * `desktop/build/release-ios.ts` (iPhone release design, points 3 and 4) against stand-ins of its own: no `gh`, `ditto`,
 * `plutil`, `codesign`, `security`, `xcodebuild` or `altool` runs, neither GitHub nor Apple is reached and no Keychain is read.
 * The API key is made here and its identifiers are made up. Every scenario also checks that the key is in no argument, no log
 * line and no message, and that the folders the script made are gone, whatever happened.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, verify } from "node:crypto";
import { EventEmitter } from "node:events";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { constants } from "node:os";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import {
  IOS_KEYCHAIN_ITEM,
  type IosDeps,
  iosEntitlements,
  type RunWithin,
  releaseIos,
  runWithin,
  storeApiKey,
} from "../../../desktop/build/release-ios.ts";
import type { Run } from "../../../desktop/build/release-tools.ts";
import { alive } from "../../support/processes.ts";
import { answer, started } from "../../support/release-calls.ts";
import { standIn } from "../../support/stand-ins.ts";
import { tempDirSync } from "../../support/temp.ts";
import { waitFor } from "../window/wait.ts";

const SHA = "a1".repeat(20);
const IDS = {
  TEAM_ID: "TEAMFAKE01",
  KEY_ID: "KEYFAKE001",
  ISSUER_ID: "00000000-0000-0000-0000-000000000000",
  APPLE_ID: "1234567890",
  PROFILE_NAME: "Pardner <test> & Store",
  NOTIFICATIONS_PROFILE_NAME: "Pardner <test> & Notifications",
};
const BUNDLE = "io.github.duqaxxx.pardner.ios";
const EXTENSION = `${BUNDLE}.notifications`;
const APPEX = "PardnerNotifications.appex";
const GROUPS = { "com.apple.security.application-groups": ["group.io.github.duqaxxx.pardner"] };

const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const PEM = pair.privateKey.export({ type: "pkcs8", format: "pem" }) as string;
const STORED = Buffer.from(PEM).toString("base64");
/** Text that would give the key away, in any form. */
const SECRETS = [STORED, PEM.split("\n")[1] as string];

/** What the profile of a bundle gives its signature. */
const profileEntitlements = (identifier: string) => ({
  "application-identifier": `${IDS.TEAM_ID}.${identifier}`,
  "beta-reports-active": true,
  "com.apple.developer.team-identifier": IDS.TEAM_ID,
  "get-task-allow": false,
});
const ENTITLEMENTS = {
  ...profileEntitlements(BUNDLE),
  "aps-environment": "production",
  ...GROUPS,
};
const EXTENSION_ENTITLEMENTS = { ...profileEntitlements(EXTENSION), ...GROUPS };
const without = (entitlements: object, gone: string) =>
  Object.fromEntries(Object.entries(entitlements).filter(([name]) => name !== gone));

/** An answer of Apple's for one build in `state`. */
const builds = (...states: string[]) => ({
  data: states.map((processingState) => ({
    type: "builds",
    id: "build-id",
    attributes: { processingState, version: "1" },
  })),
});

interface Bundle {
  identifier: string;
  version: string;
  build: string;
}

interface World {
  version: string;
  /** The names and values of `ids.env`; `null` for no folder, `"empty"` for a folder without the file. */
  ids: Record<string, string> | null | "empty";
  windowOpen: boolean;
  /** The answers of the window recheck. */
  stillOpen: boolean;
  /** What `gh run list` answers while the script waits, in order; the last one repeats. */
  runs: unknown[][];
  /** Apple's answers, in order; the last one repeats. An `Error` is a request that did not go through. */
  apple: ({ status?: number; body: unknown } | Error)[];
  /** What the Keychain item holds, and the exit code of its reading. */
  stored: string;
  securityExit: number;
  files: string[] | undefined;
  holds: string;
  archive: Bundle;
  ipa: Bundle;
  /** The apps in the IPA's `Payload`. */
  payload: string[];
  team: string;
  entitlements: Record<string, unknown> | null;
  /** The extensions in the IPA's `PlugIns`, and what the one that should be there holds. */
  plugins: string[];
  extension: Bundle;
  extensionTeam: string;
  extensionEntitlements: Record<string, unknown> | null;
  /** Commands (by their start) that end with code 1. */
  failing: string[];
  export: { code: number; output: string; timedOut: boolean; ipas: string[] };
  upload: { code: number; output: string; timedOut: boolean };
  artifacts: string;
  /** A signal the script gets while the upload runs. */
  interrupt: NodeJS.Signals | undefined;
  /** Folders an earlier run left in the temporary folder, each with a key in it. */
  left: string[];
  /** How long ago those were made. */
  leftHours: number;
  /** No program is named to check the window again. */
  noRecheck: boolean;
}

const run1 = {
  databaseId: 4242,
  status: "completed",
  conclusion: "success",
  attempt: 1,
  url: "https://example.test/ios",
};

const bundle = (version: string, build = "1"): Bundle => ({ identifier: BUNDLE, version, build });

const world = (over: Partial<World> = {}): World => ({
  version: "0.23.0",
  ids: IDS,
  windowOpen: true,
  stillOpen: true,
  runs: [[run1]],
  apple: [{ body: builds() }],
  stored: STORED,
  securityExit: 0,
  files: undefined,
  holds: "Pardner.xcarchive",
  archive: bundle("0.23.0"),
  ipa: bundle("0.23.0"),
  payload: ["Pardner.app"],
  team: IDS.TEAM_ID,
  entitlements: ENTITLEMENTS,
  plugins: [APPEX],
  extension: { identifier: EXTENSION, version: "0.23.0", build: "1" },
  extensionTeam: IDS.TEAM_ID,
  extensionEntitlements: EXTENSION_ENTITLEMENTS,
  failing: [],
  export: { code: 0, output: "** EXPORT SUCCEEDED **", timedOut: false, ipas: ["Pardner.ipa"] },
  upload: { code: 0, output: "\t= PROCESSINGSTATE: VALID\n", timedOut: false },
  artifacts: "777\n",
  interrupt: undefined,
  left: [],
  leftHours: 0,
  noRecheck: false,
  ...over,
});

const infoPlist = (path: string, of: Bundle) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(of));
};

const STOPS = ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT", "SIGALRM"] as const;

/** Runs `releaseIos` on `w`; returns what was called, what Apple was asked and whether it threw. */
async function release(w: World, tag = `v${w.version}`, sha = SHA) {
  const home = tempDirSync("pardner-test-release-ios-");
  const folder = join(home, "pardner-release-ios");
  if (w.ids !== null) {
    mkdirSync(folder);
    if (w.ids !== "empty")
      writeFileSync(
        join(folder, "ids.env"),
        Object.entries(w.ids)
          .map(([name, value]) => `${name}="${value}"\n`)
          .join(""),
      );
  }
  // The script's temporary folders go into one of the test's own, never the machine's.
  const temp = join(home, "temp");
  mkdirSync(temp);
  for (const name of w.left) {
    mkdirSync(join(temp, name));
    writeFileSync(join(temp, name, `AuthKey_${IDS.KEY_ID}.p8`), "left behind");
    const made = new Date(Date.now() - w.leftHours * 3_600_000);
    utimesSync(join(temp, name), made, made);
  }
  const calls: string[] = [];
  const argvs: string[][] = [];
  const logs: string[] = [];
  const made: string[] = [];
  const requests: { url: string; authorization: string }[] = [];
  const sleeps: number[] = [];
  const exits: number[] = [];
  const signals = new EventEmitter();
  let exportOptions = "";
  /** The ad hoc signatures made in the archive, in order: what was signed, from where in the app, and the entitlements' file. */
  const signed: { at: string; entitlements: string }[] = [];
  const key = { seen: 0, text: "", mode: 0, folderMode: 0, path: "", goneAtSignal: false };
  let aborted = false;
  let runLists = 0;
  let asked = 0;
  const run: Run = (file, args) => {
    const line = [file, ...args].join(" ");
    calls.push(line);
    argvs.push([file, ...args]);
    // The key is a file for the upload alone: nothing after it runs while it is there.
    if (key.path !== "") assert.equal(existsSync(key.path), false, `the key is there at ${line}`);
    if (w.failing.some((start) => line.startsWith(start))) return answer("", 1);
    if (line.startsWith("gh run list")) {
      const listed = w.runs[Math.min(runLists, w.runs.length - 1)];
      runLists += 1;
      return answer(JSON.stringify(listed));
    }
    if (line.startsWith("gh run download")) {
      const into = args[args.indexOf("--dir") + 1] as string;
      made.push(into);
      for (const name of w.files ?? [`Pardner-${w.version}-ios.xcarchive.zip`]) {
        mkdirSync(into, { recursive: true });
        writeFileSync(join(into, name), "zip");
      }
      return answer();
    }
    if (line.startsWith("/usr/bin/ditto")) {
      const [, , source, into] = args as [string, string, string, string];
      made.push(into);
      if (source.endsWith(".ipa")) {
        for (const app of w.payload) {
          infoPlist(join(into, "Payload", app, "Info.plist"), w.ipa);
          for (const plugin of w.plugins)
            infoPlist(join(into, "Payload", app, "PlugIns", plugin, "Info.plist"), w.extension);
        }
      } else
        infoPlist(
          join(into, w.holds, "Products", "Applications", "Pardner.app", "Info.plist"),
          w.archive,
        );
      return answer();
    }
    // The entitlements files of the released commit are this checkout's.
    if (line.startsWith("git show ")) {
      const [sha, path = ""] = (args[1] as string).split(":");
      assert.match(sha as string, /^[0-9a-f]{40}$/);
      return answer(readFileSync(join(import.meta.dirname, "..", "..", "..", path), "utf8"));
    }
    if (line.startsWith("/usr/bin/plutil -extract")) {
      const held = JSON.parse(readFileSync(args.at(-1) as string, "utf8")) as Bundle;
      const value = {
        CFBundleIdentifier: held.identifier,
        CFBundleShortVersionString: held.version,
        CFBundleVersion: held.build,
      }[args[1] as string];
      return answer(`${value}\n`);
    }
    // No rewrite: the plists and the entitlements stay as they were written.
    if (line.startsWith("/usr/bin/plutil -convert xml1")) return answer();
    if (line.startsWith("/usr/bin/plutil -convert"))
      return answer(readFileSync(args.at(-1) as string, "utf8"));
    const ofExtension = (args.at(-1) ?? "").endsWith(".appex");
    if (line.startsWith("/usr/bin/codesign --force")) {
      const [, target = ""] = (args.at(-1) as string).split("/Pardner.xcarchive/");
      signed.push({ at: target, entitlements: readFileSync(args.at(-2) as string, "utf8") });
      return answer();
    }
    if (line.startsWith("/usr/bin/codesign -d --verbose=2"))
      return answer("", 0, `TeamIdentifier=${ofExtension ? w.extensionTeam : w.team}\n`);
    if (line.startsWith("/usr/bin/codesign -d --entitlements")) {
      const held = ofExtension ? w.extensionEntitlements : w.entitlements;
      if (held !== null) writeFileSync(args[2] as string, JSON.stringify(held));
      return answer();
    }
    if (line.startsWith("/usr/bin/security")) return answer(`${w.stored}\n`, w.securityExit);
    if (line.startsWith("gh api repos/duqaXxX/pardner/actions/artifacts?"))
      return answer(w.artifacts);
    return answer();
  };
  const within: RunWithin = async (file, args, options) => {
    const line = [file, ...args].join(" ");
    calls.push(line);
    argvs.push([file, ...args]);
    if (file === "/usr/bin/xcodebuild") {
      exportOptions = readFileSync(args.at(-1) as string, "utf8");
      const into = args[args.indexOf("-exportPath") + 1] as string;
      made.push(into);
      mkdirSync(into, { recursive: true });
      for (const name of w.export.ipas) writeFileSync(join(into, name), "ipa");
      return w.export;
    }
    const path = args[args.indexOf("--p8-file-path") + 1] as string;
    key.seen += 1;
    key.path = path;
    key.text = readFileSync(path, "utf8");
    key.mode = statSync(path).mode & 0o777;
    key.folderMode = statSync(dirname(path)).mode & 0o777;
    made.push(dirname(path));
    if (w.interrupt !== undefined) {
      options.signal.addEventListener("abort", () => {
        aborted = true;
      });
      signals.emit(w.interrupt, w.interrupt);
      key.goneAtSignal = !existsSync(path) && made.every((at) => !existsSync(at));
    }
    return w.upload;
  };
  const deps: IosDeps = {
    run,
    within,
    fetch: async (url, init) => {
      const said = w.apple[Math.min(asked, w.apple.length - 1)] as World["apple"][number];
      asked += 1;
      requests.push({
        url: String(url),
        authorization: new Headers(init?.headers).get("authorization") ?? "",
      });
      calls.push("apple");
      if (said instanceof Error) throw said;
      const body = typeof said.body === "string" ? said.body : JSON.stringify(said.body);
      return new Response(body, { status: said.status ?? 200 });
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    root: home,
    folder,
    temp,
    windowOpen: w.windowOpen,
    windowStillOpen: () => {
      if (w.noRecheck) throw new Error("no program checks the publish window again");
      return w.stillOpen;
    },
    signals,
    exit: (code) => {
      exits.push(code);
    },
    log: (line) => logs.push(line),
  };
  let failure: Error | undefined;
  try {
    await releaseIos(tag, sha, deps);
  } catch (error) {
    failure = error as Error;
  }
  for (const secret of SECRETS)
    for (const text of [...calls, ...logs, failure?.message ?? ""])
      assert.ok(!text.includes(secret), "the API key leaked");
  for (const at of made) assert.equal(existsSync(at), false, at);
  for (const name of STOPS)
    assert.equal(signals.listenerCount(name), 0, `a ${name} listener was left`);
  return {
    calls,
    argvs,
    logs,
    requests,
    sleeps,
    exits,
    failure,
    exportOptions,
    signed,
    key,
    aborted: () => aborted,
    folder,
    temp,
    /** What is in the temporary folder once the script has ended. */
    remains: readdirSync(temp).sort(),
  };
}

const EXPORT = "/usr/bin/xcodebuild";
const UPLOAD = "/usr/bin/xcrun altool";
const DOWNLOAD = "gh run download";
const DELETE = "gh api -X DELETE";

/** The cases of a table of worlds that stop, each with its reason. */
const cases = (table: [Partial<World>, RegExp][]) => table;

/** A release that stopped: it threw what `message` says, and `notRun` never started. */
async function refuses(w: World, message: RegExp, notRun: string[] = [EXPORT, UPLOAD, DELETE]) {
  const done = await release(w);
  assert.ok(done.failure, "the script went on");
  assert.match(done.failure.message, message);
  for (const what of notRun) assert.ok(!started(done.calls, what), what);
  return done;
}

test("with no folder of identifiers the iPhone app is not released, and nothing runs", async () => {
  const done = await release(world({ ids: null }));
  assert.equal(done.failure, undefined);
  assert.deepEqual(done.calls, []);
  assert.match(done.logs.join("\n"), /iPhone app of v0\.23\.0 was not released: there is no /);
});

test("a folder that does not hold every identifier stops, naming them, before anything runs", async () => {
  const without = await refuses(world({ ids: "empty" }), /ids\.env/);
  assert.deepEqual(without.calls, []);
  for (const name of Object.keys(IDS)) {
    const ids: Record<string, string> = { ...IDS, [name]: "" };
    const done = await refuses(world({ ids }), new RegExp(`lacks ${name}`));
    assert.deepEqual(done.calls, []);
  }
  await refuses(world({ ids: { ...IDS, KEY_ID: "../key" } }), /KEY_ID/);
});

test("a closed window, a tag or a commit of another form stop before anything runs", async () => {
  const closed = await refuses(world({ windowOpen: false }), /publish window/);
  assert.deepEqual(closed.calls, []);
  for (const [tag, sha] of [
    ["0.23.0", SHA],
    ["v0.23.0-rc.1", SHA],
    ["v0.23.0", "HEAD"],
    ["v0.23.0", SHA.slice(1)],
  ] as const) {
    const done = await release(world(), tag, sha);
    assert.ok(done.failure, `${tag} ${sha}`);
    assert.deepEqual(done.calls, []);
  }
});

test("a build Apple does not have is downloaded, verified, exported, checked, uploaded and its artifact deleted", async () => {
  const done = await release(world());
  assert.equal(done.failure, undefined);
  const [waiting, security] = done.argvs;
  assert.deepEqual(waiting, [
    "gh",
    "run",
    "list",
    "--workflow",
    "release-ios.yml",
    "--commit",
    SHA,
    "--json",
    "databaseId,status,conclusion,attempt,url",
    "--repo",
    "duqaXxX/pardner",
  ]);
  assert.deepEqual(security, [
    "/usr/bin/security",
    "find-generic-password",
    "-s",
    IOS_KEYCHAIN_ITEM,
    "-w",
  ]);
  assert.equal(IOS_KEYCHAIN_ITEM, "pardner-release-ios-key");
  // After the two, Apple is asked, then the artifact of the run is fetched.
  assert.equal(done.calls[2], "apple");
  const zip = done.argvs.find((argv) => argv[1] === "attestation")?.[3] as string;
  assert.ok(zip.endsWith("/download/Pardner-0.23.0-ios.xcarchive.zip"));
  assert.deepEqual(
    done.argvs.find((argv) => argv[1] === "attestation"),
    [
      "gh",
      "attestation",
      "verify",
      zip,
      "--repo",
      "duqaXxX/pardner",
      "--signer-workflow",
      "duqaXxX/pardner/.github/workflows/release-ios.yml",
      "--source-ref",
      "refs/tags/v0.23.0",
      "--source-digest",
      SHA,
      "--deny-self-hosted-runners",
    ],
  );
  assert.ok(started(done.calls, "gh run download 4242 --name pardner-ios-v0.23.0 --dir "));
  // The runs are listed once: the download takes the id of the run that was waited for.
  assert.equal(done.argvs.filter((argv) => argv[1] === "run" && argv[2] === "list").length, 1);
  const exported = done.argvs.find((argv) => argv[0] === EXPORT) as string[];
  assert.deepEqual(exported.slice(0, 3), [EXPORT, "-exportArchive", "-archivePath"]);
  assert.ok(exported[3]?.endsWith("/bundle/Pardner.xcarchive"));
  assert.deepEqual([exported[4], exported[6]], ["-exportPath", "-exportOptionsPlist"]);
  assert.equal(exported.length, 8);
  assert.ok(!exported.includes("-allowProvisioningUpdates"));
  const uploaded = done.argvs.find((argv) => argv[1] === "altool") as string[];
  assert.ok(uploaded[3]?.endsWith("/export/Pardner.ipa"));
  assert.deepEqual(uploaded, [
    "/usr/bin/xcrun",
    "altool",
    "--upload-package",
    uploaded[3],
    "--wait",
    "--api-key",
    IDS.KEY_ID,
    "--api-issuer",
    IDS.ISSUER_ID,
    "--p8-file-path",
    done.key.path,
  ]);
  assert.deepEqual(done.argvs.slice(-2), [
    [
      "gh",
      "api",
      "repos/duqaXxX/pardner/actions/artifacts?name=pardner-ios-v0.23.0&per_page=100",
      "--jq",
      ".artifacts[].id",
    ],
    ["gh", "api", "-X", "DELETE", "repos/duqaXxX/pardner/actions/artifacts/777"],
  ]);
  assert.match(done.logs.join("\n"), /build 1 of 0\.23\.0 is on TestFlight/);
});

test("the unsigned archive is signed ad hoc before the export, the extension first, each with its entitlements file", async () => {
  const done = await release(world());
  assert.equal(done.failure, undefined, done.failure?.message);
  const file = (path: string) =>
    iosEntitlements(readFileSync(join(import.meta.dirname, "..", "..", "..", path), "utf8"));
  assert.deepEqual(done.signed, [
    {
      at: `Products/Applications/Pardner.app/PlugIns/${APPEX}`,
      entitlements: file("ios/Notifications/PardnerNotifications.entitlements"),
    },
    { at: "Products/Applications/Pardner.app", entitlements: file("ios/Pardner.entitlements") },
  ]);
  const signing = done.argvs.filter((argv) => argv[1] === "--force");
  for (const argv of signing)
    assert.deepEqual(argv.slice(0, 5), [
      "/usr/bin/codesign",
      "--force",
      "--sign",
      "-",
      "--entitlements",
    ]);
  const exportAt = done.argvs.findIndex((argv) => argv[0] === EXPORT);
  assert.ok(done.argvs.indexOf(signing[1] as string[]) < exportAt, "signed after the export");
});

test("a signing of the archive that fails exports nothing", async () => {
  for (const failing of ["git show", "/usr/bin/codesign --force", "/usr/bin/plutil -convert xml1"])
    await refuses(world({ failing: [failing] }), /failed/);
});

test("the export is asked for App Store Connect with manual signing and the two profiles of ids.env", async () => {
  const { exportOptions } = await release(world());
  const flat = exportOptions.replace(/\s+/g, "");
  for (const pair of [
    "<key>method</key><string>app-store-connect</string>",
    "<key>destination</key><string>export</string>",
    "<key>manageAppVersionAndBuildNumber</key><false/>",
    "<key>signingStyle</key><string>manual</string>",
    "<key>signingCertificate</key><string>AppleDistribution</string>",
    `<key>teamID</key><string>${IDS.TEAM_ID}</string>`,
    `<key>provisioningProfiles</key><dict><key>${EXTENSION}</key><string>Pardner&lt;test&gt;&amp;Notifications</string><key>${BUNDLE}</key><string>Pardner&lt;test&gt;&amp;Store</string></dict>`,
  ])
    assert.ok(flat.includes(pair), pair);
});

test("the upload reads the key from a file only its owner reads, in a folder of its own that goes after", async () => {
  const { key } = await release(world());
  assert.equal(key.seen, 1);
  assert.equal(key.text, PEM);
  assert.equal(key.mode, 0o600);
  assert.equal(key.folderMode, 0o700);
  assert.ok(key.path.endsWith(`/AuthKey_${IDS.KEY_ID}.p8`));
  // The folder says whose it is: what a later run reads before it removes one.
  assert.ok(basename(dirname(key.path)).startsWith(`pardner-release-key-${process.pid}-`));
});

test("a key folder that a killed run left is removed by the next one, and one whose run is alive is kept", async () => {
  // A process that has ended and was waited for.
  const dead = spawnSync("/usr/bin/true").pid;
  const stale = [`pardner-release-key-${dead}-abc123`, "pardner-release-key-abc123"];
  // Another run that is uploading now, and folders that are not key folders.
  const kept = [
    `pardner-release-key-${process.ppid}-abc123`,
    "pardner-release-ios-abc123",
    "pardner-release-other",
  ].sort();
  const uploaded = await release(world({ left: [...stale, ...kept] }));
  assert.equal(uploaded.failure, undefined);
  assert.equal(uploaded.key.seen, 1);
  assert.deepEqual(uploaded.remains, kept);
  // The run after a kill mid-upload is the one that finds the build at Apple: it writes no key and removes the old one all the same.
  const found = await release(world({ left: stale, apple: [{ body: builds("VALID") }] }));
  assert.equal(found.failure, undefined);
  assert.deepEqual(found.remains, []);
});

test("a key folder older than any upload is removed, though a process now has the id it names", async () => {
  const left = [`pardner-release-key-${process.ppid}-abc123`];
  const done = await release(world({ left, leftHours: 3 }));
  assert.equal(done.failure, undefined);
  assert.deepEqual(done.remains, []);
  // One an upload could still be reading stays.
  const recent = await release(world({ left, leftHours: 1 }));
  assert.deepEqual(recent.remains, left);
});

test("Apple is asked for that build of that version alone, with a token of the key that lasts at most 20 minutes", async () => {
  const before = Math.floor(Date.now() / 1000);
  const { requests } = await release(world());
  const [{ url, authorization } = { url: "", authorization: "" }] = requests;
  const asked = new URL(url);
  assert.equal(
    `${asked.origin}${asked.pathname}`,
    "https://api.appstoreconnect.apple.com/v1/builds",
  );
  assert.deepEqual(Object.fromEntries(asked.searchParams), {
    "filter[app]": IDS.APPLE_ID,
    "filter[version]": "1",
    "filter[preReleaseVersion.version]": "0.23.0",
    "filter[preReleaseVersion.platform]": "IOS",
  });
  const [bearer, token] = authorization.split(" ");
  assert.equal(bearer, "Bearer");
  const [head = "", body = "", signature = ""] = (token ?? "").split(".");
  const read = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  assert.deepEqual(read(head), { alg: "ES256", kid: IDS.KEY_ID, typ: "JWT" });
  const claims = read(body);
  assert.deepEqual(Object.keys(claims).sort(), ["aud", "exp", "iat", "iss"]);
  assert.equal(claims.iss, IDS.ISSUER_ID);
  assert.equal(claims.aud, "appstoreconnect-v1");
  assert.ok(claims.iat >= before - 1 && claims.iat <= Math.floor(Date.now() / 1000));
  assert.ok(claims.exp > claims.iat && claims.exp - claims.iat <= 1200);
  assert.ok(
    verify(
      "sha256",
      Buffer.from(`${head}.${body}`),
      { key: pair.publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(signature, "base64url"),
    ),
  );
});

test("a build Apple holds as VALID is done: nothing is downloaded or uploaded, and the artifact goes", async () => {
  const done = await release(world({ apple: [{ body: builds("VALID") }] }));
  assert.equal(done.failure, undefined);
  for (const what of [DOWNLOAD, EXPORT, UPLOAD]) assert.ok(!started(done.calls, what), what);
  assert.ok(started(done.calls, DELETE));
  assert.match(done.logs.join("\n"), /build 1 of 0\.23\.0 is on TestFlight/);
});

test("a build Apple is processing is waited for, and one it marks invalid stops the run", async () => {
  const processing = { body: builds("PROCESSING") };
  const done = await release(world({ apple: [processing, processing, { body: builds("VALID") }] }));
  assert.equal(done.failure, undefined);
  assert.equal(done.requests.length, 3);
  assert.equal(done.sleeps.length, 2);
  for (const what of [DOWNLOAD, EXPORT, UPLOAD]) assert.ok(!started(done.calls, what), what);
  for (const state of ["FAILED", "INVALID"]) {
    await refuses(
      world({ apple: [processing, { body: builds(state) }] }),
      new RegExp(`${state}.*re-run Release iOS`),
      [DOWNLOAD, EXPORT, UPLOAD, DELETE],
    );
  }
});

test("a build Apple was processing and then lists no more stops the run: nothing is uploaded again", async () => {
  const done = await refuses(
    world({ apple: [{ body: builds("PROCESSING") }, { body: builds() }] }),
    /no longer lists build 1 of 0\.23\.0.*run release\.sh again/,
    [DOWNLOAD, EXPORT, UPLOAD, DELETE],
  );
  assert.equal(done.requests.length, 2);
});

test("a build still processing after an hour stops the run", async () => {
  const done = await refuses(world({ apple: [{ body: builds("PROCESSING") }] }), /processing/, [
    DOWNLOAD,
    UPLOAD,
  ]);
  const waited = done.sleeps.reduce((sum, ms) => sum + ms, 0);
  assert.equal(waited, 3_600_000);
});

test("only an empty list is an absent build: any other answer, or none, stops the run", async () => {
  for (const [answer, reason] of [
    [{ body: builds("EXPIRED") }, /EXPIRED/],
    [{ body: builds("VALID", "VALID") }, /cannot read/],
    [{ body: { data: [{ attributes: {} }] } }, /cannot read/],
    [{ body: { data: {} } }, /cannot read/],
    [{ body: {} }, /cannot read/],
    [{ body: "<html>" }, /cannot read/],
    [
      { status: 401, body: { errors: [{ detail: "token is not good" }] } },
      /401.*token is not good/,
    ],
    [{ status: 500, body: "down" }, /500/],
    [new Error("getaddrinfo failed"), /could not ask Apple.*getaddrinfo/],
  ] as const)
    await refuses(world({ apple: [answer] }), reason, [DOWNLOAD, EXPORT, UPLOAD, DELETE]);
});

test("the run of the tag is waited for, and its attempt is the build number", async () => {
  const running = [{ ...run1, status: "in_progress", conclusion: "", attempt: 2 }];
  const done = await release(
    world({
      runs: [[], running, [{ ...run1, attempt: 2 }]],
      ipa: bundle("0.23.0", "2"),
      extension: { ...bundle("0.23.0", "2"), identifier: EXTENSION },
    }),
  );
  assert.equal(done.failure, undefined);
  assert.equal(done.sleeps.length, 2);
  assert.equal(new URL(done.requests[0]?.url as string).searchParams.get("filter[version]"), "2");
  assert.match(done.logs.join("\n"), /build 2 of 0\.23\.0 is on TestFlight/);
});

test("a run that does not come, does not end, fails or cannot be read stops the run", async () => {
  const none = await refuses(world({ runs: [[]] }), /no run on v0\.23\.0 after ten minutes/);
  assert.equal(
    none.sleeps.reduce((sum, ms) => sum + ms, 0),
    600_000,
  );
  const stuck = await refuses(
    world({ runs: [[{ ...run1, status: "queued", conclusion: "" }]] }),
    /did not end within an hour/,
  );
  assert.equal(
    stuck.sleeps.reduce((sum, ms) => sum + ms, 0),
    3_600_000,
  );
  for (const [runs, reason] of [
    [[{ ...run1, conclusion: "failure" }], /ended failure: https:\/\/example\.test\/ios/],
    [[{ ...run1, conclusion: "cancelled" }], /ended cancelled/],
    [[run1, run1], /2 runs/],
    [[{ ...run1, attempt: 0 }], /attempt/],
    [[{ ...run1, attempt: "1" }], /attempt/],
    [[{ ...run1, databaseId: 0 }], /no readable id/],
    [[{ ...run1, databaseId: "4242" }], /no readable id/],
  ] as const)
    await refuses(world({ runs: [[...runs]] }), reason, [UPLOAD, DOWNLOAD, "/usr/bin/security"]);
  await refuses(world({ failing: ["gh run list"] }), /gh run list/);
});

test("an artifact the workflow did not build from the tag, or another app, is never exported", async () => {
  await refuses(world({ failing: ["gh attestation"] }), /attestation/, [
    "/usr/bin/ditto",
    EXPORT,
    UPLOAD,
  ]);
  for (const [over, reason] of cases([
    [{ files: ["other.zip"] }, /not exactly one file/],
    [{ files: ["Pardner-0.23.0-ios.xcarchive.zip", "more"] }, /not exactly one file/],
    [{ holds: "Other.xcarchive" }, /does not hold Pardner\.xcarchive alone/],
    [{ archive: { ...bundle("0.23.0"), identifier: `${BUNDLE}.dev` } }, /identifier/],
    [{ archive: bundle("0.22.0") }, /version is not 0\.23\.0/],
    [{ failing: [DOWNLOAD] }, /gh run download/],
  ]))
    await refuses(world(over), reason);
});

test("an export that fails, that does not end or that leaves no single IPA uploads nothing", async () => {
  await refuses(
    world({ export: { code: 70, output: "No profile named", timedOut: false, ipas: [] } }),
    /export failed.*No profile named/s,
    [UPLOAD, DELETE],
  );
  await refuses(
    world({ export: { code: 1, output: "", timedOut: true, ipas: [] } }),
    /did not end in 10 minutes.*keychain/,
    [UPLOAD, DELETE],
  );
  for (const ipas of [[], ["a.ipa", "b.ipa"]])
    await refuses(
      world({ export: { code: 0, output: "", timedOut: false, ipas } }),
      /exactly one IPA/,
      [UPLOAD, DELETE],
    );
});

test("an IPA that is not the app of this build, signed for the team with the declared entitlements, is not uploaded", async () => {
  for (const [over, reason] of cases([
    [{ payload: [] }, /Payload/],
    [{ payload: ["Pardner.app", "Other.app"] }, /Payload/],
    [{ ipa: { ...bundle("0.23.0"), identifier: `${BUNDLE}.dev` } }, /identifier/],
    [{ ipa: bundle("0.22.0") }, /version/],
    [{ ipa: bundle("0.23.0", "2") }, /build number is 2, not 1/],
    [{ team: "OTHERTEAM1" }, /team/],
    [{ team: "not set" }, /team/],
    [{ failing: ["/usr/bin/codesign --verify"] }, /codesign/],
    [{ entitlements: null }, /no entitlements/],
    [{ entitlements: without(ENTITLEMENTS, "aps-environment") }, /app's entitlements/],
    [{ entitlements: { ...ENTITLEMENTS, "aps-environment": "development" } }, /app's entitlements/],
    [
      { entitlements: without(ENTITLEMENTS, "com.apple.security.application-groups") },
      /app's entitlements/,
    ],
    [{ entitlements: { ...ENTITLEMENTS, "get-task-allow": true } }, /app's entitlements/],
    [{ entitlements: without(ENTITLEMENTS, "beta-reports-active") }, /app's entitlements/],
  ]))
    await refuses(world(over), reason, [UPLOAD, DELETE]);
});

test("an IPA whose notification extension is missing or is not this build's, for the team and the group, is not uploaded", async () => {
  const extension = { identifier: EXTENSION, version: "0.23.0", build: "1" };
  for (const [over, reason] of cases([
    [{ plugins: [] }, /does not hold PardnerNotifications\.appex alone/],
    [{ plugins: [APPEX, "Other.appex"] }, /does not hold PardnerNotifications\.appex alone/],
    [
      { extension: { ...extension, identifier: `${BUNDLE}.dev.notifications` } },
      /extension's identifier/,
    ],
    [{ extension: { ...extension, version: "0.22.0" } }, /extension's version/],
    [{ extension: { ...extension, build: "2" } }, /extension's build number is 2, not 1/],
    [{ extensionTeam: "OTHERTEAM1" }, /extension is not signed by the team/],
    [{ extensionEntitlements: null }, /extension carries no entitlements/],
    [
      {
        extensionEntitlements: without(
          EXTENSION_ENTITLEMENTS,
          "com.apple.security.application-groups",
        ),
      },
      /extension's entitlements/,
    ],
    [
      { extensionEntitlements: { ...EXTENSION_ENTITLEMENTS, "aps-environment": "production" } },
      /extension's entitlements/,
    ],
  ]))
    await refuses(world(over), reason, [UPLOAD, DELETE]);
  const verified = await release(world());
  assert.deepEqual(
    verified.argvs.filter((argv) => argv[1] === "--verify").map((argv) => basename(argv[3] ?? "")),
    [APPEX, "Pardner.app"],
  );
});

test("an upload Apple does not report as VALID fails, keeps the artifact and leaves no key behind", async () => {
  for (const [upload, reason] of [
    [{ code: 1, output: "Redundant Binary Upload", timedOut: false }, /Redundant Binary Upload/],
    [{ code: 0, output: "UPLOAD SUCCEEDED with no errors", timedOut: false }, /run release\.sh/],
    [
      { code: 0, output: "PROCESSINGSTATE: INVALID", timedOut: false },
      /INVALID.*re-run Release iOS/s,
    ],
    [{ code: 1, output: "", timedOut: true }, /did not end in 60 minutes/],
  ] as const) {
    const done = await refuses(world({ upload }), reason, [DELETE]);
    assert.equal(done.key.seen, 1);
  }
});

test("the upload's result is the last state altool prints", async () => {
  const said = (...states: string[]) => ({
    code: 0,
    output: states.map((state) => `\tPROCESSINGSTATE: ${state}\n`).join("waiting\n"),
    timedOut: false,
  });
  const done = await release(world({ upload: said("PROCESSING", "PROCESSING", "VALID") }));
  assert.equal(done.failure, undefined, done.failure?.message);
  await refuses(world({ upload: said("PROCESSING", "INVALID") }), /INVALID.*re-run Release iOS/s, [
    DELETE,
  ]);
});

test("after the upload the artifact stays when the window has closed, and a deletion that fails is a notice", async () => {
  const closed = await release(world({ stillOpen: false }));
  assert.equal(closed.failure, undefined);
  assert.ok(started(closed.calls, UPLOAD));
  assert.ok(!started(closed.calls, "gh api"));
  assert.match(closed.logs.join("\n"), /window closed.*pardner-ios-v0\.23\.0 expires/);
  for (const [failing, notice] of [
    ["gh api repos/", /could not list CI's artifacts/],
    [DELETE, /could not delete CI's artifact 777/],
  ] as const) {
    const done = await release(world({ failing: [failing] }));
    assert.equal(done.failure, undefined);
    assert.match(done.logs.join("\n"), notice);
  }
});

test("a window that cannot be checked after the upload is a notice: the build is on TestFlight", async () => {
  const done = await release(world({ noRecheck: true }));
  assert.equal(done.failure, undefined, done.failure?.message);
  assert.ok(!started(done.calls, "gh api"));
  assert.match(
    done.logs.join("\n"),
    /could not delete CI's artifact pardner-ios-v0\.23\.0.*expires/,
  );
});

test("a Keychain item that is missing or holds no key stops before Apple is asked", async () => {
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
    type: "pkcs8",
    format: "pem",
  }) as string;
  const otherCurve = generateKeyPairSync("ec", { namedCurve: "secp384r1" }).privateKey.export({
    type: "pkcs8",
    format: "pem",
  }) as string;
  for (const [over, reason] of [
    [{ stored: Buffer.from(otherCurve).toString("base64") }, /holds no API key/],
    [{ securityExit: 44 }, /pardner-release-ios-key.*44.*store-key/s],
    [{ stored: "" }, /store-key/],
    [{ stored: "bm90IGEga2V5" }, /holds no API key/],
    [{ stored: Buffer.from(rsa).toString("base64") }, /holds no API key/],
  ] as const) {
    const done = await refuses(world(over), reason, [DOWNLOAD, UPLOAD]);
    assert.equal(done.requests.length, 0);
  }
});

test("a signal during the upload removes the key and the scratch folders at once, ends the upload and exits", async () => {
  for (const name of STOPS) {
    const done = await release(world({ interrupt: name }));
    assert.equal(done.key.goneAtSignal, true, name);
    assert.equal(done.aborted(), true, name);
    assert.deepEqual(done.exits, [128 + constants.signals[name]], name);
  }
});

/** A program that leaves a child of its own running, as `xcodebuild` leaves `codesign`, and writes that child's id. */
function tree(body: string) {
  const folder = tempDirSync("pardner-test-release-within-");
  const script = standIn(folder, "program.sh", body);
  return { folder, script, log: join(folder, "output"), pid: join(folder, "pid") };
}

test("a program that ends in time answers its code and both its outputs", async () => {
  const at = tree("echo out; echo err >&2; exit 3");
  const done = await runWithin(at.script, [], {
    limitMs: 30_000,
    log: at.log,
    signal: new AbortController().signal,
  });
  assert.equal(done.code, 3);
  assert.equal(done.timedOut, false);
  assert.match(done.output, /out/);
  assert.match(done.output, /err/);
});

test("past its limit, or when aborted, a program is killed with what it started", async () => {
  for (const stop of ["limit", "abort"] as const) {
    const at = tree('sleep 60 &\necho $! > "$1"\nwait');
    const abort = new AbortController();
    const running = runWithin(at.script, [at.pid], {
      limitMs: stop === "limit" ? 2_000 : 60_000,
      log: at.log,
      signal: abort.signal,
    });
    await waitFor(
      "the child's process id",
      () => existsSync(at.pid) && readFileSync(at.pid, "utf8").endsWith("\n"),
      10_000,
    );
    const child = Number(readFileSync(at.pid, "utf8"));
    if (stop === "abort") abort.abort();
    const done = await running;
    assert.notEqual(done.code, 0);
    assert.equal(done.timedOut, stop === "limit");
    await waitFor(`the child to end at the ${stop}`, () => !alive(child), 10_000);
  }
});

test("a program that cannot start answers a failure", async () => {
  const at = tree("exit 0");
  const done = await runWithin(join(at.folder, "missing"), [], {
    limitMs: 30_000,
    log: at.log,
    signal: new AbortController().signal,
  });
  assert.notEqual(done.code, 0);
  assert.match(done.output, /ENOENT/);
});

/** Runs `storeApiKey` on a file that holds `text`, with a `security` that keeps what it was given. */
function store(text: string | null, readsBack?: string, storeExit = 0) {
  const folder = tempDirSync("pardner-test-release-store-");
  const path = join(folder, "AuthKey_KEYFAKE001.p8");
  if (text !== null) writeFileSync(path, text);
  const calls: { argv: string[]; input?: string }[] = [];
  const logs: string[] = [];
  let kept = "";
  let failure: Error | undefined;
  try {
    storeApiKey(path, {
      run: (file, args) => {
        calls.push({ argv: [file, ...args] });
        return { code: 0, stdout: `${readsBack ?? kept}\n`, stderr: "" };
      },
      runWithInput: (file, args, input) => {
        calls.push({ argv: [file, ...args], input });
        kept = /-w (\S+) -U/.exec(input)?.[1] ?? "";
        return storeExit;
      },
      log: (line) => logs.push(line),
    });
  } catch (error) {
    failure = error as Error;
  }
  for (const secret of SECRETS)
    for (const line of [...calls.flatMap((call) => call.argv), ...logs, failure?.message ?? ""])
      assert.ok(!line.includes(secret), "the API key leaked");
  return { calls, logs, failure, path };
}

test("the key is stored in its Keychain item on stdin, read back, and only then is the file the owner's to delete", () => {
  const done = store(PEM);
  assert.equal(done.failure, undefined);
  assert.deepEqual(done.calls, [
    {
      argv: ["/usr/bin/security", "-i"],
      input: `add-generic-password -a pardner-release -s pardner-release-ios-key -w ${STORED} -U\n`,
    },
    { argv: ["/usr/bin/security", "find-generic-password", "-s", "pardner-release-ios-key", "-w"] },
  ]);
  assert.match(done.logs.join("\n"), /read back.*delete .*AuthKey_KEYFAKE001\.p8/s);
  assert.equal(existsSync(done.path), true, "the script deletes nothing");
});

test("a key that does not read back, a store that fails or a file that holds no key say so and ask for no deletion", () => {
  for (const [done, reason] of [
    [store(PEM, "c29tZXRoaW5nIGVsc2U="), /does not read back/],
    [store(PEM, undefined, 45), /API key.*exit 45|exit 45/],
    [store("not a key"), /holds no API key/],
    [store(null), /AuthKey_KEYFAKE001\.p8/],
  ] as const) {
    assert.ok(done.failure);
    assert.match(done.failure.message, reason);
    assert.ok(!done.logs.join("\n").includes("delete"));
  }
  assert.deepEqual(store("not a key").calls, []);
});

test("a Keychain out of reach asks for store-key again, never for a command that would keep another value", () => {
  // The item holds the `.p8` in base64: a value typed by hand, the file's own lines, is none the release can read.
  const done = store(PEM, undefined, 36);
  assert.match(done.failure?.message ?? "", /exit 36.*unlock-keychain.*run `store-key` again/s);
  assert.doesNotMatch(done.failure?.message ?? "", /add-generic-password|by hand/);
  assert.ok(!done.logs.join("\n").includes("delete"));
});
