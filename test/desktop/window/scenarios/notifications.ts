/**
 * The notifications and their buttons (P10 design 4.4 to 4.6) in the running app, with the maker replaced by
 * `notification.ts`'s: the panel's page asks for them as the product's does, the events macOS would send are emitted on
 * the fake objects, and the lock is moved by the events the main process hears. The run's history holds one delivered
 * request and one id that is no notification's, and answers when the scenario says.
 */
import { app, BrowserWindow, powerMonitor } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { pairWindows } from "../app-windows.ts";
import { type FakeNotification, fake, log, made } from "../notification.ts";
import { waitFor } from "../wait.ts";

const CHANNEL = "ab".repeat(32);
const THREAD = "cd".repeat(48);
const id = (n: number) => `${CHANNEL}/${THREAD}/${n.toString(16).padStart(2, "0").repeat(48)}`;
const DONE = `done/${CHANNEL}/${THREAD}/0f0f0f0f-0f0f-0f0f-0f0f-0f0f0f0f0f0f`;
const CHECKS = `checks/${CHANNEL}/${THREAD}/0e0e0e0e-0e0e-0e0e-0e0e-0e0e0e0e0e0e`;
/** One turn of the main process's loop, and of the page's. */
const turn = () => new Promise((resolve) => setImmediate(resolve));

