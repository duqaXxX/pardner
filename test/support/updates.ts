/**
 * A host for the tests of the update (`UpdatesHost`): every answer is a field a test sets, every
 * call is recorded, and `install` can be held until the test lets it end. No npm runs and no
 * service is signalled.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  ByHand,
  InstallOutcome,
  ListedJobs,
  NotUpdatable,
  RestartFailure,
  UpdateFailure,
  UpdateLockHeld,
  UpdatesHost,
} from "../../src/core/port/updates.ts";
import type { CommandResult, RunAsync } from "../../src/host/run.ts";
import type {
  CopyJob,
  CopyJobs,
  CopyListed,
  InstanceListing,
  InstanceRow,
  Report,
  ServiceManager,
} from "../../src/host/service/seam.ts";
import type { Declaration } from "../../src/requires.ts";
import type { UpdateMachine } from "../../src/updates-host.ts";
import { packageVersion } from "../../src/version.ts";

/** The sentences the services' own module words (`CopyJobs.byHand`), as a test that fakes it holds them. */
export const FAKE_BY_HAND: ByHand = {
  held: "The services run from this copy, and they are updated by hand.",
  unlisted: "The services could not be listed, so nothing was installed.",
};

export const COPY = "/fake/lib/node_modules/pardner";

export class FakeUpdatesHost implements UpdatesHost {
  installed = "0.3.0";
  logFile = "/fake/logs/pardner.log";
  /** `latest()` answers this. */
  newest: { version: string } | { failure: UpdateFailure } = { version: "0.3.1" };
  /** `declaration()` answers this, whichever version is asked; a function decides per version. */
  declared: Declaration | ((version: string) => Declaration) = { kind: "none" };
  /** `declaration()` throws this while it is set. */
  declarationThrows: Error | null = null;
  /** While set, `declaration()` waits for it: the test holds the read under way. */
  declarationHold: Promise<void> | null = null;
  /** `updatable()` answers this. */
  copy: { copy: string } | { refusal: NotUpdatable } | { swapping: true } = { copy: COPY };
  /** `copyVersion()` answers this. */
  held: string | null = "0.3.0";
  service = true;
  others: (string | null)[] = [];
  /** `lock()` answers null while this is set: another process holds it. */
  lockTaken = false;
  /** `updateHeld()` answers this: another process, or the terminal, is updating now. */
  updating = false;
  /** What `restartOthers` reports: the instances that did not restart. */
  restartFailures: RestartFailure[] = [];
  /** What `install` ends with; a function to decide per call. */
  outcome: InstallOutcome | ((version: string) => InstallOutcome) = {
    kind: "installed",
    version: "0.3.1",
  };
  /** While set, `install` waits for it: the test holds an install under way. */
  hold: Promise<void> | null = null;
  /** Every call in order: `latest`, `updatable`, `lock`, `install 0.3.1`, `restartOthers`, `restart`... */
  readonly calls: string[] = [];
  /** Locks taken and not yet released. */
  heldLocks = 0;
  /** What `install` was told, in order. */
  readonly installs: Array<{ copy: string; version: string }> = [];
  /** The signal each question and each install was given, in order. */
  readonly signals: Array<{ call: string; signal: AbortSignal }> = [];

  async latest(signal: AbortSignal): Promise<{ version: string } | { failure: UpdateFailure }> {
    this.calls.push("latest");
    this.signals.push({ call: "latest", signal });
    return this.newest;
  }

  async declaration(version: string, signal: AbortSignal): Promise<Declaration> {
    this.calls.push(`declaration ${version}`);
    this.signals.push({ call: "declaration", signal });
    if (this.declarationHold !== null) await this.declarationHold;
    if (this.declarationThrows !== null) throw this.declarationThrows;
    return typeof this.declared === "function" ? this.declared(version) : this.declared;
  }

  async updatable(
    signal: AbortSignal,
  ): Promise<{ copy: string } | { refusal: NotUpdatable } | { swapping: true }> {
    this.calls.push("updatable");
    this.signals.push({ call: "updatable", signal });
    return this.copy;
  }

  copyVersion(): string | null {
    this.calls.push("copyVersion");
    return this.held;
  }

  supervised(): boolean {
    this.calls.push("supervised");
    return this.service;
  }

  sharing(): readonly (string | null)[] {
    return this.others;
  }

