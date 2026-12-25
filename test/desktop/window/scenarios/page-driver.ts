import { BrowserWindow, ipcMain, session, webContents } from "electron";
import { WINDOWS } from "../../../../app/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { WEB_PREFERENCES } from "../../../../desktop/main/window.ts";
import { answer } from "../driver-loop.ts";

/**
 * The main-process half of the page driver (`page-driver.ts` is the other and documents the API):
 * a window of the product's own settings and scheme whose preload is the fake host's, steered by
 * the commands of `driver-loop.ts`.
 */
/** The longest an input command waits for its event. */
const INPUT_MS = 30_000;

/** Whether `source` parses as one expression (the driver wraps those to carry a thrown message back). */
function isExpression(source: string): boolean {
  try {
    new Function(`return (${source}\n)`);
    return true;
  } catch {
    return false;
  }
}

type Point = { x: number; y: number };
/** What a press and its release say beside their point (`Page.mouse`). */
type Pressed = { clicks?: number; button?: "left" | "right"; shift?: boolean; control?: boolean };

/** What `sendInputEvent` takes for a press or a release. */
const pressed = ({ x, y }: Point, { clicks = 1, button = "left", shift, control }: Pressed) => ({
  x,
  y,
  button,
  clickCount: clicks,
  modifiers: [...(shift ? ["shift" as const] : []), ...(control ? ["control" as const] : [])],
});

