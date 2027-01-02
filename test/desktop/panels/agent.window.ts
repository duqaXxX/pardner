/**
 * An agent's view in the thread's place (#617), in the app's own window on its `index.html`: its head, the transcript as it follows a
 * run, the details and the buttons, an agent of its own, the ways back to the thread and what each leaves as it was, what a thread
 * not on screen keeps, a view off screen, hostile text and a bot that sends no transcript. A thread's own window is
 * `thread-page.window.ts`'s, the rules are `agent.test.ts`'s. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { ArgOf, DraftState, Prefs, Reading } from "../../../app/host-interface.ts";
import { fromHex } from "../../../app/pages/shared/reading/ids.ts";
import { BOT_ID, CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import { at, drag, selected } from "../conversation/pointing.ts";
import type { Fixtures } from "../fake-host.ts";
import { fileView, hexOf } from "../reading/fixtures.ts";
import { key } from "../requests/page.ts";
import { count } from "../rows/page.ts";
import { ALICE, BOT, keyOf, type Ref, task } from "../rows/session.ts";
import { computed } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { EVIL_FIELD } from "../window/pages/hostile-texts.ts";
import {
  arrangement,
  calls,
  devices,
  frames,
  open,
  openedOn,
  PREFS,
  paired,
  says,
  tell,
} from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";
import { answerExchange, PANELS, type Sent } from "./agent-exchange.ts";

let page: Page;
before(async () => {
  page = await openPage();
  await page.resize(1440, 900);
});
after(() => page.close());

const NAME = 0x40;
const PANEL = "#pd-panel";
const VIEW = `${PANEL} .pd-agent-body`;
const BACK = `${PANEL} [aria-label="Back"]`;
const TITLE = `${PANEL} .pd-agent-title h2`;
const DATA = `${PANEL} .pd-agent-facts`;
const HEADINGS = `${VIEW} h2`;
const REPORT = `${VIEW} .pd-agent-report`;
const ROWS = `${PANEL} .pd-thread-rows`;
const THREAD_LIST = `${PANEL} .pd-list:has(> .pd-list-rows > .pd-thread-rows)`;
const COMPOSER = `${PANEL} .pd-composer`;
const MAGNIFIER = `${PANEL} [aria-label="Search in this thread"]`;
const BESIDE = ".pd-viewer-thread";

const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
const gone = (selector: string) => `document.querySelector(${literal(selector)}) === null`;
const block = (ref: Ref) => `.pd-block[data-message="${keyOf(ref)}"]`;
/** The button an agent's launch line is, in the column or beside a file. */
const launch = (ref: Ref, panel = PANEL) => `${panel} [data-line="${keyOf(ref)}"] button`;
const texts = (selector: string) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(selector)})].map((e) => e.textContent)`,
  );
const button = (words: string, within = PANEL) =>
  `[...document.querySelectorAll(${literal(`${within} button`)})].find((b) => b.textContent === ${literal(words)})`;
const press = (words: string) => page.eval(`void ${button(words)}.click()`);
const focused = () => page.eval<string | null>("document.activeElement?.ariaLabel ?? null");

const DRAFT: DraftState = { text: "", files: [], generation: 1, entries: [], window: false };
const ANSWERS: Fixtures = {
  prefs: { ...PREFS, read: { floor: 0, marks: {} } } satisfies Prefs,
  draft: DRAFT,
  setDraft: { kept: true, generation: 1 },
  settled: undefined,
  aloneIn: true,
  deleteMessages: { is: "queued", name: hexOf(0xee, 16) },
  fetchFile: { is: "gone" },
  writeClipboard: undefined,
  savePanel: true,
  previewFile: undefined,
  closePreview: undefined,
};

const LINE = {
  task: true,
  status: "in_progress",
  kind: "agent",
  agent: "Check the docs",
  agentType: "implementer",
  model: "Sonnet 5.6",
  effort: "high",
  run: "session/agent",
};

/** A thread whose one line launched an agent. */
function launched(more: (talk: Talk) => void = () => {}, over: object = {}) {
  const talk = new Talk();
  const line = talk.line("Check the docs", { ...LINE, ...over });
  more(talk);
  return { talk, line };
}

const profile = (panels: string[]): Reading => ({
  is: "profile",
  value: { do: "profile", bot: fromHex(BOT_ID), profile: { name: "alpha", panels } } as never,
});

/** The window, paired and uncovered, with the talk's channel on screen and the Panels channel named. */
async function app(talk: Talk, panels = ["agent"]) {
  await open(page, {
    ...openedOn(CHANNEL_ID),
    ...ANSWERS,
    send: { is: "queued", name: hexOf(NAME, 16) },
  });
  await paired(page);
  await tell(
    page,
    { is: "loaded" },
    arrangement([], { panels: PANELS }),
    profile(panels),
    delivered(talk),
    { is: "unreached" },
  );
  await page.until(has(".pd-block"));
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
}

async function openThread(ref: Ref) {
  await page.click(`${block(ref)} .pd-summary`);
  await page.until(has(`${PANEL} .pd-thread-head`));
  await frames(page);
}

/** Clicks the launch line `ref` and waits for the agent's view. */
async function openAgent(ref: Ref, panel = PANEL) {
  await page.until(has(launch(ref, panel)));
  await page.click(launch(ref, panel));
  await page.until(has(`${panel} .pd-agent-body`));
  await frames(page);
}

/** The window on a launched agent's thread, its view open. */
async function viewing(more: (talk: Talk) => void = () => {}, panels = ["agent"], over = {}) {
  const given = launched(more, over);
  await app(given.talk, panels);
  await openThread(given.talk.prompt);
  await openAgent(given.line);
  return given;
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
const requests = (n: number) =>
  waitFor(`request ${n}`, async () => (await sends()).length >= n, 10_000);
/** No request beyond the first `n`, once the page has had time to make one. */
async function onlyRequests(n: number) {
  for (let i = 0; i < 5; i++) await frames(page);
  assert.equal((await sends()).length, n);
}
let position = 1000;
/** The bot's reply to request `n`, a message of `markdown` or `value` as its `agent.json`. */
async function reply(n: number, answered: { markdown?: string; value?: object }) {
  position += 3;
  await answerExchange(page, n, { name: NAME + n, position, ...answered });
}
const answer = (n: number, value: object) => reply(n, { value });

const step = (over: object) => ({
  ...task("Read: /srv/example/project/probe/limits.ts", {
    kind: "read",
    path: "/srv/example/project/probe/limits.ts",
    fold: ["Read {n} file", "Read {n} files"],
  }),
  ...over,
});
const PROMPT = `Add one row to the limits page. ${"Run the live part once, in an empty folder. ".repeat(12)}`;
const RUNNING = {
  base: 0,
  have: "h1",
  facts: {
    ended: false,
    calls: 3,
    tokens: 212_000,
    start: Date.now() - 175_000,
    model: "Sonnet 5.6",
    folder: "/srv/example/project",
  },
  entries: [
    { is: "prompt", text: PROMPT },
    { is: "text", text: "I read how the probe declares its checks." },
    { is: "call", id: "c1", line: step({}) },
    { is: "instruction", text: "Run the live part once." },
    {
      is: "call",
      id: "c2",
      line: task("Explore", {
        task: true,
        status: "in_progress",
        kind: "agent",
        agent: "Find the checks",
        agentType: "Explore",
        run: "session/nested",
      }),
    },
    // An agent of its own whose run the record does not name.
    {
      is: "call",
      id: "c3",
      line: task("look", { task: true, kind: "agent", agent: "Look around", agentType: "look" }),
    },
  ],
};
const ENDED = {
  base: 6,
  have: "h2",
  facts: { ...RUNNING.facts, ended: true, status: "completed", end: Date.now() },
  entries: [{ is: "text", text: `**Done.** ${EVIL_FIELD}` }],
};

test("a click on an agent's step draws the agent in the thread's place, follows it to its end and hands over the report and the transcript", async () => {
  const { talk } = await viewing();
  assert.equal(await focused(), "Back");
  assert.equal(await page.text(TITLE), "implementer · Check the docs");
  assert.equal(await count(page, VIEW), 1);
  assert.equal(await count(page, `${PANEL} .pd-session, ${PANEL} .pd-activity, ${COMPOSER}`), 0);
  assert.equal(await page.style(THREAD_LIST, "visibility"), "hidden");
  await says(page, "Waiting for alpha…");
  await requests(1);
  assert.deepEqual(await sends(), [
    {
      is: "control",
      channel: PANELS,
      bot: BOT_ID,
      files: [],
      panel: "agent",
      about: { channel: CHANNEL_ID, thread: keyOf(talk.prompt) },
      run: "session/agent",
    },
  ]);
  await answer(0, RUNNING);
  await says(page, "Comes when the agent finishes.");
  assert.deepEqual(await texts(HEADINGS), ["Prompt", "Transcript", "Report"]);
  await page.until(`${button("Show more")} !== undefined`);
  assert.deepEqual(await texts(`${VIEW} .pd-fold-said`), ["Read 1 file"]);
  assert.deepEqual(await texts(`${VIEW} .pd-agent-label`), ["Instruction"]);
  assert.equal(
    await count(page, `${VIEW} .pd-agent-row .pd-spinner`),
    1,
    "the step with no result",
  );

  const data = () => texts(`${DATA} > span`);
  const [status, model, effort, duration, tokens, made] = await data();
  assert.deepEqual(
    [status, model, effort, tokens, made],
    ["Running", "Sonnet 5.6", "high", "212k tokens", "3 calls"],
  );
  assert.equal(await count(page, `${DATA} .pd-spinner`), 1);
  // The clock counts in the app from the record's first time.
  await waitFor("the clock to move", async () => (await data())[3] !== duration, 10_000);
  const LABELS = `${PANEL} .pd-agent-details dt`;
  assert.equal(await count(page, LABELS), 0);
  await press("Details");
  await page.until(has(LABELS));
  assert.deepEqual(await texts(LABELS), ["Agent type", "Start", "Folder"]);
  assert.equal(await page.eval(`${button("Copy report")} === undefined`), true);

  // A fold opens into its steps, a path written from the run's folder.
  await page.eval(`void document.querySelector("${VIEW} .pd-fold-row").click()`);
  await says(page, "probe/limits.ts");
  // An agent the record names no run of is a plain step.
  assert.deepEqual(
    await page.eval(
      `[...document.querySelectorAll("${VIEW} .pd-agent-row")].filter((r) => r.textContent.includes("Look around")).map((r) => r.querySelectorAll("button").length)`,
    ),
    [0],
  );

  await requests(2);
  assert.equal((await sends())[1]?.have, "h1");
  await answer(1, ENDED);
  await page.until(has(REPORT));
  await waitFor("the end", async () => (await data())[0] === "Finished");
  assert.equal(await count(page, `${DATA} .pd-spinner`), 0);
  assert.deepEqual(await texts(LABELS), ["Agent type", "Start", "End", "Folder"]);
  // Another device's words are words.
  assert.equal(await count(page, `${REPORT} img, ${REPORT} script`), 0);

  await press("Copy report");
  await waitFor("the copy", async () => (await calls(page, "writeClipboard")).length === 1);
  await press("Save transcript…");
  await waitFor("the save", async () => (await calls(page, "savePanel")).length === 1);
  const saved = (await calls(page, "savePanel"))[0] as ArgOf<"dialog:save">;
  assert.equal(saved.name, "implementer - Check the docs.md");
  const markdown = new TextDecoder().decode(saved.bytes);
  assert.match(markdown, /^# implementer\n\n/);
  assert.match(markdown, /## Report\n\n\*\*Done\.\*\*/);

  // Asked again after the end too: the bot holds it until the record changes.
  await requests(3);
  assert.equal((await sends())[2]?.have, "h2");
  assert.deepEqual(await calls(page, "deleteMessages"), []);
  await page.eval(`void dispatchEvent(new Event("pagehide"))`);
  await waitFor("the deletion", async () => (await calls(page, "deleteMessages")).length === 1);
  const gone = (await calls(page, "deleteMessages"))[0] as ArgOf<"channels:delete-messages">;
  assert.equal(gone.channel, PANELS);
  assert.equal(gone.targets.length, 7, "three requests, and the start and answer of each of two");
  assert.deepEqual(await calls(page, "openWindow"), []);
});

test("an earlier run's report is cut in a box of its own, and Show more opens it", async () => {
  await viewing();
  await requests(1);
  const rows = Array.from({ length: 12 }, (_, n) => `Row ${n} of the report.`).join("\n\n");
  await answer(0, {
    base: 0,
    have: "h1",
    facts: ENDED.facts,
    entries: [
      { is: "prompt", text: "Do it." },
      { is: "text", text: rows, report: true },
      { is: "instruction", text: "Again." },
      { is: "text", text: "Done." },
    ],
  });
  await page.until(`${button("Show more")} !== undefined`);
  assert.deepEqual(await texts(`${VIEW} .pd-agent-label`), ["Report", "Instruction"]);
  const height = () =>
    page.eval<number>(
      `document.querySelector("${VIEW} .pd-agent-label + .pd-detail-prose").offsetHeight`,
    );
  const cut = await height();
  await press("Show more");
  await page.until(`${button("Show less")} !== undefined`);
  assert.ok((await height()) > cut * 2, "the whole report stands");
});

test("‹ goes back to the thread as it was, scroll and folds, with the composer, and the agent's requests are deleted", async () => {
  const talk = new Talk();
  for (let n = 0; n < 30; n++) talk.text(`before ${n}`);
  const first = talk.call("Bash: ls one");
  talk.call("Bash: ls two");
  talk.text("Now the agent.");
  const line = talk.line("Check the docs", LINE);
  for (let n = 0; n < 30; n++) talk.text(`after ${n}`);
  await app(talk);
  await openThread(talk.prompt);
  const FOLD = `${ROWS} .pd-fold-row`;
  await page.until(has(FOLD));
  await page.eval(`void document.querySelector("${FOLD}").scrollIntoView({ block: "start" })`);
  await frames(page);
  await page.click(FOLD);
  await page.until(has(`${ROWS} [data-line="${keyOf(first)}"]`));
  await frames(page);
  const scrolled = () => page.eval<number>(`document.querySelector("${THREAD_LIST}").scrollTop`);
  // Where the driver's click leaves it: it brings what it clicks to the middle.
  await page.eval(
    `void document.querySelector('${launch(line)}').scrollIntoView({ block: "center" })`,
  );
  await frames(page);
  const before = await scrolled();
  await openAgent(line);
  await requests(1);
  await answer(0, RUNNING);
  await requests(2);
  await page.click(BACK);
  await page.until(gone(VIEW));
  await frames(page);
  assert.ok(Math.abs((await scrolled()) - before) <= 1, `${await scrolled()} is not ${before}`);
  assert.equal(
    await page.eval(has(`${ROWS} [data-line="${keyOf(first)}"]`)),
    true,
    "the fold is open",
  );
  assert.equal(await count(page, COMPOSER), 1);
  await waitFor("the deletion", async () => (await calls(page, "deleteMessages")).length > 0);
  const deleted = ((await calls(page, "deleteMessages")) as ArgOf<"channels:delete-messages">[])
    .flatMap((call) => call.targets.map((target) => target.name))
    .sort();
  assert.ok(deleted.includes(hexOf(NAME, 16)), "the answered request");
  assert.ok(deleted.includes(hexOf(NAME + 1, 16)), "the request that waits");
  await onlyRequests(2);
});

test("an agent of the agent opens over it, and ‹ goes back to its parent, which asks again", async () => {
  await viewing();
  await requests(1);
  await answer(0, RUNNING);
  await requests(2);
  await page.eval(
    `void [...document.querySelectorAll("${VIEW} .pd-agent-row button")].find((b) => b.textContent.includes("Find the checks")).click()`,
  );
  await page.until(
    `document.querySelector("${TITLE}").textContent === "Explore · Find the checks"`,
  );
  assert.equal(await focused(), "Back");
  await requests(3);
  assert.equal((await sends())[2]?.run, "session/nested");
  assert.equal((await sends())[2]?.have, undefined);
  await page.click(BACK);
  await page.until(
    `document.querySelector("${TITLE}").textContent === "implementer · Check the docs"`,
  );
  await requests(4);
  assert.equal((await sends())[3]?.run, "session/agent");
  assert.equal((await sends())[3]?.have, undefined, "asked from the start");
  await page.click(BACK);
  await page.until(gone(VIEW));
});

test("a reply not read puts a dot on ‹, and the thread stays unread while the agent is shown", async () => {
  // A session at rest: its background agent ended too.
  const { talk } = await viewing((t) => t.answer("Started it."), ["agent"], { status: "complete" });
  const DOT = `${BACK} .pd-dot:not([data-waiting])`;
  const SUMMARY = ".pd-summary .pd-dot:not([data-waiting])";
  assert.equal(await count(page, `${DOT}, ${SUMMARY}`), 0);
  await arrives(talk, () => {
    const more = talk.typed("and the rest?");
    talk.put("closing", BOT, { texts: ["Done too."] }, { re: talk.turnOf(more), inThread: true });
  });
  await page.until(has(DOT));
  await page.until(has(SUMMARY));
  await page.click(BACK);
  await page.until(gone(SUMMARY));
});

test("while the session waits for the owner a bar says so, and Go to thread returns", async () => {
  const { talk } = await viewing();
  const WAIT = `${VIEW} .pd-agent-wait`;
  assert.equal(await count(page, WAIT), 0);
  await arrives(talk, () =>
    talk.put("request", BOT, { at: 0, title: "Allow?", request: {} }, { inThread: true }),
  );
  await page.until(has(WAIT));
  assert.ok((await page.text(WAIT))?.startsWith("The session is waiting for you in the thread."));
  assert.equal(
    await page.style(WAIT, "border-top-color"),
    await computed(page, "color", "var(--color-wait-text)"),
  );
  await press("Go to thread");
  await page.until(gone(VIEW));
  assert.equal(await count(page, COMPOSER), 1);
});

test("Escape goes back and the column stays, also after a click on the view's text", async () => {
  const { line } = await viewing();
  await page.press("Escape");
  await page.until(gone(VIEW));
  assert.equal(await count(page, ROWS), 1);
  await openAgent(line);
  await requests(1);
  await answer(0, RUNNING);
  await says(page, "Comes when the agent finishes.");
  await page.click(`${HEADINGS}:first-of-type`);
  await page.press("Escape");
  await page.until(gone(VIEW));
  assert.equal(await count(page, `${PANEL} .pd-thread-head`), 1, "the column stays");
});

test("a notification's press, the thread's summary and the magnifier return to the thread", async () => {
  const { talk, line } = await viewing();
  await page.set({
    windowContent: { kind: "main", channel: CHANNEL_ID, thread: keyOf(talk.prompt) },
  });
  await page.emit("window:content-changed", undefined);
  await page.until(gone(VIEW));

  await openAgent(line);
  await page.click(`${block(talk.prompt)} .pd-summary`);
  await page.until(gone(VIEW));

  await openAgent(line);
  await page.click(MAGNIFIER);
  await page.until(gone(VIEW));
  await page.until(has(`${PANEL} .pd-search-field`));

  // Opening an agent closes the search, which would otherwise take its place at once.
  await openAgent(line);
  assert.equal(await count(page, `${PANEL} .pd-search-field`), 0);
  assert.equal(await count(page, VIEW), 1);
});

test("under another tab the view asks nothing, and asks once when it is back", async () => {
  await viewing();
  await requests(1);
  const files = () => page.click(`${PANEL} .pd-thread-head [data-view="files"]`);
  await files();
  await page.until(has(`${PANEL} [data-side="thread"] > .pd-thread-body[inert]`));
  // The Files panel asks its own list: the agent's requests are counted alone.
  const mine = async () => (await sends()).filter((sent) => sent.panel === "agent").length;
  await answer(0, RUNNING);
  await says(page, "I read how the probe declares its checks.");
  for (let i = 0; i < 5; i++) await frames(page);
  assert.equal(await mine(), 1);
  await files();
  await waitFor("the next request", async () => (await mine()) === 2, 10_000);
  for (let i = 0; i < 5; i++) await frames(page);
  assert.equal(await mine(), 2);
});

// In a window: what the head shows and what a hidden agent keeps are the page's.
test("Files over an agent keeps the thread's title and data in the head, and the agent comes back with its open details", async () => {
  await viewing((talk) => talk.title("Fix the turn-end message"));
  await requests(1);
  await answer(0, RUNNING);
  await says(page, "I read how the probe declares its checks.");
  await page.click(`${PANEL} .pd-agent-more`);
  await page.until(has(`${PANEL} .pd-agent-details`));
  const HEAD = `${PANEL} .pd-thread-head`;
  const headings = () =>
    page.eval<string[]>(
      `[...document.querySelectorAll(${literal(`${HEAD} h2`)})].filter((e) => e.checkVisibility()).map((e) => e.textContent)`,
    );
  assert.deepEqual(await headings(), ["implementer \u00b7 Check the docs"]);
  await page.click(`${HEAD} [data-view="files"]`);
  await page.until(has(`${PANEL} [data-side="files"]`));
  assert.deepEqual(await headings(), ["Fix the turn-end message"], "the thread's title");
  assert.equal(
    await page.eval(
      `document.querySelector(${literal(`${HEAD} .pd-agent-facts`)}).checkVisibility()`,
    ),
    false,
  );
  await page.click(`${HEAD} [data-view="files"]`);
  await page.until(has(`${PANEL} [data-side="thread"] > .pd-thread-body:not([inert])`));
  assert.deepEqual(await headings(), ["implementer \u00b7 Check the docs"]);
  assert.equal(await count(page, `${PANEL} .pd-agent-details`), 1, "its details stay open");
  assert.equal(await count(page, VIEW), 1);
});

test("back from Files by the keyboard the focus stays on the icon pressed, not on the shown agent's ‹", async () => {
  await viewing();
  assert.equal(await focused(), "Back", "a view that opens takes the keys");
  const FILES = `${PANEL} .pd-thread-head [data-view="files"]`;
  await page.eval(`void document.querySelector(${literal(FILES)}).focus()`);
  await key(page, "Enter");
  await page.until(has(`${PANEL} [data-side="files"]`));
  await key(page, "Enter");
  await page.until(gone(`${PANEL} [data-side="files"]`));
  await frames(page);
  assert.equal(await focused(), "Files on the bot machine");
  await page.press("Escape");
  await page.until(gone(VIEW));
  assert.equal(await count(page, `${PANEL} .pd-thread-head`), 1, "the column stays");
});

test("Escape goes back from any button of the head, and a popover's field takes its own", async () => {
  const { line } = await viewing();
  const HEAD = `${PANEL} .pd-thread-head`;
  const focus = (label: string) =>
    page.eval(`void document.querySelector(${literal(`${HEAD} [aria-label="${label}"]`)}).focus()`);
  for (const label of ["Thread actions", "Close the thread", "Note"]) {
    if ((await count(page, VIEW)) === 0) await openAgent(line);
    await focus(label);
    await page.press("Escape");
    await page.until(gone(VIEW));
    assert.equal(await count(page, HEAD), 1, `${label}: the column stays`);
  }

  await openAgent(line);
  await focus("Note");
  await key(page, "Enter");
  await page.until(`document.activeElement?.closest(".pd-note-popover") != null`);
  await page.press("Escape");
  await page.until(`document.querySelector(".pd-note-popover:popover-open") === null`);
  await frames(page);
  assert.equal(await count(page, VIEW), 1, "the note's Escape is its own");

  // Under Files no agent is shown: the key is the column's.
  await focus("Files on the bot machine");
  await key(page, "Enter");
  await page.until(has(`${PANEL} [data-side="files"]`));
  await page.press("Escape");
  await page.until(gone(PANEL));
});

test("a view beside a file and the one under its card do not ask in a loop", async () => {
  const talk = new Talk();
  const prompt = talk.put(
    "prompt",
    ALICE,
    { text: "read it" },
    { to: BOT, files: [fileView(8, "a.txt", "text/plain", 12)] },
  );
  talk.put("started", BOT, {}, { re: prompt });
  const line = talk.put(
    "line",
    BOT,
    { at: 0, ...task("Check the docs", LINE) },
    { re: talk.turnOf(prompt), thread: prompt },
  );
  await app(talk);
  await openThread(prompt);
  await openAgent(line);
  await requests(1);
  await answer(0, RUNNING);
  await requests(2);

  // Each request is queued under a name of its own: the second one is still to be answered.
  const queue = (n: number) => page.set({ send: { is: "queued", name: hexOf(NAME + n, 16) } });
  await queue(2);
  await page.click(`${block(prompt)} button.pd-file-card`);
  await openAgent(line, BESIDE);
  await requests(3);
  await answer(2, RUNNING);
  await requests(4);
  // The bot answers the column's held request as soon as the second one comes: it is read, and nothing more is asked.
  await answer(1, { base: 6, have: "h1b", facts: RUNNING.facts, entries: [] });
  await onlyRequests(4);
  await queue(4);

  await page.click(`.pd-viewer-card [aria-label="Close the viewer"]`);
  await page.until(gone(".pd-viewer-card"));
  await requests(5);
  assert.equal((await sends())[4]?.have, "h1b");
  await onlyRequests(5);
});

test("a bot that sends no transcript has the head, the line's details and the sentence, and nothing is asked", async () => {
  await viewing(() => {}, ["github"]);
  await says(page, "This bot does not send transcripts. Update it to see this agent's steps.");
  // The step ran at the click, and the view will not hear of it: no status.
  assert.deepEqual(await texts(`${DATA} > span`), ["Sonnet 5.6", "high"]);
  await press("Details");
  assert.deepEqual(await texts(`${PANEL} .pd-agent-details dt`), ["Agent type"]);
  assert.equal(await count(page, `${VIEW} .pd-agent-bar`), 0);
  assert.equal(await count(page, HEADINGS), 0);
  assert.deepEqual(await sends(), []);
  assert.deepEqual(await calls(page, "createChannel"), []);
});

test("a command, its output, a diff, the prompt and the report can each be selected", async () => {
  await viewing();
  await requests(1);
  await answer(0, {
    ...RUNNING,
    facts: { ...RUNNING.facts, ended: true },
    entries: [
      { is: "prompt", text: "Probe the limits." },
      {
        is: "call",
        id: "c1",
        line: task("Bash(npm run probe)", {
          kind: "shell",
          detail: { input: "npm run probe", output: "three checks passed" },
        }),
      },
      {
        is: "call",
        id: "c2",
        line: task("Update: /srv/example/project/a.ts", {
          kind: "write",
          path: "/srv/example/project/a.ts",
          preview: {
            title: "Update(a.ts)",
            summary: "",
            body: "-     1 old words\n+     1 new words",
            language: "diff",
          },
        }),
      },
      { is: "text", text: "Reported in full." },
    ],
  });
  await page.until(has(REPORT));
  await page.eval(
    `void document.querySelectorAll("${VIEW} .pd-agent-row button.pd-call-toggle").forEach((b) => b.click())`,
  );
  await page.until(`${has(`${VIEW} .pd-detail-output`)} && ${has(`${VIEW} .pd-diff`)}`);
  for (const [selector, from, to] of [
    [`${VIEW} .pd-detail-input`, "npm", "probe"],
    [`${VIEW} .pd-detail-output`, "three", "passed"],
    [`${VIEW} .pd-diff`, "old", "new"],
    [`${VIEW} .pd-detail-prose`, "Probe", "limits"],
    [REPORT, "Reported", "full"],
  ] as const) {
    await page.eval(
      `document.querySelector(${literal(selector)}).scrollIntoView({ block: "center" })`,
    );
    await drag(page, await at(page, selector, from), await at(page, selector, to, true));
    const words = await selected(page);
    assert.ok(words.includes(from) && words.includes(to), `${selector}: ${JSON.stringify(words)}`);
  }
});

test("a view that can follow no longer stops its clock and says no status and no running step", async () => {
  await viewing();
  await requests(1);
  await answer(0, {
    ...RUNNING,
    entries: [
      {
        is: "call",
        id: "c1",
        line: task("Bash(npm run probe)", {
          kind: "shell",
          status: "in_progress",
          startedAt: Date.now() - 60_000,
        }),
      },
    ],
  });
  await page.until(has(`${VIEW} .pd-agent-row .pd-spinner`));
  assert.equal(await count(page, `${VIEW} .pd-agent-row .pd-call-state`), 1, "the step's time");
  await requests(2);
  await reply(1, { markdown: "The bot found no transcript for this agent." });
  await says(page, "The bot found no transcript for this agent.");
  assert.deepEqual(await texts(`${DATA} > span`), ["Sonnet 5.6", "high", "212k tokens", "3 calls"]);
  assert.equal(
    await count(
      page,
      `${DATA} .pd-spinner, ${VIEW} .pd-agent-row .pd-spinner, ${VIEW} .pd-agent-row .pd-call-state`,
    ),
    0,
  );
  assert.equal(await count(page, HEADINGS), 1, "the report's place is not held");
});

// Another person's bot answers nothing of this person's: a view of its agent would wait for ever.
test("the step of a bot that is not the person's is no button", async () => {
  const { talk, line } = launched();
  await app(talk);
  await page.emit("link:devices", devices({ bot: false }));
  await openThread(talk.prompt);
  await page.until(has(`${PANEL} [data-line="${keyOf(line)}"]`));
  assert.equal(await count(page, launch(line)), 0);
});
