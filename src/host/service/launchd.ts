/**
 * The service on macOS: a user LaunchAgent, `local.pardner`, loaded in the owner's login session,
 * where Claude Code's credentials are (the Keychain). The plist is the one `docs/setup.md` wrote by
 * hand before this command existed: same label, keys and log. A named instance has a service of its
 * own, `local.pardner.<name>`, started with `--instance <name>`; the default instance's plist is
 * the one 0.1.x writes, byte for byte, so a copy with instances and a copy without agree on it.
 * The instance reaches this layer as its name (null for the default): the host layer imports
 * nothing of the core. What it shares with every LaunchAgent is in `launch-agent.ts`.
 */
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { copyOf, copyVersion, type Program, servicePath } from "../program.ts";
import {
  type AgentKind,
  agentLabel,
  agentLogPath,
  agentPlist,
  agentPlistPath,
  failed,
  guarded,
  isInstanceName,
  LaunchAgent,
  listAgents,
  ok,
  type PlistFacts,
} from "./launch-agent.ts";
import { listReport } from "./listing.ts";
import type { InstanceListing, Report, Run, ServiceManager } from "./seam.ts";

// After `ExitTimeOut` seconds launchd kills a job that `bootout` stopped; macOS 27.0 caps it at
// 60 (measured 2026-09-26, `docs/setup/reference.md`, Restarts and shutdown).
export const EXIT_TIMEOUT_SECONDS = 60;

// Folders a session's commands find as a terminal's do, after Node's and npm's (`servicePath`).
const SYSTEM_PATH = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];

export interface LaunchdOptions {
  home: string;
  uid: number;
  /** The instance's name, null for the default instance. `list` ignores it. */
  instance: string | null;
  /** The instance's configuration folder, named by `uninstall` as what it leaves. */
  configDir: string;
  run: Run;
}

/** The instance a plist starts and its copy, or the reason it is not one `file` can manage. */
function inspected(
  file: string,
  facts: PlistFacts,
): { instance: string | null; copy: string | undefined } | { reason: string } {
  const [, main, ...rest] = facts.args;
  let instance: string | null = null;
  if (rest.length === 1 && rest[0] === "--instance") {
    return { reason: "its program arguments end with --instance and no name" };
  }
  if (rest.length === 2 && rest[0] === "--instance") instance = rest[1] as string;
  else if (rest.length !== 0) {
    return {
      reason:
        "its program arguments are the entry file alone, or the entry file and --instance <name>",
    };
  }
  if (instance !== null && !isInstanceName(instance)) {
    return {
      reason: `${JSON.stringify(instance)} is not an instance name: 1 to 32 characters of a-z, 0-9 and "-", starting with a letter or a digit, and not "default" or "pardner"`,
    };
  }
  const expected = labelOf(instance);
  const named = instance === null ? "the default instance" : `instance ${JSON.stringify(instance)}`;
  if (facts.label !== expected) {
    return {
      reason: `its Label is ${facts.label}, but its program arguments start ${named} (Label ${expected})`,
    };
  }
  if (file !== `${expected}.plist`) {
    return {
      reason: `its file name says another instance than its program arguments, which name ${named} (${expected}.plist)`,
    };
  }
  return { instance, copy: main === undefined ? undefined : copyOf(main) };
}

const BOT: AgentKind = {
  base: "local.pardner",
  log: (instance) => `${instance ?? "pardner"}.log`,
  noun: "pardner instance",
  stops: true,
  inspect: inspected,
};

/** The service's label: `local.pardner` for the default instance, `local.pardner.<name>` else. */
export function labelOf(instance: string | null): string {
  return agentLabel(BOT, instance);
}

/** The plist's path for the instance of the user whose home is `home`. */
export function plistPath(home: string, instance: string | null): string {
  return agentPlistPath(BOT, home, instance);
}

/** The file launchd writes the instance's stdout and stderr to. */
export function logPath(home: string, instance: string | null): string {
  return agentLogPath(BOT, home, instance);
}

/**
 * The plist that starts `program` at login, keeps it alive and writes its output to `log`. The
 * default instance (`instance` null) passes no argument, as 0.1.x does.
 */
export function plistFor(program: Program, log: string, instance: string | null = null): string {
  return agentPlist({
    label: labelOf(instance),
    args: [program.node, program.main, ...(instance === null ? [] : ["--instance", instance])],
    path: servicePath(program, SYSTEM_PATH),
    exitTimeOut: EXIT_TIMEOUT_SECONDS,
    log,
  });
}

/** The launchd implementation of `ServiceManager`. */
export class Launchd implements ServiceManager {
  readonly #options: LaunchdOptions;
  readonly #agent: LaunchAgent;

  constructor(options: LaunchdOptions) {
    this.#options = options;
    this.#agent = new LaunchAgent(BOT, options.instance, options);
  }

