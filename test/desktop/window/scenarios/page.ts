import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { app, session } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { appWindows } from "../app-windows.ts";

/** A page of the test build: loaded in the main window, read once it has set `__result`. */
export interface Params {
  page: string;
  /** The downloads folder, which is empty when every download is cancelled. */
  downloads?: string;
  /** How long the page may take to set `__result`. */
  waitMs?: number;
  /** A control: the proxy and WebRTC's policy are put back to the engine's own, to see traffic that the settings stop. */
  relax?: boolean;
  /** A control: the app's filter of requests is taken off, so that they reach the network stack (and the dead proxy). */
  noFilter?: boolean;
  /** A control: the app's refusal of downloads is taken off and the downloads are saved. */
  saveDownloads?: boolean;
}

const files = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));

export default async function (running: Running, params: Params) {
  const contents = running.window.webContents;
  const ses = session.defaultSession;
  const events: { prevented: boolean }[] = [];
  if (params.saveDownloads) ses.removeAllListeners("will-download");
  // A listener after the app's own: it sees whether the app cancelled the download.
  ses.on("will-download", (event, item) => {
    events.push({ prevented: event.defaultPrevented });
    if (params.saveDownloads) item.setSavePath(join(params.downloads ?? "", item.getFilename()));
  });
  // The requests the app's filter cancelled, and any request of another scheme that went through.
  const cancelled: { url: string; error: string }[] = [];
  const completed: string[] = [];
  ses.webRequest.onErrorOccurred((details) =>
    cancelled.push({ url: details.url.slice(0, 80), error: details.error }),
  );
  ses.webRequest.onCompleted((details) => {
    if (!details.url.startsWith("app:")) completed.push(details.url.slice(0, 80));
  });
  if (params.noFilter) ses.webRequest.onBeforeRequest(null);
  if (params.relax) {
    await ses.setProxy({ mode: "direct" });
    contents.setWebRTCIPHandlingPolicy("default");
  }
  if (params.downloads !== undefined) app.setPath("downloads", params.downloads);
  await running.window.loadURL(`app://main/${params.page}`);
  const deadline = Date.now() + (params.waitMs ?? 90_000);
  let result: unknown;
  while (result === undefined && Date.now() < deadline) {
    result = await contents.executeJavaScript("globalThis.__result");
    if (result === undefined) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
  const profile = app.getPath("userData");
  return {
    result,
    url: contents.getURL(),
    windows: appWindows(running).length,
    cancelled,
    completed,
    downloadEvents: events,
    downloaded: params.downloads === undefined ? [] : files(params.downloads),
    // A file of the profile that holds the marker a page put in a download's body.
    profileMarked: files(profile).filter((file) => {
      try {
        return statSync(file).size < 20_000_000 && readFileSync(file).includes("mkmark");
      } catch {
        return false;
      }
    }),
  };
}
