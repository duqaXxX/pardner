/**
 * `ring` at the relay (push design 5 and 7): who may send it, how often, what it is answered, and the
 * one test through `serve` over TLS to a stand-in for Apple's service.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { RING_CODE } from "../../src/protocol/frames.ts";
import type { Apns } from "../../src/relay/apns.ts";
import { FIGURES } from "../../src/relay/limits.ts";
import { run } from "../../src/relay/main.ts";
import { dial } from "../support/scripted-device/link.ts";
import { tempDirSync } from "../support/temp.ts";
import { addKey, fakeApns, type Ring, ringFrame } from "./apns-support.ts";
import { until } from "./bot-rig.ts";
import { enrolAndProve, init, listeningOn } from "./process-support.ts";
import { type Device, relayOver, results, settle } from "./session.ts";
import { DARWIN, platform } from "./support.ts";
import { addBody, enrolled, genesisLog, keyed, person } from "./world.ts";

/** A relay with alice, a bot and a second app of hers, whose sender records each ring and answers as `answer` says. */
async function relay(answer: (ring: Ring) => Promise<number> = async () => 0) {
  const w = await enrolled();
  const [bot, app, second] = [keyed("bot"), keyed("app"), keyed("bot")];
  for (const device of [bot, app, second]) w.join(device);
  await w.flush();
  const rung: Ring[] = [];
  const push = {
    send: (ring: Ring) => {
      rung.push(ring);
      return answer(ring) as ReturnType<Apns["send"]>;
    },
  };
  const served = await relayOver(w, {}, undefined, "0.17.0", null, push);
  const dialled = (key: typeof bot) => served.connect().prove(key, w.alice);
  const ring = async (d: Device, over: Partial<Ring> = {}) => {
    d.frame(ringFrame(over));
    await settle();
    return results(d).at(-1);
  };
  return { ...w, ...served, bot, app, second, rung, dialled, ring };
}

test("a bot's ring is handed to the sender and answered with its code, under the ring's request number", async () => {
  let next = 0;
  const w = await relay(async () => next);
  const bot = await w.dialled(w.bot);
  for (const [request, code] of [0, RING_CODE.dead, RING_CODE.failed, RING_CODE.off].entries()) {
    next = code;
    assert.deepEqual(await w.ring(bot, { request }), { type: "result", request, code });
  }
  assert.equal(w.rung.length, 4);
  assert.equal(bot.calls.closed, false);
});

test("an app's ring and a recovery connection's ring close the connection, and nothing is sent", async () => {
  const w = await relay();
  const app = await w.dialled(w.app);
  assert.equal(app.frame(ringFrame()), false);
  assert.equal(app.calls.closed, true);
  const rec = await w.connect().recover(keyed(), w.alice);
  assert.equal(rec.frame(ringFrame()), false);
  assert.equal(rec.calls.closed, true);
  await settle();
  assert.deepEqual(w.rung, []);
  assert.deepEqual([results(app), results(rec)], [[], []]);
});

test("a ring before the proof closes the connection, and nothing is sent", async () => {
  const w = await relay();
  const d = w.connect();
  assert.equal(d.frame(ringFrame()), false);
  assert.equal(d.calls.closed, true);
  assert.deepEqual(w.rung, []);
});

test("a bot removed from the log rings nothing, before its removal's round tells it", async () => {
  const w = await relay();
  const bot = await w.dialled(w.bot);
  w.extend({ kind: "remove", device: w.bot.id });
  assert.equal(bot.frame(ringFrame()), true);
  await settle();
  assert.deepEqual(w.rung, []);
  assert.deepEqual(results(bot), []);
});

