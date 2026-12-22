/** What the composer's views read of the window: the reading and the link's state, as one `World`. */
import { useMemo, useSyncExternalStore } from "react";
import type { ChannelsState, DevicesState, HostApi } from "../../../host-interface.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import type { Controller, World } from "./controller.ts";

/** The link's state as the shell holds it: the part a composer reads. */
export interface LinkStore {
  get(): {
    readonly devices?: DevicesState | undefined;
    readonly channels?: ChannelsState | undefined;
  };
  subscribe(listener: () => void): () => void;
}

/** The link's state as a window that has no shell holds it: the devices and the channels, a new object at each change, as `useSyncExternalStore` needs. */
export function linkStore(host: Pick<HostApi, "onDevices" | "onChannels">): LinkStore {
  let state: ReturnType<LinkStore["get"]> = {};
  const listeners = new Set<() => void>();
  const put = (change: typeof state) => {
    state = { ...state, ...change };
    for (const listener of [...listeners]) listener();
  };
  host.onDevices((devices) => put({ devices }));
  host.onChannels((channels) => put({ channels }));
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** What every view of a place needs: the controller's state, the stores. */
export interface Stores {
  reading: ReadingStore;
  link: LinkStore;
}

/** The world a composer is judged from, as one value that changes only when the reading, the devices or the channels do. */
export function useWorld({ reading, link }: Stores): World {
  const read = useSyncExternalStore(reading.subscribe, () => reading.snapshot().reading);
  const { devices, channels } = useSyncExternalStore(link.subscribe, link.get);
  return useMemo(() => ({ reading: read, devices, channels }), [read, devices, channels]);
}

/** The controller's state, drawn again at each change. */
export const useComposer = (controller: Controller) =>
  useSyncExternalStore(controller.subscribe, controller.get);
