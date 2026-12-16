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
import type { ArgOf, DraftState, Json, PlaceRef, Prefs } from "../../../desktop/host-interface.ts";
import { writeDraft } from "../../../desktop/link/writers.ts";
import type { MessageView } from "../../../src/protocol/index.ts";
import { CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { fileView, filled, hexOf, messageView } from "../reading/fixtures.ts";
import { count } from "../rows/page.ts";
import { ALICE as ALICE_REF, BOT, keyOf } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { arrangement, calls, FIXTURES, frames, PREFS, paired, tell } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";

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
  markers: [],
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
  await page.load("index.html", { ...FIXTURES, ...ANSWERS, ...fixtures });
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

/** Whether the link stands on one line beside the second fact, as the narrow header puts it. */
const beside = () =>
  page.eval<[boolean, boolean]>(`(() => {
    const box = (s) => document.querySelector(s).getBoundingClientRect();
    const link = box(${literal(`${META} [role="link"]`)});
    const fact = box(${literal(`${META} .pd-files-machine`)});
    return [link.top < fact.bottom && link.bottom > fact.top, link.height < 1.5 * fact.height];
  })()`);

// MARK: the panel

test("the panel asks the bot once and draws the header, the tabs and the pull requests of its answer", async () => {
  await open();
  await show();
  await requests(1);
  await says(NOTE, "Waiting for Mini…");
  assert.equal(await count(page, TABS), 0, "no tabs before a list is held");
  assert.deepEqual(await texts(`${META} .pd-files-name-of`), ["demo"]);
  assert.deepEqual(await texts(`${META} .pd-files-machine`), ["Read with Mini's credentials"]);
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
  assert.deepEqual(await texts(`${META} .pd-files-machine`), [
    "Read with Mini's credentials · branch main",
  ]);
  assert.deepEqual(await texts(`${META} [role="link"]`), ["Open on GitHub"]);
  assert.deepEqual(await beside(), [true, true]);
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
  await page.set({ send: { is: "queued", name: hexOf(0xac, 16) } });
  await page.click(REFRESH);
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
  await page.set({ send: { is: "queued", name: hexOf(0xad, 16) } });
  await page.click(REFRESH);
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

test("a number and Open on GitHub ask before they open", async () => {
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
  assert.deepEqual(await texts(`${META} .pd-files-machine`), [
    "Read with <i>Mini</i>[U+202E]'s credentials · branch <b>m</b>[U+202E]",
  ]);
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
  assert.deepEqual(await beside(), [true, true]);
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
      const counts = [...document.querySelectorAll(${literal(`${CELL} .pd-github-count`)})]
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
  assert.deepEqual(await beside(), [true, true]);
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
  await page.click(`${PANEL} [aria-label="Close the panel"]`);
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
