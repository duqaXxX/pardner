/**
 * What gh printed, read for `writesIn`: the addresses of items, what it says of an item it wrote or
 * did not write, and its errors. The lines are gh 2.107.0's (cli/cli at tag v2.107.0, `pkg/cmd/pr/`,
 * `pkg/cmd/issue/`, `pkg/cmd/api/api.go`; go-gh v2.17.1, `pkg/api/errors.go`) and, for the request
 * `gh pr create` made, RTK 0.52.0's (rtk-ai/rtk, `src/cmds/git/gh_cmd.rs`). The errors were also
 * read from gh 2.107.0 itself, run on 2026-12-27 to fail before it reaches GitHub.
 */
import { stripVTControlCharacters } from "node:util";
import type { Place } from "../seam.ts";
import { NO_REMOTE, SIGNED_OUT } from "./gh.ts";
import { type Address, addressIn, GITHUB_HOST, placeOf, repositoryKey } from "./target.ts";

/** What gh says of one item. */
export interface Said {
  readonly number: number;
  /** Null for a sentence that gives the number alone. */
  readonly place: Place | null;
  /** The command it is of, as `pr close` or `issue close`, `pr draft` for `ready --undo`; null for any. */
  readonly verb: string | null;
  /** It was written; false for a refusal, or for nothing left to change. */
  readonly wrote: boolean;
  /** An error that names no item stands before it. */
  readonly late: boolean;
}

export interface Printed {
  /** The addresses that are a line of their own, in their order; one printed again is there again. */
  readonly lines: readonly Address[];
  /** Those, and those of the JSON `gh api` prints, in the order of both. */
  readonly json: readonly Address[];
  /** The `addressKey` of each request gh said is there already: no command made it. */
  readonly existing: ReadonlySet<string>;
  /** In the order it was said. */
  readonly said: readonly Said[];
  /** gh reported an error that names no item, so which write failed is not known. */
  readonly refused: boolean;
  /** gh said a branch it was asked to update had nothing to take, and names no request. */
  readonly upToDate: boolean;
  /** gh said a branch has no pull request: the command it refused printed no address of one. */
  readonly noRequest: boolean;
  /** A view of an item, or a comment of one, stands in the output. */
  readonly viewed: boolean;
}

/** What tells an address from another: a comment's from its item's, not two comments of one item. */
export const addressKey = ({ place, kind, number, comment }: Address): string =>
  `${repositoryKey(place)} ${kind} ${number} ${comment}`;

// What RTK writes before the address of the request `gh pr create` made.
const CREATED = /^ok created #\d+ /;
const ADDRESS_JSON = /"html_url":\s*"([^"\s]*)"/g;
// What `gh pr create` writes before the address of the request that is there already.
const EXISTS = /already exists:$/;
// `gh pr update-branch`'s own, in place of `PR branch updated`.
const UP_TO_DATE = /^✓ PR branch already up-to-date$/;
// What `gh pr view` and the others that look a branch's request up say when there is none
// (`pkg/cmd/pr/shared/finder.go`).
const NO_REQUEST = /(?:^|: )no pull requests found for branch "/;
// What a line of `gh pr view`, of `gh issue view` and of each of their comments begins with, with no
// terminal (`pkg/cmd/pr/view/view.go`, `pkg/cmd/issue/view/view.go`, `pkg/cmd/pr/shared/comments.go`).
const AUTHOR = "author:\t";

