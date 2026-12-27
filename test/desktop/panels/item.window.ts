/**
 * The issue and pull request card in the app's own window (P8 plan 4):
 * the card over the `inert` window, the list's copy and the answer,
 * the checks, files and comments, references, arrows and closings, the links, long and hostile text. The rules are `item.test.ts`'s.
 * The list and the answers are the fixture the bot's code writes. Synthetic content.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { ArgOf, DraftState, Json, Prefs } from "../../../app/host-interface.ts";
import { writeDraft } from "../../../app/link/writers.ts";
import type { MessageView } from "../../../src/protocol/index.ts";
import { CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { fileView, filled, hexOf, messageView } from "../reading/fixtures.ts";
import { linkEvents } from "../reading/sidebar-link.ts";
import { count } from "../rows/page.ts";
import { BOT } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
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

let page: Page;
before(async () => {
  page = await openPage();
  await page.resize(1400, 900);
});
after(async () => {
  await page.close();
});

const CARD = ".pd-github-card";
const TITLE = `${CARD} h2`;
const BODY = `${CARD} .pd-github-card-body`;
const LINES = `${CARD} .pd-github-card-line`;
const PILLS = `${LINES} .pd-pill`;
const MUTED = `${CARD} .pd-item-muted`;
const NOTE = `${CARD} .pd-item-note`;
const CHECK = `${CARD} .pd-item-check`;
const WHO = `${CARD} .pd-item-who`;
const REFS = `${CARD} .pd-item-refs`;
const PLAIN = `${CARD} .pd-item-plain`;
const POSITION = `${CARD} .pd-github-card-position`;
const READ = `${CARD} .pd-github-card-read`;
const BAR_BUTTON = `${CARD} .pd-viewer-bar button`;
const PREVIOUS = (noun: string) => `${CARD} [aria-label="Previous ${noun}"]`;
const NEXT = (noun: string) => `${CARD} [aria-label="Next ${noun}"]`;
const ROW_TITLE = ".pd-github-row .pd-github-title";
const PANELS_ID = hexOf(0x50, 32);

const DRAFT: DraftState = {
  text: "",
  files: [],
  generation: 1,
  entries: [],
  window: false,
};
/** The name the next request is given: each its own, as the link names them. */
let named = 0x10;
const ANSWERS: Fixtures = {
  prefs: { ...PREFS, read: { floor: 0, marks: {} } } satisfies Prefs,
  draft: DRAFT,
  setDraft: { kept: true, generation: 1 },
  addressDraft: undefined,
  tickDraft: undefined,
  settled: undefined,
  aloneIn: true,
  deleteMessages: { is: "queued", name: hexOf(0xee, 16) },
  openLink: undefined,
};

const CASES = (
  JSON.parse(
    readFileSync(join(import.meta.dirname, "../../chat/relay/panel-answers.json"), "utf8"),
  ) as { cases: { name: string; blob: Record<string, unknown> }[] }
).cases;
const recorded = (name: string) => CASES.find((one) => one.name === name)?.blob;
type Entry = Record<string, unknown> & { number: number };
const RECORDED = recorded("github") as { issues: Entry[]; prs: Entry[] };
const ISSUE = recorded("github-item issue") as Record<string, unknown>;
const PULL = recorded("github-item pull") as Record<string, unknown>;

