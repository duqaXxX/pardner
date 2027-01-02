/**
 * The link's process (P1 design 2.1) over a `parentPort` played by hand, with the stores on a
 * temporary folder and a fake enclave: `init` and `ready`, one answer per call, calls held until the
 * stores are open, the faults of a store that does not open, and the stop.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { decode, encode } from "../../../app/codec.ts";
import {
  type Channel,
  type LinkChannel,
  type Phase,
  REQUESTS,
} from "../../../app/host-interface.ts";
import { RelayConnection } from "../../../app/link/connection.ts";
import { serveLink } from "../../../app/link/main.ts";
import { openStores } from "../../../app/link/stores.ts";
import { isToMain, type ToLink, type ToMain } from "../../../app/link-wire.ts";
import type { Addon } from "../../../desktop/link-node/enclave.ts";
import { nodeServices } from "../../../desktop/link-node/host.ts";
import { nodeLinkPort, type ParentPort } from "../../../desktop/link-node/main.ts";
import { RECEIVE, SIGN } from "../../../src/protocol/index.ts";
import { fakeAddon } from "../../support/fake-enclave.ts";
import { testHost } from "../../support/link-host.ts";
import { tempDirSync } from "../../support/temp.ts";
import { GOOD } from "../good-arguments.ts";
import { fill, until } from "./driver-rig.ts";
import { relay, stored } from "./pairing-rig.ts";

const CHANNELS = (Object.keys(REQUESTS) as Channel[]).filter(
  (channel): channel is LinkChannel => REQUESTS[channel].to === "link",
);

/** The parent's side of the port: what the link posted, and what it is told. */
class FakePort implements ParentPort {
  readonly posted: ToMain[] = [];
  #listener: ((message: { data: unknown }) => void) | undefined;
  on(_event: "message", listener: (message: { data: unknown }) => void) {
    this.#listener = listener;
  }
  postMessage(message: ToMain) {
    assert.ok(isToMain(message), `not a message main takes: ${JSON.stringify(message)}`);
    // As the real port copies it.
    this.posted.push(structuredClone(message));
  }
  say(data: unknown) {
    this.#listener?.({ data });
  }
  answers() {
    return this.posted.filter((m) => m.is === "result" || m.is === "fault");
  }
  phases(): Phase[] {
    return this.posted.flatMap((m) =>
      m.is === "event" && m.event === "link:phase" ? [m.payload as Phase] : [],
    );
  }
  has(is: ToMain["is"]) {
    return this.posted.some((m) => m.is === is);
  }
}

function served(t: TestContext, addon: () => Addon = () => fakeAddon()) {
  const printed: unknown[][] = [];
  t.mock.method(console, "error", (...line: unknown[]) => printed.push(line));
  const data = join(tempDirSync("pardner-test-link-main-"), "data");
  const port = new FakePort();
  // The codec as the phone's entry gives it: the Mac's link, with no push folder, makes no use of it.
  serveLink({ ...nodeServices(addon), port: nodeLinkPort(port) }, { encode, decode });
  const init: ToLink = { is: "init", data, set: "dev", ownName: "mini", version: "1.2.3" };
  const call = (id: number, channel: LinkChannel, window = 3) =>
    port.say({ is: "call", id, channel, window, argument: GOOD[channel]?.[0] });
  return { port, data, init, call, printed };
}

const stop = async (port: FakePort) => {
  port.say({ is: "stop" });
  await until(() => port.has("stopped"));
};

test("init opens the stores, says what a dead link may have left, and answers ready", async (t) => {
  const { port, data, init } = served(t);
  port.say(init);
  await until(() => port.has("ready"));
  assert.deepEqual(
    port.posted.map((m) => (m.is === "event" ? m.event : m.is)),
    [
      "link:channels",
      "link:reading",
      "link:phase",
      "link:light",
      "link:present",
      "link:relay",
      "link:devices",
      "ready",
    ],
  );
  for (const folder of ["keys", "pairing"])
    assert.equal(statSync(join(data, folder)).mode & 0o777, 0o700, folder);
  assert.equal(existsSync(join(data, "link")), false, "the link store is a connection's");
  assert.throws(() => openStores(data, testHost()), /another copy of Pardner/);
  await stop(port);
  openStores(data, testHost()).close();
});

