import { join } from "node:path";
import { BrowserWindow } from "electron";
import type { Content, DraftState, Events } from "../../../../desktop/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { pairWindows } from "../app-windows.ts";
import { waitFor } from "../wait.ts";

const ID = "ab".repeat(32);
const BOT = "cd".repeat(32);
const KEY = `${BOT}${"01".repeat(16)}`;
const CHANNEL = { channel: ID };
const THREAD = { channel: ID, thread: KEY };
const composer = (place: { channel: string; thread?: string }): Content => ({
  kind: "composer",
  channel: place.channel,
  ...(place.thread !== undefined && { thread: place.thread }),
  panel: false,
});

/** A page's call, answered as `{ value }` or `{ error }`. */
const ask = (window: BrowserWindow, call: string) =>
  window.webContents.executeJavaScript(
    `${call}.then((value) => ({ value }), (error) => ({ error: String(error.message) }))`,
  );
const opening = (content: Content) => `host.openWindow(${JSON.stringify({ content })})`;
const urls = (url: string) =>
  BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL() === url);
const composers = () => urls("app://composer/");
const forms = () => urls("app://form/");
/** What a page heard of the draft's changes, from now on. */
const listen = (window: BrowserWindow) =>
  window.webContents.executeJavaScript(
    "globalThis.changes = []; host.onComposerChanged((changed) => changes.push(changed)); 0",
  );
const heard = async (window: BrowserWindow, count: number) => {
  const read = () =>
    window.webContents.executeJavaScript("changes") as Promise<Events["composer:changed"][]>;
  await waitFor(`${count} changes`, async () => (await read()).length >= count);
  return read();
};
const centre = (window: BrowserWindow) => {
  const { x, y, width, height } = window.getBounds();
  return { x: x + width / 2, y: y + height / 2 };
};

/**
 * One window for each place of the composer, as `desktop/main/windows.ts` makes them: the second open of a place raises its window and
 * keeps nothing, the window is placed over the main window, a main window opened while one is open is told, the stub ends when the
 * window is destroyed, a send closes the window at the call, a set-up's closing puts the held message back, and a pick with a place
 * answers each file.
 */
