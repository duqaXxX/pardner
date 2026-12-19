import type { Prefs } from "../../../../desktop/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { waitFor } from "../wait.ts";

/**
 * The real preload and router in a live window: what a page's calls come to, and what its
 * listeners receive when the router delivers an event.
 */
export default async function (running: Running) {
  const contents = running.window.webContents;
  const { router } = running;
  // The save panel is the system's: a test never opens one.
  running.system.pickSavePath = async () => undefined;
  await contents.executeJavaScript("document.readyState === 'complete'");
  const refusal = (call: string) =>
    contents.executeJavaScript(
      `${call}.then((value) => ({ value }), (error) => ({ error: String(error.message) }))`,
    );
  const requests = {
    // A good shape reaches the handler (the panel is stubbed and cancelled): this proves the page's
    // `Uint8Array` arrives in the main process as one, which the shape needs.
    good: await refusal('host.savePanel({ name: "a.txt", bytes: new Uint8Array(3) })'),
    wrongShape: await refusal('host.savePanel({ name: "a.txt", bytes: [1, 2, 3] })'),
    // The main window may not send it.
    otherKind: await refusal("host.fitWindow({ height: 300 })"),
    recoveryKey: await refusal("host.recoveryKey()"),
    info: await refusal("host.appInfo()"),
  };
  // The link answers this once its launch is over: what the launch publishes (a fault where there is
  // no Secure Enclave) is then behind, and no listener below hears it.
  await contents.executeJavaScript("host.sync()");
  await contents.executeJavaScript(`
    globalThis.heard = [];
    globalThis.stop = host.onPrefs(function (...all) { heard.push({ onPrefs: all }); });
    host.onPhase(function (...all) { heard.push({ onPhase: all }); });
    host.onGate(function (...all) { heard.push({ onGate: all }); });
    host.onLight(function (...all) { heard.push({ onLight: all }); });
    globalThis.stopReturns = typeof globalThis.stop();
    host.onPrefs(function (...all) { heard.push({ onPrefsAgain: all }); });
    null;
  `);
  const prefs: Prefs = {
    appearance: "Dark",
    githubPanel: false,
    menuBarItem: true,
    notifications: true,
    notifyWaiting: true,
    notifyDone: false,
    notifyUpdates: true,
    askBeside: true,
    columns: {},
  };
  router.deliver("prefs:changed", prefs);
  router.publishPhase({ is: "paired" });
  router.deliver("link:light", "connected");
  // Delivery is one more turn of the page's event loop: the three listeners that stay are waited for;
  // a stopped listener that heard anyway would have been called in the same turns.
  await waitFor("the page to hear the three events", async () => {
    return (await contents.executeJavaScript("heard.length")) >= 3;
  });
  const heard = JSON.parse(
    await contents.executeJavaScript("JSON.stringify({ heard, stopReturns })"),
  );
  return { requests, ...heard };
}
