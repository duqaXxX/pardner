/**
 * `node desktop/build/build-release-zip.ts v<version> <out folder>`: packs the release set of a clean checkout of the tag and zips it
 * as `Pardner-<version>-arm64.zip` (app release in CI design, sections 3 and 7). It runs in CI's checkout of the tag, where
 * `npm ci` and `npm run electron:fetch` have already run; the signing key is nowhere near it, since the Mac that holds the key signs
 * the zip afterwards (`release-app.ts`). Every `git`, `node`, `codesign` and `ditto` call goes through one injectable runner.
 */
import { readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { MAX_SIZE } from "../main/app-manifest.ts";
import { zipName } from "../main/app-updater.ts";
import { APP, isTag, mustRun, type Run, realRun, sha256 } from "./release-tools.ts";

export interface ZipDeps {
  readonly run: Run;
  /** The checkout of the tag: where `git` runs and where `pack.ts` is read from. */
  readonly root: string;
  /** The Node that runs `pack.ts`. */
  readonly execPath: string;
  readonly platform: string;
  readonly arch: string;
}

export interface ZipResult {
  readonly zip: string;
  readonly size: number;
  readonly sha256: string;
}

/** Packs and zips the release set of `tag` into `outFolder`; throws, running nothing more, at the first refusal or failure. */
export async function buildReleaseZip(
  tag: string,
  outFolder: string,
  deps: ZipDeps,
): Promise<ZipResult> {
  if (deps.platform !== "darwin" || deps.arch !== "arm64")
    throw new Error("only an arm64 Mac packs this release (x64 is not built)");
  if (!isTag(tag))
    throw new Error(`${JSON.stringify(tag)} is not a tag of the form v<major>.<minor>.<patch>`);
  const version = tag.slice(1);
  const manifest = JSON.parse(readFileSync(join(deps.root, "package.json"), "utf8")) as {
    version?: unknown;
  };
  if (manifest.version !== version)
    throw new Error(`the tag ${tag} does not name package.json's version ${manifest.version}`);

  const must = mustRun(deps.run, deps.root);
  // CI has run `npm ci` and `electron:fetch` by now: a file they changed, or a stray one, would ship in a zip no commit describes.
  if (must("git", ["status", "--porcelain"]).trim() !== "")
    throw new Error(`the tree of ${tag} is not clean`);

  // Absolute, since the runner's cwd is the root and the caller's is not.
  const out = resolve(outFolder);
  must(deps.execPath, [join(deps.root, "desktop", "build", "pack.ts"), "release", out]);
  const app = join(out, APP);
  must("/usr/bin/codesign", ["--verify", "--strict", app]);
  const zip = join(out, zipName(version));
  must("/usr/bin/ditto", ["-c", "-k", "--keepParent", app, zip]);
  const size = statSync(zip).size;
  if (size === 0 || size > MAX_SIZE)
    throw new Error(`the zip is ${size} bytes: the app accepts 1 byte to 1 GiB`);
  return { zip, size, sha256: (await sha256(zip)).toString("hex") };
}

/** The one line the job prints: the zip's name, size and SHA-256. */
export function summaryLine(result: ZipResult): string {
  return `${basename(result.zip)} size=${result.size} sha256=${result.sha256}`;
}

if (import.meta.main) {
  const [tag, out, ...rest] = process.argv.slice(2);
  if (tag === undefined || out === undefined || rest.length > 0) {
    console.error("usage: node desktop/build/build-release-zip.ts v<version> <out folder>");
    process.exit(2);
  }
  try {
    const result = await buildReleaseZip(tag, out, {
      run: realRun,
      root: join(import.meta.dirname, "..", ".."),
      execPath: process.execPath,
      platform: process.platform,
      arch: process.arch,
    });
    console.log(summaryLine(result));
  } catch (error) {
    console.error(`pardner: ${(error as Error).message}`);
    process.exit(1);
  }
}
