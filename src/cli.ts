/**
 * The command line of `pardner`. With no argument the command runs the daemon, which is what the
 * service starts; the other forms answer and end without reading `.env` or taking the
 * single-instance lock. `--instance <name>`, or `PARDNER_INSTANCE` when the flag is absent, picks
 * which of the machine's daemons a command is about (`core/instance.ts`); this file is the only
 * reader of the variable.
 */
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  configDirOf,
  DEFAULT_INSTANCE,
  INSTANCE_VARIABLE,
  type Instance,
  parseInstanceName,
} from "./core/instance.ts";
import { directoryHeld, UpdateUnderWay, updateDirectory, updateLock } from "./core/lock.ts";
import { stopWaits, threadsAtWork } from "./core/state.ts";
import { npmReason, repairOf, updateNeeded } from "./core/updates.ts";
import { answerWizard, type SetupModules } from "./core/wizard.ts";
import {
  type InstallResult,
  installVersion,
  latestVersion,
  type NpmFailure,
  type Refusal,
  updatableCopy,
} from "./host/npm.ts";
import {
  copyVersion,
  findOnPath,
  type Program,
  programOf,
  startedAfterReplaced,
} from "./host/program.ts";
import { askTerminal, chooseTerminal, isAbort, readLine } from "./host/prompter.ts";
import { type RelayProgram, relayDirOf, runRelayChild } from "./host/relay-child.ts";
import { type RunAsync, runAsync, runCommand } from "./host/run.ts";
import { Launchd } from "./host/service/launchd.ts";
import { loadedOn } from "./host/service/listing.ts";
import { RelayLaunchd, type RelayManager, relayJobs } from "./host/service/relay.ts";
import {
  type CopyJob,
  type CopyJobs,
  type Report,
  type Run,
  SERVICE_ACTIONS,
  type ServiceAction,
  type ServiceManager,
} from "./host/service/seam.ts";
import { holdsRelay } from "./platform-node/relay-folder.ts";
import { MAX_ADDRESS } from "./protocol/entry-text.ts";
import { BAD_ADDRESS, readAddress, relayAddress } from "./relay-address.ts";
import { sibling } from "./sibling.ts";
import { errorCode, joined } from "./values.ts";
import { changelogOf, installedVersion } from "./version.ts";

export const USAGE = [
  "usage: pardner [--instance <name>]                    run the daemon",
  `       pardner service <${SERVICE_ACTIONS.join("|")}> [--instance <name>]`,
  "       pardner setup [--instance <name>]",
  "       pardner update [--check] [--yes]",
  "       pardner relay init [--address <host>:<port>] [--instance <name>]",
  "       pardner relay serve --listen <host>:<port> [--instance <name>]",
  "       pardner relay push-key --environment <sandbox|production> --key <file>",
  "                              --key-id <id> --team-id <id> --topic <bundle id> [--instance <name>]",
  "       pardner relay service <install --listen <host>:<port>|uninstall|list> [--instance <name>]",
  "       pardner --version | --help",
  "",
  `--instance picks one of the machine's daemons; ${INSTANCE_VARIABLE} does the same when the flag`,
  "is absent. `service list` shows every instance and takes no --instance.",
  "`setup` asks for the text copied in the app and writes the instance's `.env`; it refuses a file that exists.",
  "`update` installs the latest version of the copy that `npm install -g` replaces and restarts",
  "the services that run it, asking first unless --yes; --check only prints the versions.",
  "`relay` makes and runs a relay on this machine; its `--instance` names a relay and",
  `${INSTANCE_VARIABLE} does not apply to it. \`relay service list\` takes no --instance.`,
].join("\n");

export type Invocation =
  | { kind: "run"; instance: Instance }
  | { kind: "version" }
  | { kind: "help" }
  | { kind: "service"; action: ServiceAction; instance: Instance }
  | { kind: "setup"; instance: Instance }
  | { kind: "update"; check: boolean; yes: boolean }
  | { kind: "relay"; action: "uninstall" | "list"; instance: Instance }
  | { kind: "relay"; action: "init"; instance: Instance; address?: string }
  | { kind: "relay"; action: "serve" | "install"; instance: Instance; listen: string }
  | { kind: "relay"; action: "push-key"; instance: Instance; flags: string[] }
  | { kind: "invalid"; reason: string };

type Invalid = Extract<Invocation, { kind: "invalid" }>;

function isAction(text: string | undefined): text is ServiceAction {
  return (SERVICE_ACTIONS as readonly (string | undefined)[]).includes(text);
}

const invalid = (reason: string): Invalid => ({ kind: "invalid", reason });

/** The arguments without the flag `name` and its value, and the value when it was given. */
function takeFlag(
  args: readonly string[],
  name: "--instance" | "--listen" | "--address",
): { rest: string[]; flag: string | undefined } | Invalid {
  const rest: string[] = [];
  let flag: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index] as string;
    if (argument !== name) {
      rest.push(argument);
      continue;
    }
    if (flag !== undefined) return invalid(`${name} is given twice`);
    const value = args[index + 1];
    if (value === undefined)
      return invalid(`${name} needs a ${name === "--instance" ? "name" : "value"}`);
    flag = value;
    index += 1;
  }
  return { rest, flag };
}

