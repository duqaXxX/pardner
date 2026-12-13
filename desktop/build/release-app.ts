/**
 * `node desktop/build/release-app.ts v<version> [--key <file>]`: signs and publishes the app release of a tag (app release in CI
 * design, sections 2, 3 and 7), on the key holder's Mac after the tag. CI builds and attests the zip (`release-app.yml`); this
 * script downloads it, checks that the attestation names this repository's workflow, the tag and its commit, checks the bundle,
 * signs the manifest with the key and publishes the GitHub Release. Every step fails closed, and nothing reaches GitHub until the
 * manifest is signed and opened with the app's own function: the draft is made, filled, and published as the last act. The
 * private key is read here only, from a passphrase-encrypted file (`app-signing-key.ts`) whose passphrase is the Keychain item
 * `pardner-release-passphrase`; no CI job holds either.
 *
 * The publish window is checked by a wrapper outside the repository, which sets `PARDNER_RELEASE_WINDOW_OPEN=1`; the script
 * refuses to run without it, and asks the program named by `PARDNER_RELEASE_WINDOW_CHECK` (exit 0: open, with the wrapper's
 * margin) before the draft and before the publication. Every `gh`, `git`, `ditto`, `plutil`, `codesign` and `security` call goes
 * through one injectable runner.
 */
