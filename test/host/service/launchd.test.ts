/**
 * The LaunchAgent: what `pardner service` writes and which `launchctl` calls it makes, with
 * `launchctl` and `plutil` faked at `Run` and the plist written under a temporary home. The
 * plist itself is checked by the real `plutil` where it exists.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { parseInstanceName } from "../../../src/core/instance.ts";
import { copyOf, type Program } from "../../../src/host/program.ts";
import { runCommand } from "../../../src/host/run.ts";
import { isInstanceName, listedJob } from "../../../src/host/service/launch-agent.ts";
import {
  Launchd,
  labelOf,
  logPath,
  plistFor,
  plistPath,
} from "../../../src/host/service/launchd.ts";
import { loadedOn } from "../../../src/host/service/listing.ts";
import type { Run } from "../../../src/host/service/seam.ts";
import { home, recordingRun } from "../../support/launch-agent.ts";

const PROGRAM: Program = {
  node: "/opt/homebrew/bin/node",
  main: "/Us" + "ers/alice/.local/lib/node_modules/pardner/dist/main.js",
  npmBin: "/Us" + "ers/alice/.local/bin",
  agentExecutables: [],
};
const UID = 501;
const LABEL = labelOf(null);
const DEV_LABEL = labelOf("dev");
// Folder modes, and root ignores them: not on Windows, nor as root.
const POSIX = { skip: process.platform === "win32" || process.getuid?.() === 0 };
const RUNNING = `PID\tStatus\tLabel\n123\t0\tcom.apple.x\n4242\t0\t${LABEL}\n`;
const STOPPED = `PID\tStatus\tLabel\n-\t78\t${LABEL}\n`;
const ABSENT = "PID\tStatus\tLabel\n123\t0\tcom.apple.x\n";

/** A `Run` that answers `launchctl list` with `listing` and records every call. */
function fakeRun(
  listing: string,
  answers: Record<string, { status: number; stdout?: string; stderr?: string }> = {},
) {
  return recordingRun((command, args) => {
    const key = `${command} ${args[0]}`;
    return key === "launchctl list" ? { stdout: listing } : answers[key];
  });
}

function manager(path: string, run: Run, instance: string | null = null): Launchd {
  const configDir = join(path, ".config", instance === null ? "pardner" : `pardner-${instance}`);
  return new Launchd({ home: path, uid: UID, instance, configDir, run });
}

/** A copy of the package under `path`, as npm installs it: `dist/main.js` and a `package.json`. */
function copyIn(path: string, version: string | null): Program {
  const copy = join(path, "lib", "node_modules", "pardner");
  mkdirSync(join(copy, "dist"), { recursive: true });
  if (version !== null) writeFileSync(join(copy, "package.json"), JSON.stringify({ version }));
  return { ...PROGRAM, main: join(copy, "dist", "main.js") };
}

// What 0.1.1 writes for the default instance, for this program and this log. A copy of 0.1.x and a
// copy with instances must agree on it byte for byte: the one that did not install it still reads
// it back to compare (`install` over a loaded job), and `service list` reads both.
const LOG = "/Us" + "ers/alice/Library/Logs/pardner/pardner.log";
const PLIST_OF_0_1_1 = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>local.pardner</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/homebrew/bin/node</string>
    <string>${PROGRAM.main}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:${PROGRAM.npmBin}:/usr/local/bin:/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ExitTimeOut</key>
  <integer>60</integer>
  <key>StandardOutPath</key>
  <string>${LOG}</string>
  <key>StandardErrorPath</key>
  <string>${LOG}</string>
