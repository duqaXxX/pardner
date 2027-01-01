/**
 * One request's life (P8 design 4): when it goes,
 * what its answer comes to, the blob with its retry, and the request and the bot's messages deleted,
 * also those that come late.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Json } from "../../../app/host-interface.ts";
import {
  isWaiting,
  type OpenedFile,
  type Panel,
  type PanelState,
  type PanelWord,
  panelStatus,
  stateAt,
  waitingWords,
} from "../../../app/pages/panels/exchange/exchange.ts";
import { fromHex, refKey } from "../../../app/pages/shared/reading/ids.ts";
import { hexOf } from "../reading/fixtures.ts";
import {
  answerFile,
  BOT,
  type ExchangeRig,
  exchangeRig,
  fileBytes,
  gate,
  MAC,
  PANELS,
  PHONE,
  PLACE,
  SERVED,
  SHOWN,
  until,
  WORDS,
} from "./rig.ts";

interface List {
  folder: string;
}
const readList = (bytes: Uint8Array): List | undefined => {
  const value = JSON.parse(new TextDecoder().decode(bytes)) as { folder?: unknown };
  return typeof value.folder === "string" ? { folder: value.folder } : undefined;
};
const LIST = fileBytes('{"folder":"/work"}');

const panel = (r: ExchangeRig, word: PanelWord = "files"): Panel<List> =>
  r.exchange.panel({ word, words: WORDS, read: readList });

/** A panel with its first request sent, and a view that waits for its answer. */
async function asked(t: TestContext, options: Parameters<typeof exchangeRig>[1] = {}) {
  const r = exchangeRig(t, options);
  const files = panel(r);
  const leave = files.subscribe(() => {});
  files.follow(PLACE);
  await r.requests(1);
  return { r, files, leave };
}

/** Request `n` answered with a list, and the answer read. */
async function answered(r: ExchangeRig, files: Panel<List>, n: number): Promise<void> {
  r.answers.fetch = [LIST];
  await r.echo(n);
  r.reply(n, { files: [answerFile()] });
  await until(() => files.snapshot().step === "done", "the list is read");
}

const turns = async (count = 20) => {
  for (let i = 0; i < count; i++) await new Promise((resolve) => setImmediate(resolve));
};

test("a panel says an old bot first, then a wait, then what the last request came to", () => {
  const OLD = "Update the bot.";
  const say = (state: Partial<PanelState<unknown>>) =>
    panelStatus({ step: "idle", refused: false, place: PLACE, ...state }, "Mini", OLD);
  const waiting = { words: waitingWords("Mini"), refused: false };
  for (const step of ["idle", "done", "failed"] as const) assert.equal(say({ step }), undefined);
  for (const step of ["resolving", "sending", "waiting", "fetching"] as const) {
    assert.deepEqual(say({ step }), waiting);
    assert.deepEqual(say({ step, sentence: "Said meanwhile." }), waiting);
  }
  for (const refused of [false, true])
    assert.deepEqual(say({ step: "failed", sentence: "No.", refused }), { words: "No.", refused });
  // The old bot's line is nobody's refusal, whatever is held.
  for (const state of [
    {},
    { step: "waiting" },
    { step: "failed", sentence: "No." },
    { step: "failed", sentence: "No.", refused: true },
  ] as const)
    assert.deepEqual(say({ served: false, ...state }), { words: OLD, refused: false });
  assert.equal(say({ served: true }), undefined);
  // With no place there is no bot to call old.
  const nowhere: PanelState<unknown> = { step: "idle", refused: false, served: false };
  assert.equal(panelStatus(nowhere, "Mini", OLD), undefined);
});

test("what is held of one place reads as not asked in another", () => {
  const held: PanelState<string> = {
    step: "failed",
    place: PLACE,
    served: true,
    value: "list",
    readAt: 1,
    sentence: "No.",
    refused: true,
  };
  const unread = { step: "idle", refused: false };
  assert.equal(stateAt(held, { ...PLACE }), held);
  for (const place of [
    { ...PLACE, channel: hexOf(8, 32) },
    { ...PLACE, bot: hexOf(8, 32) },
    { ...PLACE, thread: refKey({ device: MAC, name: hexOf(4, 16) }) },
    { ...PLACE, repository: "apps/web" },
    undefined,
  ])
    assert.deepEqual(stateAt(held, place), unread);
  const none: PanelState<string> = { step: "idle", refused: false };
  assert.equal(stateAt(none, undefined), none);
  assert.deepEqual(stateAt(none, PLACE), unread);
});

test("a request goes to the Panels channel as the panel writes it, about the place", async (t) => {
  const { r, files } = await asked(t);
  assert.deepEqual(r.sent[0], {
    is: "control",
    channel: PANELS,
    bot: BOT,
    files: [],
    panel: "files",
    about: { channel: SHOWN },
  });
  assert.equal(files.snapshot().step, "waiting");
  assert.equal(isWaiting(files.snapshot()), true);
  assert.equal(waitingWords("Mini"), "Waiting for Mini…");
});

