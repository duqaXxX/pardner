/**
 * The relay tells an app the version it runs (relay version design 4, security design 5.15): `about` from an
 * active app is answered with an `about-is`, and nothing else is ever answered or sent unasked. The rules
 * are the model's A1 to A5 (`relay version (4)` in `model.test.mjs`); the version's own reading is `version.test.ts`.
 * A relay whose release declares a minimum app follows the `about-is` of a connection's second `about` with `min-app-is`
 * (#705, the model's N1 to N3, `min app (#705)`).
 * A device says its own version with `my-version` before its proof, and the relay refuses one below what its
 * release declares for that kind of device (messages design 11, rule 6).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Frame } from "../../src/protocol/frames.ts";
import { FIGURES, Limits } from "../../src/relay/limits.ts";
import { Proofs } from "../../src/relay/proofs.ts";
import type { Peer } from "../../src/relay/server.ts";
import { dial } from "../support/scripted-device/link.ts";
import { RelayProcess } from "../support/scripted-device/relay-process.ts";
import { type Device, hold, relayOver, settle } from "./session.ts";
import { platform } from "./support.ts";
import { enrolled, fill, type Keyed, keyed, person } from "./world.ts";

const VERSION = "0.17.0";
const MIN_APP = "0.16.0";
type AboutIs = Extract<Frame, { type: "about-is" }>;
const answers = (d: Device) => d.sent.filter((f): f is AboutIs => f.type === "about-is");

/** What a connection was sent about the relay's release, in order. */
const release = (d: Device) =>
  d.sent.filter((f) => f.type === "about-is" || f.type === "min-app-is");
const TOLD_ONCE = [{ type: "about-is", version: VERSION }];
const TOLD = [...TOLD_ONCE, { type: "min-app-is", version: MIN_APP }];

/** A relay with alice, whose first device is an app served as `me`; `version` and `minApp` are what its start read. */
async function relayWith(
  version: string | null = VERSION,
  minApp: string | null = null,
  minBot: string | null = null,
) {
  const w = await enrolled();
  await w.flush();
  const relay = await relayOver(w, {}, undefined, version, minApp, undefined, minBot);
  const me = await relay.connect().prove(w.alice.first, w.alice);
  const join = async (kind: "app" | "bot") => {
    const key = keyed(kind);
    w.join(key);
    await w.flush();
    return key;
  };
  const dial = (key: Keyed) => relay.connect().prove(key, w.alice);
  return { ...w, ...relay, me, join, dial };
}

test("A2 about: an active app is answered with the relay's version and nothing else, and a second about is answered again", async () => {
  const w = await relayWith();
  const seen = w.me.sent.length;
  assert.equal(w.me.frame({ type: "about" }), true);
  await settle();
  assert.deepEqual(w.me.sent.slice(seen), [{ type: "about-is", version: VERSION }]);
  assert.equal(w.me.frame({ type: "about" }), true);
  await settle();
  assert.deepEqual(w.me.sent.slice(seen), [
    { type: "about-is", version: VERSION },
    { type: "about-is", version: VERSION },
  ]);
  assert.equal(w.me.calls.closed, false);
});

test("A2 about: the answer is the same for two apps and holds no field of the device", async () => {
  const w = await relayWith();
  const other = await w.dial(await w.join("app"));
  for (const d of [w.me, other]) d.frame({ type: "about" });
  await settle();
  assert.deepEqual(answers(w.me), answers(other));
  assert.deepEqual(answers(w.me), [{ type: "about-is", version: VERSION }]);
});

test("A5 about: a served connection is sent no about-is until it asks, a watch is answered with a set alone", async () => {
  const w = await relayWith();
  const bot = await w.join("bot");
  const botConn = await w.dial(bot);
  w.me.frame({ type: "watch" });
  await settle();
  assert.deepEqual(answers(w.me), []);
  assert.deepEqual(answers(botConn), []);
  assert.deepEqual(
    w.me.types().filter((t) => t !== "served"),
    ["present"],
  );
});

