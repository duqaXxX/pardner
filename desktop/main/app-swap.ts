/**
 * The swap that replaces the running app (self-update design, section 7, step 5) and what a launch does about the last one: the helper's
 * text, its spawn, the word it leaves, and the cleanup of what an update leaves behind. The helper is a detached `/bin/sh` that waits for
 * the app to end, so it outlives it (measured 2026-12-13, M7: `actions/reports/2026-12-13-m7-applications-swap-report.md`).
 */
import { spawn as nodeSpawn } from "node:child_process";
import { readdir, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  type AppUpdater,
  type AppUpdaterDeps,
  createAppUpdater,
  OLD,
  RELEASE_IDENTIFIER,
  RESULT,
  STAGING,
  type SwapPaths,
  UPDATES,
} from "./app-updater.ts";

/**
 * Run as `/bin/sh -c <text> swap <pid> <bundle> <staged> <old> <result>`: the word after the text fills `$0`, so `$1` is the pid, and no
 * path is ever in the text. It waits for the pid, then moves the old bundle aside and the staged one in, and undoes both in reverse
 * order when the new one is not whole. One word goes to the result file, written whole by a rename, and the bundle in place is opened
 * whatever the word is, so that the owner has an app also after a failure.
 */
export const SWAP_TEXT = `while kill -0 "$1" 2>/dev/null; do sleep 0.2; done
swap() {
  rm -rf "$4"; [ ! -e "$4" ] || return 1
  mv "$2" "$4" || return 2
  mv "$3" "$2" && /usr/bin/codesign -v "$2" && return 0
  { [ ! -e "$2" ] || mv "$2" "$3"; } && mv "$4" "$2" && return 3
  return 4
}
swap "$@"
case $? in 0) w=done ;; 1) w=blocked ;; 2) w=permission ;; 3) w=restored ;; *) w=lost ;; esac
printf %s "$w" > "$5.tmp" && mv "$5.tmp" "$5"
/usr/bin/open "$2"
`;

/** The words the helper writes. */
const WORDS = ["done", "blocked", "permission", "restored", "lost"] as const;
export type Word = (typeof WORDS)[number];

/**
 * Starts the helper, detached from this process, and lets go of it once it runs: it waits for the app's pid to end. Rejects when the
 * process could not start (Node reports that as an `error` event, after the call), so that the app does not quit with no helper.
 */
export function spawnSwap(
  { bundle, staged, old, result }: SwapPaths,
  pid: number,
  spawn: typeof nodeSpawn = nodeSpawn,
): Promise<void> {
  const args = ["-c", SWAP_TEXT, "swap", String(pid), bundle, staged, old, result];
  return new Promise((resolve, reject) => {
    const child = spawn("/bin/sh", args, { detached: true, stdio: "ignore" });
    child.on("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

/** The word the last swap left, read once: the file is deleted whatever it held. Nothing for a missing file or a word that is none of ours. */
export async function takeResult(userData: string): Promise<Word | undefined> {
  const file = join(userData, UPDATES, RESULT);
  const word = await readFile(file, "utf8").then(
    (text) => text,
    () => undefined,
  );
  await rm(file, { force: true }).catch(() => {});
  return WORDS.find((one) => one === word);
}

/**
 * What an update leaves behind goes at launch: everything in `updates/` but the result file, and the old bundle and the staging folder
 * beside the app. One that cannot be removed is left for the next launch.
 */
export async function cleanUp(bundle: string, userData: string): Promise<void> {
  const updates = join(userData, UPDATES);
  const names = await readdir(updates).catch(() => []);
  const doomed = [
    ...names.filter((name) => name !== RESULT).map((name) => join(updates, name)),
    join(dirname(bundle), OLD),
    join(dirname(bundle), STAGING),
  ];
  for (const path of doomed) await rm(path, { recursive: true, force: true }).catch(() => {});
}

/**
 * The launch's part of the app's update: in the release app alone (`Pardner Dev` has no updater and never deletes, since it may sit beside
 * the release app and its staged bundle), the cleanup, the word the last swap left, and the updater that shows it. The development app
 * gets none.
 */
export async function startAppUpdate(
  deps: AppUpdaterDeps & { identifier: string },
): Promise<AppUpdater | undefined> {
  if (deps.identifier !== RELEASE_IDENTIFIER) return undefined;
  await cleanUp(deps.bundle, deps.userData);
  const word = await takeResult(deps.userData);
  const updater = createAppUpdater(deps);
  await updater.settle(word);
  return updater;
}
