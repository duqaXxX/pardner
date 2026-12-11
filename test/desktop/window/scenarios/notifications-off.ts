/**
 * A run with the `Notifications` switch off (P10 design 4.4): the module is not touched until a first raise, so that
 * nothing asks for the permission.
 */
import type { Running } from "../../../../desktop/main/app.ts";
import { log } from "../notification.ts";
import { waitFor } from "../wait.ts";

const NOTICE = `${"ab".repeat(32)}/${"cd".repeat(48)}/${"01".repeat(48)}`;

export default async function (running: Running) {
  const panel = running.windows.panel();
  await waitFor("the panel's load", () => !panel.webContents.isLoading());
  const host = <T>(call: string) =>
    panel.webContents.executeJavaScript(`host.${call}`) as Promise<T>;
  const note = { id: NOTICE, group: NOTICE.slice(0, 161), title: "t", subtitle: "", body: "b" };

  await host(`removeNotifications(${JSON.stringify({ ids: [NOTICE] })})`);
  const before = { ids: await host("deliveredNotifications()"), log: [...log] };
  await host(`showNotification(${JSON.stringify(note)})`);
  const first = { log: [...log] };
  await new Promise((resolve) => setImmediate(resolve));
  await host(`removeNotifications(${JSON.stringify({ ids: [NOTICE] })})`);
  return { before, first, after: { log: [...log] } };
}
