/**
 * The words the Files panel says (`FilesWords`, and the header's of `FilesPanel`, of the Swift app). A bot's name, a repository and a folder
 * are another device's text: the caller marks them for their hidden code points.
 */
import { dateTime, type Region } from "../../shared/reading/naming.ts";
import type { PanelWords } from "../exchange/exchange.ts";

export const FILES_HINT = "Tick files to add them to your message. Click a name to open it.";
export const NOTHING_READ = "No files read yet.";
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
  bot === undefined ? "No bot is set up here" : `On ${bot}'s machine`;

/** What the header names: the repository the bot says, else the folder's own name, the last part of its path. */
export function headerName(
  repository: string | undefined,
  folder: string | undefined,
): string | undefined {
  if (repository) return repository;
  if (!folder) return undefined;
  return folder.split("/").findLast((part) => part !== "") ?? folder;
}

/** How long ago, as the panels' headers and rows say it; a time a little ahead of this clock reads `just now`. */
export function ageWords(at: number, now: number, region: Region = {}): string {
  const seconds = (now - at) / 1000;
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.trunc(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.trunc(seconds / 3600)} h ago`;
  return dateTime(at, region);
}

/** How old the list is. */
export const updatedWords = (readAt: number, now: number, region: Region = {}): string =>
  `Updated ${ageWords(readAt, now, region)}`;