</dict>
</plist>
`;

test("the default instance's plist is byte for byte the one 0.1.1 writes", () => {
  assert.equal(plistFor(PROGRAM, LOG), PLIST_OF_0_1_1);
  assert.equal(plistFor(PROGRAM, LOG, null), PLIST_OF_0_1_1);
});

test("a named instance has a label, program arguments and log of its own, the rest the same", () => {
  const log = "/l/dev.log";
  const text = plistFor(PROGRAM, log, "dev");
  const expected = PLIST_OF_0_1_1.replace(
    "<string>local.pardner</string>",
    "<string>local.pardner.dev</string>",
  )
    .replace(
      `<string>${PROGRAM.main}</string>\n`,
      `<string>${PROGRAM.main}</string>\n    <string>--instance</string>\n    <string>dev</string>\n`,
    )
    .replaceAll(LOG, log);
  assert.equal(text, expected);
});

test("the label, the plist and the log derive from the instance", () => {
  assert.equal(LABEL, "local.pardner");
  assert.equal(DEV_LABEL, "local.pardner.dev");
  const path = join("/h", "alice");
  assert.equal(plistPath(path, null), join(path, "Library", "LaunchAgents", "local.pardner.plist"));
  assert.equal(
    plistPath(path, "dev"),
    join(path, "Library", "LaunchAgents", "local.pardner.dev.plist"),
  );
  assert.equal(logPath(path, null), join(path, "Library", "Logs", "pardner", "pardner.log"));
  assert.equal(logPath(path, "dev"), join(path, "Library", "Logs", "pardner", "dev.log"));
});

test("the plist names the program, its PATH, the log, and keeps the daemon alive", () => {
  const text = plistFor(PROGRAM, "/l/pardner.log");
  for (const piece of [
    `<string>${LABEL}</string>`,
    `<string>${PROGRAM.node}</string>\n    <string>${PROGRAM.main}</string>`,
    `<string>/opt/homebrew/bin:${PROGRAM.npmBin}:/usr/local/bin:/usr/bin:/bin</string>`,
    "<key>RunAtLoad</key>\n  <true/>",
    "<key>KeepAlive</key>\n  <true/>",
    "<key>ExitTimeOut</key>\n  <integer>60</integer>",
    "<key>StandardOutPath</key>\n  <string>/l/pardner.log</string>",
    "<key>StandardErrorPath</key>\n  <string>/l/pardner.log</string>",
  ]) {
    assert.ok(text.includes(piece), piece);
  }
});

test("a path with XML's special characters is escaped in the plist", () => {
  const text = plistFor({ ...PROGRAM, main: "/a&b/<c>/main.js" }, "/l.log");
  assert.ok(text.includes("<string>/a&amp;b/&lt;c&gt;/main.js</string>"));
});

test("plutil accepts the plist", { skip: process.platform !== "darwin" }, (t) => {
  const path = join(home(t), `${LABEL}.plist`);
  writeFileSync(path, plistFor({ ...PROGRAM, main: "/a&b/main.js" }, "/l.log"));
  const result = runCommand("plutil", ["-lint", path]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("launchctl list is read by its three columns", () => {
  assert.deepEqual(listedJob(RUNNING, LABEL), { pid: 4242, lastExit: 0 });
  assert.deepEqual(listedJob(STOPPED, LABEL), { pid: null, lastExit: 78 });
  assert.deepEqual(listedJob(`-\t-15\t${LABEL}`, LABEL), { pid: null, lastExit: -15 });
  assert.equal(listedJob(ABSENT, LABEL), null);
  assert.equal(listedJob(`1\t0\t${LABEL}.other`, LABEL), null);
});

test("the job read is the instance's own, and no other", () => {
  const both = `PID\tStatus\tLabel\n11\t0\t${LABEL}\n22\t0\t${DEV_LABEL}\n`;
  assert.deepEqual(listedJob(both, LABEL), { pid: 11, lastExit: 0 });
  assert.deepEqual(listedJob(both, DEV_LABEL), { pid: 22, lastExit: 0 });
  assert.equal(listedJob(`11\t0\t${LABEL}`, DEV_LABEL), null);
});

test("install writes the plist, lints it and bootstraps it in the user's domain", (t) => {
  const path = home(t);
  const run = fakeRun(ABSENT);
  const report = manager(path, run).install(PROGRAM);
  assert.equal(report.code, 0);
  assert.equal(readFileSync(plistPath(path, null), "utf8"), plistFor(PROGRAM, logPath(path, null)));
  assert.ok(existsSync(join(logPath(path, null), "..")), "the log folder exists");
  assert.deepEqual(
    run.calls.map((call) => [call.command, ...call.args]),
    [
      ["launchctl", "list"],
      ["plutil", "-lint", `${plistPath(path, null)}.${process.pid}.tmp`],
      ["launchctl", "enable", `gui/${UID}/${LABEL}`],
      ["launchctl", "bootstrap", `gui/${UID}`, plistPath(path, null)],
    ],
  );
  assert.deepEqual(report.out, [
    `Wrote ${plistPath(path, null)}.`,
    `Loaded ${LABEL}: pardner starts now and at every login.`,
    `Log: ${logPath(path, null)}`,
    `Runs the copy in ${copyOf(PROGRAM.main)}, whose package.json cannot be read.`,
  ]);
});

test("install names the copy the plist starts and its version", (t) => {
  const path = home(t);
  const program = copyIn(path, "0.1.1");
  const report = manager(path, fakeRun(ABSENT)).install(program);
  assert.equal(report.code, 0);
  assert.equal(
    report.out.at(-1),
    `Runs the copy in ${join(path, "lib", "node_modules", "pardner")}, version 0.1.1.`,
  );
});

test("install of a named instance writes and loads the plist of its own label", (t) => {
  const path = home(t);
  const run = fakeRun(ABSENT);
  const report = manager(path, run, "dev").install(PROGRAM);
  assert.equal(report.code, 0);
  assert.equal(
    readFileSync(plistPath(path, "dev"), "utf8"),
    plistFor(PROGRAM, logPath(path, "dev"), "dev"),
  );
  assert.ok(!existsSync(plistPath(path, null)));
  assert.deepEqual(
    run.calls.map((call) => [call.command, ...call.args]),
    [
      ["launchctl", "list"],
      ["plutil", "-lint", `${plistPath(path, "dev")}.${process.pid}.tmp`],
      ["launchctl", "enable", `gui/${UID}/${DEV_LABEL}`],
      ["launchctl", "bootstrap", `gui/${UID}`, plistPath(path, "dev")],
    ],
  );
  assert.deepEqual(report.out.slice(0, 3), [
    `Wrote ${plistPath(path, "dev")}.`,
    `Loaded ${DEV_LABEL}: pardner starts now and at every login.`,
    `Log: ${logPath(path, "dev")}`,
  ]);
});

test("a loaded default instance does not stand in the way of installing a named one", (t) => {
  const path = home(t);
  const both = `PID\tStatus\tLabel\n11\t0\t${LABEL}\n`;
  const report = manager(path, fakeRun(both), "dev").install(PROGRAM);
  assert.equal(report.code, 0);
});

test("install over a loaded named job points at the commands of that instance", (t) => {
  const path = home(t);
  mkdirSync(join(plistPath(path, "dev"), ".."), { recursive: true });
  writeFileSync(plistPath(path, "dev"), "hand-written");
  const listing = `PID\tStatus\tLabel\n22\t0\t${DEV_LABEL}\n`;
  const report = manager(path, fakeRun(listing), "dev").install(PROGRAM);
  assert.equal(report.code, 1);
  assert.equal(
    report.err[0],
    `${DEV_LABEL} is loaded with another definition (${plistPath(path, "dev")}).`,
  );
  assert.match(
    report.err[1] as string,
    /`pardner service uninstall --instance dev` then `pardner service install --instance dev`/,
  );
});

test("install over a loaded job with the same plist changes nothing", (t) => {
  const path = home(t);
  mkdirSync(join(plistPath(path, null), ".."), { recursive: true });
  writeFileSync(plistPath(path, null), plistFor(PROGRAM, logPath(path, null)));
  const run = fakeRun(RUNNING);
  const report = manager(path, run).install(PROGRAM);
  assert.equal(report.code, 0);
  assert.deepEqual(report.out, [`${LABEL} is already installed and loaded.`]);
  assert.equal(run.calls.length, 1);
});

test("install over a loaded job with another plist refuses and writes nothing", (t) => {
  const path = home(t);
  mkdirSync(join(plistPath(path, null), ".."), { recursive: true });
  writeFileSync(plistPath(path, null), "hand-written");
  const run = fakeRun(RUNNING);
  const report = manager(path, run).install(PROGRAM);
  assert.equal(report.code, 1);
  assert.match(report.err.join("\n"), /loaded with another definition/);
  assert.match(report.err.join("\n"), /`pardner service uninstall` then `pardner service install`/);
  assert.equal(readFileSync(plistPath(path, null), "utf8"), "hand-written");
  assert.equal(run.calls.length, 1);
});

test("install over a loaded job whose plist is gone says so and writes nothing", (t) => {
  const path = home(t);
  const run = fakeRun(RUNNING);
  const report = manager(path, run).install(PROGRAM);
  assert.equal(report.code, 1);
  assert.equal(
    report.err[0],
    `${LABEL} is loaded, and its plist ${plistPath(path, null)} is gone.`,
  );
  assert.ok(!existsSync(plistPath(path, null)));
});

test("a file install cannot write fails the action with Node's reason", POSIX, (t) => {
  const path = home(t);
  mkdirSync(join(path, "Library"));
  // Empty, so the home's removal can still delete it.
  chmodSync(join(path, "Library"), 0o500);
  const report = manager(path, fakeRun(ABSENT)).install(PROGRAM);
  assert.equal(report.code, 1);
  assert.match(report.err[0] as string, /^EACCES: permission denied/);
});

test("install stops when plutil refuses the plist, and loads nothing", (t) => {
  const path = home(t);
  const run = fakeRun(ABSENT, { "plutil -lint": { status: 1, stdout: "bad plist" } });
  const report = manager(path, run).install(PROGRAM);
  assert.equal(report.code, 1);
  assert.deepEqual(report.err, [`plutil refused ${plistPath(path, null)}: bad plist`]);
  assert.ok(!run.calls.some((call) => call.args[0] === "bootstrap"));
  assert.ok(!existsSync(plistPath(path, null)), "the plist it wrote is gone");
});

test("a failed bootstrap is reported with what launchctl said", (t) => {
  const path = home(t);
  const run = fakeRun(ABSENT, {
    "launchctl bootstrap": { status: 5, stderr: "Bootstrap failed: 5: Input/output error\n" },
  });
  const report = manager(path, run).install(PROGRAM);
  assert.equal(report.code, 1);
  assert.deepEqual(report.err, [
    "launchctl bootstrap failed: Bootstrap failed: 5: Input/output error",
    `Removed ${plistPath(path, null)}.`,
  ]);
  assert.ok(!existsSync(plistPath(path, null)), "the plist it wrote is gone");
});

test("a failed enable removes the plist the install wrote", (t) => {
  const path = home(t);
  const run = fakeRun(ABSENT, { "launchctl enable": { status: 1, stderr: "refused" } });
  assert.equal(manager(path, run).install(PROGRAM).code, 1);
  assert.ok(!existsSync(plistPath(path, null)));
});

/** The plist of a stopped service, in place before an install. */
function stoppedPlist(path: string): string {
  const plist = plistPath(path, null);
  mkdirSync(join(plist, ".."), { recursive: true });
  writeFileSync(plist, "a stopped service's plist");
  return plist;
}

test("a plist plutil refuses over a stopped service's puts its text back, enabling nothing", (t) => {
  const path = home(t);
  const plist = stoppedPlist(path);
  const run = fakeRun(ABSENT, { "plutil -lint": { status: 1, stdout: "bad plist" } });
  assert.equal(manager(path, run).install(PROGRAM).code, 1);
  assert.equal(readFileSync(plist, "utf8"), "a stopped service's plist");
  const verbs = run.calls.filter((call) => call.command === "launchctl").map((c) => c.args[0]);
  assert.deepEqual(verbs, ["list"]);
});

test("a failed bootstrap over a stopped service puts its plist back and disables it again", (t) => {
  const path = home(t);
  const plist = stoppedPlist(path);
  const run = fakeRun(ABSENT, { "launchctl bootstrap": { status: 5, stderr: "failed" } });
  const report = manager(path, run).install(PROGRAM);
  assert.deepEqual(report.err, [
    "launchctl bootstrap failed: failed",
    `Put back the earlier ${plist}.`,
  ]);
  assert.equal(readFileSync(plist, "utf8"), "a stopped service's plist");
  const launchctl = run.calls.filter((call) => call.command === "launchctl");
  assert.deepEqual(
    launchctl.map((c) => c.args.join(" ")),
    [
      "list",
      `enable gui/${UID}/${LABEL}`,
      `bootstrap gui/${UID} ${plist}`,
      "list",
      `disable gui/${UID}/${LABEL}`,
    ],
  );
});

test("a failed bootstrap leaves the plist of a job another install loaded meanwhile", (t) => {
  const path = home(t);
  const calls: string[] = [];
  // The other install bootstraps the job between this one's first look and its own bootstrap.
  const run: Run = (command, args) => {
    calls.push(`${command} ${args[0]}`);
    if (args[0] === "list") {
      const loaded = calls.includes("launchctl bootstrap");
      return { status: 0, stdout: loaded ? RUNNING : ABSENT, stderr: "" };
    }
    if (args[0] === "bootstrap") return { status: 5, stdout: "", stderr: "already loaded" };
    return { status: 0, stdout: "", stderr: "" };
  };
  assert.equal(manager(path, run).install(PROGRAM).code, 1);
  assert.ok(existsSync(plistPath(path, null)));
  assert.ok(!calls.includes("launchctl disable"));
});

test("a failed bootstrap followed by a failed list leaves the plist as it is", (t) => {
  const path = home(t);
  let lists = 0;
  const run: Run = (_command, args) => {
    if (args[0] === "list") {
      lists += 1;
      return lists === 1
        ? { status: 0, stdout: ABSENT, stderr: "" }
        : { status: 1, stdout: "", stderr: "list failed" };
    }
    if (args[0] === "bootstrap") return { status: 5, stdout: "", stderr: "failed" };
    return { status: 0, stdout: "", stderr: "" };
  };
  const report = manager(path, run).install(PROGRAM);
  assert.deepEqual(report.err, [
    "launchctl bootstrap failed: failed",
    `Left ${plistPath(path, null)} as this install wrote it: launchd does not say whether the service is loaded.`,
  ]);
  assert.ok(existsSync(plistPath(path, null)));
});

test("uninstall boots the job out, removes the plist and names what it leaves", (t) => {
  const path = home(t);
  mkdirSync(join(plistPath(path, null), ".."), { recursive: true });
  writeFileSync(plistPath(path, null), "x");
  const run = fakeRun(RUNNING);
  const report = manager(path, run).uninstall();
  assert.equal(report.code, 0);
  assert.ok(!existsSync(plistPath(path, null)));
  assert.deepEqual(run.calls[1], {
    command: "launchctl",
    args: ["bootout", `gui/${UID}/${LABEL}`],
  });
  assert.deepEqual(report.out, [
    `Stopping ${LABEL}.`,
    `Removed ${plistPath(path, null)}.`,
    `Left in place: ${join(path, ".config", "pardner")} (.env, state.json) and ${join(logPath(path, null), "..")}.`,
  ]);
});

test("uninstall with nothing installed says so and calls nothing but the list", (t) => {
  const run = fakeRun(ABSENT);
  const report = manager(home(t), run).uninstall();
  assert.deepEqual(report, { code: 0, out: [`${LABEL} is not installed.`], err: [] });
  assert.equal(run.calls.length, 1);
});

test("uninstall of a plist that is not loaded only removes the file", (t) => {
  const path = home(t);
  mkdirSync(join(plistPath(path, null), ".."), { recursive: true });
  writeFileSync(plistPath(path, null), "x");
  const run = fakeRun(ABSENT);
  const report = manager(path, run).uninstall();
  assert.equal(report.code, 0);
  assert.ok(!existsSync(plistPath(path, null)));
  assert.ok(!run.calls.some((call) => call.args[0] === "bootout"));
});

test("status answers 0 with the pid while the daemon runs, 3 otherwise", (t) => {
  const path = home(t);
  assert.deepEqual(manager(path, fakeRun(RUNNING)).status(), {
    code: 0,
    out: [`${LABEL} is running, pid 4242.`, `Log: ${logPath(path, null)}`],
    err: [],
  });
  assert.deepEqual(manager(path, fakeRun(STOPPED)).status().out, [
    `${LABEL} is loaded and not running; its last exit status was 78.`,
    `Log: ${logPath(path, null)}`,
  ]);
  assert.equal(manager(path, fakeRun(STOPPED)).status().code, 3);
  assert.deepEqual(manager(path, fakeRun(ABSENT)).status(), {
    code: 3,
    out: [`${LABEL} is not installed.`],
    err: [],
  });
  mkdirSync(join(plistPath(path, null), ".."), { recursive: true });
  writeFileSync(plistPath(path, null), "x");
  assert.match(
    manager(path, fakeRun(ABSENT)).status().out[0] as string,
    /installed and not loaded/,
  );
});

test("restart sends TERM to the running job, which is the stop that lets turns finish", (t) => {
  const run = fakeRun(RUNNING);
  const report = manager(home(t), run).restart();
  assert.equal(report.code, 0);
  assert.deepEqual(run.calls[1], {
    command: "launchctl",
    args: ["kill", "TERM", `gui/${UID}/${LABEL}`],
  });
  assert.ok(!run.calls.some((call) => ["bootout", "kickstart"].includes(call.args[0] as string)));
});

test("restart of a job that is not loaded or not running sends nothing", (t) => {
  for (const listing of [ABSENT, STOPPED]) {
    const run = fakeRun(listing);
    assert.equal(manager(home(t), run).restart().code, 1);
    assert.equal(run.calls.length, 1);
  }
});

function installedPlist(path: string, instance: string | null = null): void {
  mkdirSync(join(plistPath(path, instance), ".."), { recursive: true });
  writeFileSync(plistPath(path, instance), "x");
}

test("stop disables the loaded job, then boots it out, and leaves every file", (t) => {
  const path = home(t);
  installedPlist(path);
  const run = fakeRun(RUNNING);
  const report = manager(path, run).stop();
  assert.equal(report.code, 0);
  assert.deepEqual(
    run.calls.slice(1).map((call) => call.args),
    [
      ["disable", `gui/${UID}/${LABEL}`],
      ["bootout", `gui/${UID}/${LABEL}`],
    ],
  );
  assert.ok(existsSync(plistPath(path, null)));
  assert.deepEqual(report.out, [
    `Stopping ${LABEL}: turns still running are ended within 60 seconds.`,
    "It stays stopped across logins and reboots: once `pardner service status` says not loaded, `pardner service start` loads it again.",
    `Left in place: ${plistPath(path, null)}, ${join(path, ".config", "pardner")} (.env, state.json) and ${join(logPath(path, null), "..")}.`,
  ]);
});

test("stop of a service already unloaded still keeps a login from loading it", (t) => {
  const path = home(t);
  installedPlist(path);
  const run = fakeRun(ABSENT);
  const report = manager(path, run).stop();
  assert.equal(report.code, 0);
  assert.equal(report.out[0], `${LABEL} is not loaded.`);
  assert.deepEqual(
    run.calls.slice(1).map((call) => call.args[0]),
    ["disable"],
  );
});

test("stop with no plist refuses and leaves launchd alone", (t) => {
  const absent = fakeRun(ABSENT);
  assert.deepEqual(manager(home(t), absent).stop(), {
    code: 1,
    out: [],
    err: [`${LABEL} is not installed.`],
  });
  assert.equal(absent.calls.length, 1);
  const path = home(t);
  const loaded = fakeRun(RUNNING);
  const report = manager(path, loaded).stop();
  assert.equal(report.code, 1);
  assert.match(report.err[0] as string, /its plist .* is gone.*`pardner service uninstall`/);
  assert.equal(loaded.calls.length, 1);
});

test("a stop launchctl refuses fails with its words and leaves the job enabled", (t) => {
  const path = home(t);
  installedPlist(path);
  const run = fakeRun(RUNNING, { "launchctl bootout": { status: 5, stderr: "Boot-out failed\n" } });
  assert.deepEqual(manager(path, run).stop(), {
    code: 1,
    out: [],
    err: ["launchctl bootout failed: Boot-out failed"],
  });
  assert.deepEqual(run.calls.at(-1)?.args, ["enable", `gui/${UID}/${LABEL}`]);
});

test("uninstall clears a stop's disable", (t) => {
  const path = home(t);
  installedPlist(path);
  const run = fakeRun(ABSENT);
  assert.equal(manager(path, run).uninstall().code, 0);
  assert.deepEqual(run.calls[1]?.args, ["enable", `gui/${UID}/${LABEL}`]);
});

test("start enables the service, then loads the plist that exists", (t) => {
  const path = home(t);
  installedPlist(path);
  const run = fakeRun(ABSENT);
  assert.deepEqual(manager(path, run).start(), {
    code: 0,
    out: [`Loaded ${LABEL}: pardner starts now and at every login.`],
    err: [],
  });
  assert.deepEqual(
    run.calls.slice(1).map((call) => call.args),
    [
      ["enable", `gui/${UID}/${LABEL}`],
      ["bootstrap", `gui/${UID}`, plistPath(path, null)],
    ],
  );
});

test("start refuses a loaded service and a missing plist, and calls nothing more", (t) => {
  const path = home(t);
  installedPlist(path);
  for (const listing of [RUNNING, STOPPED]) {
    const run = fakeRun(listing);
    assert.deepEqual(manager(path, run).start(), {
      code: 1,
      out: [],
      err: [`${LABEL} is already loaded.`],
    });
    assert.equal(run.calls.length, 1);
  }
  const run = fakeRun(ABSENT);
  assert.deepEqual(manager(home(t), run).start(), {
    code: 1,
    out: [],
    err: [`${LABEL} is not installed: \`pardner service install\` installs it.`],
  });
  assert.equal(run.calls.length, 1);
});

