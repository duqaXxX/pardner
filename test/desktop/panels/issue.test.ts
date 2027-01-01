/**
 * The New issue form and the main window's side of it: the
 * templates asked once, the chooser's turns, the request the bot reads (the bytes of the fixture its own code writes), each way a request
 * ends, nothing created twice, and the GitHub list read again once an issue of this Mac is answered. The request's life is
 * `exchange.test.ts`'s. Synthetic content.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { createGithubModel } from "../../../app/pages/panels/github/model.ts";
import {
  createIssueForm,
  ISSUE_WORDS,
  type IssueForm,
} from "../../../app/pages/panels/issue/form.ts";
import { issueOpener } from "../../../app/pages/panels/issue/opener.ts";
import {
  type IssueField,
  type IssueTemplate,
  type IssueTemplates,
  readTemplates,
  withText,
  withTick,
} from "../../../app/pages/panels/issue/templates.ts";
import { fromHex } from "../../../app/pages/shared/reading/ids.ts";
import { hexOf } from "../reading/fixtures.ts";
import {
  answerFile,
  BOT,
  type ExchangeRig,
  exchangeRig,
  fileBytes,
  MAC,
  PANELS,
  PLACE,
  SERVED,
  until,
} from "./rig.ts";

interface Case {
  name: string;
  request: string;
  blob?: unknown;
}
const { cases } = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../chat/relay/panel-answers.json"), "utf8"),
) as { cases: Case[] };
const recorded = (name: string) => cases.find((one) => one.name === name) as Case;
const TEMPLATES = readTemplates(
  new TextEncoder().encode(JSON.stringify(recorded("issue-templates").blob)),
) as IssueTemplates;
const [BUG, QUESTION] = TEMPLATES.templates as [IssueTemplate, IssueTemplate];
const OPENED = { number: 21, url: "https://github.com/alice/demo/issues/21" };
const SERVES_NO_TEMPLATES = SERVED.filter((word) => word !== "issue-templates");
/** The channel the fixture's requests are about. */
const ABOUT = { channel: "ab".repeat(32), bot: BOT };

function formRig(t: TestContext, options: { person?: string } = {}) {
  const r = exchangeRig(t);
  const make = () =>
    createIssueForm({
      exchange: r.exchange,
      place: ABOUT,
      person: () => options.person,
    });
  return {
    r,
    make,
  };
}

/** The templates' request answered with what the bot's code wrote. */
async function listed(
  r: ExchangeRig,
  form: IssueForm,
  blob: unknown = recorded("issue-templates").blob,
) {
  await r.requests(1);
  r.answers.fetch = [fileBytes(JSON.stringify(blob))];
  await r.echo(0);
  r.reply(0, { files: [answerFile(0xb1, "issue-templates.json")] });
  await until(() => form.get().step !== "loading", "the templates are read");
}

/** The issue's request `n` answered with the fixture's new issue. */
async function opened(r: ExchangeRig, form: IssueForm, n: number) {
  r.answers.fetch = [fileBytes(JSON.stringify(OPENED))];
  await r.echo(n);
  r.reply(n, { files: [answerFile(0xb2, "issue.json")] });
  await until(() => form.get().phase.is === "opened", "the issue is read");
}

const ready = (form: IssueForm, title: string) => {
  form.setTitle(title);
  return form;
};

test("the templates are asked once when the window opens, through the Panels channel, and the chooser offers them", async (t) => {
  const { r, make } = formRig(t);
  const form = make();
  assert.equal(form.get().step, "loading");
  await r.requests(1);
  const [asked] = r.sent;
  assert.equal(asked?.channel, PANELS);
  assert.equal(asked?.panel, "issue-templates");
  assert.deepEqual(asked?.about, { channel: ABOUT.channel });
  await listed(r, form);
  assert.equal(form.get().step, "choosing");
  assert.deepEqual(form.get().templates, TEMPLATES);
  assert.equal(r.sent.length, 1);
  assert.equal(r.deleted().has(r.ref(0).name), true);
});

test("a bot that does not name the templates gets the plain form and no request", async (t) => {
  const { r, make } = formRig(t);
  r.profile(SERVES_NO_TEMPLATES);
  const form = make();
  assert.equal(form.get().step, "writing");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(r.sent.length, 0);
});

test("a bot whose profile comes after the window opened is waited for, then asked", async (t) => {
  const { r, make } = formRig(t);
  // A new connection forgets the profiles: the window's own reading starts so.
  r.fake.emit("link:reading", { is: "reset" });
  r.arrangement(PANELS);
  const form = make();
  assert.equal(form.get().step, "loading");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(r.sent.length, 0);
  r.profile(SERVED);
  await r.requests(1);
  assert.equal(r.sent[0]?.panel, "issue-templates");
});

