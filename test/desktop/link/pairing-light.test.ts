/**
 * The light, the bots' presence, the relay's state and what the pages read, as the controller tells
 * them over a connection's events (P1 design 2.4, 3.2).
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { NO_DEVICES } from "../../../app/link/devices-state.ts";
import { openStores } from "../../../app/link/stores.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import { testHost } from "../../support/link-host.ts";
import { fill } from "./driver-rig.ts";
import {
  about,
  delivered,
  devices,
  dialing,
  hexOf,
  launched,
  minApp,
  present,
  RELAY_KEY,
  type Rig,
  reached,
  refused,
  rest,
  rig,
  silent,
  stored,
  unreached,
} from "./pairing-rig.ts";

const paired = () => launched({ keys: true, state: stored("paired") });
const enrolling = () => launched({ keys: true, state: stored("enrolling") });
const relayShown = { address: "relay.example:8443", key: toHex(RELAY_KEY) };

/** The light after each event, in turn. */
async function lights(r: Rig, ...events: Parameters<ReturnType<Rig["link"]>["emit"]>) {
  const seen = [];
  for (const event of events) {
    r.link().emit(event);
    await r.handled();
    seen.push(r.last("link:light"));
  }
  return seen;
}

test("at launch the process says its light, presence, relay and devices, whatever a dead one left", async () => {
  const r = await paired();
  assert.deepEqual(r.last("link:light"), "reconnecting");
  assert.deepEqual(r.last("link:present"), null);
  assert.deepEqual(r.last("link:relay"), { reachable: true, relay: relayShown });
  assert.deepEqual(r.last("link:devices"), NO_DEVICES);

  const unpaired = await launched();
  assert.deepEqual(unpaired.told("link:light"), ["reconnecting"]);
  assert.deepEqual(unpaired.told("link:present"), [null]);
  assert.deepEqual(unpaired.told("link:relay"), [{ reachable: true }]);
  assert.deepEqual(unpaired.told("link:devices"), [NO_DEVICES]);
});

test("at launch the devices state is what the devices' hook gives", async () => {
  const r = rig({ alone: true });
  const state = { ...NO_DEVICES, seenTogether: true };
  r.core.use({ devices: () => state });
  await r.pairing.launch();
  assert.deepEqual(r.told("link:devices"), [state]);
});

test("a devices hook that throws leaves the launch resolved, with no devices", async () => {
  const r = rig({ alone: true });
  r.core.use({
    devices: () => {
      throw new Error("hook");
    },
  });
  await r.pairing.launch();
  assert.deepEqual(r.phase(), { is: "unpaired" });
  assert.deepEqual(r.told("link:devices"), [NO_DEVICES]);
});

test("a devices hook that reads the stores is not asked when they did not open", async (t) => {
  const r = rig({ alone: true });
  const held = openStores(r.data, testHost());
  t.after(() => held.close());
  r.core.use({
    devices: () => {
      r.core.stores();
      return NO_DEVICES;
    },
  });
  await r.pairing.launch();
  assert.equal(r.phase().is, "fault");
  assert.deepEqual(r.told("link:devices"), [NO_DEVICES]);
});

test("the light is amber until the first rest, which is green", async () => {
  const r = await paired();
  assert.deepEqual(await lights(r, dialing, reached, rest()), [
    "reconnecting",
    "reconnecting",
    "connected",
  ]);
  assert.deepEqual(await lights(r, dialing, reached, rest()), [
    "reconnecting",
    "reconnecting",
    "connected",
  ]);
});

test("an unreached dial is red, held through the next dials until a rest", async () => {
  const r = await paired();
  assert.deepEqual(
    await lights(r, dialing, unreached(), dialing, unreached(), dialing, reached, unreached()),
    ["reconnecting", "unreached", "unreached", "unreached", "unreached", "unreached", "unreached"],
  );
  assert.deepEqual(await lights(r, rest(), unreached()), ["connected", "unreached"]);
});

test("another key is red with its own word, until a rest or a dial that answers nothing", async () => {
  const r = await paired();
  assert.deepEqual(await lights(r, dialing, unreached(true), dialing, unreached(true), dialing), [
    "reconnecting",
    "other-key",
    "other-key",
    "other-key",
    "other-key",
  ]);
  assert.deepEqual(await lights(r, rest(), unreached(true), dialing, unreached()), [
    "connected",
    "other-key",
    "other-key",
    "unreached",
  ]);
});

