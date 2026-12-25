/**
 * The words the Files panel says. A bot's name is another device's text: the caller marks it for its hidden code points.
 */
import { NO_BOT_HERE } from "../column/words.ts";
import type { PanelWords } from "../exchange/exchange.ts";

export const FILES_HINT = "Tick files to add them to your message. Click a name to open it.";
export const UPDATE_THE_BOT = "Update the bot to see its files here.";
export const NO_MATCH = "No file matches.";
export const NO_FILES = "This folder has no files.";

export const FILES_WORDS: PanelWords = {
  unreadable: "The list of files could not be read.",
  notSent: "The request could not be sent. Refresh to try again.",
  restarted: (bot) => `${bot} restarted before sending the list. Refresh to ask again.`,
  notRead: (bot) => `${bot} could not read the request. Refresh to ask again.`,
};

/** The label of a changed file: what the thread changed, or what is not committed. */
export const changedWords = (scope: string): string =>
  scope === "thread" ? "Changed in this thread" : "Changed";

export const partialWords = (count: number, locale?: string): string =>
  `Showing the first ${new Intl.NumberFormat(locale).format(count)} files. The list or its labels are not complete.`;

/** The header's second fact: whose machine the files are on. */
export const machineWords = (bot: string | undefined): string =>
  bot === undefined ? NO_BOT_HERE : `On ${bot}'s machine`;
