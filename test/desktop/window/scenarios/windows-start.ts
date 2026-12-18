import { BrowserWindow } from "electron";
import type { Content, DraftState } from "../../../../desktop/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { appWindows } from "../app-windows.ts";
import { waitFor } from "../wait.ts";

const ID = "ab".repeat(32);
const BOT = "cd".repeat(32);
const OTHER = "ef".repeat(32);
const CHANNEL = { channel: ID };
const CHOICE = { model: "opus", effort: "high", mode: "bypass", plan: true };

/** A page's call, answered as `{ value }` or `{ error }`. */
const ask = (window: BrowserWindow, call: string) =>
  window.webContents.executeJavaScript(
    `${call}.then((value) => ({ value }), (error) => ({ error: String(error.message) }))`,
  );
const opening = (content: Content) => `host.openWindow(${JSON.stringify({ content })})`;
const urls = (url: string) =>
  BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL() === url);
const forms = () => urls("app://form/");
const asking = (place: object = CHANNEL, bot = BOT) =>
  `host.askStart(${JSON.stringify({ place, bot })})`;
const draftOf = async (window: BrowserWindow) =>
  (
    (await ask(window, `host.draft({ place: ${JSON.stringify(CHANNEL)} })`)) as {
      value: DraftState;
    }
  ).value;
const typed = (window: BrowserWindow, text: string, label?: string) =>
  ask(
    window,
    `host.draft({ place: ${JSON.stringify(CHANNEL)} }).then((state) =>
      host.setDraft({ place: ${JSON.stringify(CHANNEL)}, generation: state.generation, text: ${JSON.stringify(text)},
        markers: [], ${label === undefined ? "" : `label: "${label}"`} }))`,
  );

/**
 * The message window as the main process follows it (`desktop/main/windows.ts`, `composer-start.ts`): the composer's ask opens it, a
 * second ask of the same channel and bot raises it, another form opens beside it, an ask for another bot takes its place, a Send from the
 * window itself holds the draft and closes the composer's window and its own, and a Cancel changes no draft.
 */
export default async function (running: Running) {
  const main = running.window;
  await ask(main, opening({ kind: "composer", channel: ID, panel: false }));
  const composer = appWindows(running).find((w) => w !== main) as BrowserWindow;
  await waitFor("the composer to load", () => !composer.webContents.isLoading());
  await typed(composer, "fix the build", BOT);

  const first = await ask(composer, asking());
  const [opened] = forms();
  if (opened === undefined) return { first };
  await waitFor("the window to load", () => !opened.webContents.isLoading());
  const size = opened.getContentSize()[0];
  let raised = 0;
  opened.focus = () => void raised++;
  const again = [
    await ask(composer, asking()),
    await ask(composer, asking({ channel: ID, panel: true })),
    await ask(composer, asking()),
  ];
  const dropped = { count: forms().length, raised };
  const content = await ask(opened, "host.windowContent()");

  // Another form opens beside it: the message window holds no other back, nor is held by one.
  await ask(main, opening({ kind: "form", form: { is: "create" } }));
  const beside = forms().length;
  for (const form of forms()) if (form !== opened) form.destroy();
  await waitFor("the other form to close", () => forms().length === 1);

  // Another bot's ask takes its place, and the first bot's takes it back.
  const other = await ask(composer, asking(CHANNEL, OTHER));
  await waitFor("the first window to close", () => opened.isDestroyed());
  const back = await ask(composer, asking());
  await waitFor("one message window", () => forms().length === 1);
  const [window] = forms() as [BrowserWindow];
  await waitFor("the window to load", () => !window.webContents.isLoading());

  // A Send from a page that is not the followed window is refused by the router, and from a form that is not this one, by the flow.
  const outsider = await ask(composer, `host.sendStart({ choice: ${JSON.stringify(CHOICE)} })`);
  const nothingSent = (await draftOf(main)).text;

  // Cancel (the window closed, by its page or the traffic lights) changes no draft, and the window is not followed after.
  window.webContents.executeJavaScript("host.closeWindow()").catch(() => {});
  await waitFor("the window to close", () => window.isDestroyed());
  const cancelled = await draftOf(main);
  const reopened = await ask(composer, asking());

  // Send: the window's choice goes with the draft; the composer's window and the start window end.
  const [second] = forms();
  await waitFor(
    "the window to load",
    () => second !== undefined && !second.webContents.isLoading(),
  );
  // The window ends with the call, as a set-up's does: its answer is not waited for.
  (second as BrowserWindow).webContents
    .executeJavaScript(`host.sendStart({ choice: ${JSON.stringify(CHOICE)} })`)
    .catch(() => {});
  await waitFor(
    "the windows to close",
    () => composer.isDestroyed() && (second as BrowserWindow).isDestroyed(),
  );
  const after = await draftOf(main);

  // A label gone from the draft: nothing is sent, and the window stays with the answer.
  await ask(main, opening({ kind: "composer", channel: ID, panel: false }));
  const holder = appWindows(running).find((w) => w !== main) as BrowserWindow;
  await waitFor("the composer to load", () => !holder.webContents.isLoading());
  await typed(holder, "again", BOT);
  await ask(holder, asking());
  const [third] = forms();
  await waitFor("the window to load", () => third !== undefined && !third.webContents.isLoading());
  await typed(main, "again");
  const noMention = await ask(
    third as BrowserWindow,
    `host.sendStart({ choice: ${JSON.stringify(CHOICE)} })`,
  );
  const stays = forms().length === 1 && !holder.isDestroyed();
  third?.destroy();

  return {
    first,
    size,
    again,
    dropped,
    content,
    beside,
    other,
    back,
    outsider,
    nothingSent,
    cancelled: { text: cancelled.text, label: cancelled.label },
    reopened,
    // The app of this scenario has no link, so the send fails and its text comes back; the entry says it went out as a prompt to the bot.
    after: { entries: after.entries.map((entry) => [entry.text, entry.label]) },
    noMention,
    stays,
  };
}