test("a thread of the place is in `about`, and a request's own fields beside its word", async (t) => {
  const r = exchangeRig(t);
  const thread = refKey({ device: MAC, name: hexOf(4, 16) });
  const commit = panel(r, "commit");
  commit.use({ ...PLACE, thread });
  commit.refresh({ sha: "e34dd3d" });
  await r.requests(1);
  assert.deepEqual(r.sent[0]?.about, { channel: SHOWN, thread });
  assert.equal(r.sent[0]?.sha, "e34dd3d");
});

test("the bot's own state is asked about no channel: `updates` carries no `about`, and `update` the version it expects", async (t) => {
  const r = exchangeRig(t);
  r.profile([...SERVED, "updates"]);
  const read = panel(r, "updates");
  read.follow(PLACE);
  await r.requests(1);
  assert.equal("about" in (r.sent[0] as object), false);
  assert.equal(r.sent[0]?.panel, "updates");
  const act = panel(r, "update");
  act.use(PLACE);
  act.refresh({ expect: "0.18.0" });
  await r.requests(2);
  assert.equal("about" in (r.sent[1] as object), false);
  assert.equal(r.sent[1]?.expect, "0.18.0");
  // The written content, the one the bot reads, holds the word, the version and no subject.
  const content = JSON.parse(r.requestOf(1).content) as Record<string, unknown>;
  assert.deepEqual(
    { panel: content.panel, expect: content.expect, about: content.about },
    { panel: "update", expect: "0.18.0", about: undefined },
  );
});

