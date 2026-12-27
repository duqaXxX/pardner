/**
 * The repository view's rules (P8 plan 4): the bot's blob, the pills and the
 * lines of a row, the words, the address a number opens and the page of a repository; and what the
 * panel keeps while it is not drawn over the exchange, with the cases that are not the
 * exchange's own (`exchange.test.ts`) nor a card's. Synthetic content.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { ageWords, NO_BOT_HERE } from "../../../app/pages/panels/column/words.ts";
import {
  address,
  commitLine,
  failureOf,
  filteredIssues,
  type GithubIssue,
  type GithubList,
  type GithubPull,
  githubDate,
  hostOf,
  issueFilters,
  issueLine,
  issuePills,
  openIssues,
  pullLine,
  pullPills,
  readGithub,
  repositoryPage,
  webRepository,
} from "../../../app/pages/panels/github/list.ts";
import { createGithubModel, keptAt } from "../../../app/pages/panels/github/model.ts";
import {
  changeNoun,
  changesTitle,
  listWords,
  NO_FILTERED,
  named,
  noChanges,
  openOn,
  readOnly,
  showingWords,
} from "../../../app/pages/panels/github/words.ts";
import { dateTime } from "../../../app/pages/shared/reading/naming.ts";
import { answerFile, BOT, exchangeRig, fileBytes, PLACE, SERVED, SHOWN, until } from "./rig.ts";

const REGION = { locale: "en-US", timeZone: "UTC" };
const bytes = (value: unknown) =>
  new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));
const at = (iso: string) => Date.parse(iso);

const CASES = (
  JSON.parse(
    readFileSync(join(import.meta.dirname, "../../chat/relay/panel-answers.json"), "utf8"),
  ) as { cases: { name: string; blob: unknown }[] }
).cases;
const recorded = (name: string) => CASES.find((one) => one.name === name)?.blob;
const RECORDED = recorded("github");

const pull = (more: Partial<GithubPull> = {}): GithubPull => ({
  number: 18,
  title: "Add a flag",
  author: "ada",
  updatedAt: "2026-12-02T08:00:00Z",
  isDraft: false,
  headRefName: "feat/flag",
  baseRefName: "main",
  reviewDecision: "",
  checks: "none",
  url: "https://github.com/o/demo/pull/18",
  ...more,
});

const issue = (more: Partial<GithubIssue> = {}): GithubIssue => ({
  number: 7,
  title: "Crash",
  state: "OPEN",
  labels: [],
  author: "bob",
  comments: 0,
  updatedAt: "2026-12-01T09:00:00Z",
  body: "",
  url: "https://github.com/o/demo/issues/7",
  ...more,
});

const list = (more: Record<string, unknown> = {}) => ({
  repository: "o/demo",
  defaultBranch: "main",
  readAt: 1_700_000_000_000,
  prs: [],
  issues: [],
  commits: [],
  errors: [],
  ...more,
});

// MARK: the blob

test("the blob the bot's code writes is read with all it holds", () => {
  assert.ok(RECORDED, "the fixture has a github case");
  assert.deepEqual(readGithub(bytes(RECORDED)), RECORDED);
});

test("a list with a page that failed keeps the rows it has beside the error, and a cut body says so", () => {
  const read = readGithub(bytes(recorded("github with a cut body and a page that failed")));
  assert.ok(read);
  assert.deepEqual(
    read.issues.map((one) => [one.number, one.bodyCut]),
    [[7, true]],
  );
  assert.equal(failureOf(read, "issues"), "gh failed (exit 1): HTTP 502: bad gateway");
});

test("a field an older bot does not send may be left out, and an unknown one is skipped", () => {
  const { createdAt, closedAt, status, ...old } = issue({
    createdAt: "",
    closedAt: "",
    status: "",
  });
  const read = readGithub(bytes(list({ issues: [old], later: { anything: 1 } })));
  assert.equal(read?.openIssues, undefined);
  assert.equal(read?.issues[0]?.status, undefined);
  assert.equal(read?.issues[0]?.createdAt, undefined);
});

test("a repository or a branch the bot could not name is null", () => {
  const errors = [{ source: "commits", message: "git could not read the commits." }];
  const read = readGithub(bytes(list({ repository: null, defaultBranch: null, errors })));
  assert.ok(read);
  assert.equal(read.repository, undefined);
  assert.equal(read.defaultBranch, undefined);
  assert.equal(failureOf(read, "commits"), "git could not read the commits.");
  assert.equal(failureOf(read, "prs"), undefined);
});

test("bytes that are no list read as none", () => {
  const bad: unknown[] = [
    "",
    "not json",
    "null",
    "[]",
    { repository: "o/demo" },
    list({ readAt: "1" }),
    list({ repository: 4 }),
    list({ defaultBranch: false }),
    list({ openIssues: 1.5 }),
    list({ openIssues: "2" }),
    list({ prs: {} }),
    list({ prs: [null] }),
    list({ prs: [{ ...pull(), author: null }] }),
    list({ prs: [{ ...pull(), number: 1.5 }] }),
    list({ prs: [{ ...pull(), isDraft: "no" }] }),
    list({ issues: [{ ...issue(), labels: [{ name: 1, color: "" }] }] }),
    list({ issues: [{ ...issue(), comments: "3" }] }),
    list({ issues: [{ ...issue(), status: 3 }] }),
    list({ commits: [{ sha: "a", author: "b", date: "c" }] }),
    list({ errors: [{ source: "prs" }] }),
  ];
  for (const value of bad) assert.equal(readGithub(bytes(value)), undefined, JSON.stringify(value));
  assert.equal(readGithub(new Uint8Array([0x7b, 0xff, 0x7d])), undefined, "not UTF-8");
});

const FORGE = { name: "Forge", change: "merge request", sign: "!", issues: false };
const GITHUB = { name: "GitHub", change: "pull request", sign: "#", issues: true };

const hosted = (more: Record<string, unknown> = {}) => readGithub(bytes(list(more))) as GithubList;

test("a bot of before `host` is read with GitHub's words, and a repository no module knows with none", () => {
  assert.deepEqual(hostOf(hosted()), GITHUB);
  assert.equal(hostOf(hosted({ host: null })), null);
  assert.deepEqual(hostOf(hosted({ host: FORGE })), FORGE);
  assert.deepEqual(
    hostOf(hosted({ host: { ...FORGE, later: 1 } })),
    FORGE,
    "a field of a later bot is left out",
  );
  assert.deepEqual(hostOf(hosted({ host: { ...FORGE, name: "F\u202Eorge", sign: "\u200B!" } })), {
    ...FORGE,
    name: "F[U+202E]orge",
    sign: "[U+200B]!",
  });
});

test("a host that is no host's words is no list", () => {
  for (const host of [
    "GitHub",
    7,
    {},
    { ...FORGE, name: 1 },
    { ...FORGE, change: null },
    { ...FORGE, sign: undefined },
    { ...FORGE, issues: "no" },
  ])
    assert.equal(readGithub(bytes(list({ host }))), undefined, JSON.stringify(host));
});

test("the panel says the host's words, GitHub's as they were", () => {
  assert.equal(changesTitle(GITHUB), "Pull requests");
  assert.equal(noChanges(GITHUB), "No open pull requests.");
  assert.equal(
    readOnly(GITHUB),
    "Pull requests and commits open read-only. Change them on GitHub.",
  );
  assert.equal(changesTitle(FORGE), "Merge requests");
  assert.equal(noChanges(FORGE), "No open merge requests.");
  assert.equal(readOnly(FORGE), "Merge requests and commits open read-only. Change them on Forge.");
});

test("a change request's number carries the host's mark, an issue's stays with #", () => {
  const now = at("2026-12-02T08:05:00Z");
  assert.match(pullLine(pull(), now, REGION, "!"), /^!18 · opened by ada · /);
  assert.match(issueLine(issue(), now, REGION), /^#7 · opened by bob · /);
});

test("a page is built on github.com for GitHub's repositories alone", () => {
  assert.equal(webRepository(hosted()), "o/demo");
  assert.equal(webRepository(hosted({ host: GITHUB })), "o/demo");
  assert.equal(webRepository(hosted({ host: null })), undefined);
  assert.equal(webRepository(hosted({ host: FORGE })), undefined);
});

test("the tab lists the open issues, whatever the case of the word", () => {
  const issues = ["OPEN", "open", "CLOSED", ""].map((state, n) => issue({ number: n, state }));
  const read = readGithub(bytes(list({ issues }))) as GithubList;
  assert.deepEqual(
    openIssues(read).map((one) => one.number),
    [0, 1],
  );
});

// MARK: the pills

const pillTexts = (checks: string) => pullPills(pull({ checks })).map((pill) => pill.text);

test("the checks pill follows the bot's words, with counts only when they are two numbers that fit", () => {
  assert.deepEqual(pullPills(pull({ checks: "passed" })), [
    { text: "Checks passed", tone: "good" },
  ]);
  assert.deepEqual(pullPills(pull({ checks: "pending 4/9" })), [
    { text: "Checks pending 4/9", tone: "pending", spoken: "Checks pending, 4 of 9 done" },
  ]);
  assert.deepEqual(pillTexts("pending 0/1"), ["Checks pending 0/1"]);
  assert.deepEqual(pillTexts("pending 12/30"), ["Checks pending 12/30"]);
  for (const odd of [
    "pending ",
    "pending 4",
    "pending x/9",
    "pending 4/x",
    "pending 4/9/1",
    "pending 10/9",
    "pending 4/0",
    "pending -1/9",
    "pending +4/9",
    "pending 4 / 9",
    "pending /9",
    "pending 4/",
    `pending 1/${"9".repeat(40)}`,
  ])
    assert.deepEqual(
      pullPills(pull({ checks: odd })),
      [{ text: "Checks pending", tone: "pending" }],
      odd,
    );
  assert.deepEqual(pullPills(pull({ checks: "failing 1" })), [
    { text: "1 check failing", tone: "bad" },
  ]);
  assert.deepEqual(pillTexts("failing 12"), ["12 checks failing"]);
  for (const odd of [
    "none",
    "",
    "failing",
    "failing ",
    "failing x",
    "failing 0",
    "failing -1",
    "failing 1.5",
    "unknown",
    "pending",
    "pendingx",
    "Pending",
  ])
    assert.deepEqual(pillTexts(odd), [], odd);
});

test("the review pill follows gh's decision, and a draft's comes after the others", () => {
  const review = (reviewDecision: string) => pullPills(pull({ reviewDecision }));
  assert.deepEqual(review("REVIEW_REQUIRED"), [{ text: "Review required", tone: "pending" }]);
  assert.deepEqual(review("CHANGES_REQUESTED"), [{ text: "Changes requested", tone: "bad" }]);
  assert.deepEqual(review("APPROVED"), [{ text: "Approved", tone: "good" }]);
  assert.deepEqual(review(""), []);
  assert.deepEqual(review("SOMETHING_LATER"), []);
  assert.deepEqual(
    pullPills(pull({ checks: "passed", reviewDecision: "APPROVED", isDraft: true })).map(
      (pill) => pill.text,
    ),
    ["Checks passed", "Approved", "Draft"],
  );
  assert.deepEqual(pullPills(pull({ isDraft: true })), [{ text: "Draft", tone: "neutral" }]);
});

test("an issue's pills are its In progress status, then its labels; no other status shows", () => {
  const labels = [{ name: "bug", color: "d73a4a" }];
  assert.deepEqual(issuePills(issue({ status: "In progress", labels })), [
    { text: "In progress", tone: "pending" },
    { text: "bug", tone: "neutral", color: "d73a4a" },
  ]);
  assert.deepEqual(issuePills(issue({ status: "In progress", state: "CLOSED" })), []);
  assert.deepEqual(issuePills(issue({ status: "Backlog" })), []);
  assert.deepEqual(issuePills(issue()), []);
});

test("a label's colour is taken only as exactly six hex digits", () => {
  const colour = (color: string) => issuePills(issue({ labels: [{ name: "x", color }] }))[0];
  for (const good of ["000000", "ffffff", "fef2c0", "D73A4A"])
    assert.deepEqual(colour(good), { text: "x", tone: "neutral", color: good }, good);
  const odd = [
    "",
    "fff",
    "#d73a4a",
    "d73a4a0",
    "d73a4",
    "zzzzzz",
    "d73a4a\n",
    " d73a4a",
    "red",
    "ＦＦＦＦＦＦ",
    "d73a4a;x",
  ];
  for (const bad of odd)
    assert.deepEqual(colour(bad), { text: "x", tone: "neutral" }, JSON.stringify(bad));
});

// MARK: the lines

test("a pull request's line names the author, the age and the branches, and leaves out what is empty", () => {
  const now = at("2026-12-02T08:05:00Z");
  assert.equal(
    pullLine(pull(), now, REGION),
    "#18 · opened by ada · updated 5 min ago · feat/flag into main",
  );
  assert.equal(
    pullLine(
      pull({ number: 7, author: "", updatedAt: "not a date", headRefName: "" }),
      now,
      REGION,
    ),
    "#7",
  );
});

test("an issue's line adds its comments, and a commit's holds its author and day", () => {
  const now = at("2026-12-02T09:00:00Z");
  const day = dateTime(at("2026-12-01T09:00:00Z"), REGION);
  assert.equal(
    issueLine(issue({ comments: 3 }), now, REGION),
    `#7 · opened by bob · updated ${day} · 3 comments`,
  );
  assert.equal(issueLine(issue(), now, REGION), `#7 · opened by bob · updated ${day}`);
  assert.equal(
    issueLine(issue({ author: "", updatedAt: "", comments: 1 }), now, REGION),
    "#7 · 1 comment",
  );
  const commit = { sha: "a".repeat(40), subject: "s", date: "2026-12-03T11:00:00+01:00" };
  assert.equal(
    commitLine({ ...commit, author: "Ada" }, REGION),
    `Ada · ${dateTime(at(commit.date), REGION)}`,
  );
  assert.equal(commitLine({ ...commit, author: "", date: "" }, REGION), "");
});

test("a name in a line shows its hidden code points", () => {
  const line = pullLine(pull({ author: "a‮b", headRefName: "x​y", updatedAt: "" }), 0, REGION);
  assert.equal(line, "#18 · opened by a[U+202E]b · x[U+200B]y into main");
});

test("times of gh and of git are read, with or without fractions, and nothing else", () => {
  assert.equal(githubDate("2026-12-03T10:00:00Z"), githubDate("2026-12-03T11:00:00+01:00"));
  assert.equal(githubDate("2026-12-03T10:00:00.250Z"), at("2026-12-03T10:00:00.250Z"));
  for (const bad of ["", "yesterday", "2026", "2026-12-03", "Dec 3, 2026", "2026-13-03T10:00:00Z"])
    assert.equal(githubDate(bad), undefined, bad);
});

test("the age words are the Files panel's, a clock a little ahead reading just now", () => {
  const now = 1_700_000_000_000;
  assert.equal(ageWords(now - 59_000, now), "just now");
  assert.equal(ageWords(now - 60_000, now), "1 min ago");
  assert.equal(ageWords(now - 3_600_000, now), "1 h ago");
  assert.equal(ageWords(now - 86_400_000, now, REGION), dateTime(now - 86_400_000, REGION));
  assert.equal(ageWords(now + 30_000, now), "just now");
});

// MARK: addresses

test("only an https address of a host is opened", () => {
  const good = "https://github.com/o/demo/pull/18";
  assert.equal(address(good), good);
  for (const bad of [
    "http://github.com/o/demo",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "github.com/o/demo",
    "",
    "https://",
    "https:github.com/o",
    "ssh://github.com/o/demo",
    "https://user@example.com/o",
    "https://127.0.0.1/o",
  ])
    assert.equal(address(bad), undefined, bad);
});

test("an address is given in the form the browser opens: host in ASCII, path percent-encoded", () => {
  const cases: [string, string][] = [
    [
      "https://github.com/o/a\u2028Host: github.com",
      "https://github.com/o/a%E2%80%A8Host:%20github.com",
    ],
    ["https://\u0430pple.com/x", "https://xn--pple-43d.com/x"],
    ["https://github.com/o/\u202eevil", "https://github.com/o/%E2%80%AEevil"],
    ["https://GitHub.com/o", "https://github.com/o"],
  ];
  for (const [url, opened] of cases) assert.equal(address(url), opened, url);
});

test("the repository's page is built from an owner and a name alone", () => {
  assert.equal(repositoryPage("o/demo"), "https://github.com/o/demo");
  assert.equal(
    repositoryPage("mona_octocorp/my.repo-2"),
    "https://github.com/mona_octocorp/my.repo-2",
  );
  assert.equal(repositoryPage("o/.github"), "https://github.com/o/.github");
  assert.equal(repositoryPage("o/a.."), "https://github.com/o/a..");
  for (const bad of [
    undefined,
    "",
    "o",
    "o/demo/extra",
    "../x/y",
    "o/ demo",
    "o/de mo",
    "-o/demo",
    "https://evil.example/x",
    "o/demo?x=1",
    "o/demo#x",
    "o/demo\n",
    "o/..",
    "o/.",
    "o/...",
  ])
    assert.equal(repositoryPage(bad), undefined, JSON.stringify(bad));
});

// MARK: words

test("the bot's machine is read as the bot's name, whatever the name holds", () => {
  assert.equal(
    named("gh is not installed on the bot's machine.", "mini"),
    "gh is not installed on mini's machine.",
  );
  assert.equal(
    named("gh on the bot's machine is not signed in.", "$& $1"),
    "gh on $& $1's machine is not signed in.",
  );
  assert.equal(
    named("This folder has no GitHub remote.", "mini"),
    "This folder has no GitHub remote.",
  );
});

test("the header's, the issues' end and the failures' words", () => {
  assert.equal(NO_BOT_HERE, "No bot is set up here");
  assert.equal(showingWords(250, 1412), "Showing the 250 newest of 1412 open issues.");
  const words = listWords(() => "GitHub");
  assert.equal(words.notSent, "The request could not be sent. Refresh to try again.");
  assert.equal(
    words.restarted("mini"),
    "mini restarted before sending the GitHub lists. Refresh to ask again.",
  );
  assert.equal(words.notRead("mini"), "mini could not read the request. Refresh to ask again.");
});

// MARK: the issues' filter

test("the closed issues are read, and a list of them that is no list is no answer", () => {
  const closedIssues = [issue({ state: "CLOSED", closedAt: "2026-12-03T00:00:00Z" })];
  assert.deepEqual(readGithub(bytes(list({ closedIssues })))?.closedIssues, closedIssues);
  assert.equal(readGithub(bytes(list({ closedIssues: {} }))), undefined);
  assert.equal(readGithub(bytes(list({ closedIssues: [{ ...issue(), title: 3 }] }))), undefined);
});

test("Closed is offered by a bot that sends the closed issues or their error, and by no older one", () => {
  const offered = (more: Record<string, unknown>) =>
    issueFilters(readGithub(bytes(list(more))) as GithubList);
  assert.deepEqual(offered({}), ["open", "progress"]);
  assert.deepEqual(offered({ errors: [{ source: "issues", message: "no" }] }), [
    "open",
    "progress",
  ]);
  assert.deepEqual(offered({ closedIssues: [] }), ["open", "progress", "closed"]);
  assert.deepEqual(offered({ errors: [{ source: "closed", message: "no" }] }), [
    "open",
    "progress",
    "closed",
  ]);
});

test("each filter lists its own issues: the open ones, those in progress among them, the closed ones", () => {
  const issues = [
    issue({ number: 1 }),
    issue({ number: 2, status: "In progress" }),
    issue({ number: 3, status: "Backlog" }),
    // A bot of before the open list sent closed ones here: they are of no filter's list.
    issue({ number: 4, state: "CLOSED", status: "In progress" }),
    issue({ number: 5, status: "In progress" }),
  ];
  const closedIssues = [
    issue({ number: 9, state: "CLOSED" }),
    issue({ number: 6, state: "CLOSED" }),
  ];
  const read = readGithub(bytes(list({ issues, closedIssues }))) as GithubList;
  const numbers = (filter: "open" | "progress" | "closed") =>
    filteredIssues(read, filter).map((one) => one.number);
  assert.deepEqual(numbers("open"), [1, 2, 3, 5]);
  assert.deepEqual(numbers("progress"), [2, 5]);
  assert.deepEqual(numbers("closed"), [9, 6], "in the bot's order");
  assert.deepEqual(filteredIssues(readGithub(bytes(list())) as GithubList, "closed"), []);
});

test("a closed issue's line says when it closed, where an open one's says when it was updated", () => {
  const now = at("2026-12-05T09:00:00Z");
  const closedAt = "2026-12-03T09:00:00Z";
  const age = ageWords(at(closedAt), now, REGION);
  assert.equal(
    issueLine(issue({ state: "CLOSED", closedAt, comments: 2 }), now, REGION),
    `#7 · opened by bob · closed ${age} · 2 comments`,
  );
  assert.equal(
    issueLine(issue({ state: "closed", closedAt }), now, REGION),
    `#7 · opened by bob · closed ${age}`,
  );
  for (const none of [undefined, null, "", "not a time"])
    assert.equal(
      issueLine(issue({ state: "CLOSED", closedAt: none }), now, REGION),
      "#7 · opened by bob",
    );
  assert.match(issueLine(issue({ closedAt }), now, REGION), /· updated /, "an open one, reopened");
});

test("an empty filter says which list is empty", () => {
  assert.deepEqual(NO_FILTERED, {
    open: "No issues.",
    progress: "No issues in progress.",
    closed: "No closed issues.",
  });
});

// MARK: what the panel keeps

function modelRig(t: TestContext, options: Parameters<typeof exchangeRig>[1] = {}) {
  const r = exchangeRig(t, options);
  return { r, model: createGithubModel(r.exchange) };
}

const BOB = { ...PLACE, bot: BOT.replaceAll("03", "07") };

/** The bot answers request `n` with `value`, and the model has read it. */
async function read(
  { r, model }: ReturnType<typeof modelRig>,
  n = 0,
  value: unknown = RECORDED,
): Promise<void> {
  await r.requests(n + 1);
  await r.echo(n);
  r.answers.fetch = [fileBytes(JSON.stringify(value))];
  r.reply(n, {
    content: { markdown: "", panel: "github" },
    files: [answerFile(0xb1 + n, "github.json")],
  });
  await until(() => model.all.of(PLACE.channel).snapshot().step === "done", `the answer ${n}`);
}

