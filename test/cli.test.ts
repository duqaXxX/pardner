/**
 * The command line: no argument runs the daemon, `--version` and `--help` answer and end, anything
 * else is refused with the usage, so a mistyped argument never starts a daemon. `--instance` (or
 * `PARDNER_INSTANCE`) picks which of the machine's daemons a command is about.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import {
  answer,
  answerCommand,
  answerSetup,
  type Host,
  machineHost,
  machineRestartHost,
  type Output,
  parseArguments,
  type RestartHost,
  USAGE,
} from "../src/cli.ts";
import { systemClock } from "../src/clock.ts";
import { DEFAULT_INSTANCE } from "../src/core/instance.ts";
import { updateLock } from "../src/core/lock.ts";
import type { ChatEntry } from "../src/core/port.ts";
import { StateStore } from "../src/core/state.ts";
import { StopSignals } from "../src/daemon.ts";
import type { Report, ServiceManager } from "../src/host/service/seam.ts";
import { tempDirSync } from "./support/temp.ts";

const ROOT = join(import.meta.dirname, "..");
const VERSION = (
  JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string }
).version;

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

const DEV = { name: "dev" };

test("no argument runs the default instance's daemon", () => {
  assert.deepEqual(parseArguments([]), { kind: "run", instance: DEFAULT_INSTANCE });
});

test("--version and --help are read, alone", () => {
  assert.deepEqual(parseArguments(["--version"]), { kind: "version" });
  assert.deepEqual(parseArguments(["--help"]), { kind: "help" });
});

test("any other argument, or a second one, is invalid and named", () => {
  assert.deepEqual(parseArguments(["-v"]), { kind: "invalid", reason: 'unknown argument "-v"' });
  assert.deepEqual(parseArguments(["version"]), {
    kind: "invalid",
    reason: 'unknown argument "version"',
  });
  assert.deepEqual(parseArguments(["--version", "x"]), {
    kind: "invalid",
    reason: 'unknown argument "x"',
  });
});

test("service takes exactly one of its seven actions", () => {
  for (const action of [
    "install",
    "uninstall",
    "status",
    "restart",
    "stop",
    "start",
    "list",
  ] as const) {
    assert.deepEqual(parseArguments(["service", action]), {
      kind: "service",
      action,
      instance: DEFAULT_INSTANCE,
    });
  }
  const needs = {
    kind: "invalid",
    reason: "service needs one of: install, uninstall, status, restart, stop, start, list",
  };
  assert.deepEqual(parseArguments(["service"]), needs);
  assert.deepEqual(parseArguments(["service", "pause"]), needs);
  assert.deepEqual(parseArguments(["service", "status", "now"]), {
    kind: "invalid",
    reason: 'unknown argument "now"',
  });
});

test("--instance names the instance of the daemon and of every service action but list", () => {
  assert.deepEqual(parseArguments(["--instance", "dev"]), { kind: "run", instance: DEV });
  for (const action of ["install", "uninstall", "status", "restart"] as const) {
    const expected = { kind: "service", action, instance: DEV };
    assert.deepEqual(parseArguments(["service", action, "--instance", "dev"]), expected);
    assert.deepEqual(parseArguments(["--instance", "dev", "service", action]), expected);
  }
});

test("PARDNER_INSTANCE selects the instance when the flag is absent, and the flag wins", () => {
  const env = { PARDNER_INSTANCE: "work" };
  assert.deepEqual(parseArguments([], env), { kind: "run", instance: { name: "work" } });
  assert.deepEqual(parseArguments(["service", "status"], env), {
    kind: "service",
    action: "status",
    instance: { name: "work" },
  });
  assert.deepEqual(parseArguments(["--instance", "dev"], env), { kind: "run", instance: DEV });
  assert.deepEqual(parseArguments([], { PARDNER_INSTANCE: "" }), {
    kind: "run",
    instance: DEFAULT_INSTANCE,
  });
});

test("a bad name is refused by its source, from the flag or from the variable", () => {
  const flag = parseArguments(["--instance", "Work"]);
  assert.equal(flag.kind, "invalid");
  assert.match((flag as { reason: string }).reason, /^--instance: "Work" is not an instance name/);
  const variable = parseArguments(["service", "status"], { PARDNER_INSTANCE: "a_b" });
  assert.equal(variable.kind, "invalid");
  assert.match(
    (variable as { reason: string }).reason,
    /^PARDNER_INSTANCE: "a_b" is not an instance name/,
  );
  const named = parseArguments(["--instance", "default"]);
  assert.match((named as { reason: string }).reason, /^--instance: the instance name "default"/);
});

test("--instance without a name, given twice or in a place it has no meaning is invalid", () => {
  assert.deepEqual(parseArguments(["--instance"]), {
    kind: "invalid",
    reason: "--instance needs a name",
  });
  assert.deepEqual(parseArguments(["--instance", "a", "--instance", "b"]), {
    kind: "invalid",
    reason: "--instance is given twice",
  });
  assert.deepEqual(parseArguments(["--instance", "dev", "status"]), {
    kind: "invalid",
    reason: 'unknown argument "status"',
  });
});

test("--version and --help take no instance, and the variable does not touch them", () => {
  assert.deepEqual(parseArguments(["--version", "--instance", "dev"]), {
    kind: "invalid",
    reason: "--version takes no instance",
  });
  assert.deepEqual(parseArguments(["--instance", "dev", "--help"]), {
    kind: "invalid",
    reason: "--help takes no instance",
  });
  const env = { PARDNER_INSTANCE: "Bad Name" };
  assert.deepEqual(parseArguments(["--version"], env), { kind: "version" });
  assert.deepEqual(parseArguments(["--help"], env), { kind: "help" });
});

test("service list is about every instance: it takes no --instance and ignores the variable", () => {
  assert.deepEqual(parseArguments(["service", "list", "--instance", "dev"]), {
    kind: "invalid",
    reason: "service list takes no instance: it lists them all",
  });
  assert.deepEqual(parseArguments(["service", "list"], { PARDNER_INSTANCE: "Bad Name" }), {
    kind: "service",
    action: "list",
    instance: DEFAULT_INSTANCE,
  });
});

test("the usage names --instance and service list", () => {
  assert.match(USAGE, /--instance <name>/);
  assert.match(USAGE, /service <install\|uninstall\|status\|restart\|stop\|start\|list>/);
  assert.match(USAGE, /PARDNER_INSTANCE/);
});

test("--version prints the version alone on stdout and answers 0", () => {
  const output = captured();
  assert.equal(answer({ kind: "version" }, output, {}), 0);
  assert.equal(output.stdout, `${VERSION}\n`);
  assert.equal(output.stderr, "");
});

test("--help prints the usage on stdout and answers 0", () => {
  const output = captured();
  assert.equal(answer({ kind: "help" }, output, {}), 0);
  assert.equal(output.stdout, `${USAGE}\n`);
});

test("an invalid invocation prints its reason and the usage on stderr and answers 2", () => {
  const output = captured();
  assert.equal(answer({ kind: "invalid", reason: 'unknown argument "servce"' }, output, {}), 2);
  assert.equal(output.stdout, "");
  assert.equal(output.stderr, `pardner: unknown argument "servce"\n${USAGE}\n`);
});

const PROGRAM = { node: "/n/node", main: "/m/main.js", npmBin: null, agentExecutables: [] };

/** A host whose service manager records the calls and answers `report`. */
function fakeHost(
  report: Report,
  updateUnderWay = false,
  runningPid: number | null = 1,
): Host & { calls: string[] } {
  const calls: string[] = [];
  const answering = (name: string) => (): Report => {
    calls.push(name);
    return report;
  };
  const service: ServiceManager = {
    install: (program) => {
      calls.push(`install ${program.main}`);
      return report;
    },
    uninstall: answering("uninstall"),
    status: answering("status"),
    restart: answering("restart"),
    stop: answering("stop"),
    start: answering("start"),
    list: answering("list"),
    instances: () => ({ rows: [], refused: [] }),
    running: () => ({ pid: runningPid }),
    runningPid: () => runningPid,
  };
  return {
    calls,
    service: (instance) => {
      calls.push(`service ${instance.name ?? "default"}`);
      return service;
    },
    program: (agentExecutables) => {
      calls.push(`program ${agentExecutables.join(" ")}`);
      return PROGRAM;
    },
    updateUnderWay: () => updateUnderWay,
  };
}

