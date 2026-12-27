/**
 * `writesIn` of the GitHub module: what a shell command wrote on GitHub, from its text and its
 * output. The verbs, their flags and what each prints with no terminal are gh 2.107.0's
 * (cli/cli at tag v2.107.0, `pkg/cmd/pr/`, `pkg/cmd/issue/`, `pkg/cmd/api/`); the printed lines
 * have the shape of past sessions' outputs, every name and number replaced. A verb whose output is
 * empty here prints its sentence to a terminal alone.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { githubHost } from "../../../src/code-host/github/module.ts";
import type { Place } from "../../../src/code-host/seam.ts";
import { linear } from "../../support/linear-time.ts";

const host = githubHost();
const PLACE: Place = { host: "github.com", path: "acme/widgets" };

const URL = "https://github.com/acme/widgets";
const pull = (number: number, tail = "") => `${URL}/pull/${number}${tail}\n`;
const issue = (number: number, tail = "") => `${URL}/issues/${number}${tail}\n`;
const said = (words: string) => `✓ ${words} acme/widgets#11 (A title)\n`;
const json = (value: unknown) => `${JSON.stringify(value)}\n`;

/** Each write as `kind number did`, the repository before it when it is not `PLACE`'s own. */
function writes(command: string, output = "", failed = false, place: Place | null = PLACE) {
  return host.writesIn(command, output, failed, place).map((write) => {
    const elsewhere = write.place.path === PLACE.path ? "" : `${write.place.path} `;
    assert.equal(write.place.host, "github.com");
    return `${elsewhere}${write.kind} ${write.number} ${write.did}`;
  });
}

type Case = readonly [command: string, output: string, writes: string[]];

/** One for each verb that writes, as gh runs it with no terminal. */
const VERBS: readonly Case[] = [
  ['gh pr create --title "T" --body "B"', pull(21), ["change 21 opened"]],
  ["gh pr new --fill", pull(21), ["change 21 opened"]],
  ['gh pr edit 14 --add-label "bug"', pull(14), ["change 14 edited"]],
  ["gh pr comment 14 -b ok", pull(14, "#issuecomment-1001"), ["change 14 commented"]],
  ["gh pr comment 14 --delete-last --yes", "", ["change 14 edited"]],
  ["gh pr review 14 --approve", "", ["change 14 reviewed"]],
  ["gh pr review 14 -r -b 'Please fix 12'", "", ["change 14 reviewed"]],
  ["gh pr ready 14", said("Pull request"), ["change 14 made ready"]],
  ["gh pr ready 14 --undo", "", ["change 14 edited"]],
  ["gh pr close 14", said("Closed pull request"), ["change 14 closed"]],
  ["gh pr close 14 -c 'Not now'", "", ["change 14 commented", "change 14 closed"]],
  ["gh pr reopen 14", "", ["change 14 reopened"]],
  ["gh pr reopen 14 --comment=again", "", ["change 14 commented", "change 14 reopened"]],
  ["gh pr merge 14 --squash --delete-branch", "", ["change 14 merged"]],
  ["gh pr merge -sd 14", "", ["change 14 merged"]],
  ["gh pr merge 14 --auto -s", "", ["change 14 edited"]],
  ["gh pr merge 14 --disable-auto", "", ["change 14 edited"]],
  ["gh pr update-branch 14 --rebase", "✓ PR branch updated\n", ["change 14 edited"]],
  ["gh pr lock 14 -r spam", "", ["change 14 edited"]],
  ["gh pr unlock 14", "", ["change 14 edited"]],
  ["gh pr revert 14", pull(22), ["change 22 opened"]],
  ["gh issue create -t T -b B", issue(30), ["issue 30 opened"]],
  ["gh issue new --title T --body-file notes.md", issue(30), ["issue 30 opened"]],
  ["gh issue edit 11 --add-label bug", issue(11), ["issue 11 edited"]],
  [
    "gh issue edit 11 12 --add-label bug",
    issue(11) + issue(12),
    ["issue 11 edited", "issue 12 edited"],
  ],
  ["gh issue comment 11 --body Done", issue(11, "#issuecomment-1002"), ["issue 11 commented"]],
  ["gh issue comment 11 --edit-last -b x", issue(11, "#issuecomment-1002"), ["issue 11 commented"]],
  ["gh issue close 11", said("Closed issue"), ["issue 11 closed"]],
  [
    "gh issue close 11 --reason 'not planned' --comment x",
    "",
    ["issue 11 commented", "issue 11 closed"],
  ],
  ["gh issue reopen 11", said("Reopened issue"), ["issue 11 reopened"]],
  ["gh issue delete 11 --yes", "", ["issue 11 deleted"]],
  [
    "gh issue transfer 11 acme/gadgets",
    "https://github.com/acme/gadgets/issues/3\n",
    ["acme/gadgets issue 3 transferred"],
  ],
  ["gh issue lock 11", "", ["issue 11 edited"]],
  ["gh issue unlock 11", "", ["issue 11 edited"]],
  ["gh issue pin 11", said("Pinned issue"), ["issue 11 edited"]],
  ["gh issue unpin 11", "", ["issue 11 edited"]],
  [
    "gh issue develop 11 --name fix-it",
    "github.com/acme/widgets/tree/fix-it\n",
    ["issue 11 edited"],
  ],
];

/** `gh api` with a writing method on an issue or a pull request. */
const API: readonly Case[] = [
  [
    "gh api repos/acme/widgets/issues -f title=T -f body=B",
    json({
      url: "https://api.github.com/repos/acme/widgets/issues/30",
      html_url: issue(30).trim(),
    }),
    ["issue 30 opened"],
  ],
  [
    "gh api repos/{owner}/{repo}/pulls -f title=T -f head=b -f base=main --jq .html_url",
    pull(21),
    ["change 21 opened"],
  ],
  [
    "gh api repos/acme/widgets/issues/11/comments -f body=hi",
    json({ html_url: issue(11, "#issuecomment-1003").trim() }),
    ["issue 11 commented"],
  ],
  [
    // A pull request's conversation is commented through the issues' path: the address says it.
    "gh api repos/:owner/:repo/issues/14/comments -f body=hi",
    json({ html_url: pull(14, "#issuecomment-1004").trim() }),
    ["change 14 commented"],
  ],
  [
    "gh api -X PATCH repos/acme/widgets/issues/11 -f state=closed --silent",
    "",
    ["issue 11 closed"],
  ],
  ["gh api --method=patch /repos/acme/widgets/issues/11 -F state=open", "", ["issue 11 reopened"]],
  ["gh api -XPATCH repos/acme/widgets/issues/11 -f title=New", "", ["issue 11 edited"]],
  ["gh api repos/acme/widgets/issues/11/labels -f 'labels[]=bug'", "", ["issue 11 edited"]],
  ["gh api -X DELETE repos/acme/widgets/issues/11/labels/bug", "", ["issue 11 edited"]],
  ["gh api -X PUT repos/acme/widgets/issues/11/lock", "", ["issue 11 edited"]],
  [
    "gh api --method POST repos/acme/widgets/issues/11/reactions -f content=+1",
    "",
    ["issue 11 edited"],
  ],
  ["gh api -X PATCH repos/acme/widgets/pulls/14 -f state=closed", "", ["change 14 closed"]],
  [
    "gh api -X PUT repos/acme/widgets/pulls/14/merge -f merge_method=squash",
    "",
    ["change 14 merged"],
  ],
  ["gh api repos/acme/widgets/pulls/14/reviews -f event=APPROVE", "", ["change 14 reviewed"]],
  ["gh api repos/acme/widgets/pulls/14/comments --input c.json", "", ["change 14 commented"]],
  ["gh api repos/acme/widgets/pulls/14/comments/99/replies -f body=x", "", ["change 14 commented"]],
  [
    "gh api repos/acme/widgets/pulls/14/requested_reviewers -f 'reviewers[]=bob'",
    "",
    ["change 14 edited"],
  ],
  [
    "gh api -X PATCH repos/acme/widgets/issues/comments/1003 -f body=x",
    json({ html_url: issue(11, "#issuecomment-1003").trim() }),
    ["issue 11 commented"],
  ],
  [
    "gh api repos/acme/widgets/issues/$n/comments -f body=x",
    json({ html_url: issue(11, "#issuecomment-1005").trim() }),
    ["issue 11 commented"],
  ],
  [
    'R=acme/widgets; gh api "repos/$R/issues/11/comments" -f body=x',
    json({ html_url: issue(11, "#issuecomment-1006").trim() }),
    ["issue 11 commented"],
  ],
  [
    "gh api https://api.github.com/repos/acme/gadgets/issues/4/comments -f body=x",
    "",
    ["acme/gadgets issue 4 commented"],
  ],
];

for (const [command, output, expected] of [...VERBS, ...API]) {
  test(`a write: ${command}`, () => assert.deepEqual(writes(command, output), expected));
}

