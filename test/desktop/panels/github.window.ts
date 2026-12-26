/**
 * The GitHub panel in the app's own window (P8 plan 4): the
 * header, the tabs, the rows of the three lists, the words of each state, the ticks, the links, hostile text, and no timer left behind; and,
 * on a page of the panel alone, what the cards and the New issue window are wired to. The rules are `github.test.ts`'s and the request's
 * life `exchange.test.ts`'s. The lists are the fixture the bot's code writes. Synthetic content.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { ArgOf, DraftState, Json, PlaceRef, Prefs } from "../../../app/host-interface.ts";
import { writeDraft } from "../../../app/link/writers.ts";
import type { MessageView } from "../../../src/protocol/index.ts";
import { CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { fileView, filled, hexOf, messageView } from "../reading/fixtures.ts";
import { count } from "../rows/page.ts";
import { ALICE as ALICE_REF, BOT, keyOf } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import {
  arrangement,
  calls,
  FIXTURES,
  frames,
  openedOn,
  PREFS,
  paired,
  tell,
} from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";
import { refresh } from "./page.ts";

/** The app's window; the cases of what the later parts wire swap it for the page of the panel alone. */
let page: Page;
let app: Page;
let alone: Page | undefined;
before(async () => {
  app = await openPage();
  await app.resize(1400, 900);
  page = app;
});
after(async () => {
  await alone?.close();
  await app.close();
});

const PANEL = "#pd-panel";
const CELL = `${PANEL} [data-side="github"]`;
const BUTTON = '.pd-channel-header [aria-label="GitHub pull requests, issues and commits"]';
const META = `${CELL} .pd-panel-meta`;
const BODY = `${CELL} .pd-github`;
const NOTE = `${CELL} .pd-files-note`;
const TABS = `${CELL} [aria-label="List"] button`;
const ROW = `${CELL} .pd-github-row`;
const STATUS = `${CELL} .pd-github-status`;
const ALERT = `${CELL} .pd-github-alert`;
const EMPTY = `${CELL} .pd-github-empty`;
const END = `${CELL} .pd-github-end`;
const FOOT = `${CELL} .pd-github-foot`;
const NEW = `${CELL} .pd-github-new .pd-button`;
const REFRESH = `${CELL} [aria-label="Refresh"]`;
const SEND_TO = `${CELL} select[aria-label="Send to"]`;
const PANELS_ID = hexOf(0x50, 32);

const DRAFT: DraftState = {
  text: "",
  files: [],
  generation: 1,
  entries: [],
  window: false,
};
const NAME = 0xab;
const ANSWERS: Fixtures = {
  prefs: { ...PREFS, read: { floor: 0, marks: {} } } satisfies Prefs,
  send: { is: "queued", name: hexOf(NAME, 16) },
  draft: DRAFT,
  setDraft: { kept: true, generation: 1 },
  addressDraft: undefined,
  tickDraft: undefined,
  moveDraft: undefined,
  settled: undefined,
  aloneIn: true,
  deleteMessages: { is: "queued", name: hexOf(0xee, 16) },
  openLink: undefined,
};

type Blob = {
  repository: string | null;
  defaultBranch: string | null;
  readAt: number;
  prs: Record<string, unknown>[];
  issues: Record<string, unknown>[];
  commits: Record<string, unknown>[];
  openIssues?: number;
  closedIssues?: Record<string, unknown>[];
  errors: { source: string; message: string }[];
};
const LIST = (
  JSON.parse(
    readFileSync(join(import.meta.dirname, "../../chat/relay/panel-answers.json"), "utf8"),
  ) as { cases: { name: string; blob: Blob }[] }
).cases.find((one) => one.name === "github")?.blob as Blob;
const [PULL] = LIST.prs;
const [ISSUE] = LIST.issues;
const [COMMIT] = LIST.commits;
const SHA = String(COMMIT?.sha);

