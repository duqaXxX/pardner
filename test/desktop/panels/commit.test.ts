/**
 * The commit card's rules (P8 plan 4): the bot's answer decoded, what a file's
 * fold holds, git's lines kept whole, and the card's model over the exchange: its request, the answer matched to the hash shown, the cache
 * of 8, the arrows, the folds and every closing ending the request. Synthetic content.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { gitView } from "../../../app/pages/panels/git/content.ts";
import { CARD_CACHE, createCardReader } from "../../../app/pages/panels/github/card-reader.ts";
import {
  COMMIT_WORDS,
  commitAddress,
  createCommitCard,
  fileContent,
  fileTitle,
  type GithubCommitDetail,
  type GithubCommitFile,
  readCommit,
  showsCommitter,
  summaryWords,
} from "../../../app/pages/panels/github/commit.ts";
import { itemAddress } from "../../../app/pages/panels/github/item.ts";
import type { GithubCommit, GithubList } from "../../../app/pages/panels/github/list.ts";
import { createGithubModel } from "../../../app/pages/panels/github/model.ts";
import { diffLine, gitLine } from "../../../app/pages/shared/rows/diff.ts";
import type { DoneRepository } from "../../../src/protocol/work-done.ts";
import { answerFile, BOT, exchangeRig, fileBytes, PLACE, SHOWN, until } from "./rig.ts";

const bytes = (value: unknown) =>
  new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));

const RECORDED = (
  JSON.parse(
    readFileSync(join(import.meta.dirname, "../../chat/relay/panel-answers.json"), "utf8"),
  ) as { cases: { name: string; blob: unknown }[] }
).cases.find((one) => one.name === "commit")?.blob as GithubCommitDetail;

const hash = (n: number) => n.toString(16).repeat(40).slice(0, 40);

const file = (more: Partial<GithubCommitFile> = {}): GithubCommitFile => ({
  path: "a.txt",
  status: "M",
  added: 1,
  removed: 1,
  binary: false,
  hunks: "@@ -1 +1 @@\n-old\n+new",
  cut: false,
  ...more,
});

const detail = (n: number, more: Partial<GithubCommitDetail> = {}): GithubCommitDetail => ({
  sha: hash(n),
  parents: [hash(n + 1)],
  author: "Ada",
  authorDate: "2026-12-03T11:00:00+01:00",
  committer: "Ada",
  committerDate: "2026-12-03T11:00:00+01:00",
  message: "Commit message\n\nA body.",
  messageCut: false,
  files: [file()],
  filesCut: false,
  ...more,
});

const entry = (n: number): GithubCommit => ({
  sha: hash(n),
  author: "Ada",
  date: "2026-12-03T11:00:00+01:00",
  subject: `Commit ${n}`,
});

const list = (count: number, repository: string | undefined = "o/demo"): GithubList => ({
  ...(repository !== undefined && { repository }),
  readAt: 1_700_000_000_000,
  prs: [],
  issues: [],
  commits: Array.from({ length: count }, (_, n) => entry(n)),
  errors: [],
});

// MARK: the answer

test("the blob the bot's code writes is read with all it holds", () => {
  assert.ok(RECORDED, "the fixture has a commit case");
  assert.deepEqual(readCommit(bytes(RECORDED)), RECORDED);
});

test("hunks null, empty and long are read, a missing optional left out and an unknown field skipped", () => {
  const long = `${"+line\n".repeat(3000)}+end`;
  const files = [
    file({ path: "a", status: "A", hunks: long, cut: true }),
    file({ path: "b", hunks: null }),
    file({ path: "c", status: "R", oldPath: "old", hunks: "" }),
  ];
  const read = readCommit(bytes({ ...detail(1, { files, filesCut: true }), later: 1 }));
  assert.ok(read);
  assert.deepEqual(
    read.files.map((one) => [one.path, one.oldPath, one.hunks === null, one.hunks?.length]),
    [
      ["a", undefined, false, long.length],
      ["b", undefined, true, undefined],
      ["c", "old", false, 0],
    ],
  );
  assert.deepEqual(read.files.map(fileTitle), ["a", "b", "old -> c"]);
  assert.equal(read.filesCut, true);
});

test("bytes that are no commit read as none", () => {
  const bad: unknown[] = [
    "",
    "not json",
    "null",
    "[]",
    { sha: "x" },
    { ...detail(0), parents: "x" },
    { ...detail(0), parents: [1] },
    { ...detail(0), messageCut: "no" },
    { ...detail(0), files: {} },
    { ...detail(0), files: [null] },
    { ...detail(0), files: [{ ...file(), added: "1" }] },
    { ...detail(0), files: [{ ...file(), hunks: 4 }] },
    { ...detail(0), files: [{ ...file(), oldPath: 4 }] },
  ];
  for (const value of bad) assert.equal(readCommit(bytes(value)), undefined, JSON.stringify(value));
  assert.equal(readCommit(new Uint8Array([0x7b, 0xff, 0x7d])), undefined, "not UTF-8");
});

test("the summary counts the files the answer holds, and a cut answer states no total", () => {
  const summary = (files: GithubCommitFile[], filesCut = false) =>
    summaryWords(detail(0, { files, filesCut }));
  assert.equal(summary([]), "No files changed.");
  assert.equal(summary([file({ added: 3, removed: 1 })]), "1 file changed, +3 -1");
  assert.equal(
    summary([file({ added: 3, removed: 1 }), file({ added: 2, removed: 5 })]),
    "2 files changed, +5 -6",
  );
  assert.equal(summary([file(), file()], true), "2+ files changed");
  assert.equal(summary([], true), "0+ files changed");
});

test("a fold holds the diff, or the sentence for a file with none", () => {
  const sentence = (more: Partial<GithubCommitFile>) => {
    const content = fileContent(file(more));
    return content.is === "sentence" ? content.words : content.is;
  };
  assert.equal(sentence({ binary: true, hunks: "" }), "Binary file, not shown.");
  assert.equal(sentence({ hunks: null }), "Not shown: the diff is over 512 KiB.");
  assert.equal(sentence({ status: "A", hunks: "" }), "Empty file.");
  assert.equal(sentence({ status: "D", hunks: "" }), "Empty file.");
  for (const status of ["R", "M", "T"])
    assert.equal(
      sentence({ status, hunks: "" }),
      "No text changes (a rename or a mode change).",
      status,
    );
  assert.deepEqual(fileContent(file({ hunks: "@@ -1 +1 @@\n-a\n+b", cut: true })), {
    is: "diff",
    rows: [["@@ -1 +1 @@", "-a", "+b"].map(gitLine)],
    cut: true,
  });
});

test("a diff is in rows of 200 lines, none lost, and a line ends at LF alone", () => {
  const rows = (hunks: string) => {
    const content = fileContent(file({ hunks }));
    assert.equal(content.is, "diff");
    return content.is === "diff" ? content.rows : [];
  };
  const lines = Array.from({ length: 450 }, (_, n) => `+line ${n}`);
  const cut = rows(lines.join("\n"));
  assert.deepEqual(
    cut.map((row) => row.length),
    [200, 200, 50],
  );
  assert.deepEqual(
    cut.flat().map((line) => line.text),
    lines,
  );
  assert.deepEqual(
    rows(lines.slice(0, 200).join("\n")).map((row) => row.length),
    [200],
  );
  assert.deepEqual(
    rows("+a\r\n+b")
      .flat()
      .map((line) => line.text),
    ["+a\r", "+b"],
  );
});

test("git's lines are kept whole and tinted by their first character; a daemon's still splits", () => {
  const cases = [
    ["@@ -1,3 +1,3 @@", "plain"],
    ["+   7 apples", "added"],
    ["-    42 files changed", "removed"],
    ["     100 Continue", "plain"],
    ["\\ No newline at end of file", "plain"],
    ["", "plain"],
  ] as const;
  for (const [line, tint] of cases)
    assert.deepEqual(gitLine(line), { tint, sign: "", number: "", text: line }, line);
  assert.deepEqual(diffLine("+\u{1F7E9}  7 text"), {
    tint: "added",
    sign: "+",
    number: " 7",
    text: "text",
  });
});

test("the committer shows only when it is not the author at the author's time", () => {
  assert.equal(showsCommitter(detail(0)), false);
  assert.equal(showsCommitter(detail(0, { committer: "Bob" })), true);
  assert.equal(showsCommitter(detail(0, { committerDate: "2026-12-04T11:00:00Z" })), true);
});

test("a commit's page is built from a well formed repository and a hash alone", () => {
  assert.equal(commitAddress("o/demo", hash(1)), `https://github.com/o/demo/commit/${hash(1)}`);
  for (const [repository, sha] of [
    [undefined, hash(1)],
    ["o", hash(1)],
    ["o/..", hash(1)],
    ["o/demo", ""],
    ["o/demo", "../../x/y"],
    ["o/demo", "abc?x=1"],
    ["o/demo", "main"],
  ] as const)
    assert.equal(commitAddress(repository, sha), undefined, `${repository} ${sha}`);
});

// MARK: the card

test("a commit of a repository no code host knows has no page", (t) => {
  const { card } = rig(t);
  const shown = { ...list(1), host: null };
  card.open(shown.commits[0] as GithubCommit, shown, PLACE);
  assert.equal(card.get()?.page, undefined);
});

function rig(t: TestContext, panels?: string[]) {
  const r = exchangeRig(t);
  if (panels) r.profile(panels);
  const model = createGithubModel(r.exchange);
  return { r, model, card: model.commit };
}
type Rig = ReturnType<typeof rig>;

/** The card opened on the `at`th of `count` commits. */
function opened(t: TestContext, count = 3, at = 0, panels?: string[]) {
  const made = rig(t, panels);
  const shown = list(count);
  made.card.open(shown.commits[at] as GithubCommit, shown, PLACE);
  return made;
}