  async lock(): Promise<UpdateLockHeld | null> {
    this.calls.push("lock");
    if (this.lockTaken) return null;
    this.heldLocks += 1;
    return {
      release: async () => {
        this.calls.push("unlock");
        this.heldLocks -= 1;
      },
    };
  }

  async install(copy: string, version: string, signal: AbortSignal): Promise<InstallOutcome> {
    this.calls.push(`install ${version}`);
    this.installs.push({ copy, version });
    this.signals.push({ call: "install", signal });
    if (this.hold !== null) await this.hold;
    return typeof this.outcome === "function" ? this.outcome(version) : this.outcome;
  }

  async updateHeld(): Promise<boolean> {
    this.calls.push("updateHeld");
    return this.updating;
  }

  async restartOthers(): Promise<readonly RestartFailure[]> {
    this.calls.push("restartOthers");
    return this.restartFailures;
  }

  /** What `jobs()` answers: the jobs loaded from the copy. */
  loadedJobs: Array<{ title: string; version: string | null }> = [];

  /** `byHand` answers this: the sentences of a system that has relay services. */
  byHand: ByHand | null = FAKE_BY_HAND;

  /** `jobs()` answers a failure with this sentence while it is set: the service manager could not be read. */
  jobsFailure: string | null = null;

  jobs(): ListedJobs {
    this.calls.push("jobs");
    return this.jobsFailure === null ? this.loadedJobs : { failure: this.jobsFailure };
  }

  restart(): void {
    this.calls.push("restart");
  }

  restartNow(): void {
    this.calls.push("restartNow");
  }

  changelog(version: string): string {
    return `https://example.test/changelog/v${version}`;
  }
}

// ---- the machine of the daemon's wiring (`UpdateMachine`)

/** One command npm was run with, as the daemon's host layer sends it. */
export type NpmCall = readonly string[];

/** A service manager that signals nothing: its pid, its rows and its restarts are fields. */
export class FakeService implements ServiceManager {
  /** `runningPid()` answers this. */
  pid: number | null = null;
  rows: InstanceRow[] = [];
  /** `restart()` was called this many times. */
  restarts = 0;
  /** What `restart()` reports. */
  code = 0;

  install(): Report {
    throw new Error("a test never installs a service");
  }

  uninstall(): Report {
    throw new Error("a test never removes a service");
  }

  status(): Report {
    return { code: 0, out: [], err: [] };
  }

  restart(): Report {
    this.restarts += 1;
    return { code: this.code, out: [], err: this.code === 0 ? [] : ["restart refused"] };
  }

  stop(): Report {
    throw new Error("a test never stops a service");
  }

  start(): Report {
    throw new Error("a test never starts a service");
  }

  list(): Report {
    return { code: 0, out: [], err: [] };
  }

  instances(): InstanceListing {
    return { rows: this.rows, refused: [] };
  }

  running(): { pid: number | null } {
    return { pid: this.pid };
  }

  runningPid(): number | null {
    return this.pid;
  }
}

/**
 * The machine the daemon runs on, in a folder of the test's: npm answers from fields (the newest
 * version, which versions are published, how an install ends) and an install writes the version
 * into the copy's `package.json` as npm does, so the daemon's own read of it finds it. No npm
 * runs and no service is signalled. By default npm cannot reach the registry and no service
 * manager exists: the daemon then offers nothing, as on a machine with no network.
 */
export class FakeMachine implements UpdateMachine {
  /** `<npm root -g>`; the copy is `<root>/pardner`. */
  readonly root: string;
  readonly copy: string;
  /** The newest version npm finds; null: the registry is unreachable. */
  newest: string | null = null;
  /** The versions `npm view pardner@<version>` finds, besides `newest`. */
  readonly published = new Set<string>();
  /** What `npm view pardner@<version> pardner --json` prints for a published version: the field as text; empty prints nothing, as a release with no field. */
  declaration = "";
  /** The version an install leaves in the copy; `null`: the one asked. */
  leaves: string | null = null;
  /** The status an install ends with. */
  installStatus = 0;
  /** Every npm command run, in order. */
  readonly npm: NpmCall[] = [];
  /** The signal each npm command was given, in the same order (undefined: none). */
  readonly npmSignals: Array<AbortSignal | undefined> = [];
  /** Per instance name (`""` for the default instance): its service manager; absent: none. */
  readonly services = new Map<string, FakeService>();
  /** The other jobs that run a copy; null: the system has none. */
  copyJobs: CopyJobs | null = null;