  /** A command of this instance as the owner types it: `--instance` is part of it when named. */
  #command(action: string): string {
    const { instance } = this.#options;
    return `\`pardner service ${action}${instance === null ? "" : ` --instance ${instance}`}\``;
  }

  install(program: Program): Report {
    return guarded(() => {
      const { label, plist, log } = this.#agent;
      const text = plistFor(program, log, this.#options.instance);
      if (this.#agent.job() !== null) {
        const written = this.#agent.present() ? readFileSync(plist, "utf8") : null;
        if (written === text) return ok([`${label} is already installed and loaded.`]);
        return failed(1, [
          written === null
            ? `${label} is loaded, and its plist ${plist} is gone.`
            : `${label} is loaded with another definition (${plist}).`,
          `${this.#command("uninstall")} then ${this.#command("install")} replaces it; the uninstall ends turns still running after ${EXIT_TIMEOUT_SECONDS} seconds.`,
        ]);
      }
      const installed = this.#agent.install(text);
      if ("failure" in installed) return failed(1, installed.failure);
      const copy = copyOf(program.main);
      const version = copyVersion(copy);
      return ok([
        `Wrote ${plist}.`,
        `Loaded ${label}: pardner starts now and at every login.`,
        `Log: ${log}`,
        version === null
          ? `Runs the copy in ${copy}, whose package.json cannot be read.`
          : `Runs the copy in ${copy}, version ${version}.`,
        ...installed.notes,
      ]);
    });
  }

  uninstall(): Report {
    return this.#agent.uninstall(`${this.#options.configDir} (.env, state.json)`);
  }

  status(): Report {
    return guarded(() => {
      const { label, log } = this.#agent;
      const job = this.#agent.job();
      if (job === null) {
        const line = this.#agent.present()
          ? `${label} is installed and not loaded: ${this.#command("start")} loads it.`
          : `${label} is not installed.`;
        return { code: 3, out: [line], err: [] };
      }
      if (job.pid !== null) {
        return ok([`${label} is running, pid ${job.pid}.`, `Log: ${log}`]);
      }
      const exit = job.lastExit === null ? "" : `; its last exit status was ${job.lastExit}`;
      return {
        code: 3,
        out: [`${label} is loaded and not running${exit}.`, `Log: ${log}`],
        err: [],
      };
    });
  }

  restart(): Report {
    return guarded(() => {
      const { label, log } = this.#agent;
      const job = this.#agent.job();
      if (job === null) {
        // `install` would rewrite a plist that exists for the copy running this command.
        const action = this.#agent.present() ? "start" : "install";
        return failed(1, [`${label} is not loaded: ${this.#command(action)} starts it.`]);
      }
      if (job.pid === null) {
        return failed(1, [
          `${label} is not running; launchd starts it again on its own. Its log says why it stopped: ${log}`,
        ]);
      }
      // Only sends the signal: the daemon lets running turns finish, exits, and `KeepAlive` starts
      // it again. `bootout` or `kickstart -k` would kill it after `ExitTimeOut`.
      this.#agent.terminate();
      return ok([
        `Sent SIGTERM to ${label} (pid ${job.pid}): running turns finish first, then launchd starts it again.`,
      ]);
    });
  }

  stop(): Report {
    return guarded(() => {
      const { label, plist, log } = this.#agent;
      const loaded = this.#agent.job() !== null;
      if (!this.#agent.present()) {
        return loaded
          ? failed(1, [
              `${label} is loaded, and its plist ${plist} is gone: nothing could start it again. ${this.#command("uninstall")} unloads it.`,
            ])
          : failed(1, [`${label} is not installed.`]);
      }
      // `disable` keeps a login from loading the plist again and leaves a loaded job running. It
      // comes first because a `stop` a session of this daemon runs may die with the daemon.
      const out: string[] = [];
      if (loaded) {
        // Returns at once, and launchd cuts the daemon's drain at `ExitTimeOut`: see `LaunchAgent.uninstall`.
        this.#agent.stop();
        out.push(
          `Stopping ${label}: turns still running are ended within ${EXIT_TIMEOUT_SECONDS} seconds.`,
        );
      } else {
        this.#agent.disable();
        out.push(`${label} is not loaded.`);
      }
      out.push(
        `It stays stopped across logins and reboots: once ${this.#command("status")} says not loaded, ${this.#command("start")} loads it again.`,
        `Left in place: ${plist}, ${this.#options.configDir} (.env, state.json) and ${dirname(log)}.`,
      );
      return ok(out);
    });
  }

  start(): Report {
    return guarded(() => {
      const { label } = this.#agent;
      if (this.#agent.job() !== null) return failed(1, [`${label} is already loaded.`]);
      if (!this.#agent.present()) {
        return failed(1, [`${label} is not installed: ${this.#command("install")} installs it.`]);
      }
      this.#agent.load();
      return ok([`Loaded ${label}: pardner starts now and at every login.`]);
    });
  }

  list(): Report {
    return listReport(this.instances());
  }

  running(): { pid: number | null } | { failure: string } {
    return this.#agent.running();
  }

  runningPid(): number | null {
    const now = this.running();
    return "failure" in now ? null : now.pid;
  }

  instances(): InstanceListing {
    return listAgents(BOT, this.#options);
  }
}
