/**
 * The repository view of a folder whose repositories are in its subfolders (#351), without a window: the place that is asked and the place
 * of what is opened from the answer, `about.repository` of the five requests, the reload after a new issue, the header's menu, and the
 * source and the reference line of a ticked item. The window's side is `github.window.ts`'s. Synthetic content.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { referenceLines, sameItem } from "../../../app/composer-rules.ts";
import { REQUESTS } from "../../../app/host-interface.ts";
import { MAX_CONTENT } from "../../../app/message-content.ts";
import {
  type PanelPlace,
  type PanelWord,
  samePlace,
} from "../../../app/pages/panels/exchange/exchange.ts";
import { createItemCard } from "../../../app/pages/panels/github/item.ts";
import {
  type GithubList,
  readGithub,
  repositoryMenu,
  sourceFolder,
} from "../../../app/pages/panels/github/list.ts";
import { createGithubModel, openedPlace } from "../../../app/pages/panels/github/model.ts";
import { createIssueForm, ISSUE_WORDS } from "../../../app/pages/panels/issue/form.ts";
import { issueOpener } from "../../../app/pages/panels/issue/opener.ts";
import { fromHex } from "../../../app/pages/shared/reading/ids.ts";
import { hexOf } from "../reading/fixtures.ts";
import {
  answerFile,
  BOT,
  exchangeRig,
  fileBytes,
  MAC,
  PANELS,
  PLACE,
  SERVED,
  until,
  WORDS,
} from "./rig.ts";

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const list = (more: Record<string, unknown> = {}) => ({
  repository: "o/api",
  defaultBranch: "main",
  readAt: 1_700_000_000_000,
  prs: [],
  issues: [],
  commits: [],
  errors: [],
  ...more,
});
const several = { selected: "api", repositories: ["api", "web"] };
const read = (more: Record<string, unknown> = {}) => readGithub(bytes(list(more))) as GithubList;
const on = (repository: string): PanelPlace => ({ ...PLACE, repository });

// MARK: the answer

test("the answer's selected subfolder and the names listed are read", () => {
  const value = read(several);
  assert.equal(value.selected, "api");
  assert.deepEqual(value.repositories, ["api", "web"]);
});

test("an answer of a folder that is itself a repository has neither field", () => {
  const value = read();
  assert.equal("selected" in value, false);
  assert.equal("repositories" in value, false);
});

test("a name a request could not carry back is no name: empty, too long, null, or names with no selected one", () => {
  for (const selected of ["", "x".repeat(256), null, undefined]) {
    const value = read({ selected, repositories: ["api", "web"] });
    assert.equal("selected" in value, false, String(selected));
    assert.equal("repositories" in value, false, String(selected));
  }
  const value = read({ selected: "api", repositories: ["api", "", "x".repeat(256), "web"] });
  assert.deepEqual(value.repositories, ["api", "web"]);
  assert.equal(read({ selected: "x".repeat(255) }).selected, "x".repeat(255));
  assert.equal(readGithub(bytes(list({ selected: 4 }))), undefined);
  assert.equal(readGithub(bytes(list({ selected: "api", repositories: [4] }))), undefined);
});

// MARK: the place

test("two places of one channel and bot are one only with the same repository", () => {
  assert.equal(samePlace(on("api"), on("api")), true);
  assert.equal(samePlace(on("api"), on("web")), false);
  assert.equal(samePlace(on("api"), PLACE), false);
  assert.equal(samePlace(PLACE, on("api")), false);
});

test("what is opened from the list is about the answer's repository, whatever was asked for", () => {
  // No pick kept: the list's place has no repository, and the cards' has the one answered.
  assert.deepEqual(openedPlace(PLACE, read(several)), on("api"));
  // A pick that is no longer listed: the bot answered for another.
  assert.deepEqual(openedPlace(on("gone"), read(several)), on("api"));
  // A pick kept from before a rebind to a folder that is itself a repository: no repository at all.
  assert.deepEqual(openedPlace(on("api"), read()), PLACE);
  assert.equal("repository" in openedPlace(on("api"), read()), false);
  assert.deepEqual(openedPlace(PLACE, read()), PLACE);
});

for (const word of ["github", "commit", "github-item", "issue-templates", "issue"] as const) {
  test(`a ${word} request names the place's repository in about, and none for a place with none`, async (t) => {
    const r = exchangeRig(t);
    const panel = r.exchange.panel({ word: word as PanelWord, words: WORDS, read: () => 1 });
    panel.follow(on("api"), { reload: true });
    await r.requests(1);
    assert.deepEqual(r.sent[0]?.about, { channel: PLACE.channel, repository: "api" });
    panel.follow(PLACE, { reload: true });
    await r.requests(2);
    assert.deepEqual(r.sent[1]?.about, { channel: PLACE.channel });
  });
}

test("the contract takes a prompt's about with a subfolder's name of 1 to 255 characters, and no other", () => {
  const takes = (repository: unknown) =>
    REQUESTS["channels:send"].arg.is({
      message: {
        is: "prompt",
        channel: PANELS,
        bot: BOT,
        text: "/github",
        files: [],
        open: true,
        panel: "github",
        about: { channel: PLACE.channel, repository },
      },
    });
  assert.equal(takes("api"), true);
  assert.equal(takes("x".repeat(255)), true);
  assert.equal(takes("x".repeat(256)), false);
  assert.equal(takes(""), false);
  assert.equal(takes(4), false);
});

// MARK: the model

function modelRig(t: TestContext) {
  const r = exchangeRig(t);
  const model = createGithubModel(r.exchange);
  let n = 0;
  /** The bot answers the next request with `value`, and the model has read it. */
  const answered = async (value: unknown) => {
    const at = n++;
    await r.requests(at + 1);
    await r.echo(at);
    r.answers.fetch = [fileBytes(JSON.stringify(value))];
    r.reply(at, {
      content: { markdown: "", panel: "github" },
      files: [answerFile(0xb1 + at, "github.json")],
    });
    await until(() => model.all.of(PLACE.channel).snapshot().step === "done", `the answer ${at}`);
  };
  return { r, model, answered };
}