test("the request is a top level github prompt of the Panels channel, about the channel alone", async (t) => {
  const rig = modelRig(t);
  rig.model.follow(PLACE, { reload: true });
  await rig.r.requests(1);
  const [request] = rig.r.sent;
  assert.equal(request?.text, "/github");
  assert.equal(request?.panel, "github");
  assert.deepEqual(request?.about, { channel: SHOWN });
  assert.equal(request?.thread, undefined);
  await read(rig);
  assert.deepEqual(rig.model.all.of(PLACE.channel).snapshot().value, RECORDED);
});

test("nothing is asked of a bot that does not serve github", (t) => {
  const old = modelRig(t);
  old.r.profile(["files"]);
  old.model.follow(PLACE, { reload: true });
  old.model.all.of(PLACE.channel).refresh();
  assert.equal(old.model.all.of(PLACE.channel).snapshot().served, false);
  assert.equal(old.model.all.of(PLACE.channel).snapshot().step, "idle");
  assert.equal(old.r.sent.length, 0);
});

test("the panel shown again asks again; another channel or bot forgets the lists and the tab", async (t) => {
  const rig = modelRig(t);
  const { r, model } = rig;
  model.follow(PLACE, { reload: true });
  await read(rig);
  model.setTab("commits");
  model.follow(PLACE, { reload: true });
  await r.requests(2);
  assert.equal(model.get().tab, "commits");
  assert.ok(
    model.all.of(PLACE.channel).snapshot().value,
    "the old list stays while the new one is asked",
  );
  assert.equal(keptAt(model.get(), PLACE), model.get());
  assert.equal(keptAt(model.get(), BOB).tab, "pulls");
  r.devices();
  model.follow(BOB);
  assert.equal(model.all.of(PLACE.channel).snapshot().value, undefined);
  assert.equal(model.get().tab, "pulls");
});