test("a service action runs on the manager, prints its lines and answers its status", () => {
  const host = fakeHost({ code: 3, out: ["one", "two"], err: ["three"] });
  const output = captured();
  const invocation = { kind: "service", action: "status", instance: DEFAULT_INSTANCE } as const;
  assert.equal(answer(invocation, output, {}, host), 3);
  assert.equal(output.stdout, "one\ntwo\n");
  assert.equal(output.stderr, "three\n");
  assert.deepEqual(host.calls, ["service default", "status"]);
});

test("a service action is made on the manager of the instance it names", () => {
  const host = fakeHost({ code: 0, out: [], err: [] });
  answer({ kind: "service", action: "restart", instance: DEV }, captured(), {}, host);
  answer({ kind: "service", action: "list", instance: DEFAULT_INSTANCE }, captured(), {}, host);
  assert.deepEqual(host.calls, ["service dev", "restart", "service default", "list"]);
});

for (const action of ["stop", "uninstall"] as const) {
  test(`service ${action} refuses while an update is under way, and touches nothing`, () => {
    const host = fakeHost({ code: 0, out: [], err: [] }, true);
    const output = captured();
    const invocation = { kind: "service", action, instance: DEFAULT_INSTANCE } as const;
    assert.equal(answer(invocation, output, {}, host), 1);
    assert.equal(
      output.stderr,
      `pardner service ${action}: an update of pardner is under way on this machine; run this again once it has ended.\n`,
    );
    assert.deepEqual(host.calls, ["service default"]);
  });
}

