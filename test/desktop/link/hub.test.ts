/**
 * The link's hub (P1 design 2.8, 3.2): what the driver tells becomes the events of the contract, in
 * order, and `link:sync` says to one window alone what a window that heard everything holds.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChannelsState } from "../../../desktop/host-interface.ts";
import type { RelayEvent } from "../../../desktop/link/connection.ts";
import { Hub } from "../../../desktop/link/hub.ts";
import { isToMain, type ToMain } from "../../../desktop/link-wire.ts";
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
const message = messageView({ kind: 1, sender: 3, name: 1, position: 1, text: { markdown: "a" } });
const effects = {
  delivered: { do: "delivered", views: [message] },
  profile: { do: "profile", bot: filled(8, 32), profile: { name: "mini" } },
  usage: { do: "usage", bot: filled(8, 32), usage: null },
  names: { do: "names", names: [{ kind: 14, target: channel, name: "general" }] },
  arrangement: { do: "arrangement", sections: null, panels: null },
  "profile-write": { do: "profile-write", current: true },
  page: { do: "page", page: 1, channel, done: true },
  found: { do: "found", run: 1 },
  dropped: { do: "dropped", channel, gone: [] },
  loaded: { do: "loaded" },
  states: { do: "states" },
  unreached: { do: "unreached", otherKey: true },
};

test("each of the driver's events a page reads becomes its reading, in the driver's order", () => {
  const { hub, readings } = hubbed();
  for (const effect of Object.values(effects)) hub.heard(effect as unknown as RelayEvent);
  const { delivered, loaded: _l, states: _s, unreached: _u, ...valued } = effects;
  assert.deepEqual(readings(), [
    { is: "delivered", views: delivered.views },
    // The effect whole, as the contract says a value is.
    ...Object.entries(valued).map(([is, value]) => ({ is, value })),
    { is: "loaded" },
    { is: "states" },
    { is: "unreached" },
  ]);
});

test("the events that are the controller's or the connection's own are told to no page", () => {
  const { hub, posted } = hubbed();
  for (const kind of [
    "dialing",
    "reached",
    "faulted",
    "devices",
    "enrolled",
    "enrol-refused",
    "outbox",
    "creating",
    "channel-refused",
    "channel-fault",
    "channel-fault-dropped",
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
      payload: { outboxes: {}, faulted: [], undelivered: {} },
    },
    { is: "event", event: "link:reading", payload: { is: "reset" } },
  ]);
});

test("a sync says the channels, then a reset and the log, to the asking window alone", () => {
  const { hub, posted } = hubbed();
  const channels: ChannelsState = { outboxes: {}, faulted: ["ab".repeat(32)], undelivered: {} };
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
    { is: "event", event: "link:reading", payload: { is: "loaded" }, to: 7 },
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
      ["link:channels", { outboxes: {}, faulted: [], undelivered: {} }],
      ["link:reading", { is: "reset" }],
    ],
  );
});
