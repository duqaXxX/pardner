import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, relative } from "node:path";
import { test } from "node:test";
import {
  copyOf,
  copyVersion,
  elapsedSeconds,
  findOnPath,
  processStart,
  programOf,
  servicePath,
  startedAfterReplaced,
} from "../../src/host/program.ts";
import { runCommand } from "../../src/host/run.ts";

// Executable bits and symlinks: not on Windows, where the service does not exist yet.
const POSIX = { skip: process.platform === "win32" };

function folder(t: { after(fn: () => void): void }): string {
  const path = mkdtempSync(join(tmpdir(), "pardner-test-program-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

function executable(path: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "#!/bin/sh\n");
  chmodSync(path, 0o755);
}

test("the first executable node on PATH is found, skipping a file that cannot run", POSIX, (t) => {
  const root = folder(t);
  writeFileSync(join(root, "node"), "not executable");
  chmodSync(join(root, "node"), 0o644);
  mkdirSync(join(root, "dir", "node"), { recursive: true });
  executable(join(root, "a", "node"));
  executable(join(root, "b", "node"));
  const path = [
    root,
    "",
    join(root, "missing"),
    join(root, "dir"),
    join(root, "a"),
    join(root, "b"),
  ].join(delimiter);
  assert.equal(findOnPath("node", path), join(root, "a", "node"));
  assert.equal(findOnPath("node", join(root, "missing")), null);
});

test(
  "a relative folder of PATH is skipped: a service has no working folder to resolve it",
  POSIX,
  (t) => {
    const root = folder(t);
    executable(join(root, "here", "node"));
    executable(join(root, "there", "node"));
    const path = [relative(process.cwd(), join(root, "here")), join(root, "there")].join(delimiter);
    assert.equal(findOnPath("node", path), join(root, "there", "node"));
  },
);

test("a global install names npm's bin folder and the real entry", POSIX, (t) => {
  const prefix = folder(t);
  const main = join(prefix, "lib", "node_modules", "pardner", "dist", "main.js");
  executable(main);
  mkdirSync(join(prefix, "bin"));
  symlinkSync(main, join(prefix, "bin", "pardner"));
  executable(join(prefix, "node-bin", "node"));
  const program = programOf(join(prefix, "bin", "pardner"), join(prefix, "node-bin"), "/x/node");
  assert.equal(program.node, join(prefix, "node-bin", "node"));
  assert.equal(program.main, realpathSync(main));
  assert.equal(program.npmBin, join(realpathSync(prefix), "bin"));
});

test("a run from a checkout has no npm bin, and Node falls back to the running one", POSIX, (t) => {
  const root = folder(t);
  const main = join(root, "pardner", "src", "main.ts");
  executable(main);
  const program = programOf(main, join(root, "nowhere"), "/usr/local/bin/node");
  assert.equal(program.npmBin, null);
  assert.equal(program.node, "/usr/local/bin/node");
});

test("an agent's command is found on PATH as a link, and one not found is left out", POSIX, (t) => {
  const root = folder(t);
  const main = join(root, "pardner", "src", "main.ts");
  executable(main);
  // A native install links its command to a versioned file: the link's folder outlives an update.
  executable(join(root, "versions", "1.0.0"));
  mkdirSync(join(root, "bin"));
  symlinkSync(join(root, "versions", "1.0.0"), join(root, "bin", "agent"));
  const program = programOf(main, join(root, "bin"), "/x/node", ["agent", "missing"]);
  assert.deepEqual(program.agentExecutables, [join(root, "bin", "agent")]);
  assert.deepEqual(programOf(main, join(root, "bin"), "/x/node").agentExecutables, []);
});

test("the service PATH holds Node's folder, npm's, then the agents', without repeats", () => {
  const program = {
    node: "/opt/homebrew/bin/node",
    main: "/m.js",
    npmBin: "/u/.local/bin",
    agentExecutables: [],
  };
  assert.equal(
    servicePath(program, ["/opt/homebrew/bin", "/usr/bin"]),
    "/opt/homebrew/bin:/u/.local/bin:/usr/bin",
  );
  assert.equal(
    servicePath({ ...program, npmBin: null }, ["/usr/bin"]),
    "/opt/homebrew/bin:/usr/bin",
  );
  // A named instance's npm folder is its own: the agent's folder is still there.
  assert.equal(
    servicePath(
      { ...program, npmBin: "/u/.local/share/dev/bin", agentExecutables: ["/u/.local/bin/agent"] },
      ["/usr/bin"],
    ),
    "/opt/homebrew/bin:/u/.local/share/dev/bin:/u/.local/bin:/usr/bin",
  );
  assert.equal(
    servicePath({ ...program, agentExecutables: ["/u/.local/bin/agent", "/usr/bin/other"] }, [
      "/usr/bin",
    ]),
    "/opt/homebrew/bin:/u/.local/bin:/usr/bin",
  );
  // An agent in a system folder leaves the system folders in their order.
  assert.equal(
    servicePath(
      { ...program, node: "/n/node", npmBin: null, agentExecutables: ["/usr/local/bin/agent"] },
      ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"],
    ),
    "/n:/opt/homebrew/bin:/usr/local/bin:/usr/bin",
  );
});

test("the copy of an entry file is the package folder above its dist", () => {
  assert.equal(copyOf(join("/p", "pardner", "dist", "main.js")), join("/p", "pardner"));
});

test("the copy's version is the one its package.json holds now, null when it cannot be read", (t) => {
  const copy = join(folder(t), "with space", "pardner");
  assert.equal(copyVersion(copy), null);
  mkdirSync(copy, { recursive: true });
  writeFileSync(join(copy, "package.json"), JSON.stringify({ version: "0.3.0" }));
  assert.equal(copyVersion(copy), "0.3.0");
  writeFileSync(join(copy, "package.json"), JSON.stringify({ version: "0.3.1" }));
  assert.equal(copyVersion(copy), "0.3.1");
  writeFileSync(join(copy, "package.json"), "{");
  assert.equal(copyVersion(copy), null);
});

test("`ps` elapsed time reads as seconds, `[[dd-]hh:]mm:ss`, and anything else as none", () => {
  for (const [etime, seconds] of [
    ["00:00", 0],
    ["00:05", 5],
    ["59:59", 3599],
    ["01:02:03", 3723],
    ["2-03:04:05", 183_845],
    ["04-02:12:50\n", 353_570],
    ["123-00:00:00", 10_627_200],
    ["  00:05  \n", 5],
    ["", null],
    ["   \n", null],
    ["05", null],
    ["ELAPSED", null],
    ["-00:05", null],
    ["2-04:05", null],
    ["00:05 x", null],
    ["00:05\n00:07\n", null],
    ["00:5", null],
    ["1:00:05.5", null],
  ] as const) {
    assert.equal(elapsedSeconds(etime), seconds, JSON.stringify(etime));
  }
});

test("a process started after the copy was replaced only when a second earlier still is after it", (t) => {
  const copy = folder(t);
  const manifest = join(copy, "package.json");
  writeFileSync(manifest, '{"version":"1.0.0"}');
  const replaced = statSync(manifest).ctimeMs;
  const ps = () => ({ status: 0, stdout: "00:05\n", stderr: "" });
  // Five seconds old: it started at `now - 5000`, and `ps` counts in whole seconds.
  assert.equal(
    startedAfterReplaced(ps, 7, copy, () => replaced + 6001),
    true,
  );
  assert.equal(
    startedAfterReplaced(ps, 7, copy, () => replaced + 6000),
    false,
  );
  assert.equal(
    startedAfterReplaced(ps, 7, copy, () => replaced),
    false,
  );
  const later = () => replaced + 60_000;
  const gone = () => ({ status: 1, stdout: "", stderr: "" });
  assert.equal(startedAfterReplaced(gone, 7, copy, later), false);
  rmSync(manifest);
  assert.equal(startedAfterReplaced(ps, 7, copy, later), false);
});

test("the clock is read before `ps` runs, so that a slow `ps` does not date a process later", () => {
  let now = 100_000;
  const slow = () => {
    now += 30_000;
    return { status: 0, stdout: "00:10\n", stderr: "" };
  };
  assert.equal(
    processStart(slow, 7, () => now),
    90_000,
  );
});

test("the real `ps` dates this very process", POSIX, () => {
  const start = processStart(runCommand, process.pid, Date.now);
  assert.ok(start !== null, "ps gave no elapsed time");
  const elapsed = (Date.now() - start) / 1000;
  assert.ok(Math.abs(elapsed - process.uptime()) < 60, `${elapsed} against ${process.uptime()}`);
});