for (const reason of [1, 2, 3, 5]) {
  test(`a delivered refusal ${reason} is red`, async () => {
    const r = await enrolling(); // a stage whose device a refusal 1 does not remove
    assert.deepEqual(await lights(r, dialing, reached, refused(reason)), [
      "reconnecting",
      "reconnecting",
      "unreached",
    ]);
  });
}

test("messages rule 7: an entry of a newer form is red as a refusal is, never green while the link waits", async () => {
  const r = await paired();
  assert.deepEqual(await lights(r, rest(), delivered({ do: "update-needed" }), dialing, reached), [
    "connected",
    "unreached",
    "unreached",
    "unreached",
  ]);
  assert.deepEqual(await lights(r, rest()), ["connected"]);
});

for (const [name, event] of [
  ["a removal", refused(1)],
  ["a put-back", delivered({ do: "put-back" })],
  ["a fault", delivered({ do: "fault" })],
  ["a connection that faulted", { do: "faulted", sentence: "x" } as const],
  ["a failed store", { do: "store-failed" } as const],
] as const) {
  test(`${name} ends the light, and nothing of the ended connection moves it`, async () => {
    const r = await paired();
    await lights(r, rest(), event);
    assert.equal(r.last("link:light"), "ended");
    assert.equal(r.link().stopped, true);
    r.link().options.on(rest());
    r.link().options.on(present(4));
    await r.handled();
    assert.equal(r.last("link:light"), "ended");
    assert.equal(r.last("link:present"), null);
  });
}

test("the stop ends the light, and a new connection starts amber again with the old one deaf", async () => {
  const r = await enrolling();
  await lights(r, { do: "faulted", sentence: "x" });
  const first = r.link();
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  assert.equal(r.last("link:light"), "reconnecting");
  first.options.on(rest());
  await r.handled();
  assert.equal(r.last("link:light"), "reconnecting");
  assert.deepEqual(await lights(r, rest()), ["connected"]);
  await r.stop();
  assert.equal(r.last("link:light"), "ended");
});

test("nothing is told twice: the light, the presence and the relay only when they change", async () => {
  const r = await paired();
  const counts = () => [
    r.told("link:light").length,
    r.told("link:present").length,
    r.told("link:relay").length,
  ];
  await lights(r, rest(), present(1, 2));
  const before = counts();
  await lights(r, rest(), present(2, 1), rest());
  assert.deepEqual(counts(), before);
});

test("the presence is unknown until the relay tells it, then the newest set as it is", async () => {
  const r = await paired();
  await lights(r, rest());
  assert.equal(r.last("link:present"), null, "a rest is not a `present`");
  await lights(r, present(1, 2));
  assert.deepEqual(r.last("link:present"), [hexOf(1), hexOf(2)]);
  await lights(r, present(3));
  assert.deepEqual(r.last("link:present"), [hexOf(3)]);
  await lights(r, present());
  assert.deepEqual(r.last("link:present"), [], "an empty set is every bot off");
});

test("the presence goes back to unknown at each dial and at a stop, not at a reach or an unreached", async () => {
  const r = await paired();
  await lights(r, rest(), present(1), dialing);
  assert.equal(r.last("link:present"), null);
  await lights(r, reached, present(2), reached, unreached());
  assert.deepEqual(r.last("link:present"), [hexOf(2)]);
  await r.stop();
  assert.equal(r.last("link:present"), null);
});

test("the relay's state: unreached until a dial reaches it, whatever the copy tells meanwhile", async () => {
  const r = await paired();
  await lights(r, dialing, unreached(true));
  assert.deepEqual(r.last("link:relay"), { reachable: false, relay: relayShown });
  await lights(r, dialing);
  assert.equal(r.last("link:relay")?.reachable, false, "a dial in flight says nothing");
  await lights(r, reached);
  assert.equal(r.last("link:relay")?.reachable, true);
  // A page and a launch are told from the copy with no relay there (local copy design 7).
  const message = { do: "message", position: 0, channel: fill(1) };
  await lights(r, unreached(), delivered(message), devices());
  assert.equal(r.last("link:relay")?.reachable, false);
  await lights(r, dialing, reached, delivered({ do: "incarnation" }));
  assert.equal(r.last("link:relay")?.reachable, true);
});