test("calls posted with init wait for the stores, and each is answered once", async (t) => {
  const { port, init, call } = served(t);
  port.say(init);
  for (const [index, channel] of CHANNELS.entries()) call(index + 1, channel);
  await until(() => port.answers().length === CHANNELS.length);
  const ids = port.answers().map((a) => (a as { id: number }).id);
  assert.deepEqual(
    ids.toSorted((a, b) => a - b),
    CHANNELS.map((_, index) => index + 1),
  );
  const first = port.posted.findIndex((m) => m.is === "result" || m.is === "fault");
  assert.ok(port.posted.findIndex((m) => m.is === "ready") < first);
  await stop(port);
});

test("every link request has a handler, and answers on an unpaired Mac", async (t) => {
  const { port, init, call, printed } = served(t);
  port.say(init);
  for (const [index, channel] of CHANNELS.entries()) call(index + 1, channel);
  await until(() => port.answers().length === CHANNELS.length);
  // A request added to or taken from the contract is counted here, so that the link's answer to it is looked at.
  assert.equal(CHANNELS.length, 47);
  const answered = Object.fromEntries(
    port.answers().map((a) => [CHANNELS[(a as { id: number }).id - 1], a]),
  );
  assert.deepEqual(answered["link:sync"], {
    is: "result",
    id: CHANNELS.indexOf("link:sync") + 1,
    value: undefined,
  });
  // On an unpaired Mac there is nothing to retry, to cancel, to erase, to move or to add, and the
  // forms sent here do not read.
  const built = {
    "pairing:enter": { refused: "not-a-text" },
    "pairing:confirm-entry": undefined,
    "pairing:cancel": { is: "not-cancellable" },
    "pairing:retry": false,
    "pairing:pair-again": false,
    "pairing:change-relay": { refused: "notReady" },
    // Nothing is asked: an answer is ignored and there is no key to give.
    "pairing:sheet-answer": undefined,
    "pairing:key-answer": undefined,
    "pairing:recovery-key": null,
    "devices:entry-open": { refused: { is: "not-ready" } },
    "devices:entry-add": { refused: { is: "ended" } },
    "devices:entry-leave": undefined,
    "devices:confirm-removal": { refused: "not-ready" },
    "devices:handoff": null,
    "bots:set-note": "not-ready",
    "bots:set-card": "not-ready",
    "bots:card-settled": "not-ready",
    // The Mac registers nothing, and has nothing to take back.
    "push:register": undefined,
    "push:leave": "left",
    "push:read": [null],
    // No connection runs, so there is no copy to write.
    "copy:save": undefined,
    "pairing:recover": { refused: "relayKey" },
    "pairing:answer-devices": false,
    "pairing:answer-new-key": { refused: "notReady" },
    "pairing:another-key": undefined,
    "pairing:quit-recovery": false,
    "pairing:recovery-done": undefined,
    "pairing:earlier-key": undefined,
    "pairing:give-up": undefined,
  };
  for (const [channel, value] of Object.entries(built))
    assert.deepEqual((answered[channel] as { value: unknown }).value, value, channel);
  for (const channel of CHANNELS) {
    if (channel === "link:sync" || channel in built) continue;
    // The name check asks the pairing's platform, which is the pairing's to give.
    if (channel === "channels:person-name-fits") continue;
    // The channels' group: with no connection each of its requests has an answer.
    assert.match(channel, /^(channels|profile|sections|files|history|search):/);
    assert.equal(answered[channel]?.is, "result", channel);
  }
  for (const [line] of printed) assert.equal(line, "pardner link: call-failed");
  await stop(port);
});

test("a sync is replayed to the window that asked", async (t) => {
  const { port, init, call } = served(t);
  port.say(init);
  await until(() => port.has("ready"));
  const before = port.posted.length;
  call(1, "link:sync", 9);
  await until(() => port.answers().length === 1);
  assert.deepEqual(
    port.posted.slice(before).map((m) => [m.is, m.is === "event" ? m.to : undefined]),
    [
      ["event", 9],
      ["event", 9],
      ["result", undefined],
    ],
  );
  await stop(port);
});

test("nothing is done before init, a second init is ignored, and a message of no shape too", async (t) => {
  const { port, data, init, call } = served(t);
  call(1, "link:sync");
  port.say({ is: "stop" });
  port.say({ is: "network-up" });
  for (const junk of [
    null,
    1,
    "init",
    { is: "init" },
    { is: "init", data: "relative", set: "dev" },
  ])
    port.say(junk);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(port.posted.length, 0);
  port.say(init);
  port.say({ ...init, data: join(data, "other") });
  port.say({ is: "network-up" });
  port.say({ is: "call", id: 2, channel: "history:floor", window: 1, argument: { channel: 1 } });
  await until(() => port.has("ready"));
  await stop(port);
  assert.equal(port.posted.filter((m) => m.is === "ready").length, 1);
  assert.deepEqual(port.answers(), []);
  assert.equal(existsSync(join(data, "other")), false);
});

