/**
 * What a store is started over in a test: the five members of `window.host` it reads, with the events told by hand. No Node import, so that a
 * page of the window tests can use it.
 */

import type { DevicesState, Reading } from "../../../app/host-interface.ts";
import type {
  PagingHost,
  ReadingHost,
  ReadingStore,
} from "../../../app/pages/shared/reading/store.ts";

export interface FakeLink {
  readonly host: ReadingHost & PagingHost;
  /** Tells every listener of the readings. */
  reading(event: Reading): void;
  devices(state: DevicesState): void;
  /** How many listeners of either event are left. */
  listening(): number;
}

/** A host whose three requests throw: a store whose screens call nothing of its history sends none. */
export function fakeLink(): FakeLink {
  const readings = new Set<(event: Reading) => void>();
  const devices = new Set<(state: DevicesState) => void>();
  const asked = (): never => {
    throw new Error("a request was sent");
  };
  return {
    host: {
      onReading: (listener) => {
        readings.add(listener);
        return () => void readings.delete(listener);
      },
      onDevices: (listener) => {
        devices.add(listener);
        return () => void devices.delete(listener);
      },
      page: asked,
      floor: asked,
      drop: asked,
    },
    reading: (event) => {
      for (const listener of [...readings]) listener(event);
    },
    devices: (state) => {
      for (const listener of [...devices]) listener(state);
    },
    listening: () => readings.size + devices.size,
  };
}

/** Tells `event` and waits until `store` has taken it, which a batch with a prompt does only once its digests are there. */
export function taken(link: FakeLink, store: ReadingStore, event: Reading): Promise<void> {
  return new Promise((resolve) => {
    const stop = store.onValue((heard) => {
      if (heard !== event) return;
      stop();
      resolve();
    });
    link.reading(event);
  });
}
