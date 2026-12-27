/**
 * The issue and pull request card's rules (P8 plan 4): the bot's answer decoded,
 * the lines of the header, the checks, where a reference opens, and the card's model over the exchange: its request, the answer matched
 * to the item shown, the cache, the arrows, the 15 s recheck of a pending check and every closing ending both. Synthetic content.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { CARD_CACHE } from "../../../app/pages/panels/github/card-reader.ts";
import {
  CHECKS_MS,
  checkRow,
  commentHeading,
  createItemCard,
  drawsAsText,
  earlierWords,
  filesNotListed,
  hasPendingCheck,
  headerLines,
  type ItemDetail,
  itemAddress,
  moreFilesWords,
  readItem,
  referenceLabel,
  referenceOpens,
} from "../../../app/pages/panels/github/item.ts";
import {
  type GithubIssue,
  type GithubList,
  type GithubPull,
  githubDate,
} from "../../../app/pages/panels/github/list.ts";
import { createGithubModel } from "../../../app/pages/panels/github/model.ts";
import { dateTime } from "../../../app/pages/shared/reading/naming.ts";
import { answerFile, BOT, exchangeRig, fileBytes, PLACE, SERVED, SHOWN, until } from "./rig.ts";

const bytes = (value: unknown) =>
  new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));

const RECORDED = (
  JSON.parse(
    readFileSync(join(import.meta.dirname, "../../chat/relay/panel-answers.json"), "utf8"),
  ) as { cases: { name: string; blob: unknown }[] }
).cases;
const recorded = (name: string) => RECORDED.find((one) => one.name === name)?.blob;

const at = (iso: string) => dateTime(githubDate(iso) as number);
const OPENED = "2026-11-30T08:30:00Z";
const UPDATED = "2026-12-01T09:00:00Z";

/** The bot's answer for one item, with what a test changes. */
function detail(
  item: "issue" | "pull",
  number: number,
  more: Record<string, unknown> = {},
): Record<string, unknown> {
  const shared = {
    item,
    number,
    title: `Title ${number}`,
    state: "OPEN",
    author: "bob",
    assignees: ["carol"],
    labels: [{ name: "bug", color: "d73a4a" }],
    milestone: "v2",
    createdAt: OPENED,
    updatedAt: UPDATED,
    closedAt: "",
    url: `https://github.com/o/demo/${item === "issue" ? "issues" : "pull"}/${number}`,
    body: "Body",
    bodyCut: false,
    comments: [],
    earlier: 0,
  };
  const own =
    item === "issue"
      ? { stateReason: "", closedBy: [] }
      : {
          isDraft: false,
          headRefName: "feat",
          baseRefName: "main",
          mergedAt: "",
          additions: 12,
          deletions: 3,
          changedFiles: 2,
          reviewDecision: "",
          checks: "passed",
          closes: [],
          files: [
            { path: "src/a.ts", added: 12, removed: 0 },
            { path: "src/b.ts", added: 0, removed: 3 },
          ],
        };
  return { ...shared, ...own, ...more };
}

const read = (value: unknown): ItemDetail => {
  const read = readItem(bytes(value));
  assert.ok(read, JSON.stringify(value));
  return read;
};

const issue = (number: number, more: Partial<GithubIssue> = {}): GithubIssue => ({
  number,
  title: `Issue ${number}`,
  state: "OPEN",
  labels: [],
  author: "bob",
  comments: 0,
  updatedAt: UPDATED,
  body: `Copy ${number}`,
  url: `https://github.com/o/demo/issues/${number}`,
  ...more,
});

const pull = (number: number, more: Partial<GithubPull> = {}): GithubPull => ({
  number,
  title: `Pull ${number}`,
  author: "alice",
  updatedAt: UPDATED,
  isDraft: false,
  headRefName: "feat",
  baseRefName: "main",
  reviewDecision: "",
  checks: "passed",
  url: `https://github.com/o/demo/pull/${number}`,
  ...more,
});

const list = (more: Partial<GithubList> = {}): GithubList => ({
  repository: "o/demo",
  readAt: 1_700_000_000_000,
  prs: [pull(18)],
  issues: [issue(4), issue(5)],
  commits: [{ sha: "a".repeat(40), author: "Ada", date: UPDATED, subject: "Commit" }],
  errors: [],
  ...more,
});

const check = (name: string, state: string, more: Record<string, unknown> = {}) => ({
  name,
  workflow: "CI",
  state,
  startedAt: "2026-12-01T09:50:00Z",
  completedAt: "2026-12-01T09:52:05Z",
  url: "https://github.com/o/demo/actions/runs/1",
  ...more,
});
const PENDING = { checkList: [check("build", "pending", { completedAt: "" })] };

// MARK: the answer

test("the blobs the bot's code writes are read with all they hold", () => {
  for (const name of [
    "github-item issue",
    "github-item pull",
    "github-item with a thread too large to show",
  ]) {
    assert.ok(recorded(name), `the fixture has ${name}`);
    assert.deepEqual(readItem(bytes(recorded(name))), recorded(name), name);
  }
});

