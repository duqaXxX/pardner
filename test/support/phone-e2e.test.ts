/**
 * The simulator's flags of `test/support/phone-e2e.ts`: `--start-simulator` makes one and asks for its boot, and
 * `--simulator` takes it in a later run. The script runs with a stand-in `xcrun` and `xcodebuild`: no simulator is
 * made and nothing is built.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { until } from "../relay/bot-rig.ts";
import { standIns } from "./stand-ins.ts";
import { tempDirSync } from "./temp.ts";

const SCRIPT = join(import.meta.dirname, "phone-e2e.ts");

const runtime = (version: string) => ({
  identifier: `runtime-${version}`,
  version,
  platform: "iOS",
  isAvailable: true,
  supportedDeviceTypes: [{ identifier: "type-phone", name: "iPhone 99", productFamily: "iPhone" }],
});

/** `FAKE_FAIL` and `FAKE_HANG` name a part of the arguments of the call that fails or does not end. */
const FAIL_OR_HANG = `if [ -n "$FAKE_HANG" ]; then
  case "$*" in *"$FAKE_HANG"*) exec sleep 60 ;; esac
fi
if [ -n "$FAKE_FAIL" ]; then
  case "$*" in *"$FAKE_FAIL"*) exit 1 ;; esac
fi`;

const XCRUN = `case "$*" in
  "simctl list --json runtimes") cat "$(dirname "$0")/runtimes.json" ;;
  "simctl create "*) echo FAKE-NEW ;;
esac
${FAIL_OR_HANG}`;

/** The app's resources are not built: the run's own build of the pages writes into the checkout. */
const NO_RESOURCES = `import { registerHooks } from "node:module";
registerHooks({
  resolve: (specifier, context, next) =>
    specifier.endsWith("ios/build-resources.ts")
      ? { url: "data:text/javascript,export async function buildResources() {}", shortCircuit: true }
      : next(specifier, context),
});
`;

