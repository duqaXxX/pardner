/**
 * Writes `dist/build.json` (`{"commit": "<short commit>"}`) for a package packed from a git
 * checkout, so that a bot run from a dev pack can tell the app which commit it is. `prepack`
 * runs it after the build; `npm-package.mjs` leaves the file out of the release package, so a
 * released bot sends no build.
 *
 * Plain JavaScript importing Node's standard library only, like the other scripts here.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The name of the file inside `dist`. */
export const BUILD_MARK = "build.json";

/**
 * The short commit at HEAD of the checkout `root` is (uncommitted edits are not shown), or null
 * when it is not one: not a git work tree, git is missing, or `root` sits inside another
 * repository (a source tarball unpacked in someone's checkout would carry that repository's commit).
 * @param {string} root
 * @returns {string | null}
 */
export function checkoutCommit(root) {
  try {
    // A hook or `rebase --exec` exports these: kept, git would answer for that repository.
    const env = { ...process.env };
    for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[name];
    /** @param {string[]} args */
    const git = (args) =>
      execFileSync("git", ["-C", root, ...args], {
        encoding: "utf8",
        env,
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    if (realpathSync(git(["rev-parse", "--show-toplevel"])) !== realpathSync(root)) return null;
    const commit = git(["rev-parse", "--short=7", "HEAD"]);
    return /^[0-9a-f]{7,40}$/.test(commit) ? commit : null;
  } catch {
    return null;
  }
}

/**
 * Writes `dist/build.json` under `root` when `root` is a git checkout, and removes a stale one
 * otherwise. Returns the commit written, or null when none was.
 * @param {{ root: string }} paths
 * @returns {string | null}
 */
export function writeBuildMark({ root }) {
  const file = join(root, "dist", BUILD_MARK);
  rmSync(file, { force: true });
  const commit = checkoutCommit(root);
  if (commit === null) return null;
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ commit })}\n`);
  return commit;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  writeBuildMark({ root: "." });
}
