/**
 * A thread's Git view (code host design 6.1) in the app's own window on its `index.html`: the icon in the thread's head with its dot
 * and account, the view in the conversation's place, the ways back and what each leaves as it was, the marks of reading and what a
 * press on a row opens in the main window's column and beside a file. A thread's own window is `thread-page.window.ts`'s, the rules
 * are `git.test.ts`'s. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { ArgOf, DraftState, Prefs, Reading } from "../../../app/host-interface.ts";
import { fromHex } from "../../../app/pages/shared/reading/ids.ts";
import type { WorkDone } from "../../../src/protocol/work-done.ts";
import { BOT_ID, CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { fileView, hexOf } from "../reading/fixtures.ts";
import { count } from "../rows/page.ts";
import { ALICE, BOT, keyOf, type Ref, task } from "../rows/session.ts";
import { contrast, LEAST_CONTRAST, readChip, THEMES } from "../window/chip-colours.ts";
import { computed } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import {
  arrangement,
  calls,
  frames,
  open,
  openedOn,
  PREFS,
  paired,
  tell,
} from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";
import { PANELS, type Sent } from "./agent-exchange.ts";

let page: Page;
before(async () => {
  page = await openPage();
  await page.resize(1440, 900);
});
after(() => page.close());

const PANEL = "#pd-panel";
const HEAD = `${PANEL} .pd-thread-head`;
const ICON = `${HEAD} [data-view="git"]`;
const FILES = `${HEAD} [data-view="files"]`;
const DOT = `${ICON} .pd-dot`;
const VIEW = `${PANEL} .pd-git`;
const ROWS = `${PANEL} .pd-thread-rows`;
const THREAD_LIST = `${PANEL} .pd-list:has(> .pd-list-rows > .pd-thread-rows)`;
const COMPOSER = `${PANEL} .pd-composer`;
const BESIDE = ".pd-viewer-thread";
const QUESTION = "dialog[open]";
const CARD = ".pd-github-card";

const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
const gone = (selector: string) => `document.querySelector(${literal(selector)}) === null`;
const block = (ref: Ref) => `.pd-block[data-message="${keyOf(ref)}"]`;
const texts = (selector: string) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(selector)})].map((e) => e.textContent)`,
  );
const attribute = (selector: string, name: string) =>
  page.eval<string | null>(
    `document.querySelector(${literal(selector)})?.getAttribute(${literal(name)}) ?? null`,
  );
const pressed = () => attribute(ICON, "aria-pressed");
/** The row of the view whose text holds `words`. */
const row = (words: string, within = VIEW) =>
  `[...document.querySelectorAll(${literal(`${within} .pd-git-row`)})].find((e) => e.textContent.includes(${literal(words)}))`;
const press = (words: string, within = VIEW) => page.eval(`void ${row(words, within)}.click()`);
const isButton = (words: string, within = VIEW) =>
  page.eval<boolean>(`${row(words, within)}.tagName === "BUTTON"`);

const DRAFT: DraftState = { text: "", files: [], generation: 1, entries: [], window: false };
const ANSWERS: Fixtures = {
  prefs: { ...PREFS, read: { floor: 0, marks: {} } } satisfies Prefs,
  draft: DRAFT,
  setDraft: { kept: true, generation: 1 },
  sendDraft: { is: "sent", entry: "e1", generation: 2 },
  settled: undefined,
  aloneIn: true,
  deleteMessages: { is: "queued", name: hexOf(0xee, 16) },
  fetchFile: { is: "gone" },
  openLink: undefined,
};

const HUB = { name: "GitHub", change: "pull request", sign: "#" };
const DONE: WorkDone = {
  commits: 2,
  items: 2,
  issues: 1,
  repositories: [
    {
      name: "example/shop",
      host: HUB,
      panel: true,
      subfolder: "shop",
      items: [
        {
          kind: "change",
          number: 42,
          did: ["opened"],
          state: "open",
          own: true,
          title: "Retry a failed payment",
          url: "https://github.com/example/shop/pull/42",
          checks: { failing: 0, pending: 2, passed: 3, all: 5 },
        },
        {
          kind: "issue",
          number: 31,
          did: ["commented"],
          state: "open",
          title: "Payments fail on a slow network",
          url: "https://github.com/example/shop/issues/31",
        },
      ],
      commits: [
        {
          sha: "b81f0c2".padEnd(40, "0"),
          subject: "Add a retry",
          branch: "fix/retry",
          time: Date.parse("2026-12-20T14:02:00Z"),
        },
        {
          sha: "3e6d9a7".padEnd(40, "0"),
          subject: "Test the retry",
          branch: "fix/retry",
          time: Date.parse("2026-12-20T14:09:00Z"),
        },
      ],
    },
  ],
};
/** As `DONE`, of a repository the channel's panel does not serve. */
const ELSEWHERE: WorkDone = {
  ...DONE,
  repositories: DONE.repositories.map(
    ({ panel: _panel, subfolder: _subfolder, ...other }) => other,
  ),
};