test("each kind has its own fields, a later bot's are skipped and an absent optional one is fine", () => {
  const reviewed = { author: "carol", body: "", createdAt: UPDATED, minimized: true, cut: false };
  const pr = read(
    detail("pull", 8, { comments: [{ ...reviewed, url: "", state: "APPROVED" }], later: 1 }),
  );
  assert.equal(pr.comments[0]?.state, "APPROVED");
  assert.deepEqual(
    pr.files?.map((one) => one.path),
    ["src/a.ts", "src/b.ts"],
  );
  assert.equal(pr.checkList, undefined, "a bot that sends no list");
  assert.equal(hasPendingCheck(pr), false);
  const bare = read(detail("issue", 7, { status: null, closedBy: null }));
  assert.equal(headerLines(bare, {}).length, 3);
});

test("a check with fewer fields reads empty, and the card keeps its other fields", () => {
  const item = read(detail("pull", 8, { checkList: [{ name: "build", state: "pass" }, {}] }));
  assert.equal(item.title, "Title 8");
  const empty = { name: "", workflow: "", state: "", startedAt: "", completedAt: "", url: "" };
  assert.deepEqual(item.checkList, [{ ...empty, name: "build", state: "pass" }, empty]);
});

test("bytes that are no card read as none", () => {
  const missing = detail("issue", 7);
  delete missing.title;
  const bad: unknown[] = [
    "",
    "not json",
    "null",
    "[]",
    { item: "issue" },
    missing,
    { ...detail("issue", 7), number: "7" },
    { ...detail("issue", 7), comments: [null] },
    { ...detail("issue", 7), closedBy: [{ number: 1 }] },
    { ...detail("pull", 8), files: {} },
    { ...detail("pull", 8), checkList: [1] },
    { ...detail("pull", 8), isDraft: "no" },
  ];
  for (const value of bad) assert.equal(readItem(bytes(value)), undefined, JSON.stringify(value));
});

// MARK: the lines

const words = (value: Record<string, unknown>) =>
  headerLines(read(value), {}).map(({ pills, text }): [string[], string] => [
    pills.map((one) => one.text),
    text,
  ]);

test("an issue's lines say its state, its status, who opened it and its fields", () => {
  assert.ok(
    !JSON.stringify(words(detail("issue", 7, { state: "CLOSED", status: "In progress" }))).includes(
      "In progress",
    ),
    "a closed issue keeps its status and is not in progress",
  );
  assert.deepEqual(words(detail("issue", 7, { status: "In progress" })), [
    [["Open", "In progress"], `opened by bob on ${at(OPENED)} · updated ${at(UPDATED)}`],
    [["bug"], ""],
    [[], "Assignees: carol · Milestone: v2"],
  ]);
  const gone = { state: "CLOSED", stateReason: "NOT_PLANNED", createdAt: "", author: "" };
  const none = { labels: [], assignees: [], milestone: "", updatedAt: "x" };
  assert.deepEqual(words(detail("issue", 7, { ...gone, ...none })), [
    [["Closed as not planned"], ""],
    [[], "Assignees: — · Milestone: —"],
  ]);
  const duplicate = detail("issue", 7, { state: "CLOSED", stateReason: "DUPLICATE" });
  assert.deepEqual(words(duplicate)[0]?.[0], ["Closed as duplicate"]);
  const closedAt = "2026-12-02T10:00:00Z";
  const done = detail("issue", 7, { state: "CLOSED", stateReason: "COMPLETED", closedAt });
  assert.deepEqual(words(done)[0], [
    ["Closed"],
    `opened by bob on ${at(OPENED)} · closed ${at(closedAt)} · updated ${at(UPDATED)}`,
  ]);
  assert.equal(
    words(detail("issue", 7, { closedAt }))[0]?.[1],
    `opened by bob on ${at(OPENED)} · updated ${at(UPDATED)}`,
    "an open issue says nothing of a closedAt",
  );
  assert.equal(
    words(detail("issue", 7, { author: "" }))[0]?.[1],
    `opened on ${at(OPENED)} · updated ${at(UPDATED)}`,
  );
  assert.equal(
    words(detail("issue", 7, { createdAt: "" }))[0]?.[1],
    `opened by bob · updated ${at(UPDATED)}`,
  );
});