test("A1 about: the answer goes out through the outbox, behind a full socket, and in order with the connection's other answers", async () => {
  const w = await relayWith();
  w.me.block();
  w.me.frame({ type: "about" });
  await settle();
  w.me.frame({ type: "about" });
  await settle();
  assert.equal(answers(w.me).length, 1, "the socket took one and is full: the next one waits");
  await w.me.flush();
  assert.equal(answers(w.me).length, 2, "answered when the socket drains");
});

test("A1 about: a bot's about closes the connection with no answer", async () => {
  const w = await relayWith();
  const d = await w.dial(await w.join("bot"));
  const seen = d.sent.length;
  assert.equal(d.frame({ type: "about" }), false);
  await settle();
  assert.equal(d.calls.closed, true);
  assert.deepEqual(d.sent.slice(seen), [], "no answer and no refusal");
  assert.deepEqual(w.s.stops, [], "no fault of the relay");
});

test("A1 about: any frame on a recovery connection closes it, an about included, with no answer", async () => {
  const w = await relayWith();
  const rec = await w.connect().recover(keyed(), w.alice);
  assert.equal(rec.frame({ type: "about" }), false);
  assert.equal(rec.calls.closed, true);
  assert.deepEqual(answers(rec), []);
});

test("A1 about: a connection that proved nothing is closed on an about", async () => {
  const w = await relayWith();
  const d = w.connect();
  assert.equal(d.frame({ type: "about" }), false);
  assert.equal(d.calls.closed, true);
  assert.deepEqual(d.sent, []);
});

test("A1 about: a device removed in memory gets no answer and no refusal of its own, and at its removal's round it is told it is removed", async () => {
  const w = await relayWith();
  const gone = await w.join("app");
  const goneConn = await w.dial(gone);
  const seen = goneConn.sent.length;
  const release = hold(w);
  w.me.frame({ type: "submit", request: 1, kind: 1, ...w.alice.remove(w.log(), gone) });
  await settle();
  assert.equal(goneConn.frame({ type: "about" }), true, "no refusal of its own");
  await settle();
  assert.deepEqual(goneConn.sent.slice(seen), [], "no answer");
  assert.equal(goneConn.calls.closed, false);
  await release();
  assert.deepEqual(
    goneConn.sent.slice(seen),
    [{ type: "refused", reason: 1 }],
    "told at the round",
  );
  assert.deepEqual(answers(goneConn), []);
});

test("A1 about: a bot removed in memory is ignored, as a device removed is: the connection stays open until the round tells it", async () => {
  const w = await relayWith();
  const gone = await w.join("bot");
  const goneConn = await w.dial(gone);
  const seen = goneConn.sent.length;
  const release = hold(w);
  w.me.frame({ type: "submit", request: 1, kind: 1, ...w.alice.remove(w.log(), gone) });
  await settle();
  assert.equal(goneConn.frame({ type: "about" }), true, "no close of its own");
  await settle();
  assert.equal(goneConn.calls.closed, false);
  await release();
  assert.deepEqual(goneConn.sent.slice(seen), [{ type: "refused", reason: 1 }]);
});

test("A1 about: an answer queued behind a full socket is dropped when its device is removed in memory before the drain", async () => {
  const w = await relayWith();
  const gone = await w.join("app");
  const goneConn = await w.dial(gone);
  goneConn.block();
  goneConn.frame({ type: "about" }); // written: the socket is full from here on
  goneConn.frame({ type: "about" }); // held by the server
  await settle();
  const seen = goneConn.sent.length;
  const release = hold(w);
  w.me.frame({ type: "submit", request: 1, kind: 1, ...w.alice.remove(w.log(), gone) });
  await goneConn.flush();
  assert.deepEqual(goneConn.sent.slice(seen), [], "no version for a device removed in memory");
  await release();
  assert.deepEqual(goneConn.sent.slice(seen), [{ type: "refused", reason: 1 }]);
});