/**
 * `relay`'s arguments after the word: `init`, `serve`, `push-key`, or `service` with `install`, `uninstall` or
 * `list`. The instance is the flag's alone (`PARDNER_INSTANCE` names one of the daemons), and
 * `--listen` is checked as the relay checks it, since a job that exits on a bad address would be
 * started again every 10 seconds.
 */
function parseRelay(args: readonly string[], flag: string | undefined): Invocation {
  const instance = flag === undefined ? DEFAULT_INSTANCE : parseInstanceName(flag);
  // `push-key`'s flags are the relay's to read and to refuse (`src/relay/main.ts`, `parse`): handed on
  // as typed, before `--listen` is looked for.
  if (args[0] === "push-key") {
    if ("refusal" in instance) return invalid(`--instance: ${instance.refusal}`);
    return { kind: "relay", action: "push-key", instance, flags: args.slice(1) };
  }
  const addressed = takeFlag(args, "--address");
  if ("kind" in addressed) return addressed;
  const taken = takeFlag(addressed.rest, "--listen");
  if ("kind" in taken) return taken;
  const [first, ...more] = taken.rest;
  const service = first === "service";
  const [text, ...rest] = service ? more : taken.rest;
  const known = service ? ["install", "uninstall", "list"] : ["init", "serve"];
  if (text === undefined || !known.includes(text)) {
    return invalid(
      service
        ? "relay service needs install, uninstall or list"
        : "relay needs init, serve, push-key or service",
    );
  }
  if (rest.length > 0) return invalid(`unknown argument ${JSON.stringify(rest[0])}`);
  const action = text as "init" | "serve" | "install" | "uninstall" | "list";
  const words = service ? `relay service ${action}` : `relay ${action}`;
  const { flag: listen } = taken;
  if (action === "list" && flag !== undefined) {
    return invalid("relay service list takes no --instance: it lists every relay job");
  }
  if (action !== "init" && addressed.flag !== undefined) {
    return invalid(`${words} takes no --address`);
  }
  if (action !== "serve" && action !== "install") {
    if (listen !== undefined) return invalid(`${words} takes no --listen`);
    if ("refusal" in instance) return invalid(`--instance: ${instance.refusal}`);
    if (action !== "init" || addressed.flag === undefined)
      return { kind: "relay", action, instance };
    const read = textAddress(addressed.flag);
    if ("refusal" in read) return invalid(`--address: ${read.refusal}`);
    return { kind: "relay", action, instance, address: read.address };
  }
  // The relay's own check, which this file cannot import (`src/relay/main.ts`, `parse`).
  const port = /^.+:(\d{1,5})$/.exec(listen ?? "")?.[1];
  if (listen === undefined || port === undefined || Number(port) > 65535) {
    return invalid(`${words} needs --listen <host>:<port>`);
  }
  if ("refusal" in instance) return invalid(`--instance: ${instance.refusal}`);
  return { kind: "relay", action, instance, listen };
}

/**
 * Whether `host` is an address a server listens on and no device can dial, in any spelling the platform reads as one
 * (`0`, `00.00.00.00`, `::0.0.0.0`): `0.0.0.0`, `::` and the first mapped into IPv6.
 */
function isUnspecified(host: string): boolean {
  const bare = host.replace(/%.*$/, "");
  const url = `http://${bare.includes(":") ? `[${bare}]` : bare}`;
  return URL.canParse(url) && ["0.0.0.0", "[::]", "[::ffff:0:0]"].includes(new URL(url).hostname);
}

/**
 * The address a relay's text holds, as `readAddress` reads it, in 255 characters at most; else why it cannot go into
 * one.
 */
function textAddress(typed: string): { address: string } | { refusal: string } {
  const read = readAddress(typed);
  if (!read) return { refusal: BAD_ADDRESS };
  if (isUnspecified(read.host)) {
    return {
      refusal: `no device can reach a relay at ${read.host}: give the name or address your devices call. What the relay listens on is set by "service install --listen".`,
    };
  }
  const address = relayAddress(read);
  return address.length <= MAX_ADDRESS ? { address } : { refusal: BAD_ADDRESS };
}

/** The instance the flag names, else the variable, else the default; the refusal says which. */
function instanceOf(flag: string | undefined, env: Env): Instance | Invalid {
  const variable = env[INSTANCE_VARIABLE];
  const named =
    flag !== undefined
      ? { source: "--instance", text: flag }
      : variable !== undefined && variable !== ""
        ? { source: INSTANCE_VARIABLE, text: variable }
        : null;
  if (named === null) return DEFAULT_INSTANCE;
  const parsed = parseInstanceName(named.text);
  return "refusal" in parsed
    ? invalid(`${named.source}: ${parsed.refusal}`)
    : { name: parsed.name };
}

/** `update`'s own flags: `--check` and `--yes`, once each and not together. */
function parseUpdate(
  args: ReadonlyArray<string | undefined>,
  flag: string | undefined,
): Invocation {
  if (flag !== undefined) {
    return invalid("update takes no instance: it updates the copy that all of them run");
  }
  const given = { "--check": false, "--yes": false };
  for (const argument of args) {
    if (argument === undefined) continue;
    if (argument !== "--check" && argument !== "--yes") {
      return invalid(`unknown argument ${JSON.stringify(argument)}`);
    }
    if (given[argument]) return invalid(`${argument} is given twice`);
    given[argument] = true;
  }
  if (given["--check"] && given["--yes"]) {
    return invalid("--check installs nothing, so --yes has no meaning with it");
  }
  return { kind: "update", check: given["--check"], yes: given["--yes"] };
}

