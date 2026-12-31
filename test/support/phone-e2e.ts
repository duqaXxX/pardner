/**
 * The iPhone app's end to end run (iPhone app design, section 8): the XCUITest of `ios/UITests` in
 * a simulator, against a real relay on this Mac, the daemon with the plain agent (no Claude, no
 * token) and a Mac's link as the owner's other device, which adds the phone.
 *
 *   node test/support/phone-e2e.ts [--derived <folder>] [--newest]
 *   node test/support/phone-e2e.ts --newest --start-simulator
 *   node test/support/phone-e2e.ts --newest [--derived <folder>] --simulator <identifier>
 *
 * It runs on the oldest iOS runtime installed that the app supports and, when it differs, the
 * newest, or with `--newest` on the newest alone, each in a simulator it makes and deletes. The test asks this process for what happens off
 * the phone, at the address in `PARDNER_E2E`. Exit 0 when the test reached its last step and passed
 * on each runtime, and what the run started was ended. Run it under `timeout -k 10 1500`. With
 * `PARDNER_TEST_FAILURES` set, each runtime's result bundle is left in that folder.
 *
 * With `--start-simulator` it only makes a simulator of the newest runtime, asks for its boot and prints its
 * identifier alone on stdout, and then exits 0 with no test run. `--simulator` takes that one in a later run, which
 * deletes it however it ends: CI boots it while the app builds, since a new simulator's first boot takes minutes.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { DevicesState, Events } from "../../app/host-interface.ts";
import { buildResources } from "../../ios/build-resources.ts";
import { enterByText } from "../../src/chat/relay/enter.ts";
import { entryCodeText } from "../../src/protocol/symbols.ts";
import { daemon, until, world } from "../relay/bot-rig.ts";
import { resultBundle } from "./failures.ts";
import { macLink } from "./mac-link.ts";
import { RelayProcess } from "./scripted-device/relay-process.ts";
import { tempDirSync } from "./temp.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const PROJECT = join(ROOT, "ios", "Pardner.xcodeproj");
const CHANNEL = "general";
/** What the agent does with each prompt the test sends, in order. */
const TURNS = [{ ask: "ls -la", reply: "I listed the folder." }, "hold"];

/** The processes running, which a stop ends. */
const running = new Set<ReturnType<typeof spawn>>();
/** The simulator this run owns, made or given: a stop or the run's end deletes it. */
let simulator: string | undefined;
/** The `simctl create` under way, which a stop waits for. */
let creating: Promise<string> | undefined;

/** A step of an end that failed: said, and the run fails. The steps after it still run, and an error before it stays. */
function report(error: Error) {
  console.error(error.message);
  process.exitCode = 1;
}

/**
 * Runs `command` to its end within `seconds`; its output is returned, or shown with `show`. A `detached` one is in a
 * process group of its own, which a signal sent to this process's group does not reach.
 */
function run(
  command: string,
  args: string[],
  seconds: number,
  { show = false, detached = false } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["ignore", show ? "inherit" : "pipe", "inherit"],
      detached,
    });
    running.add(child);
    let out = "";
    child.stdout?.on("data", (chunk) => {
      out += chunk;
    });
    const limit = setTimeout(() => child.kill("SIGKILL"), seconds * 1000);
    child.once("error", reject);
    child.once("close", (code, signal) => {
      clearTimeout(limit);
      running.delete(child);
      if (code === 0) resolve(out);
      else reject(new Error(`${command} ${args[0]} ended with ${signal ?? code}`));
    });
  });
}
const simctl = (seconds: number, ...args: string[]) => run("xcrun", ["simctl", ...args], seconds);

interface Runtime {
  identifier: string;
  version: string;
  platform: string;
  isAvailable: boolean;
  supportedDeviceTypes: { identifier: string; name: string; productFamily: string }[];
}