/** Waits for request `n`, of the commit `sha`. */
async function asked({ r }: Rig, n: number, sha: number): Promise<void> {
  await r.requests(n + 1);
  assert.equal(r.sent[n]?.sha, hash(sha));
}

/** The bot answers request `n` with `value`, and the card has read it. */
async function answer({ r, card }: Rig, n: number, value: unknown): Promise<void> {
  await r.requests(n + 1);
  await r.echo(n);
  const reads = r.calls("fetchFile").length;
  r.answers.fetch = [fileBytes(JSON.stringify(value))];
  r.reply(n, {
    content: { markdown: "", panel: "commit" },
    files: [answerFile(0xb1 + n, "commit.json")],
  });
  await until(
    () => r.calls("fetchFile").length > reads && card.note()?.is !== "waiting",
    `the answer ${n}`,
  );
}

const note = ({ card }: Rig) => card.note();
const shownSha = ({ card }: Rig) => card.detail()?.sha;
const position = ({ card }: Rig) => `${(card.get()?.index ?? -1) + 1} of ${card.get()?.count}`;
const folds = ({ card }: Rig, count: number) =>
  Array.from({ length: count }, (_, at) => card.isOpen(at));

/** The repository of a thread's `done` on github.com. */
const DEMO: DoneRepository = { name: "o/demo", domain: "github.com", commits: [], items: [] };

