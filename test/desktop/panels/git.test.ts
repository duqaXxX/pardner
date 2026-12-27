/**
 * The rules of a thread's Git view (code host design 6.1): the dot of the head's icon, the account it says in words, and the view's
 * groups and rows with what a press on each opens. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { checksDot, gitAccount, gitView } from "../../../app/pages/panels/git/content.ts";
import type {
  DoneCommit,
  DoneItem,
  DoneRepository,
  WorkDone,
} from "../../../src/protocol/work-done.ts";

const HUB = { name: "GitHub", change: "pull request", sign: "#" };
const LAB = { name: "GitLab", change: "merge request", sign: "!" };
const REGION = { locale: "en-GB", timeZone: "UTC" };
const NOW = Date.parse("2026-12-27T18:00:00Z");
const at = (clock: string, day = "27") => Date.parse(`2026-12-${day}T${clock}:00Z`);

const checks = (failing: number, pending: number, passed = 1) => ({
  failing,
  pending,
  passed,
  all: failing + pending + passed,
});

const pull = (number: number, more: Partial<DoneItem> = {}): DoneItem => ({
  kind: "change",
  number,
  did: ["opened"],
  state: "open",
  title: `Request ${number}`,
  url: `https://github.com/example/shop/pull/${number}`,
  own: true,
  ...more,
});
const issue = (number: number, more: Partial<DoneItem> = {}): DoneItem => ({
  kind: "issue",
  number,
  did: ["commented"],
  state: "open",
  title: `Issue ${number}`,
  url: `https://github.com/example/shop/issues/${number}`,
  ...more,
});
const commit = (sha: string, clock: string, more: Partial<DoneCommit> = {}): DoneCommit => ({
  sha: sha.padEnd(40, "0"),
  subject: `Commit ${sha}`,
  branch: "fix/retry",
  time: at(clock),
  ...more,
});

const repository = (more: Partial<DoneRepository> = {}): DoneRepository => ({
  name: "example/shop",
  host: HUB,
  panel: true,
  commits: [],
  items: [],
  ...more,
});

/** What was done, the counts taken from the repositories unless given. */
function done(repositories: readonly DoneRepository[], counts: Partial<WorkDone> = {}): WorkDone {
  const items = repositories.flatMap((one) => one.items);
  return {
    commits: repositories.reduce((sum, one) => sum + one.commits.length, 0),
    items: items.length,
    issues: items.filter((one) => one.kind === "issue").length,
    repositories,
    ...counts,
  };
}
const withItems = (...items: DoneItem[]) => done([repository({ items })]);

// MARK: the dot

test("the dot speaks of the checks of the thread's own open change requests: failed, else pending, else passed", () => {
  assert.equal(checksDot(withItems(pull(1, { checks: checks(0, 0) }))), "ok");
  assert.equal(checksDot(withItems(pull(1, { checks: checks(0, 2) }))), "running");
  assert.equal(checksDot(withItems(pull(1, { checks: checks(1, 2) }))), "bad");
  assert.equal(
    checksDot(withItems(pull(1, { checks: checks(0, 1) }), pull(2, { checks: checks(1, 0) }))),
    "bad",
    "one failed among several",
  );
  assert.equal(
    checksDot(withItems(pull(1, { checks: checks(0, 0) }), pull(2, { checks: checks(0, 1) }))),
    "running",
  );
});

test("there is no dot with nothing recorded, no own open change request or no checks", () => {
  assert.equal(checksDot(undefined), undefined);
  assert.equal(checksDot(done([])), undefined);
  assert.equal(checksDot(withItems(pull(1))), undefined, "no checks");
  const { own: _own, ...theirs } = pull(1, { checks: checks(1, 0) });
  assert.equal(checksDot(withItems(theirs)), undefined, "only commented or reviewed");
  assert.equal(checksDot(withItems(pull(1, { state: "merged", checks: checks(1, 0) }))), undefined);
  assert.equal(checksDot(withItems(pull(1, { state: "closed", checks: checks(1, 0) }))), undefined);
});

// MARK: the account in words

test("the account says nothing is recorded where nothing is", () => {
  assert.equal(gitAccount(undefined), "Git: nothing recorded");
  assert.equal(gitAccount(done([])), "Git: nothing recorded");
});

