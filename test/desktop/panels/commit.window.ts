/**
 * The commit card in the app's own window (P8 plan 4; `GithubCommit.swift` and `GithubViewer.swift`), with the cases of
 * `GithubCommitWindowTests`: the card over the `inert` window, its keys, arrows and closings, the message, the people and the files with
 * their diffs, the words of each state, the link and hostile text. The rules are `commit.test.ts`'s. The list is the fixture the bot's code
 * writes. Synthetic content.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { ArgOf, DraftState, Json, Prefs } from "../../../desktop/host-interface.ts";
import { writeDraft } from "../../../desktop/link/writers.ts";
import type { MessageView } from "../../../src/protocol/index.ts";
import { CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { fileView, filled, hexOf, messageView } from "../reading/fixtures.ts";
import { linkEvents } from "../reading/sidebar-link.ts";
import { count } from "../rows/page.ts";
import { BOT } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { arrangement, calls, FIXTURES, frames, PREFS, paired, tell } from "../window/shell.ts";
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
const MESSAGE = `${CARD} .pd-commit-message`;
const MUTED = `${CARD} .pd-commit-muted`;
const FILE = `${CARD} .pd-commit-file > button`;
const SENTENCE = `${CARD} .pd-commit-sentence`;
const LINE = `${CARD} .pd-diff-line`;
const CLOSE = `${CARD} [aria-label="Close the commit"]`;
const PREVIOUS = `${CARD} [aria-label="Previous commit"]`;
const NEXT = `${CARD} [aria-label="Next commit"]`;
const POSITION = `${CARD} .pd-github-card-position`;
const BAR_BUTTON = `${CARD} .pd-viewer-bar button`;
const ROW_TITLE = ".pd-github-row .pd-github-title";
const PANELS_ID = hexOf(0x50, 32);

const DRAFT: DraftState = {
  text: "",
  markers: [],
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
  moveDraft: undefined,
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
const LIST = recorded("github") as { commits: { sha: string; subject: string }[] };
/** The bot's answer for the first commit of the list. */
const DETAIL = recorded("commit") as Record<string, unknown> & { sha: string };
const [FIRST, SECOND] = LIST.commits.map((one) => one.sha) as [string, string];

const file = (more: Record<string, unknown> = {}) => ({
  path: "src/a.ts",
  status: "M",
  added: 1,
  removed: 1,
  binary: false,
  hunks: "@@ -1 +1 @@\n-old\n+new",
  cut: false,
  ...more,
});
const detail = (sha: string, more: Record<string, unknown> = {}) => ({ ...DETAIL, sha, ...more });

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

const platform = {
  sha256: (data: Uint8Array) => new Uint8Array(createHash("sha256").update(data).digest()),
};

type Sent = Extract<ArgOf<"channels:send">["message"], { is: "prompt" }>;
const sends = async () =>
  ((await calls(page, "send")) as ArgOf<"channels:send">[]).map(({ message }) => message as Sent);
const commitSends = async () => (await sends()).filter((one) => one.panel === "commit");
const requests = (n: number) =>
  waitFor(`commit request ${n}`, async () => (await commitSends()).length >= n, 10_000);
const deletions = async () => (await calls(page, "deleteMessages")).length;

let position = 1000;
const nextName = () => ({ send: { is: "queued" as const, name: hexOf(named, 16) } });

