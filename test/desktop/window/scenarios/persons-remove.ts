/**
 * Removing a person in the real app (persons design, P8). The `remove` run removes the person in use, who has windows, a send in
 * flight and notifications, and then the first person, whose folder is the data folder. The `cut` run is the start after a removal
 * that was cut. Phases and lights are said on each person's link process, as the link says them.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join, sep } from "node:path";
import { app, BrowserWindow, type UtilityProcess } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { fake, made } from "../notification.ts";
import { waitFor } from "../wait.ts";

const CHANNEL = "ab".repeat(32);
const thread = (n: number) => n.toString(16).padStart(2, "0").repeat(48);
const done = `done/${CHANNEL}/${thread(1)}/0f0f0f0f-0f0f-0f0f-0f0f-0f0f0f0f0f0f`;
const request = `${CHANNEL}/${thread(1)}/${"ef".repeat(48)}`;

type Person = ReturnType<Running["persons"]["current"]>;

export default async function (running: Running, params: { run: "remove" | "cut" }) {
  const { persons } = running;
  const data = app.getPath("userData");
  let focused = 0;
  app.focus = () => {
    focused++;
  };
  running.system.askReopen = () => Promise.resolve(false);
  running.system.secureInput = () => {};
  fake.shows = true;

  const personFile = () =>
    JSON.parse(readFileSync(join(data, "person.json"), "utf8")) as {
      persons: string[];
      removing: string[];
    };
  const windows = () =>
    BrowserWindow.getAllWindows()
      .map((window) => window.webContents.getURL())
      .sort();
  const process = async (person: Person): Promise<UtilityProcess> => {
    await person.phased;
    await waitFor("the link's process", () => person.linkProcess() !== undefined);
    return person.linkProcess() as UtilityProcess;
  };
  const say = (person: Person, event: string, payload: unknown) =>
    person.linkProcess()?.emit("message", { is: "event", event, payload });
  const page = <T>(window: BrowserWindow, script: string) =>
    window.webContents.executeJavaScript(script) as Promise<T>;
  const main = async () => {
    const found = () =>
      BrowserWindow.getAllWindows().find(
        (window) => window.webContents.getURL() === "app://main/" && !window.isDestroyed(),
      );
    await waitFor("the main window's page", () => found()?.webContents.isLoading() === false);
    return found() as BrowserWindow;
  };
  const panel = async (person: Person) => {
    const window = person.windows.panel();
    await waitFor("the panel's load", () => !window.webContents.isLoading());
    return window;
  };
  /** What the link of the person in use says reaches their main window. */
  const works = async (person: Person) => {
    const window = await main();
    await page(window, "window.lights = []; host.onLight((one) => window.lights.push(one)); true");
    say(person, "link:light", "connected");
    await waitFor("the light", () => page<boolean>(window, 'window.lights.includes("connected")'));
    return "connected";
  };

  if (params.run === "cut") {
    const [one] = [...persons.all()] as [Person];
    await process(one);
    say(one, "link:phase", { is: "paired" });
    await waitFor("the removal's end", () => personFile().removing.length === 0);
    await panel(one);
    return {
      persons: [...persons.all()].map((person) => person.name),
      folder: existsSync(join(data, "persons", "2")),
      file: personFile(),
      // Their old one is taken away, and the first's left.
      notifications: [done, `2:${done}`].map(
        (id) => made.find((each) => each.id === id)?.closed === true,
      ),
      windows: await main().then(windows),
      works: await works(one),
    };
  }

  const [one, two] = [...persons.all()] as [Person, Person];
  await process(one);
  const theirs = await process(two);
  say(one, "link:phase", { is: "paired" });
  say(two, "link:phase", { is: "paired" });
  const show = async (person: Person, id: string) =>
    page(
      await panel(person),
      `host.showNotification(${JSON.stringify({
        id,
        group: `${CHANNEL}/${thread(1)}`,
        title: "fix the build",
        subtitle: "build · #alpha",
        body: "Done",
      })}).then(() => true)`,
    );
  await show(one, done);
  await show(two, done);
  await show(two, request);
  const object = (id: string) => made.findLast((each) => each.id === id);

  await persons.switchTo("2");
  say(two, "link:phase", { is: "paired" });
  await two.windows.open({ kind: "thread", channel: CHANNEL, thread: thread(2) });
  await two.windows.open({ kind: "settings" });
  const theirFolder = join(data, "persons", "2");
  /** Whether the settings change asked below and the save of their thread windows are on the disk. */
  const written = () =>
    existsSync(join(theirFolder, "windows.json")) &&
    existsSync(join(theirFolder, "prefs.json")) &&
    readFileSync(join(theirFolder, "prefs.json"), "utf8").includes(CHANNEL);
  // A send their link never answers: the stop cuts it. What their link is told to stop with is recorded.
  let writtenAtStop = false;
  const post = theirs.postMessage.bind(theirs);
  theirs.postMessage = (message: { is: string; channel?: string }) => {
    if (message.is === "call" && message.channel === "channels:send") return;
    if (message.is === "stop") writtenAtStop = written();
    post(message);
  };
  const theirMain = await main();
  await page(
    theirMain,
    `(async () => {
      const place = { channel: "${CHANNEL}" };
      const { generation } = await host.draft({ place });
      const set = await host.setDraft({ place, generation, text: "in flight" });
      await host.sendDraft({
        place,
        generation: set.generation,
        message: { is: "text", channel: "${CHANNEL}", text: "in flight" },
        files: [],
      });
      return true;
    })()`,
  );
  const before = {
    current: persons.current().name,
    // Their main, thread and Settings windows, beside the two panels.
    windows: windows().length,
    calling: two.drafts.stats().entries,
  };

  let keysAtItsExit = false;
  theirs.once("exit", () => {
    keysAtItsExit = existsSync(join(data, "persons", "2", "keys"));
  });
  // Their writes wait before they touch the disk, until their panel closes, which only the removal does.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { mkdir } = fs;
  fs.mkdir = (async (path: string, options: object) => {
    if (`${path}${sep}`.startsWith(`${theirFolder}${sep}`)) await held;
    return mkdir(path, options);
  }) as typeof fs.mkdir;
  syncBuiltinESMExports();
  // On a turn of its own: whatever the removal does without waiting is done by then.
  two.windows.panel().once("closed", () => setImmediate(release));
  // Asked by their own page, which the removal closes; a settings change of theirs is on its way.
  await page(
    theirMain,
    `void host.setPrefs({ lastChannel: "${CHANNEL}" }); void host.removePerson({ person: "2" }); true`,
  );
  await waitFor("the second's removal", () => {
    const { persons: listed, removing } = personFile();
    return listed.length === 1 && removing.length === 0;
  });
  await main();
  fs.mkdir = mkdir;
  syncBuiltinESMExports();
  const second = {
    current: persons.current().name,
    windows: windows(),
    processEnded: theirs.pid === undefined,
    keysAtItsExit,
    writtenAtStop,
    folder: existsSync(join(data, "persons", "2")),
    file: personFile(),
    drafts: { saved: two.drafts.saved(), entries: two.drafts.stats().entries },
    notifications: {
      theirs: [`2:${done}`, `2:${request}`].map((id) => object(id)?.closed),
      mine: [object(done)?.closed],
    },
    pressed: {} as object,
    works: "",
  };
  // A press that macOS had already taken: it does nothing.
  object(`2:${done}`)?.emit("click");
  await new Promise((resolve) => setImmediate(resolve));
  second.pressed = { current: persons.current().name, focused, windows: windows().length };
  second.works = await works(one);

  // The first person, from another one's page: the data folder stays, with the settings that are common.
  await page(await main(), `host.setPrefs({ appearance: "Dark" }).then(() => true)`);
  await persons.add();
  const added = persons.current();
  await process(added);
  say(added, "link:phase", { is: "paired" });
  const mine = await process(one);
  writeFileSync(join(data, "who.json"), "{}");
  writeFileSync(join(data, "drafts.json.tmp"), "[]");
  writeFileSync(join(data, "windows.json.0f0f0f0f-0f0f-0f0f-0f0f-0f0f0f0f0f0f.tmp"), "{}");
  await page(await main(), `void host.removePerson({ person: "1" }); true`);
  await waitFor("the first's removal", () => {
    const { persons: listed, removing } = personFile();
    return listed.length === 1 && removing.length === 0;
  });
  // The panel of the one added is made at the switch and its load is awaited by nothing: until then its window has no address.
  await waitFor("every window's page", () =>
    BrowserWindow.getAllWindows().every((window) => !window.webContents.isLoading()),
  );
  const first = {
    current: persons.current().name,
    processEnded: mine.pid === undefined,
    windows: windows(),
    file: personFile(),
    appearance: await page<string>(await main(), "host.prefs().then((prefs) => prefs.appearance)"),
  };
  return { before, second, first };
}