/** The recorded list with a second open issue, so that the card has a neighbour. */
const LIST = {
  ...RECORDED,
  openIssues: 2,
  issues: [
    ...RECORDED.issues,
    {
      ...RECORDED.issues[0],
      number: 8,
      title: "Second issue",
      body: "",
      url: "https://github.com/alice/demo/issues/8",
    },
  ],
};
const issueDetail = (more: Record<string, unknown> = {}) => ({ ...ISSUE, ...more });
const pullDetail = (more: Record<string, unknown> = {}) => ({ ...PULL, number: 18, ...more });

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
const inert = () => page.eval<boolean>(`document.querySelector(".pd-window").inert`);
const attribute = (selector: string, name: string) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(selector)})].map((e) => e.getAttribute(${literal(name)}))`,
  );

const platform = {
  sha256: (data: Uint8Array) => new Uint8Array(createHash("sha256").update(data).digest()),
};

type Sent = Extract<ArgOf<"channels:send">["message"], { is: "prompt" }>;
const sends = async () =>
  ((await calls(page, "send")) as ArgOf<"channels:send">[]).map(({ message }) => message as Sent);
const itemSends = async () => (await sends()).filter((one) => one.panel === "github-item");
const requests = (n: number) =>
  waitFor(`item request ${n}`, async () => (await itemSends()).length >= n, 10_000);
const deletions = async () => (await calls(page, "deleteMessages")).length;

let position = 1000;
const nextName = () => ({ send: { is: "queued" as const, name: hexOf(named, 16) } });

/** The relay's echo of the last request, and the bot's `answer` to it. */
async function answers(
  blob: unknown,
  { answer = { markdown: "", panel: "github-item" }, kind = 5 } = {},
) {
  const name = named;
  if (blob !== undefined)
    await page.set({
      fetchFile: { is: "file", bytes: new TextEncoder().encode(JSON.stringify(blob)) },
    });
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
    kind,
    text: answer,
    sender: BOT,
    name: name ^ 0x80,
    re: [2, name],
    position: position + 1,
    time: Date.now(),
    ...(blob !== undefined && {
      files: [fileView(name, `${message.panel}.json`, "application/octet-stream")],
    }),
  });
  named += 1;
  await page.set(nextName());
  await tell(page, { is: "delivered", views: [echo, reply] as unknown as Json[] });
}

function talkWithBot() {
  const talk = new Talk();
  talk.put(8, BOT, {
    folder: "/work/demo",
    state: "usable",
    defaults: { model: "default", effort: "default", mode: "normal" },
    working: [],
    github: true,
  });
  return talk;
}

const SERVED = ["files", "github", "commit", "github-item"];

/** The window with the repository view shown, the lists answered, on its tab `tab` (1 pull requests, 2 issues). */
async function listed(tab = 2, list: object = LIST, panels: string[] = SERVED) {
  named = 0x10;
  await page.load("index.html", {
    ...FIXTURES,
    ...openedOn(CHANNEL_ID),
    ...ANSWERS,
    ...nextName(),
  });
  await page.until("document.querySelector('#root > *') !== null");
  await paired(page);
  await tell(
    page,
    {
      is: "profile",
      value: { bot: filled(BOT, 32), profile: { name: "Mini", panels } } as unknown as Json,
    },
    arrangement([], { panels: PANELS_ID }),
    delivered(talkWithBot()),
    { is: "loaded" },
    { is: "unreached" },
  );
  await page.until(has(".pd-block"));
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await page.eval("document.fonts.ready.then(() => true)");
  await page.click('.pd-centre-tabs [data-tab="repository"]');
  await waitFor("the list's request", async () => (await sends()).length >= 1, 10_000);
  await answers(list, { answer: { markdown: "", panel: "github" } });
  await page.until(has(".pd-github-row"));
  await page.click(`.pd-selector[aria-label="List"] button:nth-child(${tab})`);
  await frames(page);
}

/** Clicks the `n`th row's title (the first is 1) and waits for its card. */
async function open(n = 1) {
  await page.click(`.pd-github-rows li:nth-child(${n}) .pd-github-title`);
  await page.until(has(CARD));
  await frames(page);
}

test("an issue's title opens its card over the inert window, drawn from the list until the bot answers", async () => {
  await listed();
  await open();
  await requests(1);
  assert.deepEqual(await texts(TITLE), ["#7 Crash on start"]);
  assert.deepEqual(await texts(PILLS), ["Open", "In progress", "bug"]);
  assert.match(
    (await texts(LINES))[0] ?? "",
    /opened by bob on .+2026.+ · updated .+ · 1 comment$/,
  );
  assert.deepEqual(await texts(`${BODY} .pd-md`), ["It crashes."]);
  await says(NOTE, "Waiting for Mini…");
  assert.deepEqual(await texts(POSITION), ["1 of 2"]);
  assert.match((await texts(READ))[0] ?? "", /^Read from the list at .+2026.+$/);
  assert.deepEqual(await texts(BAR_BUTTON), ["Open on GitHub"]);
  assert.equal(await count(page, PREVIOUS("issue")), 0, "none before the first");
  assert.equal(await count(page, NEXT("issue")), 1);
  assert.equal(await count(page, `${CARD} [aria-label="Close the issue"]`), 1);
  assert.equal(await inert(), true);
  assert.equal(
    await page.eval(`document.activeElement === document.querySelector(${literal(CARD)})`),
    true,
  );
  const [request] = await itemSends();
  assert.deepEqual([request?.text, request?.item, request?.number], ["/github-item", "issue", 7]);
});

test("the answer fills an issue's card with its fields, references and comments", async () => {
  await listed();
  await open();
  await requests(1);
  const before = await deletions();
  await answers(issueDetail({ earlier: 2, bodyCut: true }));
  await page.until(has(WHO));
  await frames(page);
  assert.equal(await count(page, NOTE), 0);
  assert.deepEqual(await texts(PILLS), ["Open", "In progress", "bug"]);
  assert.deepEqual(await texts(`${LINES}:nth-child(2) > *`), ["bug"]);
  assert.deepEqual(await texts(`${LINES}:nth-child(3) > *`), ["Assignees: carol · Milestone: v2"]);
  assert.deepEqual(await texts(REFS), ["Closed by:#9"]);
  assert.match((await texts(WHO))[0] ?? "", /^carol · .+2026/);
  assert.deepEqual(await texts(`${BODY} .pd-md`), ["It crashes.Steps: run it.", "Seen too."]);
  assert.deepEqual(await texts(MUTED), [
    "Closed by:",
    "This text is cut.",
    "2 earlier comments not shown · Open on GitHub",
  ]);
  assert.equal(await count(page, `${BODY} h3`), 0, "no checks nor files on an issue");
  await waitFor("the request is deleted", async () => (await deletions()) > before);
});

test("a pull request's card draws its checks, files and reviews, and the checks' links ask", async () => {
  await listed(1);
  await open();
  await requests(1);
  assert.deepEqual(await texts(TITLE), ["#18 Add a --version flag"]);
  assert.deepEqual(await texts(PILLS), ["1 check failing", "Review required", "Draft"]);
  assert.equal(await count(page, `${BODY} > *`), 0, "no body from the list");
  await answers(
    pullDetail({
      changedFiles: 3,
      checkList: [
        ...(PULL.checkList as object[]),
        { name: "lint", workflow: "", state: "pending", startedAt: "", completedAt: "", url: "" },
      ],
    }),
  );
  await page.until(has(CHECK));
  await frames(page);
  assert.deepEqual(await texts(`${BODY} h3`), ["Checks", "Files"]);
  assert.deepEqual(await texts(CHECK), ["✓buildCI2m 05s", "●lintqueued"]);
  assert.deepEqual(await attribute(`${CHECK} .pd-item-check-name`, "aria-label"), [
    "build, passed, 2m 05s",
    "lint, queued",
  ]);
  assert.deepEqual(
    await page.eval(
      `[...document.querySelectorAll(${literal(CHECK)})].map((e) => e.getBoundingClientRect().height)`,
    ),
    [20, 20],
  );
  assert.equal(await count(page, `${CHECK} button`), 1, "a check with no https page is text");
  assert.deepEqual(await texts(REFS), ["Closes:#7"]);
  assert.deepEqual(await texts(`${CARD} .pd-item-files li`), ["src/a.ts+12−3"]);
  assert.ok((await texts(MUTED)).includes("2 more files · Open on GitHub"));
  assert.match((await texts(WHO))[0] ?? "", /^carol · approved · /);
  await page.click(`${CHECK} button`);
  await page.until(has("dialog[open]"));
  assert.match((await texts("dialog[open]"))[0] ?? "", /https:\/\/example\.com\/runs\/1/);
  await page.press("Escape");
  await page.until(gone("dialog[open]"));
  assert.equal(await count(page, CARD), 1);
  assert.deepEqual(await calls(page, "openLink"), []);
  assert.equal(
    await page.eval(
      `/example\\.com|github\\.com/.test(document.querySelector(${literal(CARD)}).innerHTML)`,
    ),
    false,
    "no address stands in an attribute",
  );
});

test("another code host's change requests are called and numbered its way, on their card and in an issue's references", async () => {
  const host = { name: "Forge", change: "merge request", sign: "!", issues: true };
  // A second request, so that the card has a neighbour.
  const prs = [...RECORDED.prs, { ...RECORDED.prs[0], number: 19 }];
  await listed(1, { ...LIST, host, prs });
  await open();
  await requests(1);
  assert.deepEqual(await texts(TITLE), ["!18 Add a --version flag"]);
  assert.deepEqual(await texts(BAR_BUTTON), ["Open on Forge"]);
  assert.equal(await count(page, `${CARD} [aria-label="Close the merge request"]`), 1);
  assert.equal(await count(page, NEXT("merge request")), 1);
  await answers(pullDetail({ changedFiles: 3 }));
  await page.until(has(REFS));
  assert.deepEqual(await texts(REFS), ["Closes:#7"], "an issue keeps #");
  assert.ok((await texts(MUTED)).includes("2 more files · Open on Forge"));
  assert.doesNotMatch(
    await page.eval<string>(`document.querySelector(${literal(CARD)}).outerHTML`),
    />[^<]*(GitHub|[Pp]ull request)|aria-label="[^"]*(GitHub|[Pp]ull request)/,
  );
  await page.press("Escape");
  await page.until(gone(CARD));
  await page.click(`.pd-selector[aria-label="List"] button:nth-child(2)`);
  await frames(page);
  await open();
  await requests(2);
  assert.deepEqual(await texts(TITLE), ["#7 Crash on start"]);
  await answers(issueDetail());
  await page.until(has(REFS));
  assert.deepEqual(await texts(REFS), ["Closed by:!9"]);
});

test("an empty body says so, from the list and from the answer", async () => {
  await listed();
  await open(2);
  await says(`${BODY} .pd-item-muted`, "This issue has no description.");
  await requests(1);
  await answers(issueDetail({ number: 8, body: " \n", comments: [], closedBy: [] }));
  await says(`${BODY} .pd-item-muted`, "No description.");
});

test("a body the bot cut in the list says so on the copy, and the answer's replaces it", async () => {
  await listed(2, { ...LIST, issues: [{ ...LIST.issues[0], bodyCut: true }] });
  await open();
  await says(`${BODY} .pd-item-muted`, "This text is cut.");
  await requests(1);
  await answers(issueDetail({ closedBy: [] }));
  await page.until(has(WHO));
  assert.equal(await count(page, `${BODY} .pd-item-muted`), 0);
});

test("a thread the bot could not read at all is said to be left out, with the item's page", async () => {
  await listed();
  await open();
  await requests(1);
  await answers(issueDetail({ comments: [], closedBy: [], commentsLeftOut: true }));
  await says(`${BODY} .pd-item-muted`, "The comments are too large to show · Open on GitHub");
  assert.equal(await count(page, WHO), 0);
});

test("a body and a comment past 16,000 bytes are plain monospace in a box of their own", async () => {
  const most = `**b** ${"a".repeat(15_994)}`;
  const over = `**c** ${"é".repeat(7_998)}`;
  const listBody = `**d** ${"line\n".repeat(4000)}`;
  const comment = { author: "bob", createdAt: "", minimized: false, cut: false, url: "" };
  await listed(2, { ...LIST, issues: [{ ...LIST.issues[0], body: listBody }] });
  await open();
  await requests(1);
  const sizes = () =>
    page.eval<number[][]>(`[...document.querySelectorAll(${literal(PLAIN)})].map((e) => {
      const text = e.firstElementChild;
      const body = document.querySelector(${literal(BODY)});
      return [e.clientHeight, body.clientHeight, text.scrollHeight > text.clientHeight ? 1 : 0];
    })`);
  const [copy] = await sizes();
  assert.ok(copy && copy[0] === (copy[1] ?? 0) - 32, "the list's copy fills the card");
  assert.equal(copy?.[2], 1);
  await answers(
    issueDetail({
      closedBy: [],
      body: over,
      comments: [
        { ...comment, body: most },
        { ...comment, body: listBody },
      ],
    }),
  );
  await page.until(has(WHO));
  await frames(page);
  const drawn = await texts(PLAIN);
  assert.deepEqual(drawn, [over, listBody]);
  assert.equal(await count(page, `${BODY} strong`), 1, "the one at the bound is Markdown");
  assert.deepEqual(
    (await sizes()).map(([height]) => height),
    [320, 320],
  );
});

test("a reference opens the other card, and the arrows move through the list", async () => {
  await listed();
  await open();
  await requests(1);
  await answers(issueDetail({ closedBy: [{ number: 99, repository: "alice/demo", url: "" }] }));
  await page.until(has(REFS));
  await page.click(`${REFS} button`);
  await requests(2);
  assert.deepEqual(await texts(TITLE), ["#99"]);
  assert.equal(await count(page, POSITION), 0);
  assert.equal(await count(page, READ), 0);
  assert.equal(await count(page, NEXT("pull request")), 0);
  assert.equal(await count(page, `${CARD} [aria-label="Close the pull request"]`), 1);
  assert.deepEqual(await texts(BAR_BUTTON), ["Open on GitHub"]);
  assert.equal(
    await page.eval(`document.querySelector(${literal(CARD)}).contains(document.activeElement)`),
    true,
    "the reference that had the focus went: the card has it",
  );
  await page.press("Escape");
  await page.until(gone(CARD));

  await open();
  await requests(3);
  await answers(issueDetail({ body: "A line.\n\n".repeat(200) }));
  await page.until(has(WHO));
  await page.eval(`document.querySelector(${literal(BODY)}).scrollTop = 400`);
  await page.press("Right");
  await requests(4);
  assert.deepEqual(await texts(POSITION), ["2 of 2"]);
  assert.equal(
    await page.eval(`document.querySelector(${literal(BODY)}).scrollTop`),
    0,
    "the next issue starts at its top",
  );
  await page.press("Left");
  await page.until(has(WHO));
  assert.deepEqual(await texts(POSITION), ["1 of 2"]);
  assert.equal((await itemSends()).length, 4, "the issue read is not asked again");
});

test("the X closes the card and deletes the request that waits; another channel closes it too", async () => {
  await listed();
  await open();
  await requests(1);
  await page.mouse("down", 3, 400);
  await page.mouse("up", 3, 400);
  await frames(page);
  assert.equal(await count(page, CARD), 1, "a click on the scrim does nothing");
  const before = await deletions();
  await page.click(`${CARD} [aria-label="Close the issue"]`);
  await page.until(gone(CARD));
  assert.equal(await inert(), false);
  await answers(issueDetail());
  await waitFor("deleted", async () => (await deletions()) > before);
  assert.equal(await count(page, CARD), 0);

  await open();
  const other = hexOf(0x77, 32);
  await tell(page, linkEvents()({ is: "add", channel: other }));
  await page.set({ windowContent: { kind: "main", channel: other } });
  await page.emit("window:content-changed", undefined);
  await page.until(gone(CARD));
  await page.until(`!document.querySelector(".pd-window").inert`);
  await page.set({ windowContent: { kind: "main", channel: CHANNEL_ID } });
  await page.emit("window:content-changed", undefined);
  await page.until(has(".pd-block"));
  await frames(page);
  assert.equal(await count(page, CARD), 0, "closed, not only out of sight");
});

test("a refusal is the bot's words, a restart offers Read again, and an old bot says nothing", async () => {
  await listed();
  await open();
  await requests(1);
  await answers(undefined, {
    answer: { markdown: "gh could not read <b>this</b>.", panel: "github-item" },
  });
  await says(NOTE, "gh could not read <b>this</b>.");
  assert.equal(await count(page, `${NOTE} button`), 0);
  await page.press("Right");
  await requests(2);
  await answers(undefined, { answer: { markdown: "", panel: "github-item" }, kind: 6 });
  await says(NOTE, "Mini restarted before it answered. Read again.Read again");
  await page.click(`${NOTE} button`);
  await requests(3);
  await says(NOTE, "Waiting for Mini…");

  await listed(2, LIST, ["files", "github"]);
  await open();
  assert.equal(await count(page, NOTE), 0);
  assert.deepEqual(await texts(`${BODY} .pd-md`), ["It crashes."]);
  assert.equal((await itemSends()).length, 0);
  await page.press("Escape");
  await page.until(gone(CARD));
  await page.click('.pd-selector[aria-label="List"] button:nth-child(1)');
  await frames(page);
  assert.equal(await page.eval(`document.querySelector(${literal(ROW_TITLE)}).tagName`), "SPAN");
});

test("text from GitHub is text: no element, hidden code points as numbers, long ones inside the card", async () => {
  const long = "x".repeat(3000);
  const evil = "<img src=x onerror=alert(1)>";
  const hostile = `a‮b${evil}${long}`;
  await listed(1);
  await open();
  await requests(1);
  await answers(
    pullDetail({
      title: `${evil}‮ ${long}`,
      author: hostile,
      headRefName: hostile,
      milestone: hostile,
      assignees: [hostile],
      labels: Array.from({ length: 60 }, () => ({ name: hostile, color: "" })),
      checks: hostile,
      body: `${evil}\n\n${long}`,
      checkList: [{ name: hostile, workflow: hostile, state: "pass", url: "javascript:alert(1)" }],
      closes: [{ number: 1, repository: hostile, url: "javascript:alert(1)" }],
      files: [{ path: `dir/${hostile}/é name.ts`, added: 1, removed: 1 }],
      comments: [
        { author: hostile, body: evil, createdAt: "x", minimized: false, cut: false, url: "" },
      ],
    }),
  );
  await page.until(has(CHECK));
  await frames(page);
  assert.equal(await count(page, `${CARD} img`), 0);
  assert.ok((await texts(TITLE))[0]?.startsWith(`#18 ${evil}[U+202E] xxx`));
  assert.ok((await texts(WHO))[0]?.startsWith("a[U+202E]b<img"));
  assert.ok((await texts(`${CHECK} .pd-item-check-name`))[0]?.startsWith("a[U+202E]b<img"));
  assert.ok((await texts(`${CARD} .pd-item-files li`))[0]?.startsWith("dir/a[U+202E]b"));
  assert.ok((await texts(`${REFS} button`))[0]?.startsWith("a[U+202E]b"));
  assert.equal(await count(page, `${REFS} button:disabled`), 1, "a reference with no https page");
  assert.equal(await count(page, `${CHECK} button`), 0);
  const sizes = await page.eval<number[]>(`(() => {
    const body = document.querySelector(${literal(BODY)});
    const card = document.querySelector(${literal(CARD)});
    return [body.scrollWidth - body.clientWidth, card.scrollWidth - card.clientWidth,
      body.clientHeight,
      document.querySelector(${literal(TITLE)}).getBoundingClientRect().height];
  })()`);
  assert.deepEqual(sizes.slice(0, 2), [0, 0], "nothing is wider than the card");
  assert.ok((sizes[2] ?? 0) > 400, "sixty labels and a long title leave the body its room");
  assert.ok((sizes[3] ?? 999) <= 96);
});

