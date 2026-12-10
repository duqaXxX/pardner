import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { BrowserWindow } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { CONTENT, opening } from "../contents.ts";
import { waitFor } from "../wait.ts";

/** What the panel was asked: a preview by its window, path and title, or a close by its window. */
type Asked = { id: number; path?: string; name?: string };

/**
 * Quick Look from the pages of the real app, with the system's panel replaced by a recorder (a real
 * one would open on this Mac's screen): what is written, where and with which modes, and what the
 * page's close, the window's end and the app's start remove.
 */
export default async function (running: Running, { root }: { root: string }) {
  const swept = !existsSync(join(root, "stale"));
  const real = running.system.closePreview;
  const asked: Asked[] = [];
  running.system.previewFile = (id, path, name) => void asked.push({ id, path, name });
  running.system.closePreview = (id) => void asked.push({ id });

  const main = running.window;
  const call = (window: BrowserWindow, script: string) =>
    window.webContents.executeJavaScript(
      `${script}.then(() => "ok", (error) => String(error.message))`,
    );
  const preview = (name: string) =>
    `host.previewFile({ name: ${JSON.stringify(name)}, bytes: new Uint8Array([104, 105]) })`;
  const last = () => asked.findLast((one) => one.path !== undefined) as Required<Asked>;
  const mode = (path: string) => statSync(path).mode & 0o777;

  const answered = await call(main, preview("a b/ü.pdf"));
  const first = last();
  const written = {
    name: first.name,
    root: dirname(dirname(first.path)) === root,
    bytes: Array.from(readFileSync(first.path)),
    modes: [mode(root), mode(dirname(first.path)), mode(first.path)],
  };
  const closed = await call(main, "host.closePreview()");
  const removed = !existsSync(first.path) && readdirSync(root).length === 0;

  // A file's window previews, and its end removes its file, closed or destroyed.
  const ended: unknown[] = [];
  for (const end of ["close", "destroy"] as const) {
    const had = new Set(BrowserWindow.getAllWindows().map((window) => window.id));
    await call(main, opening(CONTENT.file));
    const [file] = BrowserWindow.getAllWindows().filter((window) => !had.has(window.id));
    if (file === undefined) return { error: "no file window" };
    const id = file.webContents.id;
    await call(file, preview("b.pdf"));
    const held = last();
    asked.length = 0;
    file[end]();
    await waitFor("the file window to end", () => file.isDestroyed() && !existsSync(held.path));
    // The system's own call, for a window that is gone, closes nothing and throws nothing.
    real(id);
    ended.push(asked.some((one) => one.id === id));
  }

  const unlisted = await call(main, preview("a.webloc"));

  // Left for the quit to sweep: no window owns it.
  mkdirSync(join(root, "left"));
  writeFileSync(join(root, "left", "a"), "a");
  return { swept, answered, written, closed, removed, ended, unlisted };
}
