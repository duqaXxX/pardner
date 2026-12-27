/**
 * What the release scripts share (`build-release-zip.ts` in CI; `release-app.ts` and `release-ios.ts` on the key holder's
 * Mac): the tag's form, the app's name, how a program is run, how a file is hashed, how a tag's CI run is waited for, how CI's
 * artifact is taken (from the one successful run of the tag's commit, verified against its attestation before anything in it is
 * read), and how that artifact is deleted once it is released.
 *
 * The wrapper of a release, outside the repository, runs two of these as commands:
 * `node desktop/build/release-tools.ts wait v<version> <commit> <workflow file> <workflow title>` and
 * `node desktop/build/release-tools.ts delete-artifact <artifact name>`, the latter with `PARDNER_RELEASE_WINDOW_CHECK`.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, lstatSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isRecord } from "../../src/values.ts";
import { isReleaseVersion } from "../main/app-manifest.ts";

export const APP = "Pardner.app";
/** The repository the releases are made from. */
export const REPO = "duqaXxX/pardner";

const RUN_POLL_MS = 15_000;
const RUN_APPEARS_MS = 600_000;
const RUN_ENDS_MS = 3_600_000;

/** Whether `tag` names a release: `v` and a version a manifest can hold. */
export const isTag = (tag: string) => tag.startsWith("v") && isReleaseVersion(tag.slice(1));

export interface Output {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}
/** Runs one program with its arguments (no shell) and never throws on a non-zero exit. */
export type Run = (file: string, args: readonly string[], cwd?: string) => Output;

/** The real runner: no shell, large output allowed. */
export const realRun: Run = (file, args, cwd) => {
  const done = spawnSync(file, args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return {
    code: done.status ?? 1,
    stdout: done.stdout ?? "",
    stderr: done.stderr || String(done.error ?? ""),
  };
};

/** `run` in `cwd`, answering what the program printed and throwing when it fails. */
export function mustRun(run: Run, cwd: string): (file: string, args: string[]) => string {
  return (file, args) => {
    const done = run(file, args, cwd);
    if (done.code !== 0)
      throw new Error(
        `${file} ${args.slice(0, 3).join(" ")} failed: ${done.stderr.trim().slice(0, 400)}`,
      );
    return done.stdout;
  };
}

/** `gh` in `root`, on the releases' repository, throwing when it fails. */
export function ghOn(run: Run, root: string): (...args: string[]) => string {
  const must = mustRun(run, root);
  return (...args) => must("gh", [...args, "--repo", REPO]);
}

/** Whether `entry`, a run as `gh run list --json status,conclusion` gives it, ended well. */
const succeeded = (
  entry: unknown,
): entry is Record<string, unknown> & { status: "completed"; conclusion: "success" } =>
  isRecord(entry) && entry.status === "completed" && entry.conclusion === "success";

/** The SHA-256 of the file at `path`, read as a stream. */
export async function sha256(path: string): Promise<Buffer> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest();
}

/** `text` read as JSON; throws, naming the program that printed it as `what`, when it is none. */
export function json(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${what} gave no JSON`);
  }
}

/** The value of `key` in the property list at `path`, as `plutil` prints it. */
export function plistValue(run: Run, cwd: string, path: string, key: string): string {
  return mustRun(run, cwd)("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", path]).trim();
}

/**
 * Opens the zip at `zip` into the new folder `into` and throws unless the folder `within` of it holds `holds` alone, and the
 * app there has this identifier and version. `plist` is the app's `Info.plist` from `into`; `holder` and `of` word the messages.
 */
export function openApp(
  run: Run,
  root: string,
  zip: string,
  into: string,
  app: {
    readonly within: readonly string[];
    readonly holds: string;
    readonly plist: readonly string[];
    readonly identifier: string;
    readonly version: string;
    readonly holder: string;
    readonly of: string;
  },
): void {
  // A new empty folder, so that the zip is the whole of what is in it.
  mkdirSync(into);
  mustRun(run, root)("/usr/bin/ditto", ["-x", "-k", zip, into]);
  const folder = join(into, ...app.within);
  const entries = existsSync(folder) ? readdirSync(folder) : [];
  if (entries.length !== 1 || entries[0] !== app.holds)
    throw new Error(`${app.holder} does not hold ${app.holds} alone`);
  const { identifier, version } = app;
  checkBundle(run, root, join(into, ...app.plist), { identifier, version, of: `the ${app.of}` });
}

/** Throws unless the bundle whose `Info.plist` is `plist` is this version of this identifier. */
export function checkBundle(
  run: Run,
  root: string,
  plist: string,
  { identifier, version, of }: { identifier: string; version: string; of: string },
): void {
  if (plistValue(run, root, plist, "CFBundleIdentifier") !== identifier)
    throw new Error(`${of}'s identifier is not ${identifier}`);
  if (plistValue(run, root, plist, "CFBundleShortVersionString") !== version)
    throw new Error(`${of}'s version is not ${version}`);
}