test("the issues' filter stays over the tabs, and starts on Open when the panel appears and on another bot", async (t) => {
  const { r, model } = modelRig(t);
  model.follow(PLACE, { reload: true });
  await r.requests(1);
  assert.equal(model.get().filter, "open");
  model.setFilter("closed");
  model.setTab("commits");
  model.setTab("issues");
  model.follow(PLACE);
  assert.equal(model.get().filter, "closed");
  assert.equal(keptAt(model.get(), BOB).filter, "open");
  model.follow(PLACE, { reload: true });
  assert.equal(model.get().filter, "open", "the panel appears again");
  assert.equal(model.get().tab, "issues", "the tab is kept, as before");
  model.setFilter("progress");
  model.follow(BOB);
  assert.equal(model.get().filter, "open");
});

test("after an issue was created the filter is Open, where the new issue is listed; another place's leaves it", async (t) => {
  const { r, model } = modelRig(t);
  model.follow(PLACE, { reload: true });
  await r.requests(1);
  model.setFilter("closed");
  model.refreshed(BOB);
  assert.equal(model.get().filter, "closed");
  model.refreshed(PLACE);
  assert.equal(model.get().filter, "open");
});

test("with no bot nothing is asked", (t) => {
  const { r, model } = modelRig(t);
  model.follow(undefined, { reload: true });
  model.refresh();
  assert.equal(model.all.of(PLACE.channel).snapshot().step, "idle");
  assert.equal(r.sent.length, 0);
});

