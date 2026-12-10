import { BrowserWindow } from "electron";
import type { Content } from "../../../../desktop/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { CONTENT, opening } from "../contents.ts";
import { waitFor } from "../wait.ts";

const ids = () => new Set(BrowserWindow.getAllWindows().map((w) => w.id));
const others = (had: Set<number>) => BrowserWindow.getAllWindows().filter((w) => !had.has(w.id));

/** Asks for the reply windows from the main window's page, and says which windows each ask made or raised. */
export default async function (running: Running) {
  const main = running.window;
  const open = (content: Content) => `host.openWindow(${JSON.stringify({ content })})`;
  const run = (script: string) => main.webContents.executeJavaScript(`${script}.then(() => true)`);
  const reply = (title: string, output: string): Content => ({ kind: "reply", title, output });
  const made = async (script: string) => {
    const had = ids();
    await run(script);
    return others(had);
  };

  // The same reply asked twice at once, so that the second comes while the first loads.
  const both = open(reply("Agent replied", "the output"));
  const twice = await made(`Promise.all([${both}, ${both}])`);
  const [first] = twice;
  if (first === undefined) return { twice: 0 };
  let raised = 0;
  first.focus = () => void raised++;
  // Its page takes the content, and a later ask puts none back in the main process.
  const pull = () => first.webContents.executeJavaScript("host.windowContent()");
  const taken = await pull();
  const again = (await made(both)).length;
  const kept = await pull();

  const output = (await made(open(reply("Agent replied", "another output")))).length;
  const title = (await made(open(reply("A note", "the output")))).length;
  // Where one text ends and the other starts counts, and so does each of two halves of a character alone.
  const split = (await made(open(reply("Agent repliedthe ", "output")))).length;
  const halves =
    (await made(open(reply("t", "\ud800")))).length +
    (await made(open(reply("t", "\udc00")))).length;

  const [table] = await made(open({ kind: "table", text: "| a |\n|---|", piece: 0, size: 14 }));
  const [file] = await made(opening(CONTENT.file));
  const minimisable = {
    reply: first.isMinimizable(),
    table: table?.isMinimizable(),
    file: file?.isMinimizable(),
    main: main.isMinimizable(),
  };

  first.close();
  await waitFor("the reply window to close", () => first.isDestroyed());
  const reopened = (await made(both)).length;

  return {
    twice: twice.length,
    raised,
    taken,
    again,
    kept,
    output,
    title,
    split,
    halves,
    minimisable,
    reopened,
  };
}
