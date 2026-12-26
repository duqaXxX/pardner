import { type BrowserWindow, screen } from "electron";
import type { Content } from "../../../../app/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { newWindows, pairWindows } from "../app-windows.ts";
import { ID, opening } from "../contents.ts";
import { pageOf } from "../thread-views.ts";
import { waitFor } from "../wait.ts";

const keyOf = (n: string) => `${n.repeat(32)}${n.repeat(16)}`;
const THREADS = ["01", "02", "03", "04", "05", "06"].map(keyOf);

/**
 * Where a new thread's window opens (#571, point 2): at the size of the thread window focused last, else of the newest, else of the
 * one closed last. A hidden window is never focused, so a focus is emitted.
 */
export default async function (running: Running) {
  await pairWindows(running);
  const { workArea: work } = screen.getPrimaryDisplay();
  const open = async (key: string) => {
    const since = newWindows();
    const asked: Content = { kind: "thread", channel: ID, thread: key };
    await running.window.webContents.executeJavaScript(`${opening(asked)}.then(() => true)`);
    await waitFor("the new window", () => since().length > 0);
    return since()[0] as BrowserWindow;
  };
  const rectOf = (window: BrowserWindow) => window.getBounds();
  const place = (window: BrowserWindow, dx: number, dy: number, width: number, height: number) => {
    window.setBounds({ x: work.x + dx, y: work.y + dy, width, height });
    // As macOS tells the owner's own move and resize, which a `setBounds` that changes the size does not.
    window.emit("moved");
    window.emit("resized");
    return rectOf(window);
  };
  const close = async (window: BrowserWindow) => {
    window.close();
    await waitFor("the window to end", () => window.isDestroyed());
  };
  const [k1, k2, k3, k4, k5, k6] = THREADS as [string, string, string, string, string, string];

  // None open and none closed before: the window opens as any thread's does, as high as the main window.
  const a = await open(k1);
  const first = { height: a.getSize()[1], main: running.window.getSize()[1], work: work.height };
  const defaultWidth = a.getSize()[0];
  const placedA = place(a, 40, 40, 480, 420);
  const b = await open(k2);
  // The newest is the reference while no window has been focused.
  const second = rectOf(b);
  const placedB = place(b, 80, 60, 520, 440);
  // The window focused last is the reference, though it is not the newest.
  a.emit("focus");
  const c = await open(k3);
  const third = rectOf(c);
  const placedC = place(c, 120, 80, 560, 460);
  // The reference closed with others open: the newest of those is it.
  a.emit("focus");
  await close(a);
  const d = await open(k4);
  const fourth = rectOf(d);
  const placedD = place(d, 160, 100, 500, 430);
  // A window that is not in the set is never the reference: this one has left it and is closing.
  b.emit("focus");
  await close(b);
  b.emit("focus");
  const e = await open(k5);
  const fifth = rectOf(e);
  // With none open, the last closed gives its size and place.
  place(e, 200, 120, 540, 410);
  await close(c);
  await close(d);
  const lastSize = place(e, 220, 140, 530, 450);
  // Closed by the page's own close, which leaves the set before the window's `close` is heard.
  running.windows.close(pageOf(e).id);
  await waitFor("the window to end", () => e.isDestroyed());
  const f = await open(k6);
  const sixth = rectOf(f);
  // A zoomed reference gives the size and place it had before the zoom, not its screen's.
  const before = place(f, 60, 50, 470, 410);
  f.emit("focus");
  f.maximize();
  await waitFor("the window to zoom", () => f.isMaximized());
  const zoomed = { bounds: rectOf(f), normal: f.getNormalBounds() };
  const g = await open(k1);
  const seventh = rectOf(g);
  // A reference that fills a second screen (a fake one: the window says it is normal there, as one macOS filled it with) keeps its
  // screen, though a rectangle is remembered on the first: the next window opens on the second at the default size.
  const farScreen = { x: work.x + work.width, y: work.y, width: work.width, height: work.height };
  screen.getAllDisplays = () =>
    [
      { id: 9001, workArea: work },
      { id: 9002, workArea: farScreen },
    ] as Electron.Display[];
  f.isNormal = () => true;
  f.getNormalBounds = () => farScreen;
  const h = await open(k2);
  const dropped = { bounds: rectOf(h), second: farScreen, width: defaultWidth };
  return {
    first,
    placedA,
    second,
    placedB,
    third,
    placedC,
    fourth,
    placedD,
    fifth,
    lastSize,
    sixth,
    before,
    zoomed,
    seventh,
    dropped,
  };
}