test("an erase tells the relay is no longer stored", async () => {
  const r = await paired();
  r.link().emit(refused(1));
  await r.wait((p) => p.is === "removed");
  assert.deepEqual(r.last("link:relay"), { reachable: true, relay: relayShown });
  await r.table["pairing:pair-again"](null, 1);
  assert.deepEqual(r.last("link:relay"), { reachable: true });
  assert.equal(r.last("link:light"), "ended");
});

test("an erase after a dial that reached nothing says the relay reachable again", async () => {
  const r = await paired();
  await lights(r, dialing, unreached(true));
  assert.equal(await r.table["pairing:pair-again"](null, 1), true);
  assert.deepEqual(r.last("link:relay"), { reachable: true });
});

test("every connection and every erase start the pages' reading again, before the first delivery", async () => {
  const r = await paired();
  const message = { do: "message", position: 0, channel: fill(1) };
  const reading = () => r.told("link:reading").map((m) => m.is);
  r.link().emit(delivered(message), { do: "faulted", sentence: "x" });
  await r.wait((p) => p.is === "fault");
  await r.table["pairing:retry"](null, 1);
  r.link().emit(delivered(message), refused(1));
  await r.wait((p) => p.is === "removed");
  await r.table["pairing:pair-again"](null, 1);
  assert.deepEqual(reading(), ["reset", "delivered", "reset", "delivered", "delivered", "reset"]);
});

test("what the connection tells is what the pages read, in its order", async () => {
  const r = await paired();
  const before = r.told("link:reading").length;
  r.link().emit(
    delivered({
      do: "message",
      position: 1,
      channel: fill(1),
      sender: fill(2),
      name: fill(3, 16),
      kind: 1,
    }),
    { do: "page", page: 1, channel: fill(1), done: false },
    { do: "loaded", heads: new Map(), passed: new Map() },
    { do: "dropped", channel: fill(1), gone: [] },
    unreached(),
    reached,
    devices(),
    rest(),
  );
  await r.handled();
  assert.deepEqual(
    r
      .told("link:reading")
      .slice(before)
      .map((m) => m.is),
    ["delivered", "page", "loaded", "dropped", "unreached", "reached", "delivered"],
  );
});

test("the hooks beside the controller get each event after it, none of an ended connection", async () => {
  const r = rig({ keys: true, state: stored("paired") });
  const heard: string[] = [];
  const handled: string[] = [];
  const marks: string[] = [];
  r.core.use({
    connecting: () => marks.push("connecting"),
    stopped: () => marks.push("stopped"),
    erasing: () => {
      marks.push("erasing");
    },
    heard: (event) => heard.push(event.do),
    handle: (event) => {
      handled.push(`${event.do} ${r.last("link:light")}`);
    },
  });
  await r.pairing.launch();
  r.link().emit(dialing, rest());
  assert.deepEqual(heard, ["dialing", "delivered"], "heard in the driver's own turn");
  await r.handled();
  assert.deepEqual(handled, ["dialing reconnecting", "delivered connected"]);
  r.link().emit(refused(1), rest());
  await r.wait((p) => p.is === "removed");
  await r.handled();
  assert.equal(handled.length, 2, "the event that removed the device, and the one after it");
  await r.table["pairing:pair-again"](null, 1);
  assert.deepEqual(marks, ["connecting", "stopped", "stopped", "erasing"]);
});

test("an event handled while an earlier one waits is handled after it", async () => {
  const r = rig({ keys: true, state: stored("paired") });
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  r.core.use({
    handle: async (event) => {
      if (event.do === "dialing") await waiting;
    },
  });
  await r.pairing.launch();
  r.link().emit(dialing, rest());
  await r.handled();
  assert.equal(r.last("link:light"), "reconnecting");
  release();
  await r.handled();
  assert.equal(r.last("link:light"), "connected");
});

test("the relay's version is told in the relay's state, from what the relay reported and nowhere stored", async () => {
  const r = await paired();
  assert.deepEqual(r.last("link:relay"), { reachable: true, relay: relayShown });
  await lights(r, rest(), about("0.17.0"));
  assert.deepEqual(r.last("link:relay"), {
    reachable: true,
    relay: { ...relayShown, version: "0.17.0" },
  });
  await lights(r, about("0.18.0"));
  assert.equal(r.last("link:relay")?.relay?.version, "0.18.0", "the newest report is the one");
});

