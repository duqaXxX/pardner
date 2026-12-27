/**
 * The GitHub CLI on the bot's machine, run for the GitHub panel: `execFile` with no
 * shell, an output bounded on both streams, and a signal that kills the child. The daemon never
 * reads gh's token or its files: gh finds them itself, and what it prints on stdout is the answer
 * the caller asked for, never a message to show.
 */
import { execFile } from "node:child_process";

/** The most gh may print on stdout, and on stderr: past it the child is killed. */
export const GH_MAX_OUTPUT = 16 * 1024 * 1024;
/** The longest first line of gh's stderr that is kept. */
const LINE_LIMIT = 200;
// Variables that would send gh or the git it runs elsewhere than the folder it is started in.
const REDIRECTS = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GH_REPO"];
// `gh auth login`'s own words for a token that is missing or refused, and for no remote of its kind.
export const NO_REMOTE = /none of the git remotes|no git remotes found/i;
export const SIGNED_OUT = /gh auth login|HTTP 401/i;
// gh's exit code for "this command requires authentication" (`gh help exit-codes`, gh 2.92.0).
const EXIT_AUTH = 4;

/** What a gh run came to. `line` is the first line of stderr, cut and with no control character. */
export type GhResult =
  | { readonly kind: "ok"; readonly stdout: string }
  /** gh is not on the machine's `PATH`. */
  | { readonly kind: "missing" }
  /** gh has no token, or GitHub refused it. */
  | { readonly kind: "signed-out"; readonly code: number | null; readonly line: string }
  /** The folder's repository has no remote gh knows. */
  | { readonly kind: "no-remote" }
  /** gh printed more than `GH_MAX_OUTPUT` on a stream and was killed. */
  | { readonly kind: "too-large" }
  /** `stdout` is the part of an answer gh printed: GraphQL answers what it found beside its errors. */
  | {
      readonly kind: "failed";
      readonly code: number | null;
      readonly line: string;
      readonly stdout: string;
    };

/** The first line of `text` for a sentence the owner reads: no control character, at most `LINE_LIMIT`. */
function firstLine(text: string): string {
  const line = text.split(/\r?\n/, 1)[0] ?? "";
  return line
    .replace(/\p{Cc}/gu, " ")
    .trim()
    .slice(0, LINE_LIMIT);
}

/**
 * Runs `gh` with `args` in `cwd`, `input` on its stdin when given. `signal` kills the child and
 * rejects (the caller's time limit); every other end is a result. Nothing of gh's output is
 * logged here.
 */
export function runGh(
  args: readonly string[],
  options: { readonly cwd: string; readonly signal?: AbortSignal; readonly input?: string },
): Promise<GhResult> {
  const env = { ...process.env };
  for (const name of REDIRECTS) delete env[name];
  Object.assign(env, { GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" });
  return new Promise((resolve, reject) => {
    const child = execFile(
      "gh",
      [...args],
      {
        cwd: options.cwd,
        env,
        encoding: "utf8",
        maxBuffer: GH_MAX_OUTPUT,
        killSignal: "SIGKILL",
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve({ kind: "ok", stdout });
          return;
        }
        const code = (error as NodeJS.ErrnoException).code;
        if (error.name === "AbortError") reject(error);
        else if (code === "ENOENT") resolve({ kind: "missing" });
        else if (code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") resolve({ kind: "too-large" });
        else if (NO_REMOTE.test(stderr)) resolve({ kind: "no-remote" });
        else {
          const exit = typeof code === "number" ? code : null;
          const line = firstLine(stderr);
          const signedOut = exit === EXIT_AUTH || SIGNED_OUT.test(stderr);
          resolve(
            signedOut
              ? { kind: "signed-out", code: exit, line }
              : { kind: "failed", code: exit, line, stdout },
          );
        }
      },
    );
    // gh may end before it reads its input: the write's error is no result of its own.
    child.stdin?.on("error", () => {});
    child.stdin?.end(options.input);
  });
}
