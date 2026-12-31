/**
 * The relay's four frames of an entry (entry design 4), through its sessions and once through `serve` over TLS. The list's own rules
 * are `entry.test.ts`'s; here is who may send what, what is said from the disk, and what a waiting connection counts as.
 */
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ENTRY_HOUR, entryTokenHash } from "../../src/protocol/entry-text.ts";
import type { Frame } from "../../src/protocol/frames.ts";
import { FIGURES } from "../../src/relay/limits.ts";
import { run } from "../../src/relay/main.ts";
import { dial } from "../support/scripted-device/link.ts";
import { tempDirSync } from "../support/temp.ts";
import { enrolAndProve, init, listeningOn, wait } from "./process-support.ts";
import { type Device, hold, relayOver, settle } from "./session.ts";
import { DARWIN, platform } from "./support.ts";
import { addBody, enrolled, fill, genesisLog, keyed, person } from "./world.ts";

const token = fill(4);
const hashed = entryTokenHash(platform, token);
const box = fill(5, 100);
const invite: Frame = { type: "invite", hashed };
const knock = (device: Uint8Array, sealed = box): Frame => ({
  type: "knock",
  token,
  device,
  box: sealed,
});
const answer = (state: "waiting" | "added" | "closed"): Frame => ({ type: "knock-is", state });
const asked: Frame = { type: "invite-is", hashed, box };
const connected: Frame = { type: "invite-is", hashed, box: undefined };

/** A relay with alice, a bot and a second app of hers, her first app proven; `newcomer` is in no log yet. */
async function relay(now?: () => number) {
  const w = await enrolled();
  if (now) w.s.seam.now = now;
  const [bot, second, newcomer] = [keyed("bot"), keyed("app"), keyed("app")];
  w.join(bot);
  w.join(second);
  await w.flush();
  const served = await relayOver(w);
  const app = await served.connect().prove(w.alice.first, w.alice);
  /** A connection with no proof that knocks. */
  const knocking = async (frame = knock(newcomer.id)) => {
    const d = served.connect();
    d.frame(frame);
    await settle();
    return d;
  };
  const send = async (d: Device, frame: Frame) => {
    d.frame(frame);
    await settle();
  };
  return { ...w, ...served, bot, second, newcomer, app, knocking, send };
}

test("a knock on an open text waits, outside the pool of those without a proof, and the app that opened it is told", async () => {
  const w = await relay();
  await w.send(w.app, invite);
  const d = await w.knocking();
  assert.deepEqual(d.sent, [answer("waiting")]);
  assert.deepEqual(w.app.sent.at(-1), asked);
  assert.equal(w.limits.unserved, 0, "it left the pool");
  assert.equal(d.calls.closed, false);
});

test("`added` is said once the entry is on disk and no sooner, and `connected` at the new device's first proof", async () => {
  const w = await relay();
  await w.send(w.app, invite);
  const d = await w.knocking();
  const release = hold(w);
  w.join(w.newcomer);
  await settle();
  const again = await w.knocking();
  assert.deepEqual(again.sent, [answer("waiting")], "placed, not on disk");
  assert.equal(
    d.calls.closed,
    true,
    "the same box is the same knock: it takes the earlier's place",
  );
  await release();
  assert.deepEqual(again.sent, [answer("waiting"), answer("added")]);
  assert.notDeepEqual(w.app.sent.at(-1), connected, "not before its proof");
  await w.connect().prove(w.newcomer, w.alice);
  await settle();
  assert.deepEqual(w.app.sent.at(-1), connected);
  assert.equal(again.calls.closed, true, "the record is gone, and the waiting connection with it");
  const late = await w.knocking();
  assert.deepEqual(late.sent, [answer("added")], "an added device is told at once");
  assert.equal(late.calls.closed, false);
});

test("only an app that is in opens a text: a bot's `invite` closes, a removed app's opens nothing", async () => {
  const w = await relay();
  const bot = await w.connect().prove(w.bot, w.alice);
  await w.send(bot, invite);
  assert.equal(bot.calls.closed, true);
  assert.deepEqual((await w.knocking()).sent, [answer("closed")]);
  const gone = await w.connect().prove(w.second, w.alice);
  const release = hold(w);
  w.extend({ kind: "remove", device: w.second.id });
  await w.send(gone, invite);
  assert.deepEqual((await w.knocking()).sent, [answer("closed")]);
  await release();
});

test("a connection of the app that does not read holds one `invite-is`, the newest, however often the text is said", async () => {
  const w = await relay();
  const deaf = await w.connect().prove(w.alice.first, w.alice);
  await w.send(w.app, invite);
  await w.knocking();
  const told = () => deaf.sent.filter((f) => f.type === "invite-is").length;
  deaf.block();
  const before = told();
  for (let i = 0; i < 100; i++) w.app.frame(invite);
  await settle();
  assert.equal(told() - before, 1, "the frame that filled its socket");
  // `connected` comes while one `asked` waits: it takes its place.
  w.join(w.newcomer);
  await w.flush();
  await w.connect().prove(w.newcomer, w.alice);
  await settle();
  await deaf.flush();
  assert.equal(told() - before, 2);
  assert.deepEqual(deaf.sent.at(-1), connected);
});