test("a bot whose profile does not name `updates` is never asked for them or told to update", async (t) => {
  const r = exchangeRig(t);
  const read = panel(r, "updates");
  const act = panel(r, "update");
  read.follow(PLACE);
  act.use(PLACE);
  act.refresh({ expect: "0.18.0" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(read.snapshot().served, false);
  assert.equal(r.sent.length, 0);
});

test("an empty `by` is left out, as the contract takes no empty one", async (t) => {
  const r = exchangeRig(t);
  const issue = panel(r, "issue");
  issue.use(PLACE);
  issue.refresh({ title: "Idea", body: "", by: "" });
  await r.requests(1);
  assert.equal("by" in (r.sent[0] as object), false);
  assert.equal(r.sent[0]?.body, "");
  issue.refresh({ title: "Idea", body: "", by: "Ana" });
  await r.requests(2);
  assert.equal(r.sent[1]?.by, "Ana");
});

test("nothing is sent while the person is not the one member of the channel", async (t) => {
  const r = exchangeRig(t);
  r.answers.alone = false;
  r.fake.set({ createChannel: { is: "refused", why: "no" } });
  const files = panel(r);
  files.follow(PLACE);
  await until(() => files.snapshot().step === "failed", "the request fails");
  assert.equal(r.sent.length, 0);
  assert.equal(
    files.snapshot().sentence,
    "Pardner could not set up the channel it asks your bot through. Try again in a moment.",
  );
});

test("`alone` is asked again before each send: a member who joined stops the request", async (t) => {
  const r = exchangeRig(t);
  const files = panel(r);
  // The channel is resolved while the person is alone, and joined before the send.
  let asks = 0;
  Object.defineProperty(r.answers, "alone", { get: () => ++asks === 1 });
  files.follow(PLACE);
  await until(() => files.snapshot().step === "failed", "the request fails");
  assert.equal(files.snapshot().sentence, WORDS.notSent);
  assert.equal(r.sent.length, 0);
  assert.equal(asks, 2);
});

test("with no row of this Mac nothing is sent", async (t) => {
  const r = exchangeRig(t);
  r.devices(false);
  const files = panel(r);
  files.follow(PLACE);
  await until(() => files.snapshot().step === "failed", "the request fails");
  assert.equal(files.snapshot().sentence, WORDS.notSent);
  assert.equal(r.sent.length, 0);
});

test("a bot that does not list the panel is not asked, nor one whose profile is not read", async (t) => {
  const r = exchangeRig(t);
  r.profile(undefined);
  const files = panel(r);
  files.follow(PLACE);
  assert.equal(files.snapshot().served, false);
  files.refresh();
  assert.equal(files.snapshot().step, "idle");

  const other = panel(r);
  other.follow({ ...PLACE, bot: hexOf(8, 32) });
  assert.equal(other.snapshot().served, undefined);
  await turns();
  assert.equal(r.sent.length, 0);
});

test("a view learns that the profile came, and asks then", async (t) => {
  const r = exchangeRig(t);
  r.profile([]);
  const files = panel(r);
  let told = 0;
  files.subscribe(() => told++);
  files.follow(PLACE);
  assert.equal(files.snapshot().served, false);
  const before = told;
  r.profile(["files"]);
  assert.equal(files.snapshot().served, true);
  assert.equal(told, before + 1);
  files.follow(PLACE);
  await r.requests(1);
});

test("a new issue is asked of a bot that lists `github`", async (t) => {
  const r = exchangeRig(t);
  r.profile(["github", "commit", "github-item", "issue-templates", "files"]);
  const issue = panel(r, "issue");
  issue.use(PLACE);
  assert.equal(issue.snapshot().served, true);
  issue.refresh({ title: "T", body: "" });
  await r.requests(1);
});

test("a refresh replaced while the channel is resolved queues nothing", async (t) => {
  const r = exchangeRig(t);
  const hold = gate();
  r.held.alone = hold.wait;
  const files = panel(r);
  files.follow(PLACE);
  files.cancel();
  hold.open();
  await turns();
  assert.equal(r.sent.length, 0);
  assert.equal(files.snapshot().step, "idle");
});

test("a request replaced while its send is in flight is deleted once the reading holds it", async (t) => {
  const r = exchangeRig(t);
  const hold = gate();
  r.held.send = hold.wait;
  const files = panel(r);
  files.follow(PLACE);
  await until(() => r.sent.length === 1, "the send");
  files.use(undefined);
  r.held.send = undefined;
  hold.open();
  await turns();
  await r.echo(0);
  await until(() => r.deleted().has(r.ref(0).name), "the request is deleted");
});

for (const [what, send] of [
  ["refused", "refused"],
  ["that throws", "throws"],
] as const)
  test(`a send ${what} leaves the sentence that it was not sent`, async (t) => {
    const r = exchangeRig(t);
    r.answers.send = send;
    const files = panel(r);
    files.follow(PLACE);
    await until(() => files.snapshot().step === "failed", "the request fails");
    assert.equal(files.snapshot().sentence, WORDS.notSent);
    assert.equal(files.snapshot().refused, false);
  });

test("an item the relay refused was not sent, whether it is told before or after the send answers", async (t) => {
  const { r, files } = await asked(t);
  r.undelivered(SHOWN, r.ref(0).name);
  assert.equal(files.snapshot().step, "waiting");
  r.undelivered(PANELS, r.ref(0).name);
  assert.equal(files.snapshot().step, "failed");
  assert.equal(files.snapshot().sentence, WORDS.notSent);

  const hold = gate();
  r.held.send = hold.wait;
  files.refresh();
  await until(() => r.sent.length === 2, "the second send");
  r.undelivered(PANELS, r.ref(1).name);
  hold.open();
  await until(() => files.snapshot().step === "failed", "the second fails");
  assert.equal(files.snapshot().sentence, WORDS.notSent);
});

test("an answer is read, kept with its time, and the request and every reply are deleted", async (t) => {
  const { r, files } = await asked(t);
  r.answers.fetch = [LIST];
  await r.echo(0);
  const start = r.reply(0, { row: "started" });
  assert.equal(files.snapshot().step, "waiting", "a start is not the answer");
  const answer = r.reply(0, { files: [answerFile()] });
  assert.equal(files.snapshot().step, "fetching");
  await until(() => files.snapshot().step === "done", "the list is read");
  assert.deepEqual(files.snapshot().value, { folder: "/work" });
  const at = r.reading.snapshot().reading.channels.get(PANELS)?.messages.at(-1)?.time;
  assert.equal(files.snapshot().readAt, at);
  assert.equal(files.snapshot().sentence, undefined);
  assert.deepEqual(r.deleted(), new Set([r.ref(0).name, start, answer]));
  assert.deepEqual(r.calls("fetchFile"), [{ channel: PANELS, blob: hexOf(0xb1, 32) }]);
});

for (const [what, reply, sentence, refused] of [
  ["a refusal", { content: { markdown: "No folder." } }, "No folder.", true],
  ["an empty answer", { content: { markdown: "" } }, WORDS.unreadable, false],
  ["a request not read", { row: "not-run" }, "Mini could not read the request.", false],
  [
    "a request only a newer bot reads",
    { row: "not-run", content: { why: "newer-bot" } },
    "Update Mini to use this.",
    false,
  ],
  [
    "an answer with text beside its file",
    { content: { markdown: "No." }, files: [answerFile()] },
    "No.",
    true,
  ],
] as const)
  test(`${what} is the panel's sentence, and everything is deleted`, async (t) => {
    const { r, files } = await asked(t);
    await r.echo(0);
    const started = "row" in reply ? [] : [r.reply(0, { row: "started" })];
    const name = r.reply(0, reply);
    assert.equal(files.snapshot().step, "failed");
    assert.equal(files.snapshot().sentence, sentence);
    assert.equal(files.snapshot().refused, refused);
    assert.deepEqual(r.deleted(), new Set([r.ref(0).name, ...started, name]));
    assert.equal(r.calls("fetchFile").length, 0);
  });

for (const [what, fetched] of [
  ["gone", { is: "gone" }],
  ["of another shape", fileBytes('{"folder":7}')],
  ["no JSON", fileBytes("{")],
] as const)
  test(`a blob ${what} is final: unreadable, and everything is deleted`, async (t) => {
    const { r, files } = await asked(t);
    r.answers.fetch = [fetched];
    await r.echo(0);
    const start = r.reply(0, { row: "started" });
    const name = r.reply(0, { files: [answerFile()] });
    await until(() => files.snapshot().step === "failed", "the blob is final");
    assert.equal(files.snapshot().sentence, WORDS.unreadable);
    assert.deepEqual(r.deleted(), new Set([r.ref(0).name, start, name]));
    assert.equal(r.calls("fetchFile").length, 1);
  });

test("a fetch the link could not make is asked again while a view waits", async (t) => {
  const { r, files } = await asked(t);
  r.answers.fetch = [{ is: "ended" }, { is: "ended" }, LIST];
  await r.echo(0);
  r.reply(0, { files: [answerFile()] });
  await until(() => files.snapshot().step === "done", "the list is read");
  assert.equal(r.calls("fetchFile").length, 3);
});

test("with no view an answer is still read and deleted at once", async (t) => {
  const { r, files, leave } = await asked(t);
  leave();
  await answered(r, files, 0);
  assert.deepEqual(files.snapshot().value, { folder: "/work" });
  assert.equal(r.deleted().has(r.ref(0).name), true);
});

test("with no view a fetch is not asked again, until one comes back", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { r, files, leave } = await asked(t, { retryMs: 3000 });
  r.answers.fetch = [{ is: "ended" }];
  await r.echo(0);
  r.reply(0, { files: [answerFile()] });
  await turns();
  assert.equal(r.calls("fetchFile").length, 1);
  t.mock.timers.tick(2999);
  await turns();
  assert.equal(r.calls("fetchFile").length, 1);
  t.mock.timers.tick(1);
  await turns();
  assert.equal(r.calls("fetchFile").length, 2, "again after 3 s while the view waits");
  leave();
  t.mock.timers.tick(60_000);
  await turns();
  assert.equal(r.calls("fetchFile").length, 2, "no view, no timer");
  assert.equal(r.deleted().size, 0, "nothing was read: nothing is deleted");
  r.answers.fetch = [LIST];
  files.subscribe(() => {});
  await turns();
  assert.equal(files.snapshot().step, "done");
  assert.equal(r.calls("fetchFile").length, 3);
});

test("the value stays while a newer request waits and when it fails", async (t) => {
  const { r, files } = await asked(t);
  await answered(r, files, 0);
  files.refresh();
  await r.requests(2);
  assert.deepEqual(files.snapshot().value, { folder: "/work" });
  await r.echo(1);
  r.reply(1, { row: "not-run" });
  assert.equal(files.snapshot().step, "failed");
  assert.deepEqual(files.snapshot().value, { folder: "/work" });
});

test("a newer request deletes the older one, and the older answer is not drawn", async (t) => {
  const { r, files } = await asked(t);
  await r.echo(0);
  files.refresh();
  await r.requests(2);
  await until(() => r.deleted().has(r.ref(0).name), "the first request is deleted");
  const late = r.reply(0, { files: [answerFile()] });
  await until(() => r.deleted().has(late), "its late answer is deleted");
  assert.equal(files.snapshot().step, "waiting");
  assert.equal(r.calls("fetchFile").length, 0);
});

test("a request replaced while its blob is fetched drops what the fetch brings", async (t) => {
  const { r, files } = await asked(t);
  const hold = gate();
  r.held.fetch = hold.wait;
  r.answers.fetch = [LIST];
  await r.echo(0);
  const answer = r.reply(0, { files: [answerFile()] });
  files.refresh();
  await r.requests(2);
  hold.open();
  await turns();
  assert.equal(files.snapshot().value, undefined);
  assert.equal(files.snapshot().step, "waiting");
  assert.equal(r.deleted().has(r.ref(0).name) && r.deleted().has(answer), true);
});

test("a new place forgets what was read and deletes its request; the same place does neither", async (t) => {
  const { r, files } = await asked(t);
  await r.echo(0);
  assert.equal(files.use({ ...PLACE }), false);
  assert.equal(r.deleted().size, 0);
  assert.equal(files.use({ ...PLACE, thread: refKey(r.ref(0)) }), true);
  await until(() => r.deleted().has(r.ref(0).name), "the request is deleted");
  assert.equal(files.snapshot().step, "idle");

  files.follow(PLACE);
  await r.requests(2);
  await answered(r, files, 1);
  assert.equal(files.use({ channel: PANELS, bot: BOT }), true);
  assert.equal(files.snapshot().value, undefined);
  assert.equal(files.snapshot().readAt, undefined);
});

test("`follow` asks again only after a failure that is not the bot's refusal, or to reload", async (t) => {
  const { r, files } = await asked(t);
  await r.echo(0);
  r.reply(0, { row: "not-run" });
  files.follow(PLACE);
  await turns();
  assert.equal(r.sent.length, 1, "a failure stays until the panel appears again");
  files.follow(PLACE, { retrying: true });
  await r.requests(2);
  files.follow(PLACE, { retrying: true });
  await turns();
  assert.equal(r.sent.length, 2, "one request waits");
  await r.echo(1);
  r.reply(1, { content: { markdown: "No folder." } });
  files.follow(PLACE, { retrying: true });
  await turns();
  assert.equal(r.sent.length, 2, "the bot's refusal is not asked again");
  files.follow(PLACE, { reload: true });
  await r.requests(3);
  await answered(r, files, 2);
  files.follow(PLACE, { retrying: true });
  await turns();
  assert.equal(r.sent.length, 3, "a list held is not asked again");
  files.follow(PLACE, { reload: true });
  await r.requests(4);
});

test("`cancel` keeps what was read, `forget` drops it, `say` is a sentence with no request", async (t) => {
  const { r, files } = await asked(t);
  await answered(r, files, 0);
  files.refresh();
  await r.requests(2);
  await r.echo(1);
  files.cancel();
  await until(() => r.deleted().has(r.ref(1).name), "the request is deleted");
  assert.equal(files.snapshot().step, "done");
  assert.deepEqual(files.snapshot().value, { folder: "/work" });
  files.forget();
  assert.equal(files.snapshot().value, undefined);
  assert.equal(files.snapshot().step, "idle");
  files.say("Not opened.");
  assert.equal(files.snapshot().step, "failed");
  assert.equal(files.snapshot().sentence, "Not opened.");
  assert.equal(files.snapshot().refused, false);
});

test("a message of another sender to a request is left alone", async (t) => {
  const { r, files } = await asked(t);
  await r.echo(0);
  files.refresh();
  await r.requests(2);
  const stranger = r.reply(0, { sender: PHONE });
  await turns();
  assert.equal(r.exchange.lateReplies().size, 1, "the bot's last word is still to come");
  const own = r.reply(0, { content: { markdown: "No." } });
  await until(() => r.deleted().has(own), "the bot's answer is deleted");
  assert.equal(r.deleted().has(stranger), false);
  assert.equal(r.exchange.lateReplies().size, 0);
});

for (const row of ["control-answer", "not-run"] as const)
  test(`a deleted request waits no more once its bot's ${row} came, whatever its body`, async (t) => {
    const { r, files } = await asked(t);
    await r.echo(0);
    files.cancel();
    assert.deepEqual([...r.exchange.lateReplies()], [refKey(r.ref(0))]);
    const start = r.reply(0, { row: "started" });
    await until(() => r.deleted().has(start), "the start is deleted");
    assert.ok(r.exchange.lateReplies().has(refKey(r.ref(0))), "the start is not the last word");
    const last = r.reply(0, { row, content: {} });
    await until(() => r.deleted().has(last), "the last word is deleted");
    assert.equal(r.exchange.lateReplies().size, 0);
  });

test("a request answered before it was replaced is deleted whole and waits for nothing", async (t) => {
  const r = exchangeRig(t);
  const hold = gate();
  r.held.send = hold.wait;
  const files = panel(r);
  files.follow(PLACE);
  await until(() => r.sent.length === 1, "the send");
  await r.echo(0);
  const answer = r.reply(0, { files: [answerFile()] });
  files.use(undefined);
  hold.open();
  await until(() => r.deleted().has(answer), "the answer is deleted");
  assert.equal(r.deleted().has(r.ref(0).name), true);
  assert.equal(r.exchange.lateReplies().size, 0);
});

/** `count` requests replaced and not held by the reading. */
async function replaced(r: ExchangeRig, files: Panel<List>, count: number): Promise<void> {
  files.use(PLACE);
  for (let n = 0; n < count; n++) {
    files.refresh();
    await r.requests(n + 1);
  }
  files.cancel();
}

test("a request not held yet is never dropped, whatever the count; held, only the newest 32 wait", async (t) => {
  const r = exchangeRig(t);
  const files = panel(r);
  await replaced(r, files, 40);
  assert.equal(r.exchange.lateReplies().size, 40);
  await r.echo(0);
  await until(() => r.deleted().has(r.ref(0).name), "the oldest is deleted all the same");
  for (let n = 1; n < 40; n++) await r.echo(n);
  await until(() => r.deleted().size === 40, "every request is deleted");
  assert.equal(r.exchange.lateReplies().size, 32);
  const dropped = r.reply(0, { content: { markdown: "late" } });
  const kept = r.reply(39, { content: { markdown: "late" } });
  await until(() => r.deleted().has(kept), "the newest's answer is deleted");
  assert.equal(r.deleted().has(dropped), false);
});

test("a replaced request the relay refused is waited for no longer", async (t) => {
  const r = exchangeRig(t);
  const files = panel(r);
  await replaced(r, files, 3);
  r.undelivered(SHOWN, r.ref(0).name);
  assert.equal(r.exchange.lateReplies().size, 3, "another channel's refusal names no request here");
  r.undelivered(PANELS, r.ref(1).name);
  assert.equal(r.exchange.lateReplies().size, 2);
});

test("a late reply of a deleted request is deleted with no view, and reads as panel traffic", async (t) => {
  const { r, files, leave } = await asked(t);
  await r.echo(0);
  files.cancel();
  leave();
  // The link applies the deletion: the reading forgets the request.
  const { device, name } = r.ref(0);
  r.deliver({
    do: "deletion",
    channel: Buffer.from(PANELS, "hex"),
    scope: "messages",
    covered: [{ device: Buffer.from(device, "hex"), name: Buffer.from(name, "hex") }],
  });
  const held = () => r.reading.snapshot().reading.channels.get(PANELS);
  assert.equal(held()?.panels.size, 0);
  const late = r.reply(0, { row: "started" });
  await until(() => r.deleted().has(late), "the late start is deleted");
  // The answer names the start, which its deletion has taken from the reading too.
  r.deliver({
    do: "deletion",
    channel: Buffer.from(PANELS, "hex"),
    scope: "messages",
    covered: [{ device: Buffer.from(BOT, "hex"), name: Buffer.from(late, "hex") }],
  });
  const answer = r.reply(0, { content: { markdown: "late" } });
  await until(() => r.deleted().has(answer), "the late answer is deleted");
  assert.equal(r.exchange.lateReplies().size, 0);
});

test("every request is deleted by its channel and its reference", async (t) => {
  const { r, files } = await asked(t);
  await r.echo(0);
  files.cancel();
  assert.deepEqual(r.calls("deleteMessages"), [{ channel: PANELS, targets: [r.ref(0)] }]);
});

test("after `stop` nothing is asked, kept or listened to", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { r, files } = await asked(t, { retryMs: 3000 });
  r.answers.fetch = [{ is: "ended" }];
  await r.echo(0);
  r.reply(0, { files: [answerFile()] });
  await turns();
  let told = 0;
  files.subscribe(() => told++);
  r.exchange.stop();
  assert.equal(told, 1);
  assert.equal(files.snapshot().step, "idle");
  assert.equal(files.snapshot().place, undefined);
  t.mock.timers.tick(60_000);
  files.follow(PLACE);
  files.refresh();
  await turns();
  assert.equal(r.calls("fetchFile").length, 1);
  assert.equal(r.sent.length, 1);
  assert.equal(r.exchange.lateReplies().size, 0);
});

