/**
 * The phone page's `window.host` (design M4): the API of `app/host-interface.ts`, built as the Mac's
 * preload builds it, over the shell's one request handler. A request is its channel and the codec's
 * text of its arguments; an event comes as `hostEvent(event, text)`, which the shell calls.
 */
import { decode, encode } from "../../codec.ts";
import { EVENT_METHODS, REQUESTS, WINDOWS } from "../../host-interface.ts";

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
  const host: Record<string, unknown> = {};

  // One method per request of the kind and no generic call: each names its own channel.
  for (const channel of WINDOWS.phone.may) {
    const { as, arg } = REQUESTS[channel];
    const send = async (args: unknown[]) => decode(await post({ channel, args: encode(args) }));
    host[as] = arg === null ? () => send([]) : (argument: unknown) => send([argument]);
  }

  for (const event of WINDOWS.phone.hears) {
    const heard = new Set<(payload: unknown) => void>();
    listeners.set(event, heard);
    host[EVENT_METHODS[event]] = (listener: (payload: unknown) => void) => {
      // Each registration is its own, as with the Mac's: its removal takes that one alone.
      const own = (payload: unknown) => listener(payload);
      heard.add(own);
      return () => void heard.delete(own);
    };
  }

  Object.defineProperties(target, {
    host: { value: Object.freeze(host) },
    hostEvent: {
      value: (event: string, text: string) => {
        for (const listener of [...(listeners.get(event) ?? [])]) listener(decode(text));
      },
    },
  });
}