test("30 rings a minute for each bot device, over it failed and not sent; a new connection does not reset it", async () => {
  const w = await relay();
  const bot = await w.dialled(w.bot);
  for (let request = 0; request < 30; request++)
    assert.equal((await w.ring(bot, { request }))?.code, 0, `ring ${request + 1}`);
  assert.deepEqual(await w.ring(bot, { request: 30 }), {
    type: "result",
    request: 30,
    code: RING_CODE.failed,
  });
  const again = await w.dialled(w.bot);
  assert.equal((await w.ring(again))?.code, RING_CODE.failed, "the device's count, not the link's");
  const other = await w.dialled(w.second);
  assert.equal((await w.ring(other))?.code, 0, "another bot has its own");
  assert.equal(w.rung.length, 31);
  assert.equal(w.limits.take().rings, 2, "what the minute's line counts");
});

test("a ring whose connection closed before the answer writes nothing", async () => {
  let release = (_code: number) => {};
  const w = await relay(() => new Promise<number>((resolve) => (release = resolve)));
  const bot = await w.dialled(w.bot);
  bot.frame(ringFrame());
  await settle();
  bot.closed();
  release(0);
  await settle();
  assert.deepEqual(results(bot), []);
});

test("a relay with no key answers off", async () => {
  const w = await enrolled();
  const bot = keyed("bot");
  w.join(bot);
  await w.flush();
  const served = await relayOver(w);
  const d = await served.connect().prove(bot, w.alice);
  d.frame(ringFrame({ request: 9 }));
  await settle();
  assert.deepEqual(results(d), [{ type: "result", request: 9, code: RING_CODE.off }]);
});

test(
  "serve: a bot's ring over TLS reaches the service of its environment and is answered ok, and SIGTERM ends that connection",
  DARWIN,
  async (t) => {
    const dir = join(tempDirSync("pardner-test-relay-"), "relay");
    const { key, secret } = await init(dir);
    addKey(dir, "production");
    const apple = await fakeApns();
    const lines: string[] = [];
    let signal = () => {};
    const serving = run(["serve", "--dir", dir, "--listen", "127.0.0.1:0"], {
      exec: () => {},
      err: (line) => void lines.push(line),
      signals: (handler) => {
        signal = handler;
        return () => {};
      },
      pushOrigins: { sandbox: apple.origin, production: apple.origin },
      figures: { ...FIGURES, rings: { ...FIGURES.rings, perDevice: 1 } },
      tallyMs: 50,
    });
    t.after(async () => {
      signal();
      await serving;
    });
    const port = await listeningOn(() => lines.join("\n"), serving);
    const alice = person();
    assert.equal((await enrolAndProve(port, key, alice, secret)).type, "served");
    const bot = keyed("bot");
    const app = await dial(platform, port, key);
    t.after(() => app.close());
    await app.proveActive(alice.id, alice.first.id, alice.first.sign);
    const entry = alice.entry(genesisLog(alice), addBody(alice, bot));
    assert.deepEqual(await app.submit(1, entry), { type: "result", request: 1, code: 0 });
    const link = await dial(platform, port, key);
    t.after(() => link.close());
    assert.equal((await link.proveActive(alice.id, bot.id, bot.sign)).type, "served");
    link.send(ringFrame({ request: 5, environment: "production" }));
    await until(() => link.late.length > 0, "the ring is answered", 10_000);
    assert.deepEqual(link.late, [{ type: "result", request: 5, code: 0 }]);
    assert.equal(apple.asked.length, 1);
    assert.match(lines.join("\n"), /INFO relay: push production: ok/);
    link.send(ringFrame({ request: 6, environment: "production" }));
    await until(() => link.late.length > 1, "the second ring is answered", 10_000);
    assert.deepEqual(link.late[1], { type: "result", request: 6, code: RING_CODE.failed });
    await until(
      () => lines.some((l) => l.endsWith("limits: 1 rings over the rate, not sent")),
      "the minute's line counts it",
      10_000,
    );
    assert.equal(apple.asked.length, 1);
    signal();
    assert.equal(await serving, 0);
    await until(() => apple.closed() === 1, "the connection to the service has ended", 10_000);
  },
);
