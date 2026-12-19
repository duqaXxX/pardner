/**
 * The packed app, as it ships (fuses set, ad hoc signature, the link compiled with its addon),
 * pairs through a real relay and survives a kill of its link process (P1 design 8). The page is
 * driven through Chromium's debugging port, as `pack.window.ts` reads it; the home folder is a
 * scratch one (`CFFIXED_USER_HOME`), so the Secure Enclave's key blobs are the run's own and go
 * with it.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { pack, SETS } from "../../../desktop/build/pack.ts";
import { enclaveAddon, NO_ENCLAVE } from "../../support/enclave-addon.ts";
import { RelayProcess } from "../../support/scripted-device/relay-process.ts";
import { tempDirSync } from "../../support/temp.ts";
import { quietData } from "../window/quiet.ts";
import { finish, launch } from "../window/run.ts";
import { waitFor } from "../window/wait.ts";
import { blobs } from "./app-driver.ts";
import { type Evaluate, light, pageSide, phase, RECORD, reading, view } from "./page-side.ts";

const skip = enclaveAddon() === undefined && NO_ENCLAVE;
const { name, identifier } = SETS.dev;

/** Runs expressions in the page behind a debugging target's address (the DevTools protocol's `Runtime.evaluate`). */
async function debugged(t: TestContext, address: string): Promise<Evaluate> {
  const socket = new WebSocket(address);
  t.after(() => socket.close());
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve);
    socket.addEventListener("error", () => reject(new Error("no debugging connection")));
  });
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  socket.addEventListener("message", ({ data }) => {
    const { id, result, error } = JSON.parse(String(data));
    const call = pending.get(id);
    if (!call) return;
    pending.delete(id);
    const thrown = result?.exceptionDetails;
    if (error || thrown)
      call.reject(new Error(error?.message ?? thrown.exception?.description ?? thrown.text));
    else call.resolve(result.result.value);
  });
  let over: Error | undefined;
  socket.addEventListener("close", ({ code, reason }) => {
    over = new Error(`the debugging connection ended: ${code} ${reason}`.trimEnd());
    for (const { reject } of pending.values()) reject(over);
    pending.clear();
  });
  let last = 0;
  return <T>(expression: string) =>
    new Promise<T>((resolve, reject) => {
      // `send` on a closed socket drops the message without a word: nothing would answer.
      if (over !== undefined) return reject(over);
      pending.set(++last, { resolve: resolve as (v: unknown) => void, reject });
      const params = { expression, awaitPromise: true, returnByValue: true };
      socket.send(JSON.stringify({ id: last, method: "Runtime.evaluate", params }));
    });
}

/** The process of the app's group that holds the keys' folder, which only its link opens. */
function linkOf(app: number, keys: string): number | undefined {
  const { stdout } = spawnSync("/usr/sbin/lsof", ["-t", "--", keys], {
    encoding: "utf8",
    timeout: 600_000,
  });
  return stdout
    .split("\n")
    .filter(Boolean)
    .map(Number)
    .find((pid) => {
      const ps = spawnSync("/bin/ps", ["-o", "pgid=", "-p", String(pid)], { encoding: "utf8" });
      return pid !== app && Number(ps.stdout) === app;
    });
}

test("a packed app pairs through a real relay, and a killed link comes back paired", {
  skip,
  timeout: 600_000,
}, async (t) => {
  const real = join(homedir(), "Library", "Application Support", identifier);
  const existedBefore = existsSync(real);
  const relay = new RelayProcess();
  t.after(() => relay.close());
  const target = await relay.open();
  assert.ok(target.secret);

  const out = realpathSync(tempDirSync("pardner-test-packed-link-"));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const executable = join(pack("dev", out), "Contents", "MacOS", name);
  const home = realpathSync(tempDirSync("pardner-test-home-"));
  mkdirSync(join(home, "Library"));
  const data = join(home, "Library", "Application Support", identifier);
  quietData(data);
  const child = launch(executable, ["--remote-debugging-port=0"], { CFFIXED_USER_HOME: home });
  const done = finish(child, 600_000);
  const app = child.pid as number;
  t.after(() => {
    try {
      process.kill(-app, "SIGKILL");
    } catch {}
  });

  let address: string | undefined;
  await waitFor(
    "the packed app's window",
    async () => {
      try {
        const port = readFileSync(join(data, "DevToolsActivePort"), "utf8").split("\n")[0];
        const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as {
          title: string;
          type: string;
          webSocketDebuggerUrl: string;
        }[];
        address = targets.find(
          (x) => x.type === "page" && x.title === "Pardner",
        )?.webSocketDebuggerUrl;
      } catch {}
      return address !== undefined;
    },
    30_000,
  );
  const evaluate = await debugged(t, address as string);
  await evaluate(RECORD);
  const page = pageSide(evaluate);

  await page.setUp({
    address: `localhost:${target.port}`,
    relayKey: Buffer.from(target.relay).toString("hex"),
    secret: Buffer.from(target.secret).toString("hex"),
  });
  await page.until("paired", phase("paired"), 0, 60_000);
  await page.until("the connected light", light("connected"));
  const made = await page.answered("created", () =>
    page.call<{ is: string; channel: string }>("createChannel", { name: "packed" }),
  );
  /** A message sent through the relay and read back from it. */
  const roundTrip = async (text: string) => {
    const from = await page.mark();
    const sent = await page.answered("queued", () =>
      page.call<{ is: string; name: string }>("send", {
        message: { is: "text", channel: made.channel, text, files: [] },
      }),
    );
    await page.until(
      `the message ${text}, back`,
      view("message", (v) => v.name === sent.name),
      from,
    );
  };
  await roundTrip("before the kill");

  const keys = join(data, "keys");
  const held = blobs(keys);
  assert.equal(held.length, 2, "the two device keys, in the scratch data folder");
  const link = linkOf(app, keys);
  assert.ok(link, "the link holds its keys' folder");
  const kill = await page.mark();
  process.kill(link, "SIGKILL");
  const down = await page.until("the starting screen", phase("starting"), kill);
  await page.until("paired again, from the stored pairing", phase("paired"), down);
  await page.until("a reading from the start", reading("reset"), down);
  await page.until("connected again", light("connected"), down, 60_000);
  const next = linkOf(app, keys);
  assert.ok(next !== undefined && next !== link, `a new link holds the keys: ${link}, ${next}`);
  await roundTrip("after the kill");
  assert.deepEqual(blobs(keys), held, "no key was made again");
  const pairing = JSON.parse(readFileSync(join(data, "pairing", "pairing.json"), "utf8"));
  assert.equal(pairing.stage, "paired");
  assert.ok(!page.heard.slice(kill).some(phase("unpaired")), "nothing was set up again");

  child.kill("SIGTERM");
  const exit = await done;
  assert.equal(exit.timedOut, false, "SIGTERM ended it");
  assert.equal(existsSync(real), existedBefore, "no data folder of the real home was made");
});
