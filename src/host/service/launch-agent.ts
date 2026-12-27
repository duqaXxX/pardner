/**
 * A user LaunchAgent, whichever program it runs: its plist's skeleton, how the file is written,
 * checked, loaded and put back, how the job is unloaded, and the listing of one kind's services.
 * What a kind of service differs in is its `AgentKind`, and its sentences are its own module's.
 *
 * Whether a job is loaded and its pid come from `launchctl list`, whose three columns (pid or
 * `-`, last exit status, label) `man launchctl` documents; `launchctl print` would say more, but
 * its man page calls its output "NOT API in any sense at all".
 */
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { compareCodePoints, compareNames } from "../../text.ts";
import { errorCode, isRecord } from "../../values.ts";
import { copyVersion } from "../program.ts";
import type { InstanceListing, InstanceRow, Report, Run } from "./seam.ts";

/** What launchd and the disk are asked with. */
export interface LaunchdMachine {
  readonly home: string;
  readonly uid: number;
  readonly run: Run;
}

/** What a listing reads of a plist: its Label and its arguments. */
export interface PlistFacts {
  label: string;
  args: string[];
}

/** What one kind of service differs in. */
export interface AgentKind {
  /** The default instance's label; `<base>.<name>` is a named one's. */
  readonly base: string;
  /** The log's file name for an instance. */
  log(instance: string | null): string;
  /** What a listing calls a file no command can manage: `not a <noun> it can manage`. */
  readonly noun: string;
  /** Whether the kind has a `stop`, whose `disable` a load must clear and an undone load must set again. */
  readonly stops: boolean;
  /** The instance a plist of this kind starts and the copy it runs (undefined with no entry file), or why the file is not one to manage. */
  inspect(
    file: string,
    facts: PlistFacts,
  ): { instance: string | null; copy: string | undefined } | { reason: string };
}

// The rule of an instance's name (`core/instance.ts`, `parseInstanceName`), kept here because the
// host layer imports nothing of the core; `test/host/service/launchd.test.ts` holds the two
// together. `service list` reads plists it did not write, so it checks the name itself.
const INSTANCE_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
const RESERVED_NAMES = ["default", "pardner"];

/** Whether `name` is a name an instance may have. */
export function isInstanceName(name: string): boolean {
  return INSTANCE_NAME.test(name) && !RESERVED_NAMES.includes(name);
}

/** The service's label: the kind's base for the default instance, `<base>.<name>` else. */
export function agentLabel(kind: AgentKind, instance: string | null): string {
  return instance === null ? kind.base : `${kind.base}.${instance}`;
}

/** The instance of `kind` a loaded label names (null for the default), or undefined for another job. */
export function instanceOfLabel(kind: AgentKind, label: string): string | null | undefined {
  if (label === kind.base) return null;
  const name = label.startsWith(`${kind.base}.`) ? label.slice(kind.base.length + 1) : "";
  return isInstanceName(name) ? name : undefined;
}

function agentsDir(home: string): string {
  return join(home, "Library", "LaunchAgents");
}

/** The plist's path for the instance of the user whose home is `home`. */
export function agentPlistPath(kind: AgentKind, home: string, instance: string | null): string {
  return join(agentsDir(home), `${agentLabel(kind, instance)}.plist`);
}

/** The file launchd writes the instance's stdout and stderr to. */
export function agentLogPath(kind: AgentKind, home: string, instance: string | null): string {
  return join(home, "Library", "Logs", "pardner", kind.log(instance));
}

/** `text` as it goes between two tags of a property list. */
export function xml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/** The plist that starts `args` at login, keeps it alive and writes its output to `log`. */
export function agentPlist(job: {
  label: string;
  args: readonly string[];
  path?: string;
  exitTimeOut?: number;
  log: string;
}): string {
  const environment =
    job.path === undefined
      ? ""
      : `
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xml(job.path)}</string>
  </dict>`;
  const exitTimeOut =
    job.exitTimeOut === undefined
      ? ""
      : `
  <key>ExitTimeOut</key>
  <integer>${job.exitTimeOut}</integer>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${job.label}</string>
  <key>ProgramArguments</key>
  <array>
${job.args.map((text) => `    <string>${xml(text)}</string>`).join("\n")}
  </array>${environment}
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>${exitTimeOut}
  <key>StandardOutPath</key>
  <string>${xml(job.log)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(job.log)}</string>
</dict>
</plist>
`;
}

export interface ListedJob {
  pid: number | null;
  lastExit: number | null;
}