test("a card opened from a thread's Git view builds no github.com address for a repository elsewhere", (t) => {
  const forge = { name: "Forge", change: "merge request", sign: "!" };
  for (const [what, elsewhere] of [
    ["another code host", { domain: "forge.example", host: forge }],
    ["a host no module knows", { domain: "git.example.com" }],
    [
      "GitHub's words for another domain",
      { domain: "github.example.com", host: { ...forge, name: "GitHub", sign: "#" } },
    ],
    ["no origin", {}],
  ] as const) {
    const { model, card } = rig(t);
    const repository = { name: "o/demo", commits: [], items: [], ...elsewhere };
    model.openLoneCommit({ sha: hash(1), time: 0 }, repository, PLACE);
    assert.equal(card.get()?.page, undefined, what);
    model.openLoneItem({ is: "pull", number: 4 }, repository, PLACE);
    const shot = model.item.get();
    assert.ok(shot);
    assert.equal(shot.repository, "o/demo", `${what}: a reference of it is still known`);
    assert.equal(itemAddress(shot, undefined), undefined, what);
    assert.equal(shot.host?.sign, elsewhere.domain === "forge.example" ? "!" : undefined, what);
    // A reference of it opens alone too, and its card is of the same repository.
    model.item.openReference({ is: "issue", number: 5 });
    assert.equal(itemAddress(model.item.get() ?? shot, undefined), undefined, what);
    model.item.close();
    card.close();
  }
});