test("service stop goes on during an update when its daemon is not running", () => {
  const host = fakeHost({ code: 0, out: [], err: [] }, true, null);
  const invocation = { kind: "service", action: "stop", instance: DEFAULT_INSTANCE } as const;
  assert.equal(answer(invocation, captured(), {}, host), 0);
  assert.deepEqual(host.calls, ["service default", "stop"]);
});

test("the machine's host reads the real update lock", {
  skip: process.platform === "darwin" ? false : "the lock of a service: macOS only",
}, async (t) => {
  const home = tempDirSync("pardner-test-cli-update-lock-");
  const before = process.env.HOME;
  t.after(() => {
    process.env.HOME = before;
    rmSync(home, { recursive: true, force: true });
  });
  process.env.HOME = home;
  assert.equal(machineHost.updateUnderWay(), false, "no update ever ran");
  const lock = await updateLock(home);
  assert.equal(machineHost.updateUnderWay(), true, "held");
  await lock.release();
  assert.equal(machineHost.updateUnderWay(), false, "released");
});

test("the other service actions go on during an update", () => {
  const host = fakeHost({ code: 0, out: [], err: [] }, true);
  const invocation = { kind: "service", action: "status", instance: DEFAULT_INSTANCE } as const;
  assert.equal(answer(invocation, captured(), {}, host), 0);
  assert.deepEqual(host.calls, ["service default", "status"]);
});

test("install hands the manager the program of this command, with the agents' commands", () => {
  const host = fakeHost({ code: 0, out: [], err: [] });
  const invocation = { kind: "service", action: "install", instance: DEFAULT_INSTANCE } as const;
  const agents = { alpha: { executable: "alpha-cli" }, gamma: {} };
  assert.equal(answer(invocation, captured(), agents, host), 0);
  assert.deepEqual(host.calls, ["service default", "program alpha-cli", "install /m/main.js"]);
});

