import type { Session, WebContents } from "electron";

/**
 * A session proxy that leads nowhere. `<-loopback>` removes Chromium's implicit bypass of the
 * loopback addresses, so a request to them is proxied (and fails) like any other. The app's
 * scheme and the link's own TLS (Node's) never reach the proxy (design 4.1, layer 5).
 */
const DEAD_PROXY = { proxyRules: "http://127.0.0.1:9", proxyBypassRules: "<-loopback>" };

/** The session's refusals: other schemes, permissions, downloads, and the dead proxy. */
export async function lockSession(session: Session): Promise<void> {
  session.webRequest.onBeforeRequest((details, callback) => {
    let ours = false;
    try {
      ours = new URL(details.url).protocol === "app:";
    } catch {}
    callback({ cancel: !ours });
  });
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
  // The item is never touched after the cancel: the event says all there is to say.
  session.on("will-download", (event) => event.preventDefault());
  await session.setProxy(DEAD_PROXY);
}

/** The contents' refusals: navigation, frames, new windows, `webview`, and WebRTC's own routes. */
export function lockContents(contents: WebContents): void {
  contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.on("will-frame-navigate", (event) => event.preventDefault());
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
}
