import { BrowserWindow } from "electron";
import type { Content } from "../../../../app/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { appWindows, pairWindows } from "../app-windows.ts";
import { CONTENT, ID } from "../contents.ts";
import { ask, draftOf, typed } from "../drafts.ts";
import { waitFor } from "../wait.ts";

const BOT = "cd".repeat(32);
const THIRD = "ef".repeat(32);

const opening = (content: Content) => `host.openWindow(${JSON.stringify({ content })})`;
const setUp = (
  channel = ID,
  bot = BOT,
  mode: "first" | "change" | "settings" = "first",
): Content => ({
  kind: "form",
  form: { is: "setup", channel, bot, mode },
});
// The composer opens no window itself: its first mention asks the main process, which opens the set-up and records the ask.
const asking = (channel = ID, bot = BOT) =>
  `host.askSetup(${JSON.stringify({ place: { channel }, bot })})`;
const SETTINGS: Content = { kind: "form", form: { is: "settings", channel: ID } };
const forms = () =>
  BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL() === "app://form/");
/** What the set-up did with the draft: its text, whether a message is held, and the messages sent. */
const drafted = async (window: BrowserWindow) => {
  const { text, held = false, entries } = await draftOf(window);
  return { text, held, sent: entries.map((entry) => entry.text) };
};
/** The draft once no message is held, which is when the closing of a set-up has been heard. */
const released = async (window: BrowserWindow) => {
  await waitFor("the held message to be given back", async () => !(await draftOf(window)).held);
  return drafted(window);
};

/**
 * The one form window of the app and what `window:open` answers (`desktop/main/windows.ts`), asked by
 * the pages themselves, and what a set-up does with the message it holds.
 */