test("a system with no service manager refuses service with status 1", () => {
  const output = captured();
  const host: Host = { service: () => null, program: () => PROGRAM, updateUnderWay: () => false };
  const invocation = { kind: "service", action: "install", instance: DEFAULT_INSTANCE } as const;
  assert.equal(answer(invocation, output, {}, host), 1);
  assert.match(output.stderr, /macOS only/);
});

/** The entry run as a command, with a `HOME` that holds no `.env`. */
function runEntry(args: string[], home: string, extra: Record<string, string> = {}) {
  return spawnSync(process.execPath, [join(ROOT, "src", "main.ts"), ...args], {
    // Windows reads the home from USERPROFILE, where POSIX reads HOME.
    env: { HOME: home, USERPROFILE: home, PATH: process.env.PATH ?? "", ...extra },
    encoding: "utf8",
  });
}

test("the entry answers --version without reading .env", (t) => {
  // Were the daemon started, it would end with 1 on the missing `.env`.
  const home = tempDirSync("pardner-test-home-");
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const result = runEntry(["--version"], home);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, `${VERSION}\n`);
  assert.equal(result.stderr, "");
});

test("the entry refuses an unknown argument with status 2 and starts nothing", (t) => {
  const home = tempDirSync("pardner-test-home-");
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const result = runEntry(["status"], home);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, `pardner: unknown argument "status"\n${USAGE}\n`);
});

test("the entry refuses a bad instance name with status 2 and starts nothing", (t) => {
  const home = tempDirSync("pardner-test-home-");
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const flag = runEntry(["--instance", "Work"], home);
  assert.equal(flag.status, 2);
  assert.equal(flag.stdout, "");
  assert.match(flag.stderr, /^pardner: --instance: "Work" is not an instance name/);
  const variable = runEntry([], home, { PARDNER_INSTANCE: "Work" });
  assert.equal(variable.status, 2);
  assert.match(variable.stderr, /^pardner: PARDNER_INSTANCE: "Work" is not an instance name/);
});

test("the entry answers --version whatever PARDNER_INSTANCE holds", (t) => {
  const home = tempDirSync("pardner-test-home-");
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const result = runEntry(["--version"], home, { PARDNER_INSTANCE: "Work" });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, `${VERSION}\n`);
});

test("a named instance looks for its .env in its own folder", (t) => {
  const home = tempDirSync("pardner-test-home-");
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const result = runEntry(["--instance", "dev"], home);
  assert.equal(result.status, 1);
  const missing = join(home, ".config", "pardner-dev", ".env");
  assert.ok((result.stdout + result.stderr).includes(`${missing} does not exist`));
  const viaVariable = runEntry([], home, { PARDNER_INSTANCE: "dev" });
  assert.ok((viaVariable.stdout + viaVariable.stderr).includes(`${missing} does not exist`));
});

test("setup is read with the instance the flag, else the variable, names", () => {
  assert.deepEqual(parseArguments(["setup"]), { kind: "setup", instance: DEFAULT_INSTANCE });
  assert.deepEqual(parseArguments(["setup", "--instance", "dev"]), {
    kind: "setup",
    instance: DEV,
  });
  assert.deepEqual(parseArguments(["--instance", "dev", "setup"]), {
    kind: "setup",
    instance: DEV,
  });
  assert.deepEqual(parseArguments(["setup"], { PARDNER_INSTANCE: "dev" }), {
    kind: "setup",
    instance: DEV,
  });
});

test("setup refuses an extra argument and a bad instance name", () => {
  assert.deepEqual(parseArguments(["setup", "now"]), {
    kind: "invalid",
    reason: 'unknown argument "now"',
  });
  const named = parseArguments(["setup", "--instance", "Work"]);
  assert.equal(named.kind, "invalid");
  assert.match((named as { reason: string }).reason, /^--instance: "Work" is not an instance name/);
});