/** Commands that write nothing on an issue or a pull request of this host. */
const NONE: readonly (readonly [command: string, output?: string])[] = [
  ["gh pr view 14 --json url --jq .url", pull(14)],
  ["gh pr list --state open"],
  ["gh pr checkout 14"],
  ["gh pr diff 14"],
  ["gh issue view 11", issue(11)],
  ["gh issue status"],
  ["gh issue develop 11 --list"],
  ["gh issue create --web", ""],
  ["gh pr create -w"],
  ["gh pr comment 14 --web"],
  ['gh pr create --dry-run -t "T" -b "B"', pull(14)],
  ["gh issue close 11 --help"],
  ["gh repo create acme/new --private", `${URL}\n`],
  ["gh release create v1"],
  ["gh api repos/acme/widgets/issues/11"],
  ["gh api repos/acme/widgets/issues -X GET -f state=all", json([{ html_url: issue(3).trim() }])],
  ["gh api repos/acme/widgets/releases -f tag_name=v1"],
  ["gh api repos/acme/widgets/issues/comments/1003 -X DELETE"],
  ["gh api graphql -f query='mutation { closeIssue(input: {}) { clientMutationId } }'"],
  ["gh api --hostname git.example.com -X PATCH repos/acme/widgets/issues/11 -f state=closed"],
  ["GH_HOST=git.example.com gh issue close 11"],
  ["gh issue close 11 -R git.example.com/acme/widgets"],
  ["gh issue close https://git.example.com/acme/widgets/issues/11"],
  // A text that only mentions gh.
  ["grep -rn 'gh issue close 11' docs/"],
  ['echo "gh pr merge 14"'],
  ['git commit -m "gh issue close 11"'],
  ["git commit -F - <<'EOF'\ngh issue close 11\nEOF"],
  ["cat > notes.md <<EOF\n\ngh pr merge 14\nEOF"],
  ["ls # && gh issue close 11"],
  ["printf '%s' 'x; gh issue delete 11 --yes'"],
  // gh says it did nothing.
  ["gh issue close 11", "! Issue acme/widgets#11 (A title) is already closed\n"],
  ["gh issue reopen 11", "! Issue acme/widgets#11 (A title) is already open\n"],
  ["gh pr close 11 -c done", "! Pull request acme/widgets#11 (A title) is already closed\n"],
  ["gh pr reopen 11", "! Pull request acme/widgets#11 (A title) is already open\n"],
  ["gh pr ready 11", '! Pull request acme/widgets#11 is already "ready for review"\n'],
  ["gh pr merge 11", "! Pull request acme/widgets#11 was already merged\n"],
  // No number and no address: nothing says which item.
  ["gh pr merge --squash"],
  ["gh pr ready"],
  ["gh pr close feature-branch"],
  // gh takes a number or an address of an issue, so this one was never closed.
  ["gh issue close feature-branch", said("Closed issue")],
  ['gh issue close "$n"'],
  ["for n in 1 2; do gh issue close $n; done"],
  // The `#` begins a comment, so gh got no number.
  ["gh issue close #11"],
  ['gh issue close 11 -R "$REPO"'],
];

for (const [command, output = ""] of NONE) {
  test(`no write: ${JSON.stringify(command)}`, () => assert.deepEqual(writes(command, output), []));
}

test("the repository is the one the command names, else the one it ran in", () => {
  const away = ["acme/gadgets issue 11 closed"];
  for (const command of [
    "gh issue close 11 -R acme/gadgets",
    "gh issue close 11 -Racme/gadgets",
    "gh issue close 11 -R=acme/gadgets",
    "gh issue close 11 --repo acme/gadgets",
    "gh issue close 11 --repo=github.com/acme/gadgets",
    "gh issue -R acme/gadgets close 11",
    "gh -R acme/gadgets issue close 11",
    "gh --repo=acme/gadgets issue close 11",
    "gh issue close 11 -R https://github.com/acme/gadgets",
    "GH_REPO=acme/gadgets gh issue close 11",
    "env GH_REPO=acme/gadgets gh issue close 11",
    "export GH_REPO=acme/gadgets; gh issue close 11",
    "gh issue close https://github.com/acme/gadgets/issues/11",
    // The URL's repository wins over `--repo`.
    "gh issue close https://github.com/acme/gadgets/issues/11 -R acme/other",
  ]) {
    assert.deepEqual(writes(command), away, command);
  }
  // An assignment with no `export` and no command is not in gh's environment.
  assert.deepEqual(writes("GH_REPO=acme/gadgets; gh issue close 11"), ["issue 11 closed"]);
  // An owner and name that differ in case are the same repository: `PLACE` itself is answered.
  assert.deepEqual(writes("gh issue close 11 -R ACME/Widgets"), ["issue 11 closed"]);
  assert.deepEqual(writes("gh issue close #11", "", false, null), []);
  assert.deepEqual(writes("gh issue close '#11'"), ["issue 11 closed"]);
  assert.deepEqual(writes("gh issue close 11", "", false, null), []);
  assert.deepEqual(writes("gh issue close 11 -R acme/widgets", "", false, null), [
    "issue 11 closed",
  ]);
  assert.deepEqual(writes("gh issue create -t T -b B", issue(30), false, null), [
    "issue 30 opened",
  ]);
});

test("a URL argument says the kind, and its tail is no part of it", () => {
  assert.deepEqual(writes(`gh pr merge ${URL}/pull/14/files`), ["change 14 merged"]);
  assert.deepEqual(writes(`gh issue close ${URL}/pull/14`), ["change 14 closed"]);
});

test("the address gh printed places a write whose repository it chose itself", () => {
  // A fork's clone: gh resolves the parent repository, which the command does not name.
  const parent = "https://github.com/upstream/widgets";
  assert.deepEqual(writes("gh pr comment 14 -b x", `${parent}/pull/14#issuecomment-1\n`), [
    "upstream/widgets change 14 commented",
  ]);
  assert.deepEqual(writes("gh pr create --fill", `${parent}/pull/9\n`), [
    "upstream/widgets change 9 opened",
  ]);
  assert.deepEqual(writes("gh issue comment 14 -b x", pull(14, "#issuecomment-1")), [
    "change 14 commented",
  ]);
});

test("of a command that failed only a printed address counts", () => {
  const failed = (command: string, output: string) => writes(command, output, true);
  assert.deepEqual(failed("gh issue create -t T -b B && npm test", `${issue(30)}1 test failed\n`), [
    "issue 30 opened",
  ]);
  assert.deepEqual(failed("gh pr comment 14 -b x && false", pull(14, "#issuecomment-5")), [
    "change 14 commented",
  ]);
  assert.deepEqual(failed("gh issue edit 11 12 -t x", issue(12)), ["issue 12 edited"]);
  // gh's own sentence says it was done.
  assert.deepEqual(failed("gh issue close 11 && npm test", said("Closed issue")), [
    "issue 11 closed",
  ]);
  assert.deepEqual(failed("gh pr merge 14 && npm test", ""), []);
  assert.deepEqual(failed("gh issue comment 11 -b x", "GraphQL: Could not resolve\n"), []);
  assert.deepEqual(
    failed("gh api repos/acme/widgets/issues/11/comments -f body=x", '{"message":"Not Found"}\n'),
    [],
  );
  // gh says a request is there already, with its address: this command opened none.
  const exists = `a pull request for branch "feat" into branch "main" already exists:\n${pull(14)}`;
  assert.deepEqual(failed("gh pr create --fill", exists), []);
});

test("a chain records each write once, and an address goes to the command it is of", () => {
  assert.deepEqual(
    writes(
      "gh issue create -t T -b B && gh issue comment 11 -b x && gh issue view 12 --json url -q .url",
      issue(30) + issue(11, "#issuecomment-7") + issue(12),
    ),
    ["issue 30 opened", "issue 11 commented"],
  );
  assert.deepEqual(
    writes("gh issue create -t a -b x; gh issue edit 11 -t y", issue(30) + issue(11)),
    ["issue 30 opened", "issue 11 edited"],
  );
  assert.deepEqual(
    writes('for t in a b; do gh issue create -t "$t" -b x; done', issue(30) + issue(31)),
    ["issue 30 opened", "issue 31 opened"],
  );
  assert.deepEqual(writes("gh issue close 11; gh issue close 11", ""), ["issue 11 closed"]);
  assert.deepEqual(writes("git push -u origin x 2>&1 | tail -3 && gh pr create --fill", pull(21)), [
    "change 21 opened",
  ]);
  // What `git push` prints is no address of an item.
  assert.deepEqual(
    writes("git push && gh pr create --fill", `remote:      ${URL}/pull/new/x\n${pull(21)}`),
    ["change 21 opened"],
  );
});

test("a command that only reads an item does not hide the comment made on it", () => {
  assert.deepEqual(
    writes("gh pr view 14 --json title && gh pr comment -b x", pull(14, "#issuecomment-3")),
    ["change 14 commented"],
  );
});

