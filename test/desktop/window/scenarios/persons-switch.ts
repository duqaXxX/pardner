/**
 * The switch of persons in the real app (persons design, P4 and P5), over a data folder of two persons. The first run presses
 * notifications of one and the other: what each leaves on screen, on disk and in what the app has one of. The second run is the
 * next start over the same folder, after the quit that ended the first: the question at the start and a return.
 *
 * Phases and lights are said on each person's link process, as the link says them. The thread windows are real and hidden; what
 * only macOS could give a hidden run (focus, a minimised window) is stood in for on `BrowserWindow`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app, BrowserWindow, Menu, powerMonitor } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { appWindows } from "../app-windows.ts";
import { fake, made } from "../notification.ts";
import { trays } from "../tray.ts";
import { waitFor } from "../wait.ts";

const CHANNEL = "ab".repeat(32);
const thread = (n: number) => n.toString(16).padStart(2, "0").repeat(48);
const request = `${CHANNEL}/${thread(1)}/${"ef".repeat(48)}`;
const BOUNDS = { x: 40, y: 60, width: 700, height: 600 };
const done = `done/${CHANNEL}/${thread(1)}/0f0f0f0f-0f0f-0f0f-0f0f-0f0f0f0f0f0f`;

type Person = ReturnType<Running["persons"]["current"]>;

/** What the run stands in for and records. */
function watch(running: Running) {
  const secure: boolean[] = [];
  const asked: number[] = [];
  let answer: ((reopen: boolean) => void) | undefined;
  let held = false;
  running.system.secureInput = (on) => void secure.push(on);
  running.system.askReopen = (threads) => {
    asked.push(threads);
    if (!held) return Promise.resolve(false);
    return new Promise((resolve) => {
      answer = resolve;
    });
  };
  app.focus = () => {};
  return {
    secure,
    asked,
    hold: () => {
      held = true;
    },
    answer: (reopen: boolean) => answer?.(reopen),
  };
}