test("install enables a service a stop disabled before it loads the plist", (t) => {
  const run = fakeRun(ABSENT);
  assert.equal(manager(home(t), run).install(PROGRAM).code, 0);
  const verbs = run.calls.filter((call) => call.command === "launchctl").map((c) => c.args[0]);
  assert.deepEqual(verbs, ["list", "enable", "bootstrap"]);
});

test("stop and start of a named instance name it in the target and the command", (t) => {
  const path = home(t);
  installedPlist(path, "dev");
  const run = fakeRun(`PID\tStatus\tLabel\n7\t0\t${DEV_LABEL}\n`);
  const report = manager(path, run, "dev").stop();
  assert.deepEqual(run.calls[1]?.args, ["disable", `gui/${UID}/${DEV_LABEL}`]);
  assert.match(report.out[1] as string, /`pardner service start --instance dev`/);
  const absent = fakeRun(ABSENT);
  manager(path, absent, "dev").start();
  assert.deepEqual(absent.calls[1]?.args, ["enable", `gui/${UID}/${DEV_LABEL}`]);
});

test("a failing launchctl list fails the action with its words", (t) => {
  const run: Run = () => ({ status: 1, stdout: "", stderr: "Could not connect\n" });
  assert.deepEqual(manager(home(t), run).status(), {
    code: 1,
    out: [],
    err: ["launchctl list failed: Could not connect"],
  });
});

