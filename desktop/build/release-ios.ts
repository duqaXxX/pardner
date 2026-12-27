/**
 * `node desktop/build/release-ios.ts v<version> <commit>`: puts the iPhone app of a released tag on TestFlight (iPhone release
 * design, points 3 and 4), on the key holder's Mac. CI archives the app unsigned and attests the zip (`release-ios.yml`); this
 * script waits for that run, asks Apple whether it already holds that build, else downloads the archive, verifies its
 * attestation, signs the app and its notification extension ad hoc with their entitlements, exports a signed IPA, checks it
 * and uploads it. The run's attempt is the build number. Every step fails closed, and nothing is kept here about what was
 * uploaded: Apple is asked each time.
 *
 * The identifiers are read from `ids.env` in `~/.config/pardner-release-ios/` (no secret; with no such folder nothing is
 * released). The App Store Connect API key is the Keychain item `pardner-release-ios-key`, stored there once with
 * `node desktop/build/release-ios.ts store-key <file.p8>`; it is a file only while `altool` reads it, and one a killed run left
 * goes at a later run. The export signs with the distribution certificate of the Keychain and one provisioning profile for each
 * of the two, with no Apple account session.
 *
 * It stands beside the Mac app's release script because it shares that script's tools, and `ios/` imports nothing of
 * `desktop/`. A wrapper outside the repository runs it, with the publish window's variables of `release-app.ts`.
 */
import { spawn } from "node:child_process";
import { type KeyObject, sign } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { constants, homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual, parseEnv } from "node:util";
import { xml } from "../../src/host/service/launch-agent.ts";
import { es256Jwt, p256PrivateKey } from "../../src/platform-node/es256.ts";
import { signalGroup } from "../../src/process-group.ts";
import { errorCode, isRecord } from "../../src/values.ts";
import { type RunWithInput, readKeychain, storeInKeychain } from "./app-signing-key.ts";
import {
  APP,
  awaitRun,
  checkBundle,
  deleteArtifact,
  downloadBuilt,
  isTag,
  json,
  mustRun,
  openApp,
  plistValue,
  type Run,
  realRun,
  runNumber,
  windowRecheck,
} from "./release-tools.ts";

export const IOS_IDENTIFIER = "io.github.duqaxxx.pardner.ios";
/** The App Group of the app and its notification extension: `PARDNER_APP_GROUP` of the Xcode project. */
export const IOS_APP_GROUP = "group.io.github.duqaxxx.pardner";
const EXTENSION = "PardnerNotifications.appex";
/** The Keychain item that holds the App Store Connect API key, its `.p8` in base64. */
export const IOS_KEYCHAIN_ITEM = "pardner-release-ios-key";
const CONFIG_FOLDER = join(homedir(), ".config", "pardner-release-ios");
const ID_NAMES = [
  "TEAM_ID",
  "KEY_ID",
  "ISSUER_ID",
  "APPLE_ID",
  "PROFILE_NAME",
  "NOTIFICATIONS_PROFILE_NAME",
] as const;
type Ids = Record<(typeof ID_NAMES)[number], string>;

const GROUPS = { "com.apple.security.application-groups": [IOS_APP_GROUP] };
/**
 * The bundles of the app that are signed, the extension first, since a signature inside the app is made before the app's: where
 * each is in the app, its identifier, the name in `ids.env` of its profile, the project's file it is signed with, and what of
 * it the IPA must then hold. `phone-build.test.ts` ties the two, so that an entitlement added to a file fails CI.
 */
export const IOS_SIGNED = [
  {
    name: "extension",
    path: ["PlugIns", EXTENSION],
    identifier: `${IOS_IDENTIFIER}.notifications`,
    profile: "NOTIFICATIONS_PROFILE_NAME",
    entitlements: "ios/Notifications/PardnerNotifications.entitlements",
    claims: GROUPS,
  },
  {
    name: "app",
    path: [],
    identifier: IOS_IDENTIFIER,
    profile: "PROFILE_NAME",
    entitlements: "ios/Pardner.entitlements",
    claims: { "aps-environment": "production", ...GROUPS },
  },
] as const;
type Signed = (typeof IOS_SIGNED)[number];