test("the account says the commits, and that they are not pushed only where every one is listed and none is", () => {
  const commits = [commit("a1", "14:00"), commit("b2", "14:05")];
  assert.equal(gitAccount(done([repository({ commits })])), "Git: 2 commits, not pushed");
  assert.equal(
    gitAccount(done([repository({ commits: [commit("a1", "14:00", { pushed: true })] })])),
    "Git: 1 commit",
  );
  assert.equal(
    gitAccount(
      done([repository({ commits: [...commits, commit("c3", "14:09", { pushed: true })] })]),
    ),
    "Git: 3 commits",
  );
  assert.equal(
    gitAccount(done([repository({ commits })], { commits: 45 })),
    "Git: 45 commits",
    "the older ones are not listed, so nothing is said of them",
  );
});

test("the account names each change request with where it stands, and counts the issues", () => {
  const commits = [commit("a1", "14:00", { pushed: true })];
  const of = (...items: DoneItem[]) => gitAccount(done([repository({ commits, items })]));
  assert.equal(
    of(pull(42, { checks: checks(0, 2) }), issue(31), issue(57)),
    "Git: 1 commit · pull request #42 checks running · 2 issues",
  );
  assert.equal(
    of(pull(42, { checks: checks(0, 0) })),
    "Git: 1 commit · pull request #42 checks passed",
  );
  assert.equal(
    of(pull(42, { checks: checks(1, 2) })),
    "Git: 1 commit · pull request #42, 1 check failed",
  );
  assert.equal(
    of(pull(42, { checks: checks(2, 0) })),
    "Git: 1 commit · pull request #42, 2 checks failed",
  );
  assert.equal(of(pull(42, { state: "merged" })), "Git: 1 commit · pull request #42 merged");
  assert.equal(of(pull(42, { state: "closed" })), "Git: 1 commit · pull request #42 closed");
  assert.equal(of(pull(42), issue(31)), "Git: 1 commit · pull request #42 · 1 issue");
  const { own: _own, ...theirs } = pull(9, { checks: checks(1, 0) });
  assert.equal(of(theirs), "Git: 1 commit · pull request #9", "its checks are not this thread's");
});

test("over three change requests are counted, with the state the dot shows", () => {
  const four = [1, 2, 3, 4].map((n) => pull(n, { checks: checks(0, n === 4 ? 1 : 0) }));
  assert.equal(gitAccount(withItems(...four)), "Git: 4 pull requests, checks running");
  assert.equal(gitAccount(withItems(...[1, 2, 3, 4].map((n) => pull(n)))), "Git: 4 pull requests");
  assert.equal(
    gitAccount(done([repository({ items: [pull(1)] })], { items: 36, issues: 30 })),
    "Git: 6 pull requests · 30 issues",
    "those not listed are counted",
  );
});

test("the account and the rows take the host's words and sign", () => {
  const lab = done([repository({ host: LAB, items: [pull(7, { checks: checks(0, 1) })] })]);
  assert.equal(gitAccount(lab), "Git: merge request !7 checks running");
  const [section] = gitView(lab, false, NOW, REGION).sections;
  assert.equal(section?.changes?.heading, "Merge requests");
  assert.equal(section?.changes?.rows[0]?.label, "!7");
});

// MARK: the view

test("a thread with nothing recorded has no section", () => {
  assert.deepEqual(gitView(undefined, true, NOW, REGION), { sections: [], left: [] });
  assert.deepEqual(gitView(done([]), true, NOW, REGION), { sections: [], left: [] });
});

test("the view lists change requests, issues and the commits by branch with pushed or not", () => {
  const view = gitView(
    done([
      repository({
        items: [issue(31), pull(42)],
        commits: [
          commit("d4", "14:31"),
          commit("c3", "14:15", { pushed: true }),
          commit("b2", "14:09", { pushed: true, branch: "other" }),
          commit("a1", "14:02", { pushed: true }),
          { sha: "e5".padEnd(40, "0"), time: at("13:00", "26") },
        ],
      }),
    ]),
    true,
    NOW,
    REGION,
  );
  const [section, ...rest] = view.sections;
  assert.deepEqual(rest, []);
  assert.equal(section?.name, undefined, "one repository needs no name");
  assert.equal(section?.stale, undefined);
  assert.equal(section?.changes?.heading, "Pull requests");
  assert.deepEqual(
    section?.changes?.rows.map(({ label, title }) => [label, title]),
    [["#42", "Request 42"]],
  );
  assert.equal(section?.issues?.heading, "Issues");
  assert.deepEqual(
    section?.issues?.rows.map(({ label, title, words }) => [label, title, words]),
    [["#31", "Issue 31", "commented"]],
  );
  assert.deepEqual(
    section?.commits.map(({ heading, rows }) => [
      heading,
      rows.map(({ sha, subject, time }) => [sha, subject, time]),
    ]),
    [
      ["Commits on fix/retry, not pushed", [["d400000", "Commit d4", "14:31"]]],
      [
        "Commits on fix/retry, pushed",
        [
          ["c300000", "Commit c3", "14:15"],
          ["a100000", "Commit a1", "14:02"],
        ],
      ],
      ["Commits on other, pushed", [["b200000", "Commit b2", "14:09"]]],
      ["Commits, not pushed", [["e500000", undefined, "yesterday 13:00"]]],
    ],
  );
  assert.deepEqual(view.left, []);
});

