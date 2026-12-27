/**
 * The `Repositories` page's rules (code host design 6.3): the groups its channels make, what a group says while its bot is off, the
 * words over the change requests, and what the page's lists keep and ask over the exchange. Synthetic content.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { PanelPlace, PanelState } from "../../../app/pages/panels/exchange/exchange.ts";
import { type GithubList, readGithub } from "../../../app/pages/panels/github/list.ts";
import { createGithubModel } from "../../../app/pages/panels/github/model.ts";
import {
  changesTab,
  groupStatus,
  repositoryGroups,
} from "../../../app/pages/panels/github/repositories.ts";
import { hexOf } from "../reading/fixtures.ts";
import { answerFile, BOT, exchangeRig, fileBytes, PLACE, SERVED, SHOWN, until } from "./rig.ts";

const RECORDED = (
  JSON.parse(
    readFileSync(join(import.meta.dirname, "../../chat/relay/panel-answers.json"), "utf8"),
  ) as { cases: { name: string; blob: Record<string, unknown> }[] }
).cases.find((one) => one.name === "github")?.blob as Record<string, unknown>;

const FORGE = { name: "Forge", change: "merge request", sign: "!", issues: false };
const GITHUB = { name: "GitHub", change: "pull request", sign: "#", issues: true };

const listed = (more: Record<string, unknown> = {}): GithubList => {
  const read = readGithub(new TextEncoder().encode(JSON.stringify({ ...RECORDED, ...more })));
  assert.ok(read);
  return read;
};

const state = (more: Partial<PanelState<GithubList>> = {}): PanelState<GithubList> => ({
  step: "done",
  refused: false,
  ...more,
});

const A = hexOf(1, 32);
const B = hexOf(2, 32);
const C = hexOf(4, 32);
const listing = (channel: string, more: Partial<PanelState<GithubList>> = {}) => ({
  channel,
  bot: BOT,
  state: state(more),
});
const members = (groups: ReturnType<typeof repositoryGroups>) =>
  groups.map(({ members, source }) => [members.map((one) => one.channel), source.channel]);

test("two channels on one repository make one group, which draws the newest answer", () => {
  const groups = repositoryGroups([
    listing(A, { value: listed({ readAt: 1000 }) }),
    listing(B, { value: listed({ repository: "Alice/Demo", readAt: 2000, host: GITHUB }) }),
    listing(C, { value: listed({ repository: "alice/other", readAt: 3000 }) }),
  ]);
  assert.deepEqual(members(groups), [
    [[A, B], B],
    [[C], C],
  ]);
});

test("an answer the bot refused since is not drawn over one it did not", () => {
  const groups = repositoryGroups([
    listing(A, { value: listed({ readAt: 1000 }) }),
    listing(B, {
      step: "failed",
      value: listed({ readAt: 2000 }),
      refused: true,
      sentence: "Not trusted.",
    }),
  ]);
  assert.deepEqual(members(groups), [[[A, B], A]]);
});

test("one name on two hosts is two repositories", () => {
  const groups = repositoryGroups([
    listing(A, { value: listed() }),
    listing(B, { value: listed({ host: FORGE }) }),
  ]);
  assert.equal(groups.length, 2);
});

test("a channel on a host with no module has no group; one not answered, or with no repository name, has its own", () => {
  const groups = repositoryGroups([
    listing(A, { value: listed({ host: null }) }),
    listing(B, { step: "waiting" }),
    listing(C, { value: listed({ repository: null }) }),
    listing(hexOf(5, 32), { value: listed({ repository: null }) }),
  ]);
  assert.deepEqual(members(groups), [
    [[B], B],
    [[C], C],
    [[hexOf(5, 32)], hexOf(5, 32)],
  ]);
});

test("a bot that is off leaves its group with the word that it does not answer, over its last answer too", () => {
  const off = "Ada does not answer.";
  for (const [what, held, away, said] of [
    ["waits, online", state({ step: "waiting" }), false, "Waiting for Ada…"],
    ["waits, off", state({ step: "waiting" }), true, off],
    ["sends, off", state({ step: "sending" }), true, off],
    ["waits over a list, off", state({ step: "waiting", value: listed() }), true, off],
    ["not asked, off", state({ step: "idle" }), true, off],
    ["not asked, online", state({ step: "idle" }), false, "Waiting for Ada…"],
    ["holds a list and asks nothing, off", state({ value: listed() }), true, undefined],
    ["holds a list, online", state({ value: listed() }), false, undefined],
    ["its file comes from the relay", state({ step: "fetching" }), true, "Waiting for Ada…"],
    [
      "too old",
      state({ step: "idle", served: false, place: PLACE }),
      true,
      "Update the bot to see its GitHub pull requests and issues here.",
    ],
    ["failed", state({ step: "failed", sentence: "Not sent." }), true, "Not sent."],
    ["refused: drawn as an alert", state({ sentence: "No.", refused: true }), true, undefined],
  ] as const)
    assert.equal(groupStatus(held, "Ada", away), said, what);
});

test("the change requests' tab says the hosts' word, or the app's own where they differ", () => {
  assert.equal(changesTab([GITHUB, GITHUB]), "Pull requests");
  assert.equal(changesTab([FORGE]), "Merge requests");
  assert.equal(changesTab([GITHUB, FORGE]), "Change requests");
});

// MARK: what the page asks and keeps

const OTHER = hexOf(2, 32);
const ADA = hexOf(8, 32);
const PLACES: readonly PanelPlace[] = [PLACE, { channel: OTHER, bot: ADA, repository: "shop" }];

function rig(t: TestContext) {
  const r = exchangeRig(t);
  r.profile(SERVED, undefined, ADA);
  return { r, model: createGithubModel(r.exchange) };
}

/** The bot answers request `n`, and the page's list of `channel` has read it. */
async function answer(
  { r, model }: ReturnType<typeof rig>,
  n: number,
  channel: string,
  value: unknown = RECORDED,
): Promise<void> {
  await r.echo(n);
  r.answers.fetch = [fileBytes(JSON.stringify(value))];
  r.reply(n, {
    sender: r.sent[n]?.bot as string,
    content: { markdown: "", panel: "github" },
    files: [answerFile(0xb1 + n, "github.json")],
  });
  await until(() => model.all.of(channel).snapshot().step === "done", `the answer ${n}`);
}