/** The jobs `launchctl list` prints, one per row of three columns; the header and noise are skipped. */
function listedRows(output: string): Array<ListedJob & { label: string }> {
  const number = (text: string): number | null => (/^-?\d+$/.test(text) ? Number(text) : null);
  return output.split("\n").flatMap((line) => {
    const columns = line.trim().split(/\s+/);
    if (columns.length !== 3) return [];
    return [
      {
        label: columns[2] as string,
        pid: number(columns[0] as string),
        lastExit: number(columns[1] as string),
      },
    ];
  });
}

/** The job `label` in the output of `launchctl list`, or null when it is not loaded. */
export function listedJob(output: string, label: string): ListedJob | null {
  const row = listedRows(output).find((job) => job.label === label);
  return row === undefined ? null : { pid: row.pid, lastExit: row.lastExit };
}

class LaunchctlError extends Error {}

function refusedBy(verb: string, result: ReturnType<Run>): LaunchctlError {
  const said = (result.stderr || result.stdout).trim();
  return new LaunchctlError(`launchctl ${verb} failed${said === "" ? "" : `: ${said}`}`);
}

function launchctl(run: Run, args: readonly string[]): string {
  const result = run("launchctl", args);
  if (result.status !== 0) throw refusedBy(args[0] as string, result);
  return result.stdout;
}

export const ok = (out: string[]): Report => ({ code: 0, out, err: [] });
export const failed = (code: number, err: string[]): Report => ({ code, out: [], err });

/** The result of `action`, or the sentence of the failure of launchctl or of a file it touched. */
function attempt<T>(action: () => T): { done: T } | { failure: string } {
  try {
    return { done: action() };
  } catch (error) {
    if (error instanceof LaunchctlError) return { failure: error.message };
    // A file it could not read or write, such as a folder it may not create: Node's message
    // names the path and the reason.
    if (error instanceof Error && errorCode(error) !== undefined) {
      return { failure: error.message };
    }
    throw error;
  }
}

/** Runs `action`; a failure of launchctl or of a file becomes a report with its sentence. */
export function guarded(action: () => Report): Report {
  const attempted = attempt(action);
  return "failure" in attempted ? failed(1, [attempted.failure]) : attempted.done;
}

/**
 * A second name, `name`, for the file at `path`, so that a put-back returns that very file, with
 * its mode, or the symbolic link it is. Null when there is no file.
 */
function secondName(path: string, name: string): string | null {
  const there = lstatSync(path, { throwIfNoEntry: false });
  if (there === undefined) return null;
  if (there.isSymbolicLink()) symlinkSync(readlinkSync(path), name);
  else linkSync(path, name);
  return name;
}

/** Removes the earlier file's second name, if any; the line that names it when it stays. */
function dropped(earlier: string | null): string[] {
  if (earlier === null) return [];
  const removed = attempt(() => rmSync(earlier, { force: true }));
  return "failure" in removed
    ? [`Could not remove ${earlier}, which holds the earlier plist: ${removed.failure}.`]
    : [];
}

/** The service of one instance of one kind, on this machine. */
export class LaunchAgent {
  readonly label: string;
  readonly plist: string;
  readonly log: string;
  readonly #kind: AgentKind;
  readonly #machine: LaunchdMachine;

  constructor(kind: AgentKind, instance: string | null, machine: LaunchdMachine) {
    this.#kind = kind;
    this.#machine = machine;
    this.label = agentLabel(kind, instance);
    this.plist = agentPlistPath(kind, machine.home, instance);
    this.log = agentLogPath(kind, machine.home, instance);
  }