/** The variables the command line reads; `process.env` in the entry. */
export type Env = Readonly<Record<string, string | undefined>>;

/** What the arguments after the command ask for; anything else is `invalid`, with the reason. */
export function parseArguments(args: readonly string[], env: Env = {}): Invocation {
  const taken = takeFlag(args, "--instance");
  if ("kind" in taken) return taken;
  const { rest: positional, flag } = taken;
  const [first, second, ...rest] = positional;
  if (first === "relay") return parseRelay(positional.slice(1), flag);
  if (first === "update") return parseUpdate([second, ...rest], flag);
  if (first === "setup") {
    if (second !== undefined) return invalid(`unknown argument ${JSON.stringify(second)}`);
    const instance = instanceOf(flag, env);
    return "kind" in instance ? instance : { kind: "setup", instance };
  }
  if (first === undefined) {
    const instance = instanceOf(flag, env);
    return "kind" in instance ? instance : { kind: "run", instance };
  }
  if (first === "service") {
    if (!isAction(second)) {
      return invalid(`service needs one of: ${SERVICE_ACTIONS.join(", ")}`);
    }
    if (rest.length > 0) return invalid(`unknown argument ${JSON.stringify(rest[0])}`);
    if (second === "list") {
      return flag === undefined
        ? { kind: "service", action: second, instance: DEFAULT_INSTANCE }
        : invalid("service list takes no instance: it lists them all");
    }
    const instance = instanceOf(flag, env);
    return "kind" in instance ? instance : { kind: "service", action: second, instance };
  }
  if (second !== undefined) return invalid(`unknown argument ${JSON.stringify(second)}`);
  if (first === "--version" || first === "--help") {
    if (flag !== undefined) return invalid(`${first} takes no instance`);
    return { kind: first === "--version" ? "version" : "help" };
  }
  return invalid(`unknown argument ${JSON.stringify(first)}`);
}

export interface Output {
  out(text: string): void;
  err(text: string): void;
}

/** What `answer` needs of the machine; `machineHost` is the real one. */
export interface Host {
  /** The service manager of this system for `instance`, or null where pardner has none. */
  service(instance: Instance): ServiceManager | null;
  /**
   * The program the service is to start: this command's Node and entry, and of `agentExecutables`
   * those this command's `PATH` finds.
   */
  program(agentExecutables: readonly string[]): Program;
  /** Whether an install of pardner runs on this machine now, as far as can be told. */
  updateUnderWay(): boolean;
}

/**
 * The relay's entry beside the running command: `relay/main.ts` when this runs from `src/`,
 * `relay/main.js` from `dist/`, so the sources and an installed copy behave alike.
 */
function relayEntry(): string {
  return realpathSync(fileURLToPath(sibling(import.meta.url, "relay/main")));
}

/** The commands the agents in `agents` declare. */
function executablesOf(agents: SetupModules["agents"]): string[] {
  return Object.values(agents).flatMap((agent) => agent.executable ?? []);
}

export const machineHost: Host = {
  service: (instance) =>
    process.platform === "darwin"
      ? new Launchd({
          home: homedir(),
          uid: process.getuid?.() ?? 0,
          instance: instance.name,
          configDir: configDirOf(instance, homedir()),
          run: runCommand,
        })
      : null,
  program: (agentExecutables) =>
    programOf(process.argv[1] ?? "", process.env.PATH ?? "", process.execPath, agentExecutables),
  // A service exists on macOS alone, so its mechanism is read directly, and synchronously.
  updateUnderWay: () => {
    try {
      return directoryHeld(updateDirectory(homedir()));
    } catch {
      return false; // A lock that cannot be read must not keep the owner from stopping a service.
    }
  },
};

const updateUnderWayLine = (action: string): string =>
  `pardner service ${action}: an update of pardner is under way on this machine; run this again once it has ended.\n`;

/**
 * Answers an invocation that does not run the daemon, and returns the exit status: 0, 2 for
 * arguments it does not know (with the usage on stderr), or the service action's own status.
 * `agents` are the registry's, whose commands the service's `PATH` finds.
 */
export function answer(
  invocation: Exclude<Invocation, { kind: "run" | "update" | "setup" | "relay" }>,
  output: Output,
  agents: SetupModules["agents"],
  host: Host = machineHost,
): number {
  switch (invocation.kind) {
    case "version":
      output.out(`${installedVersion()}\n`);
      return 0;
    case "help":
      output.out(`${USAGE}\n`);
      return 0;
    case "invalid":
      output.err(`pardner: ${invocation.reason}\n${USAGE}\n`);
      return 2;
    case "service": {
      const manager = host.service(invocation.instance);
      if (manager === null) {
        output.err("pardner service: pardner runs as a service on macOS only, for now.\n");
        return 1;
      }
      // `bootout` kills a running daemon within `ExitTimeOut`, and npm with it if it is installing.
      // The lock does not say who holds it, so another instance's or a terminal's update counts too.
      if (
        (invocation.action === "stop" || invocation.action === "uninstall") &&
        manager.runningPid() !== null &&
        host.updateUnderWay()
      ) {
        output.err(updateUnderWayLine(invocation.action));
        return 1;
      }
      const report =
        invocation.action === "install"
          ? manager.install(host.program(executablesOf(agents)))
          : manager[invocation.action]();
      for (const line of report.out) output.out(`${line}\n`);
      for (const line of report.err) output.err(`${line}\n`);
      return report.code;
    }
  }
}