/** The build settings the entitlements files name, as a Release build has them. */
export const iosEntitlements = (source: string): string =>
  source
    .replaceAll("$(APS_ENVIRONMENT)", "production")
    .replaceAll("$(PARDNER_APP_GROUP)", IOS_APP_GROUP);

const WORKFLOW = { workflow: "release-ios.yml", title: "Release iOS" } as const;
/** The name of the run's artifact and of the one zip in it, as `release-ios.yml` writes them. */
export const iosArtifact = (tag: string) => `pardner-ios-${tag}`;
export const iosArchiveZip = (version: string) => `Pardner-${version}-ios.xcarchive.zip`;
const ARCHIVE = "Pardner.xcarchive";
/** Where the app is in the archive. */
const ARCHIVE_APP = ["Products", "Applications", APP];
// The folder the key is a file in. Its name holds the run's process id, so that a later run removes what a dead one left and
// keeps the key of one that is uploading now. The id may be another program's by then, so age removes a folder too.
const KEY_FOLDER = "pardner-release-key-";
const KEY_FOLDER_OWNER = new RegExp(`^${KEY_FOLDER}(\\d+)-`);

const BUILDS = "https://api.appstoreconnect.apple.com/v1/builds";
// Apple refuses a token that lasts more than 20 minutes.
const TOKEN_SECONDS = 600;
const REQUEST_LIMIT_MS = 30_000;
const BUILD_POLL_MS = 30_000;
const PROCESSING_LIMIT_MS = 3_600_000;
// The export signs, and the first signing with a certificate waits on a window of the Keychain: it shows as a hang.
const EXPORT_LIMIT_MS = 600_000;
const UPLOAD_LIMIT_MS = 3_600_000;
// Twice the upload's limit: a key folder this old is taken for one that no upload still reads.
const KEY_LEFT_MS = 2 * UPLOAD_LIMIT_MS;

/** All the entitlements of a bundle of the IPA: one more, one less or another value stops the release. */
const entitlementsOf = (team: string, { identifier, claims }: Signed) => ({
  ...claims,
  "application-identifier": `${team}.${identifier}`,
  "beta-reports-active": true,
  "com.apple.developer.team-identifier": team,
  "get-task-allow": false,
});

/** What a program that can hang came to: its exit code, both its outputs, and whether its time ran out. */
export interface Ran {
  readonly code: number;
  readonly output: string;
  readonly timedOut: boolean;
}
export type RunWithin = (
  file: string,
  args: readonly string[],
  options: { readonly limitMs: number; readonly log: string; readonly signal: AbortSignal },
) => Promise<Ran>;

/**
 * Runs `file` with no shell, its outputs in the file `log`. Past `limitMs`, or when `signal` aborts, it is killed with what it
 * started. Never rejects for how the program ended.
 */
export const runWithin: RunWithin = (file, args, { limitMs, log, signal }) =>
  new Promise((resolve) => {
    // A file, not a pipe: a pipe stays open for as long as anything the program started holds it.
    const out = openSync(log, "w");
    // `detached`: the program leads a process group of its own, which the kill reaches whole.
    const child = spawn(file, [...args], { detached: true, stdio: ["ignore", out, out] });
    closeSync(out);
    let timedOut = false;
    const kill = () => signalGroup(child, "SIGKILL");
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, limitMs);
    signal.addEventListener("abort", kill, { once: true });
    const done = (code: number, failure?: Error) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", kill);
      resolve({ code, timedOut, output: failure?.message ?? readFileSync(log, "utf8") });
    };
    child.once("error", (error) => done(1, error));
    child.once("exit", (code) => done(code ?? 1));
  });