test("a title that reads as gh's refusal is no refusal", () => {
  const output = "✓ Closed issue acme/widgets#11 (Issue acme/widgets#11 is already closed)\n";
  assert.deepEqual(writes("gh issue close 11", output), ["issue 11 closed"]);
});

test("an address within a line of text is no address gh printed", () => {
  const output = `See ${pull(3)}    ${pull(4)}url:\t${pull(5)}`;
  assert.deepEqual(writes("gh pr create --fill", output), []);
});

test("a command's selector may be a branch, or nothing: the printed address names the item", () => {
  assert.deepEqual(writes("gh pr comment -b x", pull(14, "#issuecomment-2")), [
    "change 14 commented",
  ]);
  assert.deepEqual(writes("gh pr edit feature-branch -t x", pull(14)), ["change 14 edited"]);
});

test("gh is found behind what runs it", () => {
  for (const command of [
    "cd /tmp/x && gh issue close 11",
    "if true; then gh issue close 11; fi",
    "true && { gh issue close 11; }",
    "! gh issue close 11",
    "time gh issue close 11",
    "command gh issue close 11",
    "nohup gh issue close 11 &",
    "timeout -k 10 60 gh issue close 11",
    "env -u GH_TOKEN gh issue close 11",
    "rtk gh issue close 11",
    "rtk proxy gh issue close 11",
    "/opt/homebrew/bin/gh issue close 11",
    "out=$(gh issue close 11 2>&1)",
    'echo "$(gh issue close 11)"',
    "FOO=1 gh issue close 11",
    "gh issue close 11 -c \"$(cat <<'EOF'\nSee `gh pr merge 9`, not run.\nEOF\n)\"",
  ]) {
    const found = writes(command).filter((write) => write !== "issue 11 commented");
    assert.deepEqual(found, ["issue 11 closed"], command);
  }
});

test("a command of any size and any bytes is read", () => {
  assert.deepEqual(writes(""), []);
  assert.deepEqual(writes("gh"), []);
  assert.deepEqual(writes("gh issue"), []);
  assert.deepEqual(writes("gh issue close"), []);
  assert.deepEqual(writes("gh issue close 0"), []);
  assert.deepEqual(writes("gh issue close 99999999999999999999"), []);
  assert.deepEqual(writes("gh issue constructor 1; gh toString close 1; gh api"), []);
  const body = "é 中 😀 ".repeat(100_000);
  assert.deepEqual(writes(`gh issue comment 11 -b '${body}'`, "x\n".repeat(100_000)), [
    "issue 11 commented",
  ]);
});

/** What gh says of pull request or issue `number` of `repository`, after its icon. */
const item = (icon: string, words: string, rest = "", number = 14, repository = "acme/widgets") =>
  `${icon} ${words} ${repository}#${number}${rest}\n`;

/** A write gh refused, its exit code hidden by a pipe or a later command. */
const REFUSED: readonly Case[] = [
  [
    "gh pr merge 14 --squash 2>&1 | tail -3",
    item("X", "Pull request", " is not mergeable: the base branch policy prohibits the merge."),
    [],
  ],
  [
    "gh pr merge 14 --squash 2>&1 | tail -3; gh pr view 14 --json state -q .state",
    "GraphQL: Head branch was modified. Review and try the merge again. (mergePullRequest)\nOPEN\n",
    [],
  ],
  [
    "gh pr close 14 -c done 2>&1 | tail -1",
    item("X", "Pull request", " (A title) can't be closed because it was already merged"),
    [],
  ],
  [
    "gh pr reopen 14 2>&1 | tail -1",
    item("X", "Pull request", " (A title) can't be reopened because it was already merged"),
    [],
  ],
  [
    "gh pr ready 14 2>&1 | tail -1",
    item(
      "X",
      "Pull request",
      ' is closed. Only draft pull requests can be marked as "ready for review"',
    ),
    [],
  ],
  [
    "gh issue lock 14 2>&1 | tail -1",
    "X Issue acme/widgets#14 not found, but found Pull request acme/widgets#14.  Use `gh pr lock 14` instead\n",
    [],
  ],
  [
    "gh issue close 11 2>&1 | tail -1",
    "GraphQL: Could not resolve to an issue or pull request with the number of 11. (repository.issue)\n",
    [],
  ],
  [
    "gh api -X PATCH repos/acme/widgets/issues/11 -f state=closed 2>&1 | tail -1",
    "gh: Not Found (HTTP 404)\n",
    [],
  ],
  ["gh api -X PUT repos/acme/widgets/pulls/14/merge | cat", "gh: HTTP 502\n", []],
  [
    "gh pr edit 14 -t x 2>&1 | tail -1",
    "HTTP 502: Bad Gateway (https://api.github.com/graphql)\n",
    [],
  ],
  [
    "gh pr review 14 --approve 2>&1 | tail -1",
    "failed to create review: GraphQL: Can not approve your own pull request (addPullRequestReview)\n",
    [],
  ],
  ["gh pr update-branch 14 | cat", "X Cannot update PR branch due to conflicts\n", []],
  [
    "gh issue edit 11 12 -t x 2>&1 | tail -3",
    `${issue(12)}failed to update ${issue(11).trim()}: GraphQL: Resource not accessible (updateIssue)\nfailed to update 1 issue\n`,
    ["issue 12 edited"],
  ],
  // A refusal that names a number is of that item alone.
  [
    "gh pr merge 14 | cat; gh pr merge 15 | cat",
    item("X", "Pull request", " is not mergeable: the merge commit cannot be cleanly created."),
    ["change 15 merged"],
  ],
  [
    "gh pr merge 14 -s | cat; gh pr view 999",
    "GraphQL: Could not resolve to a PullRequest with the number of 999. (repository.pullRequest)\n",
    ["change 14 merged"],
  ],
  // What follows a merge that succeeded refuses nothing.
  [
    "gh pr merge 14 -s -d 2>&1 | tail -3",
    "failed to delete local branch fix-it: error: cannot delete branch 'fix-it' used by worktree\n",
    ["change 14 merged"],
  ],
  [
    "gh pr merge 14 -s -d 2>&1 | tail -3",
    "failed to delete remote branch fix-it: HTTP 422: Reference is protected (https://api.github.com/x)\n",
    ["change 14 merged"],
  ],
  // A warning before a merge that happens.
  [
    "gh pr merge 14 -s",
    item("!", "Pull request", " (Say it is already merged) has diverged from local branch"),
    ["change 14 merged"],
  ],
  // With colours forced.
  [
    "gh pr merge 14 | cat",
    "\u001b[0;31mX\u001b[0m Pull request acme/widgets#14 is not mergeable: it has conflicts.\n",
    [],
  ],
];

test("a write gh refused is not recorded when the exit code is hidden", () => {
  for (const [command, output, expected] of REFUSED) {
    assert.deepEqual(writes(command, output), expected, `${command}\n${output}`);
  }
});

/** What gh prints of a write it did not make that names no item, each alone as a `tail` or a `head` leaves it. */
const HINTS = [
  "To have the pull request merged after all the requirements have been met, add the `--auto` flag.\n",
  "To use administrator privileges to immediately merge the pull request, add the `--admin` flag.\n",
];
const UNNAMED_REFUSALS: readonly string[] = [
  ...HINTS,
  "Run the following to resolve the merge conflicts locally:\n  gh pr checkout 14 && git fetch origin main && git merge origin/main\n",
  "  gh pr checkout 14 && git fetch origin main && git merge origin/main\n",
  // The usage of a person's shell, and the help an agent's gets in its place.
  "--merge, --rebase, or --squash required when not running interactively\n",
  "\nUsage:  gh pr merge [<number> | <url> | <branch>] [flags]\n",
  "  Learn about exit codes using `gh help exit-codes`\n  Learn about accessibility experiences using `gh help accessibility`\n\n",
  "\nUSAGE\n  gh pr merge [<number> | <url> | <branch>] [flags]\n",
  "unknown flag: --sqash\n",
  "unknown shorthand flag: 'Z' in -Z\n",
  "flag needs an argument: --subject\n",
  "bad flag syntax: --=x\n",
  'invalid argument "x" for "-d, --delete-branch" flag: strconv.ParseBool: parsing "x": invalid syntax\n',
  'unknown command "mergee" for "gh pr"\n',
  "accepts at most 1 arg(s), received 2\n",
  "accepts 1 arg(s), received 0\n",
  "argument required when using the --repo flag\n",
  // No connection, and one that dropped.
  "error connecting to api.github.com\n",
  "check your internet connection or https://githubstatus.com\n",
  'Post "https://api.github.com/graphql": net/http: TLS handshake timeout\n',
  'API call failed: Post "https://api.github.com/graphql": EOF\n',
  'Patch "https://api.github.com/repos/acme/widgets/issues/14": dial tcp: connection refused\n',
  "EOF\n",
  "unexpected EOF\n",
  // No sign-in, or one GitHub refused.
  "To get started with GitHub CLI, please run:  gh auth login\n",
  "Alternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.\n",
  "Try authenticating with:  gh auth refresh -h github.com\n",
  "Authorize in your web browser:  https://github.com/orgs/acme/sso?authorization_request=x\n",
  'This API operation needs the "project" scope. To request it, run:  gh auth refresh -h github.com -s project\n',
  // No gh, no file, no repository.
  "zsh:1: command not found: gh\n",
  "(eval):1: command not found: timeout\n",
  "bash: line 1: gh: command not found\n",
  "env: gh: No such file or directory\n",
  "zsh:1: no such file or directory: /opt/x/gh\n",
  "open b.md: no such file or directory\n",
  "read .: is a directory\n",
  "failed to run git: fatal: not a git repository (or any of the parent directories): .git\n",
  "no git remotes found\n",
  "'nope' not found\n",
  "could not add label: 'nope' not found\n",
  "failed to update 1 issue\n",
  "no comments found for current user\n",
  "issue acme/widgets#14 is a pull request and cannot be deleted\n",
];