/** The artifact a release workflow leaves for the key holder's Mac: one zip that holds one app. */
export interface BuiltArtifact {
  /** The workflow's file, and its `name:`, which the messages use. */
  readonly workflow: string;
  readonly title: string;
  readonly artifact: string;
  /** The one file of the artifact. */
  readonly file: string;
  /** The one entry at the top of the zip, and the app's `Info.plist` from the folder the zip is opened in. */
  readonly holds: string;
  readonly plist: readonly string[];
  readonly identifier: string;
  /** Throws to refuse a zip of this size before it is looked at further. */
  readonly checkSize?: (bytes: number) => void;
}

/** `value`, a positive number `gh` gives of a run; throws, saying `lacking`, for anything else. */
export function runNumber(value: unknown, lacking: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0)
    throw new Error(`gh run list gave a ${lacking}`);
  return value;
}

const runId = (entry: Record<string, unknown>, title: string) =>
  runNumber(entry.databaseId, `${title} run with no readable id`);

/** The runs of `workflow` on the commit `sha`, as `gh run list` gives them. */
function runsOf(run: Run, root: string, workflow: string, sha: string): unknown {
  const gh = ghOn(run, root);
  return json(
    gh(
      "run",
      "list",
      "--workflow",
      workflow,
      "--commit",
      sha,
      "--json",
      "databaseId,status,conclusion,attempt,url",
    ),
    "gh run list",
  );
}

/** The id of the one run of the tag's commit, a successful one; asks once, so it is for a run that has ended. */
export function endedRun(
  run: Run,
  root: string,
  { workflow, title }: Pick<BuiltArtifact, "workflow" | "title">,
  { tag, sha }: { readonly tag: string; readonly sha: string },
): number {
  const runs = runsOf(run, root, workflow, sha);
  const only = Array.isArray(runs) && runs.length === 1 ? (runs[0] as unknown) : undefined;
  if (!succeeded(only))
    throw new Error(
      `there is not exactly one ${title} run on ${tag} (${sha.slice(0, 8)}), and a successful one`,
    );
  return runId(only, title);
}

/**
 * Waits for the one run of `workflow` on the tag's commit to succeed, ten minutes for it to appear and an hour for it to end.
 * Throws when it does not, and for two runs, since which of them built what is released is then not known.
 */
export async function awaitRun(
  run: Run,
  root: string,
  { workflow, title }: Pick<BuiltArtifact, "workflow" | "title">,
  { tag, sha }: { readonly tag: string; readonly sha: string },
  sleep: (ms: number) => Promise<unknown>,
): Promise<{ id: number; attempt: unknown; url: unknown }> {
  let waited = 0;
  // A run once listed may be missing from a later answer of GitHub; it is still waited for.
  let seen = false;
  for (;;) {
    const runs = runsOf(run, root, workflow, sha);
    if (!Array.isArray(runs)) throw new Error("gh run list gave a list this script cannot read");
    if (runs.length > 1)
      throw new Error(`${tag} has ${runs.length} runs of ${title}, and one is expected`);
    const only = runs[0] as unknown;
    seen ||= only !== undefined;
    if (isRecord(only) && only.status === "completed") {
      if (!succeeded(only))
        throw new Error(
          `${title} ended ${only.conclusion}: ${only.url} (re-run it, then release.sh again)`,
        );
      return { id: runId(only, title), attempt: only.attempt, url: only.url };
    }
    if (!seen && waited >= RUN_APPEARS_MS)
      throw new Error(`${title} has no run on ${tag} after ten minutes`);
    if (waited >= RUN_ENDS_MS) throw new Error(`${title} did not end within an hour`);
    await sleep(RUN_POLL_MS);
    waited += RUN_POLL_MS;
  }
}

/**
 * Downloads into `scratch` the zip of the one successful run of the tag's commit, checks that the run's workflow built it
 * from `tag` at `sha`, opens it in a folder of its own and checks the app's identifier and version. Throws for any other
 * answer; returns the zip and the folder it was opened in. `runId` is that run's, when the caller has waited for it.
 */
