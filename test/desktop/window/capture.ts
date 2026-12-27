/**
 * The evidence of a failed window test (CI design, section 4): an image and the HTML of each page, written into the folder of
 * `failures.ts`. Runs in the app's main process. It imports only Electron's types, so that its test runs in Node.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WebContents } from "electron";
import { type Clock, systemClock } from "../../../src/clock.ts";
import { failuresFolder, note, oneLine } from "../../support/failures.ts";
import { SELF_END_GRACE_MS } from "./run.ts";
import { limited } from "./wait.ts";

/** The longest one step of a capture is waited for. */
const STEP_S = 5;

/** The longest part of a title in a file's name. */
const TITLE_IN_NAME = 80;

/**
 * The pages `capturePage` has given no image of, by id, one it has not answered yet included: none is asked again, since a second
 * call after a failed one ended the whole app.
 */
const noImage = new Set<number>();
let taken = 0;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * When a run with no driver is captured before it is ended: 15 s before its caller's limit, for a limit of a minute or more.
 * `runLimitMs` is what `entry.ts` is given, the caller's limit and the grace after it.
 */
export function beforeLimitMs(runLimitMs: number): number | undefined {
  const callerMs = runLimitMs - SELF_END_GRACE_MS;
  return callerMs >= 60_000 ? callerMs - 15_000 : undefined;
}

/** The DevTools protocol's screenshot of the page; a debugger attached before stays attached. */
async function screenshot(page: WebContents, clock: Clock): Promise<Buffer> {
  const attach = !page.debugger.isAttached();
  if (attach) page.debugger.attach("1.3");
  try {
    const { data } = await limited(clock, STEP_S, "Page.captureScreenshot", () =>
      page.debugger.sendCommand("Page.captureScreenshot"),
    );
    return Buffer.from(data as string, "base64");
  } finally {
    if (attach)
      try {
        page.debugger.detach();
      } catch {} // the page went: the image taken before it stays
  }
}

/**
 * The page's image: `capturePage`, which answers also when the page's thread is taken, once a frame of the view's size is drawn,
 * else once through DevTools.
 */
async function image(page: WebContents, clock: Clock): Promise<Buffer> {
  try {
    if (noImage.has(page.id)) throw new Error("not asked again after it gave no image");
    noImage.add(page.id);
    const picture = await limited(clock, STEP_S, "capturePage", () => page.capturePage());
    if (picture.isEmpty()) throw new Error("an empty image");
    noImage.delete(page.id);
    return picture.toPNG();
  } catch (first) {
    return await screenshot(page, clock).catch((second) => {
      throw new Error(`capturePage: ${message(first)}; DevTools: ${message(second)}`);
    });
  }
}

/** One page's files and its line of the log, which names them. */
async function take(folder: string, title: string, page: WebContents, clock: Clock): Promise<void> {
  mkdirSync(folder, { recursive: true });
  // The pinned `upload-artifact` refuses a whole upload for one `:` or `"` in a name, and leaves out a file that starts with a dot.
  const safe = title.replace(/^\.|[^A-Za-z0-9._-]/g, "-").slice(0, TITLE_IN_NAME);
  const name = `${safe}-${process.pid}-${++taken}`;
  if (page.isDestroyed() || page.isCrashed())
    return note(title, `${name} | nothing taken: the page is gone`);
  const url = page.getURL();
  const missed: string[] = [];
  const html = () =>
    page.executeJavaScript("document.documentElement.outerHTML") as Promise<string>;
  await Promise.all([
    image(page, clock)
      .then((png) => writeFileSync(join(folder, `${name}.png`), png))
      .catch((error) => missed.push(`no image: ${message(error)}`)),
    limited(clock, STEP_S, "the HTML", html)
      .then((source) => {
        // A title that closed the comment would be shown by the page.
        const comment = `<!-- ${oneLine(title).replaceAll("-->", "- ->")} -->`;
        writeFileSync(join(folder, `${name}.html`), `${comment}\n${source}`);
      })
      .catch((error) => missed.push(`no HTML: ${message(error)}`)),
  ]);
  note(title, [name, url, ...missed].join(" | "));
}

/**
 * Writes an image and the HTML of each of `pages`, the pages at once, under `title`; nothing when no folder is named. A step is given
 * 5 s and what was not taken is said in `log.txt`: it never fails.
 */
export async function capture(
  title: string,
  pages: WebContents[],
  clock: Clock = systemClock,
): Promise<void> {
  const folder = failuresFolder();
  if (folder === undefined) return;
  await Promise.all(
    pages.map((page) =>
      take(folder, title, page, clock).catch((error) =>
        note(title, `not captured: ${message(error)}`),
      ),
    ),
  );
}