export default async function (running: Running, params: { run: "first" | "second" | "quit" }) {
  const { persons } = running;
  const all = [...persons.all()];
  const by = (name: string) => all.find((one) => one.name === name) as Person;
  const [one, two] = [by("1"), by("2")];
  const seen = watch(running);
  const data = app.getPath("userData");
  const windowsFile = (person: Person) =>
    person === one ? join(data, "windows.json") : join(data, "persons", "2", "windows.json");
  const saved = (person: Person): string[] | null => {
    let text: string;
    try {
      // Read in one step: the app may delete the file between a look for it and a read of it.
      text = readFileSync(windowsFile(person), "utf8");
    } catch {
      return null;
    }
    return (JSON.parse(text) as { hosts: { tabs: { thread: string }[] }[] }).hosts.flatMap((host) =>
      host.tabs.map((tab) => tab.thread.slice(0, 2)),
    );
  };
  const current = () => persons.current().name;
  const personFile = () =>
    (JSON.parse(readFileSync(join(data, "person.json"), "utf8")) as { current: string }).current;

  await Promise.all(all.map((person) => person.phased));
  const say = (person: Person, event: string, payload: unknown) =>
    (person as unknown as { linkProcess(): { emit(name: string, message: unknown): void } })
      .linkProcess()
      .emit("message", { is: "event", event, payload });
  const phase = (person: Person, is: string, more: object = {}) =>
    say(person, "link:phase", { is, ...more });

  const panel = async (person: Person) => {
    const window = person.windows.panel();
    await waitFor("the panel's load", () => !window.webContents.isLoading());
    return window;
  };
  const page = async <T>(person: Person, script: string) =>
    (await panel(person)).webContents.executeJavaScript(script) as Promise<T>;
  const show = (person: Person, id: string) =>
    page(
      person,
      `host.showNotification(${JSON.stringify({
        id,
        group: `${CHANNEL}/${thread(1)}`,
        title: "fix the build",
        subtitle: "build · #alpha",
        body: "Done",
      })}).then(() => true)`,
    );
  const object = (id: string) => made.findLast((each) => each.id === id);
  /** The windows on screen beside the panels, by their pages, and the threads that have one. */
  const onScreen = () =>
    appWindows(running)
      .map((window) => window.webContents.getURL())
      .sort();
  const detached = (person: Person) =>
    person.windows.detached().map((tab) => tab.thread.slice(0, 2));
  const mains = () =>
    appWindows(running).filter((window) => window.webContents.getURL() === "app://main/");
  const settled = async (name: string) => {
    await waitFor(`person ${name} on screen`, () => current() === name && personFile() === name);
  };
  const menu = () => {
    const items = Menu.getApplicationMenu()?.items.flatMap((item) => item.submenu?.items ?? []);
    const on = (label: string) => items?.find((item) => item.label === label)?.enabled;
    return { settings: on("Settings…"), create: on("New Channel…") };
  };
  const open = async (person: Person, n: number) => {
    await person.windows.open({ kind: "thread", channel: CHANNEL, thread: thread(n) });
  };
  const threadWindows = () =>
    appWindows(running).filter(
      (window) => window.webContents.getURL() === "app://thread-frame/" && !window.isDestroyed(),
    );
  /** Which tab of the thread window is the one shown. */
  const shownTab = (window: BrowserWindow) =>
    window.contentView.children.findIndex((view) => view.getVisible());
  /** Run once, when the next window to be made has loaded its page: during a switch, the new person's main window. */
  const whenNextLoads = (run: () => void) =>
    app.once("browser-window-created", (_event, window) =>
      window.webContents.once("did-finish-load", run),
    );
  fake.shows = true;

  if (params.run === "quit") {
    // A quit asked as the other person's main window finishes loading: the switch is not made.
    phase(one, "paired");
    phase(two, "paired");
    await waitFor("the question at the start", () => seen.asked.length === 1);
    await open(two, 5);
    await show(one, done);
    whenNextLoads(() => {
      writeFileSync(join(data, "..", "quit-asked"), "");
      app.quit();
    });
    object(done)?.emit("click");
    return new Promise(() => {});
  }

  if (params.run === "second") {
    // The person in use at the start is asked about their saved windows; the answer is held until they have been left.
    seen.hold();
    phase(two, "paired");
    phase(one, "paired");
    await waitFor("the question at the start", () => seen.asked.length === 1);
    const atStart = { current: current(), asked: [...seen.asked], saved: [saved(one), saved(two)] };
    await show(one, done);
    object(done)?.emit("click");
    await settled("1");
    await waitFor("the first's thread windows", () => detached(one).length === 2);
    seen.answer(true);
    await waitFor("the first's file is taken", () => saved(one) === null);
    const back = {
      asked: [...seen.asked],
      detached: [detached(one), detached(two)],
      kept: saved(two),
    };

    // A thread window closed by the owner as the switch is being made brings back no window of the person left.
    await waitFor("the thread windows' pages", () => threadWindows().length === 2);
    const [closing] = threadWindows() as [BrowserWindow];
    whenNextLoads(() => closing.close());
    await show(two, done);
    object(`2:${done}`)?.emit("click");
    await settled("2");
    // Its thread is let go as the window's page ends, and a main window for it would be made in that same turn.
    await waitFor("the first's thread tabs gone", () => detached(one).length === 0);
    await waitFor("the second's thread tabs", () => detached(two).length === 2);
    const closed = { leftHasMain: one.windows.mainPlace() !== undefined };

    // A press for the person still on screen, made while the switch away from them is loading, is the last and wins.
    let taken = false;
    const takeOver = one.windows.takeOver;
    one.windows.takeOver = () => {
      taken = true;
      takeOver();
    };
    await show(one, done);
    whenNextLoads(() => object(`2:${done}`)?.emit("click"));
    object(done)?.emit("click");
    await waitFor("the first switch", () => taken);
    await settled("2");
    one.windows.takeOver = takeOver;
    await waitFor("their thread tabs again", () => detached(two).length === 2);
    const last = { current: current(), mains: mains().length };

    // A second press made while their saved thread windows are still loading is the one that stays in front.
    await persons.switchTo("1");
    await waitFor("the first's thread tab", () => detached(one).length === 1);
    const [pressed, later] = [1, 4].map(
      (n) => `done/${CHANNEL}/${thread(n)}/0f0f0f0f-0f0f-0f0f-0f0f-0f0f0f0f0f0f`,
    );
    await show(two, pressed as string);
    await show(two, later as string);
    // The second window made from here is their thread window: the main window is the first.
    let made = 0;
    const press = () => {
      if (++made !== 2) return;
      app.off("browser-window-created", press);
      object(`2:${later}`)?.emit("click");
    };
    app.on("browser-window-created", press);
    let fronted = false;
    const front = two.windows.front;
    two.windows.front = (asked) => {
      fronted = true;
      front(asked);
    };
    object(`2:${pressed}`)?.emit("click");
    await waitFor("what was asked for in front", () => fronted);
    two.windows.front = front;
    const [window] = threadWindows() as [BrowserWindow];
    // Tabs 01 and 04, in this order.
    const shown = shownTab(window);

    // A press on their update notice ends on Settings, over their saved thread windows too.
    await persons.switchTo("1");
    await waitFor("the first's thread tab", () => detached(one).length === 1);
    // As delivered in an earlier run: the main process posts it, and reads it back as the app starts.
    await waitFor("their update notice", () => object("2:updates") !== undefined);
    let focused = "";
    const focus = BrowserWindow.prototype.focus;
    BrowserWindow.prototype.focus = function (this: BrowserWindow) {
      focused = this.webContents.getURL();
      focus.call(this);
    };
    let raised: string | undefined;
    two.windows.front = (asked) => {
      front(asked);
      raised = focused;
    };
    object("2:updates")?.emit("click");
    await waitFor("what was asked for in front", () => raised !== undefined);
    const settings = raised;

    // A press on a channel in their panel keeps the channel in front, though the thread it was read in has a window of its own.
    await persons.switchTo("1");
    await waitFor("the first's thread tab", () => detached(one).length === 1);
    raised = undefined;
    await page(
      two,
      `host.showMain({ channel: "${CHANNEL}", thread: "${thread(1)}", inChannel: true }).then(() => true)`,
    );
    await waitFor("what was asked for in front", () => raised !== undefined);
    const channel = raised;
    BrowserWindow.prototype.focus = focus;

    // A press refused at a recovery key is not what a later switch with no press raises.
    await persons.switchTo("1");
    await waitFor("the first's thread tab", () => detached(one).length === 1);
    let refused = false;
    const reveal = one.windows.reveal;
    one.windows.reveal = () => {
      refused = true;
      reveal();
    };
    phase(one, "sheet", { context: "setup" });
    await show(two, done);
    object(`2:${done}`)?.emit("click");
    await waitFor("the refusal", () => refused);
    phase(one, "paired");
    one.windows.reveal = reveal;
    // The sheet ended their pairing, which closes their thread windows: one is opened again, to be saved at the switch.
    await open(one, 2);
    let up = false;
    let stale = false;
    two.windows.front = () => {
      stale = true;
    };
    const { kept } = two as unknown as { kept: { back(after: () => void): void } };
    const goBack = kept.back;
    kept.back = (after) =>
      goBack(() => {
        after();
        up = true;
      });
    await persons.switchTo("2");
    await waitFor("their saved windows up", () => up);
    kept.back = goBack;
    two.windows.front = front;
    return { atStart, back, closed, last, shown, settings, channel, stale };
  }

  // Each panel says what the menu bar item would show: the item draws the person in use alone.
  const tell = (person: Person, waiting: number) =>
    page(
      person,
      `host.panelState({ face: "waiting", waiting: ${waiting}, canCreate: ${person === one} }).then(() => true)`,
    );
  const title = () => trays.at(-1)?.title ?? "";
  const press = async (person: Person, id: string) => {
    await show(person, id);
    object(person === one ? id : `2:${id}`)?.emit("click");
  };
  // A panel of a person never yet in use whose process ends is loaded again.
  const theirPanel = await panel(two);
  const reloaded = new Promise<void>((resolve) =>
    theirPanel.webContents.once("did-finish-load", () => resolve()),
  );
  theirPanel.webContents.forcefullyCrashRenderer();
  await reloaded;

  // A switch to a person who is typing a recovery key: the secure keyboard entry is on once the other's window is gone.
  const isFocused = BrowserWindow.prototype.isFocused;
  BrowserWindow.prototype.isFocused = function (this: BrowserWindow) {
    return this.webContents.getURL() === "app://main/";
  };
  phase(one, "paired");
  phase(two, "recovering", { step: { is: "type-key" } });
  await press(two, done);
  await settled("2");
  const typing = { secure: seen.secure.at(-1), mains: mains().length };
  BrowserWindow.prototype.isFocused = isFocused;
  await press(one, done);
  await settled("1");

  // While a recovery key is on screen to be written down, a press for the other person does not switch.
  phase(one, "sheet", { context: "setup" });
  await press(two, done);
  await show(two, done);
  const atSheet = { current: current() };
  phase(one, "paired");

  await tell(one, 1);
  await open(one, 2);
  await open(one, 3);
  const before = { title: title(), menu: menu(), windows: onScreen(), detached: detached(one) };

  // A pairing that ends and a link in fault for a person not in use open nothing and change nothing of the app's. Their own saved
  // windows go with the pairing.
  const mark = seen.secure.length;
  phase(two, "paired");
  phase(two, "unpaired");
  await waitFor("the removal of their saved windows", () => saved(two) === null);
  phase(two, "fault", { kind: "failed", advice: "Retry." });
  phase(two, "paired");
  const quiet = {
    current: current(),
    menu: menu(),
    windows: onScreen(),
    secure: seen.secure.slice(mark).filter(Boolean),
  };
  writeFileSync(
    windowsFile(two),
    JSON.stringify({
      hosts: [
        {
          bounds: BOUNDS,
          shown: 1,
          tabs: [1, 4].map((n) => ({ channel: CHANNEL, thread: thread(n) })),
        },
      ],
    }),
  );

  // A button of theirs is answered through their link, with no switch.
  powerMonitor.emit("unlock-screen");
  say(two, "link:light", "connected");
  await show(two, request);
  const delivered: unknown[] = [];
  const deliver = two.router.deliver;
  two.router.deliver = (event, payload) => {
    if (event === "notify:press") delivered.push([event, payload]);
    else deliver(event, payload);
  };
  object(`2:${request}`)?.emit("action", { actionIndex: 0 });
  await waitFor("the press at their link", () => delivered.length > 0);
  two.router.deliver = deliver;
  const answered = { current: current(), delivered };

  // A press on the body switches to them: the first's windows go, their thread windows kept, and no question is put. It ends on
  // screen, also with the main window minimised, and on the pressed thread, saved as a tab that was not the one shown.
  const minimized: string[] = [];
  const [leaving] = mains() as [BrowserWindow];
  leaving.isMinimized = () => true;
  const minimize = BrowserWindow.prototype.minimize;
  BrowserWindow.prototype.minimize = function (this: BrowserWindow) {
    minimized.push(this.webContents.getURL());
  };
  await tell(two, 3);
  await show(two, done);
  const note = object(`2:${done}`);
  note?.emit("click");
  await settled("2");
  BrowserWindow.prototype.minimize = minimize;
  await waitFor("their thread windows", () => detached(two).length === 2);
  await waitFor("their file is taken", () => saved(two) === null);
  await waitFor("the pressed thread in front", () => {
    const [window] = threadWindows();
    return window !== undefined && shownTab(window) === 0;
  });
  trays.at(-1)?.emit("click");
  await waitFor("the first's thread tabs gone", () => detached(one).length === 0);
  const there = {
    subtitle: note?.options.subtitle,
    title: title(),
    menu: menu(),
    mains: mains().length,
    detached: [detached(one), detached(two)],
    saved: saved(one),
    asked: [...seen.asked],
    panels: [one.windows.panel().isVisible(), two.windows.panel().isVisible()],
  };
  two.windows.panel().hide();

  // The person left is told nothing of the app's by their panel.
  await tell(one, 7);
  const after = { title: title() };

  // Back by their panel, which asks for the main window: it has none to raise, so they are switched to.
  let navigated = 0;
  const deliverTo = one.router.deliverTo;
  one.router.deliverTo = (id, event, payload) => {
    if (event === "window:content-changed") navigated++;
    deliverTo(id, event, payload);
  };
  let fronted = false;
  const front = one.windows.front;
  one.windows.front = (asked) => {
    fronted = true;
    front(asked);
  };
  // The main window they leave is in full screen: the next one takes it, over the size it goes back to.
  const [full] = mains() as [BrowserWindow];
  // Moved by the owner, then put in full screen by macOS's own button: Electron still answers the place from before as its normal
  // one. Sizes at least the main window's smallest.
  full.setBounds({ x: 100, y: 120, width: 1000, height: 700 });
  full.emit("resize");
  // A move alone says where it stands too.
  full.setPosition(40, 60);
  full.emit("move");
  full.isFullScreen = () => true;
  full.getBounds = () => ({ x: 0, y: 0, width: 1920, height: 1080 });
  full.getNormalBounds = () => ({ x: 100, y: 120, width: 960, height: 600 });
  // Entering full screen resizes it, which is no place of its own.
  full.emit("resize");
  const filled: string[] = [];
  const setFullScreen = BrowserWindow.prototype.setFullScreen;
  BrowserWindow.prototype.setFullScreen = function (this: BrowserWindow, on: boolean) {
    if (on) filled.push(this.webContents.getURL());
  };
  await page(one, `host.showMain({ channel: "${CHANNEL}" }).then(() => true)`);
  await settled("1");
  await waitFor("the first's thread windows", () => detached(one).length === 2);
  await waitFor("the first's file is taken", () => saved(one) === null);
  await waitFor("their windows are saved", () => saved(two) !== null);
  await waitFor("their thread tabs gone", () => detached(two).length === 0);
  await waitFor("what was asked for in front", () => fronted);
  one.router.deliverTo = deliverTo;
  one.windows.front = front;
  BrowserWindow.prototype.setFullScreen = setFullScreen;
  const [filling] = mains() as [BrowserWindow];
  const back = {
    filled,
    bounds: filling.getBounds(),
    navigated,
    title: title(),
    menu: menu(),
    asked: [...seen.asked],
    detached: [detached(one), detached(two)],
    saved: saved(two),
  };

  // A switch that asks for no window hands on that the main window was minimised.
  const [standing] = mains() as [BrowserWindow];
  standing.isMinimized = () => true;
  BrowserWindow.prototype.minimize = function (this: BrowserWindow) {
    minimized.push(this.webContents.getURL());
  };
  const pressed = [...minimized];
  await persons.switchTo("2");
  BrowserWindow.prototype.minimize = minimize;
  const handed = { pressed, asked: minimized.slice(pressed.length) };
  // The quit comes between a switch and a return.
  await waitFor("their thread windows", () => detached(two).length === 2);
  return { typing, atSheet, before, quiet, answered, there, after, back, handed };
}