export default async function (running: Running) {
  const main = running.window;
  // A Mac with no pairing drops its drafts as the link's first phase says so, which may come after they are written.
  await pairWindows(running);
  await ask(main, opening(CONTENT.composer as Content));
  const composer = appWindows(running).find((w) => w !== main) as BrowserWindow;
  await typed(composer, "do it", BOT);

  // The same first set-up asked twice at once, so that the second comes while the first loads. By one
  // window, whose asks arrive in the order made: two windows' may not.
  const both = await Promise.all([ask(composer, asking()), ask(composer, asking())]);
  const [first] = forms();
  if (first === undefined) return { both };
  const opened = forms().length;
  await ask(first, "host.fitWindow({ height: 310 })");
  const sized = first.getContentSize();
  let raised = 0;
  first.focus = () => void raised++;
  const again = [
    await ask(composer, asking()),
    await ask(main, opening(setUp(ID, BOT, "change"))),
    await ask(composer, asking(ID, THIRD)),
    await ask(main, opening(setUp(THIRD, BOT))),
    await ask(main, opening({ kind: "form", form: { is: "create" } })),
    await ask(main, opening({ kind: "form", form: { is: "rename", what: "device" } })),
    await ask(main, opening(SETTINGS)),
  ];
  const dropped = { count: forms().length, raised };
  // The dropped requests gave the window nothing new to draw.
  const content = [
    await ask(first, "host.windowContent()"),
    await ask(first, "host.windowContent()"),
  ];

  await ask(first, 'host.setupStep({ step: "started" })');
  const held = await drafted(composer);
  // What is typed meanwhile stays in the field, and the composer's window stays with it.
  await typed(composer, "more", BOT);
  await ask(first, 'host.setupStep({ step: "done" })');
  const done = await drafted(composer);
  first.destroy();

  // A first set-up that closes before `done` gives the message back, whether its window is destroyed or its page closes it.
  const closing = async (text: string, close: (window: BrowserWindow) => void) => {
    await waitFor("no form", () => forms().length === 0);
    await typed(composer, text, BOT);
    await ask(composer, asking());
    const [window] = forms() as [BrowserWindow];
    await waitFor("the set-up to load", () => !window.webContents.isLoading());
    await ask(window, 'host.setupStep({ step: "started" })');
    const before = await drafted(composer);
    close(window);
    return [before, await released(composer)];
  };
  const closed = await closing("do it again", (window) => window.destroy());
  const closedByPage = await closing("and once more", (window) => {
    window.webContents.executeJavaScript("host.closeWindow()").catch(() => {});
  });
  await waitFor("no form", () => forms().length === 0);

  // A change of a bot's set-up is no first set-up: the same ask finds a window that is only busy.
  await ask(main, opening(setUp(ID, BOT, "change")));
  const changing = await ask(composer, asking());
  forms()[0]?.destroy();

  // A set-up opened from the channel's settings is being set up as well: a mention of the same bot is told so, not that a window is open.
  await ask(main, opening(setUp(ID, BOT, "settings")));
  const fromSettings = await ask(composer, asking());
  forms()[0]?.destroy();

  // Another form open: a set-up waits for it, but for the settings of its own channel.
  const created = await ask(main, opening({ kind: "form", form: { is: "create" } }));
  const busy = await ask(composer, asking());
  forms()[0]?.destroy();
  await ask(main, opening(SETTINGS));
  const [settings] = forms();
  if (settings === undefined) return { both };
  const otherSetUp = await ask(composer, asking(THIRD));
  const otherChannel = await ask(settings, opening(setUp(THIRD, BOT, "change")));
  const otherForm = await ask(settings, opening({ kind: "form", form: { is: "create" } }));
  const kept = forms().length === 1 && !settings.isDestroyed();
  // The window that asks ends before it can read the answer: the script is not waited for.
  settings.webContents.executeJavaScript(opening(setUp(ID, BOT, "change"))).catch(() => {});
  await waitFor("the set-up to take the settings' place", () => {
    const [form] = forms();
    return settings.isDestroyed() && forms().length === 1 && form !== settings;
  });
  const [replacement] = forms() as [BrowserWindow];
  await waitFor("the set-up to load", () => !replacement.webContents.isLoading());
  const replaced = await ask(replacement, "host.windowContent()");
  const tracked = [await ask(main, opening(setUp())), forms().length];

  // Whoever asks, a composer's first mention takes the settings' place too.
  replacement.destroy();
  await ask(main, opening(SETTINGS));
  const [second] = forms() as [BrowserWindow];
  const answer = await ask(composer, asking());

  // The message window has a place of its own: the set-up left open does not hold it back, a second ask of its channel and bot raises it,
  // and one for another bot takes its place.
  const message = (bot = BOT): Content => ({
    kind: "form",
    form: { is: "start", channel: ID, bot },
  });
  const [setupOpen] = forms() as [BrowserWindow];
  const beside = await ask(main, opening(message()));
  const asked = forms().find((form) => form !== setupOpen) as BrowserWindow;
  const messageWidth = asked.getContentSize()[0];
  const sameAgain = await ask(main, opening(message()));
  const other = await ask(main, opening(message(THIRD)));
  await waitFor("the other bot's window to take its place", () => asked.isDestroyed());
  const messages = { count: forms().length, setupKept: !setupOpen.isDestroyed() };
  // Two asks of different bots at once, by one window: the second takes the place of a window that is still loading.
  const replacedLoading = await Promise.all([
    ask(main, opening(message())),
    ask(main, opening(message(THIRD))),
  ]);
  await waitFor("one message window", () => forms().length === 2);
  for (const form of forms()) if (form !== setupOpen) form.destroy();
  await waitFor("the message window to close", () => forms().length === 1);

  // With the settings' form the only window, its replacement does not end the app.
  await waitFor("the settings to close", () => second.isDestroyed());
  forms()[0]?.destroy();
  await ask(main, opening(SETTINGS));
  const [alone] = forms() as [BrowserWindow];
  composer.destroy();
  main.destroy();
  alone.webContents.executeJavaScript(opening(setUp())).catch(() => {});
  await waitFor("the set-up alone", () => alone.isDestroyed() && forms().length === 1);
  const left = appWindows(running).length;

  // A set-up still open as the app quits, with the main window beside it, ends it cleanly.
  await running.windows.showMain();

  return {
    both,
    opened,
    sized,
    again,
    dropped,
    content,
    held,
    done,
    closed,
    closedByPage,
    changing,
    fromSettings,
    created,
    busy,
    otherSetUp,
    otherChannel,
    otherForm,
    kept,
    replaced,
    tracked,
    answer,
    beside,
    messageWidth,
    sameAgain,
    other,
    messages,
    replacedLoading,
    left,
  };
}