test("a pull request's lines say its state, branches, dates, checks, review and size", () => {
  const draft = { isDraft: true, reviewDecision: "CHANGES_REQUESTED", checks: "failing 2" };
  assert.deepEqual(words(detail("pull", 8, { ...draft, changedFiles: 1 })), [
    [["Open", "Draft"], "feat → main"],
    [[], `opened by bob on ${at(OPENED)} · updated ${at(UPDATED)}`],
    [[], "Checks: failing 2 · Review: changes requested · +12 −3 in 1 file"],
    [["bug"], ""],
    [[], "Assignees: carol · Milestone: v2"],
  ]);
  const ended = "2026-12-03T10:00:00Z";
  const merged = words(detail("pull", 8, { state: "MERGED", mergedAt: ended, closedAt: ended }));
  assert.deepEqual(merged[0]?.[0], ["Merged"]);
  // Purple, as the Git view draws the request this card opens from.
  const [state] = headerLines(read(detail("pull", 8, { state: "MERGED", mergedAt: ended })), {});
  assert.equal(state?.pills[0]?.tone, "merged");
  assert.equal(merged[1]?.[1], `opened by bob on ${at(OPENED)} · Merged on ${at(ended)}`);
  assert.equal(
    merged[2]?.[1],
    "Checks: passed · +12 −3 in 2 files",
    "no review without a decision",
  );
  const closed = words(detail("pull", 8, { state: "CLOSED", closedAt: ended, headRefName: "" }));
  assert.deepEqual(closed[0], [["Closed"], ""]);
  assert.equal(closed[1]?.[1], `opened by bob on ${at(OPENED)} · Closed on ${at(ended)}`);
  assert.equal(
    words(detail("pull", 8, { checks: "" }))[2]?.[1],
    "Checks: none · +12 −3 in 2 files",
  );
  const review = (reviewDecision: string) => words(detail("pull", 8, { reviewDecision }))[2]?.[1];
  assert.match(review("APPROVED") ?? "", /Review: approved/);
  assert.match(review("REVIEW_REQUIRED") ?? "", /Review: required/);
  assert.match(review("SOMETHING_NEW") ?? "", /Review: something new/);
});

test("the answer's labels are pills in their colours, neutral without a valid one", () => {
  const labels = [
    { name: "bug", color: "d73a4a" },
    { name: "ui", color: "" },
    { name: "odd", color: "red;x" },
  ];
  for (const kind of ["issue", "pull"] as const) {
    const tagged = headerLines(read(detail(kind, 7, { labels })), {}).at(-2);
    assert.deepEqual(
      tagged?.pills,
      [
        { text: "bug", tone: "neutral", color: "d73a4a" },
        { text: "ui", tone: "neutral" },
        { text: "odd", tone: "neutral" },
      ],
      kind,
    );
  }
  assert.deepEqual(headerLines(read(detail("issue", 7, { labels: [] })), {}).at(-1)?.pills, []);
});

test("before the answer the header is the list's copy, and a lone card has none", () => {
  const labels = [
    { name: "bug", color: "d73a4a" },
    { name: "ui", color: "" },
  ];
  const copy = (comments: number) =>
    headerLines(undefined, { issue: issue(4, { labels, comments, status: "In progress" }) });
  const [line, ...rest] = copy(2);
  assert.equal(rest.length, 0);
  assert.deepEqual(
    line?.pills.map((one) => one.text),
    ["Open", "In progress", "bug", "ui"],
  );
  assert.deepEqual(line?.pills.slice(1), [
    { text: "In progress", tone: "pending" },
    { text: "bug", tone: "neutral", color: "d73a4a" },
    { text: "ui", tone: "neutral" },
  ]);
  assert.equal(line?.text, `opened by bob · updated ${at(UPDATED)} · 2 comments`);
  assert.match(copy(1)[0]?.text ?? "", /· 1 comment$/);
  assert.doesNotMatch(copy(0)[0]?.text ?? "", /comment/);
  const [row] = headerLines(undefined, { pull: pull(18, { isDraft: true }) });
  assert.deepEqual(
    row?.pills.map((one) => one.text),
    ["Checks passed", "Draft"],
  );
  assert.equal(row?.text, `opened by alice · updated ${at(UPDATED)} · feat → main`);
  assert.deepEqual(headerLines(undefined, {}), []);
});

test("a comment's heading names its author, the state of a review and the date", () => {
  const heading = (more: { author?: string; state?: string; createdAt?: string }) =>
    commentHeading({ author: "carol", createdAt: UPDATED, ...more });
  assert.equal(heading({}), `carol · ${at(UPDATED)}`);
  assert.equal(heading({ state: "APPROVED" }), `carol · approved · ${at(UPDATED)}`);
  assert.equal(
    heading({ state: "CHANGES_REQUESTED" }),
    `carol · requested changes · ${at(UPDATED)}`,
  );
  assert.equal(heading({ state: "COMMENTED" }), `carol · commented · ${at(UPDATED)}`);
  assert.equal(heading({ state: "DISMISSED" }), `carol · dismissed · ${at(UPDATED)}`);
  assert.equal(heading({ state: "PENDING" }), `carol · pending · ${at(UPDATED)}`);
  assert.equal(heading({ author: "" }), at(UPDATED), "a deleted account has no name to show");
});

test("the files and the earlier comments left out are counted", () => {
  const files = (changedFiles: number) => filesNotListed(read(detail("pull", 8, { changedFiles })));
  assert.deepEqual([files(252), files(3), files(2), files(1)], [250, 1, 0, 0]);
  assert.equal(moreFilesWords(250), "250 more files");
  assert.equal(moreFilesWords(1), "1 more file");
  assert.equal(earlierWords(1), "1 earlier comment not shown");
  assert.equal(earlierWords(12), "12 earlier comments not shown");
});