test("a reconnection, which forgets the profiles, leaves the plain form on screen", async (t) => {
  const { r, make } = formRig(t);
  r.profile(SERVES_NO_TEMPLATES);
  const form = make();
  assert.equal(form.get().step, "writing");
  r.fake.emit("link:reading", { is: "reset" });
  assert.equal(form.get().step, "writing");
});

for (const [what, answer] of [
  ["nothing can be offered", { files: [answerFile(0xb1, "issue-templates.json")] }],
  ["the bot refuses", { content: { markdown: "No repository." } }],
] as const)
  test(`when ${what}, the window is the plain form`, async (t) => {
    const { r, make } = formRig(t);
    const form = make();
    await r.requests(1);
    r.answers.fetch = [
      fileBytes(JSON.stringify({ ...TEMPLATES, templates: [], contacts: [], repository: null })),
    ];
    await r.echo(0);
    r.reply(0, answer);
    await until(() => form.get().step === "writing", "the plain form");
    assert.equal(form.get().phase.is, "editing", "the listing's sentence is not the form's");
  });

test("a markdown template fills the title and the text, and the request names it", async (t) => {
  const { r, make } = formRig(t);
  const form = make();
  await listed(r, form);
  form.choose(QUESTION);
  assert.equal(form.get().step, "writing");
  assert.equal(form.get().title, "[Question] ");
  assert.equal(form.get().text, QUESTION.body);
  assert.equal(form.get().canCreate, true);
  form.create();
  await r.requests(2);
  const sent = r.sent[1];
  assert.equal(sent?.title, "[Question]");
  assert.equal(sent?.body, QUESTION.body);
  assert.deepEqual(sent?.template, { file: QUESTION.file, oid: QUESTION.oid });
  assert.equal(sent?.answers, undefined);
});

test("a form's request is the one the bot read: no text, the template and the answers by index, and the owner's name", async (t) => {
  const { r, make } = formRig(t, { person: "Ana" });
  const form = make();
  await listed(r, form);
  form.choose(BUG);
  assert.ok(form.get().chosenForm);
  const [, version, , steps, , , boxes] = BUG.fields as IssueField[];
  ready(form, "Crash on start");
  assert.equal(form.get().canCreate, false, "the required fields");
  let answers = withText(form.get().answers, version as IssueField, "1.2.3");
  answers = withText(answers, steps as IssueField, "It broke.");
  answers = withTick(answers, boxes as IssueField, 0, true);
  form.setAnswers(answers);
  assert.equal(form.get().canCreate, true);
  form.create();
  await r.requests(2);
  // The bot's own test left out the fields it did not answer; the form sends every one.
  const { answers: wrote, ...rest } = JSON.parse(r.requestOf(1).content);
  const { answers: read, ...fixture } = JSON.parse(recorded("issue from a form").request);
  assert.deepEqual(rest, fixture);
  assert.deepEqual(wrote, { ...read, "2": "macOS", "4": "", "5": "" });
});

test("the blank row starts the plain form, sends no template, and with no person name no `by`: the bytes the bot read", async (t) => {
  const { r, make } = formRig(t);
  const form = make();
  await listed(r, form);
  form.chooseBlank();
  assert.equal(form.get().selection?.is, "blank");
  ready(form, "  Idea \n");
  form.setText("Text.");
  form.create();
  await r.requests(2);
  assert.equal(r.requestOf(1).content, recorded("a blank issue").request);
});

test("nothing is chosen out of turn: no locked template, no blank where GitHub offers none, nothing while writing", async (t) => {
  const { r, make } = formRig(t);
  const form = make();
  await listed(r, form, {
    ...(recorded("issue-templates").blob as object),
    blank: { allowed: false, maintainersOnly: false },
  });
  form.choose({ ...QUESTION, locked: "upload" });
  form.chooseBlank();
  assert.equal(form.get().step, "choosing");
  form.choose(QUESTION);
  form.choose(BUG);
  assert.equal(form.get().title, "[Question] ", "a choice while writing changes nothing");
});

test("Choose another template goes back, and the next choice starts fresh; not while a request waits or once the issue is opened", async (t) => {
  const { r, make } = formRig(t);
  const form = make();
  await listed(r, form);
  form.choose(QUESTION);
  form.setText("mine");
  assert.equal(form.get().canChooseAgain, true);
  form.chooseAgain();
  assert.equal(form.get().step, "choosing");
  form.choose(QUESTION);
  assert.equal(form.get().text, QUESTION.body);
  form.create();
  assert.equal(form.get().phase.is, "waiting");
  assert.equal(form.get().canChooseAgain, false);
  form.chooseAgain();
  assert.equal(form.get().step, "writing");
  await r.requests(2);
  await opened(r, form, 1);
  assert.equal(form.get().canChooseAgain, false);
});

