/**
 * How a session's shell commands get a thread's variables: the script `CLAUDE_ENV_FILE` names,
 * run here by a real shell, and the overlay of the session's settings. The settings files are read
 * through a fake `resolveSettings` shaped on `ResolvedSettings` of `sdk.d.ts` (0.3.356).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { ResolveSettings } from "../../../src/agent/claude/advisor.ts";
import { claudeAgent } from "../../../src/agent/claude/module.ts";
import { shellSettings } from "../../../src/agent/claude/shell-variables.ts";
import type { ShellVariables } from "../../../src/agent/seam.ts";
import { tempDirSync } from "../../support/temp.ts";

/** A folder, the variables of a thread whose script goes in it, and what was logged. */
function rig(t: TestContext) {
  const root = tempDirSync("pardner-test-env-");
  const folder = join(root, "project");
  mkdirSync(folder);
  const variables: ShellVariables = {
    values: { GIT_TRACE2_EVENT: "af_unix:stream:/tmp/it's here/a.sock", GIT_TRACE2_DST_DEBUG: "0" },
    socket: "/tmp/it's here/a.sock",
    script: join(root, "thread.sh"),
  };
  const logged: string[] = [];
  t.mock.method(process.stderr, "write", (text: string) => logged.push(String(text)) > 0);
  return { root, folder, variables, logged: () => logged.join("") };
}

/** Settings files whose merged `env` is `env`, with `managed` set by the machine's policy. */
const settings =
  (env: Record<string, string>, managed?: Record<string, string>): ResolveSettings =>
  async () => ({
    effective: { env: { ...env, ...managed } },
    sources: [
      { source: "user", settings: { env } },
      ...(managed === undefined
        ? []
        : [{ source: "managed" as const, settings: { env: managed } }]),
    ],
  });

/** What a shell sees after the script; with `stops`, one that ends at its first failure. */
const seen = (script: string, names: readonly string[], cwd: string, stops = true): string =>
  execFileSync(
    "/bin/sh",
    [
      stops ? "-ec" : "-c",
      `. "$0"; printf '%s|' ${names.map((name) => `"$${name}"`).join(" ")}`,
      script,
    ],
    { cwd, env: { PATH: process.env.PATH }, encoding: "utf8" },
  );

const sourced = (path: string, name: string) => {
  writeFileSync(path, `export FROM=${name}\nfalse\n`);
  return path;
};

const run = (
  made: ReturnType<typeof rig>,
  resolve: ResolveSettings,
  env: Record<string, string> = {},
) => shellSettings(made.folder, ["user", "project", "local"], made.variables, env, resolve);

test("the overlay names the thread's script and lets the sandbox reach its socket", async (t) => {
  const made = rig(t);
  assert.deepEqual(await run(made, settings({})), {
    env: { CLAUDE_ENV_FILE: made.variables.script },
    sandbox: { network: { allowUnixSockets: [made.variables.socket] } },
  });
  assert.equal(statSync(made.variables.script).mode & 0o777, 0o600);
  assert.equal(
    seen(made.variables.script, ["GIT_TRACE2_EVENT", "GIT_TRACE2_DST_DEBUG"], made.folder),
    "af_unix:stream:/tmp/it's here/a.sock|0|",
  );
  assert.equal(made.logged(), "");
});

test("the module names the variable the overlay sets, so that the daemon drops an inherited one", async (t) => {
  const made = rig(t);
  const overlay = await run(made, settings({}));
  assert.deepEqual(Object.keys(overlay?.env ?? {}), [claudeAgent().scriptVariable]);
});

test("the script runs the owner's own file first, the settings' over the inherited one", async (t) => {
  const made = rig(t);
  const theirs = sourced(join(made.root, "user's file é.sh"), "settings");
  const inherited = sourced(join(made.root, "inherited.sh"), "inherited");
  await run(made, settings({ CLAUDE_ENV_FILE: theirs }), { CLAUDE_ENV_FILE: inherited });
  // The owner's file ends with a failure of its own: the variables are exported all the same.
  assert.equal(
    seen(made.variables.script, ["FROM", "GIT_TRACE2_DST_DEBUG"], made.folder, false),
    "settings|0|",
  );
  await run(made, settings({}), { CLAUDE_ENV_FILE: inherited });
  assert.equal(seen(made.variables.script, ["FROM"], made.folder, false), "inherited|");
  // A relative path is one of the session's folder.
  sourced(join(made.folder, "here.sh"), "folder");
  await run(made, settings({ CLAUDE_ENV_FILE: "here.sh" }));
  assert.equal(seen(made.variables.script, ["FROM"], made.root, false), "folder|");
});

test("a file that is not there, or that is the script itself, is not run", async (t) => {
  const made = rig(t);
  for (const name of [join(made.root, "gone.sh"), made.variables.script]) {
    await run(made, settings({ CLAUDE_ENV_FILE: name }));
    assert.equal(seen(made.variables.script, ["GIT_TRACE2_DST_DEBUG"], made.folder), "0|", name);
  }
  assert.ok(!readFileSync(made.variables.script, "utf8").includes(`. '${made.variables.script}'`));
});

test("a managed setting that names its own file is logged: it wins over the overlay", async (t) => {
  const made = rig(t);
  const found = await run(made, settings({}, { CLAUDE_ENV_FILE: "/etc/managed.sh" }));
  assert.ok(found !== null);
  assert.match(made.logged(), /commits will not be seen/);
});

test("settings that cannot be read, or a script that cannot be written, mark nothing", async (t) => {
  const made = rig(t);
  const failed = await run(made, async () => {
    throw new Error("secret detail");
  });
  assert.equal(failed, null);
  assert.equal(existsSync(made.variables.script), false);
  const unwritable = { ...made.variables, script: join(made.root, "missing", "thread.sh") };
  assert.equal(await shellSettings(made.folder, ["user"], unwritable, {}, settings({})), null);
  assert.match(made.logged(), /commits will not be seen/);
  assert.ok(!made.logged().includes("secret detail"));
});