test("the usage lists setup", () => {
  assert.match(USAGE, /pardner setup \[--instance <name>\]/);
});

test("setup hands the wizard the service of the instance, and the manager the program", async () => {
  const host = fakeHost({ code: 0, out: ["installed"], err: [] });
  const asked: string[] = [];
  const chat: ChatEntry = {
    name: "beta",
    required: [],
    optional: [],
    limitsHeading: "Limits of a test chat",
    words: { names: [], literals: [], patterns: [] },
    build: () => assert.fail("built"),
    setup: () => ({ intro: [], questions: [] }),
  };
  const projects = tempDirSync("pardner-test-projects-");
  const home = tempDirSync("pardner-test-home-");
  const answers = [projects, "y"];
  const output = captured();
  const modules = {
    chat,
    agents: { alpha: { executable: "alpha-cli" } },
    defaults: { agent: "alpha" },
  };
  const code = await answerSetup({ kind: "setup", instance: DEV }, modules, output, {
    ...host,
    home,
    interactive: true,
    ask: async (message) => {
      asked.push(message);
      return answers.shift() ?? null;
    },
    choose: async (message, _names, preselected) => {
      asked.push(message);
      // The agent keeps its preselected name; the service question is answered "y".
      return message.startsWith("Start") ? (answers.shift() === "y" ? "Yes" : "No") : preselected;
    },
  });
  assert.equal(code, 0, output.stderr);
  assert.deepEqual(host.calls, ["service dev", "program alpha-cli", "install /m/main.js"]);
  assert.match(output.stdout, /installed/);
  assert.equal(asked.length, 3);
});

// ---- `service restart` in a terminal, with work running (#632)

/** A home whose instances' `state.json` hold threads in these statuses; `null` is a thread at rest. */
function homeWith(
  instances: Record<string, ReadonlyArray<readonly [status: string | null, ended?: string]>>,
): string {
  const home = tempDirSync("pardner-test-cli-restart-");
  for (const [name, threads] of Object.entries(instances)) {
    const folder = join(home, ".config", name === "" ? "pardner" : `pardner-${name}`);
    mkdirSync(folder, { recursive: true });
    const entries = threads.map(([status, ended], index) => [
      `t-${index}`,
      { directory: "/w", status, ended: ended ?? null },
    ]);
    const channels = { "chan-1": { directory: "/w", threads: Object.fromEntries(entries) } };
    writeFileSync(
      join(folder, "state.json"),
      JSON.stringify({ version: 3, agent: "claude", chat: "relay", channels }),
    );
  }
  return home;
}

interface Asked {
  readonly host: RestartHost & { calls: string[] };
  readonly questions: string[];
  /** The signals and the pauses, in order. */
  readonly sent: string[];
}

function restartHost(
  home: string,
  reply: string | Error,
  { pid = 41 as number | null, interactive = true } = {},
): Asked {
  const questions: string[] = [];
  const sent: string[] = [];
  const host: RestartHost & { calls: string[] } = {
    ...fakeHost({ code: 0, out: ["restarted"], err: [] }, false, pid),
    home,
    interactive: () => interactive,
    ask: async (question) => {
      questions.push(question);
      if (reply instanceof Error) throw reply;
      return reply;
    },
    signal: (to) => void sent.push(`SIGTERM ${to}`),
    pause: async (ms) => void sent.push(`pause ${ms}`),
  };
  return { host, questions, sent };
}

const RESTART = { kind: "service", action: "restart", instance: DEFAULT_INSTANCE } as const;
const THREE = {
  "": [["working"], ["waiting"], ["working"], [null], ["working", "error"]],
} as const;
const QUESTION =
  "3 threads are at work, 1 of them waits for you. Restart now and resume them [r], wait [w], cancel [c]? ";