  get #target(): string {
    return `gui/${this.#machine.uid}/${this.label}`;
  }

  /** The job as `launchctl list` shows it, null when not loaded. */
  job(): ListedJob | null {
    return listedJob(launchctl(this.#machine.run, ["list"]), this.label);
  }

  /** As `ServiceManager.running`. */
  running(): { pid: number | null } | { failure: string } {
    const listed = attempt(() => ({ pid: this.job()?.pid ?? null }));
    return "failure" in listed ? listed : listed.done;
  }

  present(): boolean {
    return existsSync(this.plist);
  }

  /**
   * Writes, checks and loads `text`, for a caller that has found no job loaded. `notes` when it is
   * loaded (empty, or the file it left behind), else `failure`, its lines. A failure before the
   * plist is replaced is its reason alone and changes nothing. After a failed load launchctl's
   * error comes first, then what was done with the plist, nothing when another install has taken
   * the job or the file. The plist's path never holds part of a text or one `plutil` has not read,
   * and the earlier file is kept under a second name until the new one is loaded.
   */
  install(text: string): { notes: string[] } | { failure: string[] } {
    // Neither ends in `.plist`, so no listing takes one for a service.
    const temporary = `${this.plist}.${process.pid}.tmp`;
    const earlierName = `${this.plist}.${process.pid}.earlier`;
    const written = attempt((): { earlier: string | null } | { refusal: string } => {
      mkdirSync(dirname(this.plist), { recursive: true });
      mkdirSync(dirname(this.log), { recursive: true });
      try {
        // launchd loads no file that group or others can write (`man launchctl`, `load`).
        writeFileSync(temporary, text, { flag: "wx", mode: 0o644, flush: true });
        const lint = this.#machine.run("plutil", ["-lint", temporary]);
        if (lint.status !== 0) {
          const said = (lint.stdout || lint.stderr).trim();
          return { refusal: `plutil refused ${this.plist}: ${said}` };
        }
        // Throws on an `earlierName` that is there already, which is an older install's to keep.
        const earlier = secondName(this.plist, earlierName);
        try {
          renameSync(temporary, this.plist);
        } catch (error) {
          dropped(earlier);
          throw error;
        }
        return { earlier };
      } finally {
        rmSync(temporary, { force: true });
      }
    });
    if ("failure" in written) return { failure: [written.failure] };
    if ("refusal" in written.done) return { failure: [written.done.refusal] };
    const { earlier } = written.done;
    const loaded = attempt(() => this.load());
    if ("failure" in loaded) return { failure: [loaded.failure, ...this.#undo(text, earlier)] };
    return { notes: dropped(earlier) };
  }

  /**
   * Undoes an install whose load failed, unless the job or the file is another install's by now:
   * the lines of what was done, the last saying what the plist holds. `load()` has run `enable`
   * for a kind that stops, which clears a stop's `disable`, so a plist that was there (a stopped
   * service: install refuses a loaded one) is disabled again, or a login would start the service
   * the owner stopped.
   */
  #undo(text: string, earlier: string | null): string[] {
    const listed = attempt(() => this.job());
    // A launchd that cannot say whether the job is loaded leaves the plist as the failure left it.
    if ("failure" in listed) {
      const kept = earlier === null ? "" : ` The earlier one is kept as ${earlier}.`;
      return [
        `Left ${this.plist} as this install wrote it: launchd does not say whether the service is loaded.${kept}`,
      ];
    }
    const undone = attempt((): string[] => {
      const ours = existsSync(this.plist) && readFileSync(this.plist).equals(Buffer.from(text));
      if (listed.done !== null || !ours) return dropped(earlier);
      if (earlier === null) {
        rmSync(this.plist);
        return [`Removed ${this.plist}.`];
      }
      renameSync(earlier, this.plist);
      // `rename` between two hard links of one file does nothing and leaves both.
      const left = dropped(earlier);
      if (this.#kind.stops) {
        const disabled = attempt(() => this.disable());
        if ("failure" in disabled) {
          left.push(
            `Could not disable the service again: ${disabled.failure}. It may start at the next login.`,
          );
        }
      }
      return [...left, `Put back the earlier ${this.plist}.`];
    });
    if ("done" in undone) return undone.done;
    return [
      earlier === null
        ? `Could not remove ${this.plist}: ${undone.failure}.`
        : `Could not put back the earlier ${this.plist}: ${undone.failure}. It is kept as ${earlier}.`,
    ];
  }

  /** Unloads the job and removes the file; `kept` names what stays beside the log's folder. */
  uninstall(kept: string): Report {
    return guarded(() => {
      const loaded = this.job() !== null;
      const present = this.present();
      if (!loaded && !present) return ok([`${this.label} is not installed.`]);
      const out: string[] = [];
      if (loaded) {
        // Returns at once, and launchd cuts the job's drain at its `ExitTimeOut`. Waiting here
        // would deadlock a command a session of this job runs: the drain waits for its turn.
        launchctl(this.#machine.run, ["bootout", this.#target]);
        out.push(`Stopping ${this.label}.`);
      }
      if (present) {
        // A `stop`'s `disable` would otherwise outlive the service in launchd's database.
        if (this.#kind.stops) launchctl(this.#machine.run, ["enable", this.#target]);
        rmSync(this.plist);
        out.push(`Removed ${this.plist}.`);
      }
      out.push(`Left in place: ${kept} and ${dirname(this.log)}.`);
      return ok(out);
    });
  }

  /** Loads the plist. A `stop`'s `disable` makes launchd refuse the `bootstrap`. */
  load(): void {
    if (this.#kind.stops) launchctl(this.#machine.run, ["enable", this.#target]);
    launchctl(this.#machine.run, ["bootstrap", `gui/${this.#machine.uid}`, this.plist]);
  }

  /** `SIGTERM` to the job's process: launchd starts it again. */
  terminate(): void {
    launchctl(this.#machine.run, ["kill", "TERM", this.#target]);
  }

  /** `disable`, then `bootout`; a refused `bootout` enables again. */
  stop(): void {
    this.disable();
    const result = this.#machine.run("launchctl", ["bootout", this.#target]);
    if (result.status !== 0) {
      // A job left running must not stay disabled: `start` and `install` refuse a loaded job,
      // so nothing would clear it, and the next login would not load the service.
      this.#machine.run("launchctl", ["enable", this.#target]);
      throw refusedBy("bootout", result);
    }
  }

  /** Keeps a login from loading the plist; a loaded job runs on. */
  disable(): void {
    launchctl(this.#machine.run, ["disable", this.#target]);
  }
}

/** The Label and program arguments of the plist at `file`, or why no kind reads a service from it. */
function plistFacts(run: Run, file: string): PlistFacts | { reason: string } {
  const unreadable = { reason: "its plist cannot be read" };
  const result = run("plutil", ["-convert", "json", "-o", "-", file]);
  if (result.status !== 0) return unreadable;
  try {
    const parsed: unknown = JSON.parse(result.stdout);
    if (!isRecord(parsed)) return unreadable;
    const args = parsed.ProgramArguments;
    if (!Array.isArray(args) || !args.every((item) => typeof item === "string")) return unreadable;
    const label = typeof parsed.Label === "string" ? parsed.Label : null;
    return label === null ? { reason: "it has no Label" } : { label, args };
  } catch {
    return unreadable;
  }
}

/** The names in `folder`, none when it is not there; a folder that cannot be read throws. */
function namesIn(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return [];
    throw error;
  }
}

/**
 * Every service of `kind` on the machine, the default instance first and the others by name. A
 * folder or a `launchctl` that cannot be read is the listing's `failure`.
 */
export function listAgents(kind: AgentKind, machine: LaunchdMachine): InstanceListing {
  const attempted = attempt((): InstanceListing => {
    const directory = agentsDir(machine.home);
    // `<base>.plist` and `<base>.<...>.plist` may be a service of this kind. Which instance one is
    // comes from `inspect`.
    const files = namesIn(directory)
      .filter((name) => name.endsWith(".plist"))
      .filter((name) => {
        const label = name.slice(0, -".plist".length);
        return (
          label === kind.base ||
          (label.startsWith(`${kind.base}.`) && label.length > kind.base.length + 1)
        );
      })
      .sort();
    const listing = launchctl(machine.run, ["list"]);
    const rows: InstanceRow[] = [];
    // A job can outlive its plist (the file removed by hand): launchd keeps it loaded, and only
    // `launchctl list` knows.
    for (const { label, pid } of listedRows(listing)) {
      const instance = instanceOfLabel(kind, label);
      if (instance !== undefined && !files.includes(`${label}.plist`)) {
        rows.push({ instance, loaded: true, pid, entry: "plist-gone" });
      }
    }
    // What no command of an instance could find or remove is named, not listed as one.
    const refused: string[] = [];
    for (const file of files) {
      const facts = plistFacts(machine.run, join(directory, file));
      const found = "reason" in facts ? facts : kind.inspect(file, facts);
      if ("reason" in found) {
        refused.push(`${file}: not a ${kind.noun} it can manage: ${found.reason}`);
        continue;
      }
      const { instance, copy } = found;
      const job = listedJob(listing, agentLabel(kind, instance));
      rows.push({
        instance,
        loaded: job !== null,
        pid: job?.pid ?? null,
        entry: copy === undefined ? "unreadable" : { copy, version: copyVersion(copy) },
      });
    }
    // `mac02` and `mac2` compare equal as numbers: the name itself then orders them, whatever order they were read in.
    rows.sort((a, b) => {
      const [first, second] = [a.instance ?? "", b.instance ?? ""];
      return compareNames(first, second) || compareCodePoints(first, second);
    });
    return { rows, refused };
  });
  return "failure" in attempted ? attempted : attempted.done;
}