/** The name byte a field message's `re` names: no message of the talk has it. */
const FIELD_NAME = 0xf0;
/** The bot's `work` field of the talk's thread. */
function work(talk: Talk, done: WorkDone): void {
  talk.put(
    11,
    BOT,
    { done },
    {
      inThread: true,
      re: [BOT, FIELD_NAME],
      field: { slot: "work", senderKind: "bot" },
    },
  );
}

const SERVED = ["agent", "files", "github", "commit", "github-item"];
const profile: Reading = {
  is: "profile",
  value: {
    do: "profile",
    bot: fromHex(BOT_ID),
    profile: { name: "alpha", panels: SERVED },
  } as never,
};

/** The window, paired and uncovered, with the talk's channel on screen and the thread of `root` open. */
async function viewed(talk: Talk, root: Ref = talk.prompt) {
  await open(page, {
    ...openedOn(CHANNEL_ID),
    ...ANSWERS,
    send: { is: "queued", name: hexOf(0x40, 16) },
  });
  await paired(page);
  await tell(
    page,
    { is: "loaded" },
    arrangement([], { panels: PANELS }),
    profile,
    delivered(talk),
    { is: "unreached" },
  );
  await page.until(has(".pd-block"));
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await page.click(`${block(root)} .pd-summary`);
  await page.until(has(ICON));
  await frames(page);
}

/** A thread with what `done` says, open in the column. */
async function threadWith(done: WorkDone | undefined, more: (talk: Talk) => void = () => {}) {
  const talk = new Talk();
  talk.answer("Done.");
  more(talk);
  if (done) work(talk, done);
  await viewed(talk);
  return talk;
}

/** Presses the Git icon and waits for the view. */
async function shows() {
  await page.click(ICON);
  await page.until(has(VIEW));
  await frames(page);
}

/** Delivers what `more` adds to the talk. */
async function arrives(talk: Talk, more: () => void) {
  const from = talk.views.length;
  more();
  await tell(page, delivered(talk, from));
  await frames(page);
}

const sends = async () =>
  ((await calls(page, "send")) as ArgOf<"channels:send">[]).map(({ message }) => message as Sent);

test("every thread's head has the Git icon after Files, and the view of a thread with nothing recorded says so", async () => {
  await threadWith(undefined);
  assert.deepEqual(
    await page.eval(
      `[...document.querySelectorAll(${literal(`${HEAD} [data-view]`)})].map((e) => e.dataset.view).filter((view) => view !== "github")`,
    ),
    ["files", "git"],
  );
  assert.equal(await attribute(ICON, "aria-label"), "Git: nothing recorded");
  assert.equal(await attribute(ICON, "title"), "Git: nothing recorded");
  assert.equal(await pressed(), "false");
  assert.equal(await count(page, DOT), 0);
  await shows();
  assert.equal(await pressed(), "true");
  assert.equal(await page.text(VIEW), "Nothing is recorded for this thread yet.");
  assert.equal(await page.style(THREAD_LIST, "visibility"), "hidden");
  assert.equal(await count(page, COMPOSER), 1);
  await page.click(ICON);
  await page.until(gone(VIEW));
  assert.equal(await pressed(), "false");
  assert.equal(await page.style(THREAD_LIST, "visibility"), "visible");
});