for (const reply of ["r", " R "]) {
  test(`service restart with work asks once, and \`${reply}\` cuts it with two signals to the pid read, a second apart`, async () => {
    const { host, questions, sent } = restartHost(homeWith(THREE), reply);
    const output = captured();
    assert.equal(await answerCommand(RESTART, output, {}, host), 0);
    assert.deepEqual(questions, [QUESTION]);
    assert.deepEqual(sent, ["SIGTERM 41", "pause 1000", "SIGTERM 41"]);
    assert.ok(!host.calls.includes("restart"), "the manager sends no third signal");
    assert.equal(
      output.stdout,
      "Sent SIGTERM twice to the default instance (pid 41): running work is cut, and resumed once it has started again.\n",
    );
  });
}

test("`w` restarts as without the question: the manager's one signal", async () => {
  const { host, sent } = restartHost(homeWith(THREE), "w");
  const output = captured();
  assert.equal(await answerCommand(RESTART, output, {}, host), 0);
  assert.deepEqual(sent, []);
  assert.ok(host.calls.includes("restart"));
  assert.equal(output.stdout, "restarted\n");
});

const aborted = Object.assign(new Error("aborted"), { name: "AbortError" });
for (const [what, reply] of [
  ["`c`", "c"],
  ["an empty line", ""],
  ["any other word", "yes"],
  ["Ctrl-C", aborted],
] as const) {
  test(`${what} cancels: nothing is restarted`, async () => {
    const { host, sent } = restartHost(homeWith(THREE), reply);
    const output = captured();
    assert.equal(await answerCommand(RESTART, output, {}, host), 0);
    assert.deepEqual(sent, []);
    assert.ok(!host.calls.includes("restart"));
    assert.equal(output.stdout, "Not restarted.\n");
  });
}

for (const [threads, question] of [
  [[["working"]], "1 thread is at work. Restart now and resume it [r], wait [w], cancel [c]? "],
  [
    [["waiting"]],
    "1 thread is at work and waits for you. Restart now and resume it [r], wait [w], cancel [c]? ",
  ],
  [
    [["working"], ["working"]],
    "2 threads are at work. Restart now and resume them [r], wait [w], cancel [c]? ",
  ],
  [
    [["waiting"], ["waiting"], ["working"]],
    "3 threads are at work, 2 of them wait for you. Restart now and resume them [r], wait [w], cancel [c]? ",
  ],
] as const) {
  test(`the question counts: ${question}`, async () => {
    const { host, questions } = restartHost(homeWith({ "": threads }), "c");
    await answerCommand(RESTART, captured(), {}, host);
    assert.deepEqual(questions, [question]);
  });
}

test("the counts are of the instance restarted", async () => {
  const home = homeWith({ "": [["working"], ["working"]], dev: [["waiting"]] });
  const { host, questions } = restartHost(home, "c");
  await answerCommand({ ...RESTART, instance: DEV }, captured(), {}, host);
  assert.match(questions[0] ?? "", /^1 thread is at work and waits for you\./);
});

test("no question, and the restart of today, with nothing at work, no terminal, no daemon or no readable state", async () => {
  const rest = homeWith({ "": [[null], [null, "done"], ["working", "error"]] });
  const none = homeWith({});
  const broken = homeWith({ "": [["working"]] });
  writeFileSync(join(broken, ".config", "pardner", "state.json"), "{ not json");
  const cases = [
    restartHost(rest, "r"),
    restartHost(none, "r"),
    restartHost(broken, "r"),
    restartHost(homeWith(THREE), "r", { interactive: false }),
    restartHost(homeWith(THREE), "r", { pid: null }),
  ];
  for (const { host, questions, sent } of cases) {
    assert.equal(await answerCommand(RESTART, captured(), {}, host), 0);
    assert.deepEqual(questions, []);
    assert.deepEqual(sent, []);
    assert.ok(host.calls.includes("restart"));
  }
});

