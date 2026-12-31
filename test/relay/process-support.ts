/**
 * What the process-level tests share (design 9.2): `node src/relay/main.ts` in child processes,
 * spoken to over real TLS on 127.0.0.1 through the scripted device's link.
 */
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { decodeEntryText } from "../../src/protocol/entry-text.ts";
import type { Frame } from "../../src/protocol/frames.ts";
import { dial, type Outcome } from "../support/scripted-device/link.ts";
import { MAIN, relayChild as run } from "./child.ts";
import { DARWIN, platform } from "./support.ts";
import type { person } from "./world.ts";

export { DARWIN, MAIN, run };
export const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A started command: what it printed, and the code it exited with. It is killed after `limit` ms (none when 0). */
export function watch(child: ChildProcess, limit = 60_000) {
  let out = "";
  let err = "";
  child.stdout?.on("data", (d) => {
    out += d;
  });
  child.stderr?.on("data", (d) => {
    err += d;
  });
  const exit = new Promise<number | null>((resolve) => child.on("close", resolve));
  const guard = limit > 0 ? setTimeout(() => child.kill("SIGKILL"), limit) : undefined;
  void exit.then(() => clearTimeout(guard));
  return { out: () => out, err: () => err, exit, child };
}

/** The arguments of an `init` of `dir`, with an address for its text. */
export const initArgs = (dir: string) => ["init", "--dir", dir, "--address", "relay.example:4433"];

/** The relay's key id and enrolment secret of the text `init` printed, or undefined where `printed` holds none. */
export function textOf(printed: string) {
  for (const line of printed.split("\n")) {
    const read = decodeEntryText(platform, line);
    if (read.ok)
      return { key: Buffer.from(read.value.relay), secret: Buffer.from(read.value.secret) };
  }
}

/** `init` in a child of its own; `spawn` says how the child starts (the recorded one, for the crash images). */
export async function init(dir: string, spawn: typeof run = run) {
  const c = watch(spawn(initArgs(dir)));
  assert.equal(await c.exit, 0, c.err());
  const read = textOf(c.out());
  assert.ok(read, c.out());
  return read;
}

/**
 * The port a relay says it listens on, in the `log` read again until it does. Fails with the log once
 * `exit`, the relay process's end, has come without one.
 */
export async function listeningOn(log: () => string, exit: Promise<unknown>) {
  let exited = false;
  void exit.then(() => {
    exited = true;
  });
  // The bound only ends a hang: a passing start returns at its line. 20 s ran out on a loaded Mac, the relay
  // having said "serving" and not yet its port (2026-12-26).
  for (let i = 0; i < 2400; i++) {
    const port = Number(/listening on port (\d+)/.exec(log())?.[1] ?? 0);
    if (port !== 0) return port;
    if (exited) break;
    await wait(50);
  }
  throw new Error(log());
}

export const portOf = (c: ReturnType<typeof watch>) => listeningOn(c.err, c.exit);

export type Alice = ReturnType<typeof person>;

/** Enrols `alice` (when `secret` is given) and proves her first device on one connection. */
export async function enrolAndProve(
  port: number,
  relay: Uint8Array,
  alice: Alice,
  secret?: Uint8Array,
) {
  const link = await dial(platform, port, relay);
  if (secret) link.enrol(secret, alice.genesis);
  const answer = await link.proveActive(alice.id, alice.first.id, alice.first.sign);
  link.close();
  return answer;
}

export const incarnationOf = (frame: Outcome) => {
  assert.equal(frame.type, "served");
  return Buffer.from((frame as Extract<Frame, { type: "served" }>).incarnation).toString("hex");
};
