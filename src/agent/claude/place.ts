/**
 * Where a session works now, from its transcript: the newest record whose `cwd` names a folder
 * that is still there (the last record often carries none, and a removed worktree leaves a `cwd`
 * that names no folder).
 */
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { isRecord } from "../../values.ts";
import { projectFolder } from "./listing.ts";

/** The distinct folders a transcript names that are kept, the newest last. */
const KEPT_FOLDERS = 64;

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The newest `cwd` of the transcript `file` that names a directory now; null when it names none or
 * the file is not there. Read line by line: a line is parsed only when it holds the key.
 */
async function newestFolderIn(file: string): Promise<string | null> {
  const seen = new Set<string>();
  const input = createReadStream(file, { encoding: "utf8" });
  const lines = createInterface({ input });
  try {
    for await (const line of lines) {
      if (!line.includes('"cwd"')) continue;
      let entry: unknown;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      const cwd = isRecord(entry) ? entry.cwd : undefined;
      if (typeof cwd !== "string" || cwd === "") continue;
      seen.delete(cwd); // the order is of the last time each was named
      seen.add(cwd);
      if (seen.size > KEPT_FOLDERS) seen.delete(seen.values().next().value as string);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  } finally {
    lines.close();
    input.destroy();
  }
  for (const folder of [...seen].reverse()) {
    if (await isDirectory(folder)) return folder;
  }
  return null;
}

/**
 * The newest folder session `session` of `folder` worked in that is still there (`cwd` of the
 * newest record that names one); the transcript is found from `folder` under `projects`. Null with
 * no transcript, no `cwd` or none that names a directory now.
 */
export async function newestFolder(
  projects: string,
  folder: string,
  session: string,
): Promise<string | null> {
  const project = await projectFolder(folder, projects);
  return project === null ? null : newestFolderIn(join(project, `${session}.jsonl`));
}
