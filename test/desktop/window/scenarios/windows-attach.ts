import type { BrowserWindow } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { CHANNEL_ID, delivered, Talk } from "../../conversation/data.ts";
import { ALICE, keyOf } from "../../rows/session.ts";
import { newWindows, pairWindows } from "../app-windows.ts";
import { devices, names } from "../shell.ts";
import { pageOf } from "../thread-views.ts";
import { waitFor } from "../wait.ts";

/**
 * A thread detached and attached again by the app's own pages and main process (#115): the column's cached composer must take what was
 * typed in the thread's window, after `Attach` and after a close of the window, and the column opens again, also on the sessions board.
 * Then the window's `Go to #channel`, through the main process's gate (#620). The link's events are told by hand.
 */
export default async function (running: Running) {
  await pairWindows(running);
  const { router, windows, window: main } = running;
  const talk = new Talk();
  talk.answer("Done at last.");
  const key = keyOf(talk.prompt);
  const place = { channel: CHANNEL_ID, thread: key };

  const page = (window: BrowserWindow, script: string) =>
    pageOf(window)
      .executeJavaScript(script)
      .catch((error) => {
        throw new Error(`${error} in: ${script}`);
      });
  const world = async (window: BrowserWindow) => {
    // A page asks the link, as it starts, to say its readings again (`link:sync`), and the readings of the answer open with a `reset`. Asking once more
    // and waiting for it puts that reset behind, so that it cannot empty what is told by hand here.
    await page(window, "host.sync().then(() => true)");
    const { id } = pageOf(window);
    router.deliverTo(id, "link:light", "connected");
    router.deliverTo(id, "link:devices", devices());
    for (const event of [
      { is: "reset" },
      names([[CHANNEL_ID, "one"]]),
      delivered(talk),
      { is: "loaded" },
    ] as const)
      router.deliverTo(id, "link:reading", event);
  };
  /** Waits until `script` is `wanted` in `window`, and gives it: a run that never gets there fails with what it waited for. */
  const becomes = async (window: BrowserWindow, script: string, wanted: unknown) => {
    const end = Date.now() + 20_000;
    for (;;) {
      const value = await page(window, script);
      if (value === wanted) return value as unknown;
      if (Date.now() > end)
        throw new Error(
          `gave up waiting for ${JSON.stringify(wanted)}, last ${JSON.stringify(value)}, in: ${script}`,
        );
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  const has = (selector: string) => `document.querySelector('${selector}') !== null`;

  const PANEL = "#pd-panel";
  const COLUMN = `${PANEL} .pd-composer [contenteditable="true"]`;
  const OWN = `.pd-thread-window .pd-composer [contenteditable="true"]`;
  const textOf = (selector: string) => `document.querySelector('${selector}')?.textContent ?? null`;
  /** Types `text` at the field's end, as an input method commits it. */
  const type = async (window: BrowserWindow, selector: string, text: string) => {
    pageOf(window).focus();
    await page(
      window,
      `(() => { const field = document.querySelector('${selector}'); field.focus();
        const selection = getSelection(); selection.selectAllChildren(field); selection.collapseToEnd(); })()`,
    );
    await pageOf(window).insertText(text);
  };
  /** The main process's draft of the thread, once it is `text`. */
  const draft = (text: string) =>
    becomes(main, `host.draft({ place: ${JSON.stringify(place)} }).then((d) => d.text)`, text);

  main.webContents.setBackgroundThrottling(false);
  await waitFor(
    "the end of the link's start-up",
    () => router.latest("link:devices") !== undefined,
  );
  router.publishPhase({ is: "paired" });
  await windows.showMain({ kind: "main", ...place });
  await becomes(main, has(".pd-window"), true);
  await world(main);
  router.deliverTo(main.webContents.id, "link:reading", { is: "unreached" });
  await becomes(main, has(COLUMN), true);
  await becomes(main, `document.querySelector(".pd-cover").hasAttribute("data-done")`, true);
  // `Detach` in the column, `Attach` in the thread's window, by the index the system counts: a submenu's own entries in its place.
  running.system.popMenu = async (_window, entries) =>
    entries
      .flatMap((entry) => (entry && "items" in entry ? entry.items : [entry]))
      .findIndex((entry) => entry?.label === "Detach" || entry?.label === "Attach");

  /** Detaches the column's thread by its menu: its window, drawn. */
  const detach = async () => {
    const since = newWindows();
    await page(main, `document.querySelector('${PANEL} [aria-label="Thread actions"]').click()`);
    const made = () =>
      since().find((window) => pageOf(window).getURL().startsWith("app://thread/"));
    await waitFor(
      "the thread's window",
      () => made() !== undefined && !pageOf(made() as BrowserWindow).isLoading(),
    );
    const window = made() as BrowserWindow;
    pageOf(window).setBackgroundThrottling(false);
    await becomes(window, `document.querySelector("#root") !== null`, true);
    await world(window);
    await becomes(window, has(OWN), true);
    return window;
  };
  /** The window's `Attach`. */
  const attach = (window: BrowserWindow) =>
    page(window, `document.querySelector('[aria-label="Thread actions"]').click()`);
  /** The thread's window ended: the column's field once it holds `text`. */
  const attached = async (window: BrowserWindow, text: string) => {
    await waitFor("the window to end", () => window.isDestroyed());
    return becomes(main, textOf(COLUMN), text);
  };

  await type(main, COLUMN, "hello");
  const before = await draft("hello");

  // By the menu.
  let own = await detach();
  const closed = await becomes(main, has(PANEL), false);
  const inWindow = await becomes(own, textOf(OWN), "hello");
  await type(own, OWN, " world");
  await draft("hello world");
  await attach(own);
  const byButton = await attached(own, "hello world");
  await type(main, COLUMN, "!");
  const after = await draft("hello world!");

  // By a close of the window, as the red button.
  own = await detach();
  await becomes(own, textOf(OWN), "hello world!");
  await type(own, OWN, " again");
  await draft("hello world! again");
  own.close();
  const byClose = await attached(own, "hello world! again");

  // With the sessions board up: the column opens on it.
  own = await detach();
  await becomes(main, has(PANEL), false);
  await page(main, `document.querySelector('[data-nav="board:"]').click()`);
  await becomes(main, has(".pd-board"), true);
  await type(own, OWN, " there");
  await draft("hello world! again there");
  await attach(own);
  const onBoard = await attached(own, "hello world! again there");
  const board = await page(main, has(".pd-board"));

  // `Go to #channel` from the thread's window: the thread is set `Done`, which its channel hides, and stands far above the newest
  // messages. The channel is looked at without it, and the press finds the main window on the sessions board.
  const from = talk.views.length;
  for (let n = 0; n < 60; n++) talk.said("floor");
  talk.put(
    "state",
    ALICE,
    { state: "done" },
    {
      thread: talk.prompt,
      re: [ALICE, 0xf0],
      field: { slot: "state", senderKind: "app" },
    },
  );
  router.deliverTo(main.webContents.id, "link:reading", delivered(talk, from));
  own = await detach();
  await becomes(main, has(PANEL), false);
  const block = `.pd-block[data-message="${key}"]`;
  await page(main, `document.querySelector('[data-nav="channel:${CHANNEL_ID}"]').click()`);
  await becomes(main, has(".pd-board"), false);
  await becomes(main, `document.querySelector(".pd-block") !== null`, true);
  const hidden = !(await page(main, has(block)));
  await page(main, `document.querySelector('[data-nav="board:"]').click()`);
  await becomes(main, has(".pd-board"), true);
  await page(own, `document.querySelector('.pd-thread-go').click()`);
  await becomes(main, has(".pd-board"), false);
  const inSight = await becomes(
    main,
    `((b) => b !== null && b.getBoundingClientRect().top >= 0 && b.getBoundingClientRect().bottom <= innerHeight)(document.querySelector('${block}'))`,
    true,
  );
  // The thread stays in its own window: the column does not take it.
  const beside = await page(main, has(PANEL));
  const kept = !own.isDestroyed();

  return {
    ...{ before, closed, inWindow, byButton, after, byClose, onBoard, board },
    goTo: { hidden, inSight, beside, kept },
  };
}