// The repository and the number of an item, as gh's sentences write them.
const OF = String.raw`(?<path>[^\s#/]+/[^\s#]+)#(?<number>\d+)`;
const SUBJECT = `(?<kind>Issue|Pull request) ${OF}`;
// The item's title, which some sentences hold in parentheses.
const TITLE = "(?: .*)?";
const sentence = (pattern: string, verb: string | null, wrote = false) => ({
  pattern: new RegExp(`^${pattern}`),
  verb,
  wrote,
});
// gh begins a sentence with "✓" when it wrote, "!" when there was nothing to change (also before a
// warning of a write it goes on to make, so those are read by their words) and "X" when it refused.
const SENTENCES = [
  sentence(`✓ Closed (?<kind>issue|pull request) ${OF}`, "close", true),
  sentence(`✓ Reopened (?<kind>issue|pull request) ${OF}`, "reopen", true),
  sentence(`✓ Pinned (?<kind>issue) ${OF}`, "pin", true),
  sentence(`✓ Unpinned (?<kind>issue) ${OF}`, "unpin", true),
  sentence(
    `✓ (?:Merged|Squashed and merged|Rebased and merged) (?<kind>pull request) ${OF}`,
    "merge",
    true,
  ),
  sentence(`✓ ${SUBJECT} is marked as "ready for review"$`, "ready", true),
  sentence(`✓ ${SUBJECT} is converted to "draft"$`, "draft", true),
  sentence(`! ${SUBJECT}${TITLE} is already closed$`, "close"),
  sentence(`! ${SUBJECT}${TITLE} is already open$`, "reopen"),
  sentence(`! ${SUBJECT} is already "ready for review"$`, "ready"),
  sentence(`! ${SUBJECT} is already "in draft"$`, "draft"),
  sentence(`! ${SUBJECT} (?:was already merged|is already queued to merge)$`, "merge"),
  sentence(`! ${SUBJECT}${TITLE} is already pinned$`, "pin"),
  sentence(`! ${SUBJECT}${TITLE} is not pinned$`, "unpin"),
  sentence(`X ${SUBJECT} is not mergeable: `, "merge"),
  sentence(`X ${SUBJECT}${TITLE} can't be closed `, "close"),
  sentence(`X ${SUBJECT}${TITLE} can't be reopened `, "reopen"),
  sentence(`X ${SUBJECT} is closed\\. Only draft`, "ready"),
  sentence(`X ${SUBJECT}`, null),
  sentence(`(?<kind>issue) ${OF} is a pull request and cannot be `, null),
  // `gh issue edit` of several numbers, for each it could not write.
  sentence(
    String.raw`failed to update https://github\.com/(?<path>[^\s/]+/[^\s/]+)/(?:issues|pull)/(?<number>\d+):`,
    "edit",
  ),
];
// GraphQL names the number it did not find; which command asked for it, it does not say.
const NOT_FOUND =
  /^GraphQL: Could not resolve to (?:a PullRequest|an Issue|an issue or pull request) with the number of (\d+)/;