test("a commit on gitlab.com pressed in a thread's Git view has no address on github.com", (t) => {
  // As the bot tells a repository on no known code host that the channel's view serves.
  const told: DoneRepository = {
    name: "alice/demo",
    domain: "gitlab.com",
    panel: true,
    commits: [{ sha: hash(1), time: 0 }],
    items: [],
  };
  const done = { commits: 1, items: 0, issues: 0, repositories: [told] };
  const section = gitView(done, true, Date.now()).sections[0];
  const row = section?.commits[0]?.rows[0];
  assert.ok(section && row);
  assert.deepEqual(row.opens, { is: "card" });
  const { model, card } = rig(t);
  t.after(() => card.close());
  model.openLoneCommit(row.commit, section.repository, PLACE);
  assert.ok(card.get());
  assert.equal(card.get()?.page, undefined);
});

test("a commit a thread's Git view names opens alone: no list, no author, and one card of the two stands", async (t) => {
  const made = rig(t);
  const { model, card } = made;
  t.after(() => card.close());
  const time = Date.parse("2026-12-04T10:00:00Z");
  const open = () =>
    model.openLoneCommit({ sha: hash(1), subject: "Add a retry", time }, DEMO, PLACE);
  open();
  assert.deepEqual(card.get(), {
    place: PLACE,
    entry: {
      sha: hash(1),
      author: "",
      date: "2026-12-04T10:00:00.000Z",
      subject: "Add a retry",
    },
    index: 0,
    count: 1,
    page: `https://github.com/o/demo/commit/${hash(1)}`,
    alone: true,
  });
  await asked(made, 0, 1);
  await answer(made, 0, detail(1));
  assert.equal(shownSha(made), hash(1));
  model.openLoneItem({ is: "issue", number: 4 }, DEMO, PLACE);
  assert.equal(card.get(), undefined);
  open();
  assert.equal(model.item.get(), undefined);
});

test("a detail read in one place is not drawn for the same key of another", async (t) => {
  const r = exchangeRig(t);
  const reader = createCardReader<GithubCommitDetail>(r.exchange, {
    word: "commit",
    words: { unreadable: "u", notSent: "n", restarted: () => "r", notRead: () => "x" },
    read: readCommit,
    fields: (sha) => ({ sha }),
    keyOf: (value) => value.sha,
    changed: () => {},
  });
  reader.show(PLACE, hash(0));
  await r.requests(1);
  await r.echo(0);
  r.answers.fetch = [fileBytes(JSON.stringify(detail(0)))];
  r.reply(0, {
    content: { markdown: "", panel: "commit" },
    files: [answerFile(0xb1, "commit.json")],
  });
  await until(() => reader.detail() !== undefined, "the first answer");
  reader.show({ ...PLACE, thread: "another" }, hash(0));
  assert.equal(reader.detail(), undefined);
  await r.requests(2);
});

test("the request is a panel's prompt with the hash, about the channel alone", async (t) => {
  const made = opened(t, 3, 1);
  const { r, card } = made;
  assert.deepEqual(note(made), { is: "waiting" });
  await asked(made, 0, 1);
  const [request] = r.sent;
  assert.equal(request?.text, "/commit");
  assert.equal(request?.panel, "commit");
  assert.equal(request?.open, true);
  assert.equal(request?.bot, BOT);
  assert.deepEqual(request?.about, { channel: SHOWN });
  assert.equal(card.get()?.entry.subject, "Commit 1");
  assert.equal(position(made), "2 of 3");
  assert.equal(card.get()?.page, `https://github.com/o/demo/commit/${hash(1)}`);
  assert.equal(card.detail(), undefined);
});

