/**
 * The driver's calls (P1 design 2.4, 2.7): each one the connection offers, what it
 * hands the link and what it answers, with a link that says what each test scripts; and what the real
 * link answers before it has read anything.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import type { RelayConnection } from "../../../app/link/connection.ts";
import type { AppEffect, AppOutbox } from "../../../src/protocol/index.ts";
import { connection, fill, scripted, stopAll, TurnedClock } from "./driver-rig.ts";

afterEach(stopAll);

const emptyOutbox: AppOutbox = { pending: null, channels: [], faults: [] };
const write: AppEffect = { do: "write", outbox: emptyOutbox };
const channel = fill(1);
const name = fill(2, 16);
const root = { device: fill(2), name: fill(3, 16) };
const draft = { kind: 1, content: '{"text":"hi"}' };
const pairing = {
  device: { kind: "app" as const, signing: fill(4, 65), receiving: fill(5, 65) },
  proof: fill(6, 64),
};

/** A started connection over a link that answers as `script` says, with a timer armed as a link at work has. */
function running(script: Parameters<typeof scripted>[0]) {
  const link = scripted({ start: () => [{ do: "wake", at: 1000 }], ...script });
  const made = connection({ makeLink: link.makeLink, machine: new TurnedClock() });
  made.connection.start();
  /** The arguments of the one call of `method`, without the time the link is given last. */
  const given = (method: string) => link.calls.find((call) => call.name === method)?.args;
  return { ...made, link, given };
}

// MARK: the app's outbox

const OUTBOX: [string, string, (c: RelayConnection) => Promise<unknown>, unknown[]][] = [
  ["send", "send", (c) => c.send(channel, draft), [channel, draft]],
  ["setName", "setName", (c) => c.setName(14, channel, "general"), [14, channel, "general"]],
  ["setProfile", "setProfile", (c) => c.setProfile({ name: "Alice" }), [{ name: "Alice" }]],
  [
    "arrange",
    "arrange",
    (c) => c.arrange({ type: "section-remove", section: "ab" }),
    [{ type: "section-remove", section: "ab" }],
  ],
  ["deleteMessages", "deleteMessages", (c) => c.deleteMessages(channel, [root]), [channel, [root]]],
  ["deleteChannel", "deleteChannel", (c) => c.deleteChannel(channel), [channel]],
];

for (const [method, called, call, args] of OUTBOX) {
  test(`${method} answers queued once its change is stored, with the item's name`, async () => {
    const {
      connection: c,
      given,
      link,
    } = running({ [called]: () => ({ name, effects: [write] }) });
    assert.deepEqual(await call(c), { is: "queued", name });
    assert.deepEqual(given(called)?.slice(0, args.length), args);
    assert.deepEqual(link.names(), ["start", called, "written"]);
  });

  test(`${method} answers the link's refusal`, async () => {
    const { connection: c, link } = running({ [called]: () => "not-ready" });
    assert.deepEqual(await call(c), { is: "refused", why: "not-ready" });
    assert.deepEqual(link.names(), ["start", called]);
  });
}

test("a call whose own write fails answers not-saved; a later write of the chain does not change its answer", async () => {
  for (const failing of [1, 2]) {
    let writes = 0;
    const made = running({
      send: () => ({ name, effects: [write] }),
      // The second write follows the first's answer, as an item built after it is queued.
      written: () => {
        if (++writes === 1) {
          if (failing === 2) fs.mkdirSync(join(made.device.folder, "outbox.json.tmp"));
          return [write];
        }
        return [];
      },
    });
    if (failing === 1) fs.mkdirSync(join(made.device.folder, "outbox.json"));
    const answer = await made.connection.send(channel, draft);
    assert.deepEqual(answer, failing === 1 ? { is: "not-saved" } : { is: "queued", name });
    assert.deepEqual(
      made.link.calls.filter((call) => call.name === "written").map((call) => call.args[0]),
      failing === 1 ? [false, false] : [true, false],
    );
    await made.connection.stop();
  }
});

test("createChannel answers the channel, also when its write failed, and the link's refusal", async () => {
  const made = running({ createChannel: () => ({ channel, effects: [write] }) });
  assert.deepEqual(await made.connection.createChannel("general"), { is: "created", channel });
  assert.deepEqual(made.given("createChannel")?.[0], { name: "general" });
  fs.rmSync(join(made.device.folder, "outbox.json"));
  fs.mkdirSync(join(made.device.folder, "outbox.json"));
  assert.deepEqual(await made.connection.createChannel("general"), { is: "not-saved", channel });
  const refused = running({ createChannel: () => "busy" });
  assert.deepEqual(await refused.connection.createChannel("x"), { is: "refused", why: "busy" });
});