test("a reference of this repository opens the other kind's card, another opens its https page", () => {
  const of = (repository: string, url = "https://github.com/other/tools/pull/4") => ({
    number: 4,
    repository,
    url,
  });
  const here = read(detail("issue", 7));
  assert.deepEqual(referenceOpens(here, of("O/Demo"), "o/demo"), {
    is: "card",
    item: { is: "pull", number: 4 },
  });
  assert.deepEqual(referenceOpens(read(detail("pull", 8)), of("o/demo"), "o/demo"), {
    is: "card",
    item: { is: "issue", number: 4 },
  });
  const page = (url: string) => ({ is: "page", url });
  assert.deepEqual(
    referenceOpens(here, of("other/tools"), "o/demo"),
    page("https://github.com/other/tools/pull/4"),
  );
  assert.deepEqual(
    referenceOpens(here, of("", "https://github.com/x/y/pull/4"), "o/demo"),
    page("https://github.com/x/y/pull/4"),
  );
  assert.equal(
    referenceOpens(here, of("o/demo"), undefined).is,
    "page",
    "no repository to compare with",
  );
  for (const url of [
    "http://github.com/o/t/pull/4",
    "javascript:alert(1)",
    `https://user${"@"}github.com/a/b`,
    "",
  ])
    assert.deepEqual(
      referenceOpens(here, of("other/tools", url), "o/demo"),
      { is: "nothing" },
      url,
    );
  assert.equal(referenceLabel(of("other/tools"), "o/demo"), "other/tools#4");
  assert.equal(referenceLabel(of("o/DEMO"), "o/demo"), "#4");
  assert.equal(referenceLabel(of(""), "o/demo"), "#4");
  assert.equal(referenceLabel(of("a\u{202E}b/c"), "o/demo"), "a[U+202E]b/c#4");
  // A change request's number is written with its host's sign.
  assert.equal(referenceLabel(of("o/demo"), "o/demo", "!"), "!4");
  assert.equal(referenceLabel(of("other/tools"), "o/demo", "!"), "other/tools!4");
});

test("a check row says its mark, tone, time and address, and is read in words", () => {
  const row = (state: string, more: Record<string, unknown> = {}) =>
    checkRow(
      read(detail("pull", 8, { checkList: [check("build", state, more)] })).checkList?.[0] as never,
    );
  assert.deepEqual(row("pass"), {
    name: "build",
    workflow: "CI",
    tone: "ok",
    mark: "✓",
    time: "2m 05s",
    spoken: "build, passed, 2m 05s",
    url: "https://github.com/o/demo/actions/runs/1",
  });
  assert.deepEqual(
    [row("fail").tone, row("fail").mark, row("fail").spoken],
    ["fail", "✕", "build, failed, 2m 05s"],
  );
  assert.equal(row("fail", { url: "http://ci.example.com/b" }).url, undefined, "https alone");
  const running = row("pending", { completedAt: "" });
  assert.deepEqual(
    [running.tone, running.mark, running.time, running.spoken],
    ["pending", "●", "running", "build, running"],
  );
  const queued = row("pending", { startedAt: "", completedAt: "" });
  assert.deepEqual([queued.time, queued.spoken], ["queued", "build, queued"]);
  assert.equal(row("pass", { startedAt: "" }).time, "", "one time alone gives no duration");
  assert.equal(row("pass", { completedAt: "not a time" }).time, "");
  assert.equal(row("pass", { completedAt: "2026-12-01T09:50:07Z" }).time, "7s");
  assert.deepEqual(
    [row("skipped").tone, row("skipped").mark, row("skipped").spoken],
    ["muted", "–", "build, skipped, 2m 05s"],
  );
  assert.equal(row("neutral", { startedAt: "", completedAt: "" }).spoken, "build, neutral");
  const unknown = row("something new", { startedAt: "", completedAt: "" });
  assert.deepEqual([unknown.tone, unknown.spoken], ["muted", "build"]);
  assert.equal(row("fail", { name: "", startedAt: "" }).spoken, "failed", "no empty part is read");
});

test("only a pull request whose list says so has a pending check", () => {
  const pending = (states: string[]) =>
    hasPendingCheck(read(detail("pull", 8, { checkList: states.map((one) => check("c", one)) })));
  assert.equal(pending(["pass", "pending"]), true);
  assert.equal(pending(["pass", "fail", "skipped", "neutral"]), false);
  assert.equal(pending([]), false);
  assert.equal(hasPendingCheck(read(detail("pull", 8, { checks: "pending 1/2" }))), false);
  assert.equal(hasPendingCheck(read(detail("issue", 8, PENDING))), false, "an issue has no checks");
  assert.equal(hasPendingCheck(undefined), false);
});

test("a body past 16,000 UTF-8 bytes is drawn as text", () => {
  assert.equal(drawsAsText("a".repeat(16_000)), false);
  assert.equal(drawsAsText("a".repeat(16_001)), true);
  assert.equal(drawsAsText("é".repeat(8_000)), false);
  assert.equal(drawsAsText("é".repeat(8_001)), true);
  assert.equal(drawsAsText(""), false);
});