test("the view shows what the thread did and follows it, and the conversation is as it was after it", async () => {
  const talk = await threadWith(DONE, (t) => {
    for (let n = 0; n < 30; n++) t.text(`line ${n}`);
  });
  await page.until(has(DOT));
  assert.equal(await attribute(ICON, "data-checks"), "running");
  // The icon's name says the account: the dot is no name of its own.
  assert.equal(await attribute(DOT, "aria-label"), null);
  assert.equal(
    await page.style(DOT, "background-color"),
    await computed(page, "color", "var(--color-agent)"),
  );
  assert.equal(
    await attribute(ICON, "aria-label"),
    "Git: 2 commits, not pushed · pull request #42 checks running · 1 issue",
  );
  const scrolled = () => page.eval<number>(`document.querySelector("${THREAD_LIST}").scrollTop`);
  await page.eval(`void (document.querySelector("${THREAD_LIST}").scrollTop = 100)`);
  await frames(page);
  const before = await scrolled();
  await shows();
  assert.deepEqual(await texts(`${VIEW} h3`), [
    "Pull requests",
    "Issues",
    "Commits on fix/retry, not pushed",
  ]);
  assert.deepEqual(await texts(`${VIEW} .pd-git-number`), ["#42", "#31", "3e6d9a7", "b81f0c2"]);
  assert.deepEqual(await texts(`${VIEW} .pd-git-title`), [
    "Retry a failed payment",
    "Payments fail on a slow network",
    "Test the retry",
    "Add a retry",
  ]);
  assert.deepEqual(await texts(`${VIEW} .pd-pill`), ["Checks pending 3/5"]);

  const [shop] = DONE.repositories;
  assert.ok(shop);
  await arrives(talk, () =>
    work(talk, {
      ...DONE,
      repositories: [
        {
          ...shop,
          items: shop.items.map((item) =>
            item.kind === "change"
              ? { ...item, checks: { failing: 1, pending: 0, passed: 4, all: 5 } }
              : item,
          ),
        },
      ],
    }),
  );
  await page.until(`document.querySelector(${literal(ICON)}).dataset.checks === "bad"`);
  assert.equal(
    await page.style(DOT, "background-color"),
    await computed(page, "color", "var(--color-del-text)"),
  );
  assert.deepEqual(await texts(`${VIEW} .pd-pill`), ["1 check failing"]);

  await page.click(ICON);
  await page.until(gone(VIEW));
  await frames(page);
  assert.ok(Math.abs((await scrolled()) - before) <= 1, `${await scrolled()} is not ${before}`);
});

test("Escape goes back wherever the focus is in the panel, also after a click on blank space, and the column stays", async () => {
  await threadWith(DONE, (t) => t.say("title", "Retry a failed payment"));
  const back = async (from: string) => {
    await page.press("Escape");
    await page.until(gone(VIEW));
    assert.equal(await count(page, HEAD), 1, `the column stays, from ${from}`);
  };
  await shows();
  await back("the icon");
  await shows();
  await page.click(`${VIEW} h3`);
  await back("a heading of the view");
  await shows();
  await page.eval(`void document.querySelector("${VIEW}").scrollTo(0, 0)`);
  await page.click(`${HEAD} h2`);
  await back("the title in the head");
  await shows();
  await page.eval(`void document.querySelector("${COMPOSER} [role='textbox']").focus()`);
  await back("the composer");
  // With no view, Escape closes the column as before.
  await page.click(`${HEAD} h2`);
  await page.press("Escape");
  await page.until(gone(HEAD));
});

test("over Files and over an agent the icon shows the view in their place, and Files and the search go back", async () => {
  const line = { task: true, status: "complete", kind: "agent", agent: "Check", run: "s/agent" };
  let launched: Ref | undefined;
  await threadWith(DONE, (t) => {
    launched = t.line("Check the docs", line);
  });
  assert.ok(launched);

  await page.click(FILES);
  await page.until(has(`${PANEL} [data-side="files"]`));
  await page.click(ICON);
  await page.until(has(VIEW));
  await page.until(gone(`${PANEL} [data-side="files"]`));
  assert.equal(await pressed(), "true");

  await page.click(FILES);
  await page.until(has(`${PANEL} [data-side="files"]`));
  assert.equal(await pressed(), "false");
  await page.click(FILES);
  await page.until(gone(`${PANEL} [data-side="files"]`));
  assert.equal(await count(page, VIEW), 0, "a second press on Files goes to the conversation");

  await page.click(`${ROWS} [data-line="${keyOf(launched)}"] button`);
  await page.until(has(`${PANEL} .pd-agent-body`));
  await shows();
  assert.equal(await count(page, `${PANEL} .pd-agent-body, ${PANEL} .pd-agent-title`), 0);

  await page.click(`${PANEL} [aria-label="Search in this thread"]`);
  await page.until(gone(VIEW));
  await page.until(has(`${PANEL} .pd-search-field`));
  await shows();
  assert.equal(await count(page, `${PANEL} .pd-search-field`), 0, "the icon closes the search");
});