/** What a restart from a terminal needs beyond the service: the instances' files, a terminal, the signals. */
export interface RestartHost extends Host {
  /** The owner's home, where the instances' configuration and the update lock live. */
  home: string;
  /** Whether there is a terminal to ask on. A method: reading `process.stdin` at import would open it in the daemon too. */
  interactive(): boolean;
  /** Prints `question` and returns the line the owner types. */
  ask(question: string): Promise<string>;
  /** Sends the process `pid` the stop signal; a process that has ended is no error. */
  signal(pid: number): void;
  pause(ms: number): Promise<void>;
}

export const machineRestartHost: RestartHost = {
  ...machineHost,
  home: homedir(),
  interactive: () => process.stdin.isTTY === true && process.stdout.isTTY === true,
  ask: (question) => readLine(question),
  signal: (pid) => {
    try {
      process.kill(pid, "SIGTERM");
    } catch (error) {
      if (errorCode(error) !== "ESRCH") throw error;
    }
  },
  pause: (ms) => sleep(ms),
};

/** Ctrl-C and Ctrl-D end a question like any answer the question does not offer. */
async function reply(host: Pick<RestartHost, "ask">, question: string, ended = "") {
  const line = await host.ask(question).catch((error: unknown) => {
    if (isAbort(error)) return ended;
    throw error;
  });
  return line.trim();
}

/** What a restart finds in `instance` (`threadsAtWork`). */
const workIn = (instance: Instance, host: RestartHost) =>
  threadsAtWork(join(configDirOf(instance, host.home), "state.json"));

/** A running daemon a restart is about, with its process id; null where none runs. */
type Restarted = readonly [instance: Instance, pid: number | null];

/** Whether the stop of this daemon already waits for its work: one more SIGTERM would cut it. */
const waits = ([instance, pid]: Restarted, host: RestartHost): boolean =>
  stopWaits(workIn(instance, host), pid);

const STILL_WAITS = "The restart still waits.";

/**
 * The one line asked before a restart of `daemons` when work runs in them (design of 2026-12-22,
 * #632, sections 2 and 10), with counts alone: `now` cuts the work, `wait` is the restart that lets
 * it finish, `cancel` is anything else. While the stop of one of them already waits, it offers
 * `now` or `keep`, which sends that one nothing. Null with no terminal or with nothing to ask.
 */
async function askRestart(
  daemons: readonly Restarted[],
  host: RestartHost,
): Promise<"now" | "wait" | "keep" | "cancel" | null> {
  if (!host.interactive()) return null;
  const counts = daemons.map(([instance, pid]) => {
    const found = workIn(instance, host);
    return { ...found, waits: stopWaits(found, pid) };
  });
  const atWork = counts.reduce((sum, count) => sum + count.atWork, 0);
  const waiting = counts.reduce((sum, count) => sum + count.waiting, 0);
  const one = atWork === 1;
  const threads = one ? "1 thread" : `${atWork} threads`;
  const work = `${threads} ${one ? "is" : "are"} at work`;
  const resume = `Restart now and resume ${one ? "it" : "them"} [r]`;
  if (counts.some((count) => count.waits)) {
    // Work of a daemon that does not wait yet is not what the waiting restart is for.
    const others = counts.some((count) => !count.waits && count.atWork > 0);
    const already = "A restart is already waiting";
    const question =
      atWork === 0
        ? `${already}. Restart now [r]`
        : `${already}${others ? `, and ${work}` : ` for ${threads}`}. ${resume}`;
    const answer = await reply(host, `${question}, keep waiting [k]? `);
    if (/^r$/i.test(answer)) return "now";
    return /^k$/i.test(answer) ? "keep" : "cancel";
  }
  if (atWork === 0) return null;
  let waitsForOwner = "";
  if (waiting > 0) {
    waitsForOwner = one
      ? " and waits for you"
      : `, ${waiting} of them ${waiting === 1 ? "waits" : "wait"} for you`;
  }
  const answer = await reply(host, `${work}${waitsForOwner}. ${resume}, wait [w], cancel [c]? `);
  if (/^r$/i.test(answer)) return "now";
  return /^w$/i.test(answer) ? "wait" : "cancel";
}

/**
 * `Restart now`: the stop signal, and a second one that cuts what the daemon would wait for. Both
 * go to the pid read once, so a daemon started meanwhile is never hit.
 */
async function cutRestart(pid: number, host: RestartHost): Promise<void> {
  host.signal(pid);
  await host.pause(1000);
  host.signal(pid);
}

/**
 * `service restart`: asked first when work runs in the instance, else as every service action.
 * With a terminal, a daemon whose stop already waits is signalled only on `Restart now`.
 */