test("a link restart during the fetch: the messages are deleted once the reading holds them again", async (t) => {
  const { r, files } = await asked(t);
  const hold = gate();
  r.held.fetch = hold.wait;
  r.answers.fetch = [LIST];
  await r.echo(0);
  const answer = r.reply(0, { files: [answerFile()] });
  r.fake.emit("link:reading", { is: "reset" });
  hold.open();
  await until(() => files.snapshot().step === "done", "the list is read");
  assert.equal(r.deleted().size, 0, "the reading holds nothing to delete");
  // The link reads the sequence again.
  r.profile(SERVED);
  r.deliver(...r.delivered.slice());
  await until(() => r.deleted().has(answer), "the answer is deleted");
  assert.equal(r.deleted().has(r.ref(0).name), true);
  assert.equal(r.exchange.lateReplies().size, 0);
});

test("an answer the reading holds before the send returns is read", async (t) => {
  const r = exchangeRig(t);
  const hold = gate();
  r.held.send = hold.wait;
  const files = panel(r);
  files.follow(PLACE);
  await until(() => r.sent.length === 1, "the send");
  r.answers.fetch = [LIST];
  await r.echo(0);
  const answer = r.reply(0, { files: [answerFile()] });
  hold.open();
  await until(() => files.snapshot().step === "done", "the list is read");
  assert.equal(r.deleted().has(answer), true);
});

