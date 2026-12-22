/**
 * The link as a real utility process of the running app (P1 design 2.1, 3.4, cases C2 and 8): ready,
 * a kill and the restart, the wake and the quit (also while no link runs), its variables, nothing of
 * a message on the disk or the output, the time its stores stay locked once the main process is
 * killed, and a relay reached by name with the app's resolver rule on. Run by `npm run test:desktop`,
 * which builds the key store's addon first.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareStore, StoreBusy } from "../../../app/link/store-disk.ts";
import { nodeDisk } from "../../../desktop/link-node/disk.ts";
import { RelayProcess } from "../../support/scripted-device/relay-process.ts";
import { tempDirSync } from "../../support/temp.ts";
import { runScenario, spawnScenario } from "../window/run.ts";
import { waitFor } from "../window/wait.ts";
import { marked } from "./marker.ts";

const MARKER = "pardner-marker-7f3a91c04b2e";
/** What Chromium and CoreFoundation give a process of their own accord, the main one too. */
const PLATFORM = ["MACH_PORT_RENDEZVOUS_PEER_VALDATION", "__CF_USER_TEXT_ENCODING"];

/** Whether a store may take `folder` now: the lock is free. */
function free(folder: string): boolean {
  try {
    prepareStore(nodeDisk(), folder, () => {}).release();
    return true;
  } catch (error) {
    if (error instanceof StoreBusy) return false;
    throw error;
  }
}

test("the app's link answers, is forked again once killed, stops with the app, and leaves no message", {
  timeout: 600_000,
}, async () => {
  const stopped = join(tempDirSync("pardner-test-link-"), "stopped");
  const outcome = await runScenario({
    name: "link-session",
    options: { linkPiped: true },
    params: { marker: MARKER, stopped },
  });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.equal(outcome.exit.timedOut, false);
  const run = outcome.result as {
    before: { sync: string; send: string };
    after: { sync: string; send: string };
    names: string[];
    stores: boolean[];
    heard: string[];
    fork: { path: string; options: unknown; posted: Record<string, unknown>[] };
    probed: { variables: string[]; signed: number | null };
    mainVariables: string[];
    stdout: string;
    stderr: string;
  };
  for (const [when, { sync, send }] of Object.entries({ before: run.before, after: run.after })) {
    assert.equal(sync, "synced", when);
    // Nothing is paired, so no connection takes it.
    assert.deepEqual(JSON.parse(send), { is: "ended" }, when);
  }
  assert.ok(run.names.includes("pardner-link"), run.names.join());
  assert.deepEqual(run.stores, [true, true]);
  assert.ok(run.heard.includes("phase starting "), run.heard.join("\n"));
  assert.ok(run.heard.includes("reading reset") && run.heard.includes("channels"));
  assert.ok(!run.heard.some((line) => line.includes("another copy")), run.heard.join("\n"));

  assert.match(run.fork.path, /desktop\/link-node\/main\.ts$/);
  // Read in a process forked with the link's own options: none of the main process's variables is
  // there, and the Secure Enclave answers without them.
  const inherited = run.probed.variables.filter(
    (name) => run.mainVariables.includes(name) && !PLATFORM.includes(name),
  );
  assert.deepEqual(inherited, [], JSON.stringify(run.probed));
  assert.ok(run.mainVariables.includes("PARDNER_MAIN_ONLY") && run.mainVariables.includes("PATH"));
  assert.ok(run.probed.variables.includes("PARDNER_LINK"), JSON.stringify(run.probed));
  assert.ok(run.probed.signed === 64 || run.probed.signed === null, JSON.stringify(run.probed));
  assert.deepEqual(run.fork.options, {
    serviceName: "pardner-link",
    env: { PARDNER_LINK: "1" },
    stdio: "pipe",
  });
  const [init] = run.fork.posted;
  assert.deepEqual(
    { ...init, ownName: typeof init?.ownName },
    { is: "init", data: outcome.userData, set: "dev", ownName: "string" },
  );
  assert.ok(run.fork.posted.some((message) => message.is === "network-up"));
  // The page wrote the same prompt twice, then sent one through the composer: the main process added `beside` to each one after the
  // owner's setting was No (#575).
  const prompts = run.fork.posted.flatMap((message) => {
    const { argument } = message as { argument?: { message?: { is?: string; beside?: boolean } } };
    return argument?.message?.is === "prompt" ? [argument.message.beside ?? false] : [];
  });
  assert.deepEqual(prompts, [false, true, true]);

  // Written while the app quit: the link was asked to stop and answered before the app ended.
  const quit = JSON.parse(readFileSync(stopped, "utf8"));
  assert.deepEqual(quit.posted, { is: "stop" });
  assert.equal(run.stdout + quit.stdout, "", "the link prints nothing on standard output");
  assert.ok(!run.stderr.includes(MARKER));

  // The outbox is the one place a message of the owner's may rest (design 3.4).
  assert.deepEqual(
    marked(outcome.userData, MARKER).filter((file) => file !== join("link", "outbox.json")),
    [],
  );
  writeFileSync(join(outcome.userData, "control"), `a ${MARKER} b`);
  assert.deepEqual(
    marked(outcome.userData, MARKER),
    ["control"],
    "the scan finds a marker that is there",
  );
});