const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
const gone = (selector: string) => `document.querySelector(${literal(selector)}) === null`;
const texts = (selector: string) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(selector)})].map((e) => e.textContent)`,
  );
const says = (selector: string, words: string) =>
  page.until(
    `document.querySelector(${literal(selector)})?.textContent === ${literal(words)}`,
    10_000,
  );
const blob = (list: object): Fixtures => ({
  fetchFile: { is: "file", bytes: new TextEncoder().encode(JSON.stringify(list)) },
});

const platform = {
  sha256: (data: Uint8Array) => new Uint8Array(createHash("sha256").update(data).digest()),
};

type Sent = Extract<ArgOf<"channels:send">["message"], { is: "prompt" }>;
const sends = async () =>
  ((await calls(page, "send")) as ArgOf<"channels:send">[]).map(({ message }) => message as Sent);
const requests = (n: number) =>
  waitFor(`request ${n}`, async () => (await sends()).length >= n, 10_000);

function talkWithBot(github = true) {
  const talk = new Talk();
  talk.put(8, BOT, {
    folder: "/work/demo",
    state: "usable",
    defaults: { model: "default", effort: "default", mode: "normal" },
    working: [],
    ...(github && { github: true }),
  });
  return talk;
}

const SERVED = ["files", "github", "commit", "github-item"];
const profile = (panels: string[], name = "Mini") => ({
  is: "profile" as const,
  value: { bot: filled(BOT, 32), profile: { name, panels } } as unknown as Json,
});
const told = (talk: Talk, panels: string[], bot = "Mini") =>
  [
    profile(panels, bot),
    arrangement([], { panels: PANELS_ID }),
    delivered(talk),
    { is: "loaded" as const },
    { is: "unreached" as const },
  ] as const;

/** The window, paired and uncovered, with the talk's channel on screen and the Panels channel known. */
async function open(
  fixtures: Fixtures = blob(LIST),
  { panels = SERVED, bot = "Mini", talk = talkWithBot() } = {},
) {
  await page.load("index.html", { ...FIXTURES, ...openedOn(CHANNEL_ID), ...ANSWERS, ...fixtures });
  await page.until("document.querySelector('#root > *') !== null");
  await paired(page);
  await tell(page, ...told(talk, panels, bot));
  await page.until(has(".pd-block"));
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await page.eval("document.fonts.ready.then(() => true)");
}

async function show() {
  await page.click(BUTTON);
  await page.until(has(BODY));
  await frames(page);
}

let position = 1000;
/** The relay's echo of the last request, sent under `name`, and the bot's `answer` to it. */
async function answers(
  answer: { markdown: string; panel?: string } = { markdown: "", panel: "github" },
  { file = answer.markdown === "", name = NAME } = {},
) {
  const message = (await sends()).at(-1) as Sent;
  const made = writeDraft(platform, message);
  assert.equal(made.is, "draft");
  const content = made.is === "draft" ? made.draft.content : "";
  const view = (options: Parameters<typeof messageView>[0]): MessageView => ({
    ...messageView(options),
    channel: filled(0x50, 32),
  });
  position += 2;
  const echo = view({
    kind: 2,
    text: content,
    sender: 2,
    name,
    to: BOT,
    position,
    time: Date.now(),
  });
  const reply = view({
    kind: 5,
    text: answer,
    sender: BOT,
    name: name ^ 0xff,
    re: [2, name],
    position: position + 1,
    time: Date.now(),
    ...(file && { files: [fileView(name, "github.json", "application/octet-stream")] }),
  });
  await tell(page, { is: "delivered", views: [echo, reply] as unknown as Json[] });
}

/** Opens the panel and has the bot answer with the lists. */
async function listed(list: object = LIST, options: Parameters<typeof open>[1] = {}) {
  await open(blob(list), options);
  await show();
  await requests(1);
  await answers();
  await page.until(has(TABS));
  await frames(page);
}

const tab = async (name: "Pull requests" | "Issues" | "Commits") => {
  const at = ["Pull requests", "Issues", "Commits"].indexOf(name) + 1;
  await page.click(`${TABS}:nth-child(${at})`);
  await frames(page);
};
const cursor = (selector: string) => page.style(selector, "cursor");
const tag = (selector: string) =>
  page.eval<string>(`document.querySelector(${literal(selector)}).tagName`);
/** How far the middle of a row's checkbox is from the middle of its title's first line. */
const unlevel = () =>
  page.eval<number>(`(() => {
    const row = document.querySelector(${literal(ROW)});
    const box = row.querySelector("input").getBoundingClientRect();
    const title = row.querySelector(".pd-github-title");
    const line = parseFloat(getComputedStyle(title).lineHeight);
    return Math.abs(box.top + box.height / 2 - (title.getBoundingClientRect().top + line / 2));
  })()`);

/** Whether the repository's link stands on one line, inside the panel: a long name is cut, not wrapped. */
const cut = () =>
  page.eval<[boolean, boolean]>(`(() => {
    const box = (s) => document.querySelector(s).getBoundingClientRect();
    const link = box(${literal(`${META} [role="link"]`)});
    const fact = box(${literal(`${META} .pd-files-machine`)});
    return [link.right <= box(${literal(CELL)}).right, link.height < 1.5 * fact.height];
  })()`);

// MARK: the panel

test("the panel asks the bot once and draws the header, the tabs and the pull requests of its answer", async () => {
  await open();
  await show();
  await requests(1);
  await says(NOTE, "Waiting for Mini…");
  assert.equal(await count(page, TABS), 0, "no tabs before a list is held");
  assert.deepEqual(await texts(`${META} .pd-files-name-of`), ["demo"]);
  assert.deepEqual(await texts(`${META} .pd-files-machine`), [], "no fact before a branch is read");
  assert.deepEqual(await texts(`${META} .pd-files-age`), []);
  assert.deepEqual(await texts(`${META} [role="link"]`), []);
  assert.equal(await count(page, SEND_TO), 1, "the composer is there while the list loads");
  const [request] = await sends();
  assert.deepEqual(
    [request?.text, request?.panel, request?.about, request?.channel],
    ["/github", "github", { channel: CHANNEL_ID }, PANELS_ID],
  );

  await answers();
  await page.until(has(TABS));
  await frames(page);
  assert.deepEqual(await texts(`${META} .pd-files-name-of`), ["alice/demo"]);
  assert.deepEqual(await texts(`${META} .pd-files-machine`), ["branch main"]);
  assert.deepEqual(await texts(`${META} [role="link"]`), ["alice/demo"], "the name is the link");
  assert.equal(await count(page, `${META} button`), 0, "no other way to the page in the head");
  assert.match((await texts(`${META} .pd-files-age`))[0] ?? "", /^Updated /);
  assert.deepEqual(await texts(TABS), ["Pull requests1", "Issues1", "Commits2"]);
  assert.deepEqual(await texts(`${CELL} .pd-github-hint`), [
    "Tick items to add them to your message.",
  ]);
  assert.deepEqual(await texts(`${ROW} .pd-github-title`), ["Add a --version flag"]);
  assert.deepEqual(await texts(`${ROW} .pd-pill`), ["1 check failing", "Review required", "Draft"]);
  assert.match(
    (await texts(`${ROW} .pd-github-line`))[0] ?? "",
    /^#18 · opened by alice · updated .+ · feature into main$/,
  );
  assert.deepEqual(await texts(FOOT), [
    "Pull requests and commits open read-only. Change them on GitHub.",
  ]);
  assert.equal(await count(page, NEW), 0);
  assert.equal(await count(page, STATUS), 0);
  // The title opens the card: a button, with the pointing hand.
  assert.equal(await tag(`${ROW} .pd-github-title`), "BUTTON");
  assert.equal(await cursor(`${ROW} .pd-github-title`), "pointer");
  assert.equal(await cursor(`${ROW} input`), "pointer");
  assert.ok((await unlevel()) <= 1.5, "the checkbox is level with the title's first line");
  assert.equal((await sends()).length, 1);
});

test("the issues tab holds New issue, which opens the channel's New issue window, and ends with the line of what is not shown", async () => {
  const closed = { ...ISSUE, number: 3, state: "CLOSED" };
  await listed({ ...LIST, issues: [ISSUE, closed], openIssues: 412 });
  assert.deepEqual(await texts(TABS), ["Pull requests1", "Issues412", "Commits2"]);
  await tab("Issues");
  assert.equal(await count(page, ROW), 1, "a closed issue is not listed");
  assert.deepEqual(await texts(`${ROW} .pd-pill`), ["In progress", "bug"]);
  assert.match(
    (await texts(`${ROW} .pd-github-line`))[0] ?? "",
    /^#7 · opened by bob · .+ · 1 comment$/,
  );
  assert.equal(await tag(`${ROW} .pd-github-title`), "BUTTON");
  assert.equal(await page.style(`${ROW} .pd-github-title`, "font-size"), "12px");
  assert.ok((await unlevel()) <= 1.5);
  assert.deepEqual(await texts(NEW), ["New issue"]);
  assert.equal(await page.eval(`document.querySelector(${literal(NEW)}).disabled`), false);
  assert.equal(await cursor(NEW), "pointer");
  assert.deepEqual(await texts(END), ["Showing the 1 newest of 412 open issues."]);
  await page.click(NEW);
  await waitFor("the window", async () => (await calls(page, "openWindow")).length === 1);
  assert.deepEqual(((await calls(page, "openWindow")) as { content: unknown }[])[0]?.content, {
    kind: "issue",
    channel: PANELS_ID,
    bot: hexOf(BOT, 32),
    about: { channel: CHANNEL_ID },
    ...(LIST.repository !== null && { repository: LIST.repository }),
  });
  assert.equal(await count(page, FOOT), 0, "no read-only note under the issues");
});

test("the commits tab draws each subject over its short hash, author and day", async () => {
  await listed();
  await tab("Commits");
  assert.deepEqual(await texts(`${ROW} .pd-github-title`), ["b.txt", "a.txt"]);
  assert.deepEqual(await texts(`${ROW} .pd-github-sha`), ["e34dd3d", "5c71243"]);
  assert.match((await texts(`${ROW} .pd-github-line`))[0] ?? "", /^e34dd3dalice · .+2026.+$/);
  // A commit's title opens its card (`commit.window.ts`).
  assert.equal(await tag(`${ROW} .pd-github-title`), "BUTTON");
  assert.equal(
    await page.eval(
      `(([t, l]) => l.getBoundingClientRect().top >= t.getBoundingClientRect().bottom)
        (document.querySelector(${literal(ROW)}).querySelectorAll(".pd-github-title, .pd-github-line"))`,
    ),
    true,
  );
  assert.equal(await page.style(`${ROW} .pd-github-sha`, "color"), "rgb(31, 70, 144)");
  assert.equal(await count(page, FOOT), 1);
});

test("an empty list says so, and a run that failed is an alert over its own list", async () => {
  const errors = [{ source: "commits", message: "git on the bot's machine took too long." }];
  await listed({ ...LIST, prs: [], issues: [], commits: [], errors, openIssues: 0 });
  assert.deepEqual(await texts(TABS), ["Pull requests", "Issues", "Commits"], "no count of zero");
  assert.deepEqual(await texts(EMPTY), ["No open pull requests."]);
  assert.equal(await count(page, FOOT), 0, "no note under an empty list");
  await tab("Issues");
  assert.deepEqual(await texts(EMPTY), ["No issues."]);
  assert.equal(await count(page, END), 0);
  await tab("Commits");
  assert.deepEqual(await texts(ALERT), ["git on Mini's machine took too long."]);
  assert.equal(await count(page, EMPTY), 0, "the alert says why the list is empty");
  assert.equal(await count(page, FOOT), 0);
});

test("a repository with no commit says so", async () => {
  await listed({ ...LIST, commits: [] });
  await tab("Commits");
  assert.deepEqual(await texts(EMPTY), ["No commits."]);
});

test("the bot's refusal is an alert in place of the tabs and lists, with its name; Refresh asks again", async () => {
  await listed();
  await refresh(page, REFRESH, 0xac);
  await requests(2);
  await answers(
    { markdown: "`gh` on the bot's machine is not signed in. [Help](https://example.test/)" },
    { name: 0xac },
  );
  await says(ALERT, "gh on Mini's machine is not signed in. Help");
  assert.equal(await count(page, `${ALERT} code`), 1);
  assert.equal(await count(page, `${ALERT} [role="link"], ${ALERT} a`), 0);
  assert.equal(await count(page, `${ALERT} svg`), 1);
  assert.equal(await count(page, `${TABS}, ${ROW}, ${FOOT}, ${STATUS}, ${NOTE}`), 0);
  assert.equal(await count(page, SEND_TO), 1, "the composer stays");
  await refresh(page, REFRESH, 0xad);
  await requests(3);
  await page.until(has(STATUS));
  assert.equal(await count(page, ALERT), 0);
  assert.deepEqual(await texts(STATUS), ["Waiting for Mini…"]);
  assert.deepEqual(await texts(`${ROW} .pd-github-title`), ["Add a --version flag"], "old lists");
});

test("a bot too old is not asked and the panel says to update it", async () => {
  await open(blob(LIST), { panels: ["files"] });
  await show();
  await says(NOTE, "Update the bot to see its GitHub pull requests and issues here.");
  await page.click(REFRESH);
  await frames(page);
  assert.equal((await sends()).length, 0);
  await tell(page, profile(SERVED));
  await requests(1);
  await says(NOTE, "Waiting for Mini…");
});

test("a list that cannot be read says so over the old lists", async () => {
  await listed();
  await page.set({ send: { is: "queued", name: hexOf(0xac, 16) } });
  await page.set(blob({ not: "a list" }));
  await page.click(REFRESH);
  await requests(2);
  await answers(undefined, { name: 0xac });
  await says(STATUS, "The GitHub lists could not be read.");
  assert.equal(await count(page, ROW), 1);
});

test("over held lists the words go in their order: an old bot, a wait, what the last request came to", async () => {
  const UNREADABLE = "The GitHub lists could not be read.";
  const OLD = "Update the bot to see its GitHub pull requests and issues here.";
  const asks = async (n: number, name: number) => {
    await refresh(page, REFRESH, name);
    await requests(n);
  };
  const old = () => tell(page, profile(["files"]));
  const current = () => tell(page, profile(SERVED));
  await listed();

  await page.set(blob({ not: "a list" }));
  await asks(2, 0xac);
  await answers(undefined, { name: 0xac });
  await says(STATUS, UNREADABLE);
  await old();
  await says(STATUS, OLD);
  await current();
  await says(STATUS, UNREADABLE);

  // The bot's refusal is the alert, which an old bot's line does not replace.
  await asks(3, 0xad);
  await answers({ markdown: "Sign in first." }, { name: 0xad });
  await says(ALERT, "Sign in first.");
  await old();
  await frames(page);
  assert.deepEqual(await texts(ALERT), ["Sign in first."]);
  assert.equal(await count(page, `${TABS}, ${STATUS}, ${NOTE}`), 0);
  await current();

  await asks(4, 0xae);
  await says(STATUS, "Waiting for Mini…");
  await old();
  await says(STATUS, OLD);
  await current();
  await says(STATUS, "Waiting for Mini…");
  assert.equal((await sends()).length, 4, "a bot that changes asks nothing over held lists");
});

test("shown again, the panel asks again over the lists it holds, on the tab it was on", async () => {
  await listed();
  await tab("Commits");
  await page.set({ send: { is: "queued", name: hexOf(0xac, 16) } });
  await page.click(BUTTON);
  await page.until(gone(CELL));
  await show();
  await requests(2);
  assert.deepEqual(await texts(`${ROW} .pd-github-title`), ["b.txt", "a.txt"]);
  assert.deepEqual(await texts(STATUS), ["Waiting for Mini…"]);
  await page.click(BUTTON);
  await page.until(gone(CELL));
  await show();
  assert.equal((await sends()).length, 2, "a request that waits is not replaced");
});

// MARK: ticks

test("a box ticks its item with the bot and the repository, and a ticked row is drawn apart", async () => {
  await listed();
  const place: PlaceRef = { channel: CHANNEL_ID, panel: true };
  const source = { bot: hexOf(BOT, 32), folder: "alice/demo" };
  const items = [
    { is: "pull", number: 18, title: String(PULL?.title), url: String(PULL?.url) },
    { is: "issue", number: 7, title: String(ISSUE?.title), url: String(ISSUE?.url) },
    { is: "commit", sha: SHA, subject: "b.txt" },
  ] as const;
  const names = ["Add PR #18 to message", "Add Issue #7 to message", "Add e34dd3d to message"];
  const tabs = ["Pull requests", "Issues", "Commits"] as const;
  for (const [at, item] of items.entries()) {
    await tab(tabs[at] as (typeof tabs)[number]);
    const box = `${ROW} input`;
    assert.equal(await page.eval(`document.querySelector(${literal(box)}).ariaLabel`), names[at]);
    await page.click(box);
    await waitFor(
      "the tick",
      async () => (await calls(page, "tickDraft")).length === at + 1,
      10_000,
    );
    assert.deepEqual((await calls(page, "tickDraft"))[at], { place, source, item, on: true });
  }
  await tab("Pull requests");
  await page.emit("composer:changed", {
    place,
    state: { ...DRAFT, label: hexOf(BOT, 32), refs: { source, items: [items[0]] } },
  });
  await page.until(`document.querySelector(${literal(`${ROW} input`)}).checked`);
  assert.equal(await page.style(ROW, "background-color"), "rgb(195, 206, 226)");
  assert.deepEqual(await texts(`${CELL} .pd-ref-chip .pd-ref-name`), ["PR #18"]);
  await page.click(`${ROW} input`);
  await waitFor("the untick", async () => (await calls(page, "tickDraft")).length === 4, 10_000);
  assert.deepEqual((await calls(page, "tickDraft"))[3], {
    place,
    source,
    item: items[0],
    on: false,
  });
});

// MARK: links

test("a number and the repository's name ask before they open", async () => {
  await listed();
  const number = `${ROW} .pd-github-line [role="link"]`;
  assert.deepEqual(await texts(number), ["#18"]);
  assert.equal(await cursor(number), "pointer");
  assert.equal(
    await page.eval(`document.querySelector(${literal(number)}).parentElement.title`),
    "Open #18 on GitHub",
  );
  await page.click(number);
  await page.until(has("dialog[open]"));
  assert.deepEqual(await texts("dialog[open] .pd-dialog-title"), ["Open this link?"]);
  assert.deepEqual(await calls(page, "openLink"), []);
  await page.press("Escape");
  await page.until(gone("dialog[open]"));
  assert.equal(await count(page, BODY), 1, "the Escape was the question's");
  await page.click(`${META} [role="link"]`);
  await page.until(has("dialog[open]"));
  await page.click("dialog[open] .pd-button-prominent");
  await waitFor("the link", async () => (await calls(page, "openLink")).length === 1, 10_000);
  assert.deepEqual(await calls(page, "openLink"), [{ url: "https://github.com/alice/demo" }]);
});

test("an address that is not https is no link, and a repository name that is no owner/name no page", async () => {
  await listed({
    ...LIST,
    repository: "../x/y",
    prs: [{ ...PULL, url: "javascript:alert(1)" }],
  });
  assert.equal(await count(page, `${ROW} [role="link"], ${CELL} a`), 0);
  assert.equal(await count(page, `${META} [role="link"]`), 0);
  assert.match((await texts(`${ROW} .pd-github-line`))[0] ?? "", /^#18 · opened by alice/);
});

// MARK: hostile text

test("text from GitHub is text: no element, the hidden code points as their numbers", async () => {
  const evil = '<img src=x onerror="window.__hit=1">‮gnp';
  const marked = '<img src=x onerror="window.__hit=1">[U+202E]gnp';
  await listed(
    {
      ...LIST,
      repository: null,
      defaultBranch: "<b>m</b>‮",
      prs: [{ ...PULL, title: evil, author: "a​b", headRefName: "<i>h</i>" }],
      issues: [{ ...ISSUE, title: evil, labels: [{ name: evil, color: "" }] }],
      commits: [{ ...COMMIT, subject: evil }],
    },
    { bot: "<i>Mini</i>‮" },
  );
  assert.deepEqual(await texts(`${META} .pd-files-machine`), ["branch <b>m</b>[U+202E]"]);
  assert.deepEqual(await texts(`${ROW} .pd-github-title`), [marked]);
  assert.match(
    (await texts(`${ROW} .pd-github-line`))[0] ?? "",
    /opened by a\[U\+200B\]b · .*<i>h<\/i> into main$/,
  );
  await tab("Issues");
  assert.deepEqual(await texts(`${ROW} .pd-github-title`), [marked]);
  assert.deepEqual(await texts(`${ROW} .pd-pill`), ["In progress", marked]);
  const fits = () =>
    page.eval<boolean>(
      `(() => { const list = document.querySelector(${literal(`${CELL} .pd-github-list`)}); return list.scrollWidth <= list.clientWidth; })()`,
    );
  assert.equal(await fits(), true);
  await tab("Commits");
  assert.deepEqual(await texts(`${ROW} .pd-github-title`), [marked]);
  assert.equal(await count(page, `${PANEL} img[src="x"], ${CELL} b, ${CELL} i`), 0);
  assert.equal(await page.eval("window.__hit === undefined"), true);
});

test("a title's hidden code points are written as numbers, as they will be in the prompt, and a joiner of an emoji is not", async () => {
  const hidden = "Crash\u{E0049}\u200Bx";
  const emoji = "Ship \u{1F468}\u200D\u{1F469} \u2764\uFE0F";
  await listed({
    ...LIST,
    prs: [{ ...PULL, title: hidden }],
    issues: [{ ...ISSUE, title: emoji }],
    commits: [{ ...COMMIT, subject: hidden }],
  });
  assert.deepEqual(await texts(`${ROW} .pd-github-title`), ["Crash[U+E0049][U+200B]x"]);
  await tab("Issues");
  assert.deepEqual(await texts(`${ROW} .pd-github-title`), [emoji]);
  await tab("Commits");
  assert.deepEqual(await texts(`${ROW} .pd-github-title`), ["Crash[U+E0049][U+200B]x"]);
});

test("a label's pill is tinted with its own colour and stays readable in both themes; anything but six hex digits is neutral", async () => {
  const colours = ["000000", "ffffff", "fef2c0", "d73a4a"];
  const labels = [...colours, "red"].map((color) => ({ name: color, color }));
  await listed({ ...LIST, issues: [{ ...ISSUE, labels }] });
  await tab("Issues");
  for (const theme of ["light", "dark"]) {
    const seen = await page.eval<
      { name: string; tinted: boolean; contrast: number; neutral: boolean }[]
    >(`(() => {
      document.documentElement.dataset.theme = ${literal(theme)};
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const paint = canvas.getContext("2d", { willReadFrequently: true });
      // The colours as they are drawn, one over the other, then the luminance of the pixel.
      const luminance = (layers) => {
        for (const layer of layers) {
          paint.fillStyle = layer;
          paint.fillRect(0, 0, 1, 1);
        }
        const [r, g, b] = [...paint.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) =>
          v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const probe = document.createElement("i");
      document.body.append(probe);
      const token = (name) => {
        probe.style.color = "var(" + name + ")";
        return getComputedStyle(probe).color;
      };
      const out = [...document.querySelectorAll(${literal(`${ROW} .pd-pill`)})].slice(1).map((pill) => {
        const style = getComputedStyle(pill);
        // The panel, and a hovered or selected row over it: the darkest and the lightest grounds a pill has.
        const grounds = ["--color-panel", "--color-raised"].map((name) => [token(name), style.backgroundColor]);
        const contrast = Math.min(...grounds.map((ground) => {
          const [a, b] = [luminance(ground), luminance([...ground, style.color])].sort((x, y) => y - x);
          return (a + 0.05) / (b + 0.05);
        }));
        probe.style.color = "var(--color-muted)";
        return {
          name: pill.textContent,
          tinted: pill.classList.contains("pd-pill-label"),
          contrast,
          neutral: style.color === getComputedStyle(probe).color,
        };
      });
      probe.remove();
      delete document.documentElement.dataset.theme;
      return out;
    })()`);
    assert.deepEqual(
      seen.map(({ name, tinted, neutral }) => [name, tinted, neutral]),
      [...colours.map((color) => [color, true, false]), ["red", false, true]],
      theme,
    );
    for (const { name, contrast } of seen.slice(0, colours.length))
      assert.ok(contrast >= 4.5, `${theme} ${name}: contrast ${contrast.toFixed(2)}`);
  }
  assert.equal(
    await page.style(`${ROW} .pd-pill-pending`, "background-color"),
    await page.eval(`(() => { const e = document.createElement("i"); e.style.background = "var(--color-agent-soft)";
      document.body.append(e); const c = getComputedStyle(e).backgroundColor; e.remove(); return c; })()`),
    "a status keeps its tone",
  );
});

test("a very long title, label, author, repository and branch stay inside the panel", async () => {
  const long = "x".repeat(4000);
  await listed({
    ...LIST,
    repository: `o/${long}`,
    defaultBranch: long,
    prs: [{ ...PULL, title: long, author: long }],
    issues: [{ ...ISSUE, labels: [{ name: long, color: "" }] }],
  });
  const fits = () =>
    page.eval<boolean>(
      `(() => { const list = document.querySelector(${literal(`${CELL} .pd-github-list`)});
        return list.scrollWidth <= list.clientWidth; })()`,
    );
  assert.equal(await fits(), true);
  assert.deepEqual(await cut(), [true, true]);
  assert.equal(
    await page.eval(`(() => {
      const cell = document.querySelector(${literal(CELL)}).getBoundingClientRect();
      return [".pd-files-age", '[role="link"]'].every(
        (s) => document.querySelector(${literal(META)} + " " + s).getBoundingClientRect().right <= cell.right);
    })()`),
    true,
    "the age and the link stay in the panel",
  );
  await tab("Issues");
  assert.equal(await fits(), true);
});

// MARK: the tabs

test("the tabs lose their counts where they do not fit, and keep the panel's margin", async () => {
  const many = (n: number, one: Record<string, unknown> | undefined) =>
    Array.from({ length: n }, (_, number) => ({ ...one, number: number + 1, sha: `${number}` }));
  const crowded = {
    ...LIST,
    prs: many(12, PULL),
    issues: many(34, ISSUE),
    commits: many(30, COMMIT),
  };
  const box = () =>
    page.eval<{ left: number; right: number; counts: number }>(`(() => {
      const cell = document.querySelector(${literal(CELL)}).getBoundingClientRect();
      const row = document.querySelector(${literal(`${CELL} [aria-label="List"]`)}).getBoundingClientRect();
      const counts = [...document.querySelectorAll(${literal(`${CELL} .pd-selector-count`)})]
        .filter((e) => e.getClientRects().length > 0).length;
      return { left: row.left - cell.left, right: cell.right - row.right, counts };
    })()`);
  const wide = { prefs: { ...PREFS, columns: { panel: 560 } } };
  await open({ ...blob(crowded), ...wide });
  await show();
  await requests(1);
  await answers();
  await page.until(has(TABS));
  await frames(page);
  assert.deepEqual([(await box()).left, (await box()).counts], [20, 3]);
  await page.emit("prefs:changed", { ...PREFS, columns: { panel: 320 } });
  await page.until(
    `document.querySelector(${literal(CELL)}).getBoundingClientRect().width === 320`,
  );
  await frames(page);
  assert.deepEqual(await cut(), [true, true]);
  const narrow = await box();
  assert.deepEqual([narrow.left, narrow.counts], [20, 0]);
  assert.ok(narrow.right >= 20, `the row ends ${narrow.right} px from the other edge`);
  await page.emit("prefs:changed", { ...PREFS, columns: { panel: 560 } });
  await page.until(
    `document.querySelector(${literal(CELL)}).getBoundingClientRect().width === 560`,
  );
  await frames(page);
  assert.equal((await box()).counts, 3, "the counts come back with the room");
});

// MARK: leaving

test("the panel goes with its setting, and leaves no timer behind", async () => {
  await open();
  await page.eval(`void (window.__timers = new Set(), window.__interval = setInterval,
    window.__clear = clearInterval,
    window.setInterval = (run, ms) => { const id = window.__interval(run, ms); if (ms === 60000) window.__timers.add(id); return id; },
    window.clearInterval = (id) => { window.__timers.delete(id); window.__clear(id); })`);
  await show();
  await requests(1);
  await answers();
  await page.until(has(TABS));
  await page.until("window.__timers.size === 1");
  await page.emit("prefs:changed", { ...PREFS, githubPanel: false });
  await page.until(gone(CELL));
  assert.equal(await count(page, BUTTON), 0);
  assert.equal(await page.eval("window.__timers.size"), 0);
});

// MARK: what the later parts wire

/** The panel alone, with a stand-in for each card and for the New issue window. */
async function wired(panels = SERVED, list: object = LIST) {
  alone ??= await openPage({ pages: testPages() });
  page = alone;
  await page.load("github.html", { ...FIXTURES, ...ANSWERS, ...blob(list) });
  await page.until("typeof window.__show === 'function'");
  await page.emit("link:devices", {
    rows: [2, BOT].map((n, at) => ({
      id: hexOf(n, 32),
      kind: at === 0 ? "app" : "bot",
      shortForm: `d${n}`,
      adder: { is: "none" },
      position: n,
      active: true,
      isThisMac: at === 0,
      onlyHolderEpochs: 0,
      addedWhileRemoving: false,
      isEarlierKeys: false,
    })),
    pendingEntry: false,
    removing: [],
    seenTogether: true,
    notes: {},
    avatars: {},
    cards: {},
  });
  await tell(page, ...told(talkWithBot(), panels));
  await page.eval(`void window.__show(${literal(CHANNEL_ID)})`);
  await requests(1);
  await answers();
  await page.until(has(".pd-github-row"));
  await frames(page);
}
const asked = () => page.eval<unknown[]>("window.__githubAsked");
const TITLE = ".pd-github-row .pd-github-title";
const OPENERS = [".pd-github-new .pd-button", '.pd-selector[aria-label="List"] button'] as const;

test("with the cards and the window wired, a title and New issue open them", async () => {
  await wired();
  const place = { channel: CHANNEL_ID, bot: hexOf(BOT, 32) };
  assert.equal(await tag(TITLE), "BUTTON");
  assert.equal(await cursor(TITLE), "pointer");
  await page.click(TITLE);
  await page.click(`${OPENERS[1]}:nth-child(2)`);
  await page.click(TITLE);
  assert.equal(await page.eval(`document.querySelector(${literal(OPENERS[0])}).disabled`), false);
  await page.click(OPENERS[0]);
  await page.click(`${OPENERS[1]}:nth-child(3)`);
  assert.equal(
    await page.eval(`document.querySelector(${literal(TITLE)}).ariaLabel`),
    "e34dd3d b.txt",
  );
  await page.click(TITLE);
  assert.deepEqual(await asked(), [
    ["item", { is: "pull", number: 18 }, "alice/demo", place],
    ["item", { is: "issue", number: 7 }, "alice/demo", place, "open"],
    ["new", place, "alice/demo"],
    ["commit", SHA, "alice/demo", place],
  ]);
  assert.deepEqual(await calls(page, "tickDraft"), [], "opening ticks nothing");
});

test("the issues' three choices each list their own issues, and a title opens with the choice it is under", async () => {
  const later = { ...ISSUE, number: 5, title: "Later", status: undefined };
  const done = {
    ...ISSUE,
    number: 3,
    title: "Done",
    state: "CLOSED",
    closedAt: "2026-12-01T00:00:00Z",
    status: undefined,
  };
  const FILTER = '.pd-selector[aria-label="Issues listed"] button';
  const pick = async (at: number) => {
    await page.click(`${FILTER}:nth-child(${at})`);
    await frames(page);
  };
  const pressed = () => texts(`${FILTER}[aria-pressed="true"]`);
  const end = () => texts(".pd-github-end");
  await wired(SERVED, { ...LIST, issues: [ISSUE, later], openIssues: 412, closedIssues: [done] });
  assert.equal(await count(page, FILTER), 0, "the choices are the Issues tab's");
  await page.click(`${OPENERS[1]}:nth-child(2)`);
  await frames(page);
  assert.deepEqual(await texts(FILTER), ["Open", "In progress", "Closed"]);
  assert.equal(await cursor(`${FILTER}:nth-child(3)`), "pointer");
  assert.deepEqual(await pressed(), ["Open"]);
  assert.deepEqual(await texts(TITLE), [String(ISSUE?.title), "Later"]);
  assert.deepEqual(await end(), ["Showing the 2 newest of 412 open issues."]);
  assert.equal(
    await page.eval(
      `(([f, n]) => f.getBoundingClientRect().left < n.getBoundingClientRect().left)
        ([document.querySelector(".pd-github-new .pd-selector"), document.querySelector(${literal(OPENERS[0])})])`,
    ),
    true,
    "the choices stand at the left of New issue",
  );
  await pick(2);
  assert.deepEqual(await pressed(), ["In progress"]);
  assert.deepEqual(await texts(TITLE), [String(ISSUE?.title)]);
  assert.deepEqual(await end(), []);
  await page.click(TITLE);
  await pick(3);
  assert.deepEqual(await texts(TITLE), ["Done"]);
  assert.match((await texts(".pd-github-line"))[0] ?? "", /^#3 · opened by bob · closed .+/);
  assert.deepEqual(await end(), []);
  await page.click(TITLE);
  const place = { channel: CHANNEL_ID, bot: hexOf(BOT, 32) };
  assert.deepEqual(await asked(), [
    ["item", { is: "issue", number: 7 }, "alice/demo", place, "progress"],
    ["item", { is: "issue", number: 3 }, "alice/demo", place, "closed"],
  ]);
  assert.deepEqual(await texts(`${OPENERS[1]}:nth-child(2)`), ["Issues412"], "the open count");

  // Each empty choice says so in its own words; a search that failed is Closed's alert.
  await wired(SERVED, { ...LIST, issues: [later], openIssues: 1, closedIssues: [] });
  await page.click(`${OPENERS[1]}:nth-child(2)`);
  await frames(page);
  await pick(2);
  assert.deepEqual(await texts(".pd-github-empty"), ["No issues in progress."]);
  await pick(3);
  assert.deepEqual(await texts(".pd-github-empty"), ["No closed issues."]);
  const errors = [{ source: "closed", message: "gh took too long." }];
  await wired(SERVED, { ...LIST, closedIssues: undefined, errors });
  await page.click(`${OPENERS[1]}:nth-child(2)`);
  await frames(page);
  assert.equal(await count(page, ".pd-github-alert"), 0, "the error is not the open list's");
  await pick(3);
  assert.deepEqual(await texts(".pd-github-alert"), ["gh took too long."]);
  assert.equal(await count(page, ".pd-github-empty"), 0);

  // A bot of before the closed issues sends neither them nor their error.
  await wired(SERVED, { ...LIST, closedIssues: undefined });
  await page.click(`${OPENERS[1]}:nth-child(2)`);
  await frames(page);
  assert.deepEqual(await texts(FILTER), ["Open", "In progress"]);
});

test("a bot of before the cards opens no pull request, and its issues still open", async () => {
  await wired(["files", "github"]);
  assert.equal(await tag(TITLE), "SPAN");
  assert.notEqual(await cursor(TITLE), "pointer");
  await page.click(`${OPENERS[1]}:nth-child(2)`);
  assert.equal(await tag(TITLE), "BUTTON");
});

test("what a screen reader says of a commit's title is marked as what is drawn", async () => {
  await wired(SERVED, {
    ...LIST,
    commits: [{ ...COMMIT, sha: "ab\u202Ecdefgh", subject: "x\u202Ey" }],
  });
  await page.click(`${OPENERS[1]}:nth-child(3)`);
  assert.equal(
    await page.eval(`document.querySelector(${literal(TITLE)}).ariaLabel`),
    "ab[U+202E]cdef x[U+202E]y",
  );
});

test("the panel appearing leaves the draft of a thread that is not shown alone", async () => {
  page = app;
  const talk = talkWithBot();
  const key = keyOf(talk.put(2, ALICE_REF, { text: "fix the bug" }, { to: BOT }));
  await open(blob(LIST), { talk });
  await page.click(`.pd-block[data-message="${key}"] .pd-summary`);
  await page.until(has(`${PANEL} .pd-thread-head`));
  await show();
  await requests(1);
  await answers();
  await page.until(has(TABS));
  await frames(page);
  const loaded = ((await calls(page, "draft")) as { place: PlaceRef }[]).map(({ place }) => place);
  const ofThread = loaded.find(({ thread, panel }) => thread !== undefined && panel);
  assert.ok(ofThread);
  await page.click(`${PANEL} [aria-label="Close the thread"]`);
  await page.until(gone(CELL));
  // A file ticked in that thread, which the Files panel's draft holds: another source than the GitHub panel's.
  const source = { bot: hexOf(BOT, 32), folder: "/work/demo" };
  await page.emit("composer:changed", {
    place: ofThread,
    state: { ...DRAFT, refs: { source, items: [{ is: "path", path: "/work/demo/a.txt" }] } },
  });
  await frames(page);
  const before = (await calls(page, "addressDraft")).length;
  // No thread is open now: the panel is about the channel, and it writes to a new thread.
  await show();
  await frames(page);
  const addressed = (await calls(page, "addressDraft")).slice(before) as { place: PlaceRef }[];
  assert.deepEqual(
    addressed.filter(({ place }) => place.thread !== undefined),
    [],
  );
});

// MARK: repositories in subfolders

const PICK = `${META} button.pd-files-name-pick`;
const PICKED = `${CHANNEL_ID}/${hexOf(BOT, 32)}`;
const SEVERAL = { ...LIST, selected: "api", repositories: ["api", "web", "docs"] };

/** The window, whose menu answers `choice`, with the bot's `list` drawn; `picks` are what this Mac keeps. */
async function subfolders(
  list: object = SEVERAL,
  { choice = null as string | null, picks = {} as Record<string, string> } = {},
) {
  page = app;
  await open({
    ...blob(list),
    popMenu: choice,
    prefs: { ...PREFS, read: { floor: 0, marks: {} }, githubRepositories: picks },
  });
  await show();
  await requests(1);
  await answers();
  await page.until(has(TABS));
  await frames(page);
}

const picksWritten = async () =>
  ((await calls(page, "setPrefs")) as ArgOf<"prefs:set">[]).flatMap((change) =>
    change.githubRepositories ? [change.githubRepositories] : [],
  );

test("with several repositories the header's name is a button that opens a menu of them, the one shown checked", async () => {
  await subfolders();
  assert.deepEqual(await texts(PICK), ["alice/demo"]);
  assert.equal(await cursor(PICK), "pointer");
  assert.equal(await cursor(`${PICK} .pd-files-name-of`), "pointer");
  assert.equal(await page.eval(`document.querySelector(${literal(PICK)}).ariaHasPopup`), "menu");
  assert.equal(
    await page.eval(`document.querySelector(${literal(PICK)}).title`),
    "Choose a repository",
  );
  await page.click(PICK);
  await waitFor("the menu", async () => (await calls(page, "popMenu")).length === 1, 10_000);
  const [{ items, at }] = (await calls(page, "popMenu")) as [ArgOf<"menu:pop">];
  assert.deepEqual(items, [
    { is: "item", id: "0", label: "api", checked: true },
    { is: "item", id: "1", label: "web", checked: false },
    { is: "item", id: "2", label: "docs", checked: false },
  ]);
  const box = await page.eval<{ x: number; y: number }>(
    `(({ left, bottom }) => ({ x: Math.round(left), y: Math.round(bottom) }))(document.querySelector(${literal(PICK)}).getBoundingClientRect())`,
  );
  assert.deepEqual(at, box, "the menu opens under the name");
});

test("with several repositories an icon beside the name asks before it opens the repository's page", async () => {
  await subfolders();
  const icon = `${META} button[aria-label="Open on GitHub"]`;
  assert.equal(await count(page, `${META} [role="link"]`), 0, "the name stays the menu's button");
  assert.equal(await page.eval(`document.querySelector(${literal(icon)}).title`), "Open on GitHub");
  assert.equal(await cursor(icon), "pointer");
  type Box = { left: number; right: number; top: number; bottom: number };
  const [name, drawn] = await page.eval<[Box, Box]>(
    `[${literal(PICK)}, ${literal(icon)}].map((s) => document.querySelector(s).getBoundingClientRect().toJSON())`,
  );
  assert.ok(drawn.left >= name.right && drawn.left - name.right < 8, "beside the name");
  assert.ok(drawn.top < name.bottom && drawn.bottom > name.top, "on the name's line");
  await page.click(icon);
  await page.until(has("dialog[open]"));
  assert.deepEqual(await texts("dialog[open] .pd-dialog-title"), ["Open this link?"]);
  assert.deepEqual(await calls(page, "openLink"), []);
  assert.deepEqual(await calls(page, "popMenu"), [], "the icon opens no menu");
  await page.click("dialog[open] .pd-button-prominent");
  await waitFor("the link", async () => (await calls(page, "openLink")).length === 1, 10_000);
  assert.deepEqual(await calls(page, "openLink"), [{ url: "https://github.com/alice/demo" }]);
});

test("with several repositories and no page to open, the header has the menu's name alone", async () => {
  await subfolders({ ...SEVERAL, repository: null });
  assert.equal(await count(page, PICK), 1);
  assert.equal(await count(page, `${META} button[aria-label="Open on GitHub"]`), 0);
  assert.equal(await count(page, `${META} [role="link"]`), 0);
});

test("with one repository the name is the link to its page, with no menu; with no page it is text", async () => {
  await subfolders({ ...LIST, selected: "api", repositories: ["api"] });
  assert.equal(await count(page, PICK), 0);
  assert.deepEqual(await texts(`${META} [role="link"]`), ["alice/demo"]);
  assert.equal(await cursor(`${META} [role="link"] .pd-files-name-of`), "pointer");
  assert.equal(
    await page.style(`${META} [role="link"] .pd-files-name-of`, "color"),
    await page.style(`${META} [role="link"]`, "color"),
    "in the link's colour",
  );
  await listed({ ...LIST, repository: null });
  assert.equal(await count(page, PICK), 0);
  assert.equal(await count(page, `${META} [role="link"]`), 0);
  assert.notEqual(await cursor(`${META} .pd-files-name-of`), "pointer");
});

test("another repository picked is kept for the channel and the bot and asked for, and its lists start on the first tab", async () => {
  await subfolders(SEVERAL, { choice: "1" });
  const [first] = await sends();
  assert.deepEqual(first?.about, { channel: CHANNEL_ID }, "nothing kept: nothing named");
  await tab("Commits");
  await page.set({ send: { is: "queued", name: hexOf(0xac, 16) } });
  await page.click(PICK);
  await requests(2);
  assert.deepEqual((await sends()).at(-1)?.about, { channel: CHANNEL_ID, repository: "web" });
  assert.deepEqual(await picksWritten(), [{ [PICKED]: "web" }]);
  await page.until(gone(TABS));
  assert.equal(await count(page, ROW), 0, "the lists left are not drawn under the new pick");
  await page.set(blob({ ...SEVERAL, selected: "web", repository: "alice/web" }));
  await answers(undefined, { name: 0xac });
  await page.until(has(TABS));
  await frames(page);
  assert.deepEqual(await texts(PICK), ["alice/web"]);
  assert.deepEqual(await texts(`${ROW} .pd-github-title`), ["Add a --version flag"]);
});

test("the repository already kept, or a menu left with no choice, asks and writes nothing", async () => {
  for (const [choice, picks] of [
    ["0", { [PICKED]: "api" }],
    [null, {}],
  ] as const) {
    await subfolders(SEVERAL, { choice, picks });
    await page.click(PICK);
    await waitFor("the menu", async () => (await calls(page, "popMenu")).length === 1, 10_000);
    await frames(page);
    assert.equal((await sends()).length, 1, String(choice));
    assert.deepEqual(await picksWritten(), [], String(choice));
  }
});

test("the entry already checked is kept when chosen, with no pick kept or with one that is no longer listed", async () => {
  const kept: Record<string, string>[] = [{}, { [PICKED]: "gone" }];
  for (const picks of kept) {
    await subfolders(SEVERAL, { choice: "0", picks });
    await page.set({ send: { is: "queued", name: hexOf(0xac, 16) } });
    await page.click(PICK);
    await requests(2);
    assert.deepEqual((await sends()).at(-1)?.about, { channel: CHANNEL_ID, repository: "api" });
    assert.deepEqual(await picksWritten(), [{ [PICKED]: "api" }]);
  }
});

test("the header's menu stays while the lists of a picked repository wait, cannot be read or are refused, with that one checked", async () => {
  await subfolders(SEVERAL, { choice: "1" });
  const menu = async (times: number) => {
    await page.click(PICK);
    await waitFor(
      `menu ${times}`,
      async () => (await calls(page, "popMenu")).length === times,
      10_000,
    );
    const { items } = (await calls(page, "popMenu")).at(-1) as ArgOf<"menu:pop">;
    return items.flatMap((item) => (item.is === "item" && item.checked ? [item.label] : []));
  };
  await page.set({ send: { is: "queued", name: hexOf(0xac, 16) } });
  assert.deepEqual(await menu(1), ["api"]);
  await requests(2);
  await says(NOTE, "Waiting for Mini…");
  await page.until(has(PICK));
  assert.equal(await count(page, `${TABS}, ${ROW}, ${NEW}`), 0, "nothing to open a card from");
  assert.deepEqual(await menu(2), ["web"]);
  await frames(page);
  assert.equal((await sends()).length, 2, "the pick that waits is not asked again");

  await page.set(blob({ not: "a list" }));
  await answers(undefined, { name: 0xac });
  await says(NOTE, "The GitHub lists could not be read.");
  assert.deepEqual(await menu(3), ["web"]);

  await refresh(page, REFRESH, 0xad);
  await requests(3);
  await answers({ markdown: "That folder is not trusted." }, { name: 0xad });
  await says(ALERT, "That folder is not trusted.");
  assert.equal(await count(page, `${TABS}, ${ROW}, ${NEW}`), 0, "nothing to open a card from");

  await page.set({ popMenu: "2", send: { is: "queued", name: hexOf(0xae, 16) } });
  assert.deepEqual(await menu(4), ["web"]);
  await requests(4);
  assert.deepEqual((await sends()).at(-1)?.about, { channel: CHANNEL_ID, repository: "docs" });
  assert.deepEqual(await picksWritten(), [{ [PICKED]: "web" }, { [PICKED]: "docs" }]);
});

test("the kept pick is asked for when the panel opens, and an answer for another repository leaves it", async () => {
  await subfolders(SEVERAL, { picks: { [PICKED]: "gone" } });
  const [first] = await sends();
  assert.deepEqual(first?.about, { channel: CHANNEL_ID, repository: "gone" });
  assert.deepEqual(
    await texts(PICK),
    ["alice/demo"],
    "the bot answered for another, and it is drawn",
  );
  assert.equal((await sends()).length, 1);
  assert.deepEqual(await picksWritten(), []);
});

test("a ticked commit carries its subfolder, and its source the subfolder with the repository", async () => {
  await subfolders();
  await tab("Commits");
  await page.click(`${ROW} input`);
  await waitFor("the tick", async () => (await calls(page, "tickDraft")).length === 1, 10_000);
  assert.deepEqual((await calls(page, "tickDraft"))[0], {
    place: { channel: CHANNEL_ID, panel: true },
    source: { bot: hexOf(BOT, 32), folder: JSON.stringify(["api", "alice/demo"]) },
    item: { is: "commit", sha: SHA, subject: "b.txt", in: "api" },
    on: true,
  });
});

test("after a repository is picked the panel's composer is addressed to it, which drops the ticks of the other", async () => {
  await subfolders(SEVERAL, { choice: "1" });
  const sources = async () =>
    ((await calls(page, "addressDraft")) as ArgOf<"composer:address">[]).map(
      ({ source }) => source.folder,
    );
  const place: PlaceRef = { channel: CHANNEL_ID, panel: true };
  const ticked = {
    source: { bot: hexOf(BOT, 32), folder: JSON.stringify(["api", "alice/demo"]) },
    items: [{ is: "commit" as const, sha: SHA, subject: "b.txt", in: "api" }],
  };
  await page.emit("composer:changed", {
    place,
    state: { ...DRAFT, label: hexOf(BOT, 32), refs: ticked },
  });
  await frames(page);
  await page.set({ send: { is: "queued", name: hexOf(0xac, 16) } });
  await page.click(PICK);
  await requests(2);
  await page.set(blob({ ...SEVERAL, selected: "web" }));
  await answers(undefined, { name: 0xac });
  // Two subfolders of one origin: the subfolder alone tells the source apart.
  await waitFor("the address of the new source", async () =>
    (await sources()).includes(JSON.stringify(["web", "alice/demo"])),
  );
});

test("New issue is about the repository shown, and the lists are read again once its issue is answered", async () => {
  await subfolders();
  await tab("Issues");
  await page.click(NEW);
  await waitFor("the window", async () => (await calls(page, "openWindow")).length === 1);
  assert.deepEqual(((await calls(page, "openWindow")) as { content: unknown }[])[0]?.content, {
    kind: "issue",
    channel: PANELS_ID,
    bot: hexOf(BOT, 32),
    about: { channel: CHANNEL_ID, repository: "api" },
    repository: "alice/demo",
  });
  assert.equal((await sends()).length, 1);
  const made = writeDraft(platform, {
    is: "prompt",
    channel: PANELS_ID,
    bot: hexOf(BOT, 32),
    text: "/issue",
    files: [],
    open: true,
    panel: "issue",
    about: { channel: CHANNEL_ID, repository: "api" },
    title: "Idea",
    body: "",
  });
  assert.equal(made.is, "draft");
  const view = (options: Parameters<typeof messageView>[0]): MessageView => ({
    ...messageView(options),
    channel: filled(0x50, 32),
  });
  const name = 0xbd;
  position += 2;
  const echo = view({
    kind: 2,
    text: made.is === "draft" ? made.draft.content : "",
    sender: 2,
    name,
    to: BOT,
    position,
    time: Date.now(),
  });
  const reply = view({
    kind: 5,
    text: { markdown: "", panel: "issue" },
    sender: BOT,
    name: name ^ 0xff,
    re: [2, name],
    position: position + 1,
    time: Date.now(),
    files: [fileView(name, "issue.json", "application/octet-stream")],
  });
  await page.set({ send: { is: "queued", name: hexOf(0xac, 16) } });
  await tell(page, { is: "delivered", views: [echo, reply] as unknown as Json[] });
  await requests(2);
  const last = (await sends()).at(-1);
  assert.deepEqual([last?.panel, last?.about], ["github", { channel: CHANNEL_ID }]);
});

test("a deleted channel's pick goes, and another channel's stays", async () => {
  const other = `${hexOf(0x77, 32)}/${hexOf(BOT, 32)}`;
  await subfolders(SEVERAL, { picks: { [PICKED]: "api", [other]: "web" } });
  assert.deepEqual(await picksWritten(), []);
  await tell(page, {
    is: "delivered",
    views: [
      { do: "deletion", channel: filled(0x77, 32), scope: "channel", covered: [] },
    ] as unknown as Json[],
  });
  await waitFor("the write", async () => (await picksWritten()).length === 1, 10_000);
  assert.deepEqual(await picksWritten(), [{ [PICKED]: "api" }]);
});

test("an unpairing removes every pick, and a link that starts again none", async () => {
  await subfolders(SEVERAL, { picks: { [PICKED]: "api" } });
  await page.emit("link:phase", { is: "starting" });
  await frames(page);
  assert.deepEqual(await picksWritten(), []);
  await page.emit("link:phase", { is: "unpaired" });
  await waitFor("the write", async () => (await picksWritten()).length === 1, 10_000);
  assert.deepEqual(await picksWritten(), [{}]);
});