test("uninstall, status and restart of a named instance act on its label alone", (t) => {
  const path = home(t);
  const listing = `PID\tStatus\tLabel\n11\t0\t${LABEL}\n22\t0\t${DEV_LABEL}\n`;
  mkdirSync(join(plistPath(path, "dev"), ".."), { recursive: true });
  writeFileSync(plistPath(path, "dev"), "x");

  const restart = fakeRun(listing);
  assert.equal(manager(path, restart, "dev").restart().code, 0);
  assert.deepEqual(restart.calls[1], {
    command: "launchctl",
    args: ["kill", "TERM", `gui/${UID}/${DEV_LABEL}`],
  });

  assert.deepEqual(manager(path, fakeRun(listing), "dev").status(), {
    code: 0,
    out: [`${DEV_LABEL} is running, pid 22.`, `Log: ${logPath(path, "dev")}`],
    err: [],
  });

  const uninstall = fakeRun(listing);
  const report = manager(path, uninstall, "dev").uninstall();
  assert.deepEqual(uninstall.calls[1], {
    command: "launchctl",
    args: ["bootout", `gui/${UID}/${DEV_LABEL}`],
  });
  assert.deepEqual(report.out, [
    `Stopping ${DEV_LABEL}.`,
    `Removed ${plistPath(path, "dev")}.`,
    `Left in place: ${join(path, ".config", "pardner-dev")} (.env, state.json) and ${join(logPath(path, "dev"), "..")}.`,
  ]);
});

