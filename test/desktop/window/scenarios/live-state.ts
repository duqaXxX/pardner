import { app, session } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";

/** Reads the settings off the live app: what Electron lets a test ask, and what the page can see. */
export default async function (running: Running) {
  const contents = running.window.webContents;
  const ses = session.defaultSession;
  // The scheme's answer, as the engine gets it: `session.fetch` runs the handler of a custom scheme.
  const headers = async () => {
    const response = await ses.fetch("app://main/index.html");
    return Object.fromEntries(response.headers.entries());
  };
  await contents.executeJavaScript("document.readyState === 'complete'");
  const page = await contents.executeJavaScript(
    `({ require: typeof require, process: typeof process, Buffer: typeof Buffer,
        host: Object.keys(window.host ?? {}), frame: document.querySelectorAll("#pd-sidebar, #pd-conversation, #pd-panel").length })`,
  );
  return {
    // The OS level of every renderer: `sandboxed` is the field Electron's `ProcessMetric` holds.
    renderers: app
      .getAppMetrics()
      .filter((metric) => metric.type === "Tab")
      .map((metric) => ({ pid: metric.pid, sandboxed: metric.sandboxed })),
    userData: app.getPath("userData"),
    url: contents.getURL(),
    webrtc: contents.getWebRTCIPHandlingPolicy(),
    proxy: {
      loopback: await ses.resolveProxy("http://127.0.0.1:5000/"),
      outside: await ses.resolveProxy("https://example.com/"),
    },
    resolverRule: app.commandLine.getSwitchValue("host-resolver-rules"),
    hasLock: app.hasSingleInstanceLock(),
    schemeHandled: ses.protocol.isProtocolHandled("app"),
    header: await headers(),
    info: await contents.executeJavaScript("host.appInfo()"),
    page,
  };
}
