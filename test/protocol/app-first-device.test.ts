/**
 * The app's first device against a real relay (device pairing design 3.5): a relay on a fresh `init` directory gives its port,
 * key and enrolment secret to the Swift `FirstDeviceRelayTests`, which set up the device through `PairingController`, reach
 * `paired` and restart. Only a Mac with Xcode can run it.
 */

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { appScratch } from "../support/app-scratch.ts";
import { RelayProcess } from "../support/scripted-device/relay-process.ts";
import { tempDirSync } from "../support/temp.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const APP = join(ROOT, "app");

function skipReason(): string | false {
  if (process.platform !== "darwin")
    return "Network.framework and JavaScriptCore run on macOS only";
  const developer = spawnSync("xcode-select", ["-p"], { encoding: "utf8" });
  return /\.app\/Contents\/Developer/.test(developer.stdout) ? false : "no Xcode is selected";
}

test("the app enrols on a fresh relay with its secret, reaches paired, restarts and stays paired", {
  skip: skipReason(),
  timeout: 1_000_000, // the sum of the steps below: the join 120 s, `swift test` 840 s and the Node checks 10 s
}, async () => {
  const folder = tempDirSync("pardner-app-first-device-");
  const relay = new RelayProcess();
  try {
    const script = join(folder, "protocol-app.js");
    execFileSync(process.execPath, [join(ROOT, ".github/scripts/join-protocol.mjs"), script], {
      cwd: ROOT,
      timeout: 120_000,
    });
    const target = await relay.open();
    const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
    if (!target.secret) throw new Error("the fresh relay gave no enrolment secret");
    const swift = spawnSync(
      "swift",
      ["test", "--filter", "FirstDeviceRelayTests", "--scratch-path", appScratch(folder)],
      {
        cwd: APP,
        encoding: "utf8",
        // A build of the whole package from nothing prints megabytes of warnings: spawnSync kills a child past its 1 MiB default.
        maxBuffer: 64 * 1024 * 1024,
        // Behind the lock, in any order, of the build (52 s alone), the main run of the JavaScriptCore test (182 s) and two other
        // relay runs (10 to 40 s each): about 315 s at worst, then this run. 840 s covers a main run three times slower, and stays under
        // the 15 minutes after which the relay cuts an idle connection (`activeIdleMs`).
        timeout: 840_000,
        env: {
          ...process.env,
          PARDNER_APP_SCRIPT: script,
          PARDNER_RELAY_PORT: String(target.port),
          PARDNER_RELAY_PIN: hex(target.relay),
          PARDNER_ENROL_SECRET: hex(target.secret),
        },
      },
    );
    if (swift.status !== 0)
      throw new Error(
        `swift test ended with ${swift.signal ?? swift.status}:\n${swift.stdout}\n${swift.stderr}`,
      );
    // A run that executes nothing is no pass: the filter can match no test and still exit 0.
    const defined = (
      readFileSync(join(APP, "Tests", "VectorTests", "FirstDeviceRelayTests.swift"), "utf8").match(
        /func test\w+\(/g,
      ) ?? []
    ).length;
    const executed = [
      ...(swift.stdout + swift.stderr).matchAll(
        /Test Suite '(?:All|Selected) tests' passed[^\n]*\n\s*Executed (\d+) tests?, with (?:\d+ tests? skipped and )?0 failures/g,
      ),
    ].reduce((sum, m) => sum + Number(m[1]), 0);
    assert.ok(defined > 0 && executed >= defined, `executed ${executed} of ${defined} tests`);
  } finally {
    await relay.close();
  }
});
