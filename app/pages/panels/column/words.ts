/**
 * The words the head and the body of the Files panel and the repository view share. A repository and a folder are another device's text: the
 * caller marks them for their hidden code points.
 */
import { agoWithinDay, dateTime, type Region } from "../../shared/reading/naming.ts";

export const NOTHING_READ = "No files read yet.";
/** The header's fact where there is no bot to ask. */
export const NO_BOT_HERE = "No bot is set up here";

/** What the header names: the repository the bot says, else the folder's own name, the last part of its path. */
export function headerName(
  repository: string | undefined,
  folder: string | undefined,
): string | undefined {
  if (repository) return repository;
  if (!folder) return undefined;
  return folder.split("/").findLast((part) => part !== "") ?? folder;
}

/** How long ago, as the panels' headers and rows say it: from a day on, its date and time. */
export const ageWords = (at: number, now: number, region: Region = {}): string =>
  agoWithinDay(at, now) ?? dateTime(at, region);

/** How old the list is. */
export const updatedWords = (readAt: number, now: number, region: Region = {}): string =>
  `Updated ${ageWords(readAt, now, region)}`;