test("Create is off for a blank title, while the request waits and once opened, and a second press sends nothing", async (t) => {
  const { r, make } = formRig(t);
  r.profile(SERVES_NO_TEMPLATES);
  const form = make();
  assert.equal(form.get().canCreate, false);
  ready(form, " \t");
  assert.equal(form.get().canCreate, false);
  form.create();
  ready(form, "Idea");
  form.create();
  form.create();
  assert.equal(form.get().phase.is, "waiting");
  assert.equal(form.get().canCreate, false);
  await r.requests(1);
  await opened(r, form, 0);
  assert.deepEqual(form.get().phase, { is: "opened", ...OPENED });
  assert.equal(form.get().canCreate, false);
  form.create();
  // The answer read, the request and the bot's reply are deleted, and nothing more is asked.
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(r.sent.length, 1);
  assert.equal(r.deleted().has(r.ref(0).name), true);
});

test("a late answer of a request given up is never the form's", async (t) => {
  const { r, make } = formRig(t);
  r.profile(SERVES_NO_TEMPLATES);
  const form = make();
  ready(form, "Idea").create();
  await r.requests(1);
  await r.echo(0);
  r.reply(0, { content: { markdown: "Not now." } });
  assert.deepEqual(form.get().phase, { is: "refused", sentence: "Not now." });
  assert.equal(form.get().canCreate, true, "the text is kept, and Create is on again");
  assert.equal(form.get().title, "Idea");
  form.create();
  await r.requests(2);
  // The first request's bot answers late: its reply is deleted, and the form still waits for the second.
  r.reply(0, { files: [answerFile(0xb3, "issue.json")] });
  assert.equal(form.get().phase.is, "waiting");
  await opened(r, form, 1);
  assert.equal(r.sent.length, 2);
});

for (const [what, reply, sentence] of [
  ["a request not read", { row: "not-run" }, "Mini could not read the request. Try again."],
  ["an empty answer", { content: { markdown: "" } }, ISSUE_WORDS.unreadable],
] as const)
  test(`${what} leaves its sentence with the text kept`, async (t) => {
    const { r, make } = formRig(t);
    r.profile(SERVES_NO_TEMPLATES);
    const form = make();
    ready(form, "Idea").create();
    await r.requests(1);
    await r.echo(0);
    r.reply(0, reply);
    assert.deepEqual(form.get().phase, { is: "refused", sentence });
    assert.equal(form.get().title, "Idea");
    assert.equal(form.get().canCreate, true);
  });

test("a request the link refuses, or the relay later, says it was not sent", async (t) => {
  const { r, make } = formRig(t);
  r.profile(SERVES_NO_TEMPLATES);
  const form = make();
  r.answers.send = "refused";
  ready(form, "Idea").create();
  await until(() => form.get().phase.is === "refused", "the link's refusal");
  assert.deepEqual(form.get().phase, { is: "refused", sentence: ISSUE_WORDS.notSent });
  r.answers.send = "queued";
  form.create();
  await r.requests(2);
  r.undelivered(PANELS, r.ref(1).name);
  assert.deepEqual(form.get().phase, { is: "refused", sentence: ISSUE_WORDS.notSent });
});

test("a text past what one message holds is refused before anything is sent, with the text kept", async (t) => {
  const { r, make } = formRig(t);
  r.profile(SERVES_NO_TEMPLATES);
  const form = make();
  ready(form, "Idea").setText("x".repeat(1_000_000));
  form.create();
  assert.deepEqual(form.get().phase, { is: "refused", sentence: ISSUE_WORDS.tooLong });
  assert.equal(form.get().text.length, 1_000_000);
  form.setText("x".repeat(999_000));
  form.create();
  await r.requests(1);
});

test("a bot that no longer serves GitHub stops Create with its sentence and nothing sent", async (t) => {
  const rig = formRig(t);
  rig.r.profile(SERVES_NO_TEMPLATES);
  const form = rig.make();
  ready(form, "Idea");
  rig.r.profile(["files"]);
  form.create();
  assert.deepEqual(form.get().phase, { is: "refused", sentence: ISSUE_WORDS.update });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(rig.r.sent.length, 0);
});