test("the end of the pairing closes the card", async () => {
  await listed();
  await open();
  await page.emit("link:phase", { is: "unpaired" });
  await page.until(has(".pd-gate"));
  assert.equal(await count(page, CARD), 0);
  await page.emit("link:phase", { is: "paired" });
  await page.until(has(".pd-side"));
  await frames(page);
  assert.equal(await count(page, CARD), 0);
  assert.equal(await inert(), false);
});

/** Keeps the page's timers of the recheck's wait that are armed. */
const watchChecks = () =>
  page.eval(`(() => {
    const armed = new Set();
    const set = window.setTimeout.bind(window);
    const clear = window.clearTimeout.bind(window);
    window.setTimeout = (run, ms, ...rest) => {
      const id = set(run, ms, ...rest);
      if (ms === 15000) armed.add(id);
      return id;
    };
    window.clearTimeout = (id) => {
      armed.delete(id);
      clear(id);
    };
    window.__checks = armed;
  })()`);
const armed = () => page.eval<number>("window.__checks.size");

test("the wait of a pending check is armed with the card and goes with it, the channel and the pairing", async () => {
  const pending = pullDetail({
    checkList: [{ name: "build", workflow: "CI", state: "pending", url: "" }],
  });
  const shownPending = async () => {
    await listed(1);
    await watchChecks();
    await open();
    await requests(1);
    assert.equal(await armed(), 0, "nothing is pending before the answer");
    await answers(pending);
    await page.until(has(CHECK));
    await frames(page);
    assert.equal(await armed(), 1);
  };
  await shownPending();
  await page.press("Escape");
  await page.until(gone(CARD));
  assert.equal(await armed(), 0);

  await shownPending();
  const other = hexOf(0x77, 32);
  await tell(page, linkEvents()({ is: "add", channel: other }));
  await page.set({ windowContent: { kind: "main", channel: other } });
  await page.emit("window:content-changed", undefined);
  await page.until(gone(CARD));
  assert.equal(await armed(), 0);

  await shownPending();
  await page.emit("link:phase", { is: "unpaired" });
  await page.until(has(".pd-gate"));
  await frames(page);
  assert.equal(await armed(), 0);
});