/** The oldest iOS the app runs on. */
function deploymentTarget(): string {
  const project = readFileSync(join(PROJECT, "project.pbxproj"), "utf8");
  const target = /IPHONEOS_DEPLOYMENT_TARGET = ([\d.]+);/.exec(project)?.[1];
  assert.ok(target, "the project names no IPHONEOS_DEPLOYMENT_TARGET");
  return target;
}

/** The oldest and the newest of the installed iOS runtimes the app runs on. */
async function runtimes(): Promise<Runtime[]> {
  const target = deploymentTarget();
  const list = JSON.parse(await simctl(120, "list", "--json", "runtimes")) as {
    runtimes: Runtime[];
  };
  const compare = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });
  const usable = list.runtimes
    .filter((r) => r.platform === "iOS" && r.isAvailable && compare(r.version, target) >= 0)
    .sort((a, b) => compare(a.version, b.version));
  const oldest = usable[0];
  const newest = usable.at(-1);
  if (!oldest || !newest) throw new Error(`no simulator runtime of iOS ${target} or later`);
  return oldest === newest ? [oldest] : [oldest, newest];
}

/** A simulator of its own on `runtime`, not booted; `say` takes the line that names it. */
async function create(runtime: Runtime, say: (line: string) => void): Promise<string> {
  const type =
    runtime.supportedDeviceTypes.find((d) => /^iPhone \d+$/.test(d.name)) ??
    runtime.supportedDeviceTypes.find((d) => d.productFamily === "iPhone");
  assert.ok(type, `no iPhone for iOS ${runtime.version}`);
  // A create cut short still makes its simulator, which nothing would then name: it is detached, and a stop waits for it.
  creating = run(
    "xcrun",
    ["simctl", "create", "pardner-e2e", type.identifier, runtime.identifier],
    120,
    { detached: true },
  );
  const udid = (await creating).trim();
  simulator = udid;
  say(`simulator: ${type.name}, iOS ${runtime.version}, ${udid}`);
  return udid;
}

/** Makes a simulator on `runtime`, asks for its boot and prints its identifier, which stdout holds alone. */
async function startSimulator(runtime: Runtime): Promise<void> {
  const udid = await create(runtime, console.error);
  // It answers in seconds, and the boot goes on.
  await simctl(120, "boot", udid);
  console.log(udid);
  // The later run's from here.
  simulator = undefined;
}

/**
 * The simulator `given`, or one made on `runtime`: booted, with the keyboard's introduction and
 * corrections off.
 */
async function boot(runtime: Runtime, given?: string): Promise<string> {
  const udid = given ?? (await create(runtime, console.log));
  if (given !== undefined) console.log(`simulator: iOS ${runtime.version}, ${given}`);
  // The first boot of a new simulator takes minutes on a hosted runner.
  await simctl(600, "bootstatus", udid, "-b");
  // The keyboard's own preferences, which no document names: its introduction would cover the keys,
  // and a correction would rewrite what the test types.
  for (const [domain, key] of [
    ["com.apple.keyboard.preferences", "DidShowContinuousPathIntroduction"],
    ["com.apple.Preferences", "DidShowContinuousPathIntroduction"],
  ] as const)
    await simctl(60, "spawn", udid, "defaults", "write", domain, key, "-bool", "true");
  for (const key of ["KeyboardAutocorrection", "KeyboardAutocapitalization"])
    await simctl(60, "spawn", udid, "defaults", "write", "-g", key, "-bool", "false");
  return udid;
}

/** Deletes the simulator, booted or not. */
async function remove(udid: string) {
  await simctl(120, "delete", udid);
  simulator = undefined;
}

/**
 * The relay, the other device and the bot, with the channel the bot is bound in, and what the test
 * asks of them.
 */
