/**
 * The relay's job on macOS: a user LaunchAgent, `local.pardner-relay[.<name>]`, that runs the
 * relay's own entry file (relay design 2.1: the relay is a program of its own). The label shares no
 * prefix with the daemon's `local.pardner.`, so neither listing sees the other's jobs, and the log
 * name holds a dot, which no daemon instance can produce. Everything that names the relay in the
 * host layer is in this file.
 */
import { dirname } from "node:path";
import { copyOf } from "../program.ts";
import type { RelayProgram } from "../relay-child.ts";
import {
  type AgentKind,
  agentLabel,
  agentPlist,
  failed,
  guarded,
  instanceOfLabel,
  LaunchAgent,
  listAgents,
  ok,
  type PlistFacts,
} from "./launch-agent.ts";
import { listReport, loadedOn } from "./listing.ts";
import type { CopyJobs, InstanceListing, Report, Run } from "./seam.ts";

const BASE_LABEL = "local.pardner-relay";

export function relayLabelOf(instance: string | null): string {
  return agentLabel(RELAY, instance);
}

/** The package folder of the copy whose relay entry is `entry`: three folders above `dist/relay/main.js`. */
export function relayCopyOf(entry: string): string {
  return dirname(copyOf(entry));
}

/** The plist that runs `program` as `serve` on `directory` and `listen`, kept alive. */
export function relayPlistFor(
  program: RelayProgram,
  directory: string,
  listen: string,
  log: string,
  instance: string | null,
): string {
  const args = [program.node, program.entry, "serve", "--dir", directory, "--listen", listen];
  return agentPlist({ label: relayLabelOf(instance), args, log });
}

/** What the machine's service manager does for the relay's job. */
export interface RelayManager {
  /** Writes the job's definition and loads it; refused while a job with the label is loaded. */
  install(program: RelayProgram, directory: string, listen: string): Report;
  /** Unloads the job and removes its definition; leaves `directory` and the log. */
  uninstall(directory: string): Report;
  /** Sends the relay `SIGTERM`; the manager starts it again. */
  restart(): Report;
  /** Every relay job on the machine, printed. */
  list(): Report;
  /** The data `list` prints: the rows are the relay jobs, `entry.copy` the copy of each. */
  instances(): InstanceListing;
}

export interface RelayLaunchdOptions {
  home: string;
  uid: number;
  /** The relay instance's name, null for the default. `list` ignores it. */
  instance: string | null;
  run: Run;
}

/**
 * The relay instance a plist named `file` is for (its arguments name none) and the copy it runs,
 * or the reason it is not one to manage.
 */
function inspected(
  file: string,
  facts: PlistFacts,
): { instance: string | null; copy: string | undefined } | { reason: string } {
  const stem = file.slice(0, -".plist".length);
  const name = instanceOfLabel(RELAY, stem);
  if (name === undefined) {
    const written = stem.slice(BASE_LABEL.length + 1);
    return { reason: `${JSON.stringify(written)} is not an instance name` };
  }
  if (facts.label !== relayLabelOf(name)) {
    return { reason: `its Label is ${facts.label}, not ${relayLabelOf(name)}` };
  }
  const entry = facts.args[1];
  return { instance: name, copy: entry === undefined ? undefined : relayCopyOf(entry) };
}

/** What the relay's job differs in from another LaunchAgent. */
export const RELAY: AgentKind = {
  base: BASE_LABEL,
  // `pardner.relay.log` or `pardner.relay.<name>.log`.
  log: (instance) => `pardner.relay${instance === null ? "" : `.${instance}`}.log`,
  noun: "pardner relay job",
  // No command stops a relay, so none disables one.
  stops: false,
  inspect: inspected,
};

export class RelayLaunchd implements RelayManager {
  readonly #options: RelayLaunchdOptions;
  readonly #agent: LaunchAgent;

  constructor(options: RelayLaunchdOptions) {
    this.#options = options;
    this.#agent = new LaunchAgent(RELAY, options.instance, options);
  }

  install(program: RelayProgram, directory: string, listen: string): Report {
    return guarded(() => {
      const { label, plist, log } = this.#agent;
      if (this.#agent.job() !== null) {
        return failed(1, [`${label} is loaded: uninstall it first to replace it.`]);
      }
      const installed = this.#agent.install(
        relayPlistFor(program, directory, listen, log, this.#options.instance),
      );
      if ("failure" in installed) return failed(1, installed.failure);
      return ok([
        `Wrote ${plist}.`,
        `Loaded ${label}: the relay starts now and at every login.`,
        `Log: ${log}`,
        "Whether it serves is in the log: look for `listening on port <n>`.",
        ...installed.notes,
      ]);
    });
  }

  uninstall(directory: string): Report {
    return this.#agent.uninstall(directory);
  }

  restart(): Report {
    return guarded(() => {
      const { label } = this.#agent;
      const job = this.#agent.job();
      if (job === null) return failed(1, [`${label} is not loaded.`]);
      // Its next start, which launchd makes on its own, runs the copy as it is now.
      if (job.pid === null) return ok([`${label} is not running; launchd starts it again.`]);
      this.#agent.terminate();
      return ok([`Sent SIGTERM to ${label} (pid ${job.pid}): launchd starts it again.`]);
    });
  }

  /** As `ServiceManager.running`, for this relay's job. */
  running(): { pid: number | null } | { failure: string } {
    return this.#agent.running();
  }

  list(): Report {
    return listReport(this.instances(), "No pardner relay job is installed.");
  }

  instances(): InstanceListing {
    return listAgents(RELAY, this.#options);
  }
}

/** How the owner reads a relay instance: the title of the update's own sentences. */
const titleOf = (instance: string | null): string =>
  instance === null ? "the default relay" : `relay \`${instance}\``;

/** The relay jobs as an update sees them: the loaded ones on a copy, restarted by `SIGTERM`. */
export function relayJobs(options: Omit<RelayLaunchdOptions, "instance">): CopyJobs {
  const listing = () => listAgents(RELAY, options);
  return {
    // A relay serves several people: only the machine's owner updates it, in a terminal.
    byHand: {
      held: "This copy also runs a relay, and a relay is updated by hand. Run `pardner update` on this machine.",
      unlisted: "The relay services could not be listed, so nothing was installed.",
    },
    jobsOn(copy) {
      const listed = listing();
      if ("failure" in listed) return listed;
      return loadedOn(listed.rows, copy).map(({ instance, pid }) => {
        const job = new RelayLaunchd({ ...options, instance });
        return {
          title: titleOf(instance),
          pid,
          running: () => job.running(),
          restart: () => job.restart(),
        };
      });
    },
    listedOn(copy) {
      const listed = listing();
      if ("failure" in listed) return listed;
      return loadedOn(listed.rows, copy).map((row) => ({
        title: titleOf(row.instance),
        version: typeof row.entry === "object" ? row.entry.version : null,
      }));
    },
  };
}