async function answerRestart(
  invocation: Extract<Invocation, { kind: "service" }>,
  output: Output,
  agents: SetupModules["agents"],
  host: RestartHost,
): Promise<number> {
  const manager = host.service(invocation.instance);
  const running = manager?.runningPid() ?? null;
  // During an update nothing is asked: a cut would cancel the install, and the one signal of the
  // restart waits for it, which is also the way out of an install that hangs.
  const choice =
    running === null || host.updateUnderWay()
      ? null
      : await askRestart([[invocation.instance, running]], host);
  // Read again: an update, another restart or a new daemon may have come while the question waited.
  const pid = manager?.runningPid() ?? null;
  if (choice === "now" && pid !== null && host.updateUnderWay()) {
    output.err(updateUnderWayLine("restart"));
    return 1;
  }
  if (choice === "now" && pid !== null) {
    await cutRestart(pid, host);
    output.out(
      `Sent SIGTERM twice to ${instanceName(invocation.instance.name)} (pid ${pid}): running work is cut, and resumed once it has started again.\n`,
    );
    return 0;
  }
  const stillWaits = host.interactive() && waits([invocation.instance, pid], host);
  if (stillWaits || choice === "keep" || choice === "cancel") {
    output.out(`${stillWaits ? STILL_WAITS : "Not restarted."}\n`);
    return 0;
  }
  return answer(invocation, output, agents, host);
}

/** What `relay` needs of the machine: the home its directory is under, and what it runs. */
export interface RelayHost {
  home: string;
  /**
   * The Node running this command, which passed `main.ts`'s version check, and the relay entry
   * beside it, resolved to its real path.
   */
  relayProgram(): RelayProgram;
  /**
   * What the relay's job runs: the Node the daemon's job would use, a path that survives a Node
   * update, and the same entry.
   */
  relayServiceProgram(): RelayProgram;
  /** The job manager of the relay instance named (null: the default one); null where pardner has none. */
  relayService(name: string | null): RelayManager | null;
  /** What `relay init` asks the address with, and what names this Mac in its default. */
  interactive(): boolean;
  ask(question: string): Promise<string>;
  hostname(): string;
}

/** What the relay's job manager needs of this machine. */
const relayMachine = () => ({ home: homedir(), uid: process.getuid?.() ?? 0, run: runCommand });

const machineRelayManager = (name: string | null): RelayManager | null =>
  process.platform === "darwin" ? new RelayLaunchd({ ...relayMachine(), instance: name }) : null;

export const machineRelayHost: RelayHost = {
  home: homedir(),
  relayProgram: () => ({ node: process.execPath, entry: relayEntry() }),
  relayServiceProgram: () => ({
    node: findOnPath("node", process.env.PATH ?? "") ?? process.execPath,
    entry: relayEntry(),
  }),
  relayService: machineRelayManager,
  interactive: () => machineRestartHost.interactive(),
  ask: (question) => machineRestartHost.ask(question),
  hostname,
};

/** The address for `relay init`'s text, Enter taking this Mac's name and the relay's port; null when the owner ends the question. */
async function askAddress(host: RelayHost, output: Output): Promise<string | null> {
  const own = textAddress(`${host.hostname().split(".")[0]}.local:4433`);
  const offered = "address" in own ? own.address : "";
  const enter = offered ? ` (Enter for ${offered})` : "";
  for (;;) {
    const typed = await reply(host, `Address your devices reach this relay at${enter}: `, "\x03");
    if (typed === "\x03") return null;
    const read = textAddress(typed || offered);
    if ("address" in read) return read.address;
    output.err(`pardner relay: ${read.refusal}\n`);
  }
}

/** The relay jobs, for an update to restart beside the daemons. */
export const machineJobs = (): CopyJobs | null =>
  process.platform === "darwin" ? relayJobs(relayMachine()) : null;

/**
 * Answers `pardner relay`: `init`, `serve` and `push-key` run the relay's own entry as a child and
 * return its exit status; the `service` actions go to the relay's job manager. 1 when either could not start.
 */
export async function answerRelay(
  invocation: Extract<Invocation, { kind: "relay" }>,
  output: Output,
  host: RelayHost = machineRelayHost,
): Promise<number> {
  const directory = relayDirOf(invocation.instance.name, host.home);
  const refuse = (sentence: string): number => {
    output.err(`pardner relay: ${sentence}\n`);
    return 1;
  };
  try {
    const { action } = invocation;
    if (action === "init" || action === "serve" || action === "push-key") {
      let address: string | undefined;
      if (invocation.action === "init") {
        address = invocation.address;
        if (address === undefined) {
          if (!host.interactive()) {
            return refuse("without a terminal, give --address <host>:<port>.");
          }
          const asked = await askAddress(host, output);
          if (asked === null) return 130;
          address = asked;
        }
      }
      // `init` makes the directory and not the folder it is in, `~/.local/share`: 0700 when made
      // here, and `~/.local` with the default mode.
      const parent = dirname(directory);
      if (invocation.action === "init" && !existsSync(parent)) {
        mkdirSync(dirname(parent), { recursive: true });
        mkdirSync(parent, { mode: 0o700 });
      }
      const own =
        "listen" in invocation
          ? ["--listen", invocation.listen]
          : "flags" in invocation
            ? invocation.flags
            : address !== undefined
              ? ["--address", address]
              : [];
      const args = [action, "--dir", directory, ...own];
      return await runRelayChild(host.relayProgram(), args, output.err);
    }
    const manager = host.relayService(invocation.instance.name);
    if (manager === null) return refuse("it runs as a service on macOS only, for now.");
    let report: Report;
    if ("listen" in invocation) {
      const flag =
        invocation.instance.name === null ? "" : ` --instance ${invocation.instance.name}`;
      // A job on a folder with no relay would exit and be started again every 10 seconds.
      if (!holdsRelay(directory)) {
        return refuse(`${directory} holds no relay: \`pardner relay init${flag}\` makes it.`);
      }
      if (directoryHeld(directory)) {
        return refuse(
          `a relay is running on ${directory}: \`pardner relay service uninstall${flag}\` stops one installed as a service, \`pgrep -f relay/main\` finds one started by hand, to stop with \`kill\`; then install.`,
        );
      }
      report = manager.install(host.relayServiceProgram(), directory, invocation.listen);
    } else {
      report = invocation.action === "list" ? manager.list() : manager.uninstall(directory);
    }
    for (const line of report.out) output.out(`${line}\n`);
    for (const line of report.err) output.err(`${line}\n`);
    return report.code;
  } catch (error) {
    return refuse(error instanceof Error ? error.message : String(error));
  }
}