  constructor(base: string, version: string) {
    this.root = join(base, "global", "lib", "node_modules");
    this.copy = join(this.root, "pardner");
    mkdirSync(join(this.copy, "dist"), { recursive: true });
    writeFileSync(join(this.copy, "dist", "main.js"), "");
    this.#write(version);
    this.published.add(version);
  }

  #write(version: string): void {
    writeFileSync(join(this.copy, "package.json"), JSON.stringify({ name: "pardner", version }));
  }

  /** The version the copy's `package.json` holds now. */
  get held(): string | null {
    return packageVersion(join(this.copy, "package.json"));
  }

  run: RunAsync = async (command, args, signal) => {
    assert.equal(command, "npm", "the update runs npm and nothing else");
    this.npm.push(args);
    this.npmSignals.push(signal);
    const [verb, ...rest] = args;
    const ok = (stdout: string): CommandResult => ({ status: 0, stdout, stderr: "" });
    const refused = (code: string): CommandResult => ({
      status: 1,
      stdout: "",
      stderr: `npm error code ${code}\n`,
    });
    if (verb === "root") return ok(`${this.root}\n`);
    if (verb === "view") {
      const spec = rest[0] ?? "";
      if (spec === "pardner") {
        return this.newest === null ? refused("ECONNREFUSED") : ok(JSON.stringify(this.newest));
      }
      const version = spec.replace(/^pardner@/, "");
      // The field of the release, not its version: `npm view pardner@<version> pardner --json`.
      if (rest[1] === "pardner") {
        return this.published.has(version) || version === this.newest
          ? ok(this.declaration)
          : refused("E404");
      }
      return this.published.has(version) || version === this.newest
        ? ok(JSON.stringify(version))
        : refused("E404");
    }
    if (verb === "install") {
      const version = (rest[1] ?? "").replace(/^pardner@/, "");
      if (this.installStatus === 0) this.#write(this.leaves ?? version);
      return { status: this.installStatus, stdout: "", stderr: "" };
    }
    throw new Error(`an npm command the test did not expect: ${args.join(" ")}`);
  };

  entry(): string {
    return join(this.copy, "dist", "main.js");
  }

  service(instance: string | null): ServiceManager | null {
    return this.services.get(instance ?? "") ?? null;
  }

  jobs(): CopyJobs | null {
    return this.copyJobs;
  }
}

/** Jobs beside the daemons, by neutral titles; `restart` is recorded and answers `code`. */
export class FakeJobs implements CopyJobs {
  readonly byHand = FAKE_BY_HAND;
  /** The copies asked about, in order. */
  readonly asked: string[] = [];
  /** `jobsOn` and `listedOn` answer a failure with this sentence while it is set. */
  failure: string | null = null;
  /** `listedOn` throws this while it is set. */
  throws: Error | null = null;
  /** The copies `listedOn` was asked about, in order. */
  readonly listed: string[] = [];
  /** The version each job of `listedOn` holds. */
  version: string | null = "0.3.0";
  readonly restarted: string[] = [];
  /** The exit code of `restart` per title; absent: 0. */
  readonly codes = new Map<string, number>();

  /** The titles of the jobs that run each copy, or of the ones that run whichever copy is asked. */
  readonly running: Record<string, string[]> | string[];

  constructor(running: Record<string, string[]> | string[]) {
    this.running = running;
  }

  jobsOn(copy: string): CopyJob[] | { failure: string } {
    this.asked.push(copy);
    if (this.failure !== null) return { failure: this.failure };
    const titles = Array.isArray(this.running) ? this.running : (this.running[copy] ?? []);
    return titles.map((title, index) => ({
      title,
      pid: 900 + index,
      running: () => ({ pid: 900 + index }),
      restart: (): Report => {
        this.restarted.push(title);
        const code = this.codes.get(title) ?? 0;
        return { code, out: [], err: code === 0 ? [] : ["restart refused"] };
      },
    }));
  }

  listedOn(copy: string): CopyListed[] | { failure: string } {
    this.listed.push(copy);
    if (this.throws !== null) throw this.throws;
    if (this.failure !== null) return { failure: this.failure };
    const titles = Array.isArray(this.running) ? this.running : (this.running[copy] ?? []);
    return titles.map((title) => ({ title, version: this.version }));
  }
}