import { spawnSync } from "node:child_process";
import { createHash, createPublicKey } from "node:crypto";
import {
  createReadStream,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { readDeclaration } from "../../src/requires.ts";
import {
  encodeSigned,
  keyIdOf,
  MAX_SIZE,
  openManifest,
  signManifest,
} from "../main/app-manifest.ts";
import { RELEASE_IDENTIFIER } from "../main/app-updater.ts";
import { DEFAULT_FOLDER, KEYCHAIN_ITEM, loadSigningKey } from "./app-signing-key.ts";

const REPO = "duqaXxX/pardner";
const TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const KEYS_FILE = "desktop/main/update-keys.ts";
const APP = "Pardner.app";
const MANIFEST_ASSET = "app-manifest-arm64.bin";
// `gh release list` stops here; a list that long may hide the release this run would duplicate.
const MOST_RELEASES = 1000;

export interface Output {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}
/** Runs one program with its arguments (no shell) and never throws on a non-zero exit. */
export type Run = (file: string, args: readonly string[], cwd?: string) => Output;

export interface ReleaseDeps {
  readonly run: Run;
  /** The main checkout: where `git` reads the tag. */
  readonly root: string;
  readonly keyPath: string;
  /** The wrapper's word that the publish window is open. */
  readonly windowOpen: boolean;
  /** Asks again, with the wrapper's margin: the wait and the upload can pass the start of the closed hours. */
  readonly windowStillOpen: () => boolean;
  readonly platform: string;
  readonly arch: string;
  readonly log: (line: string) => void;
}

/** One double-quoted base64 string: the only thing a key list may hold. */
const KEY_LITERAL = '"[A-Za-z0-9+/]+={0,2}"';
/**
 * The whole file or nothing: at most one leading block comment, then the one declaration of `UPDATE_KEYS` holding base64 literals
 * separated by commas, then the end. Nothing else can be in the text, so no expression after the list, no second declaration, no
 * template, string or comment that hides one, and no spelling of the name that an import reads differently.
 */
const KEYS_SHAPE = new RegExp(
  `^\\s*(?:/\\*(?:(?!\\*/)[\\s\\S])*\\*/\\s*)?export const UPDATE_KEYS(?::\\s*readonly string\\[\\])?\\s*=\\s*\\[\\s*((?:${KEY_LITERAL}\\s*,\\s*)*(?:${KEY_LITERAL}(?:\\s*,)?\\s*)?)\\](?:\\s*;)?\\s*$`,
);

/**
 * The keys of a `update-keys.ts` text, never by importing it, since the file is a tag's, not this checkout's. Throws unless the
 * text is exactly the shape `KEYS_SHAPE` describes, so that a changed shape stops the release instead of being read differently
 * than the app's import reads it.
 */
export function parseUpdateKeys(source: string): string[] {
  const list = KEYS_SHAPE.exec(source)?.[1];
  if (list === undefined)
    throw new Error(
      "update-keys.ts is not one declaration of UPDATE_KEYS holding only double-quoted base64 keys",
    );
  return [...list.matchAll(/"([^"]+)"/g)].map((match) => match[1] as string);
}

/** Whether plain `x.y.z` `version` is strictly above `previous`, compared number by number (the app's own grammar, `app-manifest.ts`). */
export function versionIsAbove(version: string, previous: string): boolean {
  const parts = (text: string) => text.split(".").map(BigInt);
  const [now, before] = [parts(version), parts(previous)];
  for (const [at, part] of now.entries()) {
    const other = before[at] as bigint;
    if (part !== other) return part > other;
  }
  return false;
}

/** The keys of `source`, each checked as a P-256 key. */
function carriedKeys(source: string, where: string): string[] {
  let keys: string[];
  try {
    keys = parseUpdateKeys(source);
    for (const key of keys) {
      const spki = Buffer.from(key, "base64");
      if (spki.toString("base64") !== key) throw new Error("a key is not canonical base64");
      keyIdOf(spki);
    }
  } catch (error) {
    throw new Error(`${where}: ${(error as Error).message}`);
  }
  if (keys.length > 2) throw new Error(`${where} carries more than two keys`);
  if (new Set(keys).size !== keys.length) throw new Error(`${where} carries a key twice`);
  return keys;
}

function json(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${what} gave no JSON`);
  }
}

async function sha256(path: string): Promise<Buffer> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest();
}

/** Signs and publishes the release of `tag`; throws, leaving at most a draft (named in the message), for any refusal or failure. */
export async function releaseApp(tag: string, deps: ReleaseDeps): Promise<void> {
  const { root, log } = deps;
  if (!deps.windowOpen)
    throw new Error("the publish window is closed, or the wrapper that checks it did not run");
  const named = TAG.exec(tag);
  if (named === null)
    throw new Error(`${JSON.stringify(tag)} is not a tag of the form v<major>.<minor>.<patch>`);
  const version = tag.slice(1);
  if (deps.platform !== "darwin" || deps.arch !== "arm64")
    throw new Error("only an arm64 Mac signs this release (x64 is not built)");

  const must = (file: string, args: string[], cwd = root): string => {
    const done = deps.run(file, args, cwd);
    if (done.code !== 0)
      throw new Error(
        `${file} ${args.slice(0, 3).join(" ")} failed: ${done.stderr.trim().slice(0, 400)}`,
      );
    return done.stdout;
  };
  const gh = (...args: string[]) => must("gh", [...args, "--repo", REPO]);

  // Everything that needs no download and no passphrase comes first: the key file.
  if (!(statSync(deps.keyPath, { throwIfNoEntry: false })?.isFile() ?? false))
    throw new Error(`the signing key ${deps.keyPath} does not exist or is not a file`);
  const sha = must("git", ["rev-parse", "--verify", "--quiet", `${tag}^{commit}`]).trim();
  must("git", ["fetch", "--no-tags", "origin", "main"]);
  const ancestry = deps.run("git", ["merge-base", "--is-ancestor", sha, "origin/main"], root);
  if (ancestry.code === 1) throw new Error(`${tag} is not on main`);
  if (ancestry.code !== 0)
    throw new Error(`git merge-base failed: ${ancestry.stderr.trim().slice(0, 400)}`);

  const runs = json(
    gh("run", "list", "--workflow", "release.yml", "--commit", sha, "--json", "status,conclusion"),
    "gh run list",
  );
  const success = (entry: unknown) =>
    typeof entry === "object" &&
    entry !== null &&
    (entry as Record<string, unknown>).status === "completed" &&
    (entry as Record<string, unknown>).conclusion === "success";
  if (!Array.isArray(runs) || runs.length === 0 || !runs.every(success))
    throw new Error(`the Release run on ${tag} (${sha.slice(0, 8)}) is not a success`);

  const listed = json(
    gh("release", "list", "--json", "tagName,isDraft,isLatest", "--limit", String(MOST_RELEASES)),
    "gh release list",
  );
  if (
    !Array.isArray(listed) ||
    listed.length >= MOST_RELEASES ||
    !listed.every(
      (entry) =>
        typeof entry?.tagName === "string" &&
        typeof entry.isDraft === "boolean" &&
        typeof entry.isLatest === "boolean",
    )
  )
    throw new Error(
      `gh release list gave a list this script cannot read (or ${MOST_RELEASES} releases or more)`,
    );
  const releases = listed as { tagName: string; isDraft: boolean; isLatest: boolean }[];
  const existing = releases.find((release) => release.tagName === tag);
  if (existing?.isDraft)
    throw new Error(
      `a draft for ${tag} exists: delete it (gh release delete ${tag} --repo ${REPO}), then run again`,
    );
  if (existing) throw new Error(`${tag} is already published`);

  const manifestOfTag = json(
    must("git", ["show", `${tag}:package.json`]),
    `${tag}'s package.json`,
  ) as Record<string, unknown>;
  if (
    typeof manifestOfTag !== "object" ||
    manifestOfTag === null ||
    manifestOfTag.version !== version
  )
    throw new Error(`${tag}'s package.json does not hold version ${version}`);
  const declaration = readDeclaration(manifestOfTag.pardner, version);
  if (declaration.kind === "unknown")
    throw new Error(`${tag}'s pardner.requires declaration does not read`);
  const minimums = declaration.kind === "declared" ? declaration.requires.app : undefined;
  // The declaration reads a pre-release minimum that the signed manifest cannot hold: found here, not after the download and the passphrase.
  for (const [field, value] of [
    ["bot", minimums?.bot],
    ["relay", minimums?.relay],
  ] as const)
    try {
      encodeSigned({
        keyId: new Uint8Array(32),
        version,
        arch: 1,
        size: 1,
        sha256: new Uint8Array(32),
        botMin: field === "bot" ? (value ?? "") : "",
        relayMin: field === "relay" ? (value ?? "") : "",
      });
    } catch {
      throw new Error(
        `${tag}'s pardner.requires.app.${field} minimum ${JSON.stringify(value)} is not a plain x.y.z version: the signed manifest cannot hold it`,
      );
    }

  // Section 6: the first key of the tag signs, and the previous release must carry it, so that its app can verify this release.
  const keys = carriedKeys(must("git", ["show", `${tag}:${KEYS_FILE}`]), `${KEYS_FILE} of ${tag}`);
  const signer = keys[0];
  if (signer === undefined)
    throw new Error(`${tag} carries no key in ${KEYS_FILE}: nothing could verify its manifest`);
  const published = releases.filter((release) => !release.isDraft);
  if (published.length > 0) {
    const previous = published.find((release) => release.isLatest);
    if (previous === undefined)
      throw new Error(
        "published releases exist and none is the latest: the apps' source of updates is not known",
      );
    // The tag reaches `git show` below, and the version is compared before anything is made: a lower tag would be marked latest.
    if (!TAG.test(previous.tagName))
      throw new Error(
        `the latest release's tag ${JSON.stringify(previous.tagName)} is not of the form v<major>.<minor>.<patch>`,
      );
    if (!versionIsAbove(version, previous.tagName.slice(1)))
      throw new Error(
        `${tag} is not above the latest release ${previous.tagName}: it would be marked latest and every app would see the older release (delete or fix the later release first)`,
      );
    const earlier = deps.run("git", ["show", `${previous.tagName}:${KEYS_FILE}`], root);
    if (earlier.code !== 0)
      throw new Error(
        `cannot read ${KEYS_FILE} of the latest release ${previous.tagName} (is its tag fetched?)`,
      );
    if (!carriedKeys(earlier.stdout, `${KEYS_FILE} of ${previous.tagName}`).includes(signer))
      throw new Error(
        `the latest release ${previous.tagName} does not carry ${tag}'s first key: its app could not verify this release`,
      );
  }

  // Step 4: the zip CI built, from the one successful run of the tag's commit, into a folder no one else has written to.
  const appRuns = json(
    gh(
      "run",
      "list",
      "--workflow",
      "release-app.yml",
      "--commit",
      sha,
      "--json",
      "databaseId,status,conclusion",
    ),
    "gh run list",
  );
  if (!Array.isArray(appRuns) || appRuns.length !== 1 || !success(appRuns[0]))
    throw new Error(
      `there is not exactly one Release app run on ${tag} (${sha.slice(0, 8)}), and a successful one`,
    );
  const runId = (appRuns[0] as { databaseId?: unknown }).databaseId;
  if (typeof runId !== "number" || !Number.isSafeInteger(runId) || runId <= 0)
    throw new Error("gh run list gave a Release app run with no readable id");

  const scratch = mkdtempSync(join(tmpdir(), "pardner-release-"));
  try {
    const downloads = join(scratch, "download");
    mkdirSync(downloads);
    log(`downloading the zip of ${tag} from run ${runId}`);
    gh("run", "download", String(runId), "--name", `pardner-app-${tag}`, "--dir", downloads);
    const zipName = `Pardner-${version}-arm64.zip`;
    const files = readdirSync(downloads, { recursive: true }).filter(
      (entry) => !lstatSync(join(downloads, String(entry))).isDirectory(),
    );
    const zip = join(downloads, String(files[0]));
    if (files.length !== 1 || basename(zip) !== zipName || !lstatSync(zip).isFile())
      throw new Error(`the run's artifact is not exactly one file ${zipName}`);
    const size = statSync(zip).size;
    if (size === 0 || size > MAX_SIZE)
      throw new Error(`the zip is ${size} bytes: the app accepts 1 byte to 1 GiB`);

    // Step 5: the zip is what this workflow built from this tag's commit (gh pins what it checks; it is in "public preview"),
    // and only then is it opened, and the bundle read the way the app reads it.
    must("gh", [
      "attestation",
      "verify",
      zip,
      "--repo",
      REPO,
      "--signer-workflow",
      `${REPO}/.github/workflows/release-app.yml`,
      "--source-ref",
      `refs/tags/${tag}`,
      "--source-digest",
      sha,
      "--deny-self-hosted-runners",
    ]);
    // A new empty folder, so that the zip is the whole of what is in it.
    const opened = join(scratch, "bundle");
    mkdirSync(opened);
    must("/usr/bin/ditto", ["-x", "-k", zip, opened]);
    const bundles = readdirSync(opened);
    if (bundles.length !== 1 || bundles[0] !== APP)
      throw new Error(`the zip does not hold ${APP} alone`);
    const app = join(opened, APP);
    const plist = (key: string) =>
      must("/usr/bin/plutil", [
        "-extract",
        key,
        "raw",
        "-o",
        "-",
        join(app, "Contents", "Info.plist"),
      ]).trim();
    if (plist("CFBundleIdentifier") !== RELEASE_IDENTIFIER)
      throw new Error(`the bundle's identifier is not ${RELEASE_IDENTIFIER}`);
    if (plist("CFBundleShortVersionString") !== version)
      throw new Error(`the bundle's version is not ${version}`);
    must("/usr/bin/codesign", ["--verify", "--strict", app]);
    const digest = await sha256(zip);

    // Step 6: the passphrase comes from the Keychain, as late as it can: after everything that can fail without it. It is
    // never an argument, never logged and never in a message (an error here is worded without the tool's own text).
    const pem = readFileSync(deps.keyPath, "utf8");
    const read = deps.run(
      "/usr/bin/security",
      ["find-generic-password", "-s", KEYCHAIN_ITEM, "-w"],
      root,
    );
    const passphrase = read.stdout.replace(/\n$/, "");
    if (read.code !== 0 || passphrase === "")
      throw new Error(
        `cannot read the passphrase from the Keychain item ${KEYCHAIN_ITEM} (security exited ${read.code}): is the Keychain locked, or the item missing?`,
      );
    let privateKey: ReturnType<typeof loadSigningKey>;
    try {
      privateKey = loadSigningKey(pem, passphrase);
    } catch {
      throw new Error(
        `cannot open the signing key ${deps.keyPath}: the Keychain item ${KEYCHAIN_ITEM} holds a wrong passphrase, or the file is not a key`,
      );
    }
    const spki = createPublicKey(privateKey).export({ type: "spki", format: "der" });
    if (spki.toString("base64") !== signer)
      throw new Error(
        `the key ${deps.keyPath} is not the first key of ${KEYS_FILE} at ${tag}: only that key signs`,
      );
    const manifest = {
      keyId: keyIdOf(spki),
      version,
      arch: 1,
      size,
      sha256: digest,
      botMin: minimums?.bot ?? "",
      relayMin: minimums?.relay ?? "",
    } as const;
    const bytes = signManifest(manifest, privateKey);
    // The app's own function, under the keys the tag carries: what an app would do with it.
    const decoded = openManifest(bytes, keys);
    if (!decoded.ok || !encodeSigned(decoded.manifest).equals(encodeSigned(manifest)))
      throw new Error("the signed manifest does not open as the app would open it");
    const manifestFile = join(scratch, MANIFEST_ASSET);
    writeFileSync(manifestFile, bytes);

    // Step 7. The wait and the build can pass 09:00, and so can an upload: the window is read again before the first write
    // and before the call that publishes. A rerun signs again; the first signature was never public.
    const closed = (where: string) =>
      new Error(
        `the publish window closed ${where}: nothing was published, run again when it is open`,
      );
    if (!deps.windowStillOpen()) throw closed("before the draft");
    log(`signed ${tag}: ${size} bytes; making the draft`);
    try {
      gh("release", "create", tag, "--draft", "--verify-tag", "--title", tag, "--generate-notes");
      gh("release", "upload", tag, zip, manifestFile);
    } catch (error) {
      throw new Error(
        `${(error as Error).message}\nA draft for ${tag} may exist: delete it with gh release delete ${tag} --repo ${REPO} before a rerun`,
      );
    }
    if (!deps.windowStillOpen())
      throw new Error(
        `${closed("while the draft was filled").message}\nA draft for ${tag} exists: delete it with gh release delete ${tag} --repo ${REPO} before a rerun`,
      );
    try {
      // The last act: a draft is never the latest release, so no app sees a release without its assets. The title is the one the draft
      // already has, passed again on purpose: a `gh` wrapper that reads the text a command publishes refuses an edit with none on its command line.
      gh("release", "edit", tag, "--draft=false", "--latest", "--title", tag);
    } catch (error) {
      throw new Error(
        `${(error as Error).message}\nA draft for ${tag} may exist: delete it with gh release delete ${tag} --repo ${REPO} before a rerun`,
      );
    }
    log(`published ${tag}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * The recheck of the publish window: runs the wrapper's program `check` (exit 0 means open, with the wrapper's margin). The rule
 * itself is private and stays outside the repository; with no program named the recheck throws, saying so, since "closed" would be false.
 */
export function windowRecheck(check: string | undefined, run: Run): () => boolean {
  return () => {
    if (check === undefined || check === "")
      throw new Error(
        "no program checks the publish window again: the wrapper must set PARDNER_RELEASE_WINDOW_CHECK (exit 0 when open)",
      );
    return run(check, []).code === 0;
  };
}

/** The real runner: no shell, large output allowed. */
const realRun: Run = (file, args, cwd) => {
  const done = spawnSync(file, args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return {
    code: done.status ?? 1,
    stdout: done.stdout ?? "",
    stderr: done.stderr || String(done.error ?? ""),
  };
};

if (import.meta.main) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--key");
  const keyPath = at >= 0 ? args.splice(at, 2)[1] : join(DEFAULT_FOLDER, "current.pem");
  const [tag, ...rest] = args;
  if (tag === undefined || rest.length > 0 || keyPath === undefined) {
    console.error("usage: node desktop/build/release-app.ts v<version> [--key <file>]");
    process.exit(2);
  }
  try {
    await releaseApp(tag, {
      run: realRun,
      root: join(import.meta.dirname, "..", ".."),
      keyPath,
      windowOpen: process.env.PARDNER_RELEASE_WINDOW_OPEN === "1",
      // The wrapper's own program, so that the private rule stays outside the repository; with none named, nothing may publish.
      windowStillOpen: windowRecheck(process.env.PARDNER_RELEASE_WINDOW_CHECK, realRun),
      platform: process.platform,
      arch: process.arch,
      log: (line) => console.log(line),
    });
  } catch (error) {
    console.error(`pardner: ${(error as Error).message}`);
    process.exit(1);
  }
}