// ---- the same while a stop of the daemon already waits for the work (#632)

/** Writes, as the daemon does when its wait begins, the process id that waits. */
function waits(home: string, instance: string, pid: number): void {
  const folder = join(home, ".config", instance === "" ? "pardner" : `pardner-${instance}`);
  new StateStore(join(folder, "state.json"), {
    modules: { agent: "claude", chat: "relay" },
  }).setWaitingPid(pid);
}

/** A home with these threads in the default instance, whose daemon (pid 41) waits to stop. */
function waiting(threads: Parameters<typeof homeWith>[0][string]): string {
  const home = homeWith({ "": threads });
  waits(home, "", 41);
  return home;
}

const WAITING =
  "A restart is already waiting for 3 threads. Restart now and resume them [r], keep waiting [k]? ";

test("a restart already waiting is asked about with two answers, and `r` cuts it", async () => {
  const { host, questions, sent } = restartHost(waiting(THREE[""]), "r");
  const output = captured();
  assert.equal(await answerCommand(RESTART, output, {}, host), 0);
  assert.deepEqual(questions, [WAITING]);
  assert.deepEqual(sent, ["SIGTERM 41", "pause 1000", "SIGTERM 41"]);
  assert.ok(!host.calls.includes("restart"));
});

for (const [what, reply] of [
  ["`k`", "k"],
  ["`w`, an answer of the other question", "w"],
  ["an empty line", ""],
  ["Ctrl-C", aborted],
] as const) {
  test(`${what} while a restart waits sends no signal and says that it still waits`, async () => {
    const { host, sent } = restartHost(waiting(THREE[""]), reply);
    const output = captured();
    assert.equal(await answerCommand(RESTART, output, {}, host), 0);
    assert.deepEqual(sent, []);
    assert.ok(!host.calls.includes("restart"), "`launchctl kill` would be the second signal");
    assert.equal(output.stdout, "The restart still waits.\n");
  });
}

for (const [threads, question] of [
  [
    [["working"]],
    "A restart is already waiting for 1 thread. Restart now and resume it [r], keep waiting [k]? ",
  ],
  // Nothing `state.json` counts (a `!command` alone): the daemon waits all the same.
  [[[null]], "A restart is already waiting. Restart now [r], keep waiting [k]? "],
] as const) {
  test(`while a restart waits: ${question}`, async () => {
    const { host, questions, sent } = restartHost(waiting(threads), "k");
    await answerCommand(RESTART, captured(), {}, host);
    assert.deepEqual(questions, [question]);
    assert.deepEqual(sent, []);
    assert.ok(!host.calls.includes("restart"));
  });
}

test("an id that another process left is no restart that waits", async () => {
  const home = homeWith(THREE);
  waits(home, "", 40);
  const { host, questions } = restartHost(home, "c");
  await answerCommand(RESTART, captured(), {}, host);
  assert.deepEqual(questions, [QUESTION]);
});

test("a wait that begins while the question is up gets no second signal from `w`", async () => {
  const home = homeWith(THREE);
  const { host, sent } = restartHost(home, "w");
  const ask = host.ask;
  host.ask = async (question) => {
    waits(home, "", 41);
    return ask(question);
  };
  const output = captured();
  assert.equal(await answerCommand(RESTART, output, {}, host), 0);
  assert.deepEqual(sent, []);
  assert.ok(!host.calls.includes("restart"));
  assert.equal(output.stdout, "The restart still waits.\n");
});

test("with no terminal a restart while one waits is the manager's one signal, as before", async () => {
  const { host, questions } = restartHost(waiting(THREE[""]), "r", { interactive: false });
  assert.equal(await answerCommand(RESTART, captured(), {}, host), 0);
  assert.deepEqual(questions, []);
  assert.ok(host.calls.includes("restart"));
});