test("a quit the system asks for ends the app while no link runs", {
  timeout: 600_000,
}, async () => {
  const seen = join(tempDirSync("pardner-test-link-"), "seen");
  const outcome = await runScenario({ name: "link-quit", params: { seen }, limitMs: 180_000 });
  assert.deepEqual(JSON.parse(readFileSync(seen, "utf8")), { down: true });
  assert.equal(outcome.exit.timedOut, false, "the app was still running 180 s after it started");
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
});

/** The app held open with its link ready, over `userData`; `end` kills the whole process group. */
async function held(userData?: string) {
  const ready = join(tempDirSync("pardner-test-link-"), "ready");
  const app = spawnScenario({ name: "link-hold", params: { ready }, userData });
  const end = () => {
    try {
      process.kill(-(app.child.pid as number), "SIGKILL");
    } catch {}
  };
  // The output is drained: a full pipe would hold the app.
  app.child.stdout?.resume();
  app.child.stderr?.resume();
  try {
    await waitFor("the app with its link ready", () => existsSync(ready), 120_000);
  } catch (error) {
    end();
    throw error;
  }
  const link = JSON.parse(readFileSync(ready, "utf8")) as { pid: number; piped: boolean };
  return { ...app, link, end };
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("once the main process is killed, a new link can take the stores", {
  timeout: 600_000,
}, async (t) => {
  const first = await held();
  const keys = join(first.userData, "keys");
  try {
    assert.equal(first.link.piped, false, "the product discards the link's output");
    assert.equal(free(keys), false, "the running link holds the keys");
    const killed = performance.now();
    process.kill(first.child.pid as number, "SIGKILL");
    await waitFor("the keys' lock", () => free(keys), 120_000);
    t.diagnostic(
      `lock free ${Math.round(performance.now() - killed)} ms after the kill of main; link ${alive(first.link.pid) ? "still running" : "ended"}`,
    );
  } finally {
    first.end();
  }
  const second = await held(first.userData);
  try {
    assert.equal(free(keys), false, "the new link holds them");
  } finally {
    second.end();
  }
});

test("the link's process reaches a relay by name while the app's resolver rule is on", {
  timeout: 600_000,
}, async () => {
  const relay = new RelayProcess();
  try {
    const target = await relay.open();
    const outcome = await runScenario({
      name: "link-resolver",
      params: { port: target.port, pin: Buffer.from(target.relay).toString("hex") },
    });
    assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
    const { chromium, dialled } = outcome.result as {
      chromium: string;
      dialled: { address?: string; bound?: number };
    };
    // The rule is on: Chromium resolves no name, not even one the machine itself answers.
    assert.match(chromium, /ERR_NAME_NOT_RESOLVED/);
    assert.equal(dialled.bound, 32, JSON.stringify(dialled));
    assert.ok(dialled.address === "127.0.0.1" || dialled.address === "::1", dialled.address);
  } finally {
    await relay.close();
  }
});
