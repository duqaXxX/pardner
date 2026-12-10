import { execFile } from "node:child_process";
import { hostname } from "node:os";

/**
 * The longest name `app:info` answers, in UTF-8 bytes: a device's name
 * in the pairing string is 1 to 64 bytes (`src/protocol/pairing-string.ts`), so a name cut here is
 * one the join form can send. The frozen app cuts the same way (`PairingModel.fitName`).
 */
export const MAX_COMPUTER_NAME = 64;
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
 * At most `MAX_COMPUTER_NAME` bytes, cut between grapheme clusters, then trimmed: `fitName` of the
 * frozen app drops whole `Character`s, so a joined emoji across the cut goes whole and never leaves
 * a joiner or a variation selector, which the protocol's name rule refuses.
 */
function cut(name: string): string {
  let kept = "";
  let bytes = 0;
  for (const { segment } of graphemes.segment(name)) {
    bytes += Buffer.byteLength(segment, "utf8");
    if (bytes > MAX_COMPUTER_NAME) break;
    kept += segment;
  }
  return kept.trim();
}

/**
 * The Mac's name for the join form (`Host.current().localizedName` of the frozen app):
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
 * The user's full name, which the first device's form proposes (`NSFullUserName` of the frozen app):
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

/** `computerName`, once: the lookup can wait on the network, and every `app:info` answers one value. */
export const computerNameOnce = (deps: Parameters<typeof computerName>[0] = {}) =>
  once(() => computerName(deps));

/** `userName`, once. */
export const userNameOnce = (deps: Parameters<typeof userName>[0] = {}) =>
  once(() => userName(deps));