test("the answer fills the card, and the request and the bot's messages are deleted", async (t) => {
  const made = opened(t);
  await answer(made, 0, detail(0));
  assert.deepEqual(made.card.detail(), detail(0));
  assert.equal(made.card.note(), undefined);
  await until(() => made.r.deleted().has(made.r.ref(0).name), "deleted");
});

test("an answer of another hash fills nothing, and is kept under its own", async (t) => {
  const made = opened(t);
  await answer(made, 0, detail(1));
  assert.equal(made.card.detail(), undefined, "the card shows the commit asked, never another");
  assert.deepEqual(note(made), {
    is: "sentence",
    words: "The commit could not be read.",
    again: true,
  });
  made.card.move(1);
  assert.equal(shownSha(made), hash(1), "one of the card's commits was kept");
  assert.equal(made.card.note(), undefined);
  assert.equal(made.r.sent.length, 1, "and it asks nothing");
});

test("an answer of a hash that is none of the card's is kept nowhere", async (t) => {
  const made = opened(t);
  await answer(made, 0, detail(5));
  assert.equal(made.card.detail(), undefined);
  made.card.move(1);
  await asked(made, 1, 1);
});

test("a move replaces the request that waits and deletes it with its late answer", async (t) => {
  const made = opened(t);
  const { r, card } = made;
  await asked(made, 0, 0);
  card.move(1);
  await asked(made, 1, 1);
  await r.echo(0);
  r.reply(0, {
    content: { markdown: "", panel: "commit" },
    files: [answerFile(0xc0, "commit.json")],
  });
  await until(() => r.deleted().has(r.ref(0).name), "the replaced request is deleted");
  assert.equal(card.detail(), undefined);
  assert.equal(r.calls("fetchFile").length, 0, "its answer is read by nobody");
});

test("a commit already read is shown at once and asks nothing, and the wait left is given up", async (t) => {
  const made = opened(t);
  const { r, card } = made;
  await answer(made, 0, detail(0));
  card.move(1);
  await asked(made, 1, 1);
  card.move(-1);
  assert.equal(shownSha(made), hash(0));
  assert.equal(card.note(), undefined, "the commit is shown, not a wait");
  await r.echo(1);
  await until(() => r.deleted().has(r.ref(1).name), "the given up request is deleted");
  assert.equal(r.sent.length, 2);
});

test("the cache holds eight commits and the oldest goes first", async (t) => {
  assert.equal(CARD_CACHE, 8);
  const made = opened(t, 10);
  const { r, card } = made;
  for (let n = 0; n < 10; n++) {
    await answer(made, n, detail(n));
    if (n < 9) card.move(1);
  }
  assert.equal(r.sent.length, 10);
  for (let back = 0; back < 7; back++) card.move(-1);
  assert.equal(card.get()?.entry.subject, "Commit 2");
  assert.equal(shownSha(made), hash(2), "the eighth from the end is still held");
  card.move(-1);
  assert.equal(card.detail(), undefined, "the ninth was dropped");
  await asked(made, 10, 1);
});

test("the arrows stop at both ends", async (t) => {
  const made = opened(t);
  const { r, card } = made;
  card.move(-1);
  assert.equal(position(made), "1 of 3");
  card.move(1);
  card.move(1);
  card.move(1);
  assert.equal(position(made), "3 of 3");
  await until(() => r.sent.at(-1)?.sha === hash(2), "the last one asked");
  const sent = r.sent.length;
  card.move(1);
  assert.equal(r.sent.length, sent);
});

test("a commit the list does not hold opens nothing", (t) => {
  const { r, card } = rig(t);
  card.open(entry(7), list(3), PLACE);
  assert.equal(card.get(), undefined);
  assert.equal(card.note(), undefined);
  assert.equal(r.sent.length, 0);
});

test("a commit with one file opens it, one with more starts folded, and a move resets", async (t) => {
  const made = opened(t);
  const { card } = made;
  await answer(made, 0, detail(0));
  assert.deepEqual(folds(made, 1), [true]);
  card.toggle(0);
  assert.deepEqual(folds(made, 1), [false]);
  card.move(1);
  await answer(made, 1, detail(1, { files: [file({ path: "a" }), file({ path: "b" })] }));
  assert.deepEqual(folds(made, 2), [false, false]);
  card.toggle(1);
  assert.deepEqual(folds(made, 2), [false, true]);
  card.move(-1);
  card.move(1);
  assert.deepEqual(folds(made, 2), [false, false]);
});