test("repositories are named where the thread touched more than one", () => {
  const view = gitView(
    done([
      repository({ commits: [commit("a1", "14:00")] }),
      repository({ name: "example/warehouse", items: [issue(8)] }),
    ]),
    true,
    NOW,
    REGION,
  );
  assert.deepEqual(
    view.sections.map(({ name }) => name),
    ["example/shop", "example/warehouse"],
  );
  assert.equal(view.sections[1]?.changes, undefined);
  assert.deepEqual(view.sections[1]?.commits, []);
});

test("a repository whose host is not read says since when", () => {
  const stale = (one: DoneRepository["stale"]) =>
    gitView(done([repository({ stale: one, items: [issue(1)] })]), true, NOW, REGION).sections[0]
      ?.stale;
  assert.equal(
    stale({ at: at("14:02") }),
    "GitHub cannot be read: the states below are as last read, 14:02.",
  );
  assert.equal(stale({}), "GitHub cannot be read: the states below are the last ones read.");
});

test("what the field does not list is counted in a sentence", () => {
  const shop = repository({ commits: [commit("a1", "14:00")], items: [pull(1), issue(2)] });
  assert.deepEqual(gitView(done([shop], { commits: 45, items: 40 }), true, NOW, REGION).left, [
    "The newest 1 of 45 commits are listed.",
    "The newest 2 of 40 pull requests and issues are listed.",
  ]);
});

test("a change request says its checks, its review and whether it is merged", () => {
  const pills = (more: Partial<DoneItem>) =>
    gitView(withItems(pull(1, more)), true, NOW, REGION).sections[0]?.changes?.rows[0]?.pills.map(
      ({ text, tone }) => [text, tone],
    );
  assert.deepEqual(pills({}), []);
  assert.deepEqual(pills({ checks: checks(0, 0, 3) }), [["Checks passed", "good"]]);
  assert.deepEqual(pills({ checks: checks(0, 2, 3) }), [["Checks pending 3/5", "pending"]]);
  assert.deepEqual(pills({ checks: checks(2, 1) }), [["2 checks failing", "bad"]]);
  assert.deepEqual(pills({ review: "CHANGES_REQUESTED" }), [["Changes requested", "bad"]]);
  assert.deepEqual(pills({ review: "REVIEW_REQUIRED", approvals: 1 }), [
    ["Review required", "pending"],
    ["1 approval", "good"],
  ]);
  assert.deepEqual(pills({ approvals: 2 }), [["2 approvals", "good"]]);
  assert.deepEqual(pills({ review: "APPROVED", approvals: 2 }), [["Approved", "good"]]);
  assert.deepEqual(pills({ review: "A_LATER_WORD", approvals: 0 }), []);
  assert.deepEqual(pills({ state: "merged", checks: checks(0, 0), review: "APPROVED" }), [
    ["Merged", "merged"],
  ]);
  assert.deepEqual(pills({ state: "closed" }), [["Closed", "neutral"]]);
});

test("an issue says what the thread did to it, and where it stands when that says otherwise", () => {
  const words = (did: string[], state: string) =>
    gitView(withItems(issue(1, { did, state })), true, NOW, REGION).sections[0]?.issues?.rows[0]
      ?.words;
  assert.equal(words(["opened"], "open"), "opened");
  assert.equal(words(["commented", "closed"], "closed"), "commented, closed");
  assert.equal(words(["commented"], "closed"), "commented, now closed");
  assert.equal(words(["closed"], "open"), "closed, now open");
  assert.equal(words(["closed", "reopened"], "open"), "closed, reopened");
  assert.equal(words([], "open"), "");
  assert.equal(words(["a later deed"], "open"), "a later deed");
});

