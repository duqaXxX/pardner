/**
 * What the panel's tests read of GitHub, under one roof: the core's and the module's texts, the
 * sentences the owner reads of a GitHub repository written out in full, and the module's readings
 * with the list the daemon runs.
 *
 * The sentences are literal on purpose. The core's templates take the host's words, so a test that
 * built its expectation from the template would pass on any wording.
 */

import { countChecks } from "../../src/code-host/github/checks.ts";
import { githubHost } from "../../src/code-host/github/module.ts";
import type { CodeHost } from "../../src/code-host/seam.ts";
import { repositoryKinds } from "../../src/core/flows/host-panel.ts";
import type { FlowDeps } from "../../src/core/flows/talk.ts";
import { Named } from "../../src/core/texts.ts";
import { checksWords } from "../../src/values.ts";

export * from "../../src/code-host/github/texts.ts";
export * from "../../src/core/texts.ts";

export const HOSTS: readonly CodeHost[] = [githubHost()];

export const GITHUB_NO_REMOTE = "This folder has no GitHub remote.";
export const NOT_A_REPOSITORY = "This folder is in no git repository with a work tree.";
export const GITHUB_NO_REPOSITORY_NAMED =
  "This folder's repositories are in its subfolders, and the request names none of them. Update the app, or refresh the channel's view.";
export const GITHUB_FOLDER_UNREAD =
  "Reading this folder's subfolders took too long, so pardner ran no git or gh. Try again.";
export const GITHUB_REPOSITORY_GONE =
  "That repository is not one of this folder's any more. Refresh the channel's view.";
export const GITHUB_ROOT_UNREAD = "Reading this folder took too long. Try again.";
export const GITHUB_NO_TRUST_RECORD = new Named(
  "pardner cannot tell which repositories {agent} trusts, so it runs no git or gh for it.",
);
export const GITHUB_TRUST_UNREAD =
  "pardner could not tell whether this repository is trusted, so it ran no git or gh in it. Try again.";
export const GITHUB_ORIGIN_UNREAD =
  "git could not read this repository's origin, or took too long. Try again.";
export const GITHUB_UNTRUSTED = new Named(
  "{agent} has not trusted this repository yet, so pardner runs no git or gh in it. Open " +
    "`{cli}` in its folder in the terminal once and accept the trust dialog, then refresh.",
);
export const GITHUB_COMMITS_FAILED = "git could not read the commits, or took too long.";
export const GITHUB_NO_BRANCH = "The repository has no default branch to read the commits of.";
export const GITHUB_ITEM_NOT_AN_ITEM = "That is not an issue or a pull request.";
export const GITHUB_ITEM_ANSWER_REFUSED = "The card could not be shared: {error}.";
export const GITHUB_ITEM_ANSWER_LOST =
  "The card could not be sent: the bot lost its copy when it stopped.";
export const GITHUB_LIST_REFUSED = "The GitHub lists could not be shared: {error}.";
export const GITHUB_LIST_LOST =
  "The GitHub lists could not be sent: the bot lost its copy when it stopped.";
// Those of a repository on no known code host, whose lists are its commits alone.
export const COMMITS_LIST_REFUSED = "The commits could not be shared: {error}.";
export const COMMITS_LIST_LOST =
  "The commits could not be sent: the bot lost its copy when it stopped.";

/** The list row's word for the checks of a `statusCheckRollup` as `gh` prints it. */
export const checksOf = (rollup: unknown): string => checksWords(countChecks(rollup));

export const hasGithubRemote = async (
  deps: Pick<FlowDeps, "agent" | "clock">,
  folder: string,
  log: Parameters<typeof repositoryKinds>[2],
): Promise<boolean> => (await repositoryKinds({ ...deps, hosts: HOSTS }, folder, log)).hosted;