test("an error of gh that names no item refuses the write, whichever line of it is kept", () => {
  for (const output of UNNAMED_REFUSALS) {
    assert.deepEqual(writes("gh pr merge 14 --squash 2>&1 | tail -3", output), [], output);
    // What gh confirmed stands.
    const confirmed = said("Closed issue") + output;
    assert.deepEqual(
      writes("gh issue close 11; gh pr merge 14 -s 2>&1 | tail -3", confirmed),
      ["issue 11 closed"],
      output,
    );
  }
});

test("what `gh api` answers is refused by the line gh ends it with", () => {
  const body = (message: string, status: string) =>
    JSON.stringify({ message, documentation_url: "https://docs.github.com/rest", status });
  for (const output of [
    `${body("merge conflict between base and head", "422")}gh: merge conflict between base and head (HTTP 422)\n`,
    `${body("Pull Request is not mergeable", "405")}gh: Pull Request is not mergeable (HTTP 405)\n`,
    "<html></html>gh: HTTP 502\n",
    '{"data":null,"errors":[{"message":"No"}]}gh: No\n',
    'gh: This API operation needs the "repo" scope. To request it, run:  gh auth refresh -h github.com -s repo\n',
  ]) {
    assert.deepEqual(
      writes("gh api -X PUT repos/acme/widgets/pulls/14/merge 2>&1 | tail -3", output),
      [],
      output,
    );
  }
});

test("a line that is none of gh's errors refuses nothing", () => {
  for (const output of [
    // gh warns of its token after a write it made.
    "! gh could not refresh the token. Run `gh auth login -h github.com` to sign in again.\n",
    "! Refused\n  run `gh auth login` again\n",
    "cat: b.md: No such file or directory\n",
    "Usage: tool [flags]\n",
    "The flag --auto is an unknown flag: see the page\n",
  ]) {
    assert.deepEqual(writes("gh pr merge 14 -s 2>&1 | cat", output), ["change 14 merged"], output);
  }
});

test("the hints after a refusal that names its item are of that item alone", () => {
  const refusal = item("X", "Pull request", " is not mergeable: the merge commit cannot be made.");
  const command = "gh pr merge 14 -s 2>&1 | cat; gh pr merge 15 -s 2>&1 | cat";
  assert.deepEqual(writes(command, refusal + HINTS.join("")), ["change 15 merged"]);
  assert.deepEqual(writes(command, `${refusal}done\n${HINTS[1]}`), []);
});

test("a write gh refused leaves the one that took its place", () => {
  assert.deepEqual(
    writes(
      "gh issue close 11 --comment-file c.md 2>&1 || gh issue comment 11 --body-file c.md",
      `unknown flag: --comment-file\n\nUsage:  gh issue close {<number> | <url>} [flags]\n\n${issue(11, "#issuecomment-1")}`,
    ),
    ["issue 11 commented"],
  );
});

test("each command says one thing of its item, in the order they ran", () => {
  const merged = item("✓", "Squashed and merged pull request", " (A title)");
  const refusal = item("X", "Pull request", " is not mergeable: it has conflicts.");
  // A log of an older run, after the refusal.
  assert.deepEqual(writes("gh pr merge 14 -s 2>&1 | tail; cat old.log", refusal + merged), []);
  assert.deepEqual(
    writes("gh pr merge 14 -s 2>&1 | tail; cat old.log", refusal + refusal + merged),
    [],
  );
  assert.deepEqual(writes("gh pr merge 14 -s; gh pr merge 14 -s --admin", refusal + merged), [
    "change 14 merged",
  ]);
  // A sentence of another verb says nothing of this one.
  assert.deepEqual(writes("gh issue reopen 11; cat old.log", said("Closed issue")), [
    "issue 11 reopened",
  ]);
});

test("a sentence after an error of the only command that can have made it is another program's", () => {
  const closed = said("Closed issue");
  const flag = "unknown flag: --raeson\n";
  for (const command of [
    "gh issue close 11 --raeson x 2>&1 | tail -1; cat log",
    "cd x && gh issue close 11 --raeson x 2>&1 | tail -1; cat log",
    "gh issue close $n --raeson x 2>&1 | tail -1; cat log",
    "echo start; gh issue close 11 --raeson x 2>&1 | tail -1; cat log",
  ]) {
    assert.deepEqual(writes(command, flag + closed), [], command);
  }
  for (const command of [
    // The error may be of what ran before, or of the first of two tries.
    "gh pr ready 14 --raeson x; gh issue close 11",
    "deploy --raeson x; gh issue close 11",
    "gh issue close 11 --raeson x || gh issue close 11",
    "gh issue close $n --raeson x || gh issue close $n",
    "for n in 10 11; do gh issue close $n; done",
  ]) {
    assert.deepEqual(writes(command, flag + closed), ["issue 11 closed"], command);
  }
});

test("a refusal or an 'already' sentence is of its own verb and repository alone", () => {
  const already = item("!", "Pull request", ' is already "ready for review"');
  assert.deepEqual(writes("gh pr ready 14; gh pr merge 14 -s", already), ["change 14 merged"]);
  const closed = item("!", "Issue", " (A title) is already closed", 11);
  assert.deepEqual(writes("gh issue close 11; gh issue edit 11 -t x", closed), ["issue 11 edited"]);
  assert.deepEqual(writes("gh issue close 11; gh issue close 11 -R acme/gadgets", closed), [
    "acme/gadgets issue 11 closed",
  ]);
  // Closed here by the command before: gh's success stands.
  assert.deepEqual(
    writes(
      "gh issue close 11; gh issue close 11",
      item("✓", "Closed issue", " (A title)", 11) + closed,
    ),
    ["issue 11 closed"],
  );
});

test("converting to a draft and marking ready have sentences of their own", () => {
  const drafted = item("✓", "Pull request", ' is converted to "draft"');
  const refusal = "GraphQL: Pull request is not mergeable (markPullRequestReadyForReview)\n";
  assert.deepEqual(writes("gh pr ready 14 --undo; gh pr ready 14 | cat", drafted + refusal), [
    "change 14 edited",
  ]);
  const already = item("!", "Pull request", ' is already "in draft"');
  assert.deepEqual(writes("gh pr ready 14 --undo; gh pr ready 14", already), [
    "change 14 made ready",
  ]);
});

test("gh's sentence says which repository it wrote in", () => {
  const away = item("✓", "Closed issue", " (A title)", 5, "acme/gadgets");
  assert.deepEqual(writes("cd ../gadgets && gh issue close 5", away), [
    "acme/gadgets issue 5 closed",
  ]);
  assert.deepEqual(writes('gh issue close 5 -R "$REPO"', away), ["acme/gadgets issue 5 closed"]);
  assert.deepEqual(writes("gh issue close 5", away, false, null), ["acme/gadgets issue 5 closed"]);
  // Of the two commands, each has the sentence of its repository.
  assert.deepEqual(
    writes(
      "gh issue close 5; cd ../gadgets && gh issue close 5",
      item("✓", "Closed issue", " (A title)", 5) + away,
    ),
    ["issue 5 closed", "acme/gadgets issue 5 closed"],
  );
  assert.deepEqual(
    writes(
      "cd ../gadgets && gh pr ready 5",
      item("✓", "Pull request", ' is marked as "ready for review"', 5, "acme/gadgets"),
    ),
    ["acme/gadgets change 5 made ready"],
  );
  assert.deepEqual(
    writes(
      "cd ../gadgets && gh pr merge 5 -s",
      item("!", "Pull request", " was already merged", 5, "acme/gadgets"),
    ),
    [],
  );
});

