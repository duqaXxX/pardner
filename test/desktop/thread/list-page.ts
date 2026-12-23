/**
 * What the window tests of the thread's list have in common: the harness page (`window/pages/thread-list.tsx`) with a session of the
 * bot in it (the rows' `Talk`: alice's prompt, which the bot started, and what the test adds in its thread), and the list's own places.
 * Synthetic content.
 */
import { crc32, deflateSync } from "node:zlib";
import type { Reading } from "../../../app/host-interface.ts";
import { fromHex } from "../../../app/pages/shared/reading/ids.ts";
import { BOT_ID, CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { keyOf, type Ref } from "../rows/session.ts";
import { literal, type Page } from "../window/page-driver.ts";
import { devices, frames } from "../window/shell.ts";
import type { ListGiven } from "./list-given.ts";

export const LIST = `document.querySelector(".pd-list")`;
export const GAP = `((l) => l.scrollHeight - l.scrollTop - l.clientHeight)(${LIST})`;
export const AT_END = `${GAP} <= 1`;
export const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;

/** The row of the message `ref`, and the row of a call by its position: the row ids of `buildRows`. */
export const messageRow = (ref: Ref) => `.pd-thread-row[data-message="${keyOf(ref)}"]`;
export const lineRow = ([, at]: Ref) => `[data-row="l${at}"]`;
/** The row of the summary of the fold whose first line is `ref`. */
export const foldRow = ([, at]: Ref) => `[data-row="f${at}"]`;

export const threadOf = (talk: Talk): string => keyOf(talk.prompt);

export const given = (talk: Talk, more: Partial<ListGiven> = {}): ListGiven => ({
  channel: CHANNEL_ID,
  thread: threadOf(talk),
  bots: [BOT_ID],
  ...more,
});

export const tell = (page: Page, event: Reading) => page.emit("link:reading", event);

export const show = (page: Page, as: ListGiven) => page.eval(`void showList(${literal(as)})`);

/** A fresh page that holds `talk`, with no list yet. */
export async function load(page: Page, talk: Talk, fixtures: Fixtures = {}) {
  await page.load("thread-list.html", {
    writeClipboard: undefined,
    floor: null,
    page: { is: "asked", page: 1 },
    drop: undefined,
    ...fixtures,
  });
  await page.until("document.documentElement.dataset.ready === 'true'");
  // The bot's name, so that its head and its notes say `alpha`.
  await page.emit("link:devices", { ...devices(), notes: { [BOT_ID]: { name: "alpha" } } });
  await tell(page, delivered(talk));
}

/** The list of the talk's thread, drawn. */
export async function list(
  page: Page,
  talk: Talk,
  more: Partial<ListGiven> = {},
  fixtures: Fixtures = {},
) {
  await load(page, talk, fixtures);
  if (more.paged) await tell(page, { is: "loaded" });
  await show(page, given(talk, more));
  await page.until(has(".pd-thread-rows > *"));
  await page.eval("document.fonts.ready.then(() => true)");
  await frames(page);
}

/** Delivers what the talk made since it held `from` views, and waits for what `selector` names. */
export async function arrives(page: Page, talk: Talk, from: number, selector?: string) {
  await tell(page, delivered(talk, from));
  if (selector) await page.until(has(selector));
  await frames(page);
}

/** The link's answer to the page asked of the thread: `done` when the thread holds nothing older. */
export const answerPage = (page: Page, [device, name]: Ref, done: boolean) =>
  tell(page, {
    is: "page",
    value: {
      do: "page",
      channel: fromHex(CHANNEL_ID),
      root: { device: new Uint8Array(32).fill(device), name: new Uint8Array(16).fill(name) },
      done,
    },
  });

/**
 * A session whose replies held start at the position `held`, and the same session's older replies, which start at `older`: what a page
 * brings later, between the opening message and what is held.
 */
export function paged(held = 100, older = 10): { talk: Talk; past: Talk } {
  const talk = new Talk();
  const past = new Talk();
  past.views.length = 0;
  past.position = older;
  talk.position = held;
  return { talk, past };
}

/** A PNG of one colour, `width` by `height`. */
export function png(width: number, height: number): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const named = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(named.length + 8);
    out.writeUInt32BE(data.length, 0);
    named.copy(out, 4);
    out.writeUInt32BE(crc32(named), named.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(Buffer.alloc((width * 3 + 1) * height))),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}