test("answering while a restart already waits leaves the work running", async () => {
  // The daemon: a first `wait` began a stop that waits for a turn.
  const source = new EventEmitter();
  const signals = new StopSignals(source);
  source.emit("SIGTERM");
  let cut = false;
  let finish = () => {};
  const drained = signals.drain(
    (cutShort) =>
      new Promise<void>((resolve) => {
        finish = resolve;
        cutShort.addEventListener("abort", () => {
          cut = true;
          resolve();
        });
      }),
    systemClock,
    60,
  );
  let wasCut = false;
  try {
    const { host } = restartHost(waiting(THREE[""]), "w");
    // `restart()` is `launchctl kill TERM`, and `signal` the command's own: one SIGTERM each.
    const service = host.service(DEFAULT_INSTANCE) as ServiceManager;
    service.restart = () => {
      source.emit("SIGTERM");
      return { code: 0, out: [], err: [] };
    };
    host.service = () => service;
    host.signal = () => void source.emit("SIGTERM");
    await answerCommand(RESTART, captured(), {}, host);
    wasCut = cut;
  } finally {
    finish();
    await drained;
    signals.dispose();
  }
  assert.equal(wasCut, false, "the owner did not ask to restart now, and the work was cut");
});

// ---- `service restart` while pardner updates

const UNDER_WAY =
  "pardner service restart: an update of pardner is under way on this machine; run this again once it has ended.\n";

test("service restart during an update asks nothing and is the manager's one signal", async () => {
  for (const interactive of [true, false]) {
    const { host, questions, sent } = restartHost(homeWith(THREE), "r", { interactive });
    host.updateUnderWay = () => true;
    assert.equal(await answerCommand(RESTART, captured(), {}, host), 0);
    assert.deepEqual(questions, []);
    assert.deepEqual(sent, []);
    assert.equal(host.calls.filter((call) => call === "restart").length, 1);
  }
});

test("a second service restart during an update does not cancel the install", async () => {
  const { host, questions, sent } = restartHost(waiting(THREE[""]), "r");
  host.updateUnderWay = () => true;
  const output = captured();
  assert.equal(await answerCommand(RESTART, output, {}, host), 0);
  assert.equal(output.stdout, "The restart still waits.\n");
  assert.deepEqual(questions, []);
  assert.deepEqual(sent, []);
  assert.ok(!host.calls.includes("restart"));
});

for (const [reply, restarts] of [
  ["r", 0],
  ["w", 1],
] as const) {
  test(`an update that began while the question was up: \`${reply}\` cuts nothing`, async () => {
    const { host, sent } = restartHost(homeWith(THREE), reply);
    const ask = host.ask;
    host.ask = async (question) => {
      host.updateUnderWay = () => true;
      return ask(question);
    };
    const output = captured();
    await answerCommand(RESTART, output, {}, host);
    assert.equal(output.stderr, reply === "r" ? UNDER_WAY : "");
    assert.deepEqual(sent, []);
    assert.equal(host.calls.filter((call) => call === "restart").length, restarts);
  });
}

// ---- what importing the command line does

test("importing the command line leaves stdin closed: the daemon imports it too", () => {
  // Reading `process.stdin` opens it, so the reads are counted.
  const script = `
    const real = Object.getOwnPropertyDescriptor(process, "stdin");
    let reads = 0;
    Object.defineProperty(process, "stdin", {
      configurable: true,
      get() { reads++; return real.get.call(process); },
    });
    await import(${JSON.stringify(pathToFileURL(join(ROOT, "src", "cli.ts")).href)});
    process.stdout.write(String(reads));
  `;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    timeout: 60_000,
  });
  assert.equal(child.stderr, "");
  assert.equal(child.stdout, "0");
});

test("the second signal to a process that has already ended is no error", () => {
  // No process has this id: macOS stops at 99999.
  assert.doesNotThrow(() => machineRestartHost.signal(2 ** 31 - 2));
});
