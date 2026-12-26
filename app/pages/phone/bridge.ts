/**
 * The script the shell injects at the start of each document of the phone's pages, in the page's own
 * world (`ios/build-resources.ts` builds it, `PageView` adds it): `window.host` over the shell's one
 * handler of requests.
 */
import { installHost, type Piece, type Posted } from "./host.ts";

declare const webkit: {
  messageHandlers: {
    host: { postMessage(message: Posted | Piece | { loaded: true }): Promise<string> };
  };
};

installHost(window, (message) => webkit.messageHandlers.host.postMessage(message));
// The document's `load` comes after the page's module scripts have run. WebKit's own word that a
// navigation is done (`didFinish`) came before them under a busy CPU (measured 2026-12-22): the state
// the main context then says again would reach no listener.
addEventListener("load", () => void webkit.messageHandlers.host.postMessage({ loaded: true }), {
  once: true,
});