test("a list that cannot be read keeps the old one and says so", async (t) => {
  const rig = modelRig(t);
  const { r, model } = rig;
  model.follow(PLACE);
  await read(rig);
  model.all.of(PLACE.channel).refresh();
  await r.requests(2);
  await r.echo(1);
  r.answers.fetch = [fileBytes("not json")];
  r.reply(1, {
    content: { markdown: "", panel: "github" },
    files: [answerFile(0xc2, "github.json")],
  });
  await until(() => model.all.of(PLACE.channel).snapshot().step === "failed", "unreadable");
  assert.equal(
    model.all.of(PLACE.channel).snapshot().sentence,
    "The GitHub lists could not be read.",
  );
  assert.deepEqual(model.all.of(PLACE.channel).snapshot().value, RECORDED);
});

test("the list is asked again from outside only while the panel is still about that place", async (t) => {
  const rig = modelRig(t);
  const { r, model } = rig;
  model.refreshed(PLACE);
  assert.equal(r.sent.length, 0, "a panel never shown has nothing to ask again");
  model.follow(PLACE);
  await read(rig);
  model.refreshed(BOB);
  assert.equal(model.all.of(PLACE.channel).snapshot().step, "done");
  // The thread of a form's place is no part of the lists' place.
  model.refreshed({ ...PLACE, thread: "ab12" });
  await r.requests(2);
  assert.ok(SERVED.includes("github"));
});