test("the relay's version survives a reconnection, and a mark of silence takes it back to unknown and says why", async () => {
  const r = await paired();
  await lights(r, rest(), about("0.17.0"), dialing, reached);
  assert.equal(r.last("link:relay")?.relay?.version, "0.17.0", "no flicker while it redials");
  await lights(r, silent(true));
  assert.deepEqual(r.last("link:relay"), {
    reachable: true,
    relay: { ...relayShown, silent: true },
  });
  await lights(r, silent(false));
  assert.deepEqual(
    r.last("link:relay"),
    { reachable: true, relay: relayShown },
    "cleared, and the version is not known until the relay reports it",
  );
  await lights(r, about("0.17.0"));
  assert.equal(r.last("link:relay")?.relay?.version, "0.17.0");
});

test("the oldest app the relay works with is told beside the version it was answered for, kept through a reconnection and by the same version, dropped by another, and nowhere stored", async () => {
  const r = await paired();
  await lights(r, rest(), minApp("0.24.0"));
  assert.deepEqual(r.last("link:relay")?.relay, relayShown, "no version to hold it beside");
  await lights(r, about("0.23.0"), minApp("0.24.0"));
  const both = { ...relayShown, version: "0.23.0", minApp: "0.24.0" };
  assert.deepEqual(r.last("link:relay")?.relay, both);
  await lights(r, dialing, reached, about("0.23.0"));
  assert.deepEqual(r.last("link:relay")?.relay, both, "no flicker while it redials");
  const stored = readdirSync(r.data, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), "latin1"));
  assert.ok(stored.length > 0);
  assert.equal(
    stored.some((text) => text.includes("0.24.0") || text.includes("0.23.0")),
    false,
    "in memory alone",
  );
  await lights(r, about("0.24.0"));
  assert.deepEqual(r.last("link:relay")?.relay, { ...relayShown, version: "0.24.0" });
  await lights(r, about("0.23.0"));
  assert.equal(r.last("link:relay")?.relay?.minApp, undefined, "it does not come back");
});

test("the oldest app goes with the version: at a mark of silence and at a stop", async () => {
  const r = await paired();
  await lights(r, rest(), about("0.23.0"), minApp("0.24.0"), silent(true));
  assert.deepEqual(r.last("link:relay")?.relay, { ...relayShown, silent: true });
  await lights(r, silent(false), about("0.23.0"));
  assert.deepEqual(r.last("link:relay")?.relay, { ...relayShown, version: "0.23.0" });
  const s = await paired();
  await lights(s, rest(), about("0.23.0"), minApp("0.24.0"));
  await s.stop();
  assert.equal(s.last("link:relay")?.relay?.minApp, undefined);
});

test("the relay's version and the mark go at a stop, with the connection they belong to", async () => {
  const r = await paired();
  await lights(r, rest(), about("0.17.0"));
  assert.equal(r.last("link:relay")?.relay?.version, "0.17.0");
  await r.stop();
  assert.equal(r.last("link:relay")?.relay?.version, undefined);
  const s = await paired();
  await lights(s, silent(true));
  assert.equal(s.last("link:relay")?.relay?.silent, true);
  await s.stop();
  assert.equal(s.last("link:relay")?.relay?.silent, undefined);
});

test("the relay's version is said only when it changes", async () => {
  const r = await paired();
  await lights(r, about("0.17.0"));
  const before = r.told("link:relay").length;
  await lights(r, about("0.17.0"), silent(false));
  assert.equal(r.told("link:relay").length, before);
});

test("messages rules 5 and 6: the link says a newer Pardner is asked for, until a connection is served", async () => {
  const r = await paired();
  const update = async (...events: Parameters<ReturnType<Rig["link"]>["emit"]>) => {
    r.link().emit(...events);
    await r.handled();
    return r.last("link:relay")?.relay?.update;
  };
  assert.equal(await update(rest()), undefined);
  assert.equal(await update(refused(7)), "required");
  assert.equal(await update(dialing, reached), "required", "a dial says nothing yet");
  assert.equal(await update(rest()), undefined);
  assert.equal(await update(delivered({ do: "update-needed" })), "to-go-on");
  assert.equal(await update(rest()), undefined);
  assert.equal(await update(refused(5)), undefined, "another refusal asks for no update");
});

test("messages rule 6: each connection is given the app's version, and a build no release made says none", async () => {
  for (const [version, said] of [
    ["1.2.3", "1.2.3"],
    ["0.0.0", undefined],
    [undefined, undefined],
  ] as const) {
    const r = await launched({
      keys: true,
      state: stored("paired"),
      ...(version !== undefined && { version }),
    });
    assert.equal(r.link().options.version, said, String(version));
    await r.stop();
  }
});
