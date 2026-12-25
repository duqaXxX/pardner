import type { Running } from "../../../../desktop/main/app.ts";
import { appWindows } from "../app-windows.ts";
import { CONTENT } from "../contents.ts";
import { waitFor } from "../wait.ts";

/**
 * A file's window asked again while it is open, from the app's own main page to its own file page:
 * the same file with other bytes, as after a change on the bot machine. The system's Quick Look
 * panel is replaced by a recorder.
 */
export default async function (running: Running) {
  running.system.previewFile = () => {};
  running.system.closePreview = () => {};
  const main = running.window;
  const open = (text: string) =>
    main.webContents.executeJavaScript(
      `host.openWindow({ content: ${JSON.stringify(CONTENT.file)}, held: { bytes: new TextEncoder().encode(${JSON.stringify(text)}), name: "a b.txt", sender: "Mini", markName: "Mini", isBot: true, line: "/srv/a b.txt" } }).then(() => true)`,
    );
  const others = () => appWindows(running).filter((window) => window !== main);

  await open("first");
  const [file] = others();
  if (file === undefined) return { error: "no file window" };
  const body = () =>
    file.webContents.executeJavaScript(
      `document.querySelector(".pd-viewer-body")?.textContent ?? ""`,
    ) as Promise<string>;
  await waitFor("the first copy", async () => (await body()) === "first");
  let raises = 0;
  file.focus = () => void raises++;
  await open("second");
  await waitFor("the second copy", async () => (await body()) === "second");
  return {
    windows: others().length,
    raises,
    body: await body(),
    held: running.windows.takeHeld(file.webContents.id),
  };
}
