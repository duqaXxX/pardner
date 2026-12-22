/**
 * What the view asks of the host (`window.host`, design 3.5), and nothing else: the page knows no address a text
 * could make it open, so a link passes the address of the parse result's list and the main process checks it again.
 */
import type { HostApi } from "../../../host-interface.ts";

// The page's `window`, as far as this file uses it: the Node tests of `desktop/` compile without the DOM's types.
declare const window: { host: HostApi };

/**
 * Makes one request of the host and drops the answer. A refusal (an address over the request's length, one the main
 * process will not open) is the host's answer and the page has nothing to do with it, so it is no unhandled rejection;
 * a page with no host, or a call that throws before it returns a promise, is the same refusal and as quiet.
 */
function send(request: (host: HostApi) => Promise<unknown>): void {
  try {
    request(window.host).catch(() => {});
  } catch {}
}

/** Asks the host to open `url` in the browser. */
export const openAddress = (url: string): void => send((host) => host.openLink({ url }));

/** Asks the host to put `text` on the clipboard. */
export const copyText = (text: string): void => send((host) => host.writeClipboard({ text }));

/** Asks the host for the window of the table that is piece `piece` of `text`, drawn from a message's paragraph size. */
export const openTableWindow = (text: string, piece: number): void =>
  send((host) => host.openWindow({ content: { kind: "table", text, piece, size: 14 } }));
