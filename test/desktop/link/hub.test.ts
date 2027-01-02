/**
 * The link's hub (P1 design 2.8, 3.2): what the driver tells becomes the events of the contract, in
 * order, and `link:sync` says to one window alone what a window that heard everything holds.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChannelsState } from "../../../app/host-interface.ts";
import type { RelayEvent } from "../../../app/link/connection.ts";
import { Hub } from "../../../app/link/hub.ts";
import { isToMain, type ToMain } from "../../../app/link-wire.ts";
import { filled, messageView } from "../reading/fixtures.ts";

function hubbed() {
  const posted: Extract<ToMain, { is: "event" }>[] = [];
  const hub = new Hub((message) => {
    assert.ok(isToMain(message) && message.is === "event", JSON.stringify(message));
    posted.push(message);
  });
  const readings = () => posted.filter((m) => m.event === "link:reading").map((m) => m.payload);
  return { hub, posted, readings };
}

const channel = filled(1, 32);
const message = messageView({ sender: 3, name: 1, position: 1, text: { markdown: "a" } });
const effects = {
  delivered: { do: "delivered", views: [message] },
  profile: { do: "profile", bot: filled(8, 32), profile: { name: "mini" } },
  usage: { do: "usage", bot: filled(8, 32), usage: null },
  names: { do: "names", names: [{ row: "channel-name", target: channel, name: "general" }] },
  arrangement: { do: "arrangement", sections: null, panels: null },
  "profile-write": { do: "profile-write", current: true },
  page: { do: "page", page: 1, channel, done: true },
  found: { do: "found", run: 1 },
  dropped: { do: "dropped", channel, gone: [] },
  loaded: { do: "loaded" },
  settled: { do: "settled" },
  states: { do: "states" },
  unreached: { do: "unreached", otherKey: true },
  reached: { do: "reached" },
};

test("each of the driver's events a page reads becomes its reading, in the driver's order", () => {
  const { hub, readings } = hubbed();
  for (const effect of Object.values(effects)) hub.heard(effect as unknown as RelayEvent);
  const { delivered, loaded, settled: _e, states: _s, unreached: _u, ...rest } = effects;
  const { reached: _r, ...valued } = rest;
  assert.deepEqual(readings(), [
    { is: "delivered", views: delivered.views },
    // The effect whole, as the contract says a value is.
    ...Object.entries(valued).map(([is, value]) => ({ is, value })),
    { is: "loaded", value: loaded },
    { is: "settled" },
    { is: "states" },
    { is: "unreached" },
    { is: "reached" },
  ]);
});

test("a window opened after a dial got there is told of no failed one", () => {
  const { hub, posted } = hubbed();
  hub.heard({ do: "unreached", otherKey: false } as unknown as RelayEvent);
  hub.heard({ do: "reached" } as unknown as RelayEvent);
  const before = posted.length;
  hub.sync(1);
  const said = posted.slice(before).map((m) => (m as { payload?: { is?: string } }).payload?.is);
  assert.ok(!said.includes("unreached"), said.join());
});

test("a window opened late is told the newest `coming` and, after a new incarnation, that everything is on its way", () => {
  const { hub, posted } = hubbed();
  const told = (): unknown[] => {
    const before = posted.length;
    hub.sync(1);
    return posted.slice(before).flatMap((m) => {
      const payload = (m as { payload?: { is?: string; value?: unknown } }).payload;
      return payload?.is === "coming" ? [payload.value] : [];
    });
  };
  assert.deepEqual(told(), [], "a page that heard none is loading");
  hub.heard({ do: "coming", all: true, channels: [] } as unknown as RelayEvent);
  hub.heard({ do: "coming", all: false, channels: [] } as unknown as RelayEvent);
  assert.deepEqual(told(), [{ do: "coming", all: false, channels: [] }]);
  hub.heard({
    do: "delivered",
    views: [{ do: "incarnation", changed: true }],
  } as unknown as RelayEvent);
  assert.deepEqual(told(), [{ do: "coming", all: true, channels: [] }]);
});

test("a window opened after a refusal and a later dial reads the link as the others do", () => {
  const { hub, posted } = hubbed();
  hub.heard({ do: "delivered", views: [{ do: "refused", reason: 1 }] } as unknown as RelayEvent);
  hub.heard({ do: "reached" } as unknown as RelayEvent);
  const before = posted.length;
  hub.sync(1);
  assert.ok(!JSON.stringify(posted.slice(before)).includes("refused"));
});

test("the events that are the controller's or the connection's own are told to no page", () => {
  const { hub, posted } = hubbed();
  for (const kind of [
    "dialing",
    "faulted",
    "devices",
    "enrolled",
    "enrol-refused",
    "outbox",
    "creating",
    "channel-refused",
    "channels-unreadable",
    "store-failed",
    "recovery",
    "recovery-log",
    "recovered",
  ])
    hub.heard({ do: kind } as unknown as RelayEvent);
  assert.deepEqual(posted, []);
});

test("a start says an empty channels state and a reset, so that nothing of a link that ended stays", () => {
  const { hub, posted } = hubbed();
  hub.start();
  assert.deepEqual(posted, [
    {
      is: "event",
      event: "link:channels",
      payload: { outboxes: {}, unreadable: [], undelivered: {} },
    },
    { is: "event", event: "link:reading", payload: { is: "reset" } },
  ]);
});

test("a sync says the channels, then a reset and the log, to the asking window alone", () => {
  const { hub, posted } = hubbed();
  const channels: ChannelsState = {
    outboxes: {},
    unreadable: ["ab".repeat(32)],
    undelivered: {},
  };
  hub.start();
  hub.publish("link:channels", channels);
  hub.heard(effects.delivered as unknown as RelayEvent);
  hub.heard(effects.loaded as unknown as RelayEvent);
  const before = posted.length;
  hub.sync(7);
  assert.deepEqual(posted.slice(before), [
    { is: "event", event: "link:channels", payload: channels, to: 7 },
    { is: "event", event: "link:reading", payload: { is: "reset" }, to: 7 },
    {
      is: "event",
      event: "link:reading",
      payload: { is: "delivered", views: [message] },
      to: 7,
    },
    {
      is: "event",
      event: "link:reading",
      // Each channel's newest position, raised by the messages told.
      payload: {
        is: "loaded",
        value: {
          do: "loaded",
          heads: new Map([[Buffer.from(message.channel).toString("hex"), 1]]),
          passed: undefined,
        },
      },
      to: 7,
    },
  ]);
});

test("a reset empties what a later window is told, and a state of another event is not replayed", () => {
  const { hub, posted } = hubbed();
  hub.heard(effects.delivered as unknown as RelayEvent);
  hub.publish("link:light", "connected");
  hub.publish("link:phase", { is: "paired" });
  hub.reset();
  const before = posted.length;
  hub.sync(1);
  assert.deepEqual(
    posted.slice(before).map((m) => [m.event, m.payload]),
    [
      ["link:channels", { outboxes: {}, unreadable: [], undelivered: {} }],
      ["link:reading", { is: "reset" }],
    ],
  );
});