test("the item's page is the answer's, else the copy's, else built from a well formed repository", () => {
  const item = { is: "issue", number: 4 } as const;
  const answered = read(detail("issue", 4, { url: "https://github.com/o/demo/issues/4?a" }));
  const copy = issue(4);
  assert.equal(itemAddress({ item, web: "o/demo", issue: copy }, answered), answered.url);
  const http = read(detail("issue", 4, { url: "http://github.com/o/demo/issues/4" }));
  assert.equal(itemAddress({ item, web: "o/demo", issue: copy }, http), copy.url);
  assert.equal(
    itemAddress({ item, web: "o/demo" }, undefined),
    "https://github.com/o/demo/issues/4",
  );
  assert.equal(
    itemAddress({ item: { is: "pull", number: 9 }, web: "o/demo" }, undefined),
    "https://github.com/o/demo/pull/9",
  );
  assert.equal(itemAddress({ item, web: "o/.." }, undefined), undefined);
  assert.equal(itemAddress({ item }, undefined), undefined);
});

test("a card builds a page on github.com for a repository of GitHub alone", (t) => {
  const forge = { name: "Forge", change: "merge request", sign: "!", issues: true };
  for (const [host, page] of [
    [undefined, "https://github.com/o/demo/issues/99"],
    [null, undefined],
    [forge, undefined],
  ] as const) {
    const made = rig(t);
    // An item the list does not hold has no address of its own until the bot answers.
    const shown = list(host === undefined ? {} : { host });
    made.model.openItem({ is: "issue", number: 99 }, shown, PLACE);
    const shot = made.card.get();
    assert.ok(shot);
    assert.equal(itemAddress(shot, undefined), page, JSON.stringify(host));
    assert.equal(shot.repository, "o/demo", "its references are still judged by the name");
  }
});

// MARK: the card

function rig(t: TestContext, panels?: string[]) {
  const r = exchangeRig(t);
  if (panels) r.profile(panels);
  const model = createGithubModel(r.exchange);
  t.after(() => model.item.close());
  return { r, model, card: model.item };
}
type Rig = ReturnType<typeof rig>;

/** The card opened on issue 4 of `shown`. */
function opened(t: TestContext, shown = list(), panels?: string[]) {
  const made = rig(t, panels);
  made.model.openItem({ is: "issue", number: 4 }, shown, PLACE);
  return made;
}
/** The card opened on pull request 18. */
function onPull(t: TestContext) {
  const made = rig(t);
  made.model.openItem({ is: "pull", number: 18 }, list(), PLACE);
  return made;
}

/** Waits for request `n`, of that item. */
async function asked({ r }: Rig, n: number, item: "issue" | "pull", number: number): Promise<void> {
  await r.requests(n + 1);
  assert.deepEqual([r.sent[n]?.item, r.sent[n]?.number], [item, number]);
}

/** The bot answers request `n` with `value`, and the card has read it. */
async function answer({ r, card }: Rig, n: number, value: unknown): Promise<void> {
  await r.requests(n + 1);
  await r.echo(n);
  const reads = r.calls("fetchFile").length;
  const gone = r.deleted().size;
  r.answers.fetch = [fileBytes(JSON.stringify(value))];
  r.reply(n, {
    content: { markdown: "", panel: "github-item" },
    files: [answerFile(0xb1 + n, "github-item.json")],
  });
  await until(
    () =>
      r.calls("fetchFile").length > reads &&
      r.deleted().size > gone &&
      card.note()?.is !== "waiting",
    `the answer ${n}`,
  );
}

const shownNumber = ({ card }: Rig) => card.detail()?.number;
const position = ({ card }: Rig) => {
  const shot = card.get();
  return shot?.position && `${shot.position.index + 1} of ${shot.position.count}`;
};
const body = ({ card }: Rig) => card.detail()?.body;

test("the request names the item, about the channel alone, and the answer fills the card", async (t) => {
  const made = opened(t);
  const { r, card } = made;
  assert.deepEqual(card.note(), { is: "waiting" });
  assert.equal(card.detail(), undefined);
  assert.equal(position(made), "1 of 2");
  assert.equal(card.get()?.readAt, 1_700_000_000_000);
  assert.equal(card.get()?.repository, "o/demo");
  await asked(made, 0, "issue", 4);
  const [request] = r.sent;
  assert.deepEqual(
    [request?.text, request?.panel, request?.open, request?.bot],
    ["/github-item", "github-item", true, BOT],
  );
  assert.deepEqual(request?.about, { channel: SHOWN });
  await answer(made, 0, detail("issue", 4, { body: "Fuller" }));
  assert.equal(body(made), "Fuller");
  assert.equal(card.note(), undefined);
  assert.equal(
    card.get()?.issue?.body,
    "Copy 4",
    "the list's copy stays what the arrows move over",
  );
  assert.ok(r.deleted().has(r.ref(0).name));
});