test("a named instance that is not installed or not loaded says its own command", (t) => {
  const path = home(t);
  assert.deepEqual(manager(path, fakeRun(ABSENT), "dev").status().out, [
    `${DEV_LABEL} is not installed.`,
  ]);
  mkdirSync(join(plistPath(path, "dev"), ".."), { recursive: true });
  writeFileSync(plistPath(path, "dev"), "x");
  assert.equal(
    manager(path, fakeRun(ABSENT), "dev").status().out[0],
    `${DEV_LABEL} is installed and not loaded: \`pardner service start --instance dev\` loads it.`,
  );
  assert.equal(
    manager(path, fakeRun(ABSENT), "dev").restart().err[0],
    `${DEV_LABEL} is not loaded: \`pardner service start --instance dev\` starts it.`,
  );
});

// ---- service list

/**
 * The JSON `plutil -convert json -o -` prints for a plist that starts `main`, with `extra` args.
 * Its Label is the one `--instance` implies unless `label` says another.
 */
function converted(main: string, extra: string[] = [], label?: string): string {
  const named = extra[0] === "--instance" ? extra[1] : null;
  return JSON.stringify({
    Label: label ?? labelOf(named ?? null),
    ProgramArguments: ["/n/node", main, ...extra],
  });
}

/**
 * A `Run` for `service list`: `launchctl list` answers `listing`, and `plutil -convert` answers by
 * the plist it is given, the file's name being the key.
 */
