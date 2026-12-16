/**
 * The words the GitHub panel says (the header's too). A bot's name is another device's text:
 * the caller marks it for its hidden code points.
 */
import type { PanelWords } from "../exchange/exchange.ts";
import { FILES_WORDS } from "../files/words.ts";
import type { IssueFilter } from "./list.ts";

export const UPDATE_THE_BOT = "Update the bot to see its GitHub pull requests and issues here.";
export const NO_PULLS = "No open pull requests.";
/** What the Issues tab says when the list of a filter is empty. */
export const NO_FILTERED: Readonly<Record<IssueFilter, string>> = {
  open: "No issues.",
  progress: "No issues in progress.",
  closed: "No closed issues.",
};
export const NO_COMMITS = "No commits.";
export const HINT = "Tick items to add them to your message.";
export const READ_ONLY = "Pull requests and commits open read-only. Change them on GitHub.";

export const GITHUB_WORDS: PanelWords = {
  unreadable: "The GitHub lists could not be read.",
  notSent: FILES_WORDS.notSent,
  restarted: (bot) => `${bot} restarted before sending the GitHub lists. Refresh to ask again.`,
  notRead: (bot) => `${bot} could not read the request. Refresh to ask again.`,
};

/** The header's second fact: whose `gh` the lists are read with. */
export const credentialsWords = (bot: string | undefined): string =>
  bot === undefined ? "No bot is set up here" : `Read with ${bot}'s credentials`;

/** The line that ends the issues when GitHub holds more open ones than the bot sent. */
export const showingWords = (count: number, total: number): string =>
  `Showing the ${count} newest of ${total} open issues.`;

/** The core's sentences say "the bot's machine"; the owner reads the bot's name. */
export const named = (sentence: string, bot: string): string =>
  sentence.replaceAll("the bot's machine", () => `${bot}'s machine`);