test("another program's sentence of another repository is not believed", () => {
  const own = item("✓", "Closed issue", " (A title)", 5);
  const away = item("✓", "Closed issue", " (A title)", 5, "acme/gadgets");
  assert.deepEqual(writes("gh issue close 5; cat closed.log", own + away), ["issue 5 closed"]);
  assert.deepEqual(writes("cat closed.log; gh issue close 5", away + own), ["issue 5 closed"]);
  assert.deepEqual(writes("cd src && gh issue close 5; cat closed.log", own + away), [
    "issue 5 closed",
  ]);
  assert.deepEqual(writes("cd src; cat closed.log; gh issue close 5", away + own), [
    "issue 5 closed",
  ]);
  // Nothing tells this from a fork under another name, whose parent the sentence would name.
  assert.deepEqual(writes("gh issue close 5 >/dev/null 2>&1; node test.mjs", away), []);
  assert.deepEqual(writes("pushd ../gadgets; gh issue close 5; popd", away), [
    "acme/gadgets issue 5 closed",
  ]);
  // A variable names the repository of one of the two.
  assert.deepEqual(writes('gh issue close 5; gh issue close 5 -R "$REPO"', own + away), [
    "issue 5 closed",
    "acme/gadgets issue 5 closed",
  ]);
  // The clone of a fork: gh works on the parent, which bears the same name, so neither is sure.
  const parent = item("✓", "Closed issue", " (A title)", 5, "upstream/widgets");
  assert.deepEqual(writes("gh issue close 5", parent), []);
  // A fork under another name: the only sentence names another repository all the same.
  const renamed = item("✓", "Closed pull request", " (A title)", 5, "upstream/gears");
  assert.deepEqual(writes("gh pr close 5", renamed), []);
  // A refusal is not believed to be of the caller's repository, nor does it leave the write sure.
  const refusal = item("X", "Pull request", " is not mergeable: conflicts.", 5, "acme/gadgets");
  assert.deepEqual(writes("gh pr merge 5 -s 2>&1 | tail -3", refusal), []);
});

// M1 to M3 of the review of 2026-12-27: gh's words for a write that did not happen.
test("a command with no number outside a loop has one sentence of its verb", () => {
  const closed = (number: number) => item("✓", "Closed pull request", " (A title)", number);
  // A log printed after it holds the sentences of others.
  assert.deepEqual(writes("gh pr close fix-it; cat old.log", closed(14) + closed(9)), [
    "change 14 closed",
  ]);
  // Two commands have one each.
  assert.deepEqual(writes("gh pr close a; gh pr close b", closed(14) + closed(15)), [
    "change 14 closed",
    "change 15 closed",
  ]);
  // In a loop it runs once for each.
  for (const loop of [
    'for b in a c; do gh pr close "$b"; done',
    "while read -r b; do\n  gh pr close $b\ndone < names",
    'until false; do if true; then gh pr close "$b"; fi; done',
  ]) {
    assert.deepEqual(writes(loop, closed(14) + closed(15)), [
      "change 14 closed",
      "change 15 closed",
    ]);
  }
  // What comes after the loop is not in it.
  assert.deepEqual(writes("for x in 1; do ls; done; gh pr close fix-it", closed(14) + closed(9)), [
    "change 14 closed",
  ]);
});

const REFUSAL =
  "GraphQL: Auto merge is not allowed for this repository (enablePullRequestAutoMerge)\n";
const NOT_FOUND = 'no pull requests found for branch "feat"\n';
/** Which address a command that names no number takes, by the programs that share its line. */
const UNNUMBERED: readonly (readonly [
  group: string,
  lines: readonly (readonly [
    command: string,
    output: string,
    writes: readonly string[],
    failed?: true,
  ])[],
])[] = [
  [
    "a line where no other program can have printed the address",
    [
      ["gh pr create --fill", pull(21), ["change 21 opened"]],
      [
        "gh issue create -t a; gh issue create -t b",
        issue(30) + issue(31) + issue(9),
        ["issue 30 opened", "issue 31 opened"],
      ],
      [
        "gh pr create -t T --body \"$(cat <<'EOF'\nWhat it does\nEOF\n)\"; gh pr merge --auto",
        pull(21) + REFUSAL,
        ["change 21 opened"],
      ],
      [
        "cat > b.md <<'EOF'\nx\nEOF\ngh pr create -F b.md 2>&1 | tail -3; gh pr merge --auto",
        pull(21) + REFUSAL,
        ["change 21 opened"],
      ],
      [
        "git add -A && git commit -qm x && git push -u origin x; gh pr create --fill; gh pr merge --auto",
        pull(21) + REFUSAL,
        ["change 21 opened"],
      ],
      [
        'cd x; mkdir -p y; echo "--- $x"; echo; gh pr create --fill; sleep 5; gh pr merge --auto; echo "exit $?"',
        `--- 1\n\n${pull(21)}${REFUSAL}exit 1\n`,
        ["change 21 opened"],
      ],
      ["gh issue create -t a; gh issue create -t b", issue(30), ["issue 30 opened"], true],
      [
        "gh issue create -t a; gh issue create -t b --label nope",
        `${issue(30)}could not add label: 'nope' not found\n`,
        ["issue 30 opened"],
      ],
    ],
  ],
  [
    "a line where the command stands before the others",
    [
      ["gh pr create --fill; ls; npm test", pull(21), ["change 21 opened"]],
      ["gh pr create --fill && cat notes.md", pull(21) + pull(9), ["change 21 opened"]],
      ["git push && gh pr create --fill && npm test", pull(21), ["change 21 opened"], true],
      [
        "git push && gh pr create --fill && npm test",
        pull(21) + pull(9),
        ["change 21 opened"],
        true,
      ],
      [
        "gh issue create -t a; gh issue create -t b; cat notes.md",
        issue(30) + issue(31) + issue(9),
        ["issue 30 opened", "issue 31 opened"],
      ],
      [
        "gh issue create -t a; cat notes.md; gh issue create -t b",
        issue(30) + issue(9) + issue(31),
        ["issue 30 opened"],
      ],
      ['url=$(gh pr create --fill); echo "$url"', pull(21), ["change 21 opened"]],
      ["gh pr create --fill > url.txt; cat url.txt", pull(21), ["change 21 opened"]],
      [
        "gh pr create --fill && gh pr edit -l x && npm test",
        pull(21) + pull(21),
        ["change 21 opened", "change 21 edited"],
      ],
    ],
  ],
  [
    "a line where another program stands before it",
    [
      ["npm test && gh pr create --fill", pull(21), ["change 21 opened"]],
      ["cat notes.md; gh issue create -t T -b B", issue(9) + issue(30), []],
      ["cat a.md b.md; gh issue create -t T -b B", issue(9) + issue(8) + issue(30), []],
      ['echo "$url"; gh issue create -t T -b B', issue(9) + issue(30), []],
      [`echo ${issue(9).trim()}; gh issue create -t T -b B`, issue(9) + issue(30), []],
      ["printf '%s\\n' \"$url\"; gh issue create -t T -b B", issue(9) + issue(30), []],
      ["git log --format=%b; gh issue create -t T -b B", issue(9) + issue(30), []],
      ["git -C x log --format=%b; gh issue create -t T -b B", issue(9) + issue(30), []],
      ["$TOOL run; gh issue create -t T -b B", issue(9) + issue(30), []],
      ["cat notes.md | grep issues; gh issue create -t T -b B", issue(9) + issue(30), []],
      ['cat notes.md | grep "$(cat word)"; gh issue create -t T -b B', issue(9) + issue(30), []],
      ["cat notes.md; gh issue create -t a; gh issue create -t b", issue(9), []],
      // The same item twice is one, whoever printed it.
      ["cat notes.md; gh pr edit -t x", pull(14) + pull(14), ["change 14 edited"]],
      // An address it cannot have printed says nothing of it.
      ["cat notes.md; gh issue create -t T -b B", pull(9) + issue(30), ["issue 30 opened"]],
    ],
  ],
  [
    "a refusal of gh",
    [
      ["gh pr create --fill; cat notes.md", `${REFUSAL}${pull(9)}`, []],
      ["cat notes.md; gh pr create --fill", `${pull(9)}${REFUSAL}`, []],
      ["gh pr edit -t T || gh pr create --fill", NOT_FOUND + pull(21), []],
      ["gh pr edit -t T 2>/dev/null || gh pr create --fill", pull(21), []],
      ["gh pr edit -t T 2>/dev/null || gh pr create --fill; cat notes.md", pull(21) + pull(9), []],
      [
        "gh pr edit -t T 2>/dev/null || gh pr create --fill; gh pr view --json url -q .url",
        pull(21) + pull(21),
        [],
      ],
      // Two commands of one effect: whichever printed it, it says the same.
      [
        "gh pr new --fill || gh pr create --fill",
        `unknown flag: --x\n${pull(21)}`,
        ["change 21 opened"],
      ],
      ["gh pr create --fill && gh pr edit -l nope", `${pull(21)}'nope' not found\n`, []],
      // What goes to a file no program shows stands for nothing.
      ["gh pr create --fill && gh pr edit -l x >/dev/null", pull(21), ["change 21 opened"]],
    ],
  ],
  [
    "a loop",
    [
      [
        "for t in a b; do gh issue create -t $t -b B; done",
        issue(30) + issue(31),
        ["issue 30 opened", "issue 31 opened"],
      ],
      [
        'cat titles | while read -r t; do echo "- $t"; gh issue create -t "$t" -b "$(cat b.md)" 2>&1 | tail -1; sleep 1; done; echo done',
        `- a\n${issue(30)}- b\n${issue(31)}done\n`,
        ["issue 30 opened", "issue 31 opened"],
      ],
      [
        "for t in a b; do gh issue create -t $t; done; cat notes.md",
        issue(30) + issue(31) + issue(9),
        ["issue 30 opened"],
      ],
      [
        "for t in a b; do gh issue create -t $t; done; gh issue list --json url -q '.[].url'",
        issue(30) + issue(31) + issue(9),
        ["issue 30 opened"],
      ],
      ["for t in a b; do cat $t; gh issue create -t $t; done", issue(9) + issue(30), []],
      ["cat notes.md; for t in a b; do gh issue create -t $t; done", issue(9) + issue(30), []],
      [
        "gh issue create -t x; for n in 1 2; do gh issue edit $n -l y; done",
        issue(30) + issue(11) + issue(12),
        ["issue 30 opened", "issue 11 edited", "issue 12 edited"],
      ],
      [
        "for n in 1 2; do gh issue edit $n -l y; done; gh issue create -t x",
        issue(11) + issue(12) + issue(30),
        ["issue 11 edited", "issue 12 edited", "issue 30 opened"],
      ],
      [
        "gh issue create -t x; for n in 1 2; do gh issue edit $n -l y; done",
        REFUSAL + issue(11) + issue(12),
        [],
      ],
      [
        "for n in 1 2; do gh issue edit $n -l y; done; for t in a b; do gh issue create -t $t; done",
        issue(11) + issue(12) + issue(30),
        [],
      ],
    ],
  ],
  [
    "one command on several items",
    [
      ["gh issue edit 12 13 -l x", issue(12) + issue(13), ["issue 12 edited", "issue 13 edited"]],
      ["gh issue edit $A $B -l x", issue(12) + issue(13), ["issue 12 edited", "issue 13 edited"]],
      ["gh issue edit $LIST -l x", issue(12) + issue(13), ["issue 12 edited", "issue 13 edited"]],
      ["gh issue edit 12 $B -l x", issue(12) + issue(13), ["issue 12 edited", "issue 13 edited"]],
      [
        "gh issue create -t x; gh issue edit $n -l y",
        issue(30) + issue(12),
        ["issue 30 opened", "issue 12 edited"],
      ],
      ["cat notes.md; gh issue edit $A $B -l x", issue(9) + issue(12) + issue(13), []],
      ['gh issue comment "$n" -b x', issue(3, "#a") + issue(4, "#b"), ["issue 3 commented"]],
    ],
  ],
  [
    "gh api beside another command",
    [
      [
        "gh api -X PATCH repos/acme/widgets/issues/$n -f state=closed; gh issue create -t T",
        json({ html_url: issue(11).trim() }) + issue(30),
        ["issue 11 closed", "issue 30 opened"],
      ],
    ],
  ],
];

