/**
 * `pardner update [--check] [--yes]`: the arguments it reads and what it does on a fake machine.
 * npm is faked at `RunAsync` with the shapes measured on npm 11.17.0 (2026-10-17), the service
 * manager at `ServiceManager`; the folders and the update lock are real, under a temporary home.
 * Nothing here runs `npm install`, `launchctl` or the daemon.
 */
import assert from "node:assert/strict";
import fs, {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import { answerUpdate, type Output, parseArguments, type UpdateHost, USAGE } from "../src/cli.ts";
import { directoryHeld, updateDirectory, updateLock } from "../src/core/lock.ts";
import { StateStore } from "../src/core/state.ts";
import type { CommandResult, RunAsync } from "../src/host/run.ts";
import { Launchd, plistPath } from "../src/host/service/launchd.ts";
import { relayJobs } from "../src/host/service/relay.ts";
import type {
  CopyJobs,
  InstanceListing,
  InstanceRow,
  Report,
  ServiceManager,
} from "../src/host/service/seam.ts";
import { setWriter } from "../src/log.ts";
import { machineOf } from "./support/relay-machine.ts";
import { FakeJobs } from "./support/updates.ts";

// An install that fails logs npm's words; they are not wanted in the test report.
setWriter(() => {});

const ok = (stdout: string): CommandResult => ({ status: 0, stdout, stderr: "" });

test("update reads --check or --yes, and nothing else", () => {
  const update = (check: boolean, yes: boolean) => ({ kind: "update", check, yes });
  assert.deepEqual(parseArguments(["update"]), update(false, false));
  assert.deepEqual(parseArguments(["update", "--check"]), update(true, false));
  assert.deepEqual(parseArguments(["update", "--yes"]), update(false, true));
});

test("update refuses an argument it does not know, a repeat, and --check with --yes", () => {
  const refused = (args: string[], reason: string) =>
    assert.deepEqual(parseArguments(args), { kind: "invalid", reason });
  refused(["update", "now"], 'unknown argument "now"');
  refused(["update", "--check", "--check"], "--check is given twice");
  refused(["update", "--yes", "--yes"], "--yes is given twice");
  refused(
    ["update", "--check", "--yes"],
    "--check installs nothing, so --yes has no meaning with it",
  );
  refused(["--check"], 'unknown argument "--check"');
  refused(["service", "status", "--yes"], 'unknown argument "--yes"');
  refused(["--version", "--yes"], 'unknown argument "--yes"');
});

test("update takes no instance: it updates the copy all of them run", () => {
  assert.deepEqual(parseArguments(["update", "--instance", "dev"]), {
    kind: "invalid",
    reason: "update takes no instance: it updates the copy that all of them run",
  });
  // The variable is the instance a command is about; this one is about a copy.
  assert.deepEqual(parseArguments(["update"], { PARDNER_INSTANCE: "Bad Name" }), {
    kind: "update",
    check: false,
    yes: false,
  });
});

test("the usage names update", () => {
  assert.match(USAGE, /pardner update \[--check\] \[--yes\]/);
});

// ---- on a fake machine

function captured(): Output & { stdout: string; stderr: string } {
  const output = {
    stdout: "",
    stderr: "",
    out: (text: string) => {
      output.stdout += text;
    },
    err: (text: string) => {
      output.stderr += text;
    },
  };
  return output;
}

const INSTALLED = "0.3.0";
const LATEST = "0.3.1";
const REFUSED: CommandResult = {
  status: 1,
  stdout: "",
  stderr: "npm error code ECONNREFUSED\nnpm error syscall connect\nnpm error errno ECONNREFUSED\n",
};
const UNWRITABLE = (path: string): CommandResult => ({
  status: 243,
  stdout: "",
  stderr: `npm error code EACCES\nnpm error syscall rename\nnpm error path ${path}\nnpm error errno -13\n`,
});

const running = (instance: string | null, copy: string, pid = 100): InstanceRow => ({
  instance,
  loaded: true,
  pid,
  entry: { copy, version: INSTALLED },
});

interface World {
  host: UpdateHost;
  copy: string;
  home: string;
  /** What ran, in order: `npm ...`, `restart <instance>`, `ask <question>`. */
  calls: string[];
  /** The answers `ask` gives, in order. */
  answers: string[];
}

interface Setup {
  /** What `npm install` leaves in the copy's package.json: a version, or null for no file. */
  installs?: string | null;
  install?: CommandResult;
  latest?: CommandResult;
  /** The rows other instances add to the listing; the default instance runs on the copy. */
  rows?: (copy: string) => InstanceRow[];
  listing?: (copy: string) => InstanceListing;
  interactive?: boolean;
  restart?: (instance: string | null) => Report;
  /** Where the running copy is: in npm's global folder (default), elsewhere, or a link. */
  place?: "global" | "elsewhere" | "link";
  published?: boolean;
  noService?: boolean;
  /** The pids whose process started after the copy was replaced; any other started a day before. */
  since?: readonly number[];
  /** The pid `running` reads for an instance when it restarts; null when it no longer runs. */
  pid?: (instance: string | null) => number | null;
  /** What `running` answers for an instance, a failure included; `pid` when it answers nothing. */
  running?: (instance: string | null) => ReturnType<ServiceManager["running"]> | undefined;
  /** The statuses of each instance's threads in its `state.json`, the default one under "". */
  work?: Record<string, readonly string[]>;
  /** The other jobs that run the copy, given the copy and the home. */
  jobs?: (copy: string, home: string) => CopyJobs;
}

function world(t: { after(fn: () => void): void }, setup: Setup = {}): World {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "pardner-test-cli-update-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, "home");
  mkdirSync(home);
  const root = join(base, "global", "lib", "node_modules");
  mkdirSync(root, { recursive: true });
  const copy = join(root, "pardner");
  const place = setup.place ?? "global";
  const own = place === "global" ? copy : join(base, "checkout", "pardner");
  mkdirSync(join(own, "dist"), { recursive: true });
  writeFileSync(join(own, "dist", "main.js"), "");
  writeFileSync(join(own, "package.json"), JSON.stringify({ version: INSTALLED }));
  if (place === "link") {
    symlinkSync(own, copy);
  } else if (place === "elsewhere") {
    mkdirSync(copy, { recursive: true });
  }
  for (const [name, statuses] of Object.entries(setup.work ?? {})) {
    const folder = join(home, ".config", name === "" ? "pardner" : `pardner-${name}`);
    mkdirSync(folder, { recursive: true });
    const threads = statuses.map((status, index) => [`t-${index}`, { directory: "/w", status }]);
    const channels = { "chan-1": { directory: "/w", threads: Object.fromEntries(threads) } };
    writeFileSync(
      join(folder, "state.json"),
      JSON.stringify({ version: 3, agent: "claude", chat: "relay", channels }),
    );
  }
  const calls: string[] = [];
  const answers: string[] = [];
  const view = (version: string) => `npm view pardner@${version} version --json -g`;
  const run: RunAsync = async (command, args) => {
    const line = `${command} ${args.join(" ")}`;
    calls.push(line);
    if (line === "npm root -g") return ok(`${root}\n`);
    if (line === "npm view pardner version --json -g") return setup.latest ?? ok(`"${LATEST}"\n`);
    if (line === view(INSTALLED)) {
      return setup.published === false
        ? { status: 1, stdout: "", stderr: "npm error code E404\n" }
        : ok(`"${INSTALLED}"\n`);
    }
    const asked = /^npm install -g pardner@(.+)$/.exec(line)?.[1];
    if (asked !== undefined) {
      const result = setup.install ?? ok("changed 1 package\n");
      const left = setup.installs === undefined ? asked : setup.installs;
      if (result.status === 0 && left !== null) {
        writeFileSync(join(copy, "package.json"), JSON.stringify({ version: left }));
      }
      return result;
    }
    throw new Error(`unexpected command: ${line}`);
  };
  const rows = setup.rows?.(copy) ?? [running(null, copy)];
  const service = (instance: string | null): ServiceManager => {
    const fail = (): never => {
      throw new Error("not used by update");
    };
    // A service listed with no process still has none; the others are read only where a test says.
    const down = rows.some((row) => row.instance === instance && row.pid === null);
    return {
      install: fail,
      uninstall: fail,
      status: fail,
      stop: fail,
      start: fail,
      list: fail,
      running: () =>
        setup.running?.(instance) ?? {
          pid: setup.pid !== undefined ? setup.pid(instance) : down ? null : fail(),
        },
      runningPid: () => (setup.pid === undefined ? fail() : setup.pid(instance)),
      instances: () => setup.listing?.(copy) ?? { rows, refused: [] },
      restart: () => {
        calls.push(`restart ${instance ?? "default"}`);
        return setup.restart?.(instance) ?? { code: 0, out: ["sent"], err: [] };
      },
    };
  };
  const host: UpdateHost = {
    updateUnderWay: () => false,
    service: (instance) => (setup.noService === true ? null : service(instance.name)),
    jobs: () => setup.jobs?.(copy, home) ?? null,
    program: () => ({
      node: "/n/node",
      main: join(own, "dist", "main.js"),
      npmBin: null,
      agentExecutables: [],
    }),
    run,
    // `ps -o etime= -p <pid>` as macOS prints it, `[[dd-]hh:]mm:ss`.
    system: (command, args) => {
      assert.deepEqual([command, ...args.slice(0, -1)], ["ps", "-o", "etime=", "-p"]);
      const since = setup.since?.includes(Number(args.at(-1))) === true;
      return ok(since ? "00:00\n" : "01-00:00:00\n");
    },
    // A minute ahead, so that a process that has just started is after every file a test writes.
    now: () => Date.now() + 60_000,
    home,
    version: () => INSTALLED,
    interactive: () => setup.interactive ?? true,
    ask: async (question) => {
      calls.push(`ask ${question}`);
      return answers.shift() ?? "";
    },
    signal: (pid) => void calls.push(`SIGTERM ${pid}`),
    pause: async (ms) => void calls.push(`pause ${ms}`),
  };
  return { host, copy, home, calls, answers };
}

const CHANGELOG = `https://github.com/duqaXxX/pardner/blob/v${LATEST}/docs/CHANGELOG.md`;

test("--check prints the installed and the latest version and installs nothing", async (t) => {
  const w = world(t);
  const output = captured();
  assert.equal(await answerUpdate({ kind: "update", check: true, yes: false }, output, w.host), 0);
  assert.equal(output.stdout, `pardner ${INSTALLED} · latest ${LATEST}\n`);
  assert.equal(output.stderr, "");
  assert.deepEqual(w.calls, ["npm view pardner version --json -g"]);
});

test("--check says so when the latest version cannot be had, and answers 1", async (t) => {
  const w = world(t, { latest: REFUSED });
  const output = captured();
  assert.equal(await answerUpdate({ kind: "update", check: true, yes: false }, output, w.host), 1);
  assert.equal(output.stdout, "");
  assert.equal(
    output.stderr,
    "pardner update: the latest version is unknown: npm could not reach the registry.\n",
  );
});

test("update installs after a yes, then restarts every running instance on the copy", async (t) => {
  const w = world(t, {
    rows: (copy) => [
      running(null, copy, 1),
      // The copy of another install, a service not running and one not loaded are left alone.
      running("other", "/elsewhere/pardner", 2),
      { ...running("idle", copy), pid: null },
      { ...running("off", copy), loaded: false },
      running("work2", copy, 3),
    ],
  });
  w.answers.push("y");
  const output = captured();
  assert.equal(await answerUpdate({ kind: "update", check: false, yes: false }, output, w.host), 0);
  assert.equal(
    output.stdout,
    [
      `Update pardner ${INSTALLED} → ${LATEST} · What changed: ${CHANGELOG}`,
      "It restarts: the default instance, work2. Running turns finish first.",
      `Installing pardner ${LATEST}…`,
      `Installed pardner ${LATEST}. Sent the restart to the default instance and work2: running turns finish first.`,
      "",
    ].join("\n"),
  );
  assert.equal(output.stderr, "");
  assert.deepEqual(w.calls, [
    "npm root -g",
    `npm view pardner@${INSTALLED} version --json -g`,
    "npm view pardner version --json -g",
    "ask Update? [y/N] ",
    `npm install -g pardner@${LATEST}`,
    "restart default",
    "restart work2",
  ]);
});

test("the restart is named in a list of three with a comma and an and", async (t) => {
  const w = world(t, {
    rows: (copy) => [running(null, copy), running("a", copy), running("b", copy)],
  });
  const output = captured();
  await answerUpdate({ kind: "update", check: false, yes: true }, output, w.host);
  assert.match(output.stdout, /It restarts: the default instance, a, b\./);
  assert.match(output.stdout, /Sent the restart to the default instance, a and b:/);
});

test("Ctrl-C or Ctrl-D at the question leaves the copy as it is, with Not updated.", async (t) => {
  const w = world(t);
  w.host.ask = async () => {
    throw new DOMException("The input ended", "AbortError");
  };
  const output = captured();
  const code = await answerUpdate({ kind: "update", check: false, yes: false }, output, w.host);
  assert.equal(code, 0);
  assert.match(output.stdout, /Not updated\.\n$/);
  assert.ok(!w.calls.some((call) => call.startsWith("npm install")));
});

test("anything but a yes leaves the copy as it is", async (t) => {
  for (const reply of ["", "n", "N", "no", "maybe", "yy"]) {
    const w = world(t);
    w.answers.push(reply);
    const output = captured();
    const code = await answerUpdate({ kind: "update", check: false, yes: false }, output, w.host);
    assert.equal(code, 0, reply);
    assert.match(output.stdout, /Not updated\.\n$/, reply);
    assert.ok(!w.calls.some((call) => call.startsWith("npm install")), reply);
    assert.ok(!w.calls.some((call) => call.startsWith("restart")), reply);
  }
  for (const reply of ["y", "Y", "yes", "YES", " y "]) {
    const w = world(t);
    w.answers.push(reply);
    const code = await answerUpdate(
      { kind: "update", check: false, yes: false },
      captured(),
      w.host,
    );
    assert.equal(code, 0, reply);
    assert.ok(
      w.calls.some((call) => call.startsWith("npm install")),
      reply,
    );
  }
});

test("without a terminal it does not guess: no --yes, no update", async (t) => {
  const w = world(t, { interactive: false });
  const output = captured();
  assert.equal(await answerUpdate({ kind: "update", check: false, yes: false }, output, w.host), 1);
  assert.equal(
    output.stderr,
    "pardner update: there is no terminal to ask on; --yes updates without asking.\n",
  );
  assert.ok(!w.calls.some((call) => call.startsWith("npm install")));
  assert.ok(!w.calls.some((call) => call.startsWith("ask")));
});

test("--yes updates without asking, with or without a terminal", async (t) => {
  for (const interactive of [true, false]) {
    const w = world(t, { interactive });
    const output = captured();
    assert.equal(
      await answerUpdate({ kind: "update", check: false, yes: true }, output, w.host),
      0,
    );
    assert.ok(!w.calls.some((call) => call.startsWith("ask")));
    assert.ok(w.calls.includes(`npm install -g pardner@${LATEST}`));
    assert.match(output.stdout, /Installed pardner 0\.3\.1\./);
  }
});

test("the latest version already installed is nothing to do", async (t) => {
  const w = world(t, { latest: ok(`"${INSTALLED}"\n`) });
  const output = captured();
  assert.equal(await answerUpdate({ kind: "update", check: false, yes: true }, output, w.host), 0);
  assert.equal(output.stdout, `pardner ${INSTALLED} is already the latest version.\n`);
  assert.ok(!w.calls.some((call) => call.startsWith("npm install")));
});

test("a copy that runs a version newer than the latest is not downgraded", async (t) => {
  const w = world(t, { latest: ok('"0.2.0"\n') });
  const output = captured();
  assert.equal(await answerUpdate({ kind: "update", check: false, yes: true }, output, w.host), 0);
  assert.equal(output.stdout, `pardner ${INSTALLED} is already the latest version.\n`);
  assert.ok(!w.calls.some((call) => call.startsWith("npm install")));
});

test("with no service on the copy it only installs, and says so", async (t) => {
  for (const setup of [{ rows: () => [] }, { noService: true }]) {
    const w = world(t, setup);
    const output = captured();
    assert.equal(
      await answerUpdate({ kind: "update", check: false, yes: true }, output, w.host),
      0,
    );
    assert.equal(
      output.stdout,
      [
        `Update pardner ${INSTALLED} → ${LATEST} · What changed: ${CHANGELOG}`,
        "No service runs this copy: it is installed and nothing restarts.",
        `Installing pardner ${LATEST}…`,
        `Installed pardner ${LATEST}. No service runs this copy, so nothing was restarted.`,
        "",
      ].join("\n"),
    );
    assert.ok(!w.calls.some((call) => call.startsWith("restart")));
  }
});

test("a copy that is not the one npm install -g replaces is refused before anything is asked of the registry", async (t) => {
  const elsewhere = world(t, { place: "elsewhere" });
  const output = captured();
  assert.equal(
    await answerUpdate({ kind: "update", check: false, yes: true }, output, elsewhere.host),
    1,
  );
  assert.match(
    output.stderr,
    /^pardner update: this copy is not updated by this command: it is not the copy `npm install -g` replaces \(.*checkout.pardner\)\.\n$/,
  );
  assert.deepEqual(elsewhere.calls, ["npm root -g"]);

  const linked = world(t, { place: "link" });
  const linkOutput = captured();
  assert.equal(
    await answerUpdate({ kind: "update", check: false, yes: true }, linkOutput, linked.host),
    1,
  );
  assert.equal(
    linkOutput.stderr,
    "pardner update: this copy is not updated by this command: it is a link, not an install.\n",
  );

  const unpublished = world(t, { published: false });
  const unpublishedOutput = captured();
  assert.equal(
    await answerUpdate(
      { kind: "update", check: false, yes: true },
      unpublishedOutput,
      unpublished.host,
    ),
    1,
  );
  assert.equal(
    unpublishedOutput.stderr,
    `pardner update: this copy is not updated by this command: its version ${INSTALLED} is not published on npm.\n`,
  );
});

test("an npm that cannot say whether the copy updates, or what is latest, is told as such", async (t) => {
  const offline = world(t, { latest: REFUSED });
  const output = captured();
  assert.equal(
    await answerUpdate({ kind: "update", check: false, yes: true }, output, offline.host),
    1,
  );
  assert.equal(
    output.stderr,
    "pardner update: the latest version is unknown: npm could not reach the registry.\n",
  );
  const status = world(t, { latest: { status: 7, stdout: "", stderr: "" } });
  const statusOutput = captured();
  await answerUpdate({ kind: "update", check: false, yes: true }, statusOutput, status.host);
  assert.equal(
    statusOutput.stderr,
    "pardner update: the latest version is unknown: npm ended with status 7.\n",
  );
});

test("a failed install restarts nothing and says why", async (t) => {
  const cases: Array<[Setup, string]> = [
    [
      { install: UNWRITABLE("/opt/prefix/lib/node_modules/pardner") },
      "the update failed: npm may not write to /opt/prefix/lib/node_modules/pardner. Nothing was restarted.",
    ],
    [
      { install: { status: 243, stdout: "", stderr: "npm error code EACCES\n" } },
      "the update failed: npm may not write where it installs. Nothing was restarted.",
    ],
    [
      { install: REFUSED },
      "the update failed: npm could not reach the registry. Nothing was restarted.",
    ],
    [
      { install: { status: 137, stdout: "", stderr: "" } },
      "the update failed: npm ended with status 137. Nothing was restarted.",
    ],
    [
      { install: { status: null, stdout: "", stderr: "spawn npm ENOENT" } },
      "the update failed: npm could not be run or was killed. Nothing was restarted.",
    ],
  ];
  for (const [setup, sentence] of cases) {
    const w = world(t, setup);
    const output = captured();
    assert.equal(
      await answerUpdate({ kind: "update", check: false, yes: true }, output, w.host),
      1,
    );
    assert.equal(output.stderr, `pardner update: ${sentence}\n`);
    assert.ok(!output.stdout.includes("Installed"));
    assert.ok(!w.calls.some((call) => call.startsWith("restart")));
  }
});

test("an install that leaves another version, or none, restarts nothing", async (t) => {
  const other = world(t, { installs: INSTALLED });
  const otherOutput = captured();
  assert.equal(
    await answerUpdate({ kind: "update", check: false, yes: true }, otherOutput, other.host),
    1,
  );
  assert.equal(
    otherOutput.stderr,
    `pardner update: npm ended, but the copy now holds ${INSTALLED} instead of ${LATEST}, so nothing was restarted: the services keep running the version they started with. \`npm install -g pardner@${INSTALLED}\` puts back the version the copy held.\n`,
  );
  const none = world(t, { installs: null });
  // A killed npm leaves no package.json at all.
  rmSync(join(none.copy, "package.json"));
  const noneOutput = captured();
  assert.equal(
    await answerUpdate({ kind: "update", check: false, yes: true }, noneOutput, none.host),
    1,
  );
  assert.equal(
    noneOutput.stderr,
    `pardner update: npm ended, but the copy's version cannot be read, so nothing was restarted: the services keep running the version they started with. \`npm install -g pardner@${INSTALLED}\` repairs it.\n`,
  );
  assert.ok(!other.calls.some((call) => call.startsWith("restart")));
  assert.ok(!none.calls.some((call) => call.startsWith("restart")));
});

test("an update under way anywhere on the machine stops this one before it installs", async (t) => {
  const w = world(t);
  const held = await updateLock(w.home);
  try {
    const output = captured();
    assert.equal(
      await answerUpdate({ kind: "update", check: false, yes: true }, output, w.host),
      1,
    );
    assert.equal(
      output.stderr,
      "pardner update: an update of pardner is already under way on this machine.\n",
    );
    assert.ok(!w.calls.some((call) => call.startsWith("npm install")));
    assert.ok(!w.calls.some((call) => call.startsWith("restart")));
  } finally {
    await held.release();
  }
});

test("the update lock is held while npm installs and released after, a failed install included", async (t) => {
  for (const install of [undefined, REFUSED]) {
    const w = world(t, install === undefined ? {} : { install });
    let heldDuring = false;
    const inner = w.host.run;
    w.host.run = async (command, args) => {
      if (args[0] === "install") {
        heldDuring = await updateLock(w.home).then(
          async (lock) => {
            await lock.release();
            return false;
          },
          () => true,
        );
      }
      return inner(command, args);
    };
    await answerUpdate({ kind: "update", check: false, yes: true }, captured(), w.host);
    assert.equal(heldDuring, true);
    await (await updateLock(w.home)).release();
  }
});

test("a listing of the services that fails stops the update before it installs", async (t) => {
  const w = world(t, { listing: () => ({ failure: "launchctl list failed: Could not connect" }) });
  const output = captured();
  assert.equal(await answerUpdate({ kind: "update", check: false, yes: true }, output, w.host), 1);
  assert.equal(output.stderr, "pardner update: launchctl list failed: Could not connect\n");
  assert.ok(!w.calls.some((call) => call.startsWith("npm install")));
});

test("a restart that fails is reported, and the others are still sent", async (t) => {
  const w = world(t, {
    rows: (copy) => [running(null, copy), running("work2", copy)],
    restart: (instance) =>
      instance === null
        ? { code: 1, out: [], err: ["local.pardner is not running"] }
        : { code: 0, out: [], err: [] },
  });
  const output = captured();
  assert.equal(await answerUpdate({ kind: "update", check: false, yes: true }, output, w.host), 1);
  assert.ok(w.calls.includes("restart work2"));
  assert.match(output.stdout, /Installed pardner 0\.3\.1\./);
  // Each line says which service it is about.
  assert.equal(output.stderr, "the default instance: local.pardner is not running\n");
});

test("update restarts the jobs that run the copy, beside the daemons, and names them", async (t) => {
  const jobs = new FakeJobs(["job-1", "job-2"]);
  const w = world(t, { jobs: () => jobs });
  const output = captured();
  assert.equal(await answerUpdate({ kind: "update", check: false, yes: true }, output, w.host), 0);
  assert.match(
    output.stdout,
    /It restarts: the default instance, job-1, job-2\. Running turns finish first on the instances; the others restart at once\./,
  );
  assert.match(
    output.stdout,
    /Sent the restart to the default instance, job-1 and job-2: running turns finish first on the instances\./,
  );
  assert.deepEqual(jobs.restarted, ["job-1", "job-2"]);
});

test("a job that does not restart is told on stderr and ends the update with 1", async (t) => {
  const jobs = new FakeJobs(["job-1", "job-2"]);
  jobs.codes.set("job-1", 1);
  const w = world(t, { jobs: () => jobs });
  const output = captured();
  assert.equal(await answerUpdate({ kind: "update", check: false, yes: true }, output, w.host), 1);
  assert.equal(output.stderr, "job-1: restart refused\n");
  assert.match(output.stdout, /Sent the restart to the default instance and job-2:/);
  assert.deepEqual(jobs.restarted, ["job-1", "job-2"], "the second is tried after the first fails");
});

test("with jobs alone, no line speaks of running turns", async (t) => {
  const jobs = new FakeJobs(["job-1"]);
  const w = world(t, { rows: () => [], jobs: () => jobs });
  const output = captured();
  assert.equal(await answerUpdate({ kind: "update", check: false, yes: true }, output, w.host), 0);
  assert.match(output.stdout, /It restarts: job-1\.\n/);
  assert.match(output.stdout, /Sent the restart to job-1\.\n/);
  assert.doesNotMatch(output.stdout, /turns/);
});

test("a job listing that fails stops the update before it installs", async (t) => {
  const jobs = new FakeJobs({});
  jobs.failure = "launchctl list failed: Could not connect";
  const w = world(t, { jobs: () => jobs });
  const output = captured();
  assert.equal(await answerUpdate({ kind: "update", check: false, yes: true }, output, w.host), 1);
  assert.equal(output.stderr, "pardner update: launchctl list failed: Could not connect\n");
  assert.ok(!w.calls.some((call) => call.startsWith("npm install")));
});

test("the relay jobs of the copy are restarted, found three folders above their entry", async (t) => {
  let run: ReturnType<typeof machineOf> | undefined;
  const w = world(t, {
    jobs: (copy, home) => {
      const entry = join(copy, "dist", "relay", "main.js");
      run = machineOf(home, [
        { kind: "relay", instance: null, entry, pid: 5 },
        { kind: "relay", instance: "mini", entry, pid: 6 },
        { kind: "relay", instance: "idle", entry, pid: null },
        { kind: "relay", instance: "else", entry: "/elsewhere/pardner/dist/relay/main.js", pid: 8 },
        { kind: "daemon", instance: "work", entry: join(copy, "dist", "main.js"), pid: 9 },
      ]);
      return relayJobs({ home, uid: 501, run });
    },
  });
  const output = captured();
  assert.equal(await answerUpdate({ kind: "update", check: false, yes: true }, output, w.host), 0);
  assert.match(
    output.stdout,
    /It restarts: the default instance, the default relay, relay `mini`\. Running turns finish first on the instances; the others restart at once\./,
  );
  const kills = run?.calls.filter((call) => call.args[0] === "kill").map((call) => call.args[2]);
  assert.deepEqual(kills, ["gui/501/local.pardner-relay", "gui/501/local.pardner-relay.mini"]);
});

// ---- the question before the restarts, with work running (#632)

const TWO: Setup = {
  rows: (copy) => [running(null, copy, 1), running("work2", copy, 3)],
  work: { "": ["working"], work2: ["waiting", "working"] },
  pid: (instance) => (instance === null ? 11 : 13),
  jobs: (copy) => ({
    byHand: { held: "held", unlisted: "unlisted" },
    jobsOn: (on) =>
      on === copy
        ? [
            {
              title: "the relay",
              pid: 900,
              running: () => ({ pid: 900 }),
              restart: () => ({ code: 0, out: [], err: [] }),
            },
          ]
        : [],
    listedOn: () => [],
  }),
};
const ASKED =
  "ask 3 threads are at work, 1 of them waits for you. Restart now and resume them [r], wait [w], cancel [c]? ";
const update = { kind: "update", check: false, yes: false } as const;
const restarted = (calls: readonly string[]) =>
  calls.filter((call) => /^(ask|SIGTERM|pause|restart|npm install)/.test(call));

test("update asks once for every instance it restarts, before installing, and `r` cuts each with two signals", async (t) => {
  const w = world(t, TWO);
  w.answers.push("y", "r");
  const output = captured();
  assert.equal(await answerUpdate(update, output, w.host), 0);
  assert.deepEqual(restarted(w.calls), [
    "ask Update? [y/N] ",
    ASKED,
    `npm install -g pardner@${LATEST}`,
    "SIGTERM 11",
    "pause 1000",
    "SIGTERM 11",
    "SIGTERM 13",
    "pause 1000",
    "SIGTERM 13",
  ]);
  assert.match(
    output.stdout,
    /Sent the restart to the default instance, work2 and the relay: the work on the instances is cut and resumed after the restart\.\n$/,
  );
});

test("`w` installs and restarts as without the question", async (t) => {
  const w = world(t, TWO);
  w.answers.push("y", "w");
  const output = captured();
  assert.equal(await answerUpdate(update, output, w.host), 0);
  assert.deepEqual(restarted(w.calls).slice(2), [
    `npm install -g pardner@${LATEST}`,
    "restart default",
    "restart work2",
  ]);
  assert.match(output.stdout, /: running turns finish first on the instances\.\n$/);
});

test("`c` installs nothing and restarts nothing", async (t) => {
  const w = world(t, TWO);
  w.answers.push("y", "c");
  const output = captured();
  assert.equal(await answerUpdate(update, output, w.host), 0);
  assert.deepEqual(restarted(w.calls), ["ask Update? [y/N] ", ASKED]);
  assert.match(output.stdout, /Not updated\.\n$/);
});

test("--yes asks nothing and waits for the work", async (t) => {
  const w = world(t, TWO);
  assert.equal(await answerUpdate({ ...update, yes: true }, captured(), w.host), 0);
  assert.deepEqual(restarted(w.calls), [
    `npm install -g pardner@${LATEST}`,
    "restart default",
    "restart work2",
  ]);
});

test("with nothing at work there is no second question", async (t) => {
  const w = world(t, { ...TWO, work: {} });
  w.answers.push("y");
  assert.equal(await answerUpdate(update, captured(), w.host), 0);
  assert.deepEqual(restarted(w.calls), [
    "ask Update? [y/N] ",
    `npm install -g pardner@${LATEST}`,
    "restart default",
    "restart work2",
  ]);
});

test("an instance that no longer runs once the install has ended is restarted by its manager, not signalled", async (t) => {
  const w = world(t, { ...TWO, pid: (instance) => (instance === null ? null : 13) });
  w.answers.push("y", "r");
  assert.equal(await answerUpdate(update, captured(), w.host), 0);
  assert.deepEqual(restarted(w.calls).slice(3), [
    "restart default",
    "SIGTERM 13",
    "pause 1000",
    "SIGTERM 13",
  ]);
});

// ---- the same while a stop already waits in one of them (#632)

/** Writes, as a daemon does when its wait begins, the process id that waits. */
function waits(home: string, instance: string, pid: number): void {
  const folder = join(home, ".config", instance === "" ? "pardner" : `pardner-${instance}`);
  mkdirSync(folder, { recursive: true });
  new StateStore(join(folder, "state.json"), {
    modules: { agent: "claude", chat: "relay" },
  }).setWaitingPid(pid);
}

/** `TWO` with one pid per instance, the listing's and `runningPid`'s alike. */
const WAITS: Setup = { ...TWO, pid: (instance) => (instance === null ? 1 : 3) };

/** A world with the stops of these instances already waiting, each under the pid it runs as. */
function waitingWorld(t: Parameters<typeof world>[0], setup: Setup, ...instances: string[]): World {
  const w = world(t, setup);
  for (const name of instances) waits(w.home, name, name === "" ? 1 : 3);
  return w;
}

const STILL = `The restart of the default instance and work2 still waits: it starts pardner ${LATEST}.\n`;

test("with every instance waiting, `k` installs and sends no daemon anything", async (t) => {
  const w = waitingWorld(t, WAITS, "", "work2");
  w.answers.push("y", "k");
  const output = captured();
  assert.equal(await answerUpdate(update, output, w.host), 0);
  assert.deepEqual(restarted(w.calls), [
    "ask Update? [y/N] ",
    "ask A restart is already waiting for 3 threads. Restart now and resume them [r], keep waiting [k]? ",
    `npm install -g pardner@${LATEST}`,
  ]);
  assert.ok(output.stdout.endsWith(`Sent the restart to the relay.\n${STILL}`), output.stdout);
});

test("with one instance waiting, `k` sends the restart to the others alone", async (t) => {
  const w = waitingWorld(t, WAITS, "work2");
  w.answers.push("y", "k");
  const output = captured();
  assert.equal(await answerUpdate(update, output, w.host), 0);
  assert.deepEqual(restarted(w.calls), [
    "ask Update? [y/N] ",
    "ask A restart is already waiting, and 3 threads are at work. Restart now and resume them [r], keep waiting [k]? ",
    `npm install -g pardner@${LATEST}`,
    "restart default",
  ]);
  assert.match(
    output.stdout,
    new RegExp(
      `Sent the restart to the default instance and the relay: running turns finish first on the instances\\.\nThe restart of work2 still waits: it starts pardner ${LATEST}\\.\n$`,
    ),
  );
});

test("the waiting one has all the work counted: the question says what it waits for", async (t) => {
  const w = waitingWorld(t, { ...WAITS, work: { work2: ["working"] } }, "work2");
  w.answers.push("y", "k");
  await answerUpdate(update, captured(), w.host);
  assert.equal(
    restarted(w.calls)[1],
    "ask A restart is already waiting for 1 thread. Restart now and resume it [r], keep waiting [k]? ",
  );
});

test("`r` cuts every instance, the waiting one too", async (t) => {
  const w = waitingWorld(t, WAITS, "work2");
  w.answers.push("y", "r");
  assert.equal(await answerUpdate(update, captured(), w.host), 0);
  assert.deepEqual(restarted(w.calls).slice(3), [
    "SIGTERM 1",
    "pause 1000",
    "SIGTERM 1",
    "SIGTERM 3",
    "pause 1000",
    "SIGTERM 3",
  ]);
});

test("any other answer while a restart waits installs nothing and says that it still waits", async (t) => {
  const w = waitingWorld(t, WAITS, "work2");
  w.answers.push("y", "");
  const output = captured();
  assert.equal(await answerUpdate(update, output, w.host), 0);
  assert.equal(restarted(w.calls).length, 2);
  assert.match(output.stdout, /Not updated\. The restart still waits\.\n$/);
});

test("a waiting stop that ended during the install gets the restart of the new process", async (t) => {
  let pid = 3;
  const w = waitingWorld(
    t,
    { ...WAITS, pid: (instance) => (instance === null ? 1 : pid) },
    "work2",
  );
  w.answers.push("y", "k");
  const run = w.host.run;
  w.host.run = async (program, args) => {
    // The daemon that waited has ended and another runs in its place.
    if (args[0] === "install") pid = 4;
    return run(program, args);
  };
  assert.equal(await answerUpdate(update, captured(), w.host), 0);
  assert.deepEqual(restarted(w.calls).slice(3), ["restart default", "restart work2"]);
});

test("a wait that began while the update installed gets no second signal", async (t) => {
  const w = world(t, WAITS);
  w.answers.push("y", "w");
  const run = w.host.run;
  w.host.run = async (program, args) => {
    if (args[0] === "install") waits(w.home, "work2", 3);
    return run(program, args);
  };
  assert.equal(await answerUpdate(update, captured(), w.host), 0);
  assert.deepEqual(restarted(w.calls).slice(3), ["restart default"]);
});

test("--yes restarts a waiting instance as before", async (t) => {
  const w = waitingWorld(t, WAITS, "work2");
  const output = captured();
  assert.equal(await answerUpdate({ ...update, yes: true }, output, w.host), 0);
  // The signal that cuts goes to the process read under the lock, not to whatever runs the label.
  assert.deepEqual(restarted(w.calls).slice(1), ["restart default", "SIGTERM 3"]);
  assert.match(output.stdout, /Sent the restart to the default instance, work2 and the relay:/);
});

// ---- what is installed is looked at again under the update lock (#690)

/** What the copy's `package.json` holds from now on, as another update or a hand install leaves it. */
const holds = (w: World, version: string) =>
  writeFileSync(join(w.copy, "package.json"), JSON.stringify({ version }));

/** Runs `change` while the question waits for its answer. */
function meanwhile(w: World, change: () => void): void {
  const ask = w.host.ask;
  w.host.ask = async (question) => {
    const answer = await ask(question);
    change();
    return answer;
  };
}

test("a newer version installed while the question waits is kept, and the restarts still go out", async (t) => {
  const w = world(t, { pid: () => 100 });
  w.answers.push("y");
  meanwhile(w, () => holds(w, "0.3.2"));
  const output = captured();
  assert.equal(await answerUpdate(update, output, w.host), 0);
  assert.deepEqual(restarted(w.calls), ["ask Update? [y/N] ", "restart default"]);
  assert.ok(
    output.stdout.endsWith(
      "pardner 0.3.2 is already installed: another update came first, so nothing was installed.\n" +
        "Sent the restart to the default instance: running turns finish first.\n",
    ),
    output.stdout,
  );
  assert.equal(output.stderr, "");
});

const nothingInstalled = (version: string) =>
  `pardner ${version} is already installed: another update came first, so nothing was installed.\n`;
const NONE_LEFT = "No service of this copy still runs the older version.\n";
const installs = (w: World) => w.calls.filter((call) => call.startsWith("npm install"));

/** Two daemons on the copy, listed as 1 and 3, both still running under those ids. */
const SAME: Setup = {
  rows: (copy) => [running(null, copy, 1), running("work2", copy, 3)],
  pid: (instance) => (instance === null ? 1 : 3),
};

test("the version asked, already in the copy, is not installed again", async (t) => {
  for (const yes of [true, false]) {
    const w = world(t, SAME);
    w.answers.push("y");
    holds(w, LATEST);
    const output = captured();
    assert.equal(await answerUpdate({ ...update, yes }, output, w.host), 0);
    assert.deepEqual(installs(w), []);
    assert.equal(
      output.stdout,
      `Update pardner ${INSTALLED} → ${LATEST} · What changed: ${CHANGELOG}\n` +
        "It restarts: the default instance, work2. Running turns finish first.\n" +
        nothingInstalled(LATEST) +
        "Sent the restart to the default instance and work2: running turns finish first.\n",
    );
    assert.equal(output.stderr, "");
  }
});

test("a copy put back to an older version while the question waits is installed over", async (t) => {
  const w = world(t, SAME);
  w.answers.push("y");
  meanwhile(w, () => holds(w, "0.2.9"));
  const output = captured();
  assert.equal(await answerUpdate(update, output, w.host), 0);
  assert.deepEqual(installs(w), [`npm install -g pardner@${LATEST}`]);
  assert.match(output.stdout, /Installed pardner 0\.3\.1\. Sent the restart to /);
});

test("a copy left with no package.json by another npm is repaired by the install", async (t) => {
  const w = world(t, SAME);
  w.answers.push("y");
  meanwhile(w, () => rmSync(join(w.copy, "package.json")));
  assert.equal(await answerUpdate(update, captured(), w.host), 0);
  assert.deepEqual(installs(w), [`npm install -g pardner@${LATEST}`]);
});

test("a service whose process started after the copy was replaced, or that runs none, gets nothing", async (t) => {
  for (const [pid, ask] of [
    [101, "w"],
    [101, "r"],
    [null, "w"],
    [null, "r"],
  ] as const) {
    const w = world(t, {
      ...SAME,
      work: { "": ["working"] },
      pid: (instance) => (instance === null ? pid : 3),
      since: [101],
    });
    w.answers.push("y", ask);
    holds(w, "0.3.2");
    const output = captured();
    assert.equal(await answerUpdate(update, output, w.host), 0);
    // Only the one whose process predates the copy, at its id.
    assert.deepEqual(
      restarted(w.calls).slice(2),
      ask === "r" ? ["SIGTERM 3", "pause 1000", "SIGTERM 3"] : ["restart work2"],
      `${pid} ${ask}`,
    );
    assert.ok(
      output.stdout.endsWith(
        `${nothingInstalled("0.3.2")}Sent the restart to work2: ${
          ask === "r"
            ? "the work is cut and resumed after the restart"
            : "running turns finish first"
        }.\n`,
      ),
      output.stdout,
    );
  }
});

test("with every process started after the copy was replaced, it says that none runs the older version", async (t) => {
  for (const setup of [{ ...SAME, pid: () => 50, since: [50] }, { rows: () => [] }]) {
    const w = world(t, setup);
    holds(w, LATEST);
    const output = captured();
    assert.equal(await answerUpdate({ ...update, yes: true }, output, w.host), 0);
    assert.deepEqual(restarted(w.calls), []);
    assert.ok(output.stdout.endsWith(`${nothingInstalled(LATEST)}${NONE_LEFT}`), output.stdout);
  }
});

test("a stop that already waits on the old code is named and sent nothing, --yes included", async (t) => {
  for (const yes of [true, false]) {
    const w = waitingWorld(t, { ...SAME, work: { work2: ["waiting"] } }, "work2");
    // Its pid under `SAME` is the one the mark names.
    w.answers.push("y", "k");
    holds(w, "0.3.2");
    const output = captured();
    assert.equal(await answerUpdate({ ...update, yes }, output, w.host), 0);
    assert.deepEqual(
      restarted(w.calls).filter((call) => !call.startsWith("ask")),
      ["restart default"],
      `--yes ${yes}`,
    );
    assert.ok(
      output.stdout.endsWith(
        `${nothingInstalled("0.3.2")}Sent the restart to the default instance: running turns finish first.\nThe restart of work2 still waits: it starts pardner 0.3.2.\n`,
      ),
      output.stdout,
    );
  }
});

test("with only a waiting stop left, it does not say that no service runs the older version", async (t) => {
  const w = waitingWorld(t, { ...SAME, pid: (i) => (i === null ? 50 : 3), since: [50] }, "work2");
  holds(w, LATEST);
  const output = captured();
  assert.equal(await answerUpdate({ ...update, yes: true }, output, w.host), 0);
  assert.ok(
    output.stdout.endsWith(
      `${nothingInstalled(LATEST)}The restart of work2 still waits: it starts pardner ${LATEST}.\n`,
    ),
    output.stdout,
  );
});

test("`r` cuts a waiting stop on the old code too", async (t) => {
  const w = waitingWorld(t, { ...SAME, work: { work2: ["working"] } }, "work2");
  w.answers.push("y", "r");
  holds(w, "0.3.2");
  assert.equal(await answerUpdate(update, captured(), w.host), 0);
  assert.deepEqual(restarted(w.calls).slice(2), [
    "SIGTERM 1",
    "pause 1000",
    "SIGTERM 1",
    "SIGTERM 3",
    "pause 1000",
    "SIGTERM 3",
  ]);
});

test("a service whose process cannot be read is told on stderr, sent nothing, and ends with 1", async (t) => {
  const down = { failure: "launchctl list failed: Could not connect" };
  const asked: string[] = [];
  const jobs = (): CopyJobs => ({
    byHand: { held: "held", unlisted: "unlisted" },
    jobsOn: () => [
      {
        title: "the relay",
        pid: 900,
        running: () => down,
        restart: () => {
          asked.push("the relay");
          return { code: 0, out: [], err: [] };
        },
      },
    ],
    listedOn: () => [],
  });
  const w = world(t, {
    ...SAME,
    jobs,
    running: (instance) => (instance === null ? down : undefined),
  });
  holds(w, LATEST);
  const output = captured();
  assert.equal(await answerUpdate({ ...update, yes: true }, output, w.host), 1);
  assert.equal(
    output.stderr,
    `the default instance: ${down.failure}\nthe relay: ${down.failure}\n`,
  );
  assert.deepEqual(restarted(w.calls), ["restart work2"]);
  assert.deepEqual(asked, []);
  assert.ok(!output.stdout.includes(NONE_LEFT), output.stdout);

  // After an install of its own the pid is read only where a signal depends on it.
  for (const [setup, answers, sent] of [
    [{ ...SAME, work: { "": ["working"] } }, ["y", "r"], ["SIGTERM 3", "pause 1000", "SIGTERM 3"]],
    [SAME, ["y"], ["restart work2"]],
  ] as const) {
    const own = world(t, { ...setup, running: (i) => (i === null ? down : undefined) });
    if (answers.length === 1) waits(own.home, "", 1);
    own.answers.push(...answers, ...(answers.length === 1 ? ["k"] : []));
    const said = captured();
    assert.equal(await answerUpdate(update, said, own.host), 1);
    assert.equal(said.stderr, `the default instance: ${down.failure}\n`);
    assert.deepEqual(
      restarted(own.calls).filter((call) => !/^(ask|npm)/.test(call)),
      sent,
    );
  }
});

test("with every restart refused or unread, it does not say that no service runs the older version", async (t) => {
  const w = world(t, {
    ...SAME,
    restart: () => ({ code: 1, out: [], err: ["local.pardner is not running"] }),
  });
  holds(w, LATEST);
  const output = captured();
  assert.equal(await answerUpdate({ ...update, yes: true }, output, w.host), 1);
  assert.ok(output.stdout.endsWith(nothingInstalled(LATEST)), output.stdout);
});

test("a relay is restarted when its process predates the copy, and left when it started after", async (t) => {
  let listings = 0;
  const sent: string[] = [];
  const job = (title: string, pid: number, now: number | null) => ({
    title,
    pid,
    running: () => ({ pid: now }),
    restart: () => {
      sent.push(title);
      return { code: 0, out: [], err: [] };
    },
  });
  const w = world(t, {
    rows: () => [],
    since: [902],
    jobs: () => ({
      byHand: { held: "held", unlisted: "unlisted" },
      // The services are listed once: a listing that fails after the question changes nothing.
      jobsOn: () =>
        ++listings > 1
          ? { failure: "launchctl list failed: Could not connect" }
          : [job("old", 900, 900), job("new", 901, 902), job("gone", 903, null)],
      listedOn: () => [],
    }),
  });
  w.answers.push("y");
  holds(w, LATEST);
  const output = captured();
  assert.equal(await answerUpdate(update, output, w.host), 0);
  assert.deepEqual(sent, ["old"]);
  assert.equal(listings, 1);
  assert.ok(output.stdout.endsWith("Sent the restart to old.\n"), output.stdout);
});

test("a daemon whose plist is gone or unreadable while its job runs is still restarted", async (t) => {
  for (const change of ["gone", "unreadable"] as const) {
    const w = world(t);
    const machine = machineOf(w.home, [
      { kind: "daemon", instance: null, entry: join(w.copy, "dist", "main.js"), pid: 100 },
    ]);
    let unreadable = false;
    const run: typeof machine = Object.assign(
      (command: string, args: readonly string[]) =>
        unreadable && command === "plutil"
          ? { status: null, stdout: "", stderr: "" }
          : machine(command, args),
      { calls: machine.calls },
    );
    w.host.service = (instance) =>
      new Launchd({ home: w.home, uid: 501, instance: instance.name, configDir: w.home, run });
    w.answers.push("y");
    meanwhile(w, () => {
      holds(w, LATEST);
      if (change === "gone") rmSync(plistPath(w.home, null));
      else unreadable = true;
    });
    const output = captured();
    assert.equal(await answerUpdate(update, output, w.host), 0, `${change}: ${output.stderr}`);
    const kills = machine.calls.filter((call) => call.args[0] === "kill");
    assert.deepEqual(
      kills.map((call) => call.args[2]),
      ["gui/501/local.pardner"],
      change,
    );
  }
});

/**
 * Runs `probe` when the copy's `package.json` is first read, inside the read itself: what holds
 * then holds when the version is looked at.
 */
function atFirstRead(t: Parameters<typeof world>[0], w: World, probe: () => void): void {
  const real = fs.readFileSync;
  let first = true;
  const read = mock.method(fs, "readFileSync", ((...args: Parameters<typeof real>) => {
    if (first && args[0] === join(w.copy, "package.json")) {
      first = false;
      probe();
    }
    return real(...args);
  }) as typeof real);
  syncBuiltinESMExports();
  t.after(() => {
    read.mock.restore();
    syncBuiltinESMExports();
  });
}

const locked = (w: World) => directoryHeld(updateDirectory(w.home));

test("the copy is looked at with the update lock held, and npm starts in the same turn", async (t) => {
  const w = world(t, SAME);
  const seen: string[] = [];
  let yielded = false;
  atFirstRead(t, w, () => {
    seen.push(`read, lock ${locked(w) ? "held" : "free"}`);
    queueMicrotask(() => {
      yielded = true;
    });
  });
  const run = w.host.run;
  w.host.run = async (command, args) => {
    if (args[0] !== "install") return run(command, args);
    seen.push(yielded ? "install after an await" : "install at once");
    const result = await run(command, args);
    seen.push("install ended");
    return result;
  };
  const inner = w.host.service;
  w.host.service = (instance) => {
    const manager = inner(instance) as ServiceManager;
    const restart = () => {
      seen.push("restart");
      return manager.restart();
    };
    return { ...manager, restart };
  };
  assert.equal(await answerUpdate({ ...update, yes: true }, captured(), w.host), 0);
  assert.deepEqual(seen, [
    "read, lock held",
    "install at once",
    "install ended",
    "restart",
    "restart",
  ]);
});

test("the restarts and the pids are read with the lock held, and every cut is sent with it free", async (t) => {
  for (const [name, held, yes, answers] of [
    ["--yes after an install of ours", false, true, []],
    ["`r` after an install of ours", false, false, ["y", "r"]],
    ["`r` with the version already there", true, false, ["y", "r"]],
    ["--yes with the version already there", true, true, []],
  ] as const) {
    const w = waitingWorld(t, { ...SAME, work: { "": ["working"] } }, "work2");
    w.answers.push(...answers);
    if (held) holds(w, LATEST);
    const seen: string[] = [];
    const note = (what: string) => seen.push(`${what}, lock ${locked(w) ? "held" : "free"}`);
    const inner = w.host.service;
    w.host.service = (instance) => {
      const manager = inner(instance) as ServiceManager;
      const who = instance.name ?? "default";
      return {
        ...manager,
        running: () => {
          note(`pid of ${who}`);
          return manager.running();
        },
        restart: () => {
          note(`restart ${who}`);
          return manager.restart();
        },
      };
    };
    const ps = w.host.system;
    w.host.system = (command, args) => {
      note(`start of ${args.at(-1)}`);
      return ps(command, args);
    };
    w.host.signal = (pid) => void note(`signal ${pid}`);
    w.host.pause = async () => {};
    assert.equal(await answerUpdate({ ...update, yes }, captured(), w.host), 0, name);
    const under = seen.filter((line) => line.endsWith("held"));
    const after = seen.filter((line) => line.endsWith("free"));
    assert.deepEqual(seen, [...under, ...after], name);
    assert.ok(!under.some((line) => line.startsWith("signal")), name);
    assert.ok(
      after.every((line) => line.startsWith("signal")),
      `${name}: ${after.join("; ")}`,
    );
    const cut = after.map((line) => line.split(",")[0]);
    const expected = answers.length > 0 ? [1, 1, 3, 3] : held ? [] : [3];
    assert.deepEqual(
      cut,
      expected.map((pid) => `signal ${pid}`),
      name,
    );
  }
});

test("a cut goes to the pid read under the lock, whatever runs by then", async (t) => {
  let pids: Record<string, number> = { default: 1, work2: 3 };
  const w = world(t, {
    ...SAME,
    work: { "": ["working"] },
    pid: (instance) => pids[instance ?? "default"] as number,
  });
  w.answers.push("y", "r");
  // Another terminal restarts the second daemon while the first one is being cut.
  w.host.pause = async (ms) => {
    w.calls.push(`pause ${ms}`);
    pids = { default: 1, work2: 4 };
  };
  assert.equal(await answerUpdate(update, captured(), w.host), 0);
  assert.deepEqual(restarted(w.calls).slice(3), [
    "SIGTERM 1",
    "pause 1000",
    "SIGTERM 1",
    "SIGTERM 3",
    "pause 1000",
    "SIGTERM 3",
  ]);
});

test("a second terminal finds the version there and leaves the stop the first one made to its work", async (t) => {
  const w = world(t, SAME);
  const inner = w.host.service;
  w.host.service = (instance) => {
    const manager = inner(instance) as ServiceManager;
    return {
      ...manager,
      // The daemon at its signal: its stop waits.
      restart: () => {
        const name = instance.name ?? "";
        waits(w.home, name, name === "" ? 1 : 3);
        return manager.restart();
      },
    };
  };
  await answerUpdate({ ...update, yes: true }, captured(), w.host);
  const output = captured();
  assert.equal(await answerUpdate({ ...update, yes: true }, output, w.host), 0);
  assert.deepEqual(restarted(w.calls), [
    `npm install -g pardner@${LATEST}`,
    "restart default",
    "restart work2",
  ]);
  assert.ok(output.stdout.endsWith(`${nothingInstalled(LATEST)}${STILL}`), output.stdout);
});

// ---- which process runs the older code (#690, revision 4)

/** The default daemon listed as 1, and one listed with no process. */
const IDLE = (copy: string) => [running(null, copy, 1), { ...running("idle", copy), pid: null }];

test("a daemon that restarted on the older code while the question waited is restarted", async (t) => {
  // Its own restart first, `npm install -g` by hand after: the new process is older than the copy.
  for (const [answers, sent] of [
    [
      ["y", "w"],
      ["restart default", "restart work2"],
    ],
    [
      ["y", "r"],
      ["SIGTERM 101", "pause 1000", "SIGTERM 101", "SIGTERM 3", "pause 1000", "SIGTERM 3"],
    ],
  ] as const) {
    const w = world(t, {
      ...SAME,
      work: { "": ["working"] },
      pid: (instance) => (instance === null ? 101 : 3),
    });
    w.answers.push(...answers);
    meanwhile(w, () => holds(w, "0.3.2"));
    const output = captured();
    assert.equal(await answerUpdate(update, output, w.host), 0);
    assert.deepEqual(restarted(w.calls).slice(2), sent);
    assert.ok(!output.stdout.includes(NONE_LEFT), output.stdout);
  }
});

test("a service with no process at the listing that runs the older code later is restarted", async (t) => {
  const w = world(t, { rows: IDLE, pid: (instance) => (instance === null ? 1 : 7) });
  w.answers.push("y");
  meanwhile(w, () => holds(w, "0.3.2"));
  const output = captured();
  assert.equal(await answerUpdate(update, output, w.host), 0);
  assert.deepEqual(restarted(w.calls).slice(1), ["restart default", "restart idle"]);
  // The question names the services with a process; the other is named once it has the restart.
  assert.match(output.stdout, /It restarts: the default instance\. Running turns finish first\./);
  assert.ok(
    output.stdout.endsWith(
      "Sent the restart to the default instance and idle: running turns finish first.\n",
    ),
    output.stdout,
  );
});

test("the only service, with no process at the listing, is restarted and named", async (t) => {
  const w = world(t, { rows: (copy) => IDLE(copy).slice(1), pid: () => 7 });
  holds(w, LATEST);
  const output = captured();
  assert.equal(await answerUpdate({ ...update, yes: true }, output, w.host), 0);
  assert.deepEqual(restarted(w.calls), ["restart idle"]);
  assert.ok(
    output.stdout.endsWith(
      `${nothingInstalled(LATEST)}Sent the restart to idle: running turns finish first.\n`,
    ),
    output.stdout,
  );
});

test("the question counts the work of the services with a process alone", async (t) => {
  // What `state.json` keeps of an instance that does not run is no work a restart would cut.
  const w = world(t, {
    rows: IDLE,
    work: { idle: ["working"] },
    pid: (instance) => (instance === null ? 1 : null),
  });
  w.answers.push("y");
  assert.equal(await answerUpdate(update, captured(), w.host), 0);
  assert.deepEqual(restarted(w.calls), [
    "ask Update? [y/N] ",
    `npm install -g pardner@${LATEST}`,
    "restart default",
  ]);
});

test("a process started within the second, or one `ps` cannot date, is restarted", async (t) => {
  const cases: Array<[string, (w: World) => void]> = [
    [
      "within the second",
      (w) => {
        w.host.system = () => ok("00:00\n");
        w.host.now = () => statSync(join(w.copy, "package.json")).ctimeMs + 500;
      },
    ],
    [
      // What it printed is no answer when it failed.
      "ps ends with 1",
      (w) => {
        w.host.system = () => ({ status: 1, stdout: "00:00\n", stderr: "" });
      },
    ],
    [
      "ps cannot run",
      (w) => {
        w.host.system = () => ({ status: null, stdout: "", stderr: "spawn ps ENOENT" });
      },
    ],
    [
      "ps prints nothing",
      (w) => {
        w.host.system = () => ok("");
      },
    ],
    [
      "ps prints words",
      (w) => {
        w.host.system = () => ok("ELAPSED\n");
      },
    ],
  ];
  for (const [name, set] of cases) {
    const w = world(t, SAME);
    holds(w, LATEST);
    set(w);
    assert.equal(await answerUpdate({ ...update, yes: true }, captured(), w.host), 0, name);
    assert.deepEqual(restarted(w.calls), ["restart default", "restart work2"], name);
  }
});

test("a relay is told apart by its start too, listed with a process or not", async (t) => {
  const sent: string[] = [];
  const job = (title: string, pid: number | null, now: number | null) => ({
    title,
    pid,
    running: () => ({ pid: now }),
    restart: () => {
      sent.push(title);
      return { code: 0, out: [], err: [] };
    },
  });
  const w = world(t, {
    rows: () => [],
    since: [906],
    jobs: () => ({
      byHand: { held: "held", unlisted: "unlisted" },
      jobsOn: () => [
        job("new pid", 900, 904),
        job("started since", 901, 906),
        job("came up old", null, 905),
        job("came up new", null, 906),
        job("still down", null, null),
      ],
      listedOn: () => [],
    }),
  });
  w.answers.push("y");
  meanwhile(w, () => holds(w, LATEST));
  const output = captured();
  assert.equal(await answerUpdate(update, output, w.host), 0);
  assert.deepEqual(sent, ["new pid", "came up old"]);
  assert.match(output.stdout, /It restarts: new pid, started since\.\n/);
  assert.ok(
    output.stdout.endsWith("Sent the restart to new pid and came up old.\n"),
    output.stdout,
  );
});

test("after its own install, a service that came up since the listing is restarted", async (t) => {
  const down = { failure: "launchctl list failed: Could not connect" };
  const installed = `Installed pardner ${LATEST}.`;
  const none = `${installed} No service runs this copy, so nothing was restarted.\n`;
  const only = (copy: string) => IDLE(copy).slice(1);
  for (const [name, setup, sent, code, last] of [
    // Its start is not asked: it may have loaded a folder half replaced.
    [
      "came up",
      { rows: only, pid: () => 7, since: [7] },
      ["restart idle"],
      0,
      `${installed} Sent the restart to idle: running turns finish first.\n`,
    ],
    ["still down", { rows: only, pid: () => null }, [], 0, none],
    ["unread", { rows: only, running: () => down }, [], 1, `${installed}\n`],
  ] as const) {
    const w = world(t, setup);
    const output = captured();
    assert.equal(await answerUpdate({ ...update, yes: true }, output, w.host), code, name);
    assert.deepEqual(restarted(w.calls).slice(1), sent, name);
    assert.match(
      output.stdout,
      /^No service runs this copy now: it is installed, and a service that starts meanwhile is restarted\.$/m,
      name,
    );
    assert.ok(output.stdout.endsWith(last), `${name}: ${output.stdout}`);
    assert.equal(output.stderr, code === 0 ? "" : `idle: ${down.failure}\n`, name);
  }
});

test("after its own install, one that came up is cut by `r`, and named or cut as its stop waits", async (t) => {
  for (const [name, waiting, answers, yes, sent] of [
    [
      "r",
      false,
      ["y", "r"],
      false,
      ["SIGTERM 1", "pause 1000", "SIGTERM 1", "SIGTERM 7", "pause 1000", "SIGTERM 7"],
    ],
    ["its stop waits, w", true, ["y", "w"], false, ["restart default"]],
    ["its stop waits, --yes", true, [], true, ["restart default", "SIGTERM 7"]],
  ] as const) {
    const w = world(t, {
      rows: IDLE,
      work: { "": ["working"] },
      pid: (instance) => (instance === null ? 1 : 7),
    });
    if (waiting) waits(w.home, "idle", 7);
    w.answers.push(...answers);
    const output = captured();
    assert.equal(await answerUpdate({ ...update, yes }, output, w.host), 0, name);
    assert.deepEqual(
      restarted(w.calls).filter((call) => !/^(ask|npm)/.test(call)),
      sent,
      name,
    );
    assert.equal(
      output.stdout.endsWith(`The restart of idle still waits: it starts pardner ${LATEST}.\n`),
      name === "its stop waits, w",
      `${name}: ${output.stdout}`,
    );
  }
});

test("after a failed install the repair names the version the copy held, not an older one", async (t) => {
  for (const [left, words] of [
    [
      "0.2.9",
      "npm ended, but the copy now holds 0.2.9 instead of 0.3.2, so nothing was restarted: the services keep running the version they started with. `npm install -g pardner@0.3.1` puts back the version the copy held.",
    ],
    [
      null,
      "npm ended, but the copy's version cannot be read, so nothing was restarted: the services keep running the version they started with. `npm install -g pardner@0.3.1` repairs it.",
    ],
  ] as const) {
    const w = world(t, { latest: ok('"0.3.2"\n'), installs: left });
    w.answers.push("y");
    meanwhile(w, () => holds(w, "0.3.1"));
    const run = w.host.run;
    w.host.run = async (command, args) => {
      const result = await run(command, args);
      if (left === null && args[0] === "install") rmSync(join(w.copy, "package.json"));
      return result;
    };
    const output = captured();
    assert.equal(await answerUpdate(update, output, w.host), 1);
    assert.equal(output.stderr, `pardner update: ${words}\n`);
  }
});