export default async function (running: Running, params: unknown) {
  const { folder } = params as { folder: string };
  let main = running.window;
  await pairWindows(running); // the Settings window below needs a pairing
  await listen(main);
  // The main page shows the channel's composer: it asks for its draft, which says no window is open.
  const before = (await ask(main, `host.draft({ place: ${JSON.stringify(CHANNEL)} })`)) as {
    value: DraftState;
  };

  await ask(main, opening(composer(CHANNEL)));
  const [first] = composers();
  if (first === undefined) return { before: before.value.window, opened: 0 };
  const placed = (({ x, y }, { x: mx, y: my }) => ({ dx: x - mx, dy: y - my }))(
    centre(first),
    centre(main),
  );
  const size = first.getContentSize();
  const told = (await heard(main, 1))[0];

  // A second ask of the place raises its window and keeps nothing: its content was taken once and no new one is put back.
  const taken = await ask(first, "host.windowContent()");
  let raised = 0;
  first.focus = () => void raised++;
  await Promise.all([ask(main, opening(composer(CHANNEL))), ask(first, "host.windowContent()")]);
  const again = {
    count: composers().length,
    raised,
    content: await ask(first, "host.windowContent()"),
  };

  // Another place has a window of its own, and the first place's is still the first.
  await ask(main, opening(composer(THREAD)));
  const places = composers().length;

  // A main window opened while a window is open is told so by the draft it asks for.
  main.destroy();
  await waitFor("the main window to close", () => main.isDestroyed());
  main = (await running.windows.showMain()) as BrowserWindow;
  const reopened = (await ask(main, `host.draft({ place: ${JSON.stringify(CHANNEL)} })`)) as {
    value: DraftState;
  };
  const otherPlace = (await ask(
    main,
    `host.draft({ place: ${JSON.stringify({ channel: BOT })} })`,
  )) as {
    value: DraftState;
  };
  await listen(main);

  // The stub ends when the window is destroyed, however it ends.
  first.destroy();
  const ended = (await heard(main, 1))[0];

  // A send closes the window of its place at the call, and the answer reaches the page that sent (the main page, not the closing window).
  const [second] = composers();
  if (second === undefined) return { before: before.value.window, opened: 1 };
  const draft = (await ask(main, `host.draft({ place: ${JSON.stringify(THREAD)} })`)) as {
    value: DraftState;
  };
  const sent = await ask(
    main,
    `host.sendDraft(${JSON.stringify({
      place: THREAD,
      generation: draft.value.generation,
      message: {
        is: "text",
        channel: ID,
        thread: { device: BOT, name: "01".repeat(16) },
        text: "hello",
      },
      files: [],
    })})`,
  );
  await waitFor("the window to close at the send", () => second.isDestroyed());

  // A set-up that closes before it ends puts the held message back, with no page asked.
  await ask(main, opening(composer(CHANNEL)));
  const [third] = composers();
  const holder = third as BrowserWindow;
  const typed = await ask(
    holder,
    `host.draft({ place: ${JSON.stringify(CHANNEL)} }).then((state) =>
      host.setDraft({
        place: ${JSON.stringify(CHANNEL)},
        generation: state.generation,
        text: "to the new bot",
        markers: [],
        label: "${BOT}",
      }))`,
  );
  const asked = await ask(
    holder,
    `host.askSetup({ place: ${JSON.stringify(CHANNEL)}, bot: "${BOT}" })`,
  );
  const [setup] = forms();
  await waitFor("the set-up to load", () => setup !== undefined && !setup.webContents.isLoading());
  await ask(setup as BrowserWindow, 'host.setupStep({ step: "started" })');
  const held = (await ask(main, `host.draft({ place: ${JSON.stringify(CHANNEL)} })`)) as {
    value: DraftState;
  };
  setup?.destroy();
  await waitFor("the message to come back", async () => {
    const state = (await ask(main, `host.draft({ place: ${JSON.stringify(CHANNEL)} })`)) as {
      value: DraftState;
    };
    return state.value.text === "to the new bot";
  });
  const back = (await ask(main, `host.draft({ place: ${JSON.stringify(CHANNEL)} })`)) as {
    value: DraftState;
  };

  // A pick with a place: the files go to that place's draft, and a refusal names each file that fails. A settings window is refused it.
  const { writeFileSync, mkdirSync } = await import("node:fs");
  writeFileSync(join(folder, "a.txt"), "text");
  mkdirSync(join(folder, "dir"));
  running.system.pickFiles = async () =>
    ["a.txt", "dir", "missing.txt"].map((n) => join(folder, n));
  const picked = (await ask(
    holder,
    `host.openPanel({ purpose: "attachments", place: ${JSON.stringify(CHANNEL)} })`,
  )) as { value: { picked: { is: string; name?: string; file?: { name: string } }[] } };
  await ask(main, opening({ kind: "settings" }));
  const [settings] = urls("app://settings/");
  const refused = await ask(
    settings as BrowserWindow,
    `host.openPanel({ purpose: "picture", place: ${JSON.stringify(CHANNEL)} })`,
  );

  return {
    before: before.value.window,
    placed,
    size,
    told: { place: told?.place, window: told?.state.window },
    taken,
    again,
    places,
    reopened: reopened.value.window,
    otherPlace: otherPlace.value.window,
    ended: { place: ended?.place, window: ended?.state.window },
    sent: (sent as { value?: { is: string } }).value?.is,
    set: typed,
    asked,
    held: { text: held.value.text, held: held.value.held },
    back: { text: back.value.text, label: back.value.label, held: back.value.held },
    picked: picked.value.picked.map((one) => [one.is, one.name ?? one.file?.name]),
    refused,
  };
}