for (const [group, lines] of UNNUMBERED) {
  test(`with no number: ${group}`, () => {
    for (const [command, output, expected, failed = false] of lines) {
      assert.deepEqual(writes(command, output, failed), expected, `${command}\n${output}`);
    }
  });
}

test("a command of another repository has sentences of its own", () => {
  const merged = (repository: string) =>
    item("✓", "Squashed and merged pull request", " (A title)", 11, repository);
  // The second and the third command differ in their repository alone, which a variable names.
  assert.deepEqual(
    writes(
      'git pull -q; gh pr merge -s; gh pr merge -s -R "$OTHER"',
      merged("acme/widgets") + merged("acme/gadgets"),
    ),
    ["change 11 merged", "acme/gadgets change 11 merged"],
  );
  assert.deepEqual(
    writes(
      "git pull -q; gh pr merge -s; gh pr merge -s",
      merged("acme/widgets") + merged("acme/gadgets"),
    ),
    ["change 11 merged"],
  );
});

test("gh's error that it found no pull request refuses what follows it", () => {
  const ready = item("✓", "Pull request", ' is marked as "ready for review"', 9);
  assert.deepEqual(
    writes("gh pr ready; cat old.log", `no pull requests found for branch "x"\n${ready}`),
    [],
  );
});

test("an update of a branch already up to date is no write", () => {
  assert.deepEqual(writes("gh pr update-branch 14", "✓ PR branch already up-to-date\n"), []);
  assert.deepEqual(writes("gh pr update-branch 14", "✓ PR branch updated\n"), ["change 14 edited"]);
  // Which of two was up to date is not said.
  const both = "✓ PR branch already up-to-date\n✓ PR branch updated\n";
  assert.deepEqual(writes("gh pr update-branch 14; gh pr update-branch 15", both), []);
});

test("an answer that is no 200, and the usage's last flag, refuse the write", () => {
  assert.deepEqual(
    writes(
      "gh pr merge 14 -s 2>&1 | tail -5",
      'non-200 OK status code: 503 Service Unavailable body: "{}"\n',
    ),
    [],
  );
  for (const flag of [
    "  -r, --reason string         Reason for closing: {completed|not planned|duplicate}",
    "  -R, --repo [HOST/]OWNER/REPO   Select another repository",
    "      --comment-file file   Read the comment from a file",
  ]) {
    assert.deepEqual(writes("gh issue close 11 -F b.md 2>&1 | tail -2", `${flag}\n\n`), [], flag);
  }
});

test("a command with no number has the sentences of its verb that no other command claims", () => {
  const closed = (number: number, repository?: string) =>
    item("✓", "Closed issue", " (A title)", number, repository);
  assert.deepEqual(writes("for n in 11 12; do gh issue close $n; done", closed(11) + closed(12)), [
    "issue 11 closed",
    "issue 12 closed",
  ]);
  const ready = item("✓", "Pull request", ' is marked as "ready for review"');
  assert.deepEqual(writes("gh pr ready", ready), ["change 14 made ready"]);
  assert.deepEqual(writes("gh pr ready && npm test", ready, true), ["change 14 made ready"]);
  assert.deepEqual(
    writes(
      "gh pr close fix-it --delete-branch",
      `${item("✓", "Closed pull request", " (A title)")}✓ Deleted branch fix-it\n`,
    ),
    ["change 14 closed"],
  );
  assert.deepEqual(writes('gh issue close "$n" -c done', closed(11)), [
    "issue 11 commented",
    "issue 11 closed",
  ]);
  // Another verb, another kind and a refusal are not its own.
  assert.deepEqual(writes("gh pr reopen", ready + closed(11)), []);
  assert.deepEqual(writes("gh pr close; gh issue view 11", closed(11)), []);
  assert.deepEqual(writes("gh pr ready", item("!", "Pull request", ' is already "in draft"')), []);
  // Claimed by the command that names the number, and by that one alone.
  assert.deepEqual(writes("gh issue close 11 -c x; gh issue close $n", closed(11) + closed(12)), [
    "issue 11 commented",
    "issue 11 closed",
    "issue 12 closed",
  ]);
  assert.deepEqual(writes("gh issue close 11; gh issue close $n -c x", closed(11) + closed(12)), [
    "issue 11 closed",
    "issue 12 commented",
    "issue 12 closed",
  ]);
  // Of the repository it names, else of its own; of another one where nothing says which it is.
  const both = closed(11) + closed(12, "acme/gadgets");
  assert.deepEqual(writes("gh issue close $n -R acme/gadgets", both), [
    "acme/gadgets issue 12 closed",
  ]);
  assert.deepEqual(writes("gh issue close $n; cat old.log", both), ["issue 11 closed"]);
  assert.deepEqual(writes("gh issue close $n", closed(12, "acme/gadgets")), []);
  assert.deepEqual(writes("cd ../gadgets; gh issue close $n", closed(12, "acme/gadgets")), [
    "acme/gadgets issue 12 closed",
  ]);
  assert.deepEqual(writes("gh issue close $n -R $REPO", closed(12, "acme/gadgets")), [
    "acme/gadgets issue 12 closed",
  ]);
});

