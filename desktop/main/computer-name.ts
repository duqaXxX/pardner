import { execFile } from "node:child_process";
import { hostname } from "node:os";
import { MAX_NAME_BYTES } from "../../src/protocol/name-rule.ts";

const SCUTIL = "/usr/sbin/scutil"; // by its path: no search of PATH decides which program runs
const ID_COMMAND = "/usr/bin/id";
const LIMIT_MS = 2000;

/** Runs `file` with these arguments and no shell, and ends it when it outlives `timeout` ms; its output as text. */
export const runWithin = (file: string, args: string[], timeout: number) =>
  new Promise<string>((resolve, reject) => {
    execFile(file, args, { timeout, killSignal: "SIGKILL", encoding: "utf8" }, (error, out) =>
      error === null ? resolve(out) : reject(error),
    );
  });

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * At most `MAX_NAME_BYTES` bytes, as a device's name holds, cut between grapheme clusters, then trimmed: whole
 * clusters are dropped, so a joined emoji across the cut goes whole and never leaves
 * a joiner or a variation selector, which the protocol's name rule refuses.
 */
function cut(name: string): string {
  let kept = "";
  let bytes = 0;
  for (const { segment } of graphemes.segment(name)) {
    bytes += Buffer.byteLength(segment, "utf8");
    if (bytes > MAX_NAME_BYTES) break;
    kept += segment;
  }
  return kept.trim();
}

/**
 * The Mac's name, which it enters by a text with (Foundation's `Host.current().localizedName`):
 * `scutil --get ComputerName`, else the host name, so that a failing `scutil` is no failing call.
 */
export async function computerName(
  deps: { run?: typeof runWithin; hostname?: () => string } = {},
): Promise<string> {
  const run = deps.run ?? runWithin;
  const printed = await run(SCUTIL, ["--get", "ComputerName"], LIMIT_MS).then(
    (out) => out.trim(),
    () => "",
  );
  return cut(printed) || cut((deps.hostname ?? hostname)().trim()) || "Mac";
}

/**
 * The user's full name, which the first device's form proposes (Foundation's `NSFullUserName`):
 * `id -F`, cut as the computer's name is, and empty when there is none to propose.
 */
export async function userName(deps: { run?: typeof runWithin } = {}): Promise<string> {
  const run = deps.run ?? runWithin;
  return run(ID_COMMAND, ["-F"], LIMIT_MS).then(
    (out) => cut(out.trim()),
    () => "",
  );
}

/** `read`, run when first asked and kept for the process: a second asker shares the first's. */
function once(read: () => Promise<string>): () => Promise<string> {
  let value: Promise<string> | undefined;
  return () => {
    value ??= read();
    return value;
  };
}

/** `userName`, once. */
export const userNameOnce = (deps: Parameters<typeof userName>[0] = {}) =>
  once(() => userName(deps));
