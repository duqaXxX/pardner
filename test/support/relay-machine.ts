/**
 * A machine with relay jobs and daemons on it, for the tests of the relay's service and of the
 * updates that restart it: plists written under a temporary home, `launchctl` and `plutil` faked
 * at `Run` (the plist's facts come from the job list, not from a real `plutil`). Nothing real runs.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { agentLogPath } from "../../src/host/service/launch-agent.ts";
import { plistFor } from "../../src/host/service/launchd.ts";
import { RELAY, relayLabelOf, relayPlistFor } from "../../src/host/service/relay.ts";
import { recordingRun } from "./launch-agent.ts";

export interface MachineJob {
  /** `relay` for a relay's job, `daemon` for a daemon's. */
  kind: "relay" | "daemon";
  /** The instance's name, null for the default. */
  instance: string | null;
  /** The entry file the plist starts. */
  entry: string;
  /** The pid `launchctl list` shows; null for a loaded job that does not run. */
  pid: number | null;
  /** Whether `launchctl list` shows it; default true. */
  loaded?: boolean;
}

const labelOf = (job: MachineJob): string =>
  job.kind === "relay"
    ? relayLabelOf(job.instance)
    : job.instance === null
      ? "local.pardner"
      : `local.pardner.${job.instance}`;

/** Writes each job's plist under `home` and returns a `Run` that answers for them, recording calls. */
export function machineOf(
  home: string,
  jobs: readonly MachineJob[],
  failing: readonly string[] = [],
) {
  const agents = join(home, "Library", "LaunchAgents");
  mkdirSync(agents, { recursive: true });
  const facts = new Map<string, { Label: string; ProgramArguments: string[] }>();
  for (const job of jobs) {
    const label = labelOf(job);
    const file = join(agents, `${label}.plist`);
    const args = [
      process.execPath,
      job.entry,
      ...(job.kind === "daemon" && job.instance !== null ? ["--instance", job.instance] : []),
    ];
    writeFileSync(
      file,
      job.kind === "relay"
        ? relayPlistFor(
            { node: process.execPath, entry: job.entry },
            join(home, "dir"),
            "127.0.0.1:1",
            agentLogPath(RELAY, home, job.instance),
            job.instance,
          )
        : plistFor(
            { node: process.execPath, main: job.entry, npmBin: null, agentExecutables: [] },
            "/log",
            job.instance,
          ),
    );
    facts.set(basename(file), { Label: label, ProgramArguments: args });
  }
  const listing = [
    "PID\tStatus\tLabel",
    ...jobs
      .filter((job) => job.loaded !== false)
      .map((job) => `${job.pid ?? "-"}\t0\t${labelOf(job)}`),
  ].join("\n");
  return recordingRun((command, args) => {
    if (failing.includes(`${command} ${args[0]}`)) return { status: 1, stderr: "refused" };
    if (command === "launchctl" && args[0] === "list") return { stdout: listing };
    if (command === "plutil" && args[0] === "-convert") {
      const found = facts.get(basename(args.at(-1) as string));
      if (found === undefined) return { status: 1, stderr: "unreadable" };
      return { stdout: JSON.stringify(found) };
    }
    return undefined;
  });
}
