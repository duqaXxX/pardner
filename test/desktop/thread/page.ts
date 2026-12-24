/**
 * What the window tests of the thread's head, its foot and the usage boxes have in common: the page (`window/pages/thread-parts.tsx`),
 * a `show` that gives it a talk, and the events of a bot's profile and usage. Synthetic content.
 */
import type { Events, Json, Reading } from "../../../app/host-interface.ts";
import { delivered, type Talk } from "../conversation/data.ts";
import { filled } from "../reading/fixtures.ts";
import { BOT, keyOf } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { devices } from "../window/shell.ts";

export const openParts = (switches: string[] = []): Promise<Page> =>
  openPage({ pages: testPages(), switches });

export const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;

export const problems = (page: Page) => page.eval<string[]>("globalThis.__problems");

/** Loads a clean page, tells it the device list and `talk`, and mounts the thread's parts on the talk's first thread. */
export async function show(
  page: Page,
  talk: Talk,
  given: { list?: Events["link:devices"]; sidebar?: number; panel?: number } = {},
): Promise<void> {
  const { list = devices(), ...columns } = given;
  // Wide enough for a panel of its default width beside the sidebar and the conversation's least.
  await page.resize(1400, 800);
  await page.load("thread-parts.html");
  await page.until("document.documentElement.dataset.ready === 'true'");
  await page.emit("link:devices", list);
  await tell(page, delivered(talk));
  const shown = { channel: talk.channel.id, thread: keyOf(talk.prompt), ...columns };
  await page.eval(`showParts(${literal(shown)})`);
  await page.eval("document.fonts.ready.then(() => true)");
}

export const tell = (page: Page, event: Reading) => page.emit("link:reading", event);

/** What the talk made since it held `from` views, then the wait for `until`. */
export async function more(page: Page, talk: Talk, from: number, until: string): Promise<void> {
  await tell(page, delivered(talk, from));
  await page.until(until);
}

/** The bot's profile, with the account it runs under when given. */
export const profile = (
  name: string,
  account?: { name?: string; plan?: string; login?: string; loginEndsAt?: number },
  bot = BOT,
  panels?: readonly string[],
  card?: true | { description?: string },
): Reading => ({
  is: "profile",
  value: {
    do: "profile",
    bot: filled(bot, 32),
    profile: {
      name,
      ...(account && { account }),
      ...(panels && { panels }),
      ...(card && { card }),
    },
  } as unknown as Json,
});

/** The bot's usage as the link shows it. */
export const usage = (value: object, bot = BOT): Reading => ({
  is: "usage",
  value: { do: "usage", bot: filled(bot, 32), usage: value } as unknown as Json,
});