/**
 * Answers every invocation but `run` and `setup`, awaiting the ones that run something (`update`,
 * `relay`), and returns the exit status.
 */
export async function answerCommand(
  invocation: Exclude<Invocation, { kind: "run" | "setup" }>,
  output: Output,
  agents: SetupModules["agents"],
  host: RestartHost = machineRestartHost,
): Promise<number> {
  if (invocation.kind === "update") return answerUpdate(invocation, output);
  if (invocation.kind === "relay") return answerRelay(invocation, output);
  if (invocation.kind === "service" && invocation.action === "restart")
    return answerRestart(invocation, output, agents, host);
  return answer(invocation, output, agents, host);
}

/** What `setup` needs of the machine beyond the service: the home and a terminal to ask on. */
export interface SetupHost extends Host {
  home: string;
  /** Whether there is a terminal to ask on. */
  interactive: boolean;
  /** The line the owner types after `message`, or null when they end the wizard. */
  ask(message: string, secret: boolean): Promise<string | null>;
  /** The name the owner picks from `names`, or null when they end the wizard. */
  choose(message: string, names: readonly string[]): Promise<string | null>;
}

export const machineSetupHost: SetupHost = {
  ...machineHost,
  home: homedir(),
  // A getter: reading `process.stdin` at import would open it in the daemon too.
  get interactive() {
    return process.stdin.isTTY === true && process.stdout.isTTY === true;
  },
  ask: askTerminal,
  choose: chooseTerminal,
};

/** Answers `pardner setup` with `modules`, the one chat and the agents the registry holds; returns the wizard's exit status. */
export function answerSetup(
  invocation: Extract<Invocation, { kind: "setup" }>,
  modules: SetupModules,
  output: Output,
  host: SetupHost = machineSetupHost,
): Promise<number> {
  const manager = host.service(invocation.instance);
  return answerWizard(invocation.instance, modules, output, {
    home: host.home,
    interactive: host.interactive,
    prompter: { ask: host.ask, choose: host.choose },
    installService:
      manager === null ? null : () => manager.install(host.program(executablesOf(modules.agents))),
  });
}

/** What `update` needs of the machine beyond the service: npm, the home, a terminal. */
export interface UpdateHost extends RestartHost {
  /** The other jobs that run a copy, which an update restarts with the daemons; null where there are none. */
  jobs(): CopyJobs | null;
  /** Runs npm. */
  run: RunAsync;
  /** Runs a short system command and waits for it: `ps`, which says how old a process is. */
  system: Run;
  /** Wall-clock milliseconds, on the scale of a file's change time. */
  now(): number;
  /** The version of this process, read from its own `package.json` at its start. */
  version(): string;
}

export const machineUpdateHost: UpdateHost = {
  ...machineRestartHost,
  jobs: machineJobs,
  run: runAsync,
  system: runCommand,
  now: Date.now,
  version: installedVersion,
};

const failure = (output: Output, sentence: string): number => {
  output.err(`pardner update: ${sentence}\n`);
  return 1;
};

/** Why the latest version is unknown, from what npm failed with. */
function unknownLatest(why: NpmFailure): string {
  return `the latest version is unknown: ${npmReason(why, "reading")}.`;
}

/** Why the copy is not one `update` replaces. */
function notUpdated(refusal: Refusal): string {
  switch (refusal.kind) {
    case "not-global":
      return `this copy is not updated by this command: it is not the copy \`npm install -g\` replaces (${refusal.folder}).`;
    case "link":
      return "this copy is not updated by this command: it is a link, not an install.";
    case "unpublished":
      return `this copy is not updated by this command: its version ${refusal.version} is not published on npm.`;
    case "npm":
      return unknownLatest(refusal.failure);
  }
}

/**
 * The sentence for an install that did not leave the version asked, or null when it did; `held` is
 * what the copy held before it, `running` the version of this process.
 */
