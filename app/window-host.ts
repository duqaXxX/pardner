/**
 * `window.host`, built from the contract for the Mac's preload and the iPhone's page alike (#696): a window holds one method for
 * each request its kind may send and each event it hears, and no generic call. What a page holds gates nothing: the main process
 * checks every message on its sender. The preload bundles this file, so it imports the contract alone.
 */
import {
  type Channel,
  EVENT_METHODS,
  type Events,
  type HostOf,
  REQUESTS,
  WINDOWS,
  type WindowKind,
} from "./host-interface.ts";

/** What carries a page's messages: the Mac's `ipcRenderer`, the phone's one handler. */
export interface Carrier {
  request(channel: Channel, args: readonly unknown[]): Promise<unknown>;
  /** `heard` is a new function at each call, to be given each payload; answers what takes it off. */
  listen(event: keyof Events, heard: (payload: unknown) => void): () => void;
}

/** `window.host` of a page of `kind`: one method per message of its lists, and no generic call. */
export function windowHost<K extends WindowKind>(kind: K, carrier: Carrier): HostOf<K> {
  const host: Record<string, unknown> = {};
  for (const channel of WINDOWS[kind].may) {
    const { as, arg } = REQUESTS[channel];
    // The first argument alone, and none for a request that takes none, whatever the page passed.
    host[as] =
      arg === null
        ? () => carrier.request(channel, [])
        : (argument: unknown) => carrier.request(channel, [argument]);
  }
  for (const event of WINDOWS[kind].hears) {
    host[EVENT_METHODS[event]] = (listener: (payload: unknown) => void) => {
      // A function of this registration's own, given the payload alone: one listener heard twice is taken off one at a time.
      const stop = carrier.listen(event, (payload) => listener(payload));
      // Nothing of the carrier's comes back to the page.
      return () => void stop();
    };
  }
  return host as HostOf<K>;
}