test("an answer of another kind or number is never shown", async (t) => {
  const made = opened(t);
  const { card } = made;
  const unreadable = { is: "sentence", words: "The card could not be read.", again: true };
  await answer(made, 0, detail("pull", 4));
  assert.equal(card.detail(), undefined);
  assert.deepEqual(card.note(), unreadable);
  card.readAgain();
  await answer(made, 1, detail("issue", 5));
  assert.equal(card.detail(), undefined);
  assert.deepEqual(card.note(), unreadable);
  card.move(1);
  await asked(made, 2, "issue", 5);
});

test("a move asks for the next, one already read asks nothing, and the ends stay", async (t) => {
  const made = opened(t);
  const { r, card } = made;
  card.move(-1);
  assert.equal(position(made), "1 of 2");
  await answer(made, 0, detail("issue", 4));
  card.move(1);
  assert.equal(position(made), "2 of 2");
  await answer(made, 1, detail("issue", 5));
  card.move(1);
  assert.equal(position(made), "2 of 2");
  card.move(-1);
  assert.equal(shownNumber(made), 4, "held: shown at once");
  assert.equal(card.note(), undefined);
  assert.equal(r.sent.length, 2);
});

test("a move replaces the request that waits and deletes it with its late answer", async (t) => {
  const made = opened(t);
  const { r, card } = made;
  await asked(made, 0, "issue", 4);
  card.move(1);
  await asked(made, 1, "issue", 5);
  await r.echo(0);
  r.reply(0, { content: { markdown: "", panel: "github-item" }, files: [answerFile(0xc0)] });
  await until(() => r.deleted().has(r.ref(0).name), "the replaced request is deleted");
  assert.equal(card.detail(), undefined);
  assert.equal(r.calls("fetchFile").length, 0);
});

test("a pull request opens among the pull requests of the list", async (t) => {
  const made = onPull(t);
  assert.equal(position(made), "1 of 1");
  assert.equal(made.card.get()?.pull?.number, 18);
  assert.equal(made.card.get()?.issue, undefined);
  await asked(made, 0, "pull", 18);
});

const closed = (number: number) => issue(number, { state: "CLOSED" });

test("the arrows walk the list of the filter the card was opened from", (t) => {
  const shown = list({
    issues: [issue(4, { status: "In progress" }), issue(5), issue(6, { status: "In progress" })],
    closedIssues: [closed(2), closed(3), closed(1)],
  });
  const made = rig(t);
  const { model, card } = made;
  model.openItem({ is: "issue", number: 4 }, shown, PLACE, "progress");
  assert.equal(position(made), "1 of 2");
  card.move(1);
  assert.deepEqual(card.get()?.item, { is: "issue", number: 6 }, "5 is not in progress");
  card.move(1);
  assert.deepEqual(card.get()?.item, { is: "issue", number: 6 }, "the end stays");
  model.openItem({ is: "issue", number: 4 }, shown, PLACE, "open");
  assert.equal(position(made), "1 of 3");
  model.openItem({ is: "issue", number: 3 }, shown, PLACE, "closed");
  assert.equal(position(made), "2 of 3");
  assert.equal(card.get()?.issue?.state, "CLOSED");
  card.move(1);
  assert.deepEqual(card.get()?.item, { is: "issue", number: 1 });
  // A pull request is of no filter.
  model.openItem({ is: "pull", number: 18 }, list(), PLACE, "closed");
  assert.equal(position(made), "1 of 1");
});

test("a reference to a closed issue the list holds opens among the closed ones", (t) => {
  const shown = list({ closedIssues: [closed(2), closed(3)] });
  const made = opened(t, shown);
  const { card } = made;
  card.openReference({ is: "issue", number: 3 });
  assert.equal(position(made), "2 of 2");
  assert.equal(card.get()?.issue?.state, "CLOSED");
  card.move(-1);
  assert.deepEqual(card.get()?.item, { is: "issue", number: 2 });
  card.openReference({ is: "issue", number: 5 });
  assert.equal(position(made), "2 of 2", "an open one opens among the open ones");
  assert.equal(card.get()?.issue?.state, "OPEN");
  card.openReference({ is: "issue", number: 77 });
  assert.equal(position(made), undefined, "one in neither list opens alone");
});

test("a reference in the matching list opens there, any other opens alone", async (t) => {
  const made = opened(t);
  const { r, card } = made;
  // The panel holds no list of its own here: the card's own stands in.
  card.openReference({ is: "pull", number: 18 });
  assert.equal(card.get()?.pull?.number, 18, "in the list: its copy");
  assert.equal(position(made), "1 of 1");
  assert.ok(card.get()?.readAt);
  card.openReference({ is: "issue", number: 5 });
  assert.equal(position(made), "2 of 2");
  card.openReference({ is: "pull", number: 99 });
  const lone = card.get();
  assert.deepEqual(lone?.item, { is: "pull", number: 99 });
  assert.deepEqual(
    [lone?.pull, lone?.issue, lone?.position, lone?.readAt],
    [undefined, undefined, undefined, undefined],
  );
  assert.equal(lone?.repository, "o/demo", "its address is built from the list's");
  card.move(1);
  card.move(-1);
  assert.deepEqual(card.get()?.item, { is: "pull", number: 99 });
  await until(() => r.sent.at(-1)?.number === 99, "the lone card asks");
  assert.equal(r.sent.at(-1)?.item, "pull");
});