test("opening the thread on its row and a send go back to the conversation", async () => {
  const talk = await threadWith(DONE);
  await shows();
  await page.click(`${block(talk.prompt)} .pd-summary`);
  await page.until(gone(VIEW));

  await shows();
  await page.click(`${COMPOSER} [role='textbox']`);
  await page.type("and the rest?");
  await page.press("Enter");
  await waitFor("the send", async () => (await calls(page, "sendDraft")).length === 1);
  // As the main process tells it: the message is on its way. The composer's own window would tell the same.
  const [sent] = (await calls(page, "sendDraft")) as ArgOf<"composer:send">[];
  assert.ok(sent);
  const { place } = sent;
  const entry = {
    id: "e1",
    text: "and the rest?",
    label: BOT_ID,
    phase: "queued" as const,
    name: hexOf(9, 16),
  };
  await page.emit("composer:changed", {
    place,
    state: { ...DRAFT, generation: 2, entries: [entry] },
  });
  await page.until(gone(VIEW));
});

test("a task picked in the activity row goes back to the conversation, where its step is", async () => {
  await threadWith(DONE, (t) => t.line("Run: make test", { task: true, status: "in_progress" }));
  await shows();
  await page.click(`${PANEL} .pd-activity-open`);
  await page.until(`document.querySelector("${PANEL} .pd-tasks").matches(":popover-open")`);
  await page.eval(`void document.querySelector("${PANEL} .pd-tasks button").click()`);
  await page.until(gone(VIEW));
  assert.equal(await page.style(THREAD_LIST, "visibility"), "visible");
});

test("while the view shows, a reply is not read", async () => {
  const talk = await threadWith(DONE);
  const SUMMARY = `${block(talk.prompt)} .pd-summary .pd-dot:not([data-waiting])`;
  await shows();
  await arrives(talk, () => {
    const more = talk.put(2, ALICE, { text: "and?" }, { inThread: true, to: BOT });
    talk.put(5, BOT, { markdown: "Done too." }, { re: more, inThread: true });
  });
  await page.until(has(SUMMARY));
  for (let n = 0; n < 5; n++) await frames(page);
  assert.equal(await count(page, SUMMARY), 1);
  await page.click(ICON);
  await page.until(gone(SUMMARY));
});

test("in the column a row of a repository the panel serves opens its card alone, asked with the subfolder", async () => {
  await threadWith(DONE);
  await shows();
  await press("#42");
  await page.until(has(CARD));
  await waitFor("the item's request", async () => (await sends()).length === 1);
  const [item] = await sends();
  assert.deepEqual(
    [item?.text, item?.item, item?.number, item?.about?.repository, item?.channel],
    ["/github-item", "pull", 42, "shop", PANELS],
  );
  assert.equal(await count(page, `${CARD} .pd-github-card-position`), 0, "no list around it");
  await page.press("Escape");
  await page.until(gone(CARD));
  assert.equal(await count(page, VIEW), 1, "the view stays under its card");

  await press("b81f0c2");
  await page.until(has(CARD));
  await waitFor("the commit's request", async () => (await sends()).length === 2);
  const commit = (await sends())[1];
  assert.deepEqual(
    [commit?.text, commit?.sha, commit?.about?.repository],
    ["/commit", "b81f0c2".padEnd(40, "0"), "shop"],
  );
  assert.equal(await count(page, `${CARD} .pd-github-card-position`), 0);
  assert.equal(await page.text(`${CARD} h2`), "Add a retry");
  await page.press("Escape");
  await page.until(gone(CARD));
  assert.deepEqual(await calls(page, "openLink"), []);
});

test("with the GitHub panel turned off, a row's card says so and asks nothing", async () => {
  await threadWith(DONE);
  await shows();
  await page.emit("prefs:changed", { ...PREFS, read: { floor: 0, marks: {} }, githubPanel: false });
  await press("#42");
  await page.until(has(CARD));
  assert.match((await page.text(CARD)) ?? "", /The GitHub panel is turned off in Settings/);
  await frames(page);
  assert.deepEqual(await sends(), []);
});

test("an item of another repository asks to open its page, and its commit is text", async () => {
  await threadWith(ELSEWHERE);
  await shows();
  assert.equal(await isButton("b81f0c2"), false);
  await press("#31");
  await page.until(has(QUESTION));
  assert.match((await page.text(QUESTION)) ?? "", /github\.com\/example\/shop\/issues\/31/);
  await page.eval(
    `void [...document.querySelectorAll("${QUESTION} button")].find((b) => b.textContent === "Open").click()`,
  );
  await waitFor("the page", async () => (await calls(page, "openLink")).length === 1);
  assert.deepEqual(await calls(page, "openLink"), [
    { url: "https://github.com/example/shop/issues/31" },
  ]);
  assert.equal(await count(page, CARD), 0);
  assert.equal(await count(page, VIEW), 1);
});