test("an `invite-is` that waited for room is not sent once rule 11 found the directory changed", async () => {
  const w = await relay();
  const deaf = await w.connect().prove(w.alice.first, w.alice);
  await w.send(w.app, invite);
  await w.knocking();
  const told = () => deaf.sent.filter((f) => f.type === "invite-is").length;
  deaf.block();
  const before = told();
  w.app.frame(invite); // fills its socket
  w.app.frame(invite); // waits for room
  await settle();
  appendFileSync(join(w.dir, "journal"), "x");
  await deaf.flush();
  assert.equal(told() - before, 1);
});

test("the record of an inviting device that is removed ends, and its waiting connection with it", async () => {
  const w = await relay();
  const inviter = await w.connect().prove(w.second, w.alice);
  await w.send(inviter, invite);
  const d = await w.knocking();
  w.extend({ kind: "remove", device: w.second.id });
  await settle();
  assert.equal(d.calls.closed, true);
});

test("a knock on no open text is `closed`, ends the connection and is counted with the refused proofs", async () => {
  const w = await relay();
  await w.send(w.app, invite);
  await w.knocking();
  w.limits.take();
  const other = await w.knocking(knock(w.newcomer.id, fill(6, 100)));
  assert.deepEqual(other.sent, [answer("closed")]);
  assert.equal(other.calls.closed, true);
  assert.equal(w.limits.take().refused, 1);
});

test("a connection that knocked says nothing more: a second frame closes it", async () => {
  const w = await relay();
  await w.send(w.app, invite);
  for (const next of [knock(w.newcomer.id), w.app.proveFrame(w.second, w.alice)]) {
    const d = await w.knocking();
    d.frame(next);
    assert.equal(d.calls.closed, true, next.type);
    assert.deepEqual(d.sent, [answer("waiting")]);
  }
});

test("a record ends one hour after its last `invite`, and the waiting connection with it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 1_700_000_000_000;
  const w = await relay(() => now);
  await w.send(w.app, invite);
  const d = await w.knocking();
  now += ENTRY_HOUR - 1;
  t.mock.timers.tick(ENTRY_HOUR - 1);
  assert.equal(d.calls.closed, false);
  now += 1;
  t.mock.timers.tick(1);
  assert.equal(d.calls.closed, true);
});

test(
  "serve: over TLS a knock waits past the time a connection has to prove itself, hears `added`, and the app `connected`",
  DARWIN,
  async (t) => {
    const dir = join(tempDirSync("pardner-test-relay-"), "relay");
    const { key, secret } = await init(dir);
    const lines: string[] = [];
    let signal = () => {};
    const serving = run(["serve", "--dir", dir, "--listen", "127.0.0.1:0"], {
      exec: () => {},
      err: (line) => void lines.push(line),
      signals: (handler) => {
        signal = handler;
        return () => {};
      },
      figures: { ...FIGURES, unprovenMs: 1000 },
    });
    t.after(async () => {
      signal();
      await serving;
    });
    const port = await listeningOn(() => lines.join("\n"), serving);
    const alice = person();
    assert.equal((await enrolAndProve(port, key, alice, secret)).type, "served");
    const app = await dial(platform, port, key);
    t.after(() => app.close());
    await app.proveActive(alice.id, alice.first.id, alice.first.sign);
    app.send(invite);
    const newcomer = keyed();
    const d = await dial(platform, port, key);
    t.after(() => d.close());
    d.send(knock(newcomer.id), false);
    assert.deepEqual(await d.next(), answer("waiting"));
    assert.deepEqual(await app.next(), asked);
    await wait(1500);
    const entry = alice.entry(genesisLog(alice), addBody(alice, newcomer));
    assert.deepEqual(await app.submit(1, entry), { type: "result", request: 1, code: 0 });
    assert.deepEqual(await d.next(), answer("added"));
    const entered = await dial(platform, port, key);
    t.after(() => entered.close());
    assert.equal((await entered.proveActive(alice.id, newcomer.id, newcomer.sign)).type, "served");
    assert.deepEqual(await app.next(), connected);
    assert.deepEqual(await d.next(), { type: "closed" });
    const stranger = await dial(platform, port, key);
    t.after(() => stranger.close());
    stranger.send(knock(keyed().id), false);
    assert.deepEqual(await stranger.next(), answer("closed"), "told before the connection ends");
    assert.deepEqual(await stranger.next(), { type: "closed" });
  },
);
