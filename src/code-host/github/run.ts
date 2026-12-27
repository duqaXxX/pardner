/** One run of gh under the request's time limit, what it answered, and the refusal of a run that gave no answer. */
import { getLogger } from "../../log.ts";
import { fill, sizeText } from "../../text.ts";
import { errorName } from "../../values.ts";
import { TIMED_OUT, within } from "../../waiting.ts";
import { type Failed, type HostRun, NO_REMOTE, type Outcome } from "../seam.ts";
import { GH_MAX_OUTPUT, type GhResult, runGh } from "./gh.ts";
import * as texts from "./texts.ts";

const logger = getLogger("pardner.code-host.github");

/** What a run came to: gh's result, no answer in time, or gh that could not be run at all. */
export type Ran = GhResult | typeof TIMED_OUT | Failed;

/** gh's exit code as the sentences write it. */
export const exit = (code: number | null): string => (code === null ? "unknown" : String(code));

/** A request that failed on its own: the next one may answer. */
export const refused = (sentence: string): Failed => ({ failed: "refused", sentence });

/** gh in the request's folder with its time limit; a failure to run it at all is a `Failed`. */
export async function ghIn(run: HostRun, args: readonly string[], input?: string): Promise<Ran> {
  try {
    return await within(run.clock, run.seconds, (limit) => {
      const signal = run.signal === undefined ? limit : AbortSignal.any([limit, run.signal]);
      return runGh(args, { cwd: run.folder, signal, ...(input === undefined ? {} : { input }) });
    });
  } catch (error) {
    if (run.signal?.aborted !== true) logger.warning(`gh could not be run: ${errorName(error)}`);
    return refused(fill(texts.GITHUB_RUN_FAILED, { code: "unknown", line: "" }));
  }
}

/** One GraphQL query of `host`, its variables as raw strings. */
export const graphqlIn = (
  run: HostRun,
  host: string,
  variables: Readonly<Record<string, string>>,
  query: string,
): Promise<Ran> =>
  ghIn(run, [
    "api",
    "graphql",
    "--hostname",
    host,
    // `-f` keeps each value a raw string: `-F` would turn a name such as `2048` into a number.
    ...Object.entries({ ...variables, query }).flatMap(([name, value]) => [
      "-f",
      `${name}=${value}`,
    ]),
  ]);

/** What a gh run that did not answer means. A run that answered did with output nobody could read. */
export function failure(result: GhResult | typeof TIMED_OUT, run: HostRun): Failed {
  if (result === TIMED_OUT) {
    return {
      failed: "timed-out",
      sentence: fill(texts.GITHUB_RUN_TIMED_OUT, { seconds: run.seconds }),
    };
  }
  switch (result.kind) {
    case "missing":
      return { failed: "missing", sentence: texts.GITHUB_NO_GH };
    case "no-remote":
      return { failed: "missing", sentence: fill(NO_REMOTE, { host: texts.HOST_NAME }) };
    case "signed-out":
      return {
        failed: "signed-out",
        sentence: fill(texts.GITHUB_SIGNED_OUT, { code: exit(result.code), line: result.line }),
      };
    case "too-large":
      return {
        failed: "too-large",
        sentence: fill(texts.GITHUB_RUN_TOO_LARGE, { size: sizeText(GH_MAX_OUTPUT) }),
      };
    case "failed":
      return refused(fill(texts.GITHUB_RUN_FAILED, { code: exit(result.code), line: result.line }));
    case "ok":
      return refused(texts.GITHUB_RUN_UNREADABLE);
  }
}

/** The stdout of a run that answered, or why it did not. */
export function answerOf(result: Ran, run: HostRun): { readonly ok: string } | Failed {
  if (result !== TIMED_OUT && "failed" in result) return result;
  if (result !== TIMED_OUT && result.kind === "ok") return { ok: result.stdout };
  return failure(result, run);
}

/** One gh run that prints a JSON array, each entry read by `read`. */
export async function listed<T>(
  run: HostRun,
  args: readonly string[],
  read: (entry: unknown) => T,
): Promise<Outcome<readonly T[]>> {
  const answer = answerOf(await ghIn(run, args), run);
  if ("failed" in answer) return answer;
  try {
    const rows: unknown = JSON.parse(answer.ok);
    if (Array.isArray(rows)) return { ok: rows.map(read) };
  } catch {} // the text of gh's output is never logged: its length and shape are not the point
  return refused(texts.GITHUB_RUN_UNREADABLE);
}
