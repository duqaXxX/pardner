/**
 * The relay's commands (design 2.2). `init` makes the folder, `push-key` stores an APNs key in it
 * (push design 7), and `serve` takes the lock, starts, listens for TLS, and waits for a signal.
 */
import { writeSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { createNodePlatform } from "../platform-node/platform.ts";
import { APNS_ORIGINS, Apns } from "./apns.ts";
import { makeCertificate } from "./certificate.ts";
import { HeldElsewhere } from "./directory.ts";
import { ExclusionFailed, type Exec, nodeExec } from "./exclusion.ts";
import { PartialBytes } from "./frames-in.ts";
import { InitFailed, init } from "./init.ts";
import { FIGURES, Limits } from "./limits.ts";
import { createLog, errorFields } from "./log.ts";
import { Proofs } from "./proofs.ts";
import { type GivenPushKey, PushKeyRefused, storePushKey } from "./push-keys.ts";
import { nodeSeam, type Seam, StorageFailed } from "./round.ts";
import { createServer } from "./server.ts";
import { start } from "./start.ts";
import { type RelayRelease, relayRelease } from "./version.ts";

/** What `run` takes from the process: replaced by a test. */
export interface MainDeps {
  exec: Exec;
  seam: Seam;
  out: (text: string) => void;
  err: (line: string) => void;
  /** Calls `handler` on `SIGTERM` or `SIGINT`; returns what undoes it. */
  signals: (handler: () => void) => () => void;
  /** The period of the check that removes the unnamed blobs past their time (design 3.11). */
  expireMs: number;
  /** The period of the line that counts refused proofs and dropped connections (design 7). */
  tallyMs: number;
  /** The version of the package the relay runs from and the oldest app and bot it declares, read once at the start (relay version design 4, A3; #705). */
  release: () => RelayRelease;
  /** The limits' figures: a replay that reconnects often raises them (scripted device design 5.4). */
  figures: typeof FIGURES;
  /** Where the pushes go: Apple's services. */
  pushOrigins: typeof APNS_ORIGINS;
}

const USAGE =
  "usage: init --dir <directory> --address <host>:<port> | serve --dir <directory> --listen <host>:<port> | push-key --dir <directory> --environment <sandbox|production> --key <file> --key-id <id> --team-id <id> --topic <bundle id>";
const WAIT_MS = 1000;
const EXPIRE_MS = 60 * 60 * 1000;
const TALLY_MS = 60_000;
/** `push-key`'s flags, each required; what each may hold is `storePushKey`'s to say. */
const PUSH_FLAGS = ["environment", "key", "key-id", "team-id", "topic"];

type Parsed =
  | { command: "init"; dir: string; address: string }
  | { command: "serve"; dir: string; listen: string }
  | { command: "push-key"; dir: string; given: GivenPushKey };

function parse(argv: string[]): Parsed | string {
  const [command = "", ...rest] = argv;
  // `push-key`'s flags reach here as the owner typed them after `pardner relay push-key`, so what is wrong is named.
  const typed = command === "push-key";
  const flags: Record<string, string> = {};
  for (let i = 0; i < rest.length; i += 2) {
    const name = /^--(.+)$/.exec(rest[i] ?? "")?.[1] ?? "";
    const value = rest[i + 1];
    if (!["dir", "listen", "address", ...PUSH_FLAGS].includes(name)) {
      return typed ? `unknown argument ${JSON.stringify(rest[i])}` : USAGE;
    }
    if (value === undefined) return typed ? `--${name} needs a value` : USAGE;
    // Also keeps a second `--dir` from replacing the instance's.
    if (typed && name in flags) return `--${name} is given twice`;
    flags[name] = value;
  }
  const { dir, listen, address, ...push } = flags;
  if (command !== "init" && command !== "serve" && command !== "push-key") return USAGE;
  if (dir === undefined || !isAbsolute(dir)) return "--dir is required and absolute";
  if (command === "push-key") {
    if (listen !== undefined) return "push-key takes no --listen";
    if (address !== undefined) return "push-key takes no --address";
    const missing = PUSH_FLAGS.find((name) => push[name] === undefined);
    if (missing !== undefined) return `push-key needs --${missing}`;
    const { environment, key, topic } = push as Record<string, string>;
    return {
      command,
      dir: resolve(dir),
      given: {
        environment: environment as string,
        keyFile: key as string,
        keyId: push["key-id"] as string,
        teamId: push["team-id"] as string,
        topic: topic as string,
      },
    };
  }
  if (Object.keys(push).length > 0) return USAGE;
  if (command === "init") {
    if (listen !== undefined || address === undefined) return USAGE;
    return { command, dir: resolve(dir), address };
  }
  if (address !== undefined) return USAGE;
  const port = /^.+:(\d{1,5})$/.exec(listen ?? "")?.[1];
  if (port === undefined || Number(port) > 65535) return "--listen is required, as <host>:<port>";
  return { command, dir: resolve(dir), listen: listen as string };
}

/** Runs the command in `argv` and returns the exit code (design 2.4). */
export async function run(argv: string[], given: Partial<MainDeps> = {}): Promise<number> {
  const deps: MainDeps = {
    exec: nodeExec,
    seam: nodeSeam,
    out: (text) => void writeSync(1, text),
    err: (line) => void writeSync(2, `${line}\n`),
    signals: (handler) => {
      process.once("SIGTERM", handler);
      process.once("SIGINT", handler);
      return () => {
        process.off("SIGTERM", handler);
        process.off("SIGINT", handler);
      };
    },
    expireMs: EXPIRE_MS,
    tallyMs: TALLY_MS,
    figures: FIGURES,
    release: relayRelease,
    pushOrigins: APNS_ORIGINS,
    ...given,
  };
  const log = createLog(deps.err);
  const parsed = parse(argv);
  if (typeof parsed === "string") {
    log.error(parsed);
    return 1;
  }
  const { dir } = parsed;
  if (parsed.command === "push-key") {
    try {
      deps.out(`${storePushKey(dir, parsed.given)}\n`);
      return 0;
    } catch (error) {
      log.error(
        error instanceof PushKeyRefused ? error.message : `push-key failed (${errorFields(error)})`,
      );
      return 1;
    }
  }
  if (parsed.command === "init") {
    try {
      await init(dir, parsed.address, { exec: deps.exec, out: deps.out });
      return 0;
    } catch (error) {
      log.error(
        error instanceof InitFailed || error instanceof ExclusionFailed
          ? error.message
          : `init failed (${errorFields(error)})`,
      );
      return 1;
    }
  }
  const platform = createNodePlatform();
  let signalled: (code: number) => void = () => {};
  const done = new Promise<number>((resolve) => (signalled = resolve));
  const onSignal = () => signalled(0);
  const unwatch = deps.signals(onSignal);
  // Signals keep no event loop alive: this handle does, until the process is told to stop.
  const alive = setInterval(() => {}, 2 ** 30);
  let server: ReturnType<typeof createServer> | undefined;
  let expiry: NodeJS.Timeout | undefined;
  let tally: NodeJS.Timeout | undefined;
  let push: Apns | undefined;
  // Once, before the loop that starts the relay: what the code that runs declares, also when the copy on disk is replaced later.
  const { version, minApp, minBot } = deps.release();
  try {
    let said = "";
    for (;;) {
      let started: Awaited<ReturnType<typeof start>>;
      try {
        started = await start(dir, { seam: deps.seam, log, exec: deps.exec, platform });
      } catch (error) {
        if (error instanceof HeldElsewhere) log.error("another relay holds the directory");
        else if (error instanceof ExclusionFailed) log.error(error.message);
        else if (error instanceof StorageFailed) return 75;
        else log.error(`start failed (${errorFields(error)})`);
        return 1;
      }
      if (started.state !== "waiting") {
        log.info(
          started.state === "serving"
            ? `serving, version ${version ?? "unreadable"}`
            : "failed closed: serving nothing",
        );
        // A failed-closed relay listens too (design 5.1): every proof is answered `refused 6`.
        try {
          const limits = new Limits(deps.seam.now, deps.figures);
          // Counts only, once a minute and only when not zero: no address, no id (design 7).
          tally = setInterval(() => {
            const { refused, dropped, rings } = limits.take();
            if (refused + dropped > 0) {
              log.info(`limits: ${refused} proofs refused, ${dropped} connections dropped`);
            }
            if (rings > 0) log.info(`limits: ${rings} rings over the rate, not sent`);
          }, deps.tallyMs);
          push = new Apns({ dir, log, now: deps.seam.now, origins: deps.pushOrigins });
          const proofs = new Proofs({
            push,
            platform,
            keys: started.keys,
            limits,
            log,
            version,
            minApp,
            minBot,
            serving:
              started.state === "serving"
                ? {
                    seq: started.seq,
                    journal: started.journal,
                    rounds: started.rounds,
                    seam: deps.seam,
                    dir,
                    lock: started.lock,
                    incarnation: started.incarnation,
                    blobs: started.blobs,
                  }
                : null,
          });
          if (started.state === "serving") {
            expiry = setInterval(() => proofs.expire(), deps.expireMs);
          }
          server = createServer({
            session: (peer) => proofs.session(peer),
            ...makeCertificate(platform.random(16)),
            proof: started.keys.proof,
            limits,
            budget: new PartialBytes(),
            log,
            random: platform.random,
            now: deps.seam.now,
          });
        } catch (error) {
          log.error(`the relay key cannot serve (${errorFields(error)})`);
          return 1;
        }
        const [, host = "", port = ""] = /^\[?(.+?)\]?:(\d+)$/.exec(parsed.listen) ?? [];
        try {
          log.info(`listening on port ${await server.listen(host, Number(port))}`);
        } catch (error) {
          log.error(`listen failed (${errorFields(error)})`);
          return 1;
        }
        return await done;
      }
      if (started.why !== said) log.info(`waiting for init: ${started.why}`);
      said = started.why;
      const woke = await Promise.race([
        done,
        new Promise<null>((r) => setTimeout(() => r(null), WAIT_MS)),
      ]);
      if (woke !== null) return woke;
    }
  } finally {
    await server?.close();
    push?.close();
    clearInterval(alive);
    clearInterval(expiry);
    clearInterval(tally);
    unwatch();
  }
}

if (import.meta.main) process.exit(await run(process.argv.slice(2)));