export interface IosDeps {
  readonly run: Run;
  /** For the two programs that can hang: the export and the upload. */
  readonly within: RunWithin;
  readonly fetch: typeof fetch;
  readonly sleep: (ms: number) => Promise<unknown>;
  /** The main checkout. */
  readonly root: string;
  /** The folder of `ids.env`. */
  readonly folder: string;
  /** Where the temporary folders are made, the key's among them. */
  readonly temp: string;
  /** The wrapper's word that the publish window is open. */
  readonly windowOpen: boolean;
  /** Asks again, with the wrapper's margin: the upload can pass the start of the closed hours. */
  readonly windowStillOpen: () => boolean;
  /** Where the signals that stop the script arrive: `process` when the script runs. */
  readonly signals: {
    on(name: NodeJS.Signals, listener: (name: NodeJS.Signals) => void): unknown;
    off(name: NodeJS.Signals, listener: (name: NodeJS.Signals) => void): unknown;
  };
  readonly exit: (code: number) => void;
  readonly log: (line: string) => void;
}

const tail = (text: string) => text.trim().slice(-600);

function readIds(folder: string): Ids {
  const path = join(folder, "ids.env");
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    throw new Error(`cannot read ${path} (${errorCode(error)}): it holds ${ID_NAMES.join(", ")}`);
  }
  const values = parseEnv(text);
  const missing = ID_NAMES.filter((name) => !values[name]);
  if (missing.length > 0) throw new Error(`${path} lacks ${missing.join(", ")}`);
  const ids = values as Ids;
  // The key's id names a file.
  if (!/^[A-Za-z0-9]+$/.test(ids.KEY_ID))
    throw new Error(`KEY_ID in ${path} holds a character that a key id does not have`);
  return ids;
}

/** `pem` as the key that signs the API's tokens; throws, never quoting it, when it is no EC P-256 private key. */
function apiKeyOf(pem: string, where: string): KeyObject {
  const key = p256PrivateKey(pem);
  if (!key)
    throw new Error(`${where} holds no API key (the .p8 file that App Store Connect gives)`);
  return key;
}

function storedKey(deps: IosDeps): { pem: string; key: KeyObject } {
  const read = readKeychain(deps.run, deps.root, IOS_KEYCHAIN_ITEM);
  const stored = read.value.trim();
  if (read.code !== 0 || stored === "")
    throw new Error(
      `cannot read the API key from the Keychain item ${IOS_KEYCHAIN_ITEM} (security exited ${read.code}): is the Keychain locked, or the item missing? \`node desktop/build/release-ios.ts store-key <file.p8>\` stores it`,
    );
  const pem = Buffer.from(stored, "base64").toString("utf8");
  return { pem, key: apiKeyOf(pem, `the Keychain item ${IOS_KEYCHAIN_ITEM}`) };
}

/** The token of one request of the App Store Connect API: a JWT signed with ES256. */
function apiToken(key: KeyObject, ids: Ids): string {
  const now = Math.floor(Date.now() / 1000);
  return es256Jwt(
    { alg: "ES256", kid: ids.KEY_ID, typ: "JWT" },
    { iss: ids.ISSUER_ID, iat: now, exp: now + TOKEN_SECONDS, aud: "appstoreconnect-v1" },
    (data) => sign("sha256", data, { key, dsaEncoding: "ieee-p1363" }),
  );
}

const STATES = ["PROCESSING", "FAILED", "INVALID", "VALID"] as const;
type State = (typeof STATES)[number];
/** A build Apple refused, by the state it gives. */
const refused = (state: string, build: number, version: string) =>
  new Error(
    `Apple marks build ${build} of ${version} ${state}: re-run Release iOS (a new build number) when the cause is outside the commit, else release the next patch`,
  );

/**
 * The processing state of the build Apple holds with this number of this version, or `undefined` when it answers an empty
 * list. Every other answer throws: nothing is uploaded on a doubt.
 */