test("A3 about: a relay with no readable version serves, and an about closes the connection with no answer, as a bot's does", async () => {
  const w = await relayWith(null);
  const seen = w.me.sent.length;
  assert.equal(w.me.frame({ type: "about" }), false);
  await settle();
  assert.equal(w.me.calls.closed, true);
  assert.deepEqual(w.me.sent.slice(seen), []);
  assert.deepEqual(w.s.stops, [], "the relay does not stop for a display value");
  const other = await w.dial(await w.join("app"));
  assert.equal(other.frame({ type: "watch" }), true, "the other frames still work");
  await settle();
  assert.deepEqual(
    other.types().filter((t) => t === "present"),
    ["present"],
  );
});

test("A4 about: a relay that failed closed proves no connection, so it answers no about", async () => {
  const limits = new Limits(Date.now, FIGURES);
  const sent: Frame[] = [];
  let closed = false;
  const held = limits.open("127.0.0.1", () => {});
  assert.ok(held);
  const peer: Peer = {
    held,
    nonce: fill(1, 32),
    binding: fill(2, 32),
    allow: () => {},
    keepAlive: () => {},
    send: (f) => {
      sent.push(f);
      return true;
    },
    end: (f) => {
      sent.push(f);
      closed = true;
    },
    close: () => {
      closed = true;
    },
    pause: () => {},
    resume: () => {},
    drain: () => {},
  };
  const proofs = new Proofs({
    platform,
    keys: { id: fill(3), marked: () => false },
    limits,
    log: { info: () => {}, warning: () => {}, error: () => {} },
    version: VERSION,
    minApp: MIN_APP,
    minBot: null,
    push: { send: async () => 0 },
    serving: null,
  });
  const session = proofs.session(peer);
  assert.equal(session.frame({ type: "about" }), false);
  assert.equal(closed, true);
  assert.deepEqual(sent, [], "nothing is sent");
});

test("N1 min app: the first about of a connection is answered with the version alone, the second and each later one with the version then the minimum", async () => {
  const w = await relayWith(VERSION, MIN_APP);
  w.me.frame({ type: "about" });
  await settle();
  assert.deepEqual(
    release(w.me),
    TOLD_ONCE,
    "an app that asks once is sent no frame it cannot read",
  );
  w.me.frame({ type: "about" });
  await settle();
  assert.deepEqual(release(w.me), [...TOLD_ONCE, ...TOLD]);
  w.me.frame({ type: "about" });
  await settle();
  assert.deepEqual(release(w.me), [...TOLD_ONCE, ...TOLD, ...TOLD]);
  assert.equal(w.me.calls.closed, false);
});

test("N1 min app: the count is the connection's: each of a device's two connections is told at its own second about", async () => {
  const w = await relayWith(VERSION, MIN_APP);
  const again = await w.dial(w.alice.first);
  w.me.frame({ type: "about" });
  again.frame({ type: "about" });
  await settle();
  assert.deepEqual([release(w.me), release(again)], [TOLD_ONCE, TOLD_ONCE]);
  again.frame({ type: "about" });
  await settle();
  assert.deepEqual([release(w.me), release(again)], [TOLD_ONCE, [...TOLD_ONCE, ...TOLD]]);
});

test("N1 min app: a bot's about and one on a recovery connection are answered with nothing, a minimum declared or not", async () => {
  const w = await relayWith(VERSION, MIN_APP);
  const bot = await w.dial(await w.join("bot"));
  assert.equal(bot.frame({ type: "about" }), false);
  const rec = await w.connect().recover(keyed(), w.alice);
  assert.equal(rec.frame({ type: "about" }), false);
  await settle();
  assert.deepEqual([release(bot), release(rec)], [[], []]);
});

test("N1 min app: a device removed in memory before the drain is told neither the version nor the minimum", async () => {
  const w = await relayWith(VERSION, MIN_APP);
  const gone = await w.join("app");
  const goneConn = await w.dial(gone);
  goneConn.block();
  goneConn.frame({ type: "about" }); // written: the socket is full from here on
  goneConn.frame({ type: "about" }); // held by the server
  await settle();
  const seen = goneConn.sent.length;
  const free = hold(w);
  w.me.frame({ type: "submit", request: 1, kind: 1, ...w.alice.remove(w.log(), gone) });
  await goneConn.flush();
  assert.equal(goneConn.frame({ type: "about" }), true, "a third: no close of its own");
  await settle();
  assert.deepEqual(goneConn.sent.slice(seen), []);
  await free();
  assert.deepEqual(goneConn.sent.slice(seen), [{ type: "refused", reason: 1 }]);
});