function listingRun(listing: string, plists: Record<string, { status?: number; stdout?: string }>) {
  return recordingRun((command, args) => {
    if (command === "launchctl" && args[0] === "list") return { stdout: listing };
    assert.equal(command, "plutil");
    assert.deepEqual(args.slice(0, 3), ["-convert", "json", "-o"]);
    assert.equal(args[3], "-");
    const file = basename(String(args[4]));
    const answer = plists[file] ?? { status: 1 };
    return answer;
  });
}

function agents(path: string, names: string[]): void {
  mkdirSync(join(path, "Library", "LaunchAgents"), { recursive: true });
  for (const name of names) writeFileSync(join(path, "Library", "LaunchAgents", name), "x");
}

test("service list shows every pardner plist: instance, state, copy and version", (t) => {
  const path = home(t);
  const release = copyIn(join(path, "release"), "0.1.1");
  const development = copyIn(join(path, "development"), "0.2.0");
  agents(path, [
    "local.pardner.plist",
    "local.pardner.dev.plist",
    "local.pardner.work.plist",
    "com.example.other.plist",
    "local.pardnerish.plist",
  ]);
  const listing = `PID\tStatus\tLabel\n4242\t0\t${LABEL}\n-\t78\t${DEV_LABEL}\n`;
  const run = listingRun(listing, {
    "local.pardner.plist": { stdout: converted(release.main) },
    "local.pardner.dev.plist": { stdout: converted(development.main, ["--instance", "dev"]) },
    "local.pardner.work.plist": { stdout: converted(development.main, ["--instance", "work"]) },
  });
  const report = manager(path, run).list();
  assert.equal(report.code, 0);
  assert.deepEqual(report.err, []);
  const copyOfRelease = join(path, "release", "lib", "node_modules", "pardner");
  const copyOfDevelopment = join(path, "development", "lib", "node_modules", "pardner");
  assert.deepEqual(cells(report.out), [
    ["INSTANCE", "STATE", "COPY", "VERSION"],
    ["(default)", "running, pid 4242", copyOfRelease, "0.1.1"],
    ["dev", "loaded, not running", copyOfDevelopment, "0.2.0"],
    ["work", "not loaded", copyOfDevelopment, "0.2.0"],
  ]);
  // The columns line up, whatever each cell holds.
  const starts = report.out.map((line) => line.indexOf(line.split(/ {2,}/)[2] as string));
  assert.equal(new Set(starts).size, 1);
  // One `launchctl list`, then one reading of each plist, in the order of the file names.
  assert.deepEqual(
    run.calls.map((call) => [call.command, call.args[0], basename(String(call.args[4]))]),
    [
      ["launchctl", "list", "undefined"],
      ["plutil", "-convert", "local.pardner.dev.plist"],
      ["plutil", "-convert", "local.pardner.plist"],
      ["plutil", "-convert", "local.pardner.work.plist"],
    ],
  );
});

test("service list orders the instances with their numbers as numbers, a tie by the name itself", (t) => {
  const path = home(t);
  const release = copyIn(path, "0.1.1");
  agents(path, ["local.pardner.mac10.plist", "local.pardner.mac02.plist"]);
  // `mac2` has no plist left, so it is read before the two that have one.
  const run = listingRun("PID\tStatus\tLabel\n7\t0\tlocal.pardner.mac2\n", {
    "local.pardner.mac10.plist": { stdout: converted(release.main, ["--instance", "mac10"]) },
    "local.pardner.mac02.plist": { stdout: converted(release.main, ["--instance", "mac02"]) },
  });
  const report = manager(path, run).list();
  assert.equal(report.code, 0);
  assert.deepEqual(
    cells(report.out).map((row) => row[0]),
    ["INSTANCE", "mac02", "mac2", "mac10"],
  );
});

/** The cells of the table `service list` prints: two spaces or more between columns. */
function cells(lines: readonly string[]): string[][] {
  return lines.map((line) => line.split(/ {2,}/));
}

test("service list names a copy whose package.json is gone, and a plist with no entry file", (t) => {
  const path = home(t);
  const gone = copyIn(path, null);
  agents(path, ["local.pardner.plist", "local.pardner.gone.plist"]);
  const run = listingRun(`PID\tStatus\tLabel\n7\t0\t${LABEL}\n`, {
    "local.pardner.plist": {
      stdout: JSON.stringify({ Label: LABEL, ProgramArguments: ["/n/node"] }),
    },
    "local.pardner.gone.plist": { stdout: converted(gone.main, ["--instance", "gone"]) },
  });
  const report = manager(path, run).list();
  assert.equal(report.code, 0);
  assert.deepEqual(cells(report.out), [
    ["INSTANCE", "STATE", "COPY", "VERSION"],
    ["(default)", "running, pid 7", "unreadable plist", "-"],
    ["gone", "not loaded", join(path, "lib", "node_modules", "pardner"), "unknown"],
  ]);
});

// The instance is what the plist says, not what its file is called: a file that disagrees with
// its own label or breaks the name rule is one `service uninstall --instance <name>` could not
// find, so it is never listed as an instance.
const NOT_MANAGEABLE = "not a pardner instance it can manage";