test("a request the relay refused leaves nothing to wait for", async (t) => {
  const { r, files } = await asked(t);
  r.undelivered(PANELS, r.ref(0).name);
  assert.equal(files.snapshot().step, "failed");
  assert.equal(r.exchange.lateReplies().size, 0);
});

// The viewer's requests

test("a file of the tree is asked through the Panels channel, read and deleted", async (t) => {
  const r = exchangeRig(t);
  const viewer = r.exchange.file(WORDS);
  viewer.subscribe(() => {});
  viewer.open({ from: "tree", place: PLACE, path: "/work/src/notes.md" });
  await r.requests(1);
  assert.deepEqual(r.sent[0], {
    is: "control",
    channel: PANELS,
    bot: BOT,
    do: "open",
    path: "/work/src/notes.md",
    files: [],
    about: { channel: SHOWN },
  });
  const hold = gate();
  r.held.fetch = hold.wait;
  r.answers.fetch = [fileBytes("# Notes\n")];
  await r.echo(0);
  const start = r.reply(0, { row: "started" });
  const answer = r.reply(0, {
    content: { markdown: "", panel: "open", modified: 1_790_000_120_000 },
    files: [answerFile(0xb2, "notes.md")],
  });
  assert.equal(viewer.snapshot().step, "fetching");
  assert.equal(viewer.snapshot().file?.name, "notes.md");
  hold.open();
  await until(() => viewer.snapshot().step === "done", "the file is read");
  const file = viewer.snapshot().value as OpenedFile;
  assert.equal(new TextDecoder().decode(file.bytes), "# Notes\n");
  assert.equal(file.name, "notes.md");
  assert.equal(file.type, "application/octet-stream");
  assert.equal(file.modified, 1_790_000_120_000);
  assert.equal(viewer.snapshot().file, undefined);
  assert.deepEqual(r.deleted(), new Set([r.ref(0).name, start, answer]));
});