function installFailed(
  result: InstallResult,
  held: string | null,
  running: string,
  latest: string,
): string | null {
  switch (result.kind) {
    case "installed":
      return null;
    case "mismatch": {
      const { version, puts } = repairOf(held, running);
      return result.found === null
        ? `npm ended, but the copy's version cannot be read, so nothing was restarted: the services keep running the version they started with. \`npm install -g pardner@${version}\` repairs it.`
        : `npm ended, but the copy now holds ${result.found} instead of ${latest}, so nothing was restarted: the services keep running the version they started with. \`npm install -g pardner@${version}\` puts back ${puts}.`;
    }
    case "failed":
      return `the update failed: ${npmReason(result.failure, "installing")}. Nothing was restarted.`;
  }
}

const instanceName = (instance: string | null): string => instance ?? "the default instance";

/** A service loaded from the copy as an update restarts it; a daemon carries the instance whose `state.json` says what its stop waits for. */
type Restartable = Pick<CopyJob, "title" | "pid" | "running"> & {
  readonly instance?: Instance;
  restart(): Report | undefined;
};

/** How `update` restarts: `cut` after `Restart now`, `yes` without asking, `installed` when this command did the install. */
interface Restarts {
  readonly cut: boolean;
  readonly yes: boolean;
  readonly installed: boolean;
  /** Whether the process `pid` certainly started after the copy was replaced, and so runs it. */
  readonly startedSince: (pid: number) => boolean;
}

/**
 * What one service gets, decided with the update lock held: the restart is sent here and reported;
 * `waits` leaves a stop to its work; `none` is a service with nothing that runs the old code; a
 * function cuts the process read here, and runs once the lock is free.
 */
function underLock(
  service: Restartable,
  how: Restarts,
  host: RestartHost,
): Report | undefined | "waits" | "none" | (() => void | Promise<void>) {
  const found = service.instance === undefined ? null : workIn(service.instance, host);
  // After an install of our own a service listed with a process gets the restart as ever, with
  // nothing to look at first.
  const asListed = how.installed && service.pid !== null;
  if (asListed && (found === null || (!how.cut && found.waitingPid === null))) {
    return service.restart();
  }
  const now = service.running();
  if ("failure" in now) return { code: 1, out: [], err: [now.failure] };
  const { pid } = now;
  // With no process, its next start is on the new copy.
  if (pid === null && !asListed) return "none";
  // When another update installed, a process runs the old code unless it started after the copy
  // was replaced: a new pid alone does not say so, a restart may have come before the install.
  if (!how.installed && pid !== null && how.startedSince(pid)) return "none";
  if (found !== null && pid !== null) {
    if (how.cut) return () => cutRestart(pid, host);
    if (stopWaits(found, pid)) {
      // `--yes` cuts a stop that already waited, after an install of our own alone.
      return how.installed && how.yes ? () => host.signal(pid) : "waits";
    }
  }
  return service.restart();
}

/**
 * What the sentences say of running turns when `services` are restarted; null when none is a
 * daemon, the one kind that has turns.
 */
function waitWords(services: readonly Restartable[]) {
  if (!services.some((service) => service.instance !== undefined)) return null;
  return services.every((service) => service.instance !== undefined)
    ? {
        sentence: " Running turns finish first.",
        clause: ": running turns finish first",
        cutClause: ": the work is cut and resumed after the restart",
      }
    : {
        sentence: " Running turns finish first on the instances; the others restart at once.",
        clause: ": running turns finish first on the instances",
        cutClause: ": the work on the instances is cut and resumed after the restart",
      };
}

/**
 * Answers `pardner update`: `--check` prints the installed and the latest version; otherwise
 * checks that this copy is the one `npm install -g` replaces, asks (unless `--yes`), takes the
 * machine's update lock, and looks again at what the copy holds: it installs the latest version,
 * checks the copy now holds it and sends the restart to every service running this copy, or, when
 * another update brought that version or a newer one meanwhile, installs nothing and restarts the
 * services whose process did not start after the copy was replaced. Returns the exit status: 0
 * when it updated or had nothing to do, 1 when it failed.
 */
