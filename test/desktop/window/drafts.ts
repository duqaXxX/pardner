/** What the window scenarios that write a draft share: a page's call, and a place's draft as a page reads and writes it. */
import type { BrowserWindow } from "electron";
import type { DraftState, PlaceRef } from "../../../app/host-interface.ts";
import { ID } from "./contents.ts";
import { pageOf } from "./thread-views.ts";

/** A page's call, answered as `{ value }` or `{ error }`: the page's own view of what the main process did. */
export const ask = (window: BrowserWindow, call: string) =>
  pageOf(window).executeJavaScript(
    `${call}.then((value) => ({ value }), (error) => ({ error: String(error.message) }))`,
  );

const CHANNEL: PlaceRef = { channel: ID };

/** The draft of `place` as `window`'s page reads it. */
export const draftOf = (window: BrowserWindow, place = CHANNEL): Promise<DraftState> =>
  window.webContents.executeJavaScript(`host.draft(${JSON.stringify({ place })})`);

/** Writes `text` in the channel's draft, labelled for the bot `label`. */
export const typed = (window: BrowserWindow, text: string, label?: string) =>
  ask(
    window,
    `host.draft({ place: ${JSON.stringify(CHANNEL)} }).then((state) =>
      host.setDraft({ place: ${JSON.stringify(CHANNEL)}, generation: state.generation, text: ${JSON.stringify(text)},
        ${label === undefined ? "" : `label: "${label}"`} }))`,
  );