async function startWorld() {
  const relay = new RelayProcess();
  const mac = macLink("Mac");
  let bot: ReturnType<typeof daemon> | undefined;
  const stop = async () => {
    await mac.pairing.stop();
    await bot?.kill("SIGINT");
    await relay.close();
  };
  let done = false;
  try {
    const target = await relay.open();
    // By its number: in the simulator `localhost` also gives `::1`, which the relay does not listen on.
    await mac.setUp(`127.0.0.1:${target.port}`, target);

    /** `Add` for the device that shows `code`, then until the Mac lists `devices` devices; returns its name. */
    const add = async (code: string, devices: number) => {
      const name = await mac.add(code);
      await mac.wait(() => {
        const list: DevicesState = mac.list();
        return list.rows.length === devices && !list.pendingEntry;
      }, "the device was not added");
      return name;
    };

    // The bot: entered by the Mac's text in a folder of its own, as `pardner setup` leaves it.
    const config = tempDirSync("pardner-test-e2e-bot-");
    const entry = enterByText({
      directory: config,
      text: await mac.openEntry(),
      name: "helper",
      changed: () => {},
    });
    assert.ok("done" in entry, JSON.stringify(entry));
    await until(() => entry.view().code !== undefined, "the bot has no code");
    await add(entryCodeText(entry.view().code as Uint8Array<ArrayBuffer>), 2);
    await until(() => entry.view().asking, "the bot was not told added");
    entry.yes();
    await entry.done;
    const botId = mac.list().rows.find((row) => row.kind === "bot")?.id;
    assert.ok(botId, "the Mac lists no bot");

    const made = await mac.table["channels:create"]({ name: CHANNEL }, 1);
    assert.ok(made.is === "created", JSON.stringify(made));
    const channel = made.channel;
    const say = async (text: string) => {
      const message = { is: "text" as const, channel, text, files: [] };
      assert.equal((await mac.table["channels:send"]({ message }, 1)).is, "queued", text);
    };

    const home = world({ dir: config, port: target.port });
    const folder = home.folder("work");
    bot = daemon({ dir: config }, home, TURNS);
    const served = bot;
    await mac.wait(
      () =>
        mac.said.some(
          (m) =>
            m.is === "event" &&
            m.event === "link:present" &&
            (m.payload as Events["link:present"])?.includes(botId),
        ),
      "the bot did not come",
    );
    const message = {
      is: "prompt" as const,
      channel,
      bot: botId,
      text: `/bind ${folder}`,
      control: true,
      files: [],
    };
    assert.equal((await mac.table["channels:send"]({ message }, 1)).is, "queued");
    await mac.wait(
      () => mac.read("Bound this channel to"),
      `the bot did not bind: ${served.err()}`,
    );
    await say("hello from the Mac");

    const commands: Record<string, (body: Record<string, unknown>) => Promise<object>> = {
      /** The text the phone pastes. */
      entry: async () => ({ text: await mac.openEntry(), channel: CHANNEL }),
      add: async ({ code }) => ({ name: await add(code as string, 3) }),
      say: async ({ text }) => {
        await say(text as string);
        return {};
      },
      /** Waits for the Mac to read `text`: what the phone wrote came through the relay. */
      heard: async ({ text }) => {
        await mac.wait(() => mac.read(text as string), `the Mac did not read ${text}`);
        return {};
      },
      /** Waits until `held` turns of the agent are held. */
      held: async ({ held }) => {
        await until(
          () => served.count("held") === Number(held),
          `${held} turns held: ${served.err()}`,
        );
        return {};
      },
      /** The test's last step. */
      done: async () => {
        done = true;
        return {};
      },
    };
    return { commands, stop, done: () => done };
  } catch (error) {
    await stop().catch(report);
    throw error;
  }
}