test("a card opened alone has no list around it, and a reference of it opens alone whatever list the panel holds", async (t) => {
  const r = exchangeRig(t);
  const card = createItemCard(r.exchange, () => list({ issues: [issue(5)] }));
  t.after(() => card.close());
  const alone = () => {
    const shot = card.get();
    return [shot?.issue, shot?.position, shot?.readAt, shot?.repository];
  };
  card.openAlone({ is: "issue", number: 4 }, { repository: "o/demo" }, PLACE);
  assert.deepEqual(card.get()?.item, { is: "issue", number: 4 });
  assert.deepEqual(alone(), [undefined, undefined, undefined, "o/demo"]);
  await until(() => r.sent.at(-1)?.number === 4, "it asks");
  card.openReference({ is: "issue", number: 5 });
  assert.deepEqual(card.get()?.item, { is: "issue", number: 5 });
  assert.deepEqual(alone(), [undefined, undefined, undefined, "o/demo"]);
});

test("the cache holds eight items, and closing drops it and the request", async (t) => {
  const made = opened(t, list({ issues: Array.from({ length: 10 }, (_, n) => issue(4 + n)) }));
  const { r, card } = made;
  for (let n = 0; n < 10; n++) {
    await answer(made, n, detail("issue", 4 + n));
    if (n < 9) card.move(1);
  }
  for (let back = 0; back < CARD_CACHE - 1; back++) card.move(-1);
  assert.equal(shownNumber(made), 6);
  card.move(-1);
  assert.equal(card.detail(), undefined, "the ninth was dropped");
  await asked(made, 10, "issue", 5);
  card.close();
  assert.equal(card.get(), undefined);
  assert.equal(card.note(), undefined);
  await r.echo(10);
  await until(() => r.deleted().has(r.ref(10).name), "the request of the closed card is deleted");
  made.model.openItem({ is: "issue", number: 6 }, list({ issues: [issue(6)] }), PLACE);
  assert.equal(card.detail(), undefined, "nothing is held from before");
});

test("a bot without github-item is asked nothing, and the card says nothing", (t) => {
  const made = opened(t, list(), ["files", "github"]);
  assert.deepEqual(made.card.note(), { is: "update" });
  assert.equal(made.r.sent.length, 0);
});

test("a profile not read yet is a wait, and the card asks when it comes", async (t) => {
  const r = exchangeRig(t);
  const unread = { ...PLACE, bot: "9".repeat(64) };
  const model = createGithubModel(r.exchange);
  t.after(() => model.item.close());
  model.openItem({ is: "issue", number: 7 }, list(), unread);
  assert.equal(model.item.note(), undefined, "no send failure for a profile that is not read");
  assert.equal(r.sent.length, 0);
  r.fake.emit("link:reading", {
    is: "profile",
    value: { bot: new Uint8Array(32).fill(0x99), profile: { name: "Late", panels: SERVED } },
  } as never);
  await until(() => r.sent.length === 1, "the profile came: the card asks");
  assert.equal(r.sent[0]?.number, 7);
  r.fake.emit("link:reading", { is: "unreached" } as never);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(r.sent.length, 1, "a request that waits is not asked again");
});

