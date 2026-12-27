/**
 * The threads that worked on what the repository view lists (code host design 6.2): found in the `done` of the threads the window
 * holds, by repository, kind and number, a commit by its hash, the thread with the newest reply first. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ownerKey, threadOwners } from "../../../app/pages/panels/github/owners.ts";
import type { DoneItem, DoneRepository, WorkDone } from "../../../src/protocol/work-done.ts";
import { Talk } from "../conversation/data.ts";
import { ALICE, BOB, BOT, keyOf, type Ref } from "../rows/session.ts";

const HUB = { name: "GitHub", change: "pull request", sign: "#" };
const GITHUB = { ...HUB, issues: true };
const FORGE = { name: "Forge", change: "merge request", sign: "!", issues: true };
const SHA = "b81f0c2".padEnd(40, "0");
const LIST = { repository: "o/demo" };

const item = (kind: "change" | "issue", number: number): DoneItem => ({
  kind,
  number,
  did: ["opened"],
  state: "open",
});
const repository = (more: Partial<DoneRepository> = {}): DoneRepository => ({
  name: "o/demo",
  domain: "github.com",
  host: HUB,
  panel: true,
  items: [item("change", 18), item("issue", 7)],
  commits: [{ sha: SHA, time: 0 }],
  ...more,
});
const done = (...repositories: DoneRepository[]): WorkDone => ({
  commits: 1,
  items: 2,
  issues: 1,
  repositories,
});

let fields = 0xd0;
/** The `work` field of the thread `thread` opens, as `bot` writes it. */
function work(talk: Talk, told: WorkDone, thread: Ref = talk.prompt, bot = BOT): void {
  talk.put(
    11,
    bot,
    { done: told },
    { thread, re: [bot, fields++], field: { slot: "work", senderKind: "bot" } },
  );
}

/** A thread of `bot` besides the talk's own, opened by `text` and taken. */
function another(talk: Talk, text: string, bot = BOT): Ref {
  const opened = talk.put(2, ALICE, { text }, { to: bot });
  talk.put(3, bot, {}, { re: opened });
  return opened;
}

const find = (talk: Talk, list: Parameters<typeof threadOwners>[1] = LIST) =>
  threadOwners([talk.channel], list);
const titles = (talk: Talk, key: string, list: Parameters<typeof threadOwners>[1] = LIST) =>
  (find(talk, list)[key] ?? []).map((owner) => owner.title);

test("a change request, an issue and a commit of the repository carry the thread that worked on them", () => {
  const talk = new Talk();
  work(talk, done(repository()));
  const owner = [{ channel: talk.channel.id, thread: keyOf(talk.prompt), title: "go" }];
  assert.deepEqual(find(talk), {
    "pull/18": owner,
    "issue/7": owner,
    [`commit/${SHA}`]: owner,
  });
  assert.equal(ownerKey({ is: "pull", number: 18, title: "", url: "" }), "pull/18");
  assert.equal(ownerKey({ is: "issue", number: 7, title: "", url: "" }), "issue/7");
  assert.equal(ownerKey({ is: "commit", sha: SHA, subject: "", in: "shop" }), `commit/${SHA}`);
});

test("the thread's title is the session's own, else its opening message's first line, else it is untitled", () => {
  const talk = new Talk();
  work(talk, done(repository()));
  const empty = another(talk, "  \n");
  work(talk, done(repository()), empty);
  talk.say("title", "Retry a \u202Epayment");
  assert.deepEqual(titles(talk, "pull/18").sort(), ["Retry a [U+202E]payment", "Untitled session"]);
});

test("an item several threads worked on has each, the thread with the newest reply first", () => {
  const talk = new Talk();
  work(talk, done(repository()));
  const search = another(talk, "Order search");
  work(talk, done(repository()), search);
  assert.deepEqual(titles(talk, "pull/18"), ["Order search", "go"]);
  talk.answer("Done.");
  assert.deepEqual(titles(talk, "pull/18"), ["go", "Order search"]);
  assert.deepEqual(titles(talk, `commit/${SHA}`), ["go", "Order search"]);
});