test("a template chosen, then a bot that stopped serving them, gets no issue made from it", async (t) => {
  const { r, make } = formRig(t);
  const form = make();
  await listed(r, form);
  form.choose(QUESTION);
  r.profile(SERVES_NO_TEMPLATES);
  form.create();
  assert.deepEqual(form.get().phase, { is: "refused", sentence: ISSUE_WORDS.templatesGone });
  assert.equal(r.sent.length, 1);
  form.chooseAgain();
  assert.equal(form.get().phase.is, "editing");
});

/** The main window: its GitHub list of `PLACE`, and the side that opens New issue. */
function mainRig(t: TestContext) {
  const r = exchangeRig(t);
  const github = createGithubModel(r.exchange);
  const opener = issueOpener({
    host: r.host,
    reading: r.reading,
    link: r.link,
    gate: r.exchange.gate,
    github,
  });
  t.after(opener.stop);
  github.all.of(PLACE.channel).use(PLACE);
  return { r, github, opener };
}

/** An issue request of `sender` in the Panels channel, as the New issue window writes it, and the bot's answer with its file. */
function issueRequest(r: ExchangeRig, sender: string, name: string, channel = PLACE.channel) {
  const request = { ...JSON.parse(recorded("a blank issue").request), about: { channel } };
  const prompt = r.view(sender, name, "control", PANELS, JSON.stringify(request), {
    to: fromHex(BOT),
  });
  const re = { device: fromHex(sender), name: fromHex(name) };
  const start = r.view(BOT, hexOf(0xa0, 16), "started", PANELS, "{}", { re });
  const answer = r.view(
    BOT,
    hexOf(0xa1, 16),
    "control-answer",
    PANELS,
    JSON.stringify({ markdown: "" }),
    {
      re: { device: fromHex(BOT), name: fromHex(hexOf(0xa0, 16)) },
      files: [answerFile(0xb4, "issue.json")],
    },
  );
  const deletion = {
    do: "deletion",
    channel: fromHex(PANELS),
    scope: "messages",
    covered: [re, { device: fromHex(BOT), name: fromHex(hexOf(0xa1, 16)) }],
  };
  return { prompt, start, answer, deletion };
}

const githubAsks = (r: ExchangeRig) => r.sent.filter((one) => one.panel === "github").length;

test("New issue opens the window with the Panels channel, the place and the repository", async (t) => {
  const { r, opener } = mainRig(t);
  opener.open(PLACE, "alice/demo", "GitHub");
  opener.open({ ...PLACE, thread: "t" }, "x".repeat(257), "x".repeat(257));
  await until(() => r.calls("openWindow").length === 2, "the windows asked");
  assert.deepEqual(r.calls("openWindow"), [
    {
      content: {
        kind: "issue",
        channel: PANELS,
        bot: BOT,
        about: { channel: PLACE.channel },
        repository: "alice/demo",
        host: "GitHub",
      },
    },
    // A name longer than the content takes leaves the hint's own words.
    {
      content: {
        kind: "issue",
        channel: PANELS,
        bot: BOT,
        about: { channel: PLACE.channel, thread: "t" },
      },
    },
  ]);
});

test("with no Panels channel, New issue opens nothing and the panel says why", async (t) => {
  const { r, github, opener } = mainRig(t);
  r.arrangement(null, false);
  opener.open(PLACE, undefined, "Forge");
  await until(() => github.all.of(PLACE.channel).snapshot().sentence !== undefined, "the sentence");
  assert.equal(
    github.all.of(PLACE.channel).snapshot().sentence,
    "Pardner is still reading your channels. Try again in a moment.",
  );
  assert.equal(r.calls("openWindow").length, 0);
});

/** A channel the view moves to, of a bot with no profile: nothing is asked for it. */
const ELSEWHERE = { channel: hexOf(9, 32), bot: hexOf(9, 32) };

test("with no Panels channel, the sentence goes to the list of New issue's channel after the view has moved", async (t) => {
  const { r, github, opener } = mainRig(t);
  // No bot serves the lists, so that the only sentence is New issue's.
  r.profile(["files"]);
  r.arrangement(null, false);
  opener.open(PLACE, undefined, "Forge");
  github.follow(ELSEWHERE);
  const said = (channel: string) => github.all.of(channel).snapshot().sentence;
  await until(
    () => (said(PLACE.channel) ?? said(ELSEWHERE.channel)) !== undefined,
    "the sentence, on either list",
  );
  assert.equal(said(ELSEWHERE.channel), undefined, "said on the channel the view moved to");
  assert.match(said(PLACE.channel) ?? "", /still reading your channels/);
});

