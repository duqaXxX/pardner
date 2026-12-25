import assert from "node:assert/strict";
import { test } from "node:test";
import { gitEnv } from "./git-layouts.ts";

test("a spawned git sees none of the caller's GIT_ variables nor the Mac's git config", (t) => {
  // A hook hands every git `GIT_DIR`, and `git -c` leaves `GIT_CONFIG_PARAMETERS` for its children.
  const outer = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_CONFIG_PARAMETERS"];
  const earlier = outer.map((name) => [name, process.env[name]] as const);
  for (const name of outer) process.env[name] = "outer";
  t.after(() => {
    for (const [name, value] of earlier) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  const env = gitEnv();
  assert.deepEqual(
    outer.filter((name) => name in env),
    [],
  );
  assert.equal(env.GIT_CONFIG_GLOBAL, "/dev/null");
  assert.equal(env.GIT_CONFIG_SYSTEM, "/dev/null");
  assert.equal(env.GIT_AUTHOR_NAME, "alice");
  assert.equal(env.GIT_COMMITTER_NAME, "alice");
  assert.equal(env.GIT_AUTHOR_EMAIL, env.GIT_COMMITTER_EMAIL);
  assert.equal(env.PATH, process.env.PATH);
});

test("what the caller passes is applied last", () => {
  const env = gitEnv({ GIT_INDEX_FILE: "index", GIT_AUTHOR_NAME: "bob" });
  assert.equal(env.GIT_INDEX_FILE, "index");
  assert.equal(env.GIT_AUTHOR_NAME, "bob");
});
