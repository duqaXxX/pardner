/**
 * What a set-up window reads of the link when it came before the form was drawn: the main process tells the device list, the light and the
 * present bots once, at the page's load. A phone's page imports the same forms with its own link, so the import alone hears nothing. The
 * host is a stand-in for `window.host`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { devices, MINI_ID, PICO_ID } from "./setup-rig.ts";

test("what the link told before the form was drawn reaches the set-up, and the link is asked once", async () => {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const on = (event: string) => (listener: (payload: unknown) => void) => {
    const held = listeners.get(event) ?? new Set();
    listeners.set(event, held.add(listener));
    return () => void held.delete(listener);
  };
  const emit = (event: string, payload: unknown) => {
    for (const listener of listeners.get(event) ?? []) listener(payload);
  };
  let synced = 0;
  const scope = globalThis as unknown as { window?: unknown };
  const before = scope.window;
  scope.window = {
    host: {
      onDevices: on("devices"),
      onChannels: on("channels"),
      onLight: on("light"),
      onPresent: on("present"),
      onReading: on("reading"),
      sync: async () => void synced++,
    },
  };
  const { followWorld, openWorld } = await import("../../../app/pages/form/world.ts");
  scope.window = before;

  assert.deepEqual([...listeners.keys()], [], "importing the forms hears nothing");
  followWorld();
  followWorld();
  assert.equal(listeners.get("devices")?.size, 1, "one listener, however often it is asked");
  assert.equal(listeners.get("reading"), undefined, "no message is held until a set-up asks");
  emit("devices", devices());
  emit("light", "connected");
  emit("present", [MINI_ID]);
  const world = openWorld();
  assert.equal(synced, 1);
  assert.deepEqual([...world.get().reading.ownBots].includes(PICO_ID), true);
  assert.equal(world.get().devices?.rows.length, 4);
  assert.deepEqual(world.get().presence, { light: "connected", present: [MINI_ID] });
  assert.equal(world.get(), world.get(), "one snapshot until something changes");

  let told = 0;
  const off = world.subscribe(() => told++);
  const channels = { outboxes: {}, undelivered: { [PICO_ID]: [] }, unreadable: [] };
  emit("channels", channels);
  assert.deepEqual(world.get().channels, channels);
  assert.equal(told, 1);
  off();
  emit("light", "reconnecting");
  assert.equal(told, 1);
});
