/**
 * What a form reads of the link: the device list, whether its log is read, and the reading of the person's
 * channels and bots. It listens as soon as it is imported, before the first render: the device list is told once, when the page has
 * loaded.
 */
import { useEffect, useSyncExternalStore } from "react";
import type { DevicesState } from "../../host-interface.ts";
import { channelNames } from "../shared/reading/derived.ts";
import { type ReadingSnapshot, startReading } from "../shared/reading/store.ts";
import { useReading } from "../shared/reading/use-reading.ts";
import { host } from "./host.ts";

export const reading = startReading(host, { messages: false, pages: false });

let devices: DevicesState | undefined;
const listeners = new Set<() => void>();
host.onDevices((list) => {
  devices = list;
  for (const listener of listeners) listener();
});
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The log is read: before that the link refuses every act as not ready. */
export const useReady = (): boolean =>
  useSyncExternalStore(subscribe, () => (devices?.rows.length ?? 0) > 0);

/** The last device list the link told, none before the first. */
export const useDevices = (): DevicesState | undefined =>
  useSyncExternalStore(subscribe, () => devices);

const names = (snapshot: ReadingSnapshot) => channelNames(snapshot.reading);

/** The names the person's channels show, which the link is asked to say again to this window. */
export function useChannelNames(): ReadonlyMap<string, string> {
  // A link that cannot answer leaves the names unknown: the form warns of nothing.
  useEffect(() => void host.sync().catch(() => {}), []);
  return useReading(reading, names);
}