test("an issue's answer reads its channel's list again after the view has moved, and leaves that view's filter", async (t) => {
  const { r, github, opener } = mainRig(t);
  github.follow(PLACE);
  await until(() => githubAsks(r) === 1, "the list asked");
  opener.open(PLACE, undefined, "Forge");
  await until(() => r.calls("openWindow").length === 1, "the window asked");
  github.follow(ELSEWHERE);
  github.setFilter("closed");
  const { prompt, start, answer } = issueRequest(r, MAC, hexOf(0x61, 16));
  r.deliver(prompt, start, answer);
  await until(() => githubAsks(r) === 2, "the list asked again");
  assert.equal(github.get().filter, "closed");
});

test("an issue's answer reads only the list of the channel it was asked from", async (t) => {
  const { r, github, opener } = mainRig(t);
  // Another channel of the same bot, its New issue window opened too: the answer names one of the two.
  const second = { channel: hexOf(9, 32), bot: BOT };
  github.follow(PLACE);
  github.follow(second);
  await until(() => githubAsks(r) === 2, "both lists asked");
  opener.open(PLACE, undefined, "Forge");
  opener.open(second, undefined, "Forge");
  await until(() => r.calls("openWindow").length === 2, "the windows asked");
  const { prompt, start, answer } = issueRequest(r, MAC, hexOf(0x61, 16), second.channel);
  r.deliver(prompt, start, answer);
  await until(() => githubAsks(r) > 2, "the list asked again");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(githubAsks(r), 3, "a channel the issue was not asked from was read again");
});

test("the list is read again after an issue's answer, even when its deletion comes right after it, once", async (t) => {
  const { r, opener } = mainRig(t);
  opener.open(PLACE, undefined, "Forge");
  await until(() => r.calls("openWindow").length === 1, "the window asked");
  const { prompt, start, answer, deletion } = issueRequest(r, MAC, hexOf(0x61, 16));
  r.deliver(prompt);
  await until(
    () => (r.reading.snapshot().reading.channels.get(PANELS)?.panels.size ?? 0) > 0,
    "the request",
  );
  assert.equal(githubAsks(r), 0, "a request that waits is no answer");
  r.deliver(start, answer);
  r.deliver(deletion);
  await until(() => githubAsks(r) === 1, "the list asked again");
  r.deliver(prompt, start, answer);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(githubAsks(r), 1, "an answer is read for once");
});

test("a restart before the answer reads the list again; another device's issue, or one of a bot no window was opened for, does not", async (t) => {
  const { r, opener } = mainRig(t);
  // Answered before any window was opened: left behind by a window of an earlier load.
  const early = issueRequest(r, MAC, hexOf(0x62, 16));
  r.deliver(early.prompt, early.start, early.answer);
  const panels = () => r.reading.snapshot().reading.channels.get(PANELS)?.panels;
  await until(
    () => [...(panels()?.values() ?? [])].some((one) => one.answer.is === "file"),
    "the early answer",
  );
  opener.open(PLACE, undefined, "Forge");
  await until(() => r.calls("openWindow").length === 1, "the window asked");
  const other = issueRequest(r, hexOf(7, 32), hexOf(0x63, 16));
  r.deliver(other.prompt, other.start, other.answer);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(githubAsks(r), 0);
  const cut = issueRequest(r, MAC, hexOf(0x64, 16));
  r.deliver(cut.prompt, cut.start);
  // What a restarted bot says of a request it left open.
  r.deliver(
    r.view(
      BOT,
      hexOf(0xa5, 16),
      "control-answer",
      PANELS,
      JSON.stringify({ markdown: "Not known whether it was done." }),
      { re: { device: fromHex(BOT), name: fromHex(hexOf(0xa0, 16)) } },
    ),
  );
  await until(() => githubAsks(r) === 1, "the list asked again");
});

test("the templates a restart cut are asked again by the window, and the issue's own request is not", async (t) => {
  const { r, make } = formRig(t);
  const form = make();
  await r.requests(1);
  await r.echo(0);
  const cut = { content: { markdown: "Not known whether it was done.", unknown: true } };
  r.reply(0, cut);
  await r.requests(2);
  assert.equal(r.sent[1]?.panel, "issue-templates");
  assert.equal(form.get().step, "loading");
  r.answers.fetch = [fileBytes(JSON.stringify(recorded("issue-templates").blob))];
  await r.echo(1);
  r.reply(1, { files: [answerFile(0xb1, "issue-templates.json")] });
  await until(() => form.get().step === "choosing", "the templates are read");

  form.chooseBlank();
  form.setTitle("t");
  form.create();
  await r.requests(3);
  await r.echo(2);
  r.reply(2, cut);
  await until(() => form.get().phase.is === "refused", "the cut issue");
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(r.sent.length, 3);
});