export default async function (running: Running, params: { adopted: string }) {
  const { windows, router } = running;
  const panel = windows.panel();
  await waitFor("the panel's load", () => !panel.webContents.isLoading());
  const page = <T>(window: BrowserWindow, script: string) =>
    window.webContents.executeJavaScript(script) as Promise<T>;
  const host = <T = void>(call: string) => page<T>(panel, `host.${call}`);

  // What comes to the front, in place of the system: the app's activation and the main window's.
  let activated = 0;
  app.focus = () => {
    activated++;
  };
  const opened: unknown[] = [];
  const showMain = windows.showMain;
  windows.showMain = (target) => {
    opened.push(target);
    return showMain(target);
  };

  // `notify:delivered` waits for the history the app asked for at its start.
  await page(
    panel,
    "window.delivered = null; host.deliveredNotifications().then((ids) => { delivered = ids; }); 0",
  );
  await page(panel, "window.pressed = []; host.onNotificationPress((p) => pressed.push(p)); 0");
  await new Promise((resolve) => setTimeout(resolve, 300));
  const held = await page(panel, "window.delivered");
  fake.release();
  await waitFor("the delivered ids", () => page<boolean>(panel, "window.delivered !== null"));
  const start = { held, delivered: await page(panel, "window.delivered"), log: [...log] };

  /** The object made last for `which`. */
  const object = (which: string) => made.findLast((one) => one.id === which) as FakeNotification;
  const delivered = () => host<string[]>("deliveredNotifications()");
  const show = (which: string, more: object = {}) =>
    host(
      `showNotification(${JSON.stringify({
        id: which,
        group: `${CHANNEL}/${THREAD}`,
        title: "fix the build",
        subtitle: "Allow? · build · #alpha",
        body: "Bash ls",
        ...more,
      })})`,
    );
  const remove = (...ids: string[]) => host(`removeNotifications(${JSON.stringify({ ids })})`);
  /** What the log gained since `from`. */
  const since = (from: number) => log.slice(from);

  // The Settings window alone may ask what macOS allows.
  await pairWindows(running);
  await windows.open({ kind: "settings", pane: "Notifications" });
  const settings = BrowserWindow.getAllWindows().find(
    (window) => window.webContents.getURL() === "app://settings/",
  ) as BrowserWindow;
  const access = () => page<string>(settings, "host.notificationAccess()");
  const asked: string[] = [await access()];

  // What the maker is given, for each kind of buttons and for none.
  const kinds = ["permission", "shell", "hold", undefined] as const;
  for (const [at, buttons] of kinds.entries())
    await show(id(at + 1), buttons === undefined ? {} : { buttons });
  const given = kinds.map((_, at) => object(id(at + 1)).options);
  await waitFor("the shows", async () => (await access()) === "allowed");
  asked.push(await access());

  fake.shows = false;
  await show(id(9));
  object(id(9)).emit("failed", {}, "Notifications are not allowed for this application");
  asked.push(await access());
  await turn();
  const failedGone = (await delivered()).includes(id(9));
  await show(id(10));
  object(id(10)).emit("show");
  asked.push(await access());
  fake.shows = true;

  // The same id again: the old object is closed before the new one is shown.
  let from = log.length;
  await show(id(20));
  const first = object(id(20)).number;
  await turn();
  await show(id(20));
  const second = object(id(20)).number;
  await turn();
  const replaced = { first, second, log: since(from) };

  // Dismissed, then raised again: the dismissed object is closed, and the new one is left.
  await show(id(21));
  const dismissed = object(id(21));
  from = log.length;
  dismissed.emit("close", {});
  await turn();
  await turn();
  const afterDismiss = { closed: dismissed.closed, kept: (await delivered()).includes(id(21)) };
  await show(id(21));
  await turn();
  const again = { ...afterDismiss, newClosed: object(id(21)).closed, log: since(from) };

  // A removal asked before `show`, which waits for it.
  fake.shows = false;
  await show(id(22));
  const pending = object(id(22));
  from = log.length;
  await remove(id(22));
  await turn();
  const waiting = { log: since(from), listed: (await delivered()).includes(id(22)) };
  pending.emit("show");
  await turn();
  await turn();
  const early = { waiting, log: since(from), number: pending.number };

  // The wait ends at the `close()` of the object: the same id raised again stays.
  await show(id(23));
  const dropped = object(id(23));
  await remove(id(23));
  from = log.length;
  await show(id(23));
  const kept = object(id(23));
  dropped.emit("show");
  kept.emit("show");
  await turn();
  await turn();
  const ended = {
    log: since(from),
    numbers: [dropped.number, kept.number],
    listed: (await delivered()).includes(id(23)),
  };

  // A removal asked before a `failed`.
  await show(id(24));
  const refused = object(id(24));
  await remove(id(24));
  from = log.length;
  refused.emit("failed", {}, "no");
  await turn();
  await turn();
  const early2 = { log: since(from), number: refused.number };
  fake.shows = true;

  // A removal of what was shown, and of what nothing holds.
  await show(id(25));
  await turn();
  from = log.length;
  await remove(id(25), id(26));
  const plain = { log: since(from), number: object(id(25)).number };

  /** What the panel's page was told, and what came to the front, for one event of a notification. */
  const press = async (act: () => void) => {
    const [presses, targets, focus] = [
      await page<unknown[]>(panel, "pressed.length"),
      opened.length,
      activated,
    ];
    act();
    await new Promise((resolve) => setTimeout(resolve, 300));
    return {
      pressed: await page(panel, `pressed.slice(${presses})`),
      opened: opened.slice(targets),
      activated: activated - focus,
    };
  };

  // A press on the body, in any lock state, of a request's notification, of a `Work done` and of checks that ended.
  await show(id(30), { buttons: "permission" });
  await show(DONE);
  await show(CHECKS);
  await turn();
  const clicked = object(id(30));
  const body = await press(() => clicked.emit("click", {}));
  const bodyClosed = { closed: clicked.closed, kept: (await delivered()).includes(id(30)) };
  const done = await press(() => object(DONE).emit("click", {}));
  const checks = await press(() => object(CHECKS).emit("click", {}));

  /** A button of a notification shown for the purpose, with the link as `light` says. */
  let next = 40;
  const button = async (actionIndex: number, light: "connected" | "reconnecting" = "connected") => {
    const which = id(next++);
    await show(which, { buttons: "permission" });
    await turn();
    const one = object(which);
    const result = await press(() => {
      router.deliver("link:light", light);
      one.emit("action", { actionIndex }, actionIndex, -1);
    });
    return { ...result, closed: one.closed };
  };
  /** A real input event of the main page, waited for. */
  const input = async (event: Electron.MouseInputEvent | Electron.KeyboardInputEvent) => {
    const contents = running.window.webContents;
    const heard = new Promise<string>((resolve) =>
      contents.once("input-event", (_event, sent) => resolve(sent.type)),
    );
    contents.sendInputEvent(event);
    return heard;
  };

  const unknown = await button(0);
  // A DOM event a script makes is not the owner's hand.
  await page(
    running.window,
    "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })); document.body.click(); 0",
  );
  const scripted = await button(0);
  const keyType = await input({ type: "keyDown", keyCode: "Shift" });
  const keyed = await button(0);
  powerMonitor.emit("lock-screen");
  const locked = await button(0);
  await input({ type: "mouseMove", x: 1, y: 1 });
  const moved = await button(0);
  const mouseType = await input({ type: "mouseDown", x: 1, y: 1, button: "left", clickCount: 1 });
  const clickedIn = await button(1);
  powerMonitor.emit("lock-screen");
  powerMonitor.emit("unlock-screen");
  const unlocked = await button(0);
  const offline = await button(0, "reconnecting");

  // What the history held: a press finds its object, and a removal takes it away.
  const adopted = object(params.adopted);
  const old = await press(() => {
    router.deliver("link:light", "connected");
    adopted.emit("action", { actionIndex: 1 }, 1, -1);
  });
  const other = { adopted: made.filter((one) => one.id === "not-ours").map((one) => one.closed) };

  return {
    start,
    asked,
    given,
    failedGone,
    replaced,
    again,
    early,
    ended,
    early2,
    plain,
    body,
    bodyClosed,
    done,
    checks,
    presses: { unknown, scripted, keyed, locked, moved, clickedIn, unlocked, offline },
    types: [keyType, mouseType],
    old,
    other,
    ids: { first: id(40), channel: CHANNEL, thread: THREAD, done: DONE, params: params.adopted },
  };
}
