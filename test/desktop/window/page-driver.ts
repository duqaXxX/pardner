/**
 * The page test driver (design 6): a real Electron window, in a main process of its own, whose
 * `window.host` is the fake host (`../fake-host.ts`); the test runs here, in Node, and sends the
 * window commands. The window has the product's scheme, content policy, sandbox and lock-down,
 * `backgroundThrottling` off, and a data folder of its own for each run (`run.ts`). One run costs
 * about 0.3 s to start: open it once per test file, and `load` again for each case. The fake host is
 * the product's router on the fixtures (`../fake-host.ts`): the page is refused what its kind of
 * window may not send, with the router's own text.
 *
 *   const page = await openPage({ pages: testPages() });   // `pages`: built folder; default, the app's
 *   await page.load("index.html", { appInfo: { name: "Fake", version: "1", computerName: "Mac" } });  // fixtures: `Fixtures`
 *   await page.load("index.html", fixtures, { kind: "file", content });  // a page of another kind, with its content
 *   await page.set({ prefs: {...} });          // change answers; `emit("prefs:changed", p)` pushes an event
 *   await page.hold("printWindow");            // the method's calls wait for `release("printWindow")`
 *   await page.click("#send");                 // real mouse events at the element's centre
 *   await page.type("hello");                  // real key events; `press("Enter")` for a key's own handlers
 *   await page.selectAll();                    // Edit > Select All: a Command-A sent as a key event selects nothing
 *   await page.history("undo");                // Edit > Undo on the page's native history (`webContents.undo`)
 *   await page.until("document.querySelector('h1')?.textContent === 'Fake'");   // inputs are asynchronous
 *   await page.eval<string>("document.title"); // an expression in the page (not statements); its value must be cloneable
 *   await page.text("h1"); await page.style("#send", "color"); // the DOM, and a computed style
 *   await page.calls();                        // what the page asked of `window.host`, in order
 *   await page.close();                        // ends the process; throws if it did not end cleanly
 *
 * Open it in `before` and close it in `after`: a test that fails and never closes leaves the window's
 * process running until the run's limit (600 s), which holds the test process.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import type { Events } from "../../../desktop/host-interface.ts";
import { tempDirSync } from "../../support/temp.ts";
import type { Call, Emitted, Fixtures, PageWindow } from "../fake-host.ts";
import { type Outcome, startScenario } from "./run.ts";
import { decode, encode } from "./wire.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");
let built: string | undefined;

/** The fake host's preload, built once for the process into a folder that is removed at its end. */
function fakePreload(): string {
  if (built !== undefined) return built;
  const out = join(tempDirSync("pardner-test-fake-preload-"), "preload");
  // A test run sets NODE_ENV; the build wants none.
  const { NODE_ENV: _, ...env } = process.env;
  const result = spawnSync(
    process.execPath,
    [
      join(ROOT, "node_modules", "vite", "bin", "vite.js"),
      ...["build", "--config", join(import.meta.dirname, "vite.fake-preload.config.ts")],
      ...["--outDir", out, "--bypass-lock"],
    ],
    { cwd: ROOT, env, encoding: "utf8", timeout: 600_000 },
  );
  if (result.status !== 0)
    throw new Error(`the fake preload did not build: ${result.stdout}${result.stderr}`);
  built = join(out, "index.cjs");
  return built;
}

/**
 * `value` as JavaScript source for `eval`, safe to put inside an expression: the driver's line reader ends a line at
 * U+2028 and U+2029 (Node's readline does), which JSON leaves as they are, and `<`, `>` and `/` are written as escapes
 * so that a text can close no tag or comment around the code (the usual sanitiser for code built from a value).
 */