async function buildState(
  deps: IosDeps,
  ids: Ids,
  key: KeyObject,
  version: string,
  build: number,
): Promise<State | undefined> {
  // Without the number an older release's build 1 would read as this one.
  const query = new URLSearchParams({
    "filter[app]": ids.APPLE_ID,
    "filter[version]": String(build),
    "filter[preReleaseVersion.version]": version,
    "filter[preReleaseVersion.platform]": "IOS",
  });
  let status: number;
  let text: string;
  try {
    const response = await deps.fetch(`${BUILDS}?${query}`, {
      headers: { authorization: `Bearer ${apiToken(key, ids)}` },
      signal: AbortSignal.timeout(REQUEST_LIMIT_MS),
    });
    status = response.status;
    text = await response.text();
  } catch (error) {
    const { message, cause } = error as Error;
    const why = cause instanceof Error ? `${message}: ${cause.message}` : message;
    throw new Error(`could not ask Apple for the build: ${why}`);
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  if (status !== 200) {
    const first = isRecord(body) && Array.isArray(body.errors) ? body.errors[0] : undefined;
    const detail = isRecord(first) ? String(first.detail) : text.slice(0, 200);
    throw new Error(`Apple answered ${status} to the question for the build: ${detail}`);
  }
  const unread = new Error(
    "Apple's answer to the question for the build is one this script cannot read",
  );
  const data = isRecord(body) ? body.data : undefined;
  if (!Array.isArray(data) || data.length > 1) throw unread;
  if (data.length === 0) return undefined;
  const only = data[0] as unknown;
  const state =
    isRecord(only) && isRecord(only.attributes) ? only.attributes.processingState : undefined;
  if (typeof state !== "string") throw unread;
  if (!(STATES as readonly string[]).includes(state))
    throw new Error(`Apple gives the build the state ${state}, which this script does not know`);
  return state as State;
}

const exportOptions = (ids: Ids) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key>
  <string>app-store-connect</string>
  <key>destination</key>
  <string>export</string>
  <key>manageAppVersionAndBuildNumber</key>
  <false/>
  <key>signingStyle</key>
  <string>manual</string>
  <key>signingCertificate</key>
  <string>Apple Distribution</string>
  <key>teamID</key>
  <string>${xml(ids.TEAM_ID)}</string>
  <key>provisioningProfiles</key>
  <dict>
${IOS_SIGNED.map(
  ({ identifier, profile }) => `    <key>${identifier}</key>
    <string>${xml(ids[profile])}</string>`,
).join("\n")}
  </dict>
</dict>
</plist>
`;

/**
 * Signs the bundles of the unsigned archive ad hoc, each with its entitlements file as the released commit holds it. The export
 * keeps the entitlements it finds in a signature, so an archive CI left unsigned would lose them with no error (iPhone release
 * design, section 7).
 */
function signAdHoc(deps: IosDeps, sha: string, archive: string, scratch: string): void {
  const must = mustRun(deps.run, deps.root);
  for (const { name, path, entitlements } of IOS_SIGNED) {
    const file = join(scratch, `${name}.entitlements`);
    const filled = iosEntitlements(must("git", ["show", `${sha}:${entitlements}`]));
    if (filled.includes("$("))
      throw new Error(`${entitlements} names a build setting the script does not fill`);
    writeFileSync(file, filled);
    // Rewritten by `plutil`, which drops the file's comments and refuses a file that is not a property list.
    must("/usr/bin/plutil", ["-convert", "xml1", file]);
    const bundle = join(archive, ...ARCHIVE_APP, ...path);
    must("/usr/bin/codesign", ["--force", "--sign", "-", "--entitlements", file, bundle]);
  }
}

/** Exports the archive into a signed IPA in `scratch`, and answers its path. */
async function exportIpa(
  deps: IosDeps,
  ids: Ids,
  archive: string,
  scratch: string,
  signal: AbortSignal,
): Promise<string> {
  const options = join(scratch, "export-options.plist");
  writeFileSync(options, exportOptions(ids));
  const into = join(scratch, "export");
  const done = await deps.within(
    "/usr/bin/xcodebuild",
    [
      "-exportArchive",
      "-archivePath",
      archive,
      "-exportPath",
      into,
      "-exportOptionsPlist",
      options,
    ],
    { limitMs: EXPORT_LIMIT_MS, log: join(scratch, "export.log"), signal },
  );
  if (done.timedOut)
    throw new Error(
      "the export did not end in 10 minutes: a keychain window may be waiting on this Mac's screen (choose Always Allow), then run release.sh again",
    );
  if (done.code !== 0)
    throw new Error(`the export failed (xcodebuild exited ${done.code}): ${tail(done.output)}`);
  const ipas = readdirSync(into).filter((name) => name.endsWith(".ipa"));
  if (ipas.length !== 1) throw new Error("the export did not leave exactly one IPA");
  return join(into, ipas[0] as string);
}

/** Opens the IPA and throws unless it is this build of the app and its extension, each signed for the team as declared. */
function checkIpa(
  deps: IosDeps,
  ipa: string,
  scratch: string,
  { version, build, team }: { version: string; build: number; team: string },
): void {
  const must = mustRun(deps.run, deps.root);
  const opened = join(scratch, "ipa");
  openApp(deps.run, deps.root, ipa, opened, {
    within: ["Payload"],
    holds: APP,
    plist: ["Payload", APP, "Info.plist"],
    identifier: IOS_IDENTIFIER,
    version,
    holder: "the IPA's Payload",
    of: "IPA",
  });
  const app = join(opened, "Payload", APP);
  const plugins = join(app, "PlugIns");
  const extensions = existsSync(plugins) ? readdirSync(plugins) : [];
  if (extensions.length !== 1 || extensions[0] !== EXTENSION)
    throw new Error(`the IPA's app does not hold ${EXTENSION} alone in PlugIns`);
  for (const signed of IOS_SIGNED) {
    const of = `the IPA's ${signed.name}`;
    const bundle = join(app, ...signed.path);
    const plist = join(bundle, "Info.plist");
    checkBundle(deps.run, deps.root, plist, { identifier: signed.identifier, version, of });
    const number = plistValue(deps.run, deps.root, plist, "CFBundleVersion");
    if (number !== String(build))
      throw new Error(`${of}'s build number is ${number}, not ${build}`);
    must("/usr/bin/codesign", ["--verify", "--strict", bundle]);
    // `codesign` describes a signature on stderr.
    const shown = deps.run("/usr/bin/codesign", ["-d", "--verbose=2", bundle], deps.root);
    if (shown.code !== 0 || !shown.stderr.split("\n").includes(`TeamIdentifier=${team}`))
      throw new Error(`${of} is not signed by the team of TEAM_ID`);
    const file = join(scratch, `${signed.name}.signed.entitlements`);
    must("/usr/bin/codesign", ["-d", "--entitlements", file, "--xml", bundle]);
    if (!existsSync(file)) throw new Error(`${of} carries no entitlements`);
    const entitlements = json(
      must("/usr/bin/plutil", ["-convert", "json", "-o", "-", file]),
      "plutil",
    );
    const declared = entitlementsOf(team, signed);
    if (!isDeepStrictEqual(entitlements, declared))
      throw new Error(
        `${of}'s entitlements are not the declared ones: it holds ${JSON.stringify(entitlements)}, declared are ${JSON.stringify(declared)}`,
      );
  }
}