// MARK: the devices and the recovery

test("build checks a pairing, or builds an add or a remove and sends nothing", async () => {
  const entry = { signed: fill(7, 100), sig: fill(8, 64), id: fill(9) };
  const {
    connection: c,
    given,
    link,
  } = running({
    checkPairing: () => ({ ok: true }),
    addDevice: () => ({ ok: true, value: entry }),
    removeDevice: () => ({ ok: false, error: "busy" }),
  });
  assert.deepEqual(await c.build({ act: "check", ...pairing }), { is: "checked" });
  assert.deepEqual(await c.build({ act: "add", ...pairing }), { is: "built", entry });
  assert.deepEqual(await c.build({ act: "remove", target: fill(3) }), {
    is: "refused",
    why: "busy",
  });
  assert.deepEqual(given("checkPairing")?.[0], pairing);
  assert.deepEqual(given("addDevice")?.[0], pairing);
  assert.deepEqual(given("removeDevice")?.[0], fill(3));
  assert.deepEqual(link.names(), ["start", "checkPairing", "addDevice", "removeDevice"]);
  const refused = running({ checkPairing: () => ({ ok: false, error: "proof" }) });
  assert.deepEqual(await refused.connection.build({ act: "check", ...pairing }), {
    is: "refused",
    why: "proof",
  });
});

test("holdRecovery performs what the held key opens, and says whether the link took it", async () => {
  const identity = { id: fill(1), receiving: "recovery.receive" };
  const {
    connection: c,
    events,
    given,
  } = running({
    holdRecovery: () => ({ ok: true, effects: [{ do: "loaded" }] }),
  });
  assert.equal(await c.holdRecovery(identity), true);
  assert.deepEqual(events, [{ do: "loaded" }]);
  assert.deepEqual(given("holdRecovery")?.[0], identity);
  const refused = running({ holdRecovery: () => ({ ok: false, error: "bad-input" }) });
  assert.equal(await refused.connection.holdRecovery(identity), false);
});

test("the readings of the recovery and of a channel's members are the link's own", async () => {
  const epochs = [{ channel, epoch: fill(2), open: true, space: false }];
  const { connection: c, given } = running({
    epochs: () => epochs,
    recoveries: () => [fill(3)],
    currentRecovery: () => fill(3),
    aloneIn: () => true,
    ownAloneNamed: () => [channel],
  });
  assert.deepEqual(await c.recoveryReading(), {
    epochs,
    recoveries: [fill(3)],
    current: fill(3),
  });
  assert.equal(await c.aloneIn(channel), true);
  assert.deepEqual(await c.ownAloneNamed("Panels"), [channel]);
  assert.deepEqual(given("aloneIn"), [channel]);
  assert.deepEqual(given("ownAloneNamed"), ["Panels"]);
});

// MARK: a file

const blob = fill(5);
const chunk = (offset: number, bytes: number[]): AppEffect => ({
  do: "blob",
  request: 7,
  size: 4,
  offset,
  chunk: new Uint8Array(bytes),
});
const answered = (code: number | "unanswered"): AppEffect => ({ do: "answer", request: 7, code });
const gets = (effects: AppEffect[], openFile?: () => unknown) => ({
  getBlob: () => ({ request: 7, effects }),
  ...(openFile && { openFile }),
});

test("a file is gathered frame by frame and opened by the link", async () => {
  const bytes = fill(9, 2);
  const { connection: c, given } = running(
    gets([chunk(0, [1, 2]), chunk(2, [3, 4]), answered(0)], () => ({ ok: true, value: bytes })),
  );
  assert.deepEqual(await c.fetch(channel, blob), { is: "file", bytes });
  assert.deepEqual(given("getBlob")?.slice(0, 2), [channel, blob]);
  assert.deepEqual(given("openFile"), [channel, blob, new Uint8Array([1, 2, 3, 4])]);
});

for (const [what, script, outcome] of [
  ["the relay lacks it", gets([answered(5)]), "gone"],
  ["the link ends with the get unanswered", gets([answered("unanswered")]), "ended"],
  ["a frame is out of order", gets([chunk(2, [3, 4]), answered(0)]), "gone"],
  ["a frame is repeated", gets([chunk(0, [1, 2]), chunk(0, [1, 2]), answered(0)]), "gone"],
  [
    "its hash, key or length fails",
    gets([answered(0)], () => ({ ok: false, error: "open-failed" })),
    "gone",
  ],
  [
    "the package no longer holds its key",
    gets([answered(0)], () => ({ ok: false, error: "unknown" })),
    "ended",
  ],
  ["its id is of another shape", { getBlob: () => "bad-input" }, "gone"],
  ["no opened message names it yet", { getBlob: () => "unknown" }, "ended"],
  ["the link takes no get now", { getBlob: () => "busy" }, "ended"],
  [
    "opening it throws",
    gets([answered(0)], () => {
      throw new Error("boom");
    }),
    "ended",
  ],
] as [string, Parameters<typeof scripted>[0], string][]) {
  test(`a fetch is ${outcome} when ${what}`, async () => {
    const { connection: c } = running(script);
    assert.deepEqual(await c.fetch(channel, blob), { is: outcome });
  });
}

