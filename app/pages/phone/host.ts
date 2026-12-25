/**
 * The phone page's `window.host` (design M4): the kind `phone`'s, built as the Mac's preload builds each window's
 * (`app/window-host.ts`), over the shell's one request handler. A request is its channel and the codec's
 * text of its arguments; an event comes as `hostEvent(event, text)`, which the shell calls.
 */
import { decode, encode } from "../../codec.ts";
import { windowHost } from "../../window-host.ts";

/** What the page hands the shell's handler. */
export interface Posted {
  channel: string;
  args: string;
}

/**
 * Defines `host` and `hostEvent` on `target`, the page's global object; neither can be replaced.
 * `post` answers the codec's text of a request's value, or rejects with the refusal.
 */
export function installHost(target: object, post: (message: Posted) => Promise<string>): void {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const host = windowHost("phone", {
    request: async (channel, args) => decode(await post({ channel, args: encode(args) })),
    listen: (event, heard) => {
      const set = listeners.get(event) ?? new Set();
      listeners.set(event, set);
      set.add(heard);
      return () => void set.delete(heard);
    },
  });

  Object.defineProperties(target, {
    host: { value: Object.freeze(host) },
    hostEvent: {
      value: (event: string, text: string) => {
        for (const listener of [...(listeners.get(event) ?? [])]) listener(decode(text));
      },
    },
  });
}
