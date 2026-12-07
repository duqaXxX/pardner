/**
 * The two shell scripts that name a Node, run against stand-ins for `gh`, `curl` and `docker`
 * put first on the PATH: each stand-in logs its arguments and prints what the script reads.
 *
 * - `watch-node-release.sh` leaves exactly one priority label on the issue it updates;
 * - `test-linux.sh` runs the image of `.node-version` unless `PARDNER_LINUX_IMAGE` names another.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDirSync } from "../support/temp.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const SCRIPTS = join(ROOT, ".github", "scripts");
const PINNED = readFileSync(join(ROOT, ".node-version"), "utf8").trim();

/** A folder of stand-in commands: each one appends its arguments to `calls` and runs `body`. */
function standIns(commands: Record<string, string>): { bin: string; calls: () => string[] } {
  const dir = tempDirSync("pardner-node-scripts-");
  const log = join(dir, "calls");
  writeFileSync(log, "");
  for (const [name, body] of Object.entries(commands)) {
    const file = join(dir, name);
    writeFileSync(file, `#!/bin/sh\necho "${name} $*" >> "${log}"\n${body}\n`);
    chmodSync(file, 0o755);
  }
  return { bin: dir, calls: () => readFileSync(log, "utf8").split("\n").filter(Boolean) };
}

function env(bin: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(clean)) if (name.startsWith("GIT_")) delete clean[name];
  delete clean.PARDNER_LINUX_IMAGE;
  delete clean.DRY_RUN;
  clean.PATH = `${bin}:${process.env.PATH ?? ""}`;
  return Object.assign(clean, extra);
}

/** A nodejs.org index whose latest release of the pinned major is newer than the pin. */
function newerIndex(): string {
  const major = PINNED.split(".")[0];
  return JSON.stringify([
    { version: `v${major}.999.0`, date: "2026-12-03", security: false },
    { version: `v${PINNED}`, date: "2026-11-30", security: false },
  ]);
}

function watch(open: boolean) {
  const { bin, calls } = standIns({
    curl: `printf '%s' '${newerIndex()}'`,
    gh: `case "$*" in *"--state open"*) ${open ? "echo 7" : ":"};; "issue create"*) echo https://github.com/owner/name/issues/9;; esac`,
  });
  const out = spawnSync("bash", [join(SCRIPTS, "watch-node-release.sh")], {
    cwd: ROOT,
    env: env(bin, { REPO: "owner/name" }),
    encoding: "utf8",
  });
  assert.equal(out.status, 0, out.stderr);
  return calls();
}

test("the release watch leaves one priority label on the issue it updates", () => {
  const edit = watch(true).find((call) => call.startsWith("gh issue edit 7"));
  assert.ok(edit, "no `gh issue edit` call");
  // A release that is not a security release takes medium; high and a hand-set low go.
  assert.ok(edit.includes("--add-label priority: medium"), edit);
  assert.ok(edit.includes("--remove-label priority: high"), edit);
  assert.ok(edit.includes("--remove-label priority: low"), edit);
  assert.ok(!edit.includes("--remove-label priority: medium"), edit);
});

test("the release watch opens a new issue with one priority label", () => {
  const create = watch(false).find((call) => call.startsWith("gh issue create"));
  assert.ok(create, "no `gh issue create` call");
  assert.equal(create.match(/--label priority: /g)?.length, 1, create);
});

function testLinux(extra: Record<string, string>) {
  const { bin, calls } = standIns({ docker: 'case "$1" in run) cat > /dev/null;; esac' });
  const out = spawnSync("bash", [join(SCRIPTS, "test-linux.sh"), "--ref", "HEAD"], {
    cwd: ROOT,
    env: env(bin, extra),
    encoding: "utf8",
  });
  assert.equal(out.status, 0, out.stderr);
  return calls().find((call) => call.startsWith("docker run")) ?? "";
}

test("test:linux runs the image of .node-version by default", () => {
  assert.match(testLinux({}), new RegExp(` node:${PINNED.replaceAll(".", "\\.")} bash -c`));
});

test("test:linux runs the image PARDNER_LINUX_IMAGE names", () => {
  assert.match(testLinux({ PARDNER_LINUX_IMAGE: "node:99" }), / node:99 bash -c/);
});
