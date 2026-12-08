/**
 * With the app's resolver rule on (Chromium resolves no name), a utility process forked as the link
 * is dials a relay by name: `params` gives the relay's port and pinned key.
 */
import { join } from "node:path";
import { session, utilityProcess } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";

export default async function (_running: Running, params: { port: number; pin: string }) {
  const chromium = await session.defaultSession.resolveHost("localhost").then(
    (found) => `resolved ${found.endpoints.length}`,
    (error) => String(error),
  );
  const probe = utilityProcess.fork(join(import.meta.dirname, "..", "dial-probe.ts"), [], {
    serviceName: "pardner-link",
    env: { PARDNER_LINK: "1" },
    stdio: "ignore",
  });
  const dialled = await new Promise((resolve) => {
    probe.once("message", resolve);
    probe.once("exit", (code) => resolve({ exited: code }));
    probe.postMessage(params);
  });
  probe.kill();
  return { chromium, dialled };
}
