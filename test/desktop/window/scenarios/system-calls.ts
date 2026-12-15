import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { app, dialog } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { electronSystem } from "../../../../desktop/main/system.ts";
import { appWindows, pairWindows } from "../app-windows.ts";
import { waitFor } from "../wait.ts";

/**
 * Every request that reaches the system or the settings, sent by the main window's page through the
 * real preload and router. What Electron would show or change (a panel, the menu, the clipboard, the
 * browser, the login item) is replaced at the seam, so that the test opens nothing and touches nothing
 * the machine shares.
 */
export default async function (running: Running, params: { folder: string; picked: string }) {
  const { system } = running;
  const calls: unknown[][] = [];
  const note =
    <T>(name: string, answer: T) =>
    (...args: unknown[]) => {
      calls.push([name, ...args]);
      return answer;
    };
  mkdirSync(join(params.folder, "saved")); // the save panel only offers a folder that exists
  system.openInBrowser = async (...args) => note("openInBrowser", undefined)(...args);
  system.writeText = async (...args) => note("writeText", undefined)(...args);
  system.showEmoji = note("showEmoji", undefined);
  system.pickFiles = async (...args) => note("pickFiles", [params.picked])(...args);
  system.pickSavePath = async (...args) =>
    note("pickSavePath", join(params.folder, "saved", "out.bin"))(...args);
  system.popMenu = async (...args) => note("popMenu", 2)(...args);
  system.setLoginItem = note("setLoginItem", "enabled" as const);

  const page = running.window.webContents;
  const ask = (call: string) =>
    page.executeJavaScript(
      `${call}.then((value) => ({ value }), (error) => ({ error: String(error.message) }))`,
    );
  // The login item and the notification access are the settings window's alone.
  await pairWindows(running);
  await ask('host.openWindow({ content: { kind: "settings" } })');
  const settings = appWindows(running).find((w) => w !== running.window);
  const askSettings = (call: string) =>
    settings?.webContents.executeJavaScript(
      `${call}.then((value) => ({ value }), (error) => ({ error: String(error.message) }))`,
    );
  await page.executeJavaScript("globalThis.heard = []; host.onPrefs((p) => heard.push(p)); 0");

  const answers = {
    link: await ask('host.openLink({ url: " HTTPS://Example.com/a b " })'),
    http: await ask('host.openLink({ url: "http://example.com" })'),
    file: await ask('host.openLink({ url: "file:///etc/passwd" })'),
    script: await ask('host.openLink({ url: "javascript:alert(1)" })'),
    data: await ask('host.openLink({ url: "data:text/html,x" })'),
    relative: await ask('host.openLink({ url: "/etc/passwd" })'),
    clipboard: await ask('host.writeClipboard({ text: "copied \\u00fc" })'),
    emoji: await ask("host.showEmoji()"),
    menu: await ask(
      `host.popMenu({ items: [{ is: "item", id: "a", label: "A" }, { is: "separator" }, { is: "item", id: "b", label: "B" }] })`,
    ),
    // A submenu: index 2 of the entries in order (A 0, the separator 1, B 2, C 3 is the one after).
    submenu: await ask(
      `host.popMenu({ items: [{ is: "submenu", label: "S", items: [{ is: "item", id: "a", label: "A" }, { is: "separator" }, { is: "item", id: "b", label: "B" }] }, { is: "item", id: "c", label: "C", enabled: false }] })`,
    ),
    // One level only: a submenu in a submenu is refused before the menu is made.
    deepMenu: await ask(
      `host.popMenu({ items: [{ is: "submenu", label: "S", items: [{ is: "submenu", label: "T", items: [{ is: "item", id: "a", label: "A" }] }] }] })`,
    ),
    // A point of the page: the system is given it. A point that is not two whole numbers is refused before the menu is made.
    menuAt: await ask(
      `host.popMenu({ items: [{ is: "item", id: "a", label: "A" }], at: { x: 12, y: 340 } })`,
    ),
    badPoint: await ask(
      `host.popMenu({ items: [{ is: "item", id: "a", label: "A" }], at: { x: 1.5, y: 2 } })`,
    ),
    open: await ask('host.openPanel({ purpose: "attachments" })'),
    save: await ask('host.savePanel({ name: "../out.bin", bytes: new Uint8Array([7, 8, 9]) })'),
    prefsBefore: await ask("host.prefs()"),
    setPrefs: await ask('host.setPrefs({ appearance: "Dark", columns: { sidebar: 200 } })'),
    prefsAfter: await ask("host.prefs()"),
    loginRead: await askSettings("host.loginItem()"),
    loginSet: await askSettings("host.setLoginItem({ on: true })"),
    notifications: await askSettings("host.notificationAccess()"),
  };
  await waitFor("the page to hear the settings change", async () => {
    return (await page.executeJavaScript("heard.length")) >= 1;
  });
  const open = (answers.open as { value: { name: string; type: string; bytes: Uint8Array }[] })
    .value;
  // The real `pickFiles`, with the dialog alone replaced: what the panel is asked for each purpose.
  const panels: unknown[] = [];
  dialog.showOpenDialog = (async (...args: unknown[]) => {
    panels.push(args[1]); // the window is first: the panel is a sheet on it
    return { canceled: true, filePaths: [] };
  }) as typeof dialog.showOpenDialog;
  for (const purpose of ["picture", "attachments"] as const)
    await electronSystem().pickFiles(page.id, purpose);

  const userData = app.getPath("userData");
  return {
    answers: { ...answers, open: open.map((f) => ({ ...f, bytes: Array.from(f.bytes) })) },
    calls,
    panels,
    saved: Array.from(readFileSync(join(params.folder, "saved", "out.bin"))),
    savedFolder: readdirSync(join(params.folder, "saved")),
    heard: await page.executeJavaScript("heard"),
    prefsFile: JSON.parse(readFileSync(join(userData, "prefs.json"), "utf8")),
    userDataFiles: readdirSync(userData).filter((name) => name.startsWith("prefs")),
  };
}