const running = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errorCode(error) !== "ESRCH";
  }
};

/** Removes the key folders whose run ended without removing them, as a SIGKILL or a power loss ends one, and old ones. */
function removeLeftKeys(temp: string): void {
  for (const name of readdirSync(temp)) {
    if (!name.startsWith(KEY_FOLDER)) continue;
    const folder = join(temp, name);
    const owner = KEY_FOLDER_OWNER.exec(name)?.[1];
    // Gone already, when another run removed it meanwhile.
    const made = statSync(folder, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    if (owner === undefined || !running(Number(owner)) || Date.now() - made > KEY_LEFT_MS)
      rmSync(folder, { recursive: true, force: true });
  }
}

/** Puts the iPhone app of `tag`, whose commit is `sha`, on TestFlight; throws for any refusal or failure. */
export async function releaseIos(tag: string, sha: string, deps: IosDeps): Promise<void> {
  const { log } = deps;
  if (!deps.windowOpen)
    throw new Error("the publish window is closed, or the wrapper that checks it did not run");
  if (!isTag(tag))
    throw new Error(`${JSON.stringify(tag)} is not a tag of the form v<major>.<minor>.<patch>`);
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`${JSON.stringify(sha)} is not a commit's id`);
  // Here, not beside the key's writing: the run after a killed upload often finds the build at Apple and writes no key.
  removeLeftKeys(deps.temp);
  if (statSync(deps.folder, { throwIfNoEntry: false }) === undefined)
    return log(
      `the iPhone app of ${tag} was not released: there is no ${deps.folder}, which holds the identifiers for TestFlight (docs/releasing-the-app.md)`,
    );
  const ids = readIds(deps.folder);
  const version = tag.slice(1);

  // What a run makes on disk goes however it ends, a signal included: one of these folders holds the key.
  const folders = new Set<string>();
  const made = (prefix: string) => {
    // `mkdtemp` makes a folder of mode 700.
    const folder = mkdtempSync(join(deps.temp, prefix));
    folders.add(folder);
    return folder;
  };
  const remove = () => {
    for (const folder of folders) rmSync(folder, { recursive: true, force: true });
  };
  const abort = new AbortController();
  const stop = (name: NodeJS.Signals) => {
    abort.abort();
    remove();
    deps.exit(128 + constants.signals[name]);
  };
  // What a terminal, a closed session or a time limit ends a script with; SIGKILL cannot be caught.
  const stops = ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT", "SIGALRM"] as const;
  for (const name of stops) deps.signals.on(name, stop);
  try {
    const ran = await awaitRun(deps.run, deps.root, WORKFLOW, { tag, sha }, deps.sleep);
    const build = runNumber(ran.attempt, `${WORKFLOW.title} run with no readable attempt`);
    const { pem, key } = storedKey(deps);
    const done = () => {
      log(`build ${build} of ${version} is on TestFlight`);
      deleteArtifact(iosArtifact(tag), deps);
    };

    let state = await buildState(deps, ids, key, version, build);
    if (state === "PROCESSING") log(`Apple is processing build ${build} of ${version}: waiting`);
    for (let waited = 0; state === "PROCESSING"; waited += BUILD_POLL_MS) {
      if (waited >= PROCESSING_LIMIT_MS)
        throw new Error(
          `Apple is still processing build ${build} of ${version} after an hour: run release.sh again later`,
        );
      await deps.sleep(BUILD_POLL_MS);
      state = await buildState(deps, ids, key, version, build);
      // Apple held it a moment ago: an empty list now is no proof that it never got the upload.
      if (state === undefined)
        throw new Error(
          `Apple no longer lists build ${build} of ${version}, which it was processing: run release.sh again later`,
        );
    }
    if (state === "VALID") return done();
    if (state !== undefined) throw refused(state, build, version);

    const scratch = made("pardner-release-ios-");
    const { opened } = downloadBuilt(
      deps.run,
      deps.root,
      {
        ...WORKFLOW,
        artifact: iosArtifact(tag),
        file: iosArchiveZip(version),
        holds: ARCHIVE,
        plist: [ARCHIVE, ...ARCHIVE_APP, "Info.plist"],
        identifier: IOS_IDENTIFIER,
      },
      { tag, sha, scratch, log, runId: ran.id },
    );
    log(`signing build ${build} of ${version}`);
    signAdHoc(deps, sha, join(opened, ARCHIVE), scratch);
    const ipa = await exportIpa(deps, ids, join(opened, ARCHIVE), scratch, abort.signal);
    checkIpa(deps, ipa, scratch, { version, build, team: ids.TEAM_ID });

    log(`uploading build ${build} of ${version}`);
    const keys = made(`${KEY_FOLDER}${process.pid}-`);
    const file = join(keys, `AuthKey_${ids.KEY_ID}.p8`);
    writeFileSync(file, pem, { flag: "wx", mode: 0o600 });
    const sent = await deps.within(
      "/usr/bin/xcrun",
      [
        "altool",
        "--upload-package",
        ipa,
        "--wait",
        "--api-key",
        ids.KEY_ID,
        "--api-issuer",
        ids.ISSUER_ID,
        "--p8-file-path",
        file,
      ],
      { limitMs: UPLOAD_LIMIT_MS, log: join(scratch, "upload.log"), signal: abort.signal },
    );
    rmSync(keys, { recursive: true, force: true });
    const again = `run release.sh again, which asks Apple what became of build ${build} (some minutes later if Apple has not listed it yet)`;
    if (sent.timedOut) throw new Error(`the upload did not end in 60 minutes: ${again}`);
    // `--wait` prints the state as it changes: the last one is the result.
    const said = [...sent.output.matchAll(/PROCESSINGSTATE: (\w+)/g)].at(-1)?.[1];
    if (said === "FAILED" || said === "INVALID") throw refused(said, build, version);
    if (sent.code !== 0 || said !== "VALID")
      throw new Error(
        `altool did not report build ${build} of ${version} as VALID (it exited ${sent.code}): ${tail(sent.output)}\n${again}`,
      );
    done();
  } finally {
    for (const name of stops) deps.signals.off(name, stop);
    remove();
  }
}