/** The relay's echo of the last request, and the bot's `answer` to it. */
async function answers(
  blob: unknown,
  { answer = { markdown: "", panel: "commit" }, kind = 5 } = {},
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

/** The window with the GitHub panel shown on its Commits tab, the lists answered. */
async function listed(list: object = LIST, panels: string[] = SERVED) {
  named = 0x10;
  await page.load("index.html", { ...FIXTURES, ...ANSWERS, ...nextName() });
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
  await page.click('.pd-channel-header [aria-label="GitHub pull requests, issues and commits"]');
  await waitFor("the list's request", async () => (await sends()).length >= 1, 10_000);
  await answers(list, { answer: { markdown: "", panel: "github" } });
  await page.until(has(".pd-github-row"));
  await page.click('.pd-selector[aria-label="List"] button:nth-child(3)');
  await frames(page);
}

/** Clicks the `n`th commit's title (the first is 1) and waits for its card. */
async function open(n = 1) {
  await page.click(`.pd-github-rows li:nth-child(${n}) .pd-github-title`);
  await page.until(has(CARD));
  await frames(page);
}

test("a commit's title opens its card over the inert window, drawn from the list until the bot answers", async () => {
  await listed();
  assert.equal(await page.eval(`document.querySelector(${literal(ROW_TITLE)}).tagName`), "BUTTON");
  await open();
  await requests(1);
  assert.deepEqual(await texts(TITLE), ["b.txt"]);
  assert.match(
    (await texts(`${CARD} .pd-github-card-line`))[0] ?? "",
    new RegExp(`^${FIRST.slice(0, 7)}alice · .+2026.+$`),
  );
  await says(MUTED, "Waiting for Mini…");
  assert.deepEqual(await texts(POSITION), ["1 of 2"]);
  assert.equal(await count(page, PREVIOUS), 0, "none before the first");
  assert.equal(await count(page, NEXT), 1);
  assert.equal(await inert(), true);
  assert.equal(
    await page.eval(`document.activeElement === document.querySelector(${literal(CARD)})`),
    true,
  );
  const [request] = await commitSends();
  assert.deepEqual([request?.text, request?.sha], ["/commit", FIRST]);
  // The card stands under the title bar's strip and inside the window.
  const box = await page.eval<number[]>(`(() => {
    const r = document.querySelector(${literal(CARD)}).getBoundingClientRect();
    return [r.left, r.top, innerWidth - r.right, innerHeight - r.bottom];
  })()`);
  assert.deepEqual(box, [8, 32, 8, 8]);
});

test("the answer draws the message, the people and the one file open, and the request is deleted", async () => {
  await listed();
  await open();
  await requests(1);
  const before = await deletions();
  await answers(DETAIL);
  await page.until(has(MESSAGE));
  assert.deepEqual(await texts(MESSAGE), ["b.txt"]);
  assert.deepEqual(await texts(`${CARD} .pd-commit-people dt`), ["Author", "Hash", "Parents"]);
  const people = await texts(`${CARD} .pd-commit-people dd`);
  assert.match(people[0] ?? "", /^alice · .+2026/);
  assert.deepEqual(people.slice(1), [FIRST, SECOND.slice(0, 7)]);
  assert.deepEqual(await texts(`${CARD} .pd-commit-summary`), ["1 file changed, +1 -0"]);
  assert.deepEqual(await texts(FILE), ["b.txt+1-0"]);
  assert.equal(
    await page.eval(`document.querySelector(${literal(FILE)}).getAttribute("aria-expanded")`),
    "true",
  );
  assert.deepEqual(await texts(LINE), ["@@ -0,0 +1 @@\n", "+x"]);
  assert.equal(await page.style(FILE, "cursor"), "pointer");
  assert.equal(await count(page, `${CARD} .pd-diff-added`), 1);
  assert.equal(await count(page, MUTED), 0);
  await waitFor("the request is deleted", async () => (await deletions()) > before);
});

test("a commit of several files starts folded, and each fold holds its diff or its sentence", async () => {
  await listed();
  await open();
  await requests(1);
  await answers(
    detail(FIRST, {
      parents: [SECOND, FIRST],
      committer: "carol",
      message: "Merge\n\nTwo lines.",
      messageCut: true,
      filesCut: true,
      files: [
        file({ cut: true }),
        file({ path: "img.png", status: "A", binary: true, hunks: "" }),
        file({ path: "big.txt", hunks: null }),
        file({ path: "empty", status: "A", added: 0, removed: 0, hunks: "" }),
        file({ path: "new name", oldPath: "old name", status: "R", hunks: "" }),
      ],
    }),
  );
  await page.until(has(MESSAGE));
  assert.deepEqual(await texts(`${CARD} .pd-commit-people dt`), [
    "Author",
    "Committer",
    "Hash",
    "Parents",
  ]);
  assert.deepEqual(await texts(MUTED), [
    "This message is cut.",
    "Changes against the first parent.",
    "Showing the first 5 files.",
  ]);
  assert.deepEqual(await texts(`${CARD} .pd-commit-summary`), ["5+ files changed"]);
  assert.deepEqual(await texts(FILE), [
    "src/a.ts+1-1",
    "img.png",
    "big.txt+1-1",
    "empty+0-0",
    "old name -> new name+1-1",
  ]);
  assert.equal(await count(page, LINE), 0, "all folded");
  for (let n = 1; n <= 5; n++) await page.click(`${CARD} li:nth-child(${n}) > button`);
  await frames(page);
  assert.deepEqual(await texts(SENTENCE), [
    "This file's diff is cut.",
    "Binary file, not shown.",
    "Not shown: the diff is over 512 KiB.",
    "Empty file.",
    "No text changes (a rename or a mode change).",
  ]);
  assert.equal(await count(page, LINE), 3);
  await page.click(`${CARD} li:nth-child(1) > button`);
  await frames(page);
  assert.equal(await count(page, LINE), 0);
});

test("the arrows and the keys move through the list's commits; a commit read is shown at once", async () => {
  await listed();
  await open();
  await requests(1);
  await answers(DETAIL);
  await page.until(has(MESSAGE));
  await page.press("Left");
  await frames(page);
  assert.deepEqual(await texts(POSITION), ["1 of 2"], "Left on the first stays");
  await page.press("Right");
  await requests(2);
  assert.deepEqual(await texts(POSITION), ["2 of 2"]);
  assert.deepEqual(await texts(TITLE), ["a.txt"]);
  assert.equal((await commitSends())[1]?.sha, SECOND);
  assert.equal(await count(page, NEXT), 0, "none after the last");
  await page.press("Right");
  await page.click(PREVIOUS);
  await page.until(has(MESSAGE));
  assert.deepEqual(await texts(POSITION), ["1 of 2"]);
  await frames(page);
  assert.equal((await commitSends()).length, 2, "the commit read is not asked again");
  assert.equal(
    await page.eval(`document.querySelector(${literal(CARD)}).contains(document.activeElement)`),
    true,
    "the arrow that had the focus went: the card has it",
  );
  await page.press("Escape");
  await page.until(gone(CARD));
  assert.equal(await inert(), false);
  assert.equal(await count(page, ".pd-github-row"), 2, "the panel is under it, as it was");
});

test("the X closes the card and deletes the request that waits; a click on the scrim does nothing", async () => {
  await listed();
  await open();
  await requests(1);
  // The scrim shows in the card's inset, at the window's left edge.
  await page.mouse("down", 3, 400);
  await page.mouse("up", 3, 400);
  await frames(page);
  assert.equal(await count(page, CARD), 1);
  const before = await deletions();
  await page.click(CLOSE);
  await page.until(gone(CARD));
  await answers(DETAIL);
  await waitFor("deleted", async () => (await deletions()) > before);
  assert.equal(await count(page, CARD), 0);
});

test("Open on GitHub asks before it opens, and Escape is the question's first", async () => {
  await listed();
  await open();
  assert.deepEqual(await texts(BAR_BUTTON), ["Open on GitHub"]);
  await page.click(BAR_BUTTON);
  await page.until(has("dialog[open]"));
  assert.match(
    (await texts("dialog[open]"))[0] ?? "",
    new RegExp(`https://github\\.com/alice/demo/commit/${FIRST}`),
  );
  await page.press("Escape");
  await page.until(gone("dialog[open]"));
  assert.equal(await count(page, CARD), 1);
  assert.deepEqual(await calls(page, "openLink"), []);
  assert.equal(
    await page.eval(`document.querySelector(${literal(CARD)}).innerHTML.includes("github.com")`),
    false,
    "the address stands in no attribute",
  );
});

test("a repository the page cannot be built for draws no button", async () => {
  await listed({ ...LIST, repository: "alice/.." });
  await open();
  assert.equal(await count(page, BAR_BUTTON), 0);
});

test("a bot's refusal is shown in its words; a restart offers Read again", async () => {
  await listed();
  await open();
  await requests(1);
  await answers(undefined, {
    answer: { markdown: "git could not find <b>this</b> commit.", panel: "commit" },
  });
  await says(MUTED, "git could not find <b>this</b> commit.");
  assert.equal(await count(page, `${BODY} button`), 0);
  await page.press("Right");
  await requests(2);
  await answers(undefined, { answer: { markdown: "", panel: "commit" }, kind: 6 });
  await says(MUTED, "Mini restarted before it answered. Read again.");
  assert.deepEqual(await texts(`${BODY} button`), ["Read again"]);
  await page.click(`${BODY} button`);
  await requests(3);
  await says(MUTED, "Waiting for Mini…");
});

test("a bot too old gets the update line, and the list's fields stay", async () => {
  await listed(LIST, ["files", "github"]);
  await open();
  await says(MUTED, "Update the bot to read a commit here.");
  assert.deepEqual(await texts(TITLE), ["b.txt"]);
  assert.equal((await commitSends()).length, 0);
});

test("the setting turned off leaves the card, and a move says the panel is off", async () => {
  await listed();
  await open();
  await requests(1);
  await answers(DETAIL);
  await page.until(has(MESSAGE));
  await page.emit("prefs:changed", { ...PREFS, githubPanel: false });
  await frames(page);
  assert.equal(await count(page, MESSAGE), 1, "what was read stays");
  await page.press("Right");
  await says(MUTED, "The GitHub panel is turned off in Settings. Turn it on to read a commit.");
  assert.equal(await count(page, `${BODY} button`), 0);
  assert.equal((await commitSends()).length, 1);
  await page.emit("prefs:changed", PREFS);
  await says(MUTED, "The request could not be sent. Read again.");
  assert.deepEqual(await texts(`${BODY} button`), ["Read again"]);
});

test("another channel closes the card", async () => {
  await listed();
  await open();
  const other = hexOf(0x77, 32);
  await tell(page, linkEvents()({ is: "add", channel: other }));
  await frames(page);
  assert.equal(await count(page, CARD), 1, "the card stays while the channel does");
  await page.set({ windowContent: { kind: "main", channel: other } });
  await page.emit("window:content-changed", undefined);
  await page.until(gone(CARD));
  await page.until(`!document.querySelector(".pd-window").inert`);
  // Closed, not only out of sight: back on its channel there is no card.
  await page.set({ windowContent: { kind: "main", channel: CHANNEL_ID } });
  await page.emit("window:content-changed", undefined);
  await page.until(has(".pd-block"));
  await frames(page);
  assert.equal(await count(page, CARD), 0);
});

test("the end of the pairing closes the card, and the next pairing has none", async () => {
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

test("text from git is text: no element, hidden code points as numbers, long ones inside the card", async () => {
  const long = "x".repeat(3000);
  const evil = "<img src=x onerror=alert(1)>";
  await listed({
    ...LIST,
    commits: [{ ...LIST.commits[0], author: `a‮b`, subject: `${evil}‮ ${long}` }],
  });
  await open();
  await requests(1);
  await answers(
    detail(FIRST, {
      author: `A​da`,
      committer: evil,
      message: `${evil}‮\n${long}`,
      files: [file({ path: `dir/‮${evil}${long}/é name.ts`, hunks: `+${evil}‮​${long}` })],
    }),
  );
  await page.until(has(MESSAGE));
  await frames(page);
  assert.equal(await count(page, `${CARD} img`), 0);
  assert.ok((await texts(TITLE))[0]?.startsWith(`${evil}[U+202E] xxx`));
  assert.ok((await texts(MESSAGE))[0]?.startsWith(`${evil}[U+202E]\nxxx`));
  assert.match((await texts(`${CARD} .pd-commit-people dd`))[0] ?? "", /^A\[U\+200B\]da · /);
  assert.ok((await texts(LINE))[0]?.startsWith(`+${evil}[U+202E][U+200B]xxx`));
  const label = await page.eval<string>(
    `document.querySelector(${literal(FILE)}).getAttribute("aria-label")`,
  );
  assert.ok(label.startsWith(`dir/[U+202E]${evil}xxx`));
  const wide = await page.eval<number[]>(`(() => {
    const body = document.querySelector(${literal(BODY)});
    const card = document.querySelector(${literal(CARD)});
    return [body.scrollWidth - body.clientWidth, card.scrollWidth - card.clientWidth,
      document.querySelector(${literal(TITLE)}).getBoundingClientRect().height];
  })()`);
  assert.deepEqual(wide.slice(0, 2), [0, 0], "nothing is wider than the card");
  assert.ok((wide[2] ?? 999) <= 96, "a very long subject leaves the body its room");
});

test("with no channel on screen there is no card, and the window takes clicks", async () => {
  await page.load("index.html", { ...FIXTURES, ...ANSWERS, ...nextName() });
  await page.until("document.querySelector('#root > *') !== null");
  await paired(page);
  await tell(page, linkEvents()({ is: "startEnded" }), { is: "loaded" });
  await page.until(has(".pd-empty"));
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await frames(page);
  assert.equal(await count(page, CARD), 0);
  assert.equal(await inert(), false);
});