export default async function (
  running: Running,
  params: { preload: string; answerMs: number; commandMs?: number },
) {
  // What the fake host in the next page is made with: the answers, and the window it stands for.
  let setup: unknown = { fixtures: {}, window: {} };
  ipcMain.on("driver:fixtures", (event) => {
    event.returnValue = setup;
  });
  const window = new BrowserWindow({
    show: false,
    width: 800,
    height: 600,
    // Not throttled in the background, so that the page runs while the Mac's screen is locked.
    webPreferences: { ...WEB_PREFERENCES, preload: params.preload, backgroundThrottling: false },
  });
  // The app's own windows, which no test looks at.
  running.windows.panel().destroy();
  running.window.destroy();
  const contents = window.webContents;

  // What the fake host in the page answers, once the page has done what it was told.
  const done = new Map<number, (value: unknown) => void>();
  ipcMain.on("driver:done", (_event, id: number, value: unknown) => done.get(id)?.(value));
  let last = 0;
  let loaded = false;
  let held: "left" | "right" | null = null; // the button that is down: a move then is a drag
  // A page that is gone, hung or not loaded yet would hold the command for ever: it fails with the op.
  const tell = (op: string, data?: unknown) =>
    new Promise((resolve, reject) => {
      if (!loaded) return reject(new Error(`${op}: no page is loaded`));
      const id = ++last;
      const timer = setTimeout(() => {
        done.delete(id);
        reject(new Error(`${op}: the page did not answer in ${params.answerMs} ms`));
      }, params.answerMs);
      done.set(id, (value) => {
        clearTimeout(timer);
        resolve(value);
      });
      contents.send("driver:op", id, op, data);
    });

  // The events the page has had, by type, and who waits for one.
  const had = new Map<string, number>();
  const waiting = new Set<() => void>();
  ipcMain.on("driver:input", (_event, type: string) => {
    had.set(type, (had.get(type) ?? 0) + 1);
    for (const check of waiting) check();
  });
  /**
   * Runs `send`, waits until the page has had that many more events of each type, then until it has run what its listeners deferred: after
   * a press or a key Chromium holds their timers, messages and animation frames until a frame, and runs an `eval` before them, which
   * would read the page as it was before the input's effect. An input that makes no event (a stopped one, a page of no preload) is not
   * waited for beyond `INPUT_MS`.
   */
  const delivered = async (events: Record<string, number>, send: () => void) => {
    await new Promise<void>((resolve) => {
      const targets = Object.entries(events).map(
        ([type, n]) => [type, (had.get(type) ?? 0) + n] as const,
      );
      const done = () => {
        clearTimeout(timer);
        waiting.delete(check);
        resolve();
      };
      const check = () => {
        if (targets.every(([type, target]) => (had.get(type) ?? 0) >= target)) done();
      };
      const timer = setTimeout(done, INPUT_MS);
      waiting.add(check);
      send();
      check();
    });
    if (loaded) await tell("settle");
  };

  const commands: Record<string, (args: never) => unknown> = {
    load: async ({
      page,
      fixtures,
      window: as,
    }: {
      page: string;
      fixtures: unknown;
      window: unknown;
    }) => {
      // The page is served from the origin the kind's real window has (the main window's by default).
      const url = `${WINDOWS[(as as { kind?: keyof typeof WINDOWS }).kind ?? "main"].origin}/${page}`;
      // The scheme answers a missing page with an empty 404, which a window shows as a blank page.
      const found = await session.defaultSession.fetch(url);
      if (!found.ok) throw new Error(`no page ${page}: the scheme answered ${found.status}`);
      setup = { fixtures, window: as };
      loaded = false;
      await window.loadURL(url);
      // The app's fonts are in before a case starts: one that arrives later changes widths between two reads.
      await contents.executeJavaScript(
        "Promise.allSettled([...document.fonts].map((face) => face.load())).then(() => 1)",
      );
      loaded = true;
    },
    set: (fixtures: unknown) => tell("set", fixtures),
    hold: (method: unknown) => tell("hold", method),
    release: (method: unknown) => tell("release", method),
    emit: (event: unknown) => tell("emit", event),
    calls: () => tell("calls"),
    settings: () => ({
      throttling: contents.getBackgroundThrottling(),
      windows: BrowserWindow.getAllWindows().length,
    }),
    // Electron says only that a script threw: the message is caught here and thrown again outside.
    eval: async (expression: string) => {
      // A list of statements (`mount(); true`) is no expression: it runs as a script, and the script's last value is the answer.
      if (!isExpression(expression)) return await contents.executeJavaScript(expression);
      const run = (await contents.executeJavaScript(
        `(async () => { try { return { value: await (${expression}) }; }
          catch (error) { return { error: String(error?.message ?? error) }; } })()`,
      )) as { value?: unknown; error?: string };
      if (run.error !== undefined) throw new Error(run.error);
      return run.value;
    },
    click: ({ x, y, ...options }: Point & Pressed) => {
      contents.focus();
      return delivered({ pointerup: 1 }, () => {
        contents.sendInputEvent({ type: "mouseMove", x, y });
        contents.sendInputEvent({ type: "mouseDown", ...pressed({ x, y }, options) });
        contents.sendInputEvent({ type: "mouseUp", ...pressed({ x, y }, options) });
      });
    },
    mouse: ({
      type,
      x,
      y,
      button,
      scrollBar,
      ...options
    }: Point &
      Omit<Pressed, "button"> & {
        type: "move" | "down" | "up";
        button?: "left" | "right" | "none";
        scrollBar?: boolean;
      }) => {
      contents.focus();
      if (type === "move") {
        // `none` is a move after a release the page never heard: no button is down in the event.
        const down = button === "none" ? null : (button ?? held);
        return delivered({ pointermove: scrollBar ? 0 : 1 }, () =>
          contents.sendInputEvent({
            type: "mouseMove",
            x,
            y,
            modifiers: down === null || down === undefined ? undefined : [`${down}buttondown`],
          }),
        );
      } else {
        const event = pressed(
          { x, y },
          { ...options, button: button === "right" ? "right" : "left" },
        );
        held = type === "down" ? event.button : null;
        return delivered({ [type === "down" ? "pointerdown" : "pointerup"]: 1 }, () =>
          contents.sendInputEvent({ type: type === "down" ? "mouseDown" : "mouseUp", ...event }),
        );
      }
    },
    wheel: ({ x, y, deltaY }: { x: number; y: number; deltaY: number }) => {
      contents.focus();
      return delivered({ wheel: 1 }, () => {
        contents.sendInputEvent({ type: "mouseMove", x, y });
        contents.sendInputEvent({
          type: "mouseWheel",
          x,
          y,
          deltaX: 0,
          deltaY,
          wheelTicksY: Math.sign(deltaY),
          canScroll: true,
          hasPreciseScrollingDeltas: true,
        });
      });
    },
    resize: ({ width, height }: { width: number; height: number }) => {
      const [wideBefore, highBefore] = window.getContentSize();
      window.setContentSize(width, height);
      const [wide = 0, high = 0] = window.getContentSize();
      const size = { width: wide, height: high };
      // The page has the new size, and its listeners run, only with its `resize` event: a click before it
      // reads coordinates of the old layout. The event's report cannot arrive before this wait is set up.
      if (!loaded || (wide === wideBefore && high === highBefore)) return size;
      return delivered({ resize: 1 }, () => {}).then(() => size);
    },
    // A key's own events (`keydown`, `keyup`); `type` is for text.
    press: ({
      key,
      modifiers,
    }: {
      key: string;
      modifiers: ("shift" | "control" | "alt" | "meta")[];
    }) => {
      contents.focus();
      return delivered({ keyup: 1 }, () => {
        for (const type of ["keyDown", "keyUp"] as const)
          contents.sendInputEvent({ type, keyCode: key, modifiers });
      });
    },
    keys: (
      events: { type: "keyDown" | "char" | "keyUp"; keyCode: string; modifiers?: string[] }[],
    ) => {
      contents.focus();
      // A held key repeats its press and releases once, and a list may end with a key still down.
      const count = (type: string) => events.filter((event) => event.type === type).length;
      return delivered({ keydown: count("keyDown"), keyup: count("keyUp") }, () => {
        for (const event of events) contents.sendInputEvent(event as never);
      });
    },
    selectAll: () => {
      contents.focus();
      contents.selectAll();
    },
    history: (to: "undo" | "redo") => {
      contents.focus();
      contents[to]();
    },
    // A command of the DevTools protocol, which the page cannot make: the input method (`Input.imeSetComposition`) and the key an editing command names.
    cdp: ({ method, params: args }: { method: string; params?: object }) => {
      if (!contents.debugger.isAttached()) contents.debugger.attach("1.3");
      return contents.debugger.sendCommand(method, args);
    },
    type: (text: string) => {
      contents.focus();
      return delivered({ keyup: [...text].length }, () => {
        for (const keyCode of text)
          for (const type of ["keyDown", "char", "keyUp"] as const)
            contents.sendInputEvent({ type, keyCode });
      });
    },
  };

  const limitS = params.commandMs === undefined ? undefined : params.commandMs / 1000;
  await answer(commands, webContents, { limitS });
  if (contents.debugger.isAttached()) contents.debugger.detach();
  return "closed";
}