test("two gets at once each gather their own frames", async () => {
  const frame = (request: number, offset: number, byte: number): AppEffect => ({
    do: "blob",
    request,
    size: 2,
    offset,
    chunk: new Uint8Array([byte]),
  });
  const end = (request: number): AppEffect => ({ do: "answer", request, code: 0 });
  let request = 0;
  const { connection: c } = running({
    getBlob: () => {
      request++;
      if (request === 1) return { request: 1, effects: [frame(1, 0, 1)] };
      return {
        request: 2,
        effects: [frame(2, 0, 8), frame(1, 1, 2), frame(2, 1, 9), end(1), end(2)],
      };
    },
    openFile: (_channel: never, _blob: never, sealed: never) => ({ ok: true, value: sealed }),
  });
  assert.deepEqual(await Promise.all([c.fetch(channel, blob), c.fetch(channel, blob)]), [
    { is: "file", bytes: new Uint8Array([1, 2]) },
    { is: "file", bytes: new Uint8Array([8, 9]) },
  ]);
});

test("a fetch still waiting when the connection ends is ended", async () => {
  const { connection: c } = running(gets([chunk(0, [1, 2])]));
  const fetching = c.fetch(channel, blob);
  await c.stop();
  assert.deepEqual(await fetching, { is: "ended" });
});

// MARK: pages and search

test("a page is asked, its effects performed before the answer", async () => {
  const done: AppEffect = { do: "page", page: 3, channel, done: true };
  const {
    connection: c,
    events,
    given,
  } = running({
    page: () => ({ page: 3, effects: [done] }),
  });
  assert.deepEqual(await c.page(channel, root), { is: "asked", page: 3 });
  assert.deepEqual(events, [done]);
  assert.deepEqual([given("page")?.[0], given("page")?.[2]], [channel, root]);
});

test("a drop that let go of messages tells which, before it answers", async () => {
  const { connection: c, events, given } = running({ drop: () => [root] });
  await c.drop(channel, 5, [root]);
  assert.deepEqual(events, [{ do: "dropped", channel, gone: [root] }]);
  assert.deepEqual(given("drop"), [channel, 5, [root]]);
});

test("a search lists its candidates, opens a batch and stops", async () => {
  const candidate = { position: 4 };
  const found: AppEffect = { do: "found", run: 1, done: true };
  const {
    connection: c,
    events,
    given,
    link,
  } = running({
    searchCandidates: () => [candidate],
    searchOpen: () => ({ effects: [found] }),
    floor: () => 12,
  });
  assert.deepEqual(await c.searchCandidates({ channel }, { since: 1 }), {
    is: "candidates",
    list: [candidate],
  });
  assert.deepEqual(await c.searchOpen(1, [4]), { is: "asked" });
  await c.searchStop(1);
  assert.equal(await c.floor(channel, root), 12);
  assert.deepEqual(events, [found]);
  assert.deepEqual(given("searchCandidates")?.slice(0, 2), [{ channel }, { since: 1 }]);
  assert.deepEqual(given("searchOpen")?.slice(0, 2), [1, [4]]);
  assert.deepEqual(given("searchStop"), [1]);
  assert.deepEqual(given("floor"), [channel, root, undefined]);
  assert.equal(link.names().at(-1), "floor");
});

test("a search's list carries the number of channels the link could not read, asked after the list, and only when there is one", async () => {
  const candidate = { position: 4 };
  const {
    connection: c,
    link,
    given,
  } = running({
    searchCandidates: () => [candidate],
    searchUnreadable: () => 2,
  });
  assert.deepEqual(await c.searchCandidates({ channel }, {}), {
    is: "candidates",
    list: [candidate],
    unreadable: 2,
  });
  assert.deepEqual(given("searchUnreadable"), [{ channel }]);
  assert.deepEqual(link.names(), ["start", "searchCandidates", "searchUnreadable"]);
  const none = running({ searchCandidates: () => [candidate], searchUnreadable: () => 0 });
  assert.deepEqual(await none.connection.searchCandidates({}, {}), {
    is: "candidates",
    list: [candidate],
  });
  const refused = running({ searchCandidates: () => "bad-input", searchUnreadable: () => 1 });
  assert.deepEqual(await refused.connection.searchCandidates({}, {}), {
    is: "refused",
    why: "bad-input",
  });
  assert.deepEqual(refused.link.names(), ["start", "searchCandidates"], "a refusal counts nothing");
});

