/**
 * What a set-up window reads of the link. It listens as soon as it is imported, before the first render: the device list, the light and
 * the present bots are told once, when the page has loaded. The reading, which holds the channels' text, is made for a set-up alone.
 */
import type { DevicesState, Events } from "../../../host-interface.ts";
import { host } from "../../form/host.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { startReading } from "../../shared/reading/store.ts";
import { FIRST_LIGHT } from "../../sidebar/model/light.ts";
import type { SetupWorld } from "./model.ts";
import type { SetupDoor } from "./run.ts";

let devices: DevicesState | undefined;
let faulted: readonly Hex[] = [];
let light: Events["link:light"] = FIRST_LIGHT;
let present: Events["link:present"] | undefined;
const listeners = new Set<() => void>();
let held: SetupWorld | undefined;
const tell = () => {
  held = undefined;
  for (const listener of [...listeners]) listener();
};

host.onDevices((list) => {
  devices = list;
  tell();
});
host.onChannels((channels) => {
  faulted = channels.faulted;
  tell();
});
host.onLight((next) => {
  light = next;
  tell();
});
host.onPresent((next) => {
  present = next;
  tell();
});

/** The window's own reading, with the messages, and the link asked to say again what it told before this window was there. */
export function openWorld(): SetupDoor["world"] {
  const reading = startReading(
    {
      onReading: host.onReading,
      // The list may have come before the form was drawn.
      onDevices: (listener) => {
        if (devices) listener(devices);
        return host.onDevices(listener);
      },
      page: host.page,
      floor: host.floor,
      drop: host.drop,
    },
    { messages: true, pages: false },
  );
  reading.subscribe(tell);
  // A link that cannot answer leaves the window with what the link says from now on.
  void host.sync().catch(() => {});
  return {
    get: () => {
      held ??= {
        reading: reading.snapshot().reading,
        devices,
        faulted,
        presence: { light, present },
      };
      return held;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
