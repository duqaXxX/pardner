/** The sentences of GitHub's refusals the owner reads: what `gh` did not do, in its words. */

/** The host's name, as the owner reads it. */
export const HOST_NAME = "GitHub";

export const GITHUB_NO_GH = "gh is not installed on the bot's machine.";
// `{code}` is gh's exit code and `{line}` the first line of its stderr, never anything it printed on stdout.
export const GITHUB_SIGNED_OUT = `gh on the bot's machine is not signed in to ${HOST_NAME} (exit {code}): {line}`;
// One run that failed while the others answered: `{code}` and `{line}` as above.
export const GITHUB_RUN_FAILED = "gh failed (exit {code}): {line}";
export const GITHUB_RUN_TIMED_OUT = "gh did not answer in {seconds} seconds.";
export const GITHUB_RUN_UNREADABLE = "gh printed something that is not the list it was asked for.";
export const GITHUB_RUN_TOO_LARGE = "gh printed more than {size} and was stopped.";
export const GITHUB_ITEM_OTHER_KIND = "That number is a pull request, not an issue.";
export const ISSUE_FAILED = "The issue was not created. gh failed (exit {code}): {line}";
export const ISSUE_NOT_STARTED =
  "The issue was not created. gh could not be started on the bot's machine.";
// After a timeout or an unreadable answer the issue may exist (accepted, design D6).
export const ISSUE_UNCONFIRMED =
  "gh did not confirm the issue. Check the repository before creating it again.";
// Refusals of an issue made from a template (design 5): nothing was created.
export const ISSUE_TEMPLATE_CHANGED = `The template changed on ${HOST_NAME}. Close the window and open it again.`;
export const ISSUE_TEMPLATE_UNREADABLE = "This template could not be read.";
export const ISSUE_ANSWER_REQUIRED = "A required field has no answer.";
export const ISSUE_LABELS_FAILED =
  "The issue was not created. gh could not read the repository's labels.";