test("a title, a subject and a branch show their hidden code points", () => {
  const view = gitView(
    done([
      repository({
        items: [issue(1, { title: "a‮b" })],
        commits: [commit("a1", "14:00", { subject: "c‮d", branch: "e‮f" })],
      }),
    ]),
    true,
    NOW,
    REGION,
  );
  const [section] = view.sections;
  const all = [
    section?.issues?.rows[0]?.title,
    section?.commits[0]?.rows[0]?.subject,
    section?.commits[0]?.heading,
  ].join();
  assert.ok(!all.includes("‮"), all);
});

// MARK: what a press opens

test("in the column an item and a commit of a repository the panel serves open their card", () => {
  const shop = repository({ items: [issue(1)], commits: [commit("a1", "14:00")] });
  const [section] = gitView(done([shop]), true, NOW, REGION).sections;
  assert.deepEqual(section?.issues?.rows[0]?.opens, { is: "card" });
  assert.deepEqual(section?.commits[0]?.rows[0]?.opens, { is: "card" });
});

test("elsewhere an item opens its page and a commit is text", () => {
  const shop = repository({ items: [issue(1)], commits: [commit("a1", "14:00")] });
  const { panel: _panel, ...other } = shop;
  const page = { is: "page", url: "https://github.com/example/shop/issues/1" };
  for (const [cards, one] of [
    [false, shop],
    [true, other],
    [false, other],
  ] as const) {
    const [section] = gitView(done([one]), cards, NOW, REGION).sections;
    assert.deepEqual(section?.issues?.rows[0]?.opens, page);
    assert.equal(section?.commits[0]?.rows[0]?.opens, undefined);
  }
});

test("an item with no address a link may open has the page of its repository and number, on github.com alone", () => {
  const opens = (url: string | undefined, more: Partial<DoneRepository>, one = issue(1)) => {
    const { url: _url, ...bare } = one;
    const item = url === undefined ? bare : { ...bare, url };
    const drawn = gitView(done([repository({ ...more, items: [item] })]), false, NOW, REGION);
    const [section] = drawn.sections;
    return (section?.issues ?? section?.changes)?.rows[0]?.opens;
  };
  const page = (path: string) => ({ is: "page", url: `https://github.com/example/shop/${path}` });
  for (const url of [undefined, "http://example.com/1", "javascript:alert(1)"]) {
    assert.deepEqual(opens(url, { domain: "github.com" }), page("issues/1"));
    // Another host's pages are not known from its name.
    assert.equal(opens(url, { domain: "ghe.example" }), undefined);
    assert.equal(opens(url, {}), undefined);
  }
  assert.deepEqual(opens(undefined, { domain: "github.com" }, pull(7)), page("pull/7"));
  assert.equal(opens(undefined, { domain: "github.com", name: "no repository" }), undefined);
});

test("two repositories of one name are told apart by their hosts", () => {
  const items = [issue(1)];
  const names = (...repositories: DoneRepository[]) =>
    gitView(done(repositories), true, NOW, REGION).sections.map(({ name }) => name);
  assert.deepEqual(
    names(
      repository({ domain: "github.com", items }),
      repository({ domain: "lab.example", items }),
      repository({ domain: "github.com", name: "example/other", items }),
    ),
    ["github.com/example/shop", "lab.example/example/shop", "example/other"],
  );
  // A host with no dot and a path of one part is written as the channel's view names it.
  assert.deepEqual(
    names(
      repository({ domain: "myalias", name: "demo", items }),
      repository({ domain: "lab.example", name: "demo", items }),
    ),
    ["myalias:demo", "lab.example/demo"],
  );
  // Two clones of one repository have one name and one host.
  assert.deepEqual(
    names(repository({ domain: "github.com", items }), repository({ domain: "github.com", items })),
    ["example/shop", "example/shop"],
  );
});

test("a host's words that a bot sends are written with their hidden code points marked, in the account and in the view", () => {
  const host = { name: "Fo\u202Erge", change: "merge\u202E request", sign: "\u202E!" };
  const marked = "merge[U+202E] request";
  const some = done([repository({ host, items: [pull(5, { own: undefined })] })]);
  assert.equal(gitAccount(some), `Git: ${marked} [U+202E]!5`);
  const many = done([
    repository({ host, items: [1, 2, 3, 4].map((n) => pull(n, { own: undefined })) }),
  ]);
  assert.equal(gitAccount(many), `Git: 4 ${marked}s`);
  const view = gitView(some, false, NOW, REGION);
  assert.equal(view.sections[0]?.changes?.rows[0]?.label, "[U+202E]!5");
});