/** Each row of the header's lines: its height, its children's tops, and which of them are cut short. */
const headerRows = () =>
  page.eval<{ height: number; tops: number[]; cut: boolean[] }[]>(`
    [...document.querySelectorAll(${literal(LINES)})].map((row) => ({
      height: row.getBoundingClientRect().height,
      tops: [...row.children].map((e) => Math.round(e.getBoundingClientRect().top)),
      cut: [...row.children].map((e) => e.scrollWidth > e.clientWidth),
    }))`);
/** How far the card and its header are wider than themselves, and the header's lines taller than their box. */
const outside = () =>
  page.eval<number[]>(`(() => {
    const card = document.querySelector(${literal(CARD)});
    const head = card.querySelector(".pd-github-card-head");
    const lines = head.querySelector(".pd-item-lines");
    return [card.scrollWidth - card.clientWidth, head.scrollWidth - head.clientWidth,
      lines.scrollWidth - lines.clientWidth, lines.scrollHeight - lines.clientHeight];
  })()`);
const oneRow = (rows: { height: number; tops: number[] }[]) =>
  rows.every(({ height, tops }) => height <= 24 && Math.max(...tops) - Math.min(...tops) < 8);

test("a label's pill in the list's copy of the header is tinted with its colour, the state's is not", async () => {
  const labels = [{ name: "bug", color: "d73a4a" }];
  await listed(2, { ...LIST, issues: [{ ...LIST.issues[0], labels }] });
  await open();
  assert.deepEqual(
    await page.eval(`[...document.querySelectorAll(${literal(PILLS)})]
      .filter((e) => e.classList.contains("pd-pill-label"))
      .map((e) => [e.textContent, e.style.getPropertyValue("--pd-label-color")])`),
    [["bug", "#d73a4a"]],
  );
});

