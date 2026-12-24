/**
 * `pardner update [--check] [--yes]`: the arguments it reads and what it does on a fake machine.
 * npm is faked at `RunAsync` with the shapes measured on npm 11.17.0 (2026-10-17), the service
 * manager at `ServiceManager`; the folders and the update lock are real, under a temporary home.
 * Nothing here runs `npm install`, `launchctl` or the daemon.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { answerUpdate, type Output, parseArguments, type UpdateHost, USAGE } from "../src/cli.ts";
import { updateLock } from "../src/core/lock.ts";
import { StateStore } from "../src/core/state.ts";
import type { CommandResult, RunAsync } from "../src/host/run.ts";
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
  /** The pid `runningPid` reads for an instance when it restarts; null when it no longer runs. */
  pid?: (instance: string | null) => number | null;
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
    if (line === `npm install -g pardner@${LATEST}`) {
      const result = setup.install ?? ok("changed 1 package\n");
      const left = setup.installs === undefined ? LATEST : setup.installs;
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
    return {
      install: fail,
      uninstall: fail,
      status: fail,
      stop: fail,
      start: fail,
      list: fail,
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
      "the update failed: npm could not be run. Nothing was restarted.",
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
    `pardner update: npm ended, but the copy now holds ${INSTALLED} instead of ${LATEST}, so nothing was restarted; the services keep running ${INSTALLED}. \`npm install -g pardner@${INSTALLED}\` puts back the version that runs.\n`,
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
    `pardner update: npm ended, but the copy's version cannot be read, so nothing was restarted; the services keep running ${INSTALLED}. \`npm install -g pardner@${INSTALLED}\` repairs it.\n`,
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
    runningOn: (on) =>
      on === copy ? [{ title: "the relay", restart: () => ({ code: 0, out: [], err: [] }) }] : [],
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
  assert.equal(await answerUpdate({ ...update, yes: true }, captured(), w.host), 0);
  assert.deepEqual(restarted(w.calls).slice(1), ["restart default", "restart work2"]);
});
