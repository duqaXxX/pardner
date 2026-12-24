/**
 * The relay's LaunchAgent: its plist, the `launchctl` calls of install, uninstall and restart,
 * its listing beside the daemon's (the two kinds never see each other), and the relay jobs an
 * update restarts. `launchctl` and `plutil` are faked at `Run`; the plist is written under a
 * temporary home, and the real `plutil` lints it where it exists.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runCommand } from "../../../src/host/run.ts";
import { agentLogPath, agentPlistPath } from "../../../src/host/service/launch-agent.ts";
import { Launchd } from "../../../src/host/service/launchd.ts";
import {
  RELAY,
  RelayLaunchd,
  relayCopyOf,
  relayJobs,
  relayLabelOf,
  relayPlistFor,
} from "../../../src/host/service/relay.ts";
import { home } from "../../support/launch-agent.ts";
import { machineOf } from "../../support/relay-machine.ts";

const UID = 501;
const PROGRAM = {
  node: "/opt/homebrew/bin/node",
  entry: "/Us" + "ers/alice/.local/lib/node_modules/pardner/dist/relay/main.js",
};
const DIRECTORY = "/Us" + "ers/alice/.local/share/pardner-relay";
const COPY = "/Us" + "ers/alice/.local/lib/node_modules/pardner";

const relay = (path: string, run: ReturnType<typeof machineOf>, instance: string | null = null) =>
  new RelayLaunchd({ home: path, uid: UID, instance, run });

test("the names hold per instance, and share no prefix with the daemon's", () => {
  assert.equal(relayLabelOf(null), "local.pardner-relay");
  assert.equal(relayLabelOf("mini"), "local.pardner-relay.mini");
  assert.equal(
    agentPlistPath(RELAY, "/h", "mini"),
    "/h/Library/LaunchAgents/local.pardner-relay.mini.plist",
  );
  assert.equal(agentLogPath(RELAY, "/h", null), "/h/Library/Logs/pardner/pardner.relay.log");
  assert.equal(agentLogPath(RELAY, "/h", "mini"), "/h/Library/Logs/pardner/pardner.relay.mini.log");
  assert.ok(!relayLabelOf(null).startsWith("local.pardner."));
});

test("the plist runs the entry as serve on the directory and the address, kept alive, logging to the relay's file", () => {
  const log = agentLogPath(RELAY, "/h", "mini");
  assert.equal(
    relayPlistFor(PROGRAM, DIRECTORY, "0.0.0.0:7443", log, "mini"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>local.pardner-relay.mini</string>
  <key>ProgramArguments</key>
  <array>
    <string>${PROGRAM.node}</string>
    <string>${PROGRAM.entry}</string>
    <string>serve</string>
    <string>--dir</string>
    <string>${DIRECTORY}</string>
    <string>--listen</string>
    <string>0.0.0.0:7443</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${log}</string>
  <key>StandardErrorPath</key>
  <string>${log}</string>
</dict>
</plist>
`,
  );
});

test("a path with markup characters is escaped, and plutil accepts the plist", {
  skip: process.platform !== "darwin",
}, (t) => {
  const path = home(t);
  const entry = "/a&b/<c>/main.js";
  const text = relayPlistFor({ ...PROGRAM, entry }, DIRECTORY, "h:1", "/l.log", null);
  assert.match(text, /<string>\/a&amp;b\/&lt;c&gt;\/main\.js<\/string>/);
  const file = join(path, "relay.plist");
  writeFileSync(file, text);
  assert.equal(runCommand("plutil", ["-lint", file]).status, 0);
});

test("install writes the plist, lints it and loads it, and says where the log is", (t) => {
  const path = home(t);
  const run = machineOf(path, []);
  const report = relay(path, run, "mini").install(PROGRAM, DIRECTORY, "127.0.0.1:7443");
  const file = agentPlistPath(RELAY, path, "mini");
  assert.equal(report.code, 0);
  assert.equal(
    readFileSync(file, "utf8"),
    relayPlistFor(PROGRAM, DIRECTORY, "127.0.0.1:7443", agentLogPath(RELAY, path, "mini"), "mini"),
  );
  assert.deepEqual(
    run.calls.map((call) => [call.command, ...call.args]),
    [
      ["launchctl", "list"],
      ["plutil", "-lint", `${file}.${process.pid}.tmp`],
      ["launchctl", "bootstrap", `gui/${UID}`, file],
    ],
  );
  assert.deepEqual(report.out, [
    `Wrote ${file}.`,
    "Loaded local.pardner-relay.mini: the relay starts now and at every login.",
    `Log: ${agentLogPath(RELAY, path, "mini")}`,
    "Whether it serves is in the log: look for `listening on port <n>`.",
  ]);
  assert.ok(existsSync(join(path, "Library", "Logs", "pardner")), "the log's folder exists");
});

test("install refuses while a job with the label is loaded, and writes nothing", (t) => {
  const path = home(t);
  const run = machineOf(path, [{ kind: "relay", instance: null, entry: PROGRAM.entry, pid: 7 }]);
  const file = agentPlistPath(RELAY, path, null);
  const before = readFileSync(file, "utf8");
  const report = relay(path, run).install({ ...PROGRAM, node: "/other/node" }, DIRECTORY, "h:1");
  assert.equal(report.code, 1);
  assert.deepEqual(report.err, [
    "local.pardner-relay is loaded: uninstall it first to replace it.",
  ]);
  assert.equal(readFileSync(file, "utf8"), before);
  assert.equal(
    run.calls.some((call) => call.args[0] === "bootstrap"),
    false,
  );
});

test("uninstall unloads the job, removes the plist and names the directory it leaves", (t) => {
  const path = home(t);
  const run = machineOf(path, [{ kind: "relay", instance: "mini", entry: PROGRAM.entry, pid: 7 }]);
  const report = relay(path, run, "mini").uninstall(DIRECTORY);
  assert.equal(report.code, 0);
  assert.equal(existsSync(agentPlistPath(RELAY, path, "mini")), false);
  assert.deepEqual(
    run.calls.map((call) => [call.command, ...call.args]),
    [
      ["launchctl", "list"],
      ["launchctl", "bootout", `gui/${UID}/local.pardner-relay.mini`],
    ],
  );
  assert.deepEqual(report.out, [
    "Stopping local.pardner-relay.mini.",
    `Removed ${agentPlistPath(RELAY, path, "mini")}.`,
    `Left in place: ${DIRECTORY} and ${join(path, "Library", "Logs", "pardner")}.`,
  ]);
  assert.deepEqual(relay(path, run, "mini").uninstall(DIRECTORY).code, 0);
});

test("uninstall of a job that is not there says so and touches nothing", (t) => {
  const path = home(t);
  const run = machineOf(path, []);
  assert.deepEqual(relay(path, run).uninstall(DIRECTORY).out, [
    "local.pardner-relay is not installed.",
  ]);
  assert.deepEqual(
    run.calls.map((call) => call.args[0]),
    ["list"],
  );
});

test("restart sends TERM to a running job, leaves one that does not run to launchd, and refuses one not loaded", (t) => {
  const path = home(t);
  const run = machineOf(path, [
    { kind: "relay", instance: null, entry: PROGRAM.entry, pid: 42 },
    { kind: "relay", instance: "idle", entry: PROGRAM.entry, pid: null },
  ]);
  const report = relay(path, run).restart();
  assert.deepEqual(report.out, [
    "Sent SIGTERM to local.pardner-relay (pid 42): launchd starts it again.",
  ]);
  assert.ok(
    run.calls.some((call) => call.args.join(" ") === `kill TERM gui/${UID}/local.pardner-relay`),
  );
  // launchd starts it on the copy as it is now: for an update, that is the restart it wanted.
  const idle = relay(path, run, "idle").restart();
  assert.equal(idle.code, 0);
  assert.deepEqual(idle.out, ["local.pardner-relay.idle is not running; launchd starts it again."]);
  assert.deepEqual(relay(path, run, "none").restart().err, [
    "local.pardner-relay.none is not loaded.",
  ]);
});

const BOTH = (path: string) =>
  machineOf(path, [
    { kind: "daemon", instance: null, entry: `${COPY}/dist/main.js`, pid: 11 },
    { kind: "daemon", instance: "relay", entry: `${COPY}/dist/main.js`, pid: 12 },
    { kind: "relay", instance: null, entry: `${COPY}/dist/relay/main.js`, pid: 21 },
    { kind: "relay", instance: "mini", entry: `${COPY}/dist/relay/main.js`, pid: null },
  ]);

test("the relay's listing shows relay jobs only, with the copy three folders above the entry", (t) => {
  const path = home(t);
  const report = relay(path, BOTH(path)).list();
  assert.equal(report.code, 0);
  assert.equal(relayCopyOf(`${COPY}/dist/relay/main.js`), COPY);
  const text = report.out.join("\n");
  assert.match(text, /^\(default\)\s+running, pid 21\s/m);
  assert.ok(text.includes(COPY), "the copy column is three folders above the entry");
  assert.match(text, /mini\s+loaded, not running/);
  assert.doesNotMatch(text, /pid 11|pid 12/, "no daemon is listed");
  assert.equal(report.out.length, 3, "a header and two jobs");
});

test("a relay job whose plist was removed by hand is listed as such, and a daemon is not", (t) => {
  const path = home(t);
  const run = machineOf(path, [
    { kind: "relay", instance: "mini", entry: `${COPY}/dist/relay/main.js`, pid: 9 },
    { kind: "daemon", instance: "relay", entry: `${COPY}/dist/main.js`, pid: 11 },
  ]);
  rmSync(agentPlistPath(RELAY, path, "mini"));
  rmSync(join(path, "Library", "LaunchAgents", "local.pardner.relay.plist"));
  const listing = relay(path, run).instances();
  assert.deepEqual(listing, {
    rows: [{ instance: "mini", loaded: true, pid: 9, entry: "plist-gone" }],
    refused: [],
  });
  assert.match(relay(path, run).list().out.join("\n"), /mini\s+running, pid 9; its plist is gone/);
});

test("the daemon's listing shows daemons only, even one named relay", (t) => {
  const path = home(t);
  const run = BOTH(path);
  const listing = new Launchd({
    home: path,
    uid: UID,
    instance: null,
    configDir: join(path, ".config", "pardner"),
    run,
  }).instances();
  assert.ok(!("failure" in listing));
  assert.deepEqual(
    listing.rows.map((row) => [row.instance, row.pid]),
    [
      [null, 11],
      ["relay", 12],
    ],
  );
  assert.deepEqual(listing.refused, []);
});

test("a machine with no relay job says so", (t) => {
  const path = home(t);
  assert.deepEqual(relay(path, machineOf(path, [])).list().out, [
    "No pardner relay job is installed.",
  ]);
});

test("a file that is no relay job it can manage is named, not listed", (t) => {
  const path = home(t);
  const run = machineOf(path, [
    { kind: "relay", instance: "Bad_Name", entry: PROGRAM.entry, pid: 1 },
  ]);
  const listing = relay(path, run).instances();
  assert.ok(!("failure" in listing));
  assert.deepEqual(listing.rows, []);
  assert.match(
    listing.refused[0] as string,
    /local\.pardner-relay\.Bad_Name\.plist: not a pardner relay job it can manage: "Bad_Name" is not an instance name$/,
  );
});

test("a launchctl that cannot list is a failure, not an empty listing", (t) => {
  const path = home(t);
  assert.deepEqual(relay(path, machineOf(path, [], ["launchctl list"])).instances(), {
    failure: "launchctl list failed: refused",
  });
});

test("the jobs an update restarts are the running relay jobs of its copy, three folders up", (t) => {
  const path = home(t);
  const other = "/Us" + "ers/alice/other/pardner";
  const run = machineOf(path, [
    { kind: "daemon", instance: null, entry: `${COPY}/dist/main.js`, pid: 11 },
    { kind: "relay", instance: null, entry: `${COPY}/dist/relay/main.js`, pid: 21 },
    { kind: "relay", instance: "mini", entry: `${COPY}/dist/relay/main.js`, pid: 22 },
    { kind: "relay", instance: "idle", entry: `${COPY}/dist/relay/main.js`, pid: null },
    { kind: "relay", instance: "off", entry: `${COPY}/dist/relay/main.js`, pid: 23, loaded: false },
    { kind: "relay", instance: "else", entry: `${other}/dist/relay/main.js`, pid: 24 },
  ]);
  const jobs = relayJobs({ home: path, uid: UID, run }).jobsOn(COPY);
  assert.ok(Array.isArray(jobs));
  // The loaded jobs of the copy, one with no process among them.
  assert.deepEqual(
    jobs.map((job) => job.title),
    ["the default relay", "relay `idle`", "relay `mini`"],
  );
  assert.deepEqual(
    jobs.map((job) => job.pid),
    [21, null, 22],
  );
  assert.deepEqual(
    jobs.map((job) => job.running()),
    [{ pid: 21 }, { pid: null }, { pid: 22 }],
  );
  const report = jobs[2]?.restart();
  assert.equal(report?.code, 0);
  assert.ok(
    run.calls.some(
      (call) => call.args.join(" ") === `kill TERM gui/${UID}/local.pardner-relay.mini`,
    ),
  );
  // The daemon's own rule, two folders up, would see `<copy>/dist` and find none.
  assert.deepEqual(relayJobs({ home: path, uid: UID, run }).jobsOn(`${COPY}/dist`), []);
});

test("a relay job asks again for its pid: a new one, none, or why launchctl cannot say", (t) => {
  const path = home(t);
  const run = machineOf(path, [
    { kind: "relay", instance: "mini", entry: `${COPY}/dist/relay/main.js`, pid: 22 },
  ]);
  let list: { status: number; stdout: string; stderr: string } | null = null;
  const changing: typeof run = Object.assign(
    (command: string, args: readonly string[]) =>
      args[0] === "list" && list !== null ? list : run(command, args),
    { calls: run.calls },
  );
  const jobs = relayJobs({ home: path, uid: UID, run: changing }).jobsOn(COPY);
  assert.ok(Array.isArray(jobs));
  const [job] = jobs;
  assert.ok(job !== undefined);
  list = { status: 0, stdout: "31\t0\tlocal.pardner-relay.mini\n", stderr: "" };
  assert.deepEqual(job.running(), { pid: 31 });
  assert.equal(job.pid, 22, "the pid at the listing stays");
  list = { status: 0, stdout: "PID\tStatus\tLabel\n", stderr: "" };
  assert.deepEqual(job.running(), { pid: null });
  list = { status: 1, stdout: "", stderr: "Could not connect" };
  assert.deepEqual(job.running(), { failure: "launchctl list failed: Could not connect" });
});

test("a listing that fails is the sentence the update reports", (t) => {
  const path = home(t);
  const run = machineOf(path, [], ["launchctl list"]);
  assert.deepEqual(relayJobs({ home: path, uid: UID, run }).jobsOn(COPY), {
    failure: "launchctl list failed: refused",
  });
});

test("the jobs the Updates panel lists are the relay jobs loaded from the copy, running or not, with the version it holds", (t) => {
  const path = home(t);
  const copy = join(path, "lib", "pardner");
  mkdirSync(join(copy, "dist", "relay"), { recursive: true });
  writeFileSync(join(copy, "package.json"), JSON.stringify({ name: "pardner", version: "0.4.2" }));
  const entry = join(copy, "dist", "relay", "main.js");
  const other = "/Us" + "ers/alice/other/pardner";
  const run = machineOf(path, [
    { kind: "daemon", instance: null, entry: join(copy, "dist", "main.js"), pid: 11 },
    { kind: "relay", instance: null, entry, pid: 21 },
    { kind: "relay", instance: "mini", entry, pid: 22 },
    // A relay a restart just stopped: launchd has it loaded and starts it again.
    { kind: "relay", instance: "idle", entry, pid: null },
    { kind: "relay", instance: "off", entry, pid: 23, loaded: false },
    { kind: "relay", instance: "else", entry: `${other}/dist/relay/main.js`, pid: 24 },
  ]);
  const listed = relayJobs({ home: path, uid: UID, run }).listedOn(copy);
  assert.deepEqual(listed, [
    { title: "the default relay", version: "0.4.2" },
    { title: "relay `idle`", version: "0.4.2" },
    { title: "relay `mini`", version: "0.4.2" },
  ]);
  assert.deepEqual(relayJobs({ home: path, uid: UID, run }).listedOn(`${copy}/dist`), []);
});

test("a copy whose package.json cannot be read lists its relay with no version", (t) => {
  const path = home(t);
  const run = machineOf(path, [
    { kind: "relay", instance: null, entry: `${COPY}/dist/relay/main.js`, pid: 21 },
  ]);
  assert.deepEqual(relayJobs({ home: path, uid: UID, run }).listedOn(COPY), [
    { title: "the default relay", version: null },
  ]);
});

test("a listing that fails is the sentence the Updates panel logs, not an empty list", (t) => {
  const path = home(t);
  const run = machineOf(path, [], ["launchctl list"]);
  assert.deepEqual(relayJobs({ home: path, uid: UID, run }).listedOn(COPY), {
    failure: "launchctl list failed: refused",
  });
});

test("the sentences an update says of the relays are the owner's words, with the command to run by hand", (t) => {
  const path = home(t);
  const run = machineOf(path, []);
  assert.deepEqual(relayJobs({ home: path, uid: UID, run }).byHand, {
    held: "This copy also runs a relay, and a relay is updated by hand. Run `pardner update` on this machine.",
    unlisted: "The relay services could not be listed, so nothing was installed.",
  });
});
