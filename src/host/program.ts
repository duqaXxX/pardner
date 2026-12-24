/**
 * The program a service manager starts: which Node, which file, and the folders a session's
 * commands need on their `PATH`. Read from the command being run, so `pardner service install`
 * names the copy it was started from. Also what an update asks of that copy once it runs: its
 * version, and whether a process started before it was replaced.
 */
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { packageVersion } from "../version.ts";
import type { Run } from "./service/seam.ts";

export interface Program {
  /** The Node to start, as found on `PATH`: a link such as Homebrew's survives an upgrade. */
  node: string;
  /** The real path of the entry file, `dist/main.js` of the installed package. */
  main: string;
  /** npm's global `bin` folder when the entry is a global install, else null. */
  npmBin: string | null;
  /** The agents' executables as found on `PATH`, links kept: a native install's survives an update. */
  agentExecutables: readonly string[];
}

/**
 * The first executable file called `name` in the absolute folders of `pathVariable`, or null. A
 * relative folder (`.`) names the caller's working folder, which a service does not share.
 */
export function findOnPath(name: string, pathVariable: string): string | null {
  for (const folder of pathVariable.split(delimiter)) {
    if (!isAbsolute(folder)) continue;
    const candidate = join(folder, name);
    try {
      // A folder passes the access check too.
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {}
  }
  return null;
}

// npm's folders page (read 2026-10-16): "Global installs on Unix systems go to
// `{prefix}/lib/node_modules`" and executables "are linked into `{prefix}/bin` on Unix".
const GLOBAL_ENTRY = /^(.*)\/lib\/node_modules\/pardner\/dist\/main\.js$/;

/**
 * The program of the running command: `entry` is `process.argv[1]` (npm's link in its `bin`
 * folder, resolved here), `pathVariable` the caller's `PATH`, `execPath` the fallback Node,
 * `executables` the agents' own, each kept only when the caller's `PATH` finds it.
 */
export function programOf(
  entry: string,
  pathVariable: string,
  execPath: string,
  executables: readonly string[] = [],
): Program {
  const main = realpathSync(entry);
  const prefix = GLOBAL_ENTRY.exec(main)?.[1];
  return {
    node: findOnPath("node", pathVariable) ?? execPath,
    main,
    npmBin: prefix === undefined ? null : join(prefix, "bin"),
    agentExecutables: executables.flatMap((name) => findOnPath(name, pathVariable) ?? []),
  };
}

/**
 * The folders of the service's `PATH`: Node's own first, then npm's, then the agents' executables'
 * not among the system's, then the system's in their order.
 */
export function servicePath(program: Program, system: readonly string[]): string {
  const folders = [
    dirname(program.node),
    program.npmBin,
    ...program.agentExecutables
      .map((path) => dirname(path))
      .filter((path) => !system.includes(path)),
    ...system,
  ];
  return [...new Set(folders.filter((folder) => folder !== null))].join(":");
}

/** The package folder of the copy whose entry file is `main`: the folder above `dist/`. */
export function copyOf(main: string): string {
  return dirname(dirname(main));
}

const manifestOf = (copy: string): string => join(copy, "package.json");

/** The version in the `package.json` of the package folder `copy` now; null when it cannot be read. */
export function copyVersion(copy: string): string | null {
  return packageVersion(manifestOf(copy));
}

// `man ps`: `etime`, "elapsed running time", printed `[[dd-]hh:]mm:ss`. A number in whole
// seconds, which needs no language and no time zone, where `lstart` is words in both.
const ELAPSED = /^\s*(?:(?:(\d+)-)?(\d\d):)?(\d\d):(\d\d)\s*$/;

/** `ps`'s elapsed time as seconds; null for anything else. */
export function elapsedSeconds(etime: string): number | null {
  const found = ELAPSED.exec(etime);
  if (found === null) return null;
  const [days = 0, hours = 0, minutes = 0, seconds = 0] = found
    .slice(1)
    .map((part) => Number(part ?? 0));
  return ((days * 24 + hours) * 60 + minutes) * 60 + seconds;
}

/** When the process `pid` started, in `now`'s epoch milliseconds and to the second; null when `ps` cannot say. */
export function processStart(run: Run, pid: number, now: () => number): number | null {
  // Read before `ps` runs: read after, a slow `ps` would date the process later than it started.
  const at = now();
  const said = run("ps", ["-o", "etime=", "-p", String(pid)]);
  const elapsed = said.status === 0 ? elapsedSeconds(said.stdout) : null;
  return elapsed === null ? null : at - elapsed * 1000;
}

/**
 * Whether the process `pid` certainly started after the copy was replaced, and so runs what it
 * holds now; false also when that cannot be told.
 */
export function startedAfterReplaced(
  run: Run,
  pid: number,
  copy: string,
  now: () => number,
): boolean {
  // Every `npm install -g` makes a new `package.json`, the same version again included, and
  // nothing can set a change time back (measured 2026-12-24, npm 11.21.3, macOS 27.3).
  let replaced: number;
  try {
    replaced = statSync(manifestOf(copy)).ctimeMs;
  } catch {
    return false;
  }
  const started = processStart(run, pid, now);
  // `ps` counts in whole seconds: the start may be a second earlier than this.
  return started !== null && started - 1000 > replaced;
}