test("service list takes the instance from the program arguments and checks the rest", (t) => {
  const path = home(t);
  const release = copyIn(path, "0.1.1");
  const files: Record<string, string> = {
    // Dots in a name, and a capital: the file's name says an instance, the rule says no.
    "local.pardner.foo.bar.plist": converted(release.main, ["--instance", "foo.bar"]),
    "local.pardner.Bak.plist": converted(release.main, ["--instance", "Bak"]),
    // Named by its file and its Label, started with no `--instance`: it would run the default.
    "local.pardner.dev.plist": converted(release.main, [], "local.pardner.dev"),
    // Arguments and Label of another instance than the file's.
    "local.pardner.one.plist": converted(release.main, ["--instance", "two"]),
    // Arguments that name an instance and a Label that does not.
    "local.pardner.work.plist": converted(release.main, ["--instance", "work"], LABEL),
    // The names the rule reserves.
    "local.pardner.default.plist": converted(release.main, ["--instance", "default"]),
    "local.pardner.pardner.plist": converted(release.main, ["--instance", "pardner"]),
    // No Label at all, a flag with no name, a trailing argument.
    "local.pardner.nolabel.plist": JSON.stringify({
      ProgramArguments: ["/n/node", release.main, "--instance", "nolabel"],
    }),
    "local.pardner.noname.plist": converted(release.main, ["--instance"]),
    "local.pardner.extra.plist": converted(release.main, ["--instance", "extra", "--other"]),
    // Cannot be read as a plist at all.
    "local.pardner.bad.plist": "",
    // The one that agrees.
    "local.pardner.good.plist": converted(release.main, ["--instance", "good"]),
  };
  agents(path, Object.keys(files));
  const run = listingRun(
    `PID\tStatus\tLabel\n9\t0\t${labelOf("good")}\n`,
    Object.fromEntries(
      Object.entries(files).map(([file, stdout]) =>
        file === "local.pardner.bad.plist" ? [file, { status: 1 }] : [file, { stdout }],
      ),
    ),
  );
  const report = manager(path, run).list();
  assert.equal(report.code, 0);
  const copyOfRelease = join(path, "lib", "node_modules", "pardner");
  const rows = report.out.filter((line) => !line.includes(NOT_MANAGEABLE));
  assert.deepEqual(cells(rows), [
    ["INSTANCE", "STATE", "COPY", "VERSION"],
    ["good", "running, pid 9", copyOfRelease, "0.1.1"],
  ]);
  const refused = Object.fromEntries(
    report.out
      .filter((line) => line.includes(NOT_MANAGEABLE))
      .map((line) => [line.split(":")[0], line]),
  );
  assert.deepEqual(
    Object.keys(refused).sort(),
    Object.keys(files)
      .filter((f) => !f.includes("good"))
      .sort(),
  );
  const said = (file: string): string => refused[file] as string;
  assert.match(said("local.pardner.foo.bar.plist"), /"foo\.bar" is not an instance name/);
  assert.match(said("local.pardner.Bak.plist"), /"Bak" is not an instance name/);
  assert.match(said("local.pardner.dev.plist"), /Label is local\.pardner\.dev.*default instance/);
  assert.match(said("local.pardner.one.plist"), /instance "two".*local\.pardner\.two/);
  assert.match(said("local.pardner.work.plist"), /Label is local\.pardner,.*local\.pardner\.work/);
  assert.match(said("local.pardner.default.plist"), /"default"/);
  assert.match(said("local.pardner.pardner.plist"), /"pardner"/);
  assert.match(said("local.pardner.nolabel.plist"), /no Label/);
  assert.match(said("local.pardner.noname.plist"), /--instance/);
  assert.match(said("local.pardner.extra.plist"), /arguments/);
  assert.match(said("local.pardner.bad.plist"), /cannot be read/);
});

test("service list names a job that is loaded and whose plist is gone", (t) => {
  const path = home(t);
  const release = copyIn(path, "0.1.1");
  agents(path, ["local.pardner.plist"]);
  const listing = [
    "PID\tStatus\tLabel",
    `4242\t0\t${LABEL}`,
    `5151\t0\t${labelOf("work")}`,
    `-\t78\t${labelOf("idle")}`,
    // Not instances of pardner: another job, a longer word, and names the rule refuses.
    "300\t0\tcom.example.other",
    "301\t0\tlocal.pardnerish",
    "302\t0\tlocal.pardner.default",
    "303\t0\tlocal.pardner.Bad",
    "304\t0\tlocal.pardner.foo.bar",
    "",
  ].join("\n");
  const run = listingRun(listing, {
    "local.pardner.plist": { stdout: converted(release.main) },
  });
  const report = manager(path, run).list();
  assert.equal(report.code, 0);
  assert.deepEqual(report.err, []);
  assert.deepEqual(cells(report.out), [
    ["INSTANCE", "STATE", "COPY", "VERSION"],
    ["(default)", "running, pid 4242", join(path, "lib", "node_modules", "pardner"), "0.1.1"],
    ["idle", "loaded, not running; its plist is gone", "-", "-"],
    ["work", "running, pid 5151; its plist is gone", "-", "-"],
  ]);
});

test("service list shows a loaded job whose plist is gone when no plist is left", (t) => {
  const path = home(t);
  const run = listingRun(`PID\tStatus\tLabel\n8\t0\t${LABEL}\n`, {});
  const report = manager(path, run).list();
  assert.equal(report.code, 0);
  assert.deepEqual(cells(report.out), [
    ["INSTANCE", "STATE", "COPY", "VERSION"],
    ["(default)", "running, pid 8; its plist is gone", "-", "-"],
  ]);
});

test("service list does not call a job gone when its plist exists but cannot be managed", (t) => {
  const path = home(t);
  const release = copyIn(path, "0.1.1");
  agents(path, ["local.pardner.dev.plist"]);
  const run = listingRun(`PID\tStatus\tLabel\n9\t0\t${DEV_LABEL}\n`, {
    "local.pardner.dev.plist": { stdout: converted(release.main, [], "local.pardner.dev") },
  });
  const report = manager(path, run).list();
  assert.equal(report.out.length, 1);
  assert.ok((report.out[0] as string).includes(NOT_MANAGEABLE));
});

test("service list with only plists it cannot manage prints no table", (t) => {
  const path = home(t);
  const release = copyIn(path, "0.1.1");
  agents(path, ["local.pardner.dev.plist"]);
  const run = listingRun(ABSENT, {
    "local.pardner.dev.plist": { stdout: converted(release.main, [], "local.pardner.dev") },
  });
  const report = manager(path, run).list();
  assert.equal(report.code, 0);
  assert.equal(report.out.length, 1);
  assert.ok((report.out[0] as string).startsWith("local.pardner.dev.plist: "));
  assert.ok((report.out[0] as string).includes(NOT_MANAGEABLE));
});

test("service list with no plist says so, and fails when launchctl does", (t) => {
  const path = home(t);
  const none = manager(path, listingRun(ABSENT, {})).list();
  assert.deepEqual(none, { code: 0, out: ["No pardner service is installed."], err: [] });
  const run: Run = () => ({ status: 1, stdout: "", stderr: "Could not connect\n" });
  // With no plist either: a loaded job can have lost its plist, so the listing cannot answer
  // "none installed" without launchctl.
  assert.deepEqual(manager(path, run).list(), {
    code: 1,
    out: [],
    err: ["launchctl list failed: Could not connect"],
  });
  agents(path, ["local.pardner.plist"]);
  assert.deepEqual(manager(path, run).list(), {
    code: 1,
    out: [],
    err: ["launchctl list failed: Could not connect"],
  });
});