test("a bot without commit is asked nothing and the card says to update it", (t) => {
  const made = opened(t, 3, 0, ["files", "github"]);
  assert.deepEqual(note(made), { is: "update" });
  made.card.move(1);
  made.card.readAgain();
  assert.deepEqual(note(made), { is: "update" });
  assert.equal(made.r.sent.length, 0);
  assert.equal(COMMIT_WORDS.update, "Update the bot to read a commit here.");
  // The commit card does not ask by itself when the bot is updated.
  made.r.profile(["files", "github", "commit"]);
  assert.equal(made.r.sent.length, 0);
  assert.equal(note(made), undefined);
});

test("a refusal is the bot's words with no Read again; a restart offers it", async (t) => {
  const made = opened(t);
  const { r, card } = made;
  await asked(made, 0, 0);
  await r.echo(0);
  r.reply(0, { content: { markdown: "git could not find this commit.", panel: "commit" } });
  await until(() => card.note()?.is === "sentence", "refused");
  assert.deepEqual(note(made), {
    is: "sentence",
    words: "git could not find this commit.",
    again: false,
  });
  card.move(1);
  await asked(made, 1, 1);
  await r.echo(1);
  r.reply(1, { kind: 6, content: { reason: "restart" } });
  await until(() => card.note()?.is === "sentence", "cut");
  assert.deepEqual(note(made), {
    is: "sentence",
    words: "Mini restarted before it answered. Read again.",
    again: true,
  });
  card.readAgain();
  await asked(made, 2, 1);
  assert.deepEqual(note(made), { is: "waiting" });
  await r.echo(2);
  r.reply(2, { kind: 7, content: {} });
  await until(() => card.note()?.is === "sentence", "not read");
  assert.deepEqual(note(made), {
    is: "sentence",
    words: "Mini could not read the request. Read again.",
    again: true,
  });
});

test("a blob of another shape is a commit that could not be read", async (t) => {
  const made = opened(t);
  await answer(made, 0, { sha: hash(0) });
  assert.deepEqual(note(made), {
    is: "sentence",
    words: "The commit could not be read.",
    again: true,
  });
});

test("closing drops what was read and the request that waits", async (t) => {
  const made = opened(t);
  const { r, card } = made;
  await answer(made, 0, detail(0));
  card.move(1);
  await asked(made, 1, 1);
  let told = 0;
  card.subscribe(() => told++);
  card.close();
  assert.equal(card.get(), undefined);
  assert.equal(card.detail(), undefined);
  assert.equal(card.note(), undefined);
  assert.ok(told > 0);
  await r.echo(1);
  await until(() => r.deleted().has(r.ref(1).name), "the request is deleted");
  card.move(1);
  card.toggle(0);
  card.readAgain();
  card.close();
  assert.equal(r.sent.length, 2, "a closed card asks nothing");
  const shown = list(3);
  card.open(shown.commits[0] as GithubCommit, shown, PLACE);
  assert.equal(card.detail(), undefined, "the cache went with the card");
  await asked(made, 2, 0);
});

test("a card opened over another starts with nothing of it", async (t) => {
  const made = opened(t);
  const { r, card } = made;
  await answer(made, 0, detail(0));
  card.toggle(0);
  const shown = list(3);
  card.open(shown.commits[0] as GithubCommit, shown, PLACE);
  assert.equal(card.detail(), undefined);
  await asked(made, 1, 0);
  assert.equal(r.sent.length, 2);
});

test("another channel or bot of the panel closes the card; another thread does not", async (t) => {
  const made = rig(t);
  const { model, card } = made;
  const shown = list(3);
  model.follow(PLACE);
  card.open(shown.commits[0] as GithubCommit, shown, PLACE);
  model.follow(PLACE, { reload: true });
  assert.ok(card.get(), "the same place");
  made.r.devices();
  model.follow({ ...PLACE, bot: BOT.replaceAll("03", "07") }, undefined);
  assert.equal(card.get(), undefined);
});