export async function answerUpdate(
  invocation: Extract<Invocation, { kind: "update" }>,
  output: Output,
  host: UpdateHost = machineUpdateHost,
): Promise<number> {
  // Before anything is awaited: the install replaces the `package.json` this reads.
  const running = host.version();
  if (invocation.check) {
    const latest = await latestVersion(host.run);
    if ("failure" in latest) return failure(output, unknownLatest(latest.failure));
    output.out(`pardner ${running} · latest ${latest.version}\n`);
    return 0;
  }
  // Only the entry is read: an update installs no service.
  const updatable = await updatableCopy(host.run, host.program([]).main, running);
  if ("refusal" in updatable) return failure(output, notUpdated(updatable.refusal));
  const latest = await latestVersion(host.run);
  if ("failure" in latest) return failure(output, unknownLatest(latest.failure));
  if (!updateNeeded(latest.version, running)) {
    output.out(`pardner ${running} is already the latest version.\n`);
    return 0;
  }
  const listing = host.service(DEFAULT_INSTANCE)?.instances() ?? { rows: [], refused: [] };
  if ("failure" in listing) return failure(output, listing.failure);
  const jobs = host.jobs()?.jobsOn(updatable.copy) ?? [];
  if ("failure" in jobs) return failure(output, jobs.failure);
  // The daemons and the other jobs loaded from this copy, each with how it is restarted. A daemon
  // waits for its running turns, or is cut when the owner says so; another job restarts at once.
  let cut = false;
  const daemons = loadedOn(listing.rows, updatable.copy).map(({ instance, pid }) => {
    const manager = host.service({ name: instance });
    return {
      title: instanceName(instance),
      instance: { name: instance },
      pid,
      running: () => manager?.running() ?? { pid: null },
      restart: () => manager?.restart(),
    };
  });
  // One with no process now may have one once the lock is held; the question names the others.
  const restarts: readonly Restartable[] = [...daemons, ...jobs];
  const listed = restarts.filter((service) => service.pid !== null);
  output.out(
    `Update pardner ${running} → ${latest.version} · What changed: ${changelogOf(latest.version)}\n`,
  );
  output.out(
    restarts.length === 0
      ? "No service runs this copy: it is installed and nothing restarts.\n"
      : listed.length === 0
        ? "No service runs this copy now: it is installed, and a service that starts meanwhile is restarted.\n"
        : `It restarts: ${listed.map((job) => job.title).join(", ")}.${waitWords(listed)?.sentence ?? ""}\n`,
  );
  if (!invocation.yes) {
    if (!host.interactive()) {
      return failure(output, "there is no terminal to ask on; --yes updates without asking.");
    }
    const asked: Restarted[] = daemons
      .filter((daemon) => daemon.pid !== null)
      .map(({ instance, pid }) => [instance, pid]);
    const choice = /^y(es)?$/i.test(await reply(host, "Update? [y/N] "))
      ? await askRestart(asked, host)
      : "cancel";
    if (choice === "cancel") {
      const stillWaits = asked.some((daemon) => waits(daemon, host));
      output.out(`Not updated.${stillWaits ? ` ${STILL_WAITS}` : ""}\n`);
      return 0;
    }
    cut = choice === "now";
  }
  let lock: Awaited<ReturnType<typeof updateLock>>;
  try {
    lock = await updateLock(host.home);
  } catch (error) {
    if (error instanceof UpdateUnderWay) {
      return failure(output, "an update of pardner is already under way on this machine.");
    }
    throw error;
  }
  // The version another update left in the copy; null when this command installs.
  let held: string | null = null;
  let steps: { title: string; step: ReturnType<typeof underLock> }[];
  try {
    // (sync) The question may have waited for hours. Nothing is awaited between this read of the
    // copy and the start of npm.
    const found = copyVersion(updatable.copy);
    if (updateNeeded(latest.version, found)) {
      output.out(`Installing pardner ${latest.version}…\n`);
      const installed = await installVersion(host.run, updatable.copy, latest.version);
      const refusal = installFailed(installed, found, running, latest.version);
      if (refusal !== null) return failure(output, refusal);
    } else {
      held = found;
      output.out(
        `pardner ${held} is already installed: another update came first, so nothing was installed.\n`,
      );
    }
    const startedSince = (pid: number) =>
      startedAfterReplaced(host.system, pid, updatable.copy, host.now);
    const how = { cut, yes: invocation.yes, installed: held === null, startedSince };
    // The restarts go out with the lock held, so a second terminal comes after them: it finds each
    // stop waiting, or a process started after the copy was replaced. One case is left: before a
    // daemon has written that its stop waits, a few milliseconds, a second signal cuts its work,
    // which the next start takes up again. A cut pauses a second, and a daemon already back starts
    // no session under the lock: it waits for the release.
    steps = restarts.map((service) => ({
      title: service.title,
      step: underLock(service, how, host),
    }));
  } finally {
    await lock.release();
  }
  const sent: string[] = [];
  const left: string[] = [];
  let code = 0;
  for (const { title, step } of steps) {
    if (step === "none") continue;
    if (step === "waits") {
      left.push(title);
    } else if (typeof step === "function") {
      await step();
      sent.push(title);
    } else if (step === undefined || step.code !== 0) {
      code = 1;
      for (const line of step?.err ?? []) output.err(`${title}: ${line}\n`);
    } else {
      sent.push(title);
    }
  }
  // The clause is about the daemons: none of it holds when none was sent the restart.
  const toDaemons = daemons.some((daemon) => sent.includes(daemon.title));
  const wait = waitWords(
    restarts.filter((service) => service.pid !== null || sent.includes(service.title)),
  );
  const clause = toDaemons ? (cut ? wait?.cutClause : wait?.clause) : undefined;
  const sentence = sent.length === 0 ? null : `Sent the restart to ${joined(sent)}${clause ?? ""}.`;
  if (held === null) {
    // Said of a copy no service ran at the listing and none came up on since.
    const unused = listed.length === 0 && sent.length === 0 && left.length === 0 && code === 0;
    output.out(
      unused
        ? `Installed pardner ${latest.version}. No service runs this copy, so nothing was restarted.\n`
        : `Installed pardner ${latest.version}.${sentence === null ? "" : ` ${sentence}`}\n`,
    );
  } else if (sentence !== null) {
    output.out(`${sentence}\n`);
  }
  if (left.length > 0) {
    output.out(
      `The restart of ${joined(left)} still waits: it starts pardner ${held ?? latest.version}.\n`,
    );
  }
  // Said only when every service answered and none is left on the old code.
  if (held !== null && code === 0 && sent.length === 0 && left.length === 0) {
    output.out("No service of this copy still runs the older version.\n");
  }
  return code;
}
