/**
 * The vectors inside JavaScriptCore, with CryptoKit behind the platform interface: `swift test` in
 * `app/` runs the vector files and the checks only Swift can make, on the joined script this file
 * builds into a temporary folder. The checks that need both engines stay here: a seal CryptoKit
 * makes opens on Node. Only a Mac with Xcode can do it.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import {
  epochCommitment,
  epochSealInfo,
  type LoggedEpoch,
  openEpochSeal,
} from "../../src/protocol/epochs.ts";
import { appScratch } from "../support/app-scratch.ts";
import { tempDirSync } from "../support/temp.ts";
import { assertRanAll } from "../support/xunit.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const APP = join(ROOT, "app");

function skipReason(): string | false {
  if (process.platform !== "darwin") return "JavaScriptCore with CryptoKit runs on macOS only";
  // The Command Line Tools alone have `swiftc` and not what `swift test` needs.
  const developer = spawnSync("xcode-select", ["-p"], { encoding: "utf8" });
  return /\.app\/Contents\/Developer/.test(developer.stdout) ? false : "no Xcode is selected";
}

test("every vector file passes in JavaScriptCore on CryptoKit", {
  skip: skipReason(),
  // The sum of the steps below, each with its own bound: the two joins 120 + 120 s, the build 480, the tests 960, the
  // vector tool's build 240, `--show-bin-path` 300 and the seal 30 s = 2 250 s, and the Node checks.
  timeout: 2_250_000,
}, (t) => {
  const folder = tempDirSync("pardner-jsc-");
  try {
    const script = join(folder, "protocol.js");
    execFileSync(
      process.execPath,
      [join(ROOT, ".github/scripts/join-protocol.mjs"), script, "vectors.js"],
      {
        cwd: ROOT,
        timeout: 120_000,
      },
    );
    // The package's own entry (AppLink, the genesis and recovery exports) for the controller's tests, which need no relay.
    const appScript = join(folder, "protocol-app.js");
    execFileSync(process.execPath, [join(ROOT, ".github/scripts/join-protocol.mjs"), appScript], {
      cwd: ROOT,
      timeout: 120_000,
    });
    // The build output stays in a temporary folder: none lands in the repository. Under the suite's runner it is the
    // run's own folder shared by the four app tests (one build instead of four), and two runs never share a build lock.
    const scratch = ["--scratch-path", appScratch(folder)];
    const swift = (args: string[], timeout: number, env?: NodeJS.ProcessEnv) =>
      spawnSync("swift", [...args, ...scratch], {
        cwd: APP,
        encoding: "utf8",
        // A build of the whole package from nothing prints megabytes of warnings: spawnSync kills a child past its 1 MiB default.
        maxBuffer: 64 * 1024 * 1024,
        timeout,
        // The test's own TMPDIR stays: SwiftPM's lock on the shared build is a file there (see appScratch).
        env: { ...process.env, ...env },
      });
    // The build has a budget of its own, so that a slow runner's build (43 to 168 s on CI, 2026-12-04) does not eat the
    // tests' budget (issue #230). Under the suite's runner the three relay tests share the build and its lock: this call can
    // wait for one that builds (52 s alone) and two that do not (10 to 40 s each), about 170 s at worst on a quiet
    // machine. 480 s leaves this wait the margin the other calls have, for a Mac that runs two suites at once.
    const buildStart = Date.now();
    const compiled = swift(["build", "--build-tests"], 480_000);
    const buildSeconds = ((Date.now() - buildStart) / 1000).toFixed(1);
    assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr);
    // RelayConnectionTests, FirstDeviceRelayTests and DevicesRelayTests need a relay: app-relay.test.ts, app-first-device.test.ts and app-devices.test.ts run them.
    const swiftStart = Date.now();
    // Each test runs in an `xctest` process of its own, `workers` at a time: 4 on a Mac of 5 cores or more (182 s of tests
    // on the Mac mini with a load of 5 to 6, against 599 s in series, 2026-12-05), one fewer than the cores below that (2 on
    // the hosted runner's 3). The xUnit file gives the count: a parallel run prints no "Executed N tests" line.
    const workers = Math.max(1, Math.min(4, availableParallelism() - 1));
    const xunit = join(folder, "xunit.xml");
    const tests = swift(
      [
        "test",
        "--skip-build",
        "--parallel",
        "--num-workers",
        String(workers),
        "--xunit-output",
        xunit,
        "--skip",
        "RelayConnectionTests",
        "--skip",
        "FirstDeviceRelayTests",
        "--skip",
        "DevicesRelayTests",
      ],
      // The app's tests took 284 s here (Mac mini M4, 2026-11-28) and passed 450 s on the macos-latest runner with the
      // message selection's offscreen bitmap tests (#194); the build was then inside this budget, and is now not. In series
      // that was 599 s; 4 workers take 182 s, after up to three relay runs of 40 s (120 s) that can hold the lock first.
      // The hosted runner has 3 cores, so 2 workers: 494 to 623 s in nine runs (2026-12-05), which 750 s covered by 127 s.
      960_000,
      {
        PARDNER_JOINED_SCRIPT: script,
        PARDNER_APP_SCRIPT: appScript,
      },
    );
    // Printed before any assert, so a failed or timed-out run reports its split too (issue #230). Nothing is asserted on it.
    t.diagnostic(
      `swift test: build ${buildSeconds} s, tests ${((Date.now() - swiftStart) / 1000).toFixed(1)} s, ${workers} workers on ${availableParallelism()} cores`,
    );
    assert.equal(tests.status, 0, tests.stdout + tests.stderr);
    // Never zero, and never fewer than the package defines: a run that executes nothing is no pass.
    // Every test file of every bundle counts, since the xUnit file's `tests` is the total over all of them.
    const testsDir = join(APP, "Tests");
    const defined = readdirSync(testsDir, { recursive: true, encoding: "utf8" })
      .filter(
        (file) =>
          file.endsWith(".swift") &&
          !file.endsWith("RelayConnectionTests.swift") &&
          !file.endsWith("FirstDeviceRelayTests.swift") &&
          !file.endsWith("DevicesRelayTests.swift"),
      )
      .reduce(
        (sum, file) =>
          sum + (readFileSync(join(testsDir, file), "utf8").match(/func test\w+\(/g) ?? []).length,
        0,
      );
    // The xUnit file counts every test of every bundle, a test that throws XCTSkip included (the copy test does on a runner whose
    // SwiftUI lacks the view it reads), and fails the run on a failure or an error.
    assertRanAll(readFileSync(xunit, "utf8"), defined);
    const built = swift(["build", "--product", "vector-tool"], 240_000);
    assert.equal(built.status, 0, built.stdout + built.stderr);
    // Behind the lock like every call here: the three relay runs that share the build (10 to 40 s each) can hold it
    // for about 120 s, which a bound of 60 s would not cover. A timeout leaves no path and a failure with no reason, hence the status.
    const binPath = swift(["build", "--show-bin-path"], 300_000);
    assert.equal(binPath.status, 0, binPath.stdout + binPath.stderr);
    const program = join(binPath.stdout.trim(), "vector-tool");
    // The other direction: a seal CryptoKit makes, under the package's `info`, opens on Node. The
    // vector files hold the first: seals Node made, which the run above opened in JavaScriptCore.
    const node = createNodePlatform();
    const made = node.makeKeyPair("receiver", "receive");
    assert.ok(made.ok);
    const [channel, recipient] = [node.random(32), node.random(32)];
    const epochKey = node.random(32);
    const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
    const info = epochSealInfo(channel, undefined, recipient);
    const sealed = spawnSync(program, ["seal", hex(made.value), hex(info), hex(epochKey)], {
      encoding: "utf8",
      timeout: 30_000,
    });
    assert.equal(sealed.status, 0, sealed.stderr);
    const [enc, box] = sealed.stdout
      .trim()
      .split(" ")
      .map((h) => Uint8Array.from(Buffer.from(h, "hex")));
    const epoch = {
      id: node.random(32),
      entry: {
        channel,
        seq: 0,
        seals: [{ recipient, enc, sealed: box }],
        commitment: epochCommitment(node, channel, undefined, epochKey),
      },
    } as unknown as LoggedEpoch;
    const opened = openEpochSeal(node, "receiver", epoch, recipient);
    assert.ok(opened.ok);
    assert.deepEqual(opened.value, epochKey);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
