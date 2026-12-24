import { type BrowserWindow, type Display, type Rectangle, screen } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { appWindows } from "../app-windows.ts";
import { waitFor } from "../wait.ts";

/**
 * The real app's main window: its title bar, and its page loaded again after the main process told the four state events. The main
 * process tells them once, when the page has loaded, and the preload keeps none, so the page shows them only if it listened from its start.
 * A form window beside it keeps the system's title bar; the Settings window has none, keeps its size and is centred on the screen
 * of the main window.
 */
export default async function (running: Running) {
  const { router, window, windows } = running;
  /** The height the system's title bar takes of a window: none when the page is as high as the window. */
  const titleBar = (of: BrowserWindow) => (of.getSize()[1] ?? 0) - (of.getContentSize()[1] ?? 0);
  const seen = (expression: string) =>
    window.webContents.executeJavaScript(
      `new Promise((resolve) => { const end = Date.now() + 60_000;
        const poll = () => { const value = ${expression};
          value || Date.now() > end ? resolve(value || null) : setTimeout(poll, 5); };
        poll(); })`,
    );
  // The link says its own phase first (a Mac that is not paired), then, when its launch ends, the light, the relay and the devices,
  // of which the devices come last. The router keeps the last value of each event, so those tells must be in before what is told below
  // (issue #458).
  const first = await seen(
    `document.querySelector('.pd-gate[data-phase="unpaired"]') && "unpaired"`,
  );
  await waitFor(
    "the end of the link's start-up",
    () => router.latest("link:devices") !== undefined,
  );
  const bar = {
    position: window.getWindowButtonPosition(),
    frame: titleBar(window),
  };
  router.publishPhase({ is: "paired" });
  windows.phase({ is: "paired" }); // no Settings opens without a pairing
  router.deliver("link:light", "other-key");
  router.deliver("link:relay", { reachable: false });
  router.deliver("link:devices", {
    rows: [],
    pendingEntry: false,
    removing: [],
    seenTogether: false,
    notes: {},
    avatars: {},
    cards: {},
  });
  const loaded = new Promise<void>((resolve) =>
    window.webContents.once("did-finish-load", () => resolve()),
  );
  window.webContents.reload();
  await loaded;
  const late = await seen(
    `document.querySelector(".pd-otherkey") && { dot: document.querySelector(".pd-bar-dot").ariaLabel }`,
  );
  // For a red run's message (issue #458): what the page showed when it never showed the element.
  const lateState =
    late === null
      ? await window.webContents
          .executeJavaScript(
            `({ href: location.href, readyState: document.readyState,
            phase: document.querySelector(".pd-gate")?.dataset.phase,
            body: (document.body?.innerText ?? "").slice(0, 300) })`,
          )
          .then((page) => ({
            ...page,
            light: router.latest("link:light"),
            relay: router.latest("link:relay"),
          }))
      : undefined;
  await windows.open({ kind: "form", form: { is: "create" } });
  const form = appWindows(running).find((other) => other !== window);
  // The main window's screen is stood in by an area of the run's own: with one display, where the system puts a window
  // could not be told from the centre of that screen. Only the main window's bounds are answered with it, not the
  // form's, which fits its page at its own time.
  const main = window.getBounds();
  const matching = screen.getDisplayMatching.bind(screen);
  const real = matching(main).workArea;
  let area: Rectangle = { x: real.x + 10, y: real.y + 10, width: 1000, height: 760 };
  let asked = 0;
  screen.getDisplayMatching = (rect) => {
    if (JSON.stringify(rect) !== JSON.stringify(main)) return matching(rect);
    asked++;
    return { workArea: area } as Display;
  };
  const openSettings = async () => {
    await windows.open({ kind: "settings" });
    return appWindows(running).find((other) => other !== window && other !== form);
  };
  const end = (of: BrowserWindow) =>
    new Promise<void>((resolve) => {
      of.once("closed", () => resolve());
      of.destroy();
    });

  const settings = await openSettings();
  const drawn = settings && {
    frame: titleBar(settings),
    size: settings.getContentSize(),
    least: settings.getMinimumSize(),
    minimizable: settings.isMinimizable(),
    resizable: settings.isResizable(),
    maximizable: settings.isMaximizable(),
    fullScreenable: settings.isFullScreenable(),
  };
  const place: Record<string, unknown> = { area, first: settings?.getBounds() };
  // Asked again while open, it stays where the owner has it.
  settings?.setPosition(area.x, area.y);
  await openSettings();
  place.again = settings?.getBounds();
  if (settings) await end(settings);
  // A screen smaller than the window: its top left stays on it, with the traffic lights.
  area = { x: real.x + 30, y: real.y + 20, width: 700, height: 500 };
  const small = await openSettings();
  place.small = { area, bounds: small?.getBounds() };
  if (small) await end(small);
  // A screen between its least height and its opening one: it opens as high as the screen.
  area = { x: real.x + 30, y: real.y + 20, width: 1000, height: 640 };
  const mid = await openSettings();
  place.mid = mid?.getBounds().height;
  if (mid) await end(mid);
  // No main window on screen, minimised and then closed: the system places it.
  const before = asked;
  window.isMinimized = () => true;
  const minimised = await openSettings();
  if (minimised) await end(minimised);
  await end(window);
  const alone = await openSettings();
  place.unplaced = { asks: asked - before, opened: [!!minimised, !!alone] };
  return {
    first,
    bar,
    late,
    lateState,
    form: form && {
      position: form.getWindowButtonPosition(),
      frame: titleBar(form),
    },
    settings: drawn,
    place,
  };
}
