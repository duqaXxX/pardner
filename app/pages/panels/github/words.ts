/**
 * The words the repository view says. A bot's name is another device's text:
 * the caller marks it for its hidden code points.
 */

import { capital } from "../../shared/text.ts";
import type { PanelWords } from "../exchange/exchange.ts";
import { FILES_WORDS } from "../files/words.ts";
import { type IssueFilter, type ListHost, NO_HOST_WORDS } from "./list.ts";

export const UPDATE_THE_BOT = "Update the bot to see its GitHub pull requests and issues here.";
/** What the Issues tab says when the list of a filter is empty. */
export const NO_FILTERED: Readonly<Record<IssueFilter, string>> = {
  open: "No issues.",
  progress: "No issues in progress.",
  closed: "No closed issues.",
};
export const NO_COMMITS = "No commits.";
export const HINT = "Tick items to add them to your message.";
/** In its place while the Files panel writes the same bot's new thread, and the boxes are off. */
export const HINT_FILES_OPEN =
  "To tick items here, close Files: it writes the same new thread's message.";
/** What stands under the commits of a repository no code host module knows. */
export const NO_HOST =
  "Requests and issues are not shown: the bot knows no code host for this repository.";

/** What a group of the `Repositories` page says of a bot that is off. */
export const noAnswer = (bot: string): string => `${bot} does not answer.`;
/** The page's words where no channel has a repository, and where none of their repositories has a code host. */
export const NO_REPOSITORY = "No channel here has a repository.";
export const ALL_UNHOSTED =
  "Every repository here is on a host with no module: a channel's Git tab reads its commits.";
/** A group's words under `Closed` where its bot sends no closed issues. */
export const NO_CLOSED_HERE = "Update the bot to see its closed issues here.";

/** The title of the change requests' tab, in the host's words for one. */
export const changesTitle = ({ change }: Pick<ListHost, "change">): string => `${capital(change)}s`;
/** What the change requests' tab says with none open. */
export const noChanges = ({ change }: ListHost): string => `No open ${change}s.`;
/** The line under the lists of where their items are changed. */
export const readOnly = (host: ListHost): string =>
  `${changesTitle(host)} and commits open read-only. Change them on ${host.name}.`;

/** What a card calls a change request of `host`; null is a repository no module knows. */
export const changeNoun = (host: ListHost | null): string => (host ?? NO_HOST_WORDS).change;
/** The button of an item's page, in the name of its host; with none the app knows no name to say. */
export const openOn = (host: ListHost | null): string =>
  host ? `Open on ${host.name}` : "Open in the browser";

/**
 * The sentences of the lists' request, in the name of the repository's host, which `host` says as each sentence is made: null where
 * none is known, and then they name none.
 */
export const listWords = (host: () => string | null): PanelWords => {
  const lists = (): string => {
    const name = host();
    return name === null ? "the lists" : `the ${name} lists`;
  };
  return {
    get unreadable() {
      return `${capital(lists())} could not be read.`;
    },
    notSent: FILES_WORDS.notSent,
    restarted: (bot) => `${bot} restarted before sending ${lists()}. Refresh to ask again.`,
    notRead: FILES_WORDS.notRead,
  };
};

/** The line that ends the issues when GitHub holds more open ones than the bot sent. */
export const showingWords = (count: number, total: number): string =>
  `Showing the ${count} newest of ${total} open issues.`;

/** The core's sentences say "the bot's machine"; the owner reads the bot's name. */
export const named = (sentence: string, bot: string): string =>
  sentence.replaceAll("the bot's machine", () => `${bot}'s machine`);