test("the page asks each channel's bot once, and again as it appears only of a bot that has answered", async (t) => {
  const page = rig(t);
  const { r, model } = page;
  model.all.appear(PLACES);
  await r.requests(2);
  assert.deepEqual(
    r.sent.map(({ bot, about, panel }) => [bot, about, panel]),
    [
      [BOT, { channel: SHOWN }, "github"],
      [ADA, { channel: OTHER, repository: "shop" }, "github"],
    ],
  );
  // Ada's bot is off: its request waits, also as the page appears again.
  model.all.follow(PLACES);
  model.all.appear(PLACES);
  await answer(page, 0, SHOWN);
  await r.requests(2);
  model.all.appear(PLACES);
  await r.requests(3);
  assert.equal(r.sent[2]?.bot, BOT, "the bot that answered alone");
  assert.equal(model.all.of(OTHER).snapshot().step, "waiting");
});

test("Refresh asks every bot, in place of a request that was never answered", async (t) => {
  const { r, model } = rig(t);
  model.all.appear(PLACES);
  await r.requests(2);
  await r.echo(0);
  await r.echo(1);
  model.all.refresh();
  await r.requests(4);
  assert.deepEqual(
    r.sent.slice(2).map(({ bot }) => bot),
    [BOT, ADA],
  );
  await until(() => [0, 1].every((n) => r.deleted().has(r.ref(n).name)), "the old requests go");
});

test("a card goes with the channel and the bot of its list, a lone one with its channel", async (t) => {
  const page = rig(t);
  const { r, model } = page;
  r.profile([...SERVED], undefined, BOT);
  model.all.appear([PLACE]);
  await r.requests(1);
  await answer(page, 0, SHOWN);
  const value = model.all.of(SHOWN).snapshot().value as GithubList;
  const item = { is: "issue", number: value.issues[0]?.number as number } as const;
  const here = [{ channel: SHOWN, bot: BOT }];
  const opened = () => {
    model.openItem(item, value, PLACE);
    assert.ok(model.item.get());
  };
  opened();
  model.keepCards([SHOWN], here);
  assert.ok(model.item.get(), "its channel and bot are there");
  model.keepCards([SHOWN], [{ channel: SHOWN, bot: ADA }]);
  assert.equal(model.item.get(), undefined, "another bot");
  opened();
  model.keepCards([], []);
  assert.equal(model.item.get(), undefined, "no channel");
  const [commit] = value.commits;
  assert.ok(commit);
  model.openCommit(commit, value, PLACE);
  model.keepCards([SHOWN], []);
  assert.equal(model.commit.get(), undefined, "a commit's card too");
  // A thread's card is of no list: another bot may be the thread's than the one the channel's view asks.
  model.openLoneItem(
    item,
    { name: "alice/demo", domain: "github.com", items: [], commits: [] },
    PLACE,
  );
  model.keepCards([SHOWN], []);
  assert.ok(model.item.get(), "the channel is there");
  model.keepCards([], []);
  assert.equal(model.item.get(), undefined);
});

test("a place with nothing read is asked as it joins the page; one with a list is not", async (t) => {
  const page = rig(t);
  const { r, model } = page;
  model.all.appear([PLACE]);
  await r.requests(1);
  await answer(page, 0, SHOWN);
  model.all.follow(PLACES);
  await r.requests(2);
  assert.equal(r.sent[1]?.bot, ADA);
  assert.ok(model.all.of(SHOWN).snapshot().value, "the last answer stays");
});

test("the page's filter is Open as it appears and its tab is kept", (t) => {
  const { model } = rig(t);
  assert.deepEqual(model.all.get(), { tab: "pulls", filter: "open" });
  model.all.setTab("issues");
  model.all.setFilter("closed");
  model.all.refresh();
  assert.deepEqual(model.all.get(), { tab: "issues", filter: "closed" });
  model.all.appear([]);
  assert.deepEqual(model.all.get(), { tab: "issues", filter: "open" });
});

test("a card looks for a reference in the newest list of its channel and bot, the page's too", async (t) => {
  const page = rig(t);
  const { r, model } = page;
  r.profile([...SERVED], undefined, BOT);
  model.all.appear([PLACE]);
  await r.requests(1);
  const [issue] = RECORDED.issues as Record<string, unknown>[];
  await answer(page, 0, SHOWN, { ...RECORDED, issues: [issue, { ...issue, number: 99 }] });
  const value = model.all.of(SHOWN).snapshot().value as GithubList;
  // The card was opened from an older list, which held no #99.
  model.openItem({ is: "issue", number: 99 }, { ...value, issues: [] }, PLACE);
  assert.equal(model.item.get()?.issue, undefined);
  model.item.openReference({ is: "issue", number: 99 });
  assert.equal(model.item.get()?.issue?.number, 99);
});