test("a label stays a pill in its colour once the bot's answer fills the card", async () => {
  await listed();
  await open();
  await requests(1);
  await answers(
    issueDetail({
      labels: [
        { name: "bug", color: "d73a4a" },
        { name: "ui", color: "" },
      ],
    }),
  );
  await page.until(has(WHO));
  assert.deepEqual(
    await page.eval(`[...document.querySelectorAll(${literal(`${LINES}:nth-child(2) .pd-pill`)})]
      .map((e) => [e.textContent, e.className, e.style.getPropertyValue("--pd-label-color")])`),
    [
      ["bug", "pd-pill pd-pill-label", "#d73a4a"],
      ["ui", "pd-pill pd-pill-neutral", ""],
    ],
  );
});

test("the header's lines are one row each, cut short, and nothing leaves the card", async () => {
  await page.resize(900, 640);
  const labels = Array.from({ length: 40 }, (_, n) => ({
    name: `${n} ${"é ".repeat(40)}`,
    color: "",
  }));
  await listed(2, { ...LIST, issues: [{ ...LIST.issues[0], labels }] });
  await open();
  await requests(1);
  const copy = await headerRows();
  assert.equal(copy.length, 1);
  assert.ok(oneRow(copy), JSON.stringify(copy));
  assert.deepEqual(await outside(), [0, 0, 0, 0]);
  assert.equal(
    await page.style(LINES, "overflow-x"),
    "hidden",
    "what a row cannot hold is cut at its edge",
  );
  await answers(issueDetail({ labels, assignees: labels.map((one) => one.name) }));
  await page.until(has(WHO));
  await frames(page);
  const full = await headerRows();
  assert.equal(full.length, 3);
  assert.ok(oneRow(full), JSON.stringify(full));
  assert.deepEqual(full[1]?.cut, Array(40).fill(true), "the labels are cut short");
  assert.deepEqual(full[2]?.cut, [true], "the fields have a line of their own");
  assert.deepEqual(await outside(), [0, 0, 0, 0]);

  const pr = { ...LIST.prs[0], headRefName: `feature/${"long-".repeat(100)}` };
  await listed(1, { ...LIST, prs: [pr] });
  await open();
  const [row] = await headerRows();
  assert.deepEqual(row?.cut, [false, false, false, true], "the short pills keep their words");
  await page.resize(1400, 900);
});