test("a bot that serves no files panel is not asked for a file of the tree", async (t) => {
  const r = exchangeRig(t);
  r.profile([]);
  const viewer = r.exchange.file(WORDS);
  viewer.open({ from: "tree", place: PLACE, path: "/work/a" });
  assert.equal(viewer.snapshot().step, "failed");
  assert.equal(viewer.snapshot().sentence, WORDS.notSent);
  await turns();
  assert.equal(r.sent.length, 0);
});

test("a call's path goes in its thread, asks no Panels channel and deletes nothing", async (t) => {
  const r = exchangeRig(t);
  r.profile([]);
  const root = { device: MAC, name: hexOf(4, 16) };
  const viewer = r.exchange.file(WORDS);
  viewer.open({ from: "call", channel: SHOWN, root, bot: BOT, path: "src/a b.ts" });
  await r.requests(1);
  assert.deepEqual(r.sent[0], {
    is: "control",
    channel: SHOWN,
    bot: BOT,
    thread: root,
    do: "open",
    path: "src/a b.ts",
    files: [],
  });
  assert.equal(r.calls("aloneIn").length, 0);
  r.answers.fetch = [fileBytes("a")];
  await r.echo(0);
  r.reply(0, { files: [answerFile(0xb3, "a b.ts")] });
  await until(() => viewer.snapshot().step === "done", "the file is read");
  assert.deepEqual(r.calls("fetchFile"), [{ channel: SHOWN, blob: hexOf(0xb3, 32) }]);

  viewer.open({ from: "call", channel: SHOWN, root, bot: BOT, path: "src/a b.ts" });
  assert.equal(viewer.snapshot().value, undefined, "a path asks the bot at each click");
  await r.requests(2);
  viewer.close();
  await turns();
  assert.equal(r.deleted().size, 0);
  assert.equal(r.exchange.lateReplies().size, 0);
});