test("through the real link, before it has read anything, pages and searches are not ready", async () => {
  const { connection: c, events } = connection();
  c.start();
  assert.deepEqual(await c.page(channel), { is: "refused", why: "not-ready" });
  assert.deepEqual(await c.page(channel, root), { is: "refused", why: "not-ready" });
  const floor = await c.floor(channel);
  assert.equal(typeof floor, "number");
  assert.equal(await c.floor(channel, root), floor, "a thread with no floor has its channel's");
  await c.drop(channel, 5, [root]);
  const notReady = { is: "refused", why: "not-ready" };
  assert.deepEqual(await c.searchCandidates({}, { from: [fill(5)], since: 1 }), notReady);
  assert.deepEqual(await c.searchCandidates({ channel, root }, {}), notReady);
  assert.deepEqual(await c.searchOpen(1, [4, 2]), notReady);
  await c.searchStop(1);
  assert.deepEqual(await c.send(channel, draft), { is: "refused", why: "not-member" });
  assert.deepEqual(await c.createChannel("general"), { is: "refused", why: "not-ready" });
  assert.deepEqual(await c.build({ act: "remove", target: fill(3) }), {
    is: "refused",
    why: "busy",
  });
  assert.ok(!events.some((e) => e.do === "dropped"));
});

// MARK: an ended connection

/** Every call, and what it answers when the connection cannot take it. */
const EVERY: [string, (c: RelayConnection) => Promise<unknown>, unknown][] = [
  ["submit", (c) => c.submit(4, fill(1), fill(2, 64)), "ended"],
  ["enrol", (c) => c.enrol({ secret: fill(1), signed: fill(2, 99), sig: fill(3, 64) }), false],
  ["build", (c) => c.build({ act: "add", ...pairing }), { is: "ended" }],
  ["createChannel", (c) => c.createChannel("general"), { is: "ended" }],
  ...OUTBOX.map(([method, , call]): [string, (c: RelayConnection) => Promise<unknown>, unknown] => [
    method,
    call,
    { is: "ended" },
  ]),
  ["holdRecovery", (c) => c.holdRecovery({ id: fill(1), receiving: "r" }), false],
  ["recoveryReading", (c) => c.recoveryReading(), null],
  ["aloneIn", (c) => c.aloneIn(channel), false],
  ["ownAloneNamed", (c) => c.ownAloneNamed("Panels"), []],
  ["fetch", (c) => c.fetch(channel, blob), { is: "ended" }],
  ["page", (c) => c.page(channel), { is: "ended" }],
  ["floor", (c) => c.floor(channel), null],
  ["drop", (c) => c.drop(channel, 1, []), undefined],
  ["searchCandidates", (c) => c.searchCandidates({}, {}), { is: "ended" }],
  ["searchOpen", (c) => c.searchOpen(1, [1]), { is: "ended" }],
  ["searchStop", (c) => c.searchStop(1), undefined],
];

test("every call queued when the connection ends is answered, and so is every call after it", async () => {
  const link = scripted();
  const { connection: c } = connection({ makeLink: link.makeLink }); // not started: `stop` ends it
  const queued = EVERY.map(([, call]) => call(c));
  await c.stop();
  for (const [index, [method, call, ended]] of EVERY.entries()) {
    assert.deepEqual(await queued[index], ended, `${method} queued`);
    assert.deepEqual(await call(c), ended, `${method} after`);
  }
  assert.deepEqual(link.names(), [], "the link was asked nothing");
});

test("every call that the link throws at is answered, and the connection goes on", async () => {
  const boom = () => {
    throw new Error("boom");
  };
  const methods = [
    "submit",
    "enrol",
    "addDevice",
    "createChannel",
    ...OUTBOX.map(([method]) => method),
    "holdRecovery",
    "epochs",
    "aloneIn",
    "ownAloneNamed",
    "getBlob",
    "page",
    "floor",
    "drop",
    "searchCandidates",
    "searchOpen",
    "searchStop",
  ];
  const { connection: c, words } = running(
    Object.fromEntries(methods.map((method) => [method, boom])),
  );
  for (const [method, call, ended] of EVERY) assert.deepEqual(await call(c), ended, method);
  assert.deepEqual(
    words,
    EVERY.map(() => "call-failed"),
  );
});