test("a long path leaves a file's counts on one line", async () => {
  await page.resize(900, 640);
  await listed(1);
  await open();
  await requests(1);
  const path = `src/${"deep/".repeat(40)}file.ts`;
  await answers(pullDetail({ changedFiles: 1, files: [{ path, added: 1234, removed: 567 }] }));
  await page.until(has(`${CARD} .pd-item-files li`));
  await frames(page);
  const [row, added, removed] = await page.eval<number[]>(`
    [".pd-item-files > li", ".pd-item-added", ".pd-item-removed"].map(
      (one) => document.querySelector(one).getBoundingClientRect().height)`);
  assert.ok((row ?? 99) < 26 && added === row && removed === row, `${row} ${added} ${removed}`);
  await page.resize(1400, 900);
});

test("the note's sentence can be selected, and a long one stays in the card", async () => {
  await listed();
  await open();
  await requests(1);
  const words = `Run gh auth login on ${"x".repeat(600)}.`;
  await answers(undefined, { answer: { markdown: words, panel: "github-item" } });
  await says(NOTE, words);
  assert.equal(await page.style(`${NOTE} p`, "user-select"), "text");
  assert.equal(
    await page.eval(
      `(() => { const head = document.querySelector(".pd-github-card-head"); return head.scrollWidth - head.clientWidth; })()`,
    ),
    0,
  );
});