test("the same file asked twice: the older request is deleted; a close deletes the newer", async (t) => {
  const r = exchangeRig(t);
  const viewer = r.exchange.file(WORDS);
  const target = { from: "tree", place: PLACE, path: "/work/a" } as const;
  viewer.open(target);
  await r.requests(1);
  await r.echo(0);
  viewer.open(target);
  await r.requests(2);
  await until(() => r.deleted().has(r.ref(0).name), "the older is deleted");
  await r.echo(1);
  assert.equal(r.deleted().has(r.ref(1).name), false);
  viewer.close();
  await until(() => r.deleted().has(r.ref(1).name), "the newer is deleted");
  assert.equal(viewer.snapshot().step, "idle");
});

test("a close drops the bytes it held", async (t) => {
  const r = exchangeRig(t);
  const viewer = r.exchange.file(WORDS);
  r.answers.fetch = [fileBytes("a")];
  viewer.open({ from: "sent", channel: SHOWN, blob: hexOf(0xc1, 32), name: "a", type: "x", at: 5 });
  await until(() => viewer.snapshot().step === "done", "the file is read");
  viewer.close();
  assert.equal(viewer.snapshot().value, undefined);
  assert.equal(viewer.snapshot().step, "idle");
});

test("a sent file is fetched with no request, and its bytes held are reused", async (t) => {
  const r = exchangeRig(t);
  const viewer = r.exchange.file(WORDS);
  viewer.subscribe(() => {});
  r.answers.fetch = [{ is: "ended" }, fileBytes("a")];
  const target = {
    from: "sent",
    channel: SHOWN,
    blob: hexOf(0xc1, 32),
    name: "a.txt",
    type: "text/plain",
    at: 5,
  } as const;
  viewer.open(target);
  assert.equal(viewer.snapshot().file?.name, "a.txt");
  viewer.open(target);
  await until(() => viewer.snapshot().step === "done", "the file is read");
  assert.equal(viewer.snapshot().readAt, 5);
  assert.equal(viewer.snapshot().value?.name, "a.txt");
  viewer.open(target);
  assert.equal(viewer.snapshot().step, "done");
  assert.equal(r.calls("fetchFile").length, 2);
  assert.equal(r.sent.length, 0);
  r.answers.fetch = [{ is: "gone" }];
  viewer.open({ ...target, blob: hexOf(0xc2, 32) });
  await until(() => viewer.snapshot().step === "failed", "the blob is gone");
  assert.equal(viewer.snapshot().sentence, WORDS.unreadable);
  assert.equal(viewer.snapshot().value, undefined);
});