test("a bot updated while the card is open is asked for the item shown, once", async (t) => {
  const made = opened(t, list(), ["files", "github"]);
  const { r, card } = made;
  r.profile(["files", "github"]);
  assert.equal(r.sent.length, 0, "the same old bot is asked nothing");
  r.profile(SERVED);
  await asked(made, 0, "issue", 4);
  r.profile([...SERVED, "later"]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(r.sent.length, 1, "a bot that already served it is not a change");
  assert.deepEqual(card.note(), { is: "waiting" });
});

test("a bot that comes to serve the card again asks nothing for a detail held or a refusal", async (t) => {
  const made = opened(t);
  const { r, card } = made;
  const again = async () => {
    r.profile(["files", "github"]);
    r.profile(SERVED);
    await new Promise((resolve) => setImmediate(resolve));
  };
  await answer(made, 0, detail("issue", 4));
  await again();
  assert.equal(r.sent.length, 1, "the detail is held");
  card.move(1);
  await asked(made, 1, "issue", 5);
  await r.echo(1);
  r.reply(1, { content: { markdown: "gh could not read this.", panel: "github-item" } });
  await until(() => card.note()?.is === "sentence", "the bot refused");
  await again();
  assert.equal(r.sent.length, 2, "the bot's refusal stands");
});

test("Refresh drops the cards held besides the one shown", async (t) => {
  const made = opened(t);
  const { r, model, card } = made;
  await answer(made, 0, detail("issue", 4));
  card.move(1);
  await answer(made, 1, detail("issue", 5));
  const sent = r.sent.length;
  model.refresh();
  assert.equal(shownNumber(made), 5, "the one shown stays");
  card.move(-1);
  assert.equal(card.detail(), undefined, "a card opened again after Refresh asks again");
  await until(() => r.sent.slice(sent).some((one) => one.number === 4), "asked again");
});

test("one card at a time, and a change of place closes the item card", async (t) => {
  const made = rig(t);
  const { model, card } = made;
  const shown = list();
  model.follow(PLACE);
  model.openCommit(shown.commits[0] as never, shown, PLACE);
  model.openItem({ is: "issue", number: 4 }, shown, PLACE);
  assert.equal(model.commit.get(), undefined, "an item closes the commit card");
  assert.ok(card.get());
  model.openCommit(shown.commits[0] as never, shown, PLACE);
  assert.equal(card.get(), undefined, "and the reverse");
  model.openItem({ is: "issue", number: 4 }, shown, PLACE);
  model.follow({ ...PLACE, bot: "8".repeat(64) });
  assert.equal(card.get(), undefined);
});

// MARK: the recheck

/** The pull request's card with the timers in the test's hands. */
function refreshing(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const made = onPull(t);
  return { ...made, tick: (ms = CHECKS_MS) => t.mock.timers.tick(ms) };
}
const pending = (more: Record<string, unknown> = {}) => detail("pull", 18, { ...PENDING, ...more });
const passed = (more: Record<string, unknown> = {}) =>
  detail("pull", 18, { checkList: [check("build", "pass")], ...more });
/** Lets the requests a tick made reach the host. */
const turns = async () => {
  for (let n = 0; n < 20; n++) await new Promise((resolve) => setImmediate(resolve));
};

test("a pending check asks again every 15 seconds, and a finished one ends it", async (t) => {
  assert.equal(CHECKS_MS, 15_000);
  const made = refreshing(t);
  const { r, card, tick } = made;
  await asked(made, 0, "pull", 18);
  tick();
  await turns();
  assert.equal(r.sent.length, 1, "no answer yet: nothing to ask again for");
  await answer(made, 0, pending({ body: "First" }));
  tick(CHECKS_MS - 1);
  await turns();
  assert.equal(r.sent.length, 1);
  tick(1);
  await asked(made, 1, "pull", 18);
  assert.equal(body(made), "First", "the last answer stays while the new one travels");
  assert.equal(card.note(), undefined);
  tick();
  tick();
  await turns();
  assert.equal(r.sent.length, 2, "the request has no answer yet: the next ticks wait for it");
  await answer(made, 1, passed({ body: "Second" }));
  assert.equal(body(made), "Second");
  tick();
  tick();
  await turns();
  assert.equal(r.sent.length, 2, "no check is pending");
});

test("a failed recheck keeps the last answer, and the next one asks again", async (t) => {
  const made = refreshing(t);
  const { r, card, tick } = made;
  await answer(made, 0, pending({ body: "First" }));
  tick();
  await asked(made, 1, "pull", 18);
  await answer(made, 1, { not: "a card" });
  assert.equal(body(made), "First");
  assert.equal(card.note(), undefined, "a failure shows only with no answer to show");
  tick();
  await asked(made, 2, "pull", 18);
  assert.equal(r.sent.length, 3);
});

test("rechecks keep one copy of the item and never put out the one shown", async (t) => {
  const made = refreshing(t);
  const { card, tick } = made;
  await answer(made, 0, pending());
  for (let n = 1; n <= 9; n++) {
    tick();
    await answer(made, n, pending({ body: `Answer ${n}` }));
  }
  assert.equal(body(made), "Answer 9");
  // Seven lone items fill the cache to eight: the pull request, the oldest, goes with the ninth, and once.
  for (let n = 0; n < 7; n++) {
    card.openReference({ is: "issue", number: 100 + n });
    await answer(made, 10 + n, detail("issue", 100 + n));
  }
  card.openReference({ is: "pull", number: 18 });
  assert.equal(body(made), "Answer 9", "eight are held");
  card.openReference({ is: "issue", number: 107 });
  await answer(made, 17, detail("issue", 107));
  card.openReference({ is: "pull", number: 18 });
  assert.equal(card.detail(), undefined);
  await asked(made, 18, "pull", 18);
});

test("closing and moving end the recheck, and a card read earlier starts it again", async (t) => {
  const made = refreshing(t);
  const { r, card, model, tick } = made;
  await answer(made, 0, pending());
  tick(CHECKS_MS - 1);
  card.openReference({ is: "issue", number: 4 });
  await answer(made, 1, detail("issue", 4));
  tick();
  await turns();
  assert.equal(r.sent.length, 2, "an issue is not asked again");
  card.openReference({ is: "pull", number: 18 });
  tick(CHECKS_MS - 1);
  await turns();
  assert.equal(r.sent.length, 2, "the 15 seconds count from the showing");
  tick(1);
  await asked(made, 2, "pull", 18);
  await answer(made, 2, pending());
  model.item.close();
  assert.equal(card.get(), undefined);
  tick();
  tick();
  await turns();
  assert.equal(r.sent.length, 3, "no timer is left");
});