/** Starts the script with `args`; `calls` reads what it has asked of the two tools so far. */
function start(args: string[], env: Record<string, string> = {}) {
  const tools = standIns({ xcrun: XCRUN, xcodebuild: FAIL_OR_HANG });
  writeFileSync(
    join(tools.bin, "runtimes.json"),
    JSON.stringify({ runtimes: [runtime("99.2"), runtime("99.1")] }),
  );
  writeFileSync(join(tools.bin, "no-resources.mjs"), NO_RESOURCES);
  const inherited = { ...process.env };
  delete inherited.PARDNER_TEST_FAILURES;
  const child = spawn(
    process.execPath,
    ["--import", join(tools.bin, "no-resources.mjs"), SCRIPT, ...args],
    {
      env: { ...inherited, PATH: `${tools.bin}${delimiter}${process.env.PATH}`, ...env },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 60_000,
      killSignal: "SIGKILL",
    },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  /** `xcrun`'s calls by their arguments, and `xcodebuild`'s by its action. */
  const calls = (): string[] =>
    tools.calls().map((call) => call.replace(/^xcrun |(?<=^xcodebuild \S+) .*/, ""));
  const done = new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
  return { child, calls, done };
}

/** Waits until the script has made a call that holds `part`. */
const called = (run: ReturnType<typeof start>, part: string): Promise<void> =>
  until(() => run.calls().some((call) => call.includes(part)), `a call of ${part}`);

const LIST = "simctl list --json runtimes";
const CREATE = "simctl create pardner-e2e type-phone runtime-99.2";
/** What a run does to the simulator `udid` before it starts the test. */
const readied = (udid: string) => [
  `simctl bootstatus ${udid} -b`,
  `simctl spawn ${udid} defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true`,
  `simctl spawn ${udid} defaults write com.apple.Preferences DidShowContinuousPathIntroduction -bool true`,
  `simctl spawn ${udid} defaults write -g KeyboardAutocorrection -bool false`,
  `simctl spawn ${udid} defaults write -g KeyboardAutocapitalization -bool false`,
];
/** The last of them, made to fail so that the run ends before it starts a relay and a bot. */
const LAST_DEFAULT = "KeyboardAutocapitalization";

test("--start-simulator makes a simulator of the newest runtime, asks for its boot and prints it alone", async () => {
  const run = start(["--newest", "--start-simulator"]);
  const { code, stdout, stderr } = await run.done;
  assert.equal(code, 0, stderr);
  assert.equal(stdout, "FAKE-NEW\n");
  // Nothing is built, waited for or deleted: the simulator is the later run's.
  assert.deepEqual(run.calls(), [LIST, CREATE, "simctl boot FAKE-NEW"]);
});

test("--start-simulator deletes its simulator when the boot is refused, and prints nothing", async () => {
  const run = start(["--newest", "--start-simulator"], { FAKE_FAIL: "simctl boot " });
  const { code, stdout } = await run.done;
  assert.equal(code, 1);
  assert.equal(stdout, "");
  assert.deepEqual(run.calls(), [LIST, CREATE, "simctl boot FAKE-NEW", "simctl delete FAKE-NEW"]);
});

test("a stop of --start-simulator deletes the simulator it made", async () => {
  const run = start(["--newest", "--start-simulator"], { FAKE_HANG: "simctl boot " });
  await called(run, "simctl boot FAKE-NEW");
  run.child.kill("SIGTERM");
  const { code, stdout } = await run.done;
  assert.equal(code, 130);
  assert.equal(stdout, "");
  assert.equal(run.calls().at(-1), "simctl delete FAKE-NEW");
});

test("--simulator takes the simulator given, readies it as its own and deletes it", async () => {
  const args = ["--newest", "--simulator", "FAKE-GIVEN", "--derived"];
  const run = start([...args, tempDirSync("pardner-test-e2e-derived-")], {
    FAKE_FAIL: LAST_DEFAULT,
  });
  const { code } = await run.done;
  assert.equal(code, 1);
  assert.deepEqual(run.calls(), [
    LIST,
    "xcodebuild build-for-testing",
    ...readied("FAKE-GIVEN"),
    "simctl delete FAKE-GIVEN",
  ]);
});

test("without --simulator a run makes its own", async () => {
  const run = start(["--newest", "--derived", tempDirSync("pardner-test-e2e-derived-")], {
    FAKE_FAIL: LAST_DEFAULT,
  });
  await run.done;
  assert.deepEqual(run.calls(), [
    LIST,
    "xcodebuild build-for-testing",
    CREATE,
    ...readied("FAKE-NEW"),
    "simctl delete FAKE-NEW",
  ]);
});

test("a stop of a run deletes the simulator it was given", async () => {
  const run = start(
    [
      "--newest",
      "--simulator",
      "FAKE-GIVEN",
      "--derived",
      tempDirSync("pardner-test-e2e-derived-"),
    ],
    { FAKE_HANG: "bootstatus" },
  );
  await called(run, "bootstatus FAKE-GIVEN");
  run.child.kill("SIGTERM");
  assert.equal((await run.done).code, 130);
  assert.equal(run.calls().at(-1), "simctl delete FAKE-GIVEN");
});

/** The steps before the boot, each made to fail, and the calls a run given a simulator has made by its end. */
const BEFORE_THE_BOOT: Record<string, [fails: string, calls: string[]]> = {
  "the list of runtimes": ["simctl list", [LIST]],
  "the build": ["build-for-testing", [LIST, "xcodebuild build-for-testing"]],
};

for (const [what, [fails, calls]] of Object.entries(BEFORE_THE_BOOT)) {
  test(`a failure of ${what} deletes the simulator given`, async () => {
    const args = ["--newest", "--simulator", "FAKE-GIVEN", "--derived"];
    const run = start([...args, tempDirSync("pardner-test-e2e-derived-")], { FAKE_FAIL: fails });
    const { code } = await run.done;
    assert.equal(code, 1);
    assert.deepEqual(run.calls(), [...calls, "simctl delete FAKE-GIVEN"]);
  });
}

test("a stop during the build deletes the simulator given", async () => {
  const run = start(
    [
      "--newest",
      "--simulator",
      "FAKE-GIVEN",
      "--derived",
      tempDirSync("pardner-test-e2e-derived-"),
    ],
    { FAKE_HANG: "build-for-testing" },
  );
  await called(run, "build-for-testing");
  run.child.kill("SIGTERM");
  assert.equal((await run.done).code, 130);
  assert.equal(run.calls().at(-1), "simctl delete FAKE-GIVEN");
});

const REFUSED: Record<string, [args: string[], says: RegExp]> = {
  "--start-simulator without --newest": [["--start-simulator"], /--newest/],
  "--simulator without --newest": [["--simulator", "FAKE-GIVEN"], /--newest/],
  "an empty --simulator": [["--newest", "--simulator", ""], /--simulator names no simulator/],
  "both flags": [
    ["--newest", "--start-simulator", "--simulator", "FAKE-GIVEN"],
    /--start-simulator.*--simulator/,
  ],
};

for (const [what, [args, says]] of Object.entries(REFUSED)) {
  test(`${what} ends the run before anything is made`, async () => {
    const run = start(args);
    const { code, stdout, stderr } = await run.done;
    assert.equal(code, 1);
    assert.equal(stdout, "");
    assert.match(stderr, says);
    assert.deepEqual(run.calls(), []);
  });
}