test("the lists' failures name the repository's host, and none where no host is known", () => {
  for (const [name, lists] of [
    ["Forge", "the Forge lists"],
    [null, "the lists"],
  ] as const) {
    const words = listWords(() => name);
    assert.equal(words.unreadable, `T${lists.slice(1)} could not be read.`);
    assert.equal(
      words.restarted("mini"),
      `mini restarted before sending ${lists}. Refresh to ask again.`,
    );
  }
  assert.equal(listWords(() => "GitHub").unreadable, "The GitHub lists could not be read.");
});

test("a card's noun and its button take the host's words, GitHub's as they were", () => {
  assert.equal(changeNoun(GITHUB), "pull request");
  assert.equal(openOn(GITHUB), "Open on GitHub");
  assert.equal(changeNoun(FORGE), "merge request");
  assert.equal(openOn(FORGE), "Open on Forge");
  assert.equal(changeNoun(null), "change request");
  assert.equal(openOn(null), "Open in the browser");
});

/** The bot answers request `n` with bytes that are no list, and the model says so. */
async function unreadable({ r, model }: ReturnType<typeof modelRig>, n: number): Promise<string> {
  await r.requests(n + 1);
  await r.echo(n);
  r.answers.fetch = [fileBytes("not json")];
  r.reply(n, {
    content: { markdown: "", panel: "github" },
    files: [answerFile(0xc1 + n, "github.json")],
  });
  await until(() => model.all.of(PLACE.channel).snapshot().step === "failed", "unreadable");
  return model.all.of(PLACE.channel).snapshot().sentence ?? "";
}

test("the model names the host of the lists it holds: in its tab's name and in a list it cannot read", async (t) => {
  for (const [host, name, sentence] of [
    [undefined, "GitHub", "The GitHub lists could not be read."],
    [GITHUB, "GitHub", "The GitHub lists could not be read."],
    [FORGE, "Forge", "The Forge lists could not be read."],
    [null, null, "The lists could not be read."],
  ] as const) {
    const rig = modelRig(t);
    assert.equal(rig.model.hostName(PLACE), undefined, "none before an answer");
    rig.model.follow(PLACE);
    await read(rig, 0, list(host === undefined ? {} : { host }));
    assert.equal(rig.model.hostName(PLACE), name, String(name));
    rig.model.all.of(PLACE.channel).refresh();
    assert.equal(await unreadable(rig, 1), sentence);
  }
});

test("before an answer the lists are GitHub's where the bot's state says so, and of no host where it does not", async (t) => {
  for (const [hosted, sentence] of [
    [true, "The GitHub lists could not be read."],
    [false, "The lists could not be read."],
  ] as const) {
    const r = exchangeRig(t);
    const model = createGithubModel(r.exchange, () => hosted);
    model.follow(PLACE);
    assert.equal(await unreadable({ r, model }, 0), sentence);
  }
});
