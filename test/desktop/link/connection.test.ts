/**
 * The app's connection to the relay (P1 design 2.4): the driver's own rules,
 * with a link that says what each test
 * scripts where a relay is not needed, and a TLS server of its own key for what a relay never does.
 * The scenarios against the real relay are in `relay-*.test.ts`.
 */
import assert from "node:assert/strict";
import fs, { mkdirSync, readdirSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { afterEach, mock, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { RelayEvent } from "../../../app/link/connection.ts";
import { CopyStore } from "../../../app/link/copy-store.ts";
import { LinkStoreMismatch, StoreClaimed } from "../../../app/link/link-store.ts";
import { createNodePlatform } from "../../../src/platform-node/platform.ts";
import type { AppEffect, AppOutbox, AppPersist, View } from "../../../src/protocol/index.ts";
import { testHost } from "../../support/link-host.ts";
import { fakeRelay } from "../../support/scripted-device/fake-relay.ts";
import { RelayProcess } from "../../support/scripted-device/relay-process.ts";
import { tempDirSync } from "../../support/temp.ts";
import {
  connection,
  device,
  fill,
  isDo,
  scripted,
  silent,
  spied,
  stopAll,
  storeOf,
  TurnedClock,
  until,
} from "./driver-rig.ts";
import { enrolment } from "./relay-rig.ts";

const closing: (() => unknown)[] = [];
afterEach(async () => {
  await stopAll();
  for (const close of closing.splice(0).reverse()) await close();
});

/** The events of a real link but the `profile-write` it tells at its first view. */
const apart = (events: RelayEvent[]) => events.filter((e) => e.do !== "profile-write");
const view = (kind: string, position = 0) => ({ do: kind, position }) as unknown as View;
const deliver = (kind: string, position = 0): AppEffect => ({
  do: "deliver",
  out: view(kind, position),
});
const rest = (): AppEffect[] => [deliver("rest")];
const incarnation: AppPersist = {
  kept: { head: undefined, putBack: false, fed: [] },
  incarnation: fill(5, 16),
};
const persist: AppEffect = { do: "persist", what: incarnation };
const emptyOutbox: AppOutbox = { pending: null, channels: [] };
const write: AppEffect = { do: "write", outbox: emptyOutbox };
const dial = (conn = 1): AppEffect => ({ do: "dial", conn, purpose: "active" });
const wake: AppEffect = { do: "wake", at: 1000 };
const stranded: RelayEvent = {
  do: "faulted",
  sentence:
    "Pardner stopped its connection: Pardner's protocol code stopped (it could not go on). Retry, or quit Pardner and open it again.",
};
const boom = (): never => {
  throw new Error("a package defect");
};

/** `body` with every `fsync` of a folder failing, or of every file when `all`. */
function failingSync(all: boolean, body: () => void) {
  const real = fs.fsyncSync;
  const failing = mock.method(fs, "fsyncSync", (fd: number) => {
    if (all || fs.fstatSync(fd).isDirectory())
      throw Object.assign(new Error("EIO"), { code: "EIO" });
    real(fd);
  });
  syncBuiltinESMExports();
  try {
    body();
  } finally {
    failing.mock.restore();
    syncBuiltinESMExports();
  }
}

// MARK: the effects, in order

test("a run of deliveries is one batch, flushed before another effect and at the end", () => {
  const profile: AppEffect = { do: "profile", bot: fill(3), profile: null };
  const link = scripted({
    start: () => [deliver("message", 0), deliver("message", 1), profile, deliver("message", 2)],
  });
  const { connection: c, events } = connection({ makeLink: link.makeLink });
  c.start();
  assert.deepEqual(events, [
    { do: "delivered", views: [view("message", 0), view("message", 1)] },
    profile,
    { do: "delivered", views: [view("message", 2)] },
  ]);
});

test("messages rule 6: the link is given the app's version, and none where the app has none", () => {
  for (const version of ["1.2.3", undefined]) {
    const link = scripted({});
    const given: (string | undefined)[] = [];
    connection({
      makeLink: (platform, options) => {
        given.push(options.version);
        return link.makeLink();
      },
      ...(version !== undefined && { version }),
    });
    assert.deepEqual(given, [version]);
  }
});

test("an empty list yields no event", () => {
  const link = scripted();
  const { connection: c, events } = connection({ makeLink: link.makeLink });
  c.start();
  assert.deepEqual(events, []);
});

test("the page, loaded and found effects are events in the list's order between the batches", () => {
  const page: AppEffect = { do: "page", page: 1, channel: fill(1), done: true };
  const told = { searched: 1, total: 1, unsearched: 0, unreadable: 0 };
  const found: AppEffect = { do: "found", run: 2, views: [], ...told };
  const link = scripted({
    start: () => [
      deliver("message", 0),
      page,
      { do: "loaded" },
      deliver("message", 1),
      found,
      deliver("deletion", 2),
      deliver("message", 3),
    ],
  });
  const { connection: c, events } = connection({ makeLink: link.makeLink });
  c.start();
  assert.deepEqual(events, [
    { do: "delivered", views: [view("message", 0)] },
    page,
    { do: "loaded" },
    { do: "delivered", views: [view("message", 1)] },
    { do: "found", run: 2, hits: [], ...told },
    { do: "delivered", views: [view("deletion", 2), view("message", 3)] },
  ]);
});

for (const ending of ["put-back", "fault"]) {
  test(`a ${ending} inside a batch ends the connection, dials nothing more and gives the store back`, async () => {
    const link = scripted({
      start: () => [deliver("message", 0), deliver(ending), deliver("message", 1), dial()],
    });
    const { connection: c, events, device: d } = connection({ makeLink: link.makeLink });
    c.start();
    assert.deepEqual(events, [
      { do: "delivered", views: [view("message", 0), view(ending), view("message", 1)] },
    ]);
    assert.equal(c.sockets, 0);
    assert.equal(await c.submit(4, fill(1), fill(2, 64)), "ended");
    c.networkUp();
    assert.deepEqual(link.names(), ["start"], "the link is called no more");
    storeOf(d, fill(4, 32)).close(); // the lock and the claim are free
  });
}

test("a refused inside a batch keeps the batch whole and does not end the connection", async () => {
  const link = scripted({
    start: () => [deliver("message", 0), deliver("refused"), deliver("message", 1)],
    submit: () => "busy",
  });
  const { connection: c, events } = connection({ makeLink: link.makeLink });
  c.start();
  assert.equal(await c.submit(4, fill(1), fill(2, 64)), "busy");
  assert.equal(events.length, 1);
});

for (const [name, last] of [
  ["recovery log", { do: "recovery-log" }],
  ["recovery fault", { do: "recovery", outcome: { fault: "head" } }],
  ["recovery refused 2", { do: "recovery", outcome: { refused: 2 } }],
  ["recovery refused 3", { do: "recovery", outcome: { refused: 3 } }],
  ["recovery refused 6", { do: "recovery", outcome: { refused: 6 } }],
  ["recovery log behind the floor", { do: "recovery", outcome: { behind: true } }],
] as unknown as [string, AppEffect][]) {
  test(`a ${name} ends the connection after the event`, async () => {
    const link = scripted({ start: () => [last, dial()] });
    const { connection: c, events } = connection({ makeLink: link.makeLink });
    c.start();
    assert.deepEqual(events, [last]);
    assert.equal(c.sockets, 0);
    assert.equal(await c.submit(4, fill(1), fill(2, 64)), "ended");
  });
}

test("a recovery's other outcomes leave the connection running", async () => {
  const outcomes = [{ code: 3 }, { refused: 5 }];
  const link = scripted({
    start: () => outcomes.map((outcome) => ({ do: "recovery", outcome }) as AppEffect),
    submit: () => "busy",
  });
  const { connection: c } = connection({ makeLink: link.makeLink });
  c.start();
  assert.equal(await c.submit(4, fill(1), fill(2, 64)), "busy");
});

// MARK: persist and write

test("a persist is written, then answered true, and what the answer gives is performed", () => {
  const link = scripted({ start: () => [persist], persisted: rest });
  const { connection: c, events, store } = connection({ makeLink: link.makeLink });
  c.start();
  assert.deepEqual(link.calls[1]?.args[0], true);
  assert.deepEqual(events, [{ do: "delivered", views: [view("rest")] }]);
  assert.deepEqual(store.load()?.incarnation, fill(5, 16));
});

test("a persist the disk refuses is answered false, and logged", () => {
  const link = scripted({ start: () => [persist] });
  const { connection: c, words } = connection({ makeLink: link.makeLink });
  failingSync(true, () => c.start());
  assert.deepEqual(link.names(), ["start", "persisted"]);
  assert.equal(link.calls[1]?.args[0], false);
  assert.deepEqual(words, ["store-write-failed"]);
});

test("a persist whose folder alone was not flushed took effect: answered true", () => {
  const link = scripted({ start: () => [persist] });
  const { connection: c, words } = connection({ makeLink: link.makeLink });
  failingSync(false, () => c.start());
  assert.equal(link.calls[1]?.args[0], true);
  assert.deepEqual(words, []);
});

test("a write of the outbox is stored, then answered; a failed one is answered false", () => {
  for (const failed of [false, true]) {
    const link = scripted({
      start: () => [write],
      written: (ok: boolean) => (ok ? [] : [{ do: "store-failed" }]),
    });
    const { connection: c, events, words, device: d } = connection({ makeLink: link.makeLink });
    if (failed) mkdirSync(join(d.folder, "outbox.json"));
    c.start();
    assert.equal(link.calls[1]?.args[0], !failed);
    assert.deepEqual(events, failed ? [{ do: "store-failed" }] : []);
    assert.deepEqual(words, failed ? ["outbox-write-failed"] : []);
    assert.equal(readdirSync(d.folder).includes("outbox.json"), true);
  }
});

for (const [name, effect, why] of [
  [
    "persist",
    { do: "persist", what: { kept: { head: { n: -1 }, putBack: false, fed: [] } } },
    "the link asked the store for a write it cannot make: a malformed head",
  ],
  [
    "write",
    { do: "write", outbox: {} },
    "the link asked the store for an outbox write it cannot make: an outbox this store does not know",
  ],
] as unknown as [string, AppEffect, string][]) {
  test(`a ${name} no link of this store could make ends the connection with its sentence`, async () => {
    const link = scripted({ start: () => [effect] });
    const { connection: c, events } = connection({ makeLink: link.makeLink });
    c.start();
    assert.deepEqual(events, [
      {
        do: "faulted",
        sentence: `Pardner stopped its connection: Pardner's protocol code stopped (${why}). Retry, or quit Pardner and open it again.`,
      },
    ]);
    assert.deepEqual(link.names(), ["start"], "neither answered nor asked again");
    assert.equal(await c.submit(4, fill(1), fill(2, 64)), "ended");
  });
}

for (const [kind, effect, answer] of [
  ["persist", persist, "persisted"],
  ["write", write, "written"],
] as const) {
  test(`a call made while a ${kind} waits reaches the link after its answer`, () => {
    const link = scripted({
      start: () => [{ do: "loaded" }, effect],
      submit: () => "busy",
    });
    const { connection: c } = connection({
      makeLink: link.makeLink,
      heard: (event, made) => {
        if (event.do !== "loaded") return;
        void made.submit(4, fill(1), fill(2, 64));
        made.networkUp();
      },
    });
    c.start();
    assert.deepEqual(link.names(), ["start", answer, "submit", "networkUp"]);
  });
}

test("a listener that throws is logged, and the persist after its event is still answered", () => {
  const link = scripted({ start: () => [{ do: "loaded" }, persist] });
  const { connection: c, words } = connection({
    makeLink: link.makeLink,
    heard: () => {
      throw new Error("a defect of the hub");
    },
  });
  c.start();
  assert.deepEqual(link.names(), ["start", "persisted"]);
  assert.deepEqual(words, ["listener-failed"]);
});

// MARK: a throw

test("a throw of the link ends that connection, logs a word and the loop goes on", async () => {
  const relay = await fakeRelay(createNodePlatform(), () => {});
  closing.push(relay.close);
  const link = scripted({
    start: () => [dial()],
    opened: () => {
      throw new Error("a hostile relay's frame");
    },
    submit: () => "busy",
  });
  const {
    connection: c,
    events,
    words,
  } = connection({
    makeLink: link.makeLink,
    port: relay.port,
    pin: new Uint8Array(relay.key),
  });
  c.start();
  await until(() => link.names().includes("closed"));
  assert.ok(words.includes("call-failed"));
  assert.ok(!events.some(isDo("faulted")), "a throw with a socket open ends that socket alone");
  assert.equal(c.sockets, 0);
  assert.equal(await c.submit(4, fill(1), fill(2, 64)), "busy", "it goes on");
});

test("a call that throws answers ended, and the connection goes on", async () => {
  let throws = true;
  const link = scripted({
    start: () => [wake],
    submit: () => {
      if (throws) throw new Error("boom");
      return "busy";
    },
  });
  const {
    connection: c,
    events,
    words,
  } = connection({ makeLink: link.makeLink, machine: new TurnedClock() });
  c.start();
  assert.equal(await c.submit(4, fill(1), fill(2, 64)), "ended");
  assert.deepEqual(words, ["call-failed"]);
  assert.deepEqual(events, [], "the timer is armed: it brings the link back");
  throws = false;
  assert.equal(await c.submit(4, fill(1), fill(2, 64)), "busy");
});

test("a link that throws at its start ends the connection with a sentence: nothing would bring it back", () => {
  const link = scripted({
    start: () => {
      throw new Error("a stored value it cannot take");
    },
  });
  const { connection: c, events } = connection({ makeLink: link.makeLink });
  c.start();
  assert.deepEqual(events, [
    {
      do: "faulted",
      sentence:
        "Pardner stopped its connection: Pardner's protocol code stopped (it could not start). Retry, or quit Pardner and open it again.",
    },
  ]);
});

test("a tick that throws in the back-off ends the connection with a sentence: no timer and no socket are left", async () => {
  const clock = new TurnedClock();
  const link = scripted({ start: () => [wake], tick: boom });
  const { connection: c, events, words } = connection({ makeLink: link.makeLink, machine: clock });
  c.start();
  clock.fire();
  assert.deepEqual(words, ["call-failed"]);
  assert.deepEqual(events, [stranded]);
  assert.equal(await c.submit(4, fill(1), fill(2, 64)), "ended");
});

test("a call that throws with no socket and no timer ends the connection with a sentence", async () => {
  const link = scripted({ submit: boom });
  const { connection: c, events } = connection({ makeLink: link.makeLink });
  c.start();
  assert.equal(await c.submit(4, fill(1), fill(2, 64)), "ended");
  assert.deepEqual(events, [stranded]);
});

test("an effect that throws is judged after the effects that follow it: a timer they arm keeps the connection", () => {
  const link = scripted({ start: () => [persist, wake], persisted: boom });
  const {
    connection: c,
    events,
    words,
  } = connection({
    makeLink: link.makeLink,
    machine: new TurnedClock(),
  });
  c.start();
  assert.deepEqual(words, ["call-failed"]);
  assert.deepEqual(events, []);
});

for (const [what, closed, faulted] of [
  ["arms a timer keeps the connection", [wake], false],
  ["arms nothing ends it", [], true],
] as const) {
  test(`a throw with an event still queued waits for it: one that ${what}`, () => {
    // A dial no socket can be made of queues its `closed`; the persist after it throws.
    const link = scripted({
      start: () => [dial(), persist],
      persisted: boom,
      closed: () => [...closed],
    });
    const { connection: c, events } = connection({
      makeLink: link.makeLink,
      port: 70_000,
      machine: new TurnedClock(),
    });
    c.start();
    assert.deepEqual(link.names(), ["start", "persisted", "closed"]);
    assert.equal(events.some(isDo("faulted")), faulted);
  });
}

// MARK: the socket

test("a paced send is reported once written, and an unpaced one is not", async () => {
  const got: number[] = [];
  const relay = await fakeRelay(createNodePlatform(), (_reply, count) => got.push(count));
  closing.push(relay.close);
  const bytes = fill(1, 8);
  const link = scripted({
    start: () => [dial()],
    opened: () => [
      { do: "send", conn: 1, bytes },
      { do: "send", conn: 1, bytes, paced: true },
    ],
  });
  const { connection: c } = connection({
    makeLink: link.makeLink,
    port: relay.port,
    pin: new Uint8Array(relay.key),
  });
  c.start();
  await until(() => link.names().includes("sent") && got.length > 0);
  await delay(50);
  assert.equal(link.names().filter((name) => name === "sent").length, 1);
});

test("a dial no socket can be made of is unreached, and the link hears it closed", () => {
  const link = scripted({ start: () => [dial()] });
  const { connection: c, events, words } = connection({ makeLink: link.makeLink, port: 70_000 });
  c.start();
  assert.deepEqual(events, [
    { do: "dialing", purpose: "active" },
    { do: "unreached", otherKey: false },
  ]);
  assert.deepEqual(link.names(), ["start", "closed"]);
  assert.deepEqual(words, ["dial-failed"]);
});

test("failed dials leave no socket, and say no other key", async () => {
  const { connection: c, events } = connection({ constants: { first: 30, max: 60 } });
  c.start();
  await until(() => events.filter(isDo("dialing")).length >= 6);
  assert.ok(c.sockets <= 1, "only the dial in progress holds a socket");
  const unreached = events.filter(isDo("unreached"));
  assert.ok(unreached.length > 0);
  assert.ok(unreached.every((e) => e.do === "unreached" && !e.otherKey));
});

test("a dial the patience ends is unreached once, with no other key", async () => {
  const server = await silent();
  closing.push(server.close);
  const {
    connection: c,
    events,
    wait,
    words,
  } = connection({
    port: server.port,
    constants: { first: 60_000, max: 60_000, patience: 300 },
  });
  c.start();
  await wait(isDo("unreached"));
  await delay(200);
  assert.deepEqual(apart(events), [
    { do: "dialing", purpose: "active" },
    { do: "unreached", otherKey: false },
  ]);
  assert.equal(c.sockets, 0);
  assert.deepEqual(words, ["connection-dropped"]);
});

test("testAWrongPinIsRefusedBeforeAnyFrame: nothing is sent to a relay with another key", async () => {
  let sent = 0;
  const relay = await fakeRelay(createNodePlatform(), () => sent++);
  closing.push(relay.close);
  const link = spied();
  const {
    connection: c,
    events,
    wait,
    words,
  } = connection({
    port: relay.port,
    constants: { first: 100, max: 200 },
    makeLink: link.makeLink,
  });
  c.start();
  const first = await wait(isDo("unreached"));
  assert.deepEqual(events[first], { do: "unreached", otherKey: true });
  await wait(isDo("dialing"), first);
  assert.ok(!events.some((e) => e.do === "reached" || e.do === "delivered"));
  assert.equal(sent, 0);
  assert.ok(words.includes("relay-other-key"));
});

test("a network that comes back cuts the back-off short", async () => {
  let changed = () => {};
  let watching = 0;
  const {
    connection: c,
    events,
    wait,
  } = connection({
    constants: { first: 60_000, max: 60_000 },
    machine: {
      onNetworkUp: (tell) => {
        changed = tell;
        watching++;
        return () => watching--;
      },
    },
  });
  c.start();
  const unreached = await wait(isDo("unreached"));
  await delay(100);
  assert.equal(events.filter(isDo("dialing")).length, 1, "the back-off holds the next dial");
  changed();
  await wait(isDo("dialing"), unreached);
  assert.equal(watching, 1);
  await c.stop();
  assert.equal(watching, 0, "the watch goes with the connection");
});

test("an enrolment on a running connection dials at once; one that cannot be framed changes nothing", async () => {
  const { connection: c, events, wait } = connection({ constants: { first: 20_000, max: 40_000 } });
  c.start();
  const unreached = await wait(isDo("unreached"));
  const value = (secret: number) => ({
    secret: fill(0, secret),
    signed: fill(0, 120),
    sig: fill(0, 64),
  });
  assert.equal(await c.enrol(value(5)), false);
  await delay(100);
  assert.equal(events.filter(isDo("dialing")).length, 1);
  assert.equal(await c.enrol(value(32)), true);
  await wait(isDo("dialing"), unreached);
  await c.stop();
  assert.equal(await c.enrol(value(32)), false, "an ended connection takes nothing");
});

test("an item past the frame limit is invalid", async () => {
  const { connection: c } = connection();
  c.start();
  assert.equal(await c.submit(4, fill(0, 1_100_000), fill(0, 64)), "invalid");
});

// MARK: start, stop and the store's claim

test("a stop before the start ends the connection for good", async () => {
  const { connection: c, events, device: d } = connection();
  const early = c.submit(4, fill(1), fill(2, 64));
  await c.stop();
  assert.equal(await early, "ended", "a call queued before the start is answered");
  c.start();
  assert.equal(await c.submit(4, fill(1), fill(2, 64)), "ended");
  await delay(100);
  assert.deepEqual(events, [], "a stopped connection never dials");
  await c.stop();
  storeOf(d, fill(4, 32)).close();
});

test("a call made before the start is answered once the link has started", async () => {
  const link = scripted({ submit: () => "busy" });
  const { connection: c } = connection({ makeLink: link.makeLink });
  const early = c.submit(4, fill(1), fill(2, 64));
  assert.deepEqual(link.names(), []);
  c.start();
  c.start(); // a second start does nothing
  assert.equal(await early, "busy");
  assert.deepEqual(link.names(), ["start", "submit"]);
});

test("nothing is told once stop was called, also from inside an event, and nothing is dialled", async () => {
  const link = scripted({
    start: () => [{ do: "loaded" }, deliver("message"), dial()],
    stop: () => [deliver("message"), { do: "loaded" }],
  });
  let stopping: Promise<void> | undefined;
  const { connection: c, events } = connection({
    makeLink: link.makeLink,
    heard: (_event, made) => {
      stopping ??= made.stop();
    },
  });
  c.start();
  await stopping;
  assert.deepEqual(events, [{ do: "loaded" }]);
  assert.equal(c.sockets, 0);
  assert.deepEqual(link.names(), ["start", "stop"]);
});

test("a stop from inside `dialing` makes no socket", async () => {
  const link = scripted({ start: () => [dial()] });
  let stopping: Promise<void> | undefined;
  // A dial on this port would be logged as failed: no socket can be made of it.
  const { connection: c, words } = connection({
    makeLink: link.makeLink,
    port: 70_000,
    heard: (_event, made) => {
      stopping ??= made.stop();
    },
  });
  c.start();
  await stopping;
  assert.deepEqual(words, []);
  assert.equal(c.sockets, 0);
});

test("a stop that the link throws at still ends the connection", async () => {
  const link = scripted({
    stop: () => {
      throw new Error("boom");
    },
  });
  const { connection: c, device: d } = connection({ makeLink: link.makeLink });
  c.start();
  await c.stop();
  storeOf(d, fill(4, 32)).close();
});

test("a second connection on one store is refused, until the first ended", async () => {
  const { connection: c, device: d, store } = connection();
  assert.throws(() => connection({ device: d, store }), StoreClaimed);
  await c.stop();
  assert.throws(() => connection({ device: d, store }), StoreClaimed, "closed with its connection");
});

test("a store of other keys or another relay is refused, and a link that cannot be made gives the claim back", () => {
  const d = device();
  const store = storeOf(d, fill(4, 32));
  assert.throws(() => connection({ device: d, store, pin: fill(5, 32) }), LinkStoreMismatch);
  assert.throws(
    () =>
      connection({
        device: d,
        store,
        enrol: { secret: fill(0, 3), signed: fill(0), sig: fill(0) },
      }),
    RangeError,
  );
  assert.throws(
    () =>
      connection({
        device: d,
        store,
        recover: { key: { id: fill(0, 3), sign: "r", receiving: "r2" } },
      }),
    /recovery/,
  );
  store.claim();
  store.close();
});

test("a stored put-back is told and nothing is dialled", () => {
  const d = device();
  const first = storeOf(d, fill(4, 32));
  first.write({
    kept: { head: undefined, putBack: true, fed: [] },
  });
  first.close();
  const { connection: c, events } = connection({ device: d });
  c.start();
  assert.deepEqual(apart(events), [{ do: "delivered", views: [{ do: "put-back" }] }]);
});

test("what a store started again from is logged", () => {
  const d = device();
  const first = storeOf(d, fill(4, 32));
  first.close();
  fs.writeFileSync(join(d.folder, "outbox.json"), "not json", { mode: 0o600 });
  const { words } = connection({ device: d });
  assert.deepEqual(words, ["outbox-restarted"]);
});

// MARK: the copy (local copy design 6)

const copyFolder = () => join(tempDirSync("pardner-test-driver-copy-"), "copy");
const copyAt = (folder: string) => new CopyStore(testHost(), folder, () => {});

test("the link is given a copy over the connection's folder, and none where there is no folder", () => {
  for (const copy of [copyAt(copyFolder()), undefined]) {
    const given: boolean[] = [];
    const link = scripted();
    const { connection: c } = connection({
      makeLink: (_, options) => {
        given.push(options.copy !== undefined);
        return link.makeLink();
      },
      ...(copy && { copy }),
    });
    c.start();
    assert.deepEqual(given, [copy !== undefined]);
    assert.deepEqual(link.names(), copy ? ["start", "saveCopy"] : ["start"]);
  }
});

test("the copy is saved after each event, once the store answered its persist and its outbox write", () => {
  const link = scripted({ start: () => [persist], persisted: () => [write] });
  const { connection: c } = connection({ makeLink: link.makeLink, copy: copyAt(copyFolder()) });
  c.start();
  c.networkUp();
  assert.deepEqual(
    link.calls.map(({ name, args }) => (name === "saveCopy" ? [name, ...args] : [name])),
    [
      ["start"],
      ["persisted"],
      ["written"],
      ["saveCopy", false],
      ["networkUp"],
      ["saveCopy", false],
    ],
  );
});

test("a stop saves the copy whatever came since, before the link ends, and gives the folder back", async () => {
  const folder = copyFolder();
  const link = scripted();
  const { connection: c } = connection({ makeLink: link.makeLink, copy: copyAt(folder) });
  c.start();
  await c.stop();
  assert.deepEqual(
    link.calls.slice(2).map(({ name, args }) => (name === "saveCopy" ? [name, ...args] : [name])),
    [["saveCopy", true], ["stop"]],
  );
  copyAt(folder).close();
});

test("a connection that a fault, a relay put back or a throw ends saves no copy, and gives the folder back", () => {
  for (const ending of ["fault", "put-back", "throw"]) {
    const folder = copyFolder();
    const link = scripted({ start: () => (ending === "throw" ? boom() : [deliver(ending)]) });
    const { connection: c } = connection({ makeLink: link.makeLink, copy: copyAt(folder) });
    c.start();
    assert.deepEqual(link.names(), ["start"], ending);
    copyAt(folder).close();
  }
});

test("a connection stopped before its start gives the copy's folder back", async () => {
  const folder = copyFolder();
  const { connection: c } = connection({ copy: copyAt(folder) });
  await c.stop();
  copyAt(folder).close();
});

test("the copy is saved when asked, and the ask is answered once it is; an ended connection answers at once", async () => {
  const link = scripted();
  const { connection: c } = connection({ makeLink: link.makeLink, copy: copyAt(copyFolder()) });
  c.start();
  await c.saveCopy();
  assert.deepEqual(link.calls[2], { name: "saveCopy", args: [true] });
  await c.stop();
  const calls = link.calls.length;
  await c.saveCopy();
  assert.equal(link.calls.length, calls);

  const bare = scripted();
  const { connection: none } = connection({ makeLink: bare.makeLink });
  none.start();
  await none.saveCopy();
  assert.deepEqual(bare.names(), ["start"], "with no copy there is nothing to save");
});

test("a copy left by its owner is saved no more, from the event that made them leave it to the stop", async () => {
  const folder = copyFolder();
  const link = scripted({ start: rest });
  const { connection: c } = connection({
    makeLink: link.makeLink,
    copy: copyAt(folder),
    heard: (_, made) => made.leaveCopy(),
  });
  c.start();
  c.networkUp();
  await c.saveCopy();
  await c.stop();
  assert.deepEqual(link.names(), ["start", "networkUp", "stop"]);
  copyAt(folder).close();
});

test("a submit's answer is heard before the copy is saved after it", async () => {
  const link = scripted({
    start: rest,
    submit: () => ({ request: 1, effects: [{ do: "answer", request: 1, code: 5 }] }),
  });
  const { connection: c } = connection({ makeLink: link.makeLink, copy: copyAt(copyFolder()) });
  c.start();
  const from = link.calls.length;
  const answered = await c.submit(1, fill(1), fill(2, 64), (answer) => {
    if (answer === 5) c.leaveCopy();
  });
  assert.equal(answered, 5);
  assert.deepEqual(link.names().slice(from), ["submit"]);
  await c.stop();
});

// MARK: the one timer (design 2.4)

test("a timer that fires early still ticks and re-arms", async () => {
  // The back-off dial and the patience, against a server that never speaks.
  const server = await silent();
  closing.push(server.close);
  const clock = new TurnedClock(1.5);
  const link = spied();
  const {
    connection: c,
    events,
    wait,
  } = connection({
    port: server.port,
    machine: clock,
    makeLink: link.makeLink,
  });
  c.start();
  const ticks = () => link.calls.filter((call) => call.name === "tick");
  assert.equal(clock.armed?.due, 30_000, "the dial's patience");
  clock.fire(); // 1.5 ms early
  assert.ok((ticks()[0]?.args[0] as number) >= 30_000, "the tick is not before its deadline");
  await wait(isDo("unreached"));
  assert.equal(clock.armed?.due, 31_000, "the back-off");
  clock.fire();
  assert.equal(events.filter(isDo("dialing")).length, 2, "the back-off dial");
  assert.equal(clock.armed?.due, 61_000, "the patience of 30 s");
  const before = events.length;
  clock.fire();
  await wait(isDo("unreached"), before);
  assert.ok(clock.armed, "a timer is armed again");
  await c.stop();
  assert.equal(clock.armed, undefined, "the timer goes with the connection");
});

test("a probe at rest goes on a timer that fired early", { timeout: 300_000 }, async () => {
  const relay = new RelayProcess();
  closing.push(() => relay.close());
  const target = await relay.open();
  const d = device();
  const { enrol, person } = enrolment(d, target);
  const clock = new TurnedClock(1.5);
  const link = spied();
  const { connection: c, wait } = connection({
    device: d,
    port: target.port,
    pin: target.relay,
    person,
    enrol,
    machine: clock,
    makeLink: link.makeLink,
  });
  c.start();
  await wait((e: RelayEvent) => e.do === "loaded");
  await until(
    () => clock.armed?.due === 600_000,
    20,
    () => `armed at ${clock.armed?.due}`,
  );
  const reads = () =>
    link.calls.filter((call) => call.name === "tick" || call.name === "received").length;
  const mark = reads();
  const sends = () => link.effects().filter((fx) => fx.do === "send").length;
  const sent = sends();
  clock.fire(); // 1.5 ms early
  assert.equal(sends(), sent + 1, "the probe's read is sent");
  await until(
    () => reads() > mark + 1,
    20,
    () => "no answer to the probe",
  );
  assert.ok(clock.armed, "and the timer is armed again");
});

// MARK: the push registration taken back (iPhone push design 11.1)

const registration = {
  token: fill(5),
  environment: "sandbox" as const,
  topic: "io.example.app",
  key: fill(4, 32),
};

/**
 * A connection over a link that holds a registration: `withdrawPush` sets a name, `networkUp` performs the effects `answer`
 * holds, and `event` is a call that brings nothing. `at` changes what the link reads and whether the space is moving.
 */
function withdrawing(at: Partial<{ state: object | undefined; moving: boolean }> = {}) {
  const made = fill(1, 16);
  const next = { effects: [] as AppEffect[] };
  const now = {
    state: { registration, pending: undefined, refused: false } as object | undefined,
    moving: true,
    ...at,
  };
  const link = scripted({
    pushState: () => now.state,
    setPush: () => ({ name: made, effects: [] }),
    spaceMoving: () => now.moving,
    networkUp: () => next.effects,
  });
  const { connection: c, events } = connection({ makeLink: link.makeLink });
  c.start();
  const answered = c.withdrawPush();
  const event = (effects: AppEffect[] = []) => {
    next.effects = effects;
    c.networkUp();
  };
  /** The relay's answer to `name`. */
  const answer = (code: number | "unanswered", name = made) =>
    event([{ do: "device-name-answered", name, code }]);
  const sets = () =>
    link.calls.filter((call) => call.name === "setPush").map((call) => call.args[0]);
  return { c, events, now, answered, event, answer, sets };
}

/** What `answered` holds by now: "waiting" while it holds nothing. */
const settled = (answered: Promise<boolean>) =>
  Promise.race([answered, Promise.resolve("waiting" as const)]);

test("a registration is taken back with a name that holds none, `true` once the relay takes it", async () => {
  const w = withdrawing();
  assert.deepEqual(w.sets(), [undefined]);
  w.answer(0, fill(2, 16));
  assert.equal(await settled(w.answered), "waiting", "another name's answer is not this one's");
  w.answer(0);
  assert.equal(await w.answered, true);
  assert.deepEqual(w.events, [], "the answer is the connection's own");
});

for (const code of [1, "unanswered"] as const) {
  test(`a relay that answers ${code} did not take it`, async () => {
    const w = withdrawing();
    w.answer(code);
    assert.equal(await w.answered, false);
  });
}

test("a name nothing can take to the relay answers at once, as does one whose connection drops", async () => {
  assert.equal(await withdrawing({ moving: false }).answered, false);
  const w = withdrawing();
  assert.equal(await settled(w.answered), "waiting");
  w.now.moving = false;
  w.event();
  assert.equal(await w.answered, false);
});

test("with the reading not at rest the withdrawal waits, and queues the name once it is", async () => {
  const w = withdrawing({ state: undefined });
  w.event();
  assert.equal(await settled(w.answered), "waiting");
  assert.deepEqual(w.sets(), []);
  w.now.state = { registration, pending: undefined, refused: false };
  w.event();
  w.event();
  assert.deepEqual(w.sets(), [undefined], "queued once");
  w.answer(0);
  assert.equal(await w.answered, true);
});

test("behind a registration on its way the withdrawal waits its turn", async () => {
  const ahead = fill(2, 16);
  const pending = { name: ahead, registration };
  const w = withdrawing({ state: { registration: undefined, pending, refused: false } });
  assert.deepEqual(w.sets(), [undefined]);
  w.answer(0, ahead);
  assert.equal(await settled(w.answered), "waiting");
  w.answer(0);
  assert.equal(await w.answered, true);
});

// The pending name holds none, but the answer to it may have come already, or its registration was never read back.
for (const [when, held] of [
  ["a removal the relay answered and nobody read back", registration],
  ["a first registration taken back before it was read back", undefined],
] as const) {
  test(`after ${when}, the withdrawal queues its own name and waits for that answer`, async () => {
    const pending = { name: fill(2, 16), registration: undefined };
    const w = withdrawing({ state: { registration: held, pending, refused: false } });
    assert.deepEqual(w.sets(), [undefined]);
    assert.equal(await settled(w.answered), "waiting");
    w.answer(0);
    assert.equal(await w.answered, true);
  });
}

test("a connection that drops or stops while the withdrawal waits answers, with nothing queued", async () => {
  const dropped = withdrawing({ state: undefined });
  dropped.now.moving = false;
  dropped.event();
  assert.equal(await dropped.answered, false);
  assert.deepEqual(dropped.sets(), []);
  const stopped = withdrawing({ state: undefined });
  await stopped.c.stop();
  assert.equal(await stopped.answered, false);
  assert.deepEqual(stopped.sets(), []);
});

test("a relay with no registration to take back answers at the rest the withdrawal waited for", async () => {
  const w = withdrawing({ state: undefined });
  w.now.state = { registration: undefined, pending: undefined, refused: false };
  w.event();
  assert.equal(await w.answered, false);
  assert.deepEqual(w.sets(), []);
});

test("a stopped connection answers that nothing was taken", async () => {
  const w = withdrawing();
  await w.c.stop();
  assert.equal(await w.answered, false);
  assert.equal(await w.c.withdrawPush(), false);
});

test("with nothing to take back, and with a name the relay refuses, nothing is set", async () => {
  const states = [
    { state: undefined, moving: false },
    { state: { registration: undefined, pending: undefined, refused: false } },
    { state: { registration, pending: undefined, refused: true } },
  ];
  for (const at of states) {
    const w = withdrawing(at);
    assert.equal(await w.answered, false, JSON.stringify(at));
    assert.deepEqual(w.sets(), []);
  }
});

test("a registration that goes and was not read back yet is taken back too", async () => {
  const pending = { name: fill(2, 16), registration };
  const w = withdrawing({ state: { registration: undefined, pending, refused: false } });
  assert.deepEqual(w.sets(), [undefined]);
  w.answer(0);
  assert.equal(await w.answered, true);
});