export function downloadBuilt(
  run: Run,
  root: string,
  built: BuiltArtifact,
  at: {
    readonly tag: string;
    readonly sha: string;
    readonly scratch: string;
    readonly log: (line: string) => void;
    readonly runId?: number;
  },
): { zip: string; opened: string } {
  const { tag, sha, scratch } = at;
  const must = mustRun(run, root);
  const gh = ghOn(run, root);
  const id = at.runId ?? endedRun(run, root, built, at);

  const downloads = join(scratch, "download");
  mkdirSync(downloads);
  at.log(`downloading the zip of ${tag} from run ${id}`);
  gh("run", "download", String(id), "--name", built.artifact, "--dir", downloads);
  const files = readdirSync(downloads, { recursive: true }).filter(
    (entry) => !lstatSync(join(downloads, String(entry))).isDirectory(),
  );
  const zip = join(downloads, String(files[0]));
  if (files.length !== 1 || basename(zip) !== built.file || !lstatSync(zip).isFile())
    throw new Error(`the run's artifact is not exactly one file ${built.file}`);
  built.checkSize?.(statSync(zip).size);

  // The zip is what this workflow built from this tag's commit (gh pins what it checks; it is in "public preview"),
  // and only then is it opened, and the app read the way the system reads it.
  must("gh", [
    "attestation",
    "verify",
    zip,
    "--repo",
    REPO,
    "--signer-workflow",
    `${REPO}/.github/workflows/${built.workflow}`,
    "--source-ref",
    `refs/tags/${tag}`,
    "--source-digest",
    sha,
    "--deny-self-hosted-runners",
  ]);
  const opened = join(scratch, "bundle");
  openApp(run, root, zip, opened, {
    within: [],
    holds: built.holds,
    plist: built.plist,
    identifier: built.identifier,
    version: tag.slice(1),
    holder: "the zip",
    of: "bundle",
  });
  return { zip, opened };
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

/**
 * Deletes CI's copies of the artifact `name`, which have nothing left to do once it is released. It is a write to GitHub, so
 * the window is checked again. It never throws: the release is done by now, and a copy expires by itself.
 */
export function deleteArtifact(
  name: string,
  deps: {
    readonly run: Run;
    readonly root: string;
    readonly windowStillOpen: () => boolean;
    readonly log: (line: string) => void;
  },
): void {
  const { run, root, log } = deps;
  const expires = "expires on its own after seven days";
  try {
    if (!deps.windowStillOpen()) {
      log(`the publish window closed: CI's artifact ${name} ${expires}`);
      return;
    }
    const listed = run(
      "gh",
      [
        "api",
        `repos/${REPO}/actions/artifacts?name=${encodeURIComponent(name)}&per_page=100`,
        "--jq",
        ".artifacts[].id",
      ],
      root,
    );
    if (listed.code !== 0) {
      log(`could not list CI's artifacts: ${name} ${expires}`);
      return;
    }
    for (const id of listed.stdout.split("\n").filter(Boolean)) {
      const done = run(
        "gh",
        ["api", "-X", "DELETE", `repos/${REPO}/actions/artifacts/${id}`],
        root,
      );
      log(
        done.code === 0
          ? `deleted CI's artifact ${name} (${id})`
          : `could not delete CI's artifact ${id}: it ${expires}`,
      );
    }
  } catch (error) {
    log(`could not delete CI's artifact ${name}, which ${expires}: ${(error as Error).message}`);
  }
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  const root = join(import.meta.dirname, "..", "..");
  const log = (line: string) => console.log(line);
  const takes = command === "wait" ? 4 : command === "delete-artifact" ? 1 : undefined;
  // An empty name would list every artifact of the repository.
  if (args.length !== takes || !args.every(Boolean)) {
    console.error(
      "usage: node desktop/build/release-tools.ts wait v<version> <commit> <workflow file> <workflow title> | delete-artifact <name>",
    );
    process.exit(2);
  }
  try {
    if (command === "wait") {
      const [tag, sha, workflow, title] = args as [string, string, string, string];
      const { url } = await awaitRun(realRun, root, { workflow, title }, { tag, sha }, delay);
      log(`${title} succeeded: ${url}`);
    } else
      deleteArtifact(args[0] as string, {
        run: realRun,
        root,
        windowStillOpen: windowRecheck(process.env.PARDNER_RELEASE_WINDOW_CHECK, realRun),
        log,
      });
  } catch (error) {
    console.error(`pardner: ${(error as Error).message}`);
    process.exit(1);
  }
}
