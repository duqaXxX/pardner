import { BrowserWindow, screen } from "electron";
import type { Content } from "../../../../app/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { pairWindows } from "../app-windows.ts";
import { ID, opening } from "../contents.ts";
import { pageOf } from "../thread-views.ts";
import { waitFor } from "../wait.ts";

/**
 * A window asked from a thread's own window is placed by that window (#115). One display is split into two, so that the main window
 * and the thread window stand on two: the left half and the right half of the work area.
 */
export default async function (running: Running) {
  await pairWindows(running);
  const { workArea } = screen.getPrimaryDisplay();
  const half = Math.floor(workArea.width / 2);
  const left = { ...workArea, width: half };
  const right = { ...workArea, x: workArea.x + half, width: half };
  screen.getDisplayMatching = (bounds) => {
    const onRight = bounds.x + bounds.width / 2 >= right.x;
    return { id: onRight ? 2 : 1, workArea: onRight ? right : left } as Electron.Display;
  };
  const alive = () => BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed());
  const open = async (from: BrowserWindow, content: Content) => {
    const had = new Set(alive());
    await pageOf(from).executeJavaScript(`${opening(content)}.then(() => true)`);
    await waitFor("the new window", () => alive().some((window) => !had.has(window)));
    return alive().find((window) => !had.has(window)) as BrowserWindow;
  };
  const thread = `${"01".repeat(32)}${"01".repeat(16)}`;
  const main = running.window;
  main.setBounds({ x: left.x, y: left.y, width: left.width, height: left.height });
  const detached = await open(main, { kind: "thread", channel: ID, thread });
  detached.setBounds({ x: right.x, y: right.y, width: right.width, height: right.height });
  const centre = (window: BrowserWindow) => {
    const { x, width } = window.getBounds();
    return x + width / 2;
  };
  const reply = await open(detached, { kind: "reply", title: "t", output: "o" });
  const composer = await open(detached, {
    kind: "composer",
    channel: ID,
    thread,
    panel: false,
  });
  const ofMain = await open(main, { kind: "reply", title: "t", output: "another" });
  // A narrow thread window at its screen's right edge: a composer window wider than it stays whole on that screen.
  const other = `${"02".repeat(32)}${"02".repeat(16)}`;
  const narrow = await open(main, { kind: "thread", channel: ID, thread: other });
  narrow.setBounds({ x: right.x + right.width - 320, y: right.y, width: 320, height: 500 });
  const wide = (
    await open(narrow, { kind: "composer", channel: ID, thread: other, panel: false })
  ).getBounds();
  return {
    split: right.x,
    reply: centre(reply),
    composer: centre(composer),
    thread: centre(detached),
    ofMain: centre(ofMain),
    wide: { from: wide.x, to: wide.x + wide.width },
    end: right.x + right.width,
  };
}