/**
 * Stores the API key of the `.p8` file at `path` in its Keychain item and reads it back; only then does it say that the file
 * can be deleted, which it never does itself.
 */
export function storeApiKey(
  path: string,
  deps: {
    readonly run: Run;
    readonly runWithInput?: RunWithInput;
    readonly log: (line: string) => void;
  },
): void {
  const pem = readFileSync(path, "utf8");
  apiKeyOf(pem, path);
  const stored = Buffer.from(pem).toString("base64");
  storeInKeychain(stored, deps.runWithInput, {
    item: IOS_KEYCHAIN_ITEM,
    what: "API key",
    again: "run `store-key` again",
  });
  const read = readKeychain(deps.run, process.cwd(), IOS_KEYCHAIN_ITEM);
  if (read.code !== 0 || read.value.trim() !== stored)
    throw new Error(
      `the Keychain item ${IOS_KEYCHAIN_ITEM} does not read back as the key that was stored: keep ${path}`,
    );
  deps.log(
    `stored in the Keychain item ${IOS_KEYCHAIN_ITEM} and read back: now delete ${path}, the copy outside the Keychain`,
  );
}

if (import.meta.main) {
  const [first, second, ...rest] = process.argv.slice(2);
  if (first === undefined || second === undefined || rest.length > 0) {
    console.error(
      "usage: node desktop/build/release-ios.ts v<version> <commit> | store-key <file.p8>",
    );
    process.exit(2);
  }
  const log = (line: string) => console.log(line);
  try {
    if (first === "store-key") storeApiKey(second, { run: realRun, log });
    else
      await releaseIos(first, second, {
        run: realRun,
        within: runWithin,
        fetch,
        sleep: delay,
        root: join(import.meta.dirname, "..", ".."),
        folder: CONFIG_FOLDER,
        temp: tmpdir(),
        windowOpen: process.env.PARDNER_RELEASE_WINDOW_OPEN === "1",
        windowStillOpen: windowRecheck(process.env.PARDNER_RELEASE_WINDOW_CHECK, realRun),
        signals: process,
        exit: (code) => process.exit(code),
        log,
      });
  } catch (error) {
    console.error(`pardner: ${(error as Error).message}`);
    process.exit(1);
  }
}