test("an address of another repository is the write's, unless the command that names it printed it", () => {
  const gadgets = "https://github.com/acme/gadgets";
  const comment = `${gadgets}/issues/5#issuecomment-1\n`;
  for (const read of [
    "gh issue view 5 -R acme/gadgets --json state -q .state",
    // An issue's own address holds no comment.
    "gh issue view 5 -R acme/gadgets --json url -q .url",
    "gh api repos/acme/gadgets/issues/5 --jq .state",
  ]) {
    assert.deepEqual(
      writes(`cd ../gadgets && gh issue comment 5 -b x; ${read}`, comment),
      ["acme/gadgets issue 5 commented"],
      read,
    );
  }
  assert.deepEqual(
    writes(
      "cd gadgets && gh issue comment 5 -b x && gh api repos/acme/gadgets/issues/5 --jq .state",
      `${comment}open\n`,
      false,
      null,
    ),
    ["acme/gadgets issue 5 commented"],
  );
  assert.deepEqual(
    writes(
      "cd ../gadgets && gh pr edit 5 -t x; gh pr view 5 -R acme/gadgets --json title -q .title",
      `${gadgets}/pull/5\nx\n`,
    ),
    ["acme/gadgets change 5 edited"],
  );
  // Another command may have printed it, so it says nothing, and neither does the caller's place.
  for (const [command, output, expected] of [
    [
      "gh issue comment 5 -b x -R acme/gadgets; cd ../other && gh issue comment 5 -b x >/dev/null",
      comment,
      ["acme/gadgets issue 5 commented"],
    ],
    [
      "gh issue comment 5 -b x >/dev/null; gh issue view 5 -R acme/gadgets --json comments -q .x",
      comment,
      [],
    ],
    [
      "gh pr edit 5 -t x; gh api repos/acme/gadgets/pulls/5 -q .html_url",
      `${gadgets}/pull/5\n`,
      [],
    ],
  ] as const) {
    assert.deepEqual(writes(command, output), expected, command);
  }
});

test("an edit of the request a line opened is recorded beside it, and a read hides neither", () => {
  const command = "gh pr create --fill && gh pr edit --add-label bug";
  const both = ["change 21 opened", "change 21 edited"];
  assert.deepEqual(writes(command, pull(21) + pull(21)), both);
  assert.deepEqual(
    writes(`${command}; gh pr view --json url -q .url`, pull(21) + pull(21) + pull(21)),
    both,
  );
  assert.deepEqual(
    writes(
      "gh pr create --fill; gh pr edit fix-it -t x; gh pr view --json url -q .url",
      pull(21) + pull(14) + pull(21),
    ),
    ["change 21 opened", "change 14 edited"],
  );
  // A read that prints no address leaves the one there to the write.
  assert.deepEqual(writes("gh pr view 14 --json title -q .title; gh pr edit -t x", pull(14)), [
    "change 14 edited",
  ]);
  // A merge prints no address either.
  assert.deepEqual(writes("gh pr create --fill && gh pr merge 21 -s", pull(21)), [
    "change 21 opened",
    "change 21 merged",
  ]);
});

test("a repository is spelled as the caller spells it, whatever gh prints", () => {
  const output = item("✓", "Closed issue", " (A title)", 11, "Acme/Widgets");
  assert.deepEqual(writes("gh issue close 11", output), ["issue 11 closed"]);
  assert.deepEqual(
    writes(
      "gh issue comment 11 -b x",
      "https://github.com/ACME/widgets/issues/11#issuecomment-1\n",
    ),
    ["issue 11 commented"],
  );
});

test("RTK's confirmation gives the address of the request it made", () => {
  assert.deepEqual(writes("rtk gh pr create --fill", `ok created #21 ${pull(21)}`), [
    "change 21 opened",
  ]);
  assert.deepEqual(writes("gh pr create --fill", `ok created #21 ${pull(21)}`), [
    "change 21 opened",
  ]);
  assert.deepEqual(writes("rtk gh pr comment 14 -b x", "ok commented #14\n"), [
    "change 14 commented",
  ]);
  // With no number RTK swallows the address: nothing says which item.
  assert.deepEqual(writes("rtk gh pr comment -b x", "ok commented\n"), []);
  assert.deepEqual(writes("rtk gh pr edit -t x", "ok edited\n"), []);
});

test("an address a read may have printed is not taken for a write", () => {
  const list = [30, 30, 12, 9].map((number) => issue(number)).join("");
  assert.deepEqual(
    writes("gh issue create -t T -b B; gh issue list --json url -q '.[].url'", list),
    ["issue 30 opened"],
  );
  // The read ran first, so which line is the new item's is not known.
  assert.deepEqual(
    writes("gh issue list --json url -q '.[].url'; gh issue create -t T -b B", list),
    [],
  );
  for (const command of [
    "gh pr view --json url -q .url || gh pr create --fill",
    "gh pr status --json url --jq .currentBranch.url; gh pr create --fill",
    "gh search prs --author @me --json url -q '.[].url'; gh pr create --fill",
    "gh api repos/acme/widgets/pulls --jq '.[].html_url'; gh pr create --fill",
    "gh api graphql -f query='{viewer{login}}' --jq .x; gh pr create --fill",
  ]) {
    assert.deepEqual(writes(command, pull(14)), [], command);
  }
  // What a read prints may go through another program, so its fields say what it can hold.
  for (const command of [
    "gh pr list --json url | jq -r '.[].url'; gh pr create --fill",
    "gh api repos/acme/widgets/pulls | jq -r '.[].html_url'; gh pr create --fill",
    "gh pr view 12 --json body -q .body; gh pr create --fill",
    'gh pr list --json "$FIELDS"; gh pr create --fill',
  ]) {
    assert.deepEqual(writes(command, pull(14)), [], command);
  }
  const found = json([{ html_url: issue(3).trim() }]);
  assert.deepEqual(
    writes("gh api repos/acme/widgets/issues; gh api repos/acme/widgets/issues -f title=T", found),
    [],
  );
  // A read that names its number has its own address.
  assert.deepEqual(
    writes("gh issue view 12 --json url -q .url; gh issue create -t T -b B", issue(12) + issue(30)),
    ["issue 30 opened"],
  );
  // With no `--json` a `view` prints the item's text as it is, with `--comments` theirs too.
  const viewed = `title:\tT\nstate:\tOPEN\nnumber:\t40\n--\nDepends on:\n${issue(9)}`;
  const create = "gh issue create -t T -b B";
  assert.deepEqual(writes(`gh issue view 40; ${create}`, viewed + issue(30)), []);
  assert.deepEqual(
    writes(`gh issue view 40; ${create}`, `${viewed}GraphQL: No (createIssue)\n`),
    [],
  );
  assert.deepEqual(writes(`${create}; gh issue view 40`, issue(30) + viewed), ["issue 30 opened"]);
  assert.deepEqual(
    writes("gh issue view 40 --comments; gh issue comment -b x $n", viewed + issue(9, "#c1")),
    [],
  );
  // One in a browser, or kept from the line's output, prints none there.
  for (const read of [
    "gh issue view 40 --web",
    "gh issue view 40 > x.md",
    "x=$(gh issue view 40)",
    "x=$(gh issue view 40 --json body -q .body)",
  ]) {
    assert.deepEqual(writes(`${read}; ${create}`, issue(30)), ["issue 30 opened"], read);
  }
  assert.deepEqual(writes(`gh issue view 40 > x.md; cat x.md; ${create}`, viewed + issue(30)), []);
  // A read that prints no bare address hides nothing.
  assert.deepEqual(writes("gh pr list; gh pr checks; gh pr create --fill", pull(21)), [
    "change 21 opened",
  ]);
  assert.deepEqual(writes("gh pr list -L 30; gh pr create --fill", pull(30)), ["change 30 opened"]);
  assert.deepEqual(
    writes(
      "gh issue list --json number,title -q '.[].title'; gh issue create -t T -b B",
      issue(30),
    ),
    ["issue 30 opened"],
  );
  // The address may be the one of the read that names its repository, or the edit's after a `cd`.
  assert.deepEqual(
    writes(
      "gh pr view 14 -R acme/gadgets --json url -q .url; gh pr edit 14 -t x >/dev/null",
      "https://github.com/acme/gadgets/pull/14\n",
    ),
    [],
  );
  // Where a write was refused, the address may be the read's own.
  const refusal =
    "pull request create failed: GraphQL: No commits between main and x (createPullRequest)\n";
  assert.deepEqual(
    writes("gh pr create --fill || gh pr view --json url -q .url", refusal + pull(14)),
    [],
  );
  assert.deepEqual(
    writes(
      "gh pr edit 14 -t x | cat; gh pr view 14 --json url -q .url",
      `GraphQL: no (updatePullRequest)\n${pull(14)}`,
    ),
    [],
  );
});

test("a request gh says is there already was opened by no command of the line", () => {
  const exists = `a pull request for branch "x" into branch "main" already exists:\n${pull(14)}`;
  assert.deepEqual(
    writes("gh pr create --fill || gh pr view --json url -q .url", exists + pull(14)),
    [],
  );
  assert.deepEqual(writes("gh pr create --fill; echo; gh pr create --fill", pull(14) + exists), []);
  // Beside another program, which address is the refused command's own is not told.
  assert.deepEqual(writes("gh pr create --fill; cat notes.md", exists + pull(9)), []);
  assert.deepEqual(writes("cat notes.md; gh pr create --fill", pull(9) + exists, true), []);
  assert.deepEqual(
    writes("gh pr create --fill; gh pr comment -b x; cat notes.md", exists + pull(14, "#c1")),
    ["change 14 commented"],
  );
  // An edit of that request is one.
  assert.deepEqual(writes("gh pr create --fill || gh pr edit -t x", exists + pull(14)), [
    "change 14 edited",
  ]);
});