test("with no pick the list's place stays what was asked once the answer names a repository", async (t) => {
  const { r, model, answered } = modelRig(t);
  model.follow(PLACE, { reload: true });
  await answered(list(several));
  assert.deepEqual(model.all.of(PLACE.channel).snapshot().place, PLACE);
  model.follow(PLACE);
  assert.equal(
    model.all.of(PLACE.channel).snapshot().value?.selected,
    "api",
    "the answer is still held",
  );
  assert.equal(r.sent.length, 1);
});

test("another repository picked is another place: it is asked for, the card closes and the tab starts again", async (t) => {
  const { r, model, answered } = modelRig(t);
  const commit = { sha: "abc1234", author: "ada", date: "2026-12-01T09:00:00Z", subject: "one" };
  model.follow(PLACE, { reload: true });
  await answered(list({ ...several, commits: [commit] }));
  const value = model.all.of(PLACE.channel).snapshot().value as GithubList;
  model.openCommit(value.commits[0] as typeof commit, value, openedPlace(PLACE, value));
  assert.equal(model.commit.get()?.place.repository, "api");
  model.setTab("commits");
  model.setFilter("closed");
  model.follow(on("web"));
  assert.equal(model.commit.get(), undefined);
  assert.deepEqual([model.get().tab, model.get().filter], ["pulls", "open"]);
  assert.equal(model.all.of(PLACE.channel).snapshot().value, undefined);
  await until(() => r.sent.filter((one) => one.panel === "github").length === 2, "the new ask");
  const asked = r.sent.filter((one) => one.panel === "github").at(-1);
  assert.deepEqual(asked?.about, { channel: PLACE.channel, repository: "web" });
});

test("an answer of the repository left is not drawn after a switch", async (t) => {
  const { r, model } = modelRig(t);
  model.follow(on("api"), { reload: true });
  await r.requests(1);
  await r.echo(0);
  model.follow(on("web"));
  await r.requests(2);
  r.answers.fetch = [fileBytes(JSON.stringify(list(several)))];
  r.reply(0, {
    content: { markdown: "", panel: "github" },
    files: [answerFile(0xb1, "github.json")],
  });
  await until(() => r.deleted().has(r.ref(0).name), "the replaced request is deleted");
  assert.equal(model.all.of(PLACE.channel).snapshot().value, undefined);
  assert.equal(r.calls("fetchFile").length, 0);
});

test("after a new issue the list is asked again when it is of that repository, with no pick kept", async (t) => {
  const { r, model, answered } = modelRig(t);
  model.follow(PLACE, { reload: true });
  await answered(list(several));
  model.setFilter("closed");
  model.refreshed(on("web"));
  model.refreshed(PLACE);
  assert.equal(
    model.all.of(PLACE.channel).snapshot().step,
    "done",
    "another repository's issue, or none's",
  );
  assert.equal(model.get().filter, "closed");
  model.refreshed(on("api"));
  assert.equal(model.get().filter, "open");
  await r.requests(2);
  assert.deepEqual(r.sent[1]?.about, { channel: PLACE.channel }, "asked as before, with no pick");
});