test("a muted line of the body keeps its space to the next block", async () => {
  const gaps = () =>
    page.eval<[string, number][]>(`
      [...document.querySelectorAll(${literal(`${BODY} > .pd-item-muted`)})].map((e) => [
        e.textContent,
        Math.round(e.nextElementSibling.getBoundingClientRect().top - e.getBoundingClientRect().bottom),
      ])`);
  const comment = { author: "bob", body: "Seen.", createdAt: "", minimized: false, cut: false };
  await listed();
  await open();
  await requests(1);
  const comments = [{ ...comment, url: "" }];
  await answers(issueDetail({ body: "", closedBy: [], earlier: 2, comments }));
  await page.until(has(WHO));
  await frames(page);
  assert.deepEqual(await gaps(), [
    ["No description.", 12],
    ["2 earlier comments not shown · Open on GitHub", 12],
  ]);
  await page.press("Right");
  await requests(2);
  await answers(issueDetail({ number: 8, closedBy: [], bodyCut: true, comments }));
  await page.until(has(WHO));
  await frames(page);
  assert.deepEqual(await gaps(), [["This text is cut.", 12]]);
});

test("the title of the next item starts at its top", async () => {
  const title = "A long title. ".repeat(200);
  await listed(2, { ...LIST, issues: LIST.issues.map((one) => ({ ...one, title })) });
  await open();
  const scrolled = () =>
    page.eval<number[]>(`(() => {
      const title = document.querySelector(${literal(TITLE)});
      return [title.scrollTop, title.scrollHeight > title.clientHeight ? 1 : 0];
    })()`);
  await page.eval(`document.querySelector(${literal(TITLE)}).scrollTop = 200`);
  assert.deepEqual(await scrolled(), [200, 1]);
  await page.press("Right");
  await page.until(`document.querySelector(${literal(POSITION)}).textContent === "2 of 2"`);
  assert.deepEqual(await scrolled(), [0, 1]);
});