test("a variable exported after it was set names the repository", () => {
  assert.deepEqual(writes("GH_REPO=acme/gadgets; export GH_REPO; gh issue close 11"), [
    "acme/gadgets issue 11 closed",
  ]);
  assert.deepEqual(writes("export GH_REPO=acme/gadgets; unset GH_REPO; gh issue close 11"), [
    "issue 11 closed",
  ]);
  assert.deepEqual(writes("export GH_REPO=acme/gadgets; env -i gh issue close 11"), [
    "issue 11 closed",
  ]);
  assert.deepEqual(writes("(export GH_REPO=acme/gadgets; true); gh issue close 11"), [
    "issue 11 closed",
  ]);
});

test("a command kept in an array or expanded by the shell is not read as written", () => {
  assert.deepEqual(
    writes('cmd=(gh pr merge 14 --squash); echo "${cmd[@]}"', "gh pr merge 14 --squash\n"),
    [],
  );
  assert.deepEqual(writes("gh issue close 1{1,2}"), []);
  assert.deepEqual(writes("gh issue close 11 -R acme/*"), []);
});

test("the cost of reading a command and its output grows with their size", () => {
  // Commands that name no item, commands that name one, and an address for each.
  const found = linear(
    (size) => {
      const numbers = Array.from({ length: size }, (_, at) => at + 1);
      return {
        command: `${"gh pr edit\n".repeat(size)}${numbers.map((n) => `gh pr view ${n}\n`).join("")}`,
        output: numbers.map((n) => pull(100_000 + n)).join(""),
      };
    },
    ({ command, output }) => writes(command, output),
    500,
  );
  assert.equal(found.length, 500);
  // Commands with no number and what gh printed for each, every one of another repository.
  for (const [command, output] of [
    ["gh pr edit -R acme/w", (n: number) => `https://github.com/acme/w${n}/pull/${n}\n`],
    [
      "gh pr close x -R acme/w",
      (n: number) => item("✓", "Closed pull request", " (T)", n, `acme/w${n}`),
    ],
  ] as const) {
    linear(
      (size) => {
        const numbers = Array.from({ length: size }, (_, at) => at + 1);
        return {
          command: numbers.map((n) => `${command}${n}\n`).join(""),
          output: numbers.map(output).join(""),
        };
      },
      ({ command: line, output: text }) => assert.ok(writes(line, text).length >= 2000),
      2000,
    );
  }
  linear(
    (size) =>
      `${Array.from({ length: size }, (_, at) => `export A${at}=1\nA${at}=2\n`).join("")}gh issue close 5`,
    (command) => writes(command),
    2000,
  );
  linear(
    (size) => "GraphQL: Could not resolve to ".repeat(size),
    (output) => writes("gh pr close 5", output),
    2000,
  );
  linear(
    (size) => `gh pr close 5 -c ${"{a,".repeat(size)}${"[".repeat(size)}`,
    (command) => writes(command),
    20_000,
  );
});

const NO_REQUEST = 'no pull requests found for branch "x"\n';

test("a view that left gh pr create to run is taken for no reader of its address", () => {
  for (const [command, output] of [
    ["gh pr view || gh pr create --fill", NO_REQUEST + pull(30)],
    ["gh pr view 2>/dev/null || gh pr create --fill", pull(30)],
    ["gh pr view --comments 2>/dev/null ||\ngh pr create --fill", pull(30)],
    ["gh pr view >/dev/null 2>&1 || gh pr create --fill", pull(30)],
    ['gh pr view 2>/dev/null || gh pr create -t "$(cat title)" -b B', pull(30)],
    ["gh pr view --json number || gh pr create --fill", NO_REQUEST + pull(30)],
    ["gh pr view --json url || gh pr create --fill", NO_REQUEST + pull(30)],
    ["git push; gh pr view || gh pr create --fill", NO_REQUEST + pull(30)],
    ["gh pr view; gh pr create --fill", NO_REQUEST + pull(30)],
  ] as const) {
    assert.deepEqual(writes(command, output), ["change 30 opened"], command);
  }
  // Anywhere else a view may have printed the address, and so may one that says what it prints.
  for (const [command, output] of [
    ["gh pr view; gh pr create --fill", pull(30)],
    ["gh pr view 2>/dev/null && gh pr create --fill", pull(30)],
    ["gh pr view 2>/dev/null || echo none; gh pr create --fill", pull(30)],
    ["gh pr view 2>/dev/null | cat || gh pr create --fill", pull(30)],
    // The view that found the request: its address stands on a line with its name.
    ["gh pr view || gh pr create --fill", `title:\tx\nurl:\t${pull(30)}--\nbody\n`],
    ["gh pr view 5; gh pr create --fill", `title:\tx\n--\n${pull(30)}`],
    ["gh pr view 12 --json body -q .body; gh pr create --fill", NO_REQUEST + pull(30)],
    ["gh pr view --json url -q .url 2>/dev/null || gh pr create --fill", pull(30)],
  ] as const) {
    assert.deepEqual(writes(command, output), [], command);
  }
});

/** A view as gh prints one with no terminal, its body `text`. */
const viewed = (text: string, author = "ann") =>
  `title:\tt\nstate:\tOPEN\nauthor:\t${author}\nnumber:\t5\nurl:\t${pull(5)}--\n${text}`;

test("a view that printed left of || says nothing of what was made", () => {
  const comment = `author:\tann\nassociation:\tMEMBER\n--\n${pull(9)}--\n`;
  for (const [command, output] of [
    ["gh pr view || gh pr create --fill", viewed(pull(9))],
    // A deleted account's name is empty.
    ["gh pr view || gh pr create --fill", viewed(pull(9), "")],
    ["gh pr view --comments || gh pr create --fill", comment],
    ["gh issue view 5 || gh issue create -t T -b B", viewed(`Same as\n${issue(9)}`)],
    ["! gh pr view || gh pr create --fill", viewed(pull(9)) + pull(30)],
    // A piped group: the filter can drop the view's `author:` line and keep its text.
    ["(gh pr view || gh pr create --fill) 2>&1 | tail -3", `--\nDepends on\n${pull(9)}`],
    ["{ gh pr view || gh pr create --fill; } | tail -3", `--\nDepends on\n${pull(9)}`],
    ["(gh pr view || gh pr create --fill) | grep https", pull(9)],
  ] as const) {
    assert.deepEqual(writes(command, output), [], command);
  }
});

test("a branch with no request clears the line's one lookup of a branch, outside a loop", () => {
  const two = "gh pr view feat-a; gh pr view x; gh pr create --fill";
  const urls = "gh pr view feat-a --json url -q .url; gh pr view x --json url -q .url";
  const exists = `a pull request for branch "x" into branch "main" already exists:\n${pull(14)}`;
  const refused = "pull request create failed: GraphQL: No commits (createPullRequest)\n";
  for (const [command, output, failed = false] of [
    [two, viewed(pull(9)) + NO_REQUEST + pull(30)],
    [
      "gh pr view feat-a; gh pr checks x; gh pr create --fill",
      viewed(pull(9)) + NO_REQUEST + pull(30),
    ],
    [two, viewed(pull(9)) + NO_REQUEST + exists, true],
    [
      'for b in feat-a x; do gh pr view "$b"; done; gh pr create --fill',
      viewed(pull(9)) + NO_REQUEST + pull(30),
    ],
    [
      'for b in feat-a x; do gh pr view "$b" --json url -q .url; done; gh pr create --fill',
      pull(9) + NO_REQUEST + pull(30),
    ],
    ['gh pr view "$N"; gh pr view || gh pr create --fill', viewed(pull(9)) + NO_REQUEST + pull(30)],
    [`${urls}; gh pr create --fill`, pull(9) + NO_REQUEST + pull(30)],
    [`${urls} || gh pr create --fill`, pull(9) + NO_REQUEST + refused, true],
    // Any command that looks a branch's request up says the same words.
    [
      "gh pr checks x; gh pr view feat-a --json url -q .url; gh pr create --fill",
      NO_REQUEST + pull(9) + pull(30),
    ],
    [
      "gh pr edit x -t T; gh pr view feat-a --json url -q .url; gh pr create --fill",
      NO_REQUEST + pull(9) + pull(30),
    ],
  ] as const) {
    assert.deepEqual(writes(command, output, failed), [], command);
  }
  // A view that names its number asks for no branch's request.
  assert.deepEqual(
    writes("gh pr view 5 --json title; gh pr view; gh pr create --fill", NO_REQUEST + pull(30)),
    ["change 30 opened"],
  );
});
