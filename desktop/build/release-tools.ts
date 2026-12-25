/**
 * What the two release scripts share (`build-release-zip.ts` in CI, `release-app.ts` on the key holder's
 * Mac): the tag's form, the app's name, how a program is run and how a file is hashed.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { isReleaseVersion } from "../main/app-manifest.ts";

export const APP = "Pardner.app";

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

/** The SHA-256 of the file at `path`, read as a stream. */
export async function sha256(path: string): Promise<Buffer> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest();
}