// What gh was doing when an error stopped it, before the error itself. A branch it could not delete
// follows a write that was made.
const DOING = String.raw`(?:(?:API call failed|(?!failed to delete )[a-z][^\n]*?): )?`;
// The errors that name no item, each a line that can stand alone where a `tail` or a `head` cut the
// others.
const FAILURES = [
  // GitHub's answer, no connection to it (`net/url`'s error, `ghcmd.printError`), a label not there.
  new RegExp(
    `^${DOING}(?:GraphQL: |HTTP \\d{3}(?::| \\()|[A-Z][a-z]+ "https://api\\.github\\.com/|'[^']+' not found$)`,
  ),
  // An answer that is no 200 (shurcooL/graphql), and no request for a branch (`shared/finder.go`).
  new RegExp(`^${DOING}(?:non-200 OK status code: |no pull requests found(?: for branch "|$))`),
  /^X (?:Cannot |GraphQL: |HTTP )/,
  /^error connecting to |^check your internet connection or |^(?:unexpected )?EOF$/,
  // `gh api`'s own, which follows the body GitHub sent, on its line when that ends with no newline.
  /(?:^|[}\]>])gh: /,
  // Flags and arguments (spf13/pflag 1.1.0, `errors.go`; spf13/cobra 1.10.2, `args.go`; gh's own).
  /^(?:unknown (?:shorthand )?flag: |flag needs an argument: |bad flag syntax: |invalid argument "|unknown command "|unknown arguments? ["[])/,
  /^(?:accepts .*|requires at least \d+ )arg\(s\), |^too many arguments$|^argument required when using the --repo flag$/,
  /^if any flags in the group \[|^at least one of the flags in the group \[|^specify only one of |required when not running interactively$/,
  // What gh writes after one: the usage, or the whole help in the shell of an agent.
  /^Usage: {2}gh |^ {2}gh (?:pr|issue|api) .*(?:\[flags\]|<endpoint> \[flags\])$/,
  // A flag of the usage, where a `tail` left its last lines alone.
  /^ {2}(?:-\w, | {4})--[a-z][\w-]*(?: \S+)? {2,}\S/,
  /^ {2}(?:Read the manual at https:\/\/cli\.github\.com|Learn about (?:exit codes|accessibility experiences) using `gh help )/,
  // A sign-in or a permission that is missing.
  /^Alternatively, populate the GH_TOKEN |^Try authenticating with: |^Authorize in your web browser: |^This API operation needs the /,
  // The shell found no program, or gh no file and no repository.
  /command not found(?:: \S+)?$/,
  /(?:^|[\s/])gh: No such file or directory$|no such file or directory: (?:\S*\/)?gh$/,
  /^(?:open|read) .+: (?:no such file or directory|is a directory|permission denied)$/,
  /^failed to run git: /,
  // Several items, or comments.
  /^failed to update \d+ issues?$|^no (?:comment was posted|review was submitted)$|^no comments found for current user$|^the (?:comment|pull request) was not changed$/,
];
// What `gh pr merge` adds to the sentence that refuses one.
const HINT =
  /^To have the pull request merged after all the requirements have been met, |^To use administrator privileges to immediately merge the pull request, |^Run the following to resolve the merge conflicts locally:$|^ {2}gh pr checkout \d+ && git fetch /;
// gh's warning of its token, which it writes after a command that did its work, and the lines after
// a warning's first: the `gh auth login` in them refuses nothing.
const WARNING = /^!|^ /;

/** Whether `line` is an error of gh, or of the shell in its place, that names no item. */
const isFailure = (line: string): boolean =>
  FAILURES.some((pattern) => pattern.test(line)) ||
  (!WARNING.test(line) && (SIGNED_OUT.test(line) || NO_REMOTE.test(line)));

/** The sentence of `line` about one item; null for a line that is none. */
function saidIn(line: string, ran: Place | null): Omit<Said, "late"> | null {
  const missing = NOT_FOUND.exec(line);
  if (missing !== null) {
    return { number: Number(missing[1]), place: null, verb: null, wrote: false };
  }
  for (const { pattern, verb, wrote } of SENTENCES) {
    const found = pattern.exec(line);
    if (found === null) continue;
    const { kind = "issue", path = "", number = "" } = found.groups ?? {};
    const place = placeOf(`https://${GITHUB_HOST}/${path}`, ran);
    if (place === null) return null;
    const group = kind.toLowerCase() === "issue" ? "issue" : "pr";
    return {
      number: Number(number),
      place,
      verb: verb === null ? null : `${group} ${verb}`,
      wrote,
    };
  }
  return null;
}

/** `output` read; `ran` is the repository the command ran in. */
export function printedIn(output: string, ran: Place | null): Printed {
  const lines: Address[] = [];
  const json: Address[] = [];
  const existing = new Set<string>();
  const said: Said[] = [];
  let refused = false;
  let upToDate = false;
  let noRequest = false;
  let viewed = false;
  let before = "";
  // The lines being read follow a refusal that names its item.
  let explained = false;
  // With colors forced gh wraps its icons in escape codes.
  const text = stripVTControlCharacters(output);
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const address = addressIn(line.replace(CREATED, ""), ran);
    const item = address === null ? saidIn(line, ran) : null;
    const hint = HINT.test(line);
    upToDate ||= UP_TO_DATE.test(line);
    noRequest ||= NO_REQUEST.test(line);
    // Read before the trim, which takes the tab of an author with no name.
    viewed ||= raw.startsWith(AUTHOR);
    if (address !== null) {
      if (EXISTS.test(before)) existing.add(addressKey(address));
      else {
        lines.push(address);
        json.push(address);
      }
    } else if (item !== null) said.push({ ...item, late: refused });
    else if (hint ? !explained : isFailure(line)) refused = true;
    for (const [, url = ""] of line.matchAll(ADDRESS_JSON)) {
      const held = addressIn(url, ran);
      if (held !== null) json.push(held);
    }
    explained = item?.wrote === false || (hint && explained);
    before = line;
  }
  return { lines, json, existing, said, refused, upToDate, noRequest, viewed };
}