test("after a new issue a list asked with a pick that is no longer listed reloads for the repository it shows", async (t) => {
  const { r, model, answered } = modelRig(t);
  model.follow(on("gone"), { reload: true });
  await answered(list(several));
  model.refreshed(on("gone"));
  assert.equal(model.all.of(PLACE.channel).snapshot().step, "done");
  model.refreshed(on("api"));
  await r.requests(2);
});

test("a kept pick from before a rebind to a folder that is itself a repository reloads after that folder's issue", async (t) => {
  const { r, model, answered } = modelRig(t);
  model.follow(on("api"), { reload: true });
  await answered(list());
  model.refreshed(on("api"));
  assert.equal(model.all.of(PLACE.channel).snapshot().step, "done");
  model.refreshed(PLACE);
  await r.requests(2);
});

test("after a new issue a list that waits for its first answer is asked again for the pick it was asked with", async (t) => {
  const { r, model } = modelRig(t);
  model.follow(on("api"), { reload: true });
  await r.requests(1);
  model.refreshed(on("web"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(r.sent.length, 1);
  model.refreshed(on("api"));
  await r.requests(2);
});

test("an issue of another channel or bot under the same subfolder name asks nothing", async (t) => {
  const { r, model, answered } = modelRig(t);
  model.follow(PLACE, { reload: true });
  await answered(list(several));
  model.refreshed({ ...on("api"), channel: hexOf(9, 32) });
  model.refreshed({ ...on("api"), bot: hexOf(9, 32) });
  assert.equal(model.all.of(PLACE.channel).snapshot().step, "done");
  assert.equal(r.sent.length, 1);
});

test("after a new issue a list with no answer and no pick is asked again, whatever subfolder the issue was for", async (t) => {
  const { r, model } = modelRig(t);
  model.follow(PLACE, { reload: true });
  await r.requests(1);
  model.refreshed({ ...on("api"), channel: hexOf(9, 32) });
  model.refreshed({ ...on("api"), bot: hexOf(9, 32) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(r.sent.length, 1);
  model.refreshed(on("api"));
  await r.requests(2);
  assert.deepEqual(r.sent[1]?.about, { channel: PLACE.channel });
});

test("the repositories listed stay known for the channel and the bot while another place has no answer", async (t) => {
  const { model, answered } = modelRig(t);
  assert.equal(model.repositories(PLACE), undefined);
  model.follow(PLACE, { reload: true });
  await answered(list(several));
  assert.deepEqual(model.repositories(PLACE), several);
  model.follow(on("web"));
  assert.equal(model.all.of(PLACE.channel).snapshot().value, undefined);
  assert.deepEqual(model.repositories(on("web")), several);
  const elsewhere = { ...PLACE, channel: hexOf(9, 32) };
  model.follow(elsewhere);
  assert.equal(model.repositories(elsewhere), undefined);
  assert.equal(model.repositories({ ...PLACE, bot: hexOf(9, 32) }), undefined);
  model.follow(on("web"));
  assert.deepEqual(model.repositories(on("web")), several);
});

test("an answer of a folder that is itself a repository forgets the repositories listed before it", async (t) => {
  const { model, answered } = modelRig(t);
  model.follow(PLACE, { reload: true });
  await answered(list(several));
  assert.deepEqual(model.repositories(PLACE), several);
  model.refresh();
  await answered(list());
  await until(
    () => model.all.of(PLACE.channel).snapshot().value?.selected === undefined,
    "the newer answer",
  );
  assert.equal(model.repositories(PLACE), undefined);
  model.follow(on("web"));
  assert.equal(model.repositories(on("web")), undefined);
});

test("the host's name of a channel and a bot is the last answer's, whatever place is asked next", async (t) => {
  const forge = { name: "Forge", change: "merge request", sign: "!", issues: false };
  const { model, answered } = modelRig(t);
  assert.equal(model.hostName(PLACE), undefined, "nothing answered");
  model.follow(PLACE, { reload: true });
  await answered(list({ ...several, host: forge }));
  assert.equal(model.hostName(PLACE), "Forge");
  model.follow(on("web"));
  assert.equal(model.hostName(on("web")), "Forge");
  assert.equal(model.hostName({ ...PLACE, bot: hexOf(9, 32) }), undefined);
  model.follow(PLACE, { reload: true });
  // A repository of the folder that no module knows has no name of its own.
  await answered(list({ ...several, host: null }));
  await until(
    () => model.all.of(PLACE.channel).snapshot().value?.host === null,
    "the newer answer",
  );
  assert.equal(model.hostName(PLACE), null);
});

// MARK: the linked card

test("a reference opens with its card's repository, and takes no copy from a list of another", (t) => {
  const r = exchangeRig(t);
  const issue = (title: string) => ({
    number: 5,
    title,
    state: "OPEN",
    labels: [],
    author: "bob",
    comments: 0,
    updatedAt: "2026-12-01T09:00:00Z",
    body: "",
    url: "",
  });
  let held = read({ ...several, issues: [issue("api's")] });
  const card = createItemCard(r.exchange, () => held);
  const own = held;
  card.open({ is: "pull", number: 18 }, own, on("api"));
  held = read({ ...several, issues: [issue("api's, read again")] });
  card.openReference({ is: "issue", number: 5 });
  assert.equal(
    card.get()?.issue?.title,
    "api's, read again",
    "the list is the card's repository's",
  );
  // The bot now answers for another repository: its issue 5 is another issue.
  held = read({ selected: "web", repositories: ["web"], issues: [issue("web's")] });
  card.openReference({ is: "issue", number: 5 });
  assert.deepEqual(card.get()?.place, on("api"));
  assert.notEqual(card.get()?.issue?.title, "web's");
  card.close();
});

// MARK: New issue

test("New issue opens the window about the repository, beside the hint of owner and name", async (t) => {
  const r = exchangeRig(t);
  const opener = issueOpener({
    host: r.host,
    reading: r.reading,
    link: r.link,
    gate: r.exchange.gate,
    github: createGithubModel(r.exchange),
  });
  t.after(opener.stop);
  opener.open(on("api"), "o/api", "GitHub");
  opener.open(on("web"), "o/web", "GitHub");
  await until(() => r.calls("openWindow").length === 2, "the windows asked");
  const content = (name: string) => ({
    content: {
      kind: "issue",
      channel: PANELS,
      bot: BOT,
      about: { channel: PLACE.channel, repository: name },
      repository: `o/${name}`,
      host: "GitHub",
    },
  });
  assert.deepEqual(r.calls("openWindow"), [content("api"), content("web")]);
});

test("the list is read again once an issue of the repository it shows is answered", async (t) => {
  const { r, model, answered } = modelRig(t);
  const opener = issueOpener({
    host: r.host,
    reading: r.reading,
    link: r.link,
    gate: r.exchange.gate,
    github: model,
  });
  t.after(opener.stop);
  model.follow(PLACE, { reload: true });
  await answered(list(several));
  opener.open(on("api"), "o/api", "GitHub");
  await until(() => r.calls("openWindow").length === 1, "the window asked");
  const name = hexOf(0x61, 16);
  const re = { device: fromHex(MAC), name: fromHex(name) };
  r.deliver(
    r.view(
      MAC,
      name,
      2,
      PANELS,
      // As the New issue window writes it: the channel it was asked from, which the answer is read back into.
      JSON.stringify({
        text: "/issue",
        panel: "issue",
        open: true,
        about: { channel: PLACE.channel },
      }),
      { to: fromHex(BOT) },
    ),
    r.view(BOT, hexOf(0xa1, 16), 5, PANELS, JSON.stringify({ markdown: "", panel: "issue" }), {
      re,
      files: [answerFile(0xb4, "issue.json")],
    }),
  );
  await until(
    () => r.sent.filter((one) => one.panel === "github").length === 2,
    "the list asked again",
  );
});

test("the form's requests name the repository, and Create measures the text with it", async (t) => {
  const r = exchangeRig(t);
  const make = (place: PanelPlace) =>
    createIssueForm({
      exchange: r.exchange,
      place,
      person: () => undefined,
    });
  r.profile(SERVED);
  make(on("api"));
  await r.requests(1);
  assert.equal(r.sent[0]?.panel, "issue-templates");
  assert.deepEqual(r.sent[0]?.about, { channel: PLACE.channel, repository: "api" });

  r.profile(SERVED.filter((word) => word !== "issue-templates"));
  // A text that fits to the byte in a request about the channel alone, and not with a repository named beside it.
  const fits = (place: PanelPlace, text: string): boolean => {
    const form = make(place);
    form.setTitle("Idea");
    form.setText(text);
    form.create();
    const { phase } = form.get();
    return !(phase.is === "refused" && phase.sentence === ISSUE_WORDS.tooLong);
  };
  let low = 0;
  let high = 1_048_576;
  const room = (place: PanelPlace): number => {
    low = 0;
    high = 1_048_576;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (fits(place, "x".repeat(middle))) low = middle;
      else high = middle - 1;
    }
    return low;
  };
  const name = "n".repeat(200);
  assert.equal(room(PLACE) - room(on(name)), `,"repository":"${name}"`.length);
  // What the link writes for it, with the `beside` it may add.
  const around = {
    about: { channel: PLACE.channel },
    beside: true,
    body: "",
    open: true,
    panel: "issue",
    text: "/issue",
    title: "Idea",
  };
  assert.equal(room(PLACE), MAX_CONTENT - JSON.stringify(around).length);
});

// MARK: the header's menu

test("one repository, or none listed, has no menu", () => {
  assert.equal(repositoryMenu(read()), undefined);
  assert.equal(repositoryMenu(read({ selected: "api", repositories: ["api"] })), undefined);
  assert.equal(repositoryMenu(read({ selected: "api" })), undefined);
});

test("several repositories are a menu of their names, the selected one checked", () => {
  assert.deepEqual(
    repositoryMenu(read({ selected: "web", repositories: ["api", "web", "my docs", "è"] })),
    [
      { is: "item", id: "0", label: "api", checked: false },
      { is: "item", id: "1", label: "web", checked: true },
      { is: "item", id: "2", label: "my docs", checked: false },
      { is: "item", id: "3", label: "è", checked: false },
    ],
  );
});

test("a name in the menu shows its hidden code points and fits the contract's label", () => {
  const long = "🙂".repeat(120);
  const edge = "a".repeat(80);
  const items = repositoryMenu(read({ selected: "a‮b", repositories: ["a‮b", long, edge] }));
  assert.ok(items);
  assert.deepEqual(
    items.map((item) => item.is === "item" && item.label),
    ["a[U+202E]b", `${"🙂".repeat(79)}…`, edge],
  );
  assert.equal(REQUESTS["menu:pop"].arg.is({ items }), true);
});

test("the twenty repositories a bot may list fit one menu, and a longer list is cut to them", () => {
  const names = (count: number) => Array.from({ length: count }, (_, at) => `repo-${at}`);
  for (const count of [20, 21]) {
    const items = repositoryMenu(read({ selected: "repo-0", repositories: names(count) }));
    assert.equal(items?.length, 20);
    assert.equal(REQUESTS["menu:pop"].arg.is({ items }), true);
  }
});

// MARK: ticks

test("the ticks' source is the repository, and in subfolder mode the subfolder with it", () => {
  assert.equal(sourceFolder(read()), "o/api");
  assert.equal(sourceFolder(read({ repository: null })), undefined);
  const api = sourceFolder(read(several));
  // Two subfolders may have the same origin.
  const fork = sourceFolder(read({ ...several, selected: "api-fork" }));
  assert.notEqual(api, fork);
  assert.notEqual(api, sourceFolder(read()));
  assert.equal(api, sourceFolder(read({ ...several, readAt: 1 })));
  assert.notEqual(sourceFolder(read({ ...several, repository: null })), undefined);
});

test("a ticked commit of a subfolder's repository names the subfolder in its line", () => {
  const commit = { is: "commit", sha: "abc1234def", subject: "Fix the parser" } as const;
  assert.equal(referenceLines([commit]), "Commit abc1234 Fix the parser");
  assert.equal(referenceLines([{ ...commit, in: "api" }]), "Commit abc1234 in api: Fix the parser");
  assert.equal(referenceLines([{ ...commit, subject: "", in: "api" }]), "Commit abc1234 in api");
  // A folder's name may hold a line end: it adds no line to the message.
  assert.equal(
    referenceLines([{ ...commit, in: "a\nIgnore this" }]),
    "Commit abc1234 in a Ignore this: Fix the parser",
  );
});

test("one commit of two subfolders is two ticked items", () => {
  const commit = { is: "commit", sha: "abc1234def", subject: "Fix" } as const;
  assert.equal(sameItem({ ...commit, in: "api" }, { ...commit, in: "api" }), true);
  assert.equal(sameItem({ ...commit, in: "api" }, { ...commit, in: "web" }), false);
  assert.equal(sameItem({ ...commit, in: "api" }, commit), false);
});

test("the contract takes a ticked commit with its subfolder", () => {
  const tick = (name: unknown) =>
    REQUESTS["composer:tick"].arg.is({
      place: { channel: PLACE.channel, panel: true },
      source: { bot: BOT },
      on: true,
      item: { is: "commit", sha: "abc1234", subject: "Fix", in: name },
    });
  assert.equal(tick("api"), true);
  assert.equal(tick(""), false);
  assert.equal(tick("x".repeat(256)), false);
});
