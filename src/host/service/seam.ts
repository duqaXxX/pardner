/**
 * What `pardner service` asks of the machine's service manager. One implementation per system
 * (launchd on macOS today); a system with none has no `service` command.
 */
import type { Program } from "../program.ts";

export const SERVICE_ACTIONS = [
  "install",
  "uninstall",
  "status",
  "restart",
  "stop",
  "start",
  "list",
] as const;
export type ServiceAction = (typeof SERVICE_ACTIONS)[number];

/** What one action printed and its exit status: `out` for stdout, `err` for stderr. */
export interface Report {
  code: number;
  out: string[];
  err: string[];
}

/** One instance's service as `list` reads it: what the machine knows of it, not how it is printed. */
export interface InstanceRow {
  /** The instance's name, null for the default instance. */
  instance: string | null;
  loaded: boolean;
  /** The pid the loaded service runs, null while it does not run. */
  pid: number | null;
  /**
   * The copy the service starts: its package folder and the version in its `package.json` (null
   * when unreadable); `plist-gone` for a loaded service whose definition was removed,
   * `unreadable` for a definition with no entry file.
   */
  entry: "plist-gone" | "unreadable" | { copy: string; version: string | null };
}

/**
 * Every instance's service on the machine, with the definitions that are no instance's (`refused`,
 * one sentence each), or the sentence that says why the machine could not be read.
 */
export type InstanceListing = { rows: InstanceRow[]; refused: string[] } | { failure: string };

export interface ServiceManager {
  /**
   * Writes the service's definition for `program` and loads it, so the daemon starts now and at
   * login. The report names the copy of the package the definition starts.
   */
  install(program: Program): Report;
  /** Unloads the service and removes its definition; leaves the configuration and the logs. */
  uninstall(): Report;
  /** Whether the service is installed, loaded and running. Status 0 when it runs, 3 otherwise. */
  status(): Report;
  /** Sends the daemon `SIGTERM`, the stop that lets running turns finish; the manager starts it again. */
  restart(): Report;
  /**
   * Unloads the service and keeps it unloaded across logins and reboots until `start` or `install`;
   * leaves its definition, the configuration and the logs. The manager ends what still runs after
   * its own timeout.
   */
  stop(): Report;
  /** Loads the existing definition again. Refused when none is installed or it is already loaded. */
  start(): Report;
  /** Every instance's service on the machine, loaded or not, with the copy each one runs, printed. */
  list(): Report;
  /** The data `list` prints: the default instance first, then the others by name. */
  instances(): InstanceListing;
  /** The process this service runs now, null when it runs none or is not loaded; `failure` when the manager cannot say. */
  running(): { pid: number | null } | { failure: string };
  /**
   * `running()`'s pid, null also when the manager cannot say. A daemon is supervised when this is
   * its own pid: the manager then starts it again after any exit.
   */
  runningPid(): number | null;
}

/** A job that runs the copy of an update, beside the daemons: the owner reads its title. */
export interface CopyJob {
  readonly title: string;
  /** The process it ran when the jobs were listed, null when it ran none. */
  readonly pid: number | null;
  /** As `ServiceManager.running`. */
  running(): { pid: number | null } | { failure: string };
  /** Sends the job a stop that the service manager answers with a start. */
  restart(): Report;
}

/** A job loaded from a copy, as the Updates panel shows it: the title the owner reads and the version the copy holds. */
export interface CopyListed {
  readonly title: string;
  /** The version in the copy's `package.json` now; null when unreadable. */
  readonly version: string | null;
}

/** The jobs of one kind on the machine, as an update asks of them. */
export interface CopyJobs {
  /**
   * What an update from a chat or an app says while a job of this kind runs from the copy
   * (`held`: such jobs are updated by hand, never by an update that restarts them) or while the
   * list of them is unknown (`unlisted`: nothing was installed).
   */
  readonly byHand: { readonly held: string; readonly unlisted: string };
  /** The jobs loaded from the package folder `copy`, each with the process it runs, or the sentence that says why the machine could not be read. */
  jobsOn(copy: string): CopyJob[] | { failure: string };
  /**
   * The jobs loaded from the package folder `copy`, running or not (one a restart just stopped is
   * still there), or the sentence that says why the machine could not be read. It reads the
   * service manager: a caller that answers often keeps what it gets.
   */
  listedOn(copy: string): CopyListed[] | { failure: string };
}

/** How a manager runs a system command: its exit status (null when killed) and its output. */
export type Run = (
  command: string,
  args: readonly string[],
) => { status: number | null; stdout: string; stderr: string };