test("a bot's name with hidden code points is shown marked in the not-read sentence", async (t) => {
  {
    const r = exchangeRig(t);
    r.fake.emit("link:reading", {
      is: "profile",
      value: {
        bot: fromHex(BOT),
        profile: { name: "Mini‮evil", panels: ["files"] },
      } as unknown as Json,
    });
    const panel = r.exchange.panel({ word: "files", words: WORDS, read: () => ({}) });
    panel.subscribe(() => {});
    panel.follow(PLACE);
    await r.requests(1);
    await r.echo(0);
    r.reply(0, { row: "not-run" });
    await until(() => panel.snapshot().step === "failed", "the sentence");
    const sentence = panel.snapshot().sentence ?? "";
    assert.ok(sentence.includes("[U+202E]"), sentence);
    assert.ok(!sentence.includes("‮"), "the code point is drawn raw");
  }
});

// An agent's view asks at each step of the run: each deletion makes the relay write its journal again, so it deletes once, as it is left.
test("an exchange that deletes at close deletes nothing while it lives, then every request and reply in one call", async (t) => {
  const { r, files } = await asked(t, { deletes: "at-close" });
  await answered(r, files, 0);
  files.refresh();
  await r.requests(2);
  await r.echo(1);
  const started = r.reply(1, { row: "started" });
  await turns();
  assert.deepEqual(r.calls("deleteMessages"), []);
  assert.ok(r.exchange.lateReplies().has(refKey(r.ref(0))), "what is kept is panel traffic still");
  r.exchange.purge();
  assert.equal(r.calls("deleteMessages").length, 1);
  const all = r.reading.snapshot().reading.channels.get(PANELS)?.panels;
  const replies = [0, 1].flatMap((n) => all?.get(refKey(r.ref(n)))?.replies ?? []);
  assert.equal(replies.length, 3, "one answer, two starts");
  assert.deepEqual(
    r.deleted(),
    new Set([r.ref(0).name, r.ref(1).name, ...replies.map((x) => x.name)]),
  );
  assert.ok(r.deleted().has(started), "the request that still waits goes with what came of it");
  r.exchange.purge();
  assert.equal(r.calls("deleteMessages").length, 1, "once");
});

test("a request the reading does not hold yet is deleted by its reference at close, and nothing asked is no call", async (t) => {
  const idle = exchangeRig(t, { deletes: "at-close" });
  idle.exchange.purge();
  assert.deepEqual(idle.calls("deleteMessages"), []);
  const { r } = await asked(t, { deletes: "at-close" });
  r.exchange.purge();
  assert.deepEqual(r.deleted(), new Set([r.ref(0).name]));
});

// Back pressed while a request is being sent: nothing else would ever delete it.
test("a request that lands after the exchange is purged and stopped is deleted at once", async (t) => {
  const r = exchangeRig(t, { deletes: "at-close" });
  let release = () => {};
  r.held.send = new Promise((resolve) => {
    release = resolve;
  });
  const files = panel(r);
  files.subscribe(() => {});
  files.follow(PLACE);
  await r.requests(1);
  r.exchange.purge();
  r.exchange.stop();
  assert.deepEqual(r.calls("deleteMessages"), [], "not queued yet");
  release();
  await until(() => r.calls("deleteMessages").length === 1, "the deletion");
  assert.deepEqual(r.deleted(), new Set([r.ref(0).name]));
});

test("a request the bot's restart cut says the bot's sentence and is asked again when the panel reappears, and no other failure is", async (t) => {
  for (const [options, cut, asks] of [
    [{ content: { markdown: "Not known whether it was done.", unknown: true } }, true, 2],
    [{ row: "not-run" }, undefined, 2],
    [{ content: { markdown: "No folder." } }, undefined, 1],
  ] as const) {
    const { r, files } = await asked(t);
    await r.echo(0);
    r.reply(0, options);
    await until(() => files.snapshot().step === "failed", "the failure");
    assert.equal(files.snapshot().cut, cut);
    if (cut) assert.equal(files.snapshot().sentence, "Not known whether it was done.");
    files.follow(PLACE, { retrying: true });
    await turns();
    assert.equal(r.sent.length, asks, JSON.stringify(options));
    if (asks === 2) assert.equal(files.snapshot().cut, undefined, "a new request forgets it");
  }
});

test("a panel's list that a restart cut while on screen is asked again once it is followed, what was read kept", async (t) => {
  const { r, files } = await asked(t);
  await answered(r, files, 0);
  files.refresh();
  await r.requests(2);
  await r.echo(1);
  r.reply(1, { content: { markdown: "Not known whether it was done.", unknown: true } });
  await until(() => files.snapshot().step === "failed", "the cut");
  // The view follows its place again, as it does when `cut` changes.
  files.follow(PLACE);
  await r.requests(3);
  assert.equal(files.snapshot().cut, undefined);
  assert.ok(files.snapshot().value, "the list read before stays");
});

test("the sentence of a cut request shows its hidden characters", async (t) => {
  const { r, files } = await asked(t);
  await r.echo(0);
  r.reply(0, { content: { markdown: "Not known\u202e whether.", unknown: true } });
  await until(() => files.snapshot().step === "failed", "the cut");
  assert.equal(files.snapshot().sentence, "Not known[U+202E] whether.");
});