test("a thread is found whatever its bot, and whatever case its origin spells the repository in", () => {
  const talk = new Talk();
  const second = another(talk, "Night count", BOB);
  work(talk, done(repository({ name: "O/Demo", panel: undefined, subfolder: "x" })), second, BOB);
  assert.deepEqual(titles(talk, "pull/18"), ["Night count"]);
});

test("a repository of another name, of another host or of another subfolder gives no label", () => {
  const forge = { name: "Forge", change: "merge request", sign: "!" };
  for (const [what, other] of [
    ["another subfolder's repository", { name: "o/site", subfolder: "site" }],
    ["the same name on a host of its own", { domain: "forge.example", host: forge }],
    ["the same name where no host is known", { domain: "git.example.com", host: undefined }],
    ["GitHub's words for another domain", { domain: "github.example.com" }],
  ] as const) {
    const talk = new Talk();
    work(talk, done(repository(other as Partial<DoneRepository>)));
    assert.deepEqual(find(talk, { ...LIST, host: GITHUB }), {}, what);
    assert.deepEqual(find(talk), {}, `${what}, for a bot of before host`);
  }
});

test("the lists of another host, and of none, carry the threads of that repository alone", () => {
  const talk = new Talk();
  work(talk, done(repository()));
  const merged = another(talk, "Forge work");
  const forge = { name: "Forge", change: "merge request", sign: "!" };
  work(talk, done(repository({ domain: "forge.example", host: forge })), merged);
  const unknown = another(talk, "Plain git");
  const plain = repository({ domain: "git.example.com", host: undefined, items: [] });
  work(talk, done(plain), unknown);
  assert.deepEqual(titles(talk, "pull/18", { ...LIST, host: FORGE }), ["Forge work"]);
  // A list of no host names its repository with the host, as the bot does.
  assert.deepEqual(find(talk, { repository: "git.example.com/o/demo", host: null }), {
    [`commit/${SHA}`]: [{ channel: talk.channel.id, thread: keyOf(unknown), title: "Plain git" }],
  });
  assert.deepEqual(find(talk, { repository: "other.example.com/o/demo", host: null }), {});
});

test("a repository of no host is matched by the name the bot gives it, whatever its host and path", () => {
  for (const [domain, name, listed] of [
    ["gitlab.com", "group/sub/demo", "gitlab.com/group/sub/demo"],
    ["myalias", "demo", "myalias:demo"],
    ["myalias", "alice/demo", "myalias/alice/demo"],
    ["git.example.com", "Demo", "git.example.com/demo"],
    // GitHub's own domain with a path its module does not take.
    ["github.com", "group/sub/demo", "github.com/group/sub/demo"],
  ] as const) {
    const talk = new Talk();
    work(talk, done(repository({ name, domain, host: undefined, items: [] })));
    assert.deepEqual(
      titles(talk, `commit/${SHA}`, { repository: listed, host: null }),
      ["go"],
      name,
    );
    assert.deepEqual(find(talk, { repository: name, host: null }), {}, `${name}, without its host`);
  }
});

test("no label comes of a list with no repository, of a word, or of a thread whose opening message is not held", () => {
  const talk = new Talk();
  work(talk, done(repository()));
  assert.deepEqual(find(talk, {}), {});
  assert.deepEqual(threadOwners([undefined], LIST), {});

  const word = new Talk();
  word.put(5, BOT, { markdown: "", session: false }, { re: word.word(), thread: word.prompt });
  const typed = word.word("/usage");
  work(word, done(repository()), typed);
  assert.deepEqual(find(word), {});

  const gone = new Talk();
  work(gone, done(repository()), [ALICE, 0x77]);
  assert.deepEqual(find(gone), {});
});

test("the threads of two channels on one repository are read together, the newest reply first", () => {
  const talk = new Talk();
  work(talk, done(repository()));
  const later = new Talk();
  const search = another(later, "Order search");
  work(later, done(repository()), search);
  const other = { ...later.channel, id: "e".repeat(64) };
  // Given first, and still after the thread with the newer reply.
  const owners = threadOwners([talk.channel, other], LIST)["pull/18"] ?? [];
  assert.deepEqual(
    owners.map(({ channel, title }) => [channel, title]),
    [
      [other.id, "Order search"],
      [talk.channel.id, "go"],
    ],
  );
});