/** The commands of the world at `http://127.0.0.1:<port>/<command>`, a JSON body in and out. */
async function serve(commands: Awaited<ReturnType<typeof startWorld>>["commands"]) {
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => {
      text += chunk;
    });
    request.on("end", () => {
      const name = (request.url ?? "").slice(1);
      const answer = (status: number, body: object) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(body));
      };
      const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
      if (!command) return answer(404, { error: `no command ${name}` });
      Promise.resolve()
        .then(() => command(JSON.parse(text || "{}")))
        .then(
          (body) => answer(200, body),
          (error: Error) => {
            console.error(`${name}: ${error.message}`);
            answer(500, { error: error.message });
          },
        );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      derived: { type: "string" },
      newest: { type: "boolean" },
      "start-simulator": { type: "boolean" },
      simulator: { type: "string" },
    },
  });
  const starts = values["start-simulator"] === true;
  const given = values.simulator;
  // The two calls of the script share one simulator, so they are of one runtime.
  if ((starts || given !== undefined) && !values.newest)
    throw new Error("--start-simulator and --simulator need --newest");
  // An empty one is a step whose output never arrived: not a run that makes its own.
  if (given === "") throw new Error("--simulator names no simulator");
  if (starts && given !== undefined)
    throw new Error("--start-simulator makes a simulator and --simulator takes one: give one");
  // The one given is this run's from here, before anything that can fail or be stopped.
  simulator = given;
  const derived = resolve(values.derived ?? tempDirSync("pardner-test-e2e-derived-"));
  // As `ios/build.sh`: the build tool writes each source's path relative to the current folder, into the app.
  process.chdir(ROOT);
  const { version } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    version: string;
  };
  const installed = await runtimes();
  const on = values.newest ? installed.slice(-1) : installed;
  if (starts) {
    for (const runtime of on) await startSimulator(runtime);
    return;
  }
  await buildResources();
  const xcodebuild = [
    "-project",
    PROJECT,
    "-scheme",
    "PardnerUITests",
    "-derivedDataPath",
    derived,
  ];
  await run(
    "xcodebuild",
    [
      "build-for-testing",
      ...xcodebuild,
      "-destination",
      "generic/platform=iOS Simulator",
      // As `ios/build.sh`: the bot refuses an app older than it needs.
      `MARKETING_VERSION=${version}`,
      // As CodeQL's build: a generic destination would also build for Intel.
      "ARCHS=arm64",
      "CODE_SIGNING_ALLOWED=NO",
      "-quiet",
    ],
    900,
    { show: true },
  );
  for (const runtime of on) {
    const udid = await boot(runtime, given);
    let started: Awaited<ReturnType<typeof startWorld>> | undefined;
    let server: Awaited<ReturnType<typeof serve>> | undefined;
    const end = async () => {
      server?.close();
      await started?.stop().catch(report);
      await remove(udid).catch(report);
    };
    try {
      started = await startWorld();
      server = await serve(started.commands);
      process.env.TEST_RUNNER_PARDNER_E2E = server.url;
      await run(
        "xcodebuild",
        [
          "test-without-building",
          ...xcodebuild,
          "-destination",
          `platform=iOS Simulator,id=${udid}`,
          "-parallel-testing-enabled",
          "NO",
          "-test-timeouts-enabled",
          "YES",
          "-maximum-test-execution-time-allowance",
          "600",
          ...resultBundle(`iOS-${runtime.version}`),
        ],
        900,
        { show: true },
      );
      // `xcodebuild` also ends well when no test ran.
      assert.ok(started.done(), `iOS ${runtime.version}: the test did not reach its last step`);
    } finally {
      await end();
    }
  }
}

// A stop (the outer `timeout`, Ctrl-C) ends what runs and deletes the simulator, which no parent's
// end does: CoreSimulator owns it. The relay and the bot end with this process.
// `on`, not `once`: a signal can come twice (`timeout` sends it to this process and to its group, a closed terminal
// more than one SIGHUP), and with no listener left the second would end this process during the delete.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.on(signal, async () => {
    // Its caller, which waits first, has then named the simulator.
    await creating?.catch(() => {});
    for (const child of running) child.kill("SIGKILL");
    // Within the 10 seconds `timeout -k 10` gives a stop.
    if (simulator) spawnSync("xcrun", ["simctl", "delete", simulator], { timeout: 8000 });
    process.exit(130);
  });

try {
  await main();
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
// Whatever step ended the run, a simulator it still owns goes with it.
if (simulator) await remove(simulator).catch(report);
// The daemon's and the link's timers must not keep a finished run open.
process.exit();
