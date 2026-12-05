import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { appScratch } from "./app-scratch.ts";

/** Runs `body` with the two variables the helper reads set as given (undefined removes one), then restores them. */
function withEnv(shared: string | undefined, tmpdir: string | undefined, body: () => void) {
  const before = { shared: process.env.PARDNER_APP_BUILD, tmpdir: process.env.TMPDIR };
  const set = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  try {
    set("PARDNER_APP_BUILD", shared);
    set("TMPDIR", tmpdir);
    body();
  } finally {
    set("PARDNER_APP_BUILD", before.shared);
    set("TMPDIR", before.tmpdir);
  }
}

test("with no shared folder, a test builds in its own", () => {
  withEnv(undefined, "/tmp/pt-abc123", () => {
    assert.equal(appScratch("/tmp/pt-abc123/pardner-x"), join("/tmp/pt-abc123/pardner-x", "build"));
  });
});

test("a shared folder inside the process's TMPDIR is used", () => {
  withEnv("/tmp/pt-abc123/app-build", "/tmp/pt-abc123", () => {
    assert.equal(appScratch("/tmp/pt-abc123/pardner-x"), "/tmp/pt-abc123/app-build");
  });
});

test("a shared folder outside the process's TMPDIR is not used: its lock would be elsewhere", () => {
  withEnv("/tmp/pt-other/app-build", "/tmp/pt-abc123", () => {
    assert.equal(appScratch("/tmp/pt-abc123/pardner-x"), join("/tmp/pt-abc123/pardner-x", "build"));
  });
});

test("a shared folder with no TMPDIR to hold its lock is not used", () => {
  withEnv("/tmp/pt-abc123/app-build", undefined, () => {
    assert.equal(appScratch("/tmp/pardner-x"), join("/tmp/pardner-x", "build"));
  });
});

test("an empty shared folder is not used", () => {
  withEnv("", "/tmp/pt-abc123", () => {
    assert.equal(appScratch("/tmp/pt-abc123/pardner-x"), join("/tmp/pt-abc123/pardner-x", "build"));
  });
});
