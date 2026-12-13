/**
 * `node desktop/build/release-app.ts v<version> [--key <file>]`: publishes the signed app release of a tag (self-update design,
 * section 7), on the maintainer's Mac after the tag. Every step fails closed, and nothing reaches GitHub until the zip is packed,
 * signed and verified with the app's own function: the draft is made, filled, and published as the last act. The private key is
 * read here only, from a passphrase-encrypted file (`app-signing-key.ts`); no CI job holds it.
 *
 * The publish window is checked by a wrapper outside the repository, which sets `PARDNER_RELEASE_WINDOW_OPEN=1`; the script
 * refuses to run without it. Every `gh`, `git`, `npm`, `ditto` and `codesign` call goes through one injectable runner.
 */
import { spawnSync } from "node:child_process";
import { createHash, createPublicKey } from "node:crypto";
import {
  createReadStream,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readDeclaration } from "../../src/requires.ts";
import {
  encodeSigned,
  keyIdOf,
  MAX_SIZE,
  openManifest,
  signManifest,
} from "../main/app-manifest.ts";
import { DEFAULT_FOLDER, loadSigningKey } from "./app-signing-key.ts";
import { promptHidden } from "./passphrase.ts";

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
  readonly askPassphrase: () => Promise<string>;
  /** The main checkout: where the tag's worktree goes, and where `git` reads the tag. */
  readonly root: string;
  readonly keyPath: string;
  /** The wrapper's word that the publish window is open. */
  readonly windowOpen: boolean;
  /** Whether stdin is a terminal: the passphrase is asked there and nowhere else. */
  readonly interactive: boolean;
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

/** Makes the signed release of `tag`; throws, leaving at most a draft (named in the message), for any refusal or failure. */
export async function releaseApp(tag: string, deps: ReleaseDeps): Promise<void> {
  const { root, log } = deps;
  if (!deps.windowOpen)
    throw new Error("the publish window is closed, or the wrapper that checks it did not run");
  const named = TAG.exec(tag);
  if (named === null)
    throw new Error(`${JSON.stringify(tag)} is not a tag of the form v<major>.<minor>.<patch>`);
  const version = tag.slice(1);
  if (deps.platform !== "darwin" || deps.arch !== "arm64")
    throw new Error("only an arm64 Mac packs this release (x64 is not built)");

  const must = (file: string, args: string[], cwd = root): string => {
    const done = deps.run(file, args, cwd);
    if (done.code !== 0)
      throw new Error(
        `${file} ${args.slice(0, 3).join(" ")} failed: ${done.stderr.trim().slice(0, 400)}`,
      );
    return done.stdout;
  };
  const gh = (...args: string[]) => must("gh", [...args, "--repo", REPO]);

  // Everything that needs no packing and no passphrase comes first: the key file, and a terminal to ask its passphrase on.
  if (!(statSync(deps.keyPath, { throwIfNoEntry: false })?.isFile() ?? false))
    throw new Error(`the signing key ${deps.keyPath} does not exist or is not a file`);
  if (!deps.interactive) throw new Error("no terminal to ask the signing key's passphrase on");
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
  // The declaration reads a pre-release minimum that the signed manifest cannot hold: found here, not after the pack and the passphrase.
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

  const worktree = join(root, ".claude", "worktrees", `release-${tag}`);
  if (existsSync(worktree))
    throw new Error(`${worktree} exists from an earlier run: remove it first`);
  must("git", ["worktree", "add", "--detach", worktree, tag]);
  let out: string | undefined;
  try {
    out = mkdtempSync(join(tmpdir(), "pardner-release-"));
    log(`packing ${tag} in ${worktree}`);
    must("npm", ["ci"], worktree);
    must("npm", ["run", "electron:fetch"], worktree);
    if (must("git", ["status", "--porcelain"], worktree).trim() !== "")
      throw new Error(`the tree of ${tag} is not clean after npm ci`);
    must(
      process.execPath,
      [join(worktree, "desktop", "build", "pack.ts"), "release", out],
      worktree,
    );
    const app = join(out, APP);
    must("/usr/bin/codesign", ["--verify", "--strict", app]);
    const zip = join(out, `Pardner-${version}-arm64.zip`);
    must("/usr/bin/ditto", ["-c", "-k", "--keepParent", app, zip]);
    const size = statSync(zip).size;
    if (size === 0 || size > MAX_SIZE)
      throw new Error(`the zip is ${size} bytes: the app accepts 1 byte to 1 GiB`);
    const digest = await sha256(zip);

    // The passphrase is asked as late as it can be: after everything that can fail without it.
    // A failure of the file or the prompt keeps its own message; only the key's decryption is called a wrong passphrase.
    const pem = readFileSync(deps.keyPath, "utf8");
    const passphrase = await deps.askPassphrase();
    let privateKey: ReturnType<typeof loadSigningKey>;
    try {
      privateKey = loadSigningKey(pem, passphrase);
    } catch {
      throw new Error(
        `cannot open the signing key ${deps.keyPath}: a wrong passphrase, or the file is not a key`,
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
    const opened = openManifest(bytes, keys);
    if (!opened.ok || !encodeSigned(opened.manifest).equals(encodeSigned(manifest)))
      throw new Error("the signed manifest does not open as the app would open it");
    const manifestFile = join(out, MANIFEST_ASSET);
    writeFileSync(manifestFile, bytes);

    log(`signed ${tag}: ${size} bytes; making the draft`);
    try {
      gh("release", "create", tag, "--draft", "--verify-tag", "--title", tag, "--generate-notes");
      gh("release", "upload", tag, zip, manifestFile);
      // The last act: a draft is never the latest release, so no app sees a release without its assets.
      gh("release", "edit", tag, "--draft=false", "--latest");
    } catch (error) {
      throw new Error(
        `${(error as Error).message}\nA draft for ${tag} may exist: delete it with gh release delete ${tag} --repo ${REPO} before a rerun`,
      );
    }
    log(`published ${tag}`);
  } finally {
    const removed = deps.run("git", ["worktree", "remove", "--force", worktree], root);
    if (removed.code !== 0) log(`could not remove ${worktree}: remove it by hand`);
    if (out !== undefined) rmSync(out, { recursive: true, force: true });
  }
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
      askPassphrase: () => promptHidden("Passphrase of the signing key: "),
      root: join(import.meta.dirname, "..", ".."),
      keyPath,
      windowOpen: process.env.PARDNER_RELEASE_WINDOW_OPEN === "1",
      interactive: process.stdin.isTTY === true,
      platform: process.platform,
      arch: process.arch,
      log: (line) => console.log(line),
    });
  } catch (error) {
    console.error(`pardner: ${(error as Error).message}`);
    process.exit(1);
  }
}