test("A3 about: a relay process answers with the version of the package it runs, read from its package.json", async () => {
  const relay = new RelayProcess();
  try {
    const target = await relay.open();
    const alice = person(keyed("app", "about-app"), keyed("app", "about-sheet"));
    const link = await dial(platform, target.port, target.relay);
    link.enrol(target.secret as Uint8Array, alice.genesis);
    const served = await link.proveActive(alice.id, alice.first.id, alice.first.sign);
    assert.equal(served.type, "served");
    link.send({ type: "about" });
    const manifest = JSON.parse(
      readFileSync(join(import.meta.dirname, "..", "..", "package.json"), "utf8"),
    ) as { version: string };
    assert.deepEqual(await link.next(), { type: "about-is", version: manifest.version });
    link.close();
  } finally {
    await relay.close();
  }
});

type Relay = Awaited<ReturnType<typeof relayWith>>;

/** A new connection on which `key` says `version`, when it has one, and then proves itself. */
async function saying(w: Relay, key: Keyed, version?: string) {
  const d = w.connect();
  if (version !== undefined) assert.equal(d.frame({ type: "my-version", version }), true);
  d.session.frame(d.proveFrame(key, w.alice));
  await settle();
  return d;
}

const OUTDATED = [{ type: "refused", reason: 7 }];

test("messages rule 6: an app or a bot below the minimum declared for its kind is refused with reason 7, one at it or above is served", async () => {
  const w = await relayWith(VERSION, "0.16.0", "0.15.0");
  const bot = await w.join("bot");
  for (const [key, version, served] of [
    [w.alice.first, "0.15.9", false],
    [w.alice.first, "0.16.0-rc.1", false],
    [w.alice.first, "0.16.0", true],
    [w.alice.first, "1.0.0", true],
    [bot, "0.14.9", false],
    [bot, "0.15.0", true],
    [bot, "0.15.9", true],
  ] as const) {
    const d = await saying(w, key, version);
    const what = `${key === bot ? "bot" : "app"} ${version}`;
    if (served) assert.equal(d.types().at(0), "served", what);
    else assert.deepEqual(d.sent, OUTDATED, what);
    assert.equal(d.calls.closed, !served, what);
  }
});

test("messages rule 6: a device that says no version, or meets a relay that declares no minimum for its kind, is served", async () => {
  const w = await relayWith(VERSION, "0.16.0", null);
  const bot = await w.join("bot");
  for (const d of [await saying(w, w.alice.first), await saying(w, bot, "0.0.1")])
    assert.equal(d.types().at(0), "served");
  const free = await relayWith();
  assert.equal((await saying(free, free.alice.first, "0.0.1")).types().at(0), "served");
});

test("messages rule 6: only a device that proved itself is told the minimum: a bad proof, an unknown device and a removed one get their own reason", async () => {
  const w = await relayWith(VERSION, "0.16.0", "0.16.0");
  const stranger = keyed("app");
  assert.deepEqual((await saying(w, stranger, "0.1.0")).sent, [{ type: "refused", reason: 2 }]);
  const forged = { ...w.alice.first, sign: stranger.sign };
  assert.deepEqual((await saying(w, forged, "0.1.0")).sent, [{ type: "refused", reason: 5 }]);
  const gone = await w.join("app");
  w.me.frame({ type: "submit", request: 1, kind: 1, ...w.alice.remove(w.log(), gone) });
  await settle();
  assert.deepEqual((await saying(w, gone, "0.1.0")).sent, [{ type: "refused", reason: 1 }]);
});

test("messages rule 6: a connection says its version once; a second my-version closes it with no answer", async () => {
  const w = await relayWith();
  const d = w.connect();
  assert.equal(d.frame({ type: "my-version", version: "0.23.0" }), true);
  assert.equal(d.frame({ type: "my-version", version: "0.23.0" }), false);
  await settle();
  assert.equal(d.calls.closed, true);
  assert.deepEqual(d.sent, []);
});