// ---- the pid and the instances as data

test("runningPid is the pid launchctl list shows for the instance's own label", (t) => {
  const path = home(t);
  assert.equal(manager(path, fakeRun(RUNNING)).runningPid(), 4242);
  const both = `PID\tStatus\tLabel\n11\t0\t${LABEL}\n22\t0\t${DEV_LABEL}\n`;
  assert.equal(manager(path, fakeRun(both), "dev").runningPid(), 22);
  assert.equal(manager(path, fakeRun(both)).runningPid(), 11);
});

test("runningPid is null for a job that is not running, not loaded, or that launchctl cannot tell", (t) => {
  const path = home(t);
  assert.equal(manager(path, fakeRun(STOPPED)).runningPid(), null);
  assert.equal(manager(path, fakeRun(ABSENT)).runningPid(), null);
  const broken: Run = () => ({ status: 1, stdout: "", stderr: "Could not connect\n" });
  assert.equal(manager(path, broken).runningPid(), null);
  // It only reads: nothing but the list is called.
  const run = fakeRun(RUNNING);
  manager(path, run).runningPid();
  assert.deepEqual(run.calls, [{ command: "launchctl", args: ["list"] }]);
});

test("running is the pid of the instance's own job, null with none, and launchctl's words when it cannot say", (t) => {
  const path = home(t);
  assert.deepEqual(manager(path, fakeRun(RUNNING)).running(), { pid: 4242 });
  assert.deepEqual(manager(path, fakeRun(STOPPED)).running(), { pid: null });
  assert.deepEqual(manager(path, fakeRun(ABSENT)).running(), { pid: null });
  const both = `PID\tStatus\tLabel\n11\t0\t${LABEL}\n22\t0\t${DEV_LABEL}\n`;
  assert.deepEqual(manager(path, fakeRun(both), "dev").running(), { pid: 22 });
  const broken: Run = () => ({ status: 1, stdout: "", stderr: "Could not connect\n" });
  assert.deepEqual(manager(path, broken).running(), {
    failure: "launchctl list failed: Could not connect",
  });
});

test("instances gives the rows of service list as data, and what it refuses", (t) => {
  const path = home(t);
  const release = copyIn(join(path, "release"), "0.1.1");
  const gone = copyIn(join(path, "gone"), null);
  agents(path, [
    "local.pardner.plist",
    "local.pardner.dev.plist",
    "local.pardner.work.plist",
    "local.pardner.bad.plist",
  ]);
  const listing = `PID\tStatus\tLabel\n4242\t0\t${LABEL}\n-\t78\t${DEV_LABEL}\n5\t0\t${labelOf("lost")}\n`;
  const run = listingRun(listing, {
    // No entry file in the arguments.
    "local.pardner.plist": {
      stdout: JSON.stringify({ Label: LABEL, ProgramArguments: ["/n/node"] }),
    },
    "local.pardner.dev.plist": { stdout: converted(gone.main, ["--instance", "dev"]) },
    "local.pardner.work.plist": { stdout: converted(release.main, ["--instance", "work"]) },
    "local.pardner.bad.plist": { status: 1 },
  });
  const listed = manager(path, run).instances();
  assert.deepEqual(listed, {
    rows: [
      { instance: null, loaded: true, pid: 4242, entry: "unreadable" },
      {
        instance: "dev",
        loaded: true,
        pid: null,
        entry: { copy: copyOf(gone.main), version: null },
      },
      { instance: "lost", loaded: true, pid: 5, entry: "plist-gone" },
      {
        instance: "work",
        loaded: false,
        pid: null,
        entry: { copy: copyOf(release.main), version: "0.1.1" },
      },
    ],
    refused: [`local.pardner.bad.plist: ${NOT_MANAGEABLE}: its plist cannot be read`],
  });
});

test("instances fails with launchctl's words", (t) => {
  const run: Run = () => ({ status: 1, stdout: "", stderr: "Could not connect\n" });
  assert.deepEqual(manager(home(t), run).instances(), {
    failure: "launchctl list failed: Could not connect",
  });
});

test("loadedOn picks the loaded instances that run a given copy", (t) => {
  const path = home(t);
  const shared = copyIn(join(path, "shared"), "0.2.0");
  const other = copyIn(join(path, "other"), "0.1.1");
  agents(path, ["local.pardner.plist", "local.pardner.dev.plist", "local.pardner.work.plist"]);
  const listing = `PID\tStatus\tLabel\n4242\t0\t${LABEL}\n-\t78\t${labelOf("work")}\n`;
  const run = listingRun(listing, {
    "local.pardner.plist": { stdout: converted(shared.main) },
    // Not loaded: a restart has nothing to signal.
    "local.pardner.dev.plist": { stdout: converted(shared.main, ["--instance", "dev"]) },
    "local.pardner.work.plist": { stdout: converted(shared.main, ["--instance", "work"]) },
  });
  const listed = manager(path, run).instances();
  assert.ok("rows" in listed);
  assert.deepEqual(
    loadedOn(listed.rows, copyOf(shared.main)).map((row) => row.instance),
    [null, "work"],
  );
  assert.deepEqual(loadedOn(listed.rows, copyOf(other.main)), []);
});

// The host layer imports nothing of the core, so it keeps its own copy of the name rule; this is
// the test that the two do not drift.
test("the host's name rule is the core's", () => {
  const names = [
    "dev",
    "work",
    "a",
    "0",
    "2nd-login",
    "a-b-c",
    "x".repeat(32),
    "pardner-dev",
    "",
    "Work",
    "-dev",
    "dev_1",
    "dev.1",
    "foo.bar",
    "Bak",
    "a b",
    "é",
    "x".repeat(33),
    "../x",
    "default",
    "pardner",
  ];
  for (const name of names) {
    assert.equal(isInstanceName(name), "name" in parseInstanceName(name), JSON.stringify(name));
  }
});
