/**
 * What the window tests of the sessions board have in common: the app's own window paired with a world of sessions delivered, the board
 * entered by the sidebar's entry, and what it draws read off the page. Synthetic content.
 */
import type { Fixtures } from "../fake-host.ts";
import type { Page } from "../window/page-driver.ts";
import { frames, open, openedOn, paired } from "../window/shell.ts";
import { type Deck, ONE_ID } from "./deck.ts";
import { deliver, has, QUEUED, READ, type Told } from "./page.ts";

export const ENTRY = '[data-nav="board:"]';
export const BOARD = ".pd-board";

export interface Setup extends Told {
  /** What the host answers; the owner's reads are all unread until marked. */
  fixtures?: Fixtures;
}

/** The window paired with `deck` delivered, both channels named, the start cover gone; `alpha` is the one shown. */
export async function boardApp(
  page: Page,
  deck: Deck,
  { fixtures = {}, ...told }: Setup = {},
): Promise<void> {
  await open(page, {
    ...openedOn(ONE_ID),
    send: { is: "queued", name: QUEUED },
    prefs: READ,
    ...fixtures,
  });
  await paired(page);
  await deliver(page, deck, told);
  await frames(page);
}

export async function enter(page: Page): Promise<void> {
  await page.click(ENTRY);
  await page.until(has(BOARD));
  await frames(page);
}

/** A channel's sessions in a group, as drawn. */
export interface DrawnChannel {
  path: string | null;
  channel: string;
  bot: string | null;
  count: string | null;
  /** Whether the heading is open; none where it does not fold. */
  open: boolean | null;
  last: string | null;
  rows: string[];
}

export interface DrawnGroup {
  title: string;
  channels: DrawnChannel[];
}

/** The board's groups, `Done` among them, with each channel's heading and the titles of the rows drawn under it. */
export const drawn = (page: Page): Promise<DrawnGroup[]> =>
  page.eval(`[...document.querySelectorAll(".pd-board-group")].map((g) => ({
    title: g.querySelector(".pd-board-fold")?.textContent ?? g.querySelector("h2").firstChild.textContent,
    channels: [...g.querySelectorAll(".pd-board-channelrows")].map((c) => {
      const text = (s) => c.querySelector(s)?.textContent ?? null;
      const open = c.querySelector("button.pd-board-place-line")?.getAttribute("aria-expanded");
      return {
        path: text(".pd-place-path"),
        channel: text(".pd-place-channel"),
        bot: text(".pd-place-bot"),
        count: text(".pd-place-count"),
        open: open === undefined ? null : open === "true",
        last: text(".pd-place-last"),
        rows: [...c.querySelectorAll(".pd-board-title bdi")].map((e) => e.textContent),
      };
    }),
  }))`);

const GROUPS = {
  "Waiting for you": "waiting",
  Running: "running",
  "To verify": "verify",
  "To publish": "publish",
  Active: "active",
} as const;

/** The heading of `channel` in the group `title`. */
export const heading = (title: keyof typeof GROUPS, channel: string): string =>
  `.pd-board-group[data-group="${GROUPS[title]}"] .pd-board-channelrows[data-of="${channel}"] .pd-board-place-line`;