test("a store another process holds is a fault said at once, and a retry opens it once it is free", async (t) => {
  const { port, data, init, call } = served(t);
  const other = openStores(data, testHost());
  port.say(init);
  await until(() => port.has("ready"));
  assert.deepEqual(port.phases(), [
    {
      is: "fault",
      kind: "failed",
      advice:
        "Pardner could not open its stores: another copy of Pardner is running and holds the store. Quit the other copy of Pardner, then open this one again.",
    },
  ]);
  other.close();
  call(1, "pairing:retry");
  await until(() => port.answers().length === 1);
  assert.equal((port.answers()[0] as { value: boolean }).value, true);
  assert.deepEqual(port.phases().slice(-2), [{ is: "starting" }, { is: "unpaired" }]);
  assert.throws(() => openStores(data, testHost()), /another copy of Pardner/);
  await stop(port);
});

test("a pairing store that does not open leaves no lock on the keys", async (t) => {
  const { data } = served(t);
  const first = openStores(data, testHost());
  first.keys.close(); // the keys are free, the pairing is held
  assert.throws(() => openStores(data, testHost()), /another copy of Pardner/);
  first.pairing.close();
  openStores(data, testHost()).close();
});

test("an addon that does not load is a fault with no path, and the link still answers", async (t) => {
  const { port, init } = served(t, () => {
    throw Object.assign(new Error("dlopen(/opt/alice/keystore.node)"), {
      code: "ERR_DLOPEN_FAILED",
    });
  });
  port.say(init);
  await until(() => port.has("ready"));
  assert.deepEqual(port.phases(), [
    {
      is: "fault",
      kind: "failed",
      advice:
        "Pardner could not open its stores: an unexpected error (Error). Retry, or quit Pardner and open it again.",
    },
  ]);
  await stop(port);
});

test("a Mac with no Secure Enclave is told so and pairs nothing", async (t) => {
  const { port, init } = served(t, () => ({ ...fakeAddon(), available: () => false }));
  port.say(init);
  await until(() => port.has("ready"));
  assert.deepEqual(port.phases(), [
    {
      is: "fault",
      kind: "failed",
      advice: "Pardner cannot pair this computer: this Mac has no Secure Enclave.",
    },
  ]);
  await stop(port);
});

test("init's push folder is the link's: pairing again removes this device's folder there", async (t) => {
  const { port, data, init, call } = served(t);
  const pushFolder = join(dirname(data), "group");
  const device = fill(9);
  const mine = join(pushFolder, Buffer.from(device).toString("hex"));
  mkdirSync(mine, { recursive: true });
  // A pairing whose keys are gone, which offers `Pair again`.
  const stores = openStores(data, testHost());
  stores.pairing.write(stored("paired", { device }));
  stores.close();
  writeFileSync(
    join(data, "push.json"),
    JSON.stringify({ version: 1, device: Buffer.from(device).toString("hex") }),
  );
  port.say({ ...init, pushFolder } as ToLink);
  await until(() => port.has("ready"));
  call(1, "pairing:pair-again");
  await until(() => port.answers().length === 1);
  assert.equal(existsSync(mine), false);
  await stop(port);
});

test("a stop that says the folders are erased next leaves the copy, and any other saves it", async (t) => {
  const left = t.mock.method(RelayConnection.prototype, "leaveCopy");
  for (const erasing of [false, true]) {
    const addon = fakeAddon();
    const { port, data, init } = served(t, () => addon);
    const stores = openStores(data, testHost(addon));
    stores.keys.make(SIGN, "sign");
    stores.keys.make(RECEIVE, "receive");
    // Nothing listens there.
    stores.pairing.write(stored("paired", { relay: { ...relay(), host: "127.0.0.1", port: 1 } }));
    stores.close();
    port.say(init);
    await until(() => port.has("ready"));
    assert.equal(port.phases().at(-1)?.is, "paired");
    port.say({ is: "stop", ...(erasing && { erasing }) });
    await until(() => port.has("stopped"));
    assert.equal(left.mock.callCount(), erasing ? 1 : 0);
  }
});