test("beside a file the thread has the icon and the view, where a row opens no card and Escape keeps the file", async () => {
  const talk = new Talk();
  const prompt = talk.put(
    2,
    ALICE,
    { text: "read it" },
    { to: BOT, files: [fileView(8, "a.txt", "text/plain", 12)] },
  );
  talk.put(3, BOT, {}, { re: prompt });
  talk.put(1, BOT, { say: "task", task: task("Bash: ls") }, { re: prompt, thread: prompt });
  talk.put(
    11,
    BOT,
    { done: DONE },
    {
      thread: prompt,
      re: [BOT, FIELD_NAME],
      field: { slot: "work", senderKind: "bot" },
    },
  );
  await viewed(talk, prompt);
  await page.click(`${block(prompt)} button.pd-file-card`);
  await page.until(has(`${BESIDE} [data-view="git"]`));
  await page.click(`${BESIDE} [data-view="git"]`);
  await page.until(has(`${BESIDE} .pd-git`));
  assert.equal(await isButton("b81f0c2", `${BESIDE} .pd-git`), false);
  await press("#42", `${BESIDE} .pd-git`);
  await page.until(has(QUESTION));
  await page.press("Escape");
  await page.until(gone(QUESTION));
  await page.press("Escape");
  await page.until(gone(`${BESIDE} .pd-git`));
  assert.equal(await count(page, BESIDE), 1, "the file stays");
  assert.deepEqual(await sends(), []);
});

test("a card closed gives the focus back to the row that opened it, so Escape still leaves the view", async () => {
  await threadWith(DONE);
  await shows();
  const back = async (words: string) => {
    await page.until(gone(CARD));
    await page.until(`document.activeElement === ${row(words)}`);
  };
  // By the pointer, closed by Escape.
  await page.click(`${VIEW} button.pd-git-row`);
  await page.until(has(CARD));
  await page.press("Escape");
  await back("#42");
  // By the keys, closed by its button.
  await page.eval(`void ${row("b81f0c2")}.focus()`);
  await page.keys((["keyDown", "char", "keyUp"] as const).map((type) => ({ type, keyCode: "\r" })));
  await page.until(has(CARD));
  await page.click(`${CARD} [aria-label="Close the commit"]`);
  await back("b81f0c2");
  await page.press("Escape");
  await page.until(gone(VIEW));
  assert.equal(await count(page, HEAD), 1, "the column stays");
});

test("a merged request's pill is purple and reads at least 4.5 to 1 in both themes", async () => {
  const [shop] = DONE.repositories;
  assert.ok(shop);
  const items = shop.items.map((item) =>
    item.kind === "change" ? { ...item, state: "merged" } : item,
  );
  await threadWith({ ...DONE, repositories: [{ ...shop, items }] });
  await shows();
  const pill = `${VIEW} .pd-pill`;
  for (const theme of THEMES) {
    await page.eval(`void (document.documentElement.dataset.theme = ${literal(theme)})`);
    await frames(page);
    const { text, ground } = await readChip(page, pill);
    const ratio = contrast(text, ground);
    assert.ok(ratio >= LEAST_CONTRAST, `${theme}: ${ratio.toFixed(2)}:1`);
    const [red, green, blue] = text;
    assert.ok(red > green && blue > green, `${theme}: not purple, ${text}`);
  }
});

test("in a narrow column the pills go under a title, which stays readable", async (t) => {
  await page.resize(942, 700);
  t.after(async () => {
    await page.resize(1440, 900);
  });
  const [shop] = DONE.repositories;
  assert.ok(shop);
  const items = shop.items.map((item) =>
    item.kind === "change" ? { ...item, review: "CHANGES_REQUESTED" } : item,
  );
  await threadWith({ ...DONE, repositories: [{ ...shop, items }] });
  await shows();
  const drawn = await page.eval<{ title: number; inside: boolean }>(`(() => {
    const row = ${row("#42")};
    const side = row.querySelector(".pd-git-side").getBoundingClientRect();
    return {
      title: row.querySelector(".pd-git-title").getBoundingClientRect().width,
      inside: side.right <= row.getBoundingClientRect().right + 1,
    };
  })()`);
  assert.ok(drawn.title >= 100, `the title is ${drawn.title} px wide`);
  assert.ok(drawn.inside, "the pills stand in the row");
});