export const literal = (value: unknown): string =>
  (JSON.stringify(value) ?? "undefined").replace(
    /[<>/\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

/** One raw key event for `Page.keys`: `keyCode` as `press` takes it, `isAutoRepeat` among the modifiers for a held key's repeat. */
export interface KeyEvent {
  type: "keyDown" | "char" | "keyUp";
  keyCode: string;
  modifiers?: string[];
}

export interface Page {
  /**
   * Loads `<page>` from the origin of the kind of `as` (the main window's, by default: `app://main/`)
   * with these answers (`page` may carry a query); resolves when the page has loaded. A kind other
   * than main finds the page in its own folder, as `testPages` puts it.
   */
  load(page: string, fixtures?: Fixtures, as?: PageWindow): Promise<void>;
  set(fixtures: Fixtures): Promise<void>;
  /** The calls of `method` wait for their answer until `release`. */
  hold(method: string): Promise<void>;
  release(method: string): Promise<void>;
  /** Pushes an event, which the page hears only if its kind does; `link:phase` brings the gate with it, and `link:gate` is no event of its own. */
  emit<E extends Emitted>(event: E, payload: Events[E]): Promise<void>;
  calls(): Promise<Call[]>;
  /** What the driver's window is set to: its own tests read it. */
  settings(): Promise<{ throttling: boolean; windows: number }>;
  eval<T = unknown>(expression: string): Promise<T>;
  /** Polls `expression` in the page until it is truthy; throws with the expression when `ms` pass. */
  until(expression: string, ms?: number): Promise<void>;
  text(selector: string): Promise<string>;
  /** The computed value of a CSS property of the first element that `selector` names. */
  style(selector: string, property: string): Promise<string>;
  /** A real click at the centre of the first element that `selector` names, scrolled into view first. */
  click(selector: string): Promise<void>;
  type(text: string): Promise<void>;
  /** The Edit menu's Select All (`webContents.selectAll`): a Command-A sent as a key event selects nothing. */
  selectAll(): Promise<void>;
  /** The page's native history, one step back or forth (`webContents.undo`, `redo`), as the main process does for Edit > Undo and Redo. */
  history(to: "undo" | "redo"): Promise<void>;
  /** A command of the DevTools protocol on the page (the input method's `Input.imeSetComposition` and `Input.insertText`, the accessibility tree), with its answer; detached at `close`. */
  cdp<T = unknown>(method: string, params?: object): Promise<T>;
  /** A key's own events; `modifiers` are held for them (`meta` is Cmd). */
  press(key: string, modifiers?: Array<"shift" | "control" | "alt" | "meta">): Promise<void>;
  /** Raw key events in order, as the system makes them; `isAutoRepeat` in `modifiers` is the repeat of a held key. */
  keys(events: KeyEvent[]): Promise<void>;
  /**
   * One real mouse event at a point of the page, in CSS pixels: a drag is a `down`, some `move`s and an `up`;
   * `clicks` is 2 on the second press and release of a double click. A `click` is all three at an element's centre.
   * `button` is the right one for a press and its release; for a move it says which button the event reports as
   * down (`none` is a move after a release the page never heard), the held one by default. `shift` holds Shift,
   * and `control` Control, for a press and its release.
   *
   * A command resolves once the page has had its event. `scrollBar` is a move that drags a native scroll bar's
   * thumb: the page has no event of it, so the command does not wait.
   */
  mouse(
    type: "move" | "down" | "up",
    x: number,
    y: number,
    options?: {
      clicks?: number;
      button?: "left" | "right" | "none";
      shift?: boolean;
      control?: boolean;
      scrollBar?: boolean;
    },
  ): Promise<void>;
  /** A real wheel event of the system, `deltaY` pixels (negative scrolls down), with the pointer moved to the point first. */
  wheel(x: number, y: number, deltaY: number): Promise<void>;
  /** Sets the window's content size and returns what it became (a window keeps its least size). */
  resize(width: number, height: number): Promise<{ width: number; height: number }>;
  close(): Promise<Outcome>;
}

/** Starts the driver's process and its window; `pages` is the built folder the scheme serves. */
export async function openPage(
  options: { pages?: string; answerMs?: number; binary?: string; switches?: string[] } = {},
): Promise<Page> {
  const { child, done } = startScenario({
    name: "page-driver",
    options: { pages: options.pages },
    // `answerMs`: how long a command waits for the page to answer it.
    params: { preload: fakePreload(), answerMs: options.answerMs ?? 60_000 },
    interactive: true,
    binary: options.binary,
    switches: options.switches,
    limitMs: 600_000, // the whole run, which holds every case of a file
  });
  child.stdin?.on("error", () => {}); // the process is gone: `ended` answers the command that wrote
  child.stdout?.setEncoding("utf8"); // a character of several bytes may arrive in two chunks
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  let buffer = "";
  child.stdout?.on("data", (chunk) => {
    const lines = (buffer + chunk).split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.startsWith("@@driver ")) continue;
      const { id, value, error } = decode(line.slice(9)) as {
        id: number;
        value?: unknown;
        error?: string;
      };
      if (error === undefined) pending.get(id)?.resolve(value);
      else pending.get(id)?.reject(new Error(error));
      pending.delete(id);
    }
  });
  // A process that ends with a command unanswered fails it, with what the process said.
  let over: Error | undefined;
  const ended = done.then((outcome) => {
    over = new Error(`the driver ended: ${JSON.stringify(outcome.result)}`);
    for (const { reject } of pending.values()) reject(over);
    return outcome;
  });
  let last = 0;
  const send = <T>(op: string, args?: unknown) =>
    new Promise<T>((resolve, reject) => {
      if (over !== undefined) return reject(over);
      pending.set(++last, { resolve: resolve as (value: unknown) => void, reject });
      child.stdin?.write(`${encode({ id: last, op, args })}\n`);
    });
  const evaluate = <T>(expression: string) => send<T>("eval", expression);
  const first = (selector: string) => `document.querySelector(${literal(selector)})`;

  return {
    load: (page, fixtures = {}, as = {}) => send("load", { page, fixtures, window: as }),
    set: (fixtures) => send("set", fixtures),
    hold: (method) => send("hold", method),
    release: (method) => send("release", method),
    emit: (event, payload) => send("emit", { event, payload }),
    calls: () => send("calls"),
    settings: () => send("settings"),
    eval: evaluate,
    async until(expression, ms = 30_000) {
      const holds = await evaluate<boolean>(
        `new Promise((resolve) => { const end = Date.now() + ${ms};
          const poll = () => { let ok = false; try { ok = Boolean(${expression}); } catch {}
            if (ok || Date.now() > end) resolve(ok); else setTimeout(poll, 2); };
          poll(); })`,
      );
      if (holds) return;
      // A red run in CI says what the page showed then; a snapshot that fails is said too, and the error stays the original.
      const snapshot = await evaluate<unknown>(
        `({ href: location.href, readyState: document.readyState,
          body: (document.body?.innerText ?? "").slice(0, 300) })`,
      ).then(
        (page) => JSON.stringify(page),
        (error: unknown) => `not taken: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new Error(`still not true after ${ms} ms: ${expression}\npage then: ${snapshot}`);
    },
    text: (selector) => evaluate(`${first(selector)}?.textContent ?? null`),
    style: (selector, property) =>
      evaluate(`getComputedStyle(${first(selector)}).getPropertyValue(${literal(property)})`),
    async click(selector) {
      const at = await evaluate<{ x: number; y: number } | null>(
        `(() => { const el = ${first(selector)}; if (!el) return null;
          el.scrollIntoView({ block: "center", inline: "center" });
          const r = el.getBoundingClientRect();
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`,
      );
      if (at === null) throw new Error(`nothing to click: ${selector}`);
      await send("click", at);
    },
    type: (text) => send("type", text),
    selectAll: () => send("selectAll"),
    history: (to) => send("history", to),
    cdp: (method, params) => send("cdp", { method, params }),
    press: (key, modifiers = []) => send("press", { key, modifiers }),
    keys: (events) => send("keys", events),
    mouse: (type, x, y, { clicks = 1, button, shift, control, scrollBar } = {}) =>
      send("mouse", { type, x, y, clicks, button, shift, control, scrollBar }),
    wheel: (x, y, deltaY) => send("wheel", { x, y, deltaY }),
    resize: (width, height) => send("resize", { width, height }),
    async close() {
      await send("close");
      const outcome = await ended;
      if (outcome.exit.code !== 0 || outcome.exit.timedOut)
        throw new Error(`the driver ended badly: ${JSON.stringify(outcome.exit)}`);
      return outcome;
    },
  };
}
