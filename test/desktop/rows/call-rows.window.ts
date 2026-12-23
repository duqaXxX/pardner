/**
 * A turn's calls in a real window: the drawn cases (the
 * head on one line, its words and states, the preview's body and diff, the fold), the reply's opener and the slot of a
 * call's thumbnails, and hostile text. The lines are the reading model's, made from the link's views.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { shownInProse } from "../../../app/pages/shared/markdown/marks.ts";
import { lineState } from "../../../app/pages/shared/reading/thread.ts";
import { headWords, lineForm, tooltip } from "../../../app/pages/shared/rows/line.ts";
import { computed, enter, problems } from "../window/components.ts";
import { literal, type Page } from "../window/page-driver.ts";
import { GALLERY_HOSTILE } from "../window/pages/gallery-texts.ts";
import { waitFor } from "../window/wait.ts";
import { all, count, draw, handlers, openRows, rect, redraw, strangers, texts } from "./page.ts";
import { Session } from "./session.ts";

let page: Page;
before(async () => {
  page = await openRows();
});
after(() => page.close());

const near = (actual: number, expected: number, within: number, what: string) =>
  assert.ok(Math.abs(actual - expected) <= within, `${what}: ${actual}, expected ${expected}`);

/** The line a session makes of one call. */
function lineOf(title: string, fields: Record<string, unknown> = {}) {
  const s = new Session();
  s.line(title, fields);
  return { s, line: s.firstLine };
}

/** One call's row, as it stands in its thread unless `state` says otherwise. */
function call(title: string, fields: Record<string, unknown> = {}, spec: object = {}) {
  const { s, line } = lineOf(title, fields);
  return { is: "line", line, state: lineState(s.thread, line), ...spec };
}

const diffPreview = (body: string, more: object = {}) => ({
  preview: { title: "Update(a.txt)", summary: "Added 1 line", body, language: "diff", ...more },
});
const textPreview = (body: string) => diffPreview(body, { language: "" });
const numbered = (n: number) => Array.from({ length: n }, (_, i) => `+line ${i + 1}`).join("\n");

/** The line with its body's rows, as a list draws them. */
function threadWith(title: string, fields: Record<string, unknown>) {
  const { s } = lineOf(title, fields);
  return { is: "thread", thread: s.thread };
}

/** Draws `specs` and opens every row that opens: a preview is closed until its row is clicked. */
async function drawOpen(specs: readonly object[], options: Parameters<typeof draw>[2] = {}) {
  await draw(page, specs, options);
  await page.eval(`document.querySelectorAll(".pd-call-toggle").forEach((row) => row.click())`);
  await page.until("document.querySelector('.pd-body') !== null");
}

const selectedText = (selector: string) =>
  page.eval<string>(`(() => {
    getSelection().selectAllChildren(document.querySelector(${literal(selector)}));
    return getSelection().toString();
  })()`);

const cursors = (selector: string) => all<string>(page, selector, "getComputedStyle(el).cursor");

const LONG_PATH = "/srv/example/project/app/Sources/Screens/AVeryLongFileNameForTheTest.swift";
const LONG_DETAILS =
  "Added 12 lines, removed 3 lines in the middle of the file and some more words";

// MARK: the head

test("a head is the verb in semibold, the path or command in monospace and the words, 12.5 muted", async () => {
  await draw(page, [
    call(
      "Read: /srv/example/project/a.txt",
      { path: "/srv/example/project/a.txt", details: "12 lines" },
      { folder: "/srv/example/project" },
    ),
  ]);
  assert.deepEqual(await texts(page, ".pd-call-verb"), ["Read"]);
  assert.deepEqual(await texts(page, ".pd-call-subject"), ["a.txt"]);
  assert.deepEqual(await texts(page, ".pd-call-words"), ["12 lines"]);
  assert.equal(await page.style(".pd-call-head", "font-size"), "12.5px");
  assert.equal(await page.style(".pd-call-verb", "font-weight"), "600");
  assert.match(await page.style(".pd-call-subject", "font-family"), /JetBrains Mono/);
  assert.equal(
    await page.style(".pd-call-words", "color"),
    await computed(page, "color", "var(--color-muted)"),
  );
  assert.equal(await page.style(".pd-call-head", "user-select"), "none");
  assert.deepEqual(await problems(page), []);
});

test("a title is drawn Verb(subject): the verb in semibold, the parentheses and the subject regular", async () => {
  await draw(page, [
    call("Read: a.txt", { path: "a.txt" }),
    call("Write", {
      preview: { title: "Write(src/b.ts)", summary: "Wrote 2 lines", body: "1 a", language: "" },
    }),
    call("Message from @look", { agent: "look", agentType: "look", message: true, output: "x" }),
    call("Fetch the page"),
  ]);
  assert.deepEqual(await texts(page, ".pd-call-title"), [
    "Read(a.txt)",
    "Write(src/b.ts)",
    "Message from @look",
    "Fetch the page",
  ]);
  assert.deepEqual(await texts(page, ".pd-call-paren"), ["(", ")", "(", ")"]);
  assert.deepEqual(
    await all(page, ".pd-call-paren", "getComputedStyle(el).fontWeight"),
    Array(4).fill("400"),
  );
  assert.deepEqual(await all(page, ".pd-call-subject", "getComputedStyle(el).fontWeight"), [
    "400",
    "400",
  ]);
  assert.deepEqual(await texts(page, ".pd-call-subject"), ["a.txt", "src/b.ts"]);
  assert.match(await page.style(".pd-call-subject", "font-family"), /JetBrains Mono/);
  // Nothing between the verb and its parenthesis: they touch.
  const [verb, open] = await Promise.all([
    rect(page, ".pd-call-verb"),
    rect(page, ".pd-call-paren"),
  ]);
  near(open.left, verb.right, 0.5, "the parenthesis follows the verb");
  assert.deepEqual(
    await texts(page, ".pd-call-words"),
    ["Wrote 2 lines"],
    "the summary says no path again",
  );
});

test("a long subject is still cut in its middle between the parentheses", async () => {
  await draw(page, [call(`Read: ${LONG_PATH}`, { path: LONG_PATH })], { width: 300 });
  const verb = await rect(page, ".pd-call-verb");
  const open = await rect(page, ".pd-call-paren");
  const subject = await rect(page, ".pd-call-subject");
  const close = await rect(page, ".pd-call-paren:last-of-type");
  assert.ok(subject.width < 300 - verb.width, "the subject gave way");
  near(open.left, verb.right, 0.5, "(");
  near(subject.left, open.right, 0.5, "the subject starts after (");
  near(close.left, subject.right, 0.5, ") closes it");
  assert.ok(await page.eval(`document.querySelector(".pd-cut-end") !== null`), "its end is kept");
});

test("a long head stays on one line, running, waiting or failed", async () => {
  const short = call("Read", { details: "a.txt", status: "pending" });
  const long = (fields: object, state: object) => ({
    ...call(`Update(${LONG_PATH})`, { details: LONG_DETAILS, ...fields }),
    state,
  });
  for (const width of [380, 560]) {
    await draw(
      page,
      [
        short,
        long({ status: "in_progress" }, { is: "running", since: Date.now() - 193_000 }),
        long({ status: "pending" }, { is: "waiting" }),
        long({ status: "error", output: "x" }, { is: "written" }),
        long({}, { is: "running" }),
      ],
      { width },
    );
    const heights = await all<number>(page, ".pd-call-head", "el.getBoundingClientRect().height");
    assert.deepEqual(heights, Array(5).fill(heights[0]), `${width}: one line each`);
    assert.ok((heights[0] as number) < 22);
    const rights = await all<number>(
      page,
      ".pd-call-head > :last-child",
      "el.getBoundingClientRect().right",
    );
    for (const right of rights) assert.ok(right <= width + 0.5, `${width}: ${rights}`);
  }
});

test("a long path is cut in its middle: its name stays in view", async () => {
  await draw(page, [call(`Read: ${LONG_PATH}`, { path: LONG_PATH })], { width: 300 });
  assert.equal(await page.text(".pd-call-subject"), LONG_PATH);
  const subject = await rect(page, ".pd-call-subject");
  const end = await rect(page, ".pd-call-subject .pd-cut-end");
  assert.ok(end.width > 50 && end.right <= subject.right + 0.5);
  assert.ok(
    await page.eval(`(() => { const s = document.querySelector(".pd-call-subject .pd-cut-start");
      return s.scrollWidth > s.clientWidth && getComputedStyle(s).textOverflow === "ellipsis"; })()`),
    "the start is cut with an ellipsis",
  );
  const start = await rect(page, ".pd-call-subject .pd-cut-start");
  near(end.left, start.right, 0.5, "the two halves stand side by side");
  assert.ok(
    await page.eval(`(() => { const v = document.querySelector(".pd-call-verb .pd-cut-start");
      return v.scrollWidth <= v.clientWidth; })()`),
    "a long path leaves the verb whole",
  );
});

test("a right to left title is cut at its end, so that no split reorders it", async () => {
  const title = "שלום ".repeat(20).trim();
  await draw(page, [call(title)], { width: 300 });
  assert.equal(await count(page, ".pd-cut-end"), 0);
  assert.equal(await page.text(".pd-call-verb"), title);
});

const SENTENCE = "keep the backups and then delete only the old logs";
// What Unicode reads as right to left beside the Hebrew and Arabic letters: the two marks, then a letter of other scripts.
const RIGHT_TO_LEFT_STARTS = [
  "\u200F",
  "\u061C",
  "\u0800",
  "\u0840",
  "\u{10900}",
  "\u{10D00}",
  "\u{10E80}",
  "\u{1E922}",
];

test("a title or command with a right to left character is not split, and keeps its own base direction", async () => {
  const titles = RIGHT_TO_LEFT_STARTS.map((start) => call(`${start} ${SENTENCE}`));
  const command = `\u{1E922} ${SENTENCE}`;
  await draw(page, [...titles, call(`Bash: ${command}`, { details: `$ ${command}` })], {
    width: 700,
  });
  assert.equal(await count(page, ".pd-cut-end"), 0);
  assert.deepEqual(await all(page, ".pd-call-verb", "getComputedStyle(el).direction"), [
    ...Array(RIGHT_TO_LEFT_STARTS.length).fill("rtl"),
    "ltr",
  ]);
  assert.equal(await page.style(".pd-call-subject", "direction"), "rtl");
});

test("the halves of a split text are laid out left to right, whatever it holds", async () => {
  await draw(page, [call(`Read: ${LONG_PATH}`, { path: LONG_PATH })], { width: 300 });
  assert.equal(await page.eval(`document.querySelector(".pd-call-subject").dir`), "ltr");
});

test("the state stands right after the words, which are cut before it", async () => {
  const stopped = (details: string) => ({
    ...call("Bash", { details }),
    state: { is: "interrupted" },
  });
  const gap = async () =>
    (await rect(page, ".pd-call-state")).left - (await rect(page, ".pd-call-words")).right;
  await draw(page, [stopped("a few words")], { width: 600 });
  near(await gap(), 8, 0.5, "short words");
  assert.ok((await rect(page, ".pd-call-state")).right < 450, "not pushed to the right edge");
  for (const width of [360, 380, 400]) {
    await draw(page, [stopped("a long run of details that more than fills the room ".repeat(4))], {
      width,
    });
    near(await gap(), 8, 0.5, `${width}`);
    near((await rect(page, ".pd-call-state")).right, width, 0.5, "long words leave it whole");
    assert.equal((await texts(page, ".pd-call-verb"))[0], "Bash");
    assert.ok(
      await page.eval(`(() => { const v = document.querySelector(".pd-call-verb .pd-cut-start");
        return v.scrollWidth <= v.clientWidth; })()`),
      "the title is not cut while the details can be",
    );
  }
});

test("a row that opens, and one whose title opens a file, keep the state after the words", async () => {
  const fields = { details: "a few words", path: "/srv/a.txt", detail: { input: "x" } };
  const row = (more: object) => ({
    ...call("Read: /srv/a.txt", fields),
    state: { is: "interrupted" },
    ...more,
  });
  // One button over the head; the file's link beside a button over the rest; the link alone.
  for (const [spec, what] of [
    [row({}), "one button"],
    [row({ file: true }), "two buttons"],
    [
      {
        ...call("Read: /srv/a.txt", { details: "a few words" }),
        state: { is: "interrupted" },
        file: true,
      },
      "the link",
    ],
  ] as const) {
    await draw(page, [spec], { width: 600 });
    near(
      (await rect(page, ".pd-call-state")).left - (await rect(page, ".pd-call-words")).right,
      8,
      0.5,
      what,
    );
  }
});

test("the head's tooltip holds its title and details in full, hidden characters written", async () => {
  const { line } = lineOf("Run: a\u202Eb\u200B", { details: "$ a\u202Eb\u200B" });
  await draw(page, [{ is: "line", line, state: { is: "written" } }]);
  assert.equal(
    await page.eval(`document.querySelector(".pd-call-head").title`),
    tooltip(line.fields, lineForm(line.fields)),
  );
  assert.deepEqual(await texts(page, ".pd-call-subject"), ["a[U+202E]b[U+200B]"]);
  assert.deepEqual(await texts(page, ".pd-call-words"), [headWords(line.fields, "call")]);
});

test("an agent's task is its head and its calls stand on lines of their own under it", async () => {
  await draw(page, [
    call("Agent(look)", {
      agent: "Run ls",
      details: "Bash: ls -la\nRead: a.txt",
      task: true,
      calls: 2,
    }),
  ]);
  assert.deepEqual(await texts(page, ".pd-call-verb"), ["Asked an agent"]);
  assert.deepEqual(await texts(page, ".pd-call-words"), ["Run ls"]);
  assert.deepEqual(await texts(page, ".pd-call-count"), ["2 calls"]);
  assert.deepEqual(await texts(page, ".pd-call-text"), ["Bash: ls -la\nRead: a.txt"]);
  assert.ok((await rect(page, ".pd-call-text")).top >= (await rect(page, ".pd-call-head")).bottom);
  assert.ok((await rect(page, ".pd-call-text")).height >= 32, "two lines");
});

test("a newer bot's agent head is type(task), its model and its effort, and counts no calls", async () => {
  await draw(page, [
    call("Agent(look)", {
      agent: "Fix the fold",
      agentType: "implementer",
      model: "Sonnet 5.5",
      effort: "high",
      task: true,
      calls: 23,
      status: "complete",
    }),
    call("Agent(look)", { agent: "Fix the fold", agentType: "Agent", task: true }),
  ]);
  assert.deepEqual(await texts(page, ".pd-call-title"), [
    "implementer(Fix the fold)",
    "Agent(Fix the fold)",
  ]);
  assert.deepEqual(await texts(page, ".pd-call-words"), ["\u00b7 Sonnet 5.5 \u00b7 high"]);
  assert.equal(await count(page, ".pd-call-count"), 0, "its end line says the calls");
});

test("a failed call has a red triangle and its output, a stopped one a square, any other the call's mark", async () => {
  await draw(page, [
    call("Bash", { status: "error", output: "exit code 1" }),
    call("Bash", { status: "error", output: "Stopped" }),
    call("Bash"),
  ]);
  assert.deepEqual(await all(page, ".pd-call-mark", "el.getAttribute('aria-label')"), [
    "Failed",
    "Stopped",
    null,
  ]);
  assert.deepEqual(await all(page, ".pd-call-mark", "el.getAttribute('aria-hidden')"), [
    null,
    null,
    "true",
  ]);
  const colours = await all(page, ".pd-call-mark", "getComputedStyle(el).color");
  const muted = await computed(page, "color", "var(--color-muted)");
  assert.deepEqual(colours, [await computed(page, "color", "var(--color-del-text)"), muted, muted]);
  assert.deepEqual(await texts(page, ".pd-call-text"), ["exit code 1", "Stopped"]);
});

/** A background command's line, closed `status` after `seconds`. */
function closedCommand(status: string, seconds?: number) {
  const s = new Session();
  const at = 1_700_000_000_000 + (s.position + 1) * 1000;
  const fields = { task: true, ...(seconds !== undefined && { startedAt: at - seconds * 1000 }) };
  const ref = s.line("Run: sleep", { ...fields, status: "in_progress" });
  s.edit(ref, "Run: sleep", { ...fields, status });
  return { is: "line", line: s.firstLine, state: lineState(s.thread, s.firstLine) };
}

test("a line's state is its time in the muted colour, and a word in its own where the time does not say it", async () => {
  await draw(page, [
    closedCommand("complete", 300),
    closedCommand("error", 12),
    closedCommand("complete"),
    closedCommand("error"),
    { ...call("Bash"), state: { is: "waiting" } },
    { ...call("Bash"), state: { is: "interrupted" } },
    { ...call("Bash"), state: { is: "running" } },
  ]);
  assert.deepEqual(await texts(page, ".pd-call-state"), [
    "· 5m 00s",
    "· 12s · failed",
    "· failed",
    "· Waiting for you",
    "· Interrupted",
  ]);
  const colour = (token: string) => computed(page, "color", `var(--color-${token})`);
  assert.deepEqual(
    await all(page, ".pd-call-state", "getComputedStyle(el).color"),
    Array(5).fill(await colour("muted")),
    "the times",
  );
  assert.deepEqual(await all(page, ".pd-call-word", "getComputedStyle(el).color"), [
    await colour("del-text"),
    await colour("del-text"),
    await colour("agent-text"),
    await colour("muted"),
  ]);
});

test("a running call's time counts on, alone, in digits of one width", async () => {
  await draw(page, [{ ...call("Bash"), state: { is: "running", since: Date.now() - 71_000 } }]);
  assert.equal(await page.style(".pd-call-state", "font-variant-numeric"), "tabular-nums");
  const first = await page.text(".pd-call-state");
  assert.match(first, /^· 1m 1\ds$/);
  await waitFor("the time to count on", async () => (await page.text(".pd-call-state")) !== first);
  const widths: number[] = [];
  for (const ago of [71_500, 488_500]) {
    await draw(page, [{ ...call("Bash"), state: { is: "running", since: Date.now() - ago } }]);
    widths.push((await rect(page, ".pd-call-state")).width);
  }
  near(widths[0] as number, widths[1] as number, 0.01, "1m 11s and 8m 08s");
});

test("a line in the background has an icon after its time, whose words are its tooltip and its name", async () => {
  const runs = "Running in background";
  const running = {
    ...call("Bash: sleep 300", { task: true, details: runs, status: "in_progress" }),
    state: { is: "running", since: Date.now() - 12_000 },
  };
  const agent = call("Agent(look)", {
    task: true,
    agent: "Fix the fold",
    agentType: "implementer",
    model: "Sonnet 5.5",
    details: runs,
    status: "in_progress",
  });
  await draw(page, [running, agent, closedCommand("complete", 5), call("Bash")], { width: 600 });
  const icons = ".pd-call-background";
  assert.deepEqual(await all(page, icons, "el.title"), [runs, runs, "Ran in background"]);
  assert.deepEqual(await all(page, icons, "el.getAttribute('aria-label')"), [
    runs,
    runs,
    "Ran in background",
  ]);
  assert.deepEqual(await all(page, icons, "el.getAttribute('role')"), ["img", "img", "img"]);
  assert.equal(await count(page, `${icons} svg path`), 3);
  assert.deepEqual(await texts(page, ".pd-call-words"), ["\u00b7 Sonnet 5.5"]);
  assert.equal(await count(page, ".pd-call-text"), 0, "no row of words under the agent's head");
  near(
    (await rect(page, icons)).left - (await rect(page, ".pd-call-state")).right,
    8,
    0.5,
    "after the time",
  );
  assert.ok(!(await page.eval<string>("document.body.textContent")).includes("background"));
  // A row whose rest is a button, and that rest holds the icon alone, takes its name from the icon.
  const launched = call("Read: /srv/a.txt", {
    task: true,
    details: runs,
    status: "in_progress",
    path: "/srv/a.txt",
    detail: { input: "x" },
  });
  await draw(page, [{ ...launched, file: true }]);
  assert.equal(
    await page.eval(`document.querySelector(".pd-call-rest").getAttribute("aria-label")`),
    null,
  );
  assert.equal(await count(page, `.pd-call-rest ${icons}`), 1);
});

test("a record is its words alone, and a call's thumbnails stand under its head", async () => {
  await draw(page, [
    call("Asked", { preview: { title: "Asked", summary: "", body: "one\ntwo", record: true } }),
  ]);
  assert.deepEqual(await texts(page, ".pd-call-record"), ["one\ntwo"]);
  assert.equal(await count(page, ".pd-call-head"), 0);
  assert.equal(await page.style(".pd-call-record", "font-size"), "13px");
  await draw(page, [call("Read", {}, { thumbnails: "thumbnails" })]);
  assert.ok((await rect(page, ".test-slot")).top >= (await rect(page, ".pd-call-head")).bottom);
  await draw(page, [
    call("Asked", {
      preview: { title: "Asked", summary: "", body: "why?\u202e yes", record: true },
    }),
  ]);
  assert.deepEqual(await texts(page, ".pd-call-record"), ["why?[U+202E] yes"]);
  await draw(page, [call("Bash", { status: "error", output: "x\u202ey" })]);
  assert.deepEqual(await texts(page, ".pd-call-text"), ["x[U+202E]y"]);
});

// MARK: a message and an agent's reply

test("a row that opens is drawn at the size of one that does not, its chevron after what the row says", async () => {
  await draw(page, [
    call("Bash(npm run check)", { detail: { input: "npm run check" } }),
    call(
      "Read(a.txt)",
      { detail: { output: "one" }, path: "/srv/example/project/a.txt" },
      { file: true },
    ),
    call("Bash(npm run build)"),
  ]);
  // The heads and the button beside a file's link, which holds no words here.
  const sizes = "getComputedStyle(el).fontSize + ' ' + getComputedStyle(el).lineHeight";
  assert.deepEqual(
    await all<string>(page, ".pd-call-head, .pd-call-rest", sizes),
    Array.from({ length: 4 }, () => "12.5px 16px"),
  );
  // From the end of what the row says, the last of its parts.
  const said =
    ".pd-call-title, .pd-call-words, .pd-call-state, .pd-call-count, .pd-call-background";
  const gaps = await all<number>(
    page,
    ".pd-call-chevron",
    `el.getBoundingClientRect().left - Math.max(...[...el.closest(".pd-call-head").querySelectorAll("${said}")].map((part) => part.getBoundingClientRect().right))`,
  );
  assert.equal(gaps.length, 2);
  for (const gap of gaps) assert.ok(gap <= 12, `chevron ${gap} from the words`);
});

const replies = () => page.eval("globalThis.__replies");

test("a message's and an agent's reply row show the hand and open in place, with no Show and no window", async () => {
  const output = `**Counts**: 3 files\n${"line\n".repeat(400)}`;
  await draw(page, [
    call("A note", { message: true, output }, { opener: true }),
    call(
      "Message from @look",
      { agent: "look", agentType: "look", message: true, output },
      { opener: true },
    ),
  ]);
  assert.equal(await count(page, ".pd-call-show"), 0);
  assert.deepEqual(await cursors("button.pd-call-head"), ["pointer", "pointer"]);
  assert.equal(await count(page, ".pd-call-words"), 0, "no first line");
  await page.eval(`document.querySelectorAll("button.pd-call-head").forEach((row) => row.click())`);
  await page.until("document.querySelectorAll('.pd-detail-prose strong').length === 2");
  assert.deepEqual(await replies(), []);
});

test("a failed hook is a red row of its words under the head; a click opens what it said, under a call and under an agent's head", async () => {
  const fail = (extra: object = {}) => ({
    title: "PreToolUse:Bash hook failed",
    line: "TypeError: boom",
    text: "Traceback\nTypeError: boom ``` end",
    count: 1,
    ...extra,
  });
  await draw(page, [
    call(
      "Bash(npm test)",
      {
        hookFailures: [
          fail({ count: 23 }),
          fail({ text: "", title: "+2 more hook failures", line: "" }),
        ],
      },
      { opener: true },
    ),
    call(
      "Agent(look)",
      { agent: "Fix the fold", agentType: "implementer", task: true, hookFailures: [fail()] },
      { opener: true },
    ),
    call("Bash(x)", { status: "error", output: "o" }),
  ]);
  assert.deepEqual(await texts(page, ".pd-call-hook"), [
    "✗PreToolUse:Bash hook failed ×23: TypeError: boom",
    "✗+2 more hook failures",
    "✗PreToolUse:Bash hook failed: TypeError: boom",
  ]);
  // The row that only counts is no button; the others are, with the hand.
  assert.deepEqual(await all(page, ".pd-call-hook", "el.tagName"), ["BUTTON", "DIV", "BUTTON"]);
  assert.deepEqual(await cursors(".pd-call-hook"), ["pointer", "auto", "pointer"]);
  // Red as a failed call's mark, which the muted head is not.
  const colors = await all<string>(
    page,
    ".pd-call-hook, .pd-call-mark-failed, .pd-call-head",
    "getComputedStyle(el).color",
  );
  assert.equal(colors[0], colors[3], "red as a failed call's mark");
  assert.notEqual(colors[0], colors[4], "not the head's muted words");
  await page.click(".pd-call-hook");
  await page.until("globalThis.__replies.length === 1");
  assert.deepEqual(await replies(), [
    {
      title: "PreToolUse:Bash hook failed",
      output: "````\nTraceback\nTypeError: boom ``` end\n````",
    },
  ]);
  await page.eval(`document.querySelectorAll(".pd-call-hook")[2].click()`);
  await page.until("globalThis.__replies.length === 2");
  assert.equal(((await replies()) as { title: string }[])[1]?.title, "PreToolUse:Bash hook failed");
  // Under the agent's head, in the column of its details.
  assert.equal(
    await page.eval(
      `document.querySelectorAll(".pd-call")[1].querySelector(".pd-call-hook") !== null`,
    ),
    true,
  );
});

test("a long failure line stays on one row, cut at its end, and no hook row is a button without an opener", async () => {
  await draw(
    page,
    [
      call("Bash(ls)", {
        hookFailures: [
          { title: "PreToolUse:Bash hook failed", line: "e".repeat(600), text: "t", count: 1 },
        ],
      }),
    ],
    { width: 320 },
  );
  assert.equal((await rect(page, ".pd-hook-words")).height, 16);
  assert.ok((await rect(page, ".pd-call-hook")).right <= (await rect(page, "#root")).right);
  assert.equal(await page.eval(`document.querySelector(".pd-call-hook").disabled`), true);
  assert.equal((await cursors("#root *")).includes("pointer"), false);
});

// MARK: a preview's body

test("a diff stands 6 under its head, its rows with no room between them", async () => {
  await drawOpen([threadWith("Edit", diffPreview(numbered(450)))]);
  await page.click(".pd-body-fold");
  await page.until("document.querySelectorAll('.pd-body').length === 3");
  const head = await rect(page, ".pd-call");
  const rows = await all<{ top: number; bottom: number }>(
    page,
    ".pd-body",
    "({ top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom })",
  );
  near((rows[0]?.top ?? 0) - head.bottom, 6, 0.5, "under the head");
  near(rows[1]?.top ?? 0, rows[0]?.bottom ?? 1, 0.5, "the second under the first");
  near(rows[2]?.top ?? 0, rows[1]?.bottom ?? 1, 0.5, "the third under the second");
  const lines = await all<number>(page, ".pd-diff-line", "el.getBoundingClientRect().height");
  assert.deepEqual(
    [lines[0], lines[1], lines[199], lines[200], lines[449]],
    [26, 18, 18, 18, 18],
    "the body's room is inside the first and the last line's ground, a middle row has none",
  );
});

test("a diff is each line's sign, number and text on its own ground, without the squares", async () => {
  const body = ["    5 node cli.js", "-\u{1F7E5} 6 old line", "+\u{1F7E9} 6 new line", "..."].join(
    "\n",
  );
  await drawOpen([threadWith("Edit", diffPreview(body))]);
  assert.equal(await selectedText(".pd-diff"), "  5 node cli.js\n- 6 old line\n+ 6 new line\n...");
  assert.deepEqual(await texts(page, ".pd-diff-number"), ["5", "6", "6"]);
  const colour = (token: string) => computed(page, "color", `var(--color-${token})`);
  assert.equal(await page.style(".pd-diff-number", "color"), await colour("muted"));
  assert.deepEqual(await all(page, ".pd-diff-line", "getComputedStyle(el).color"), [
    await colour("text"),
    await colour("del-text"),
    await colour("add-text"),
    await colour("text"),
  ]);
  const ground = (token: string) => computed(page, "background-color", `var(--color-${token})`);
  assert.deepEqual(await all(page, ".pd-diff-line", "getComputedStyle(el).backgroundColor"), [
    "rgba(0, 0, 0, 0)",
    await ground("del-bg"),
    await ground("add-bg"),
    "rgba(0, 0, 0, 0)",
  ]);
  assert.match(await page.style(".pd-diff", "font-family"), /JetBrains Mono/);
  assert.equal(await page.style(".pd-diff", "font-size"), "12px");
});

test("a line's ground spans the column and follows the source line, one line each, whatever its text holds", async () => {
  const body = [
    "+\u{1F7E9} 1 a long added line with an emoji \u{1F600} that wraps onto a second and a third line of this column",
    "",
    "-\u{1F7E5} 2 a\rb",
    "+\u{1F7E9} 3 a\u2029b",
  ].join("\n");
  await drawOpen([threadWith("Edit", diffPreview(body))], { width: 240 });
  assert.equal(await count(page, ".pd-diff-line"), 4, "one block per source line");
  assert.deepEqual(
    await all(page, ".pd-diff-line", "el.getBoundingClientRect().width"),
    Array(4).fill(240 - 22),
    "the column less the body's indent",
  );
  const boxes = await all<[number, number]>(
    page,
    ".pd-diff-line",
    "[el.getBoundingClientRect().top, el.getBoundingClientRect().bottom]",
  );
  for (const [at, [top]] of boxes.slice(1).entries())
    near(top, boxes[at]?.[1] ?? 0, 0.5, "no strip between");
  assert.deepEqual(
    boxes.map(([top, bottom]) => bottom - top),
    [26, 18, 18, 26],
    "each on one line, an empty one too, the box's room inside the first and the last",
  );
  assert.equal(await page.style(".pd-diff-line", "text-overflow"), "ellipsis");
  near(
    (await page.eval<number>(`(() => { const r = document.createRange();
      const line = document.querySelector(".pd-diff-line");
      r.setStart(line.firstChild, 0); r.setEnd(line.firstChild, 1); return r.getBoundingClientRect().left; })()`)) -
      (await rect(page, ".pd-diff-line")).left,
    12,
    0.5,
    "the sign starts 12 in",
  );
});

test("a body that is no diff is its text in monospace with the same room, hidden characters written", async () => {
  await drawOpen([threadWith("Write", textPreview("one\n  two\u200B"))]);
  assert.deepEqual(await texts(page, ".pd-body-text"), ["one\n  two[U+200B]"]);
  assert.equal(await page.style(".pd-body-text", "padding"), "8px 12px");
  assert.match(await page.style(".pd-body-text", "font-family"), /JetBrains Mono/);
  assert.equal(await count(page, ".pd-diff"), 0);
  assert.notEqual(await page.style(".pd-body-text", "user-select"), "none");
});

/** The body of a created file as the core writes it: the numbers padded to the width of the last. */
const written = (lines: string[]) =>
  lines
    .map((line, at) => `${String(at + 1).padStart(String(lines.length).length)} ${line}`)
    .join("\n");

test("a created file's lines are a muted column of numbers and the text, a copy the same text as before", async () => {
  const lines = Array.from({ length: 12 }, (_, at) => (at === 3 ? "" : `line ${at + 1}`));
  const body = written(lines);
  await drawOpen([threadWith("Write", textPreview(body))]);
  await page.click(".pd-body-fold");
  await page.until("document.querySelectorAll('.pd-body-line').length === 12");
  assert.deepEqual(await texts(page, ".pd-body-number"), [
    ...Array.from({ length: 12 }, (_, at) => `${String(at + 1).padStart(2)} `),
  ]);
  assert.equal(
    await page.style(".pd-body-number", "color"),
    await computed(page, "color", "var(--color-muted)"),
  );
  assert.equal(await selectedText(".pd-body-text"), body, "the numbers are copied with the lines");
  assert.equal(await count(page, ".pd-body-line"), 12);
});

test("a created file's long line stays on one line, cut at its end", async () => {
  const body = written(["short", `${"word ".repeat(40)}end`, "last"]);
  await drawOpen([threadWith("Write", textPreview(body))], { width: 300 });
  const heights = await all<number>(page, ".pd-body-line", "el.getBoundingClientRect().height");
  assert.deepEqual(heights, [18, 18, 18]);
  assert.equal(await page.style(".pd-body-line", "text-overflow"), "ellipsis");
  assert.ok(
    await page.eval(
      `((l) => l.scrollWidth > l.clientWidth)(document.querySelectorAll(".pd-body-line")[1])`,
    ),
  );
});

test("a body that is no created file's has no numbers drawn, whatever its text says", async () => {
  await drawOpen([
    threadWith("Edit", diffPreview("+\u{1F7E9} 1 new")),
    threadWith("Asked", diffPreview("1 one\n2 two", { language: "", plain: true })),
  ]);
  assert.equal(await count(page, ".pd-body-number"), 0);
  assert.equal(await count(page, ".pd-body-line"), 0);
  assert.deepEqual(await texts(page, "pre.pd-body-text"), ["1 one\n2 two"]);
});

test("a preview stands apart: a box of 8 px radius under the row's words, on a code block's ground", async () => {
  for (const theme of ["light", "dark"] as const) {
    await drawOpen(
      [
        threadWith("Edit", diffPreview("+\u{1F7E9} 1 new")),
        threadWith("Write", textPreview(written(["a"]))),
      ],
      { theme },
    );
    await page.until("document.querySelectorAll('.pd-body').length === 2");
    const ground = await computed(page, "background-color", "var(--color-code-bg)");
    assert.deepEqual(
      await all(page, ".pd-body", "getComputedStyle(el).backgroundColor"),
      [ground, ground],
      theme,
    );
    for (const [property, value] of [
      ["borderTopLeftRadius", "8px"],
      ["borderBottomRightRadius", "8px"],
      ["borderLeftWidth", "0px"],
      ["marginLeft", "22px"],
    ] as const)
      assert.deepEqual(
        await all(page, ".pd-body", `getComputedStyle(el).${property}`),
        [value, value],
        property,
      );
  }
});

test("a long body is closed on its first lines, and its footer opens and closes all its rows", async () => {
  await drawOpen([threadWith("Edit", diffPreview(numbered(450)))]);
  assert.equal(await count(page, ".pd-body"), 1);
  assert.equal(await count(page, ".pd-diff-line"), 4);
  assert.deepEqual(await texts(page, ".pd-body-fold"), ["Show all 450 lines"]);
  assert.deepEqual(await cursors(".pd-body-fold"), ["pointer"]);
  assert.equal(await page.eval(`document.querySelector(".pd-body-fold").ariaExpanded`), "false");
  await page.click(".pd-body-fold");
  await page.until("document.querySelectorAll('.pd-diff-line').length === 450");
  assert.deepEqual(await texts(page, ".pd-body-fold"), ["Show less"]);
  assert.equal(await count(page, ".pd-body-fold"), 1, "under the last row alone");
  await page.click(".pd-body-fold");
  await page.until("document.querySelectorAll('.pd-diff-line').length === 4");
});

/** `lines` lines, those at the places of `blank` (counted from 1) with nothing in them. */
const withBlanks = (lines: number, ...blank: number[]) =>
  Array.from({ length: lines }, (_, i) => (blank.includes(i + 1) ? "" : `line ${i + 1}`)).join(
    "\n",
  );

// A body's rows for each kind of body. A line is 18 high, with 8 of the box above the first and under the last, or 4 to the footer.
const BODIES = [
  { preview: textPreview, row: ".pd-body-text" },
  { preview: diffPreview, row: ".pd-diff" },
];
const LINE = 18;
const ROOM = 8;
const heights = (selector: string) =>
  all<number>(page, selector, "el.getBoundingClientRect().height");

test("a blank line at a row's edge is drawn and copied, closed and open", async () => {
  const body = withBlanks(210, 4, 200);
  for (const { preview, row } of BODIES) {
    await drawOpen([threadWith("Write", preview(body))]);
    assert.deepEqual(await heights(row), [4 * LINE + ROOM], `${row} closed`);
    await page.click(".pd-body-fold");
    await page.until("document.querySelectorAll('.pd-body').length === 2");
    assert.deepEqual(await heights(row), [200 * LINE + ROOM, 10 * LINE], `${row} open`);
    assert.equal(
      await page.eval(`(() => { const rows = document.querySelectorAll(${literal(row)});
        getSelection().setBaseAndExtent(rows[0], 0, rows[1], rows[1].childNodes.length);
        return getSelection().toString(); })()`),
      body,
      `${row} selected`,
    );
    await page.click(".pd-body-fold");
    await page.until("document.querySelectorAll('.pd-body').length === 1");
  }
});

test("a blank 4th line of a closed body of one row is drawn", async () => {
  for (const { preview, row } of BODIES) {
    await drawOpen([threadWith("Write", preview(withBlanks(100, 4)))]);
    assert.deepEqual(await heights(row), [4 * LINE + ROOM], row);
  }
});

test("a body's own final line end draws no line, also past a blank line at a row's edge", async () => {
  for (const { preview, row } of BODIES) {
    await drawOpen([threadWith("Write", preview("one\ntwo\n"))]);
    assert.deepEqual(await heights(row), [2 * LINE + 2 * ROOM], row);
    await drawOpen([threadWith("Write", preview(`${withBlanks(200, 200)}\n`))]);
    await page.click(".pd-body-fold");
    await page.until("document.querySelectorAll('.pd-body-fold')[0]?.textContent === 'Show less'");
    // The row the final line end opens holds no line: the footer alone stands in it.
    assert.deepEqual((await heights(row))[0], 200 * LINE + ROOM, `${row}, 200 lines`);
    assert.ok(((await heights(row))[1] ?? 0) === 0, `${row}, nothing drawn after them`);
  }
});

/** What has the focus: a body's footer by its words, else the element's tag. */
const focused = () =>
  page.eval<string>(`document.activeElement.matches(".pd-body-fold")
    ? document.activeElement.textContent : document.activeElement.tagName`);

test("a footer used by keyboard leaves the focus on the footer that takes its place, and the view where it was", async () => {
  await drawOpen([threadWith("Edit", diffPreview(numbered(450)))]);
  await page.eval(`void document.querySelector(".pd-body-fold").focus()`);
  const view = await page.eval<number>("scrollY");
  await enter(page);
  await page.until("document.querySelectorAll('.pd-diff-line').length === 450");
  assert.equal(await focused(), "Show less");
  assert.equal(await page.eval("scrollY"), view, "the lines being read do not move");
  await enter(page);
  await page.until("document.querySelectorAll('.pd-diff-line').length === 4");
  assert.equal(await focused(), "Show all 450 lines");
  await page.click(".pd-body-fold");
  await page.until("document.querySelectorAll('.pd-diff-line').length === 450");
  assert.equal(await focused(), "BODY", "a click moves no focus");
});

test("a row of a body that is not drawn, and a line with no preview, draw nothing", async () => {
  const { line } = lineOf("Edit", diffPreview(numbered(450)));
  await draw(page, [{ is: "body", line, index: 1 }]);
  assert.equal(await count(page, ".pd-body"), 0, "a closed body's later row");
  await redraw(page, [{ is: "body", line: lineOf("Bash").line, index: 0 }]);
  assert.equal(await count(page, ".pd-body"), 0);
});

// MARK: a fold

function folded(...titles: string[]) {
  const s = new Session();
  for (const title of titles) s.call(title);
  return { s, spec: { is: "thread", thread: s.thread } };
}

test("a fold is its kinds' icons, its words and a chevron at 12.5, and a click opens its calls along a guide line", async () => {
  const { spec } = folded("Bash: ls", "Bash: pwd");
  await draw(page, [spec]);
  assert.deepEqual(await texts(page, ".pd-fold-row"), ["Ran 2 shell commands"]);
  assert.equal(await page.style(".pd-fold-row", "font-size"), "12.5px");
  assert.equal(await page.eval(`document.querySelector(".pd-fold-icons").ariaHidden`), "true");
  assert.equal(await page.eval(`document.querySelector(".pd-fold-row").ariaExpanded`), "false");
  assert.equal(await page.style(".pd-fold-chevron", "transform"), "none");
  assert.deepEqual(await cursors(".pd-fold-row"), ["pointer"]);
  assert.equal(await count(page, ".pd-call-head"), 0);
  await page.click(".pd-fold-row");
  await page.until("document.querySelectorAll('.pd-call-head').length === 2");
  assert.equal(await page.eval(`document.querySelector(".pd-fold-row").ariaExpanded`), "true");
  assert.equal(await page.style(".pd-fold-chevron", "transform"), "matrix(0, 1, -1, 0, 0, 0)");
  const guide = (part: string) =>
    page.eval<string>(`getComputedStyle(document.querySelector(".pd-step"), "::before").${part}`);
  assert.equal(await guide("borderLeftWidth"), "1px");
  assert.equal(await guide("top"), "-8px", "the guide reaches up over the gap above its row");
  assert.equal(
    await page.eval(
      `document.getElementById(document.querySelector(".pd-fold-row").getAttribute("aria-controls"))
        === document.querySelector(".pd-step").parentElement`,
    ),
    true,
    "the summary names the first step's row",
  );
  const row = await rect(page, ".pd-fold-row");
  near((await rect(page, ".pd-step")).left - row.left, 16, 0.5, "the guide");
  near((await rect(page, ".pd-call-head")).left - row.left, 16 + 1 + 10, 0.5, "the calls");
  const heads = await all<number>(page, ".pd-call-head", "el.getBoundingClientRect().top");
  near((await rect(page, ".pd-call-head")).top - row.bottom, 8, 0.5, "8 under the row");
  near((heads[1] as number) - (await rect(page, ".pd-call-head")).bottom, 8, 0.5, "8 apart");
  await page.click(".pd-fold-row");
  await page.until("document.querySelectorAll('.pd-call-head').length === 0");
});

const KINDS = ["shell", "read", "write", "skill", "agent", "message"] as const;

test("each kind of step draws its own icon, a tool of none the wrench, and a failed or stopped one its mark", async () => {
  await draw(page, [
    ...KINDS.map((kind) => call("Step", { kind })),
    call("Step"),
    call("Step", { kind: "shell", status: "error" }),
    call("Step", { kind: "shell", status: "error", output: "Stopped" }),
  ]);
  assert.deepEqual(
    await all(page, ".pd-call-mark", "el.dataset.kind ?? el.getAttribute('aria-label')"),
    [...KINDS, "tool", "Failed", "Stopped"],
  );
  const drawings = await all<string>(page, ".pd-call-mark[data-kind]", "el.innerHTML");
  assert.equal(new Set(drawings).size, KINDS.length + 1, "no two icons alike");
  const sizes = await all(page, ".pd-call-mark", "el.getBoundingClientRect().width");
  assert.deepEqual(
    sizes,
    sizes.map(() => 14),
  );
});

test("a fold's summary draws the icons of the kinds it holds, in order of first appearance, before its words", async () => {
  const s = new Session();
  s.call("Read: a", { kind: "read" });
  s.call("Bash: ls", { kind: "shell" });
  s.call("Read: b", { kind: "read" });
  s.call("WebFetch: x");
  await draw(page, [{ is: "thread", thread: s.thread }]);
  assert.deepEqual(await all(page, ".pd-fold-icons svg", "el.dataset.kind"), [
    "read",
    "shell",
    "tool",
  ]);
  const icons = await rect(page, ".pd-fold-icons");
  near(icons.width, 3 * 14 + 2 * 4, 0.5, "three icons, 4 apart");
  assert.ok((await rect(page, ".pd-fold-said")).left >= icons.right, "before the words");
  await page.click(".pd-fold-row");
  await page.until("document.querySelectorAll('.pd-call-head').length === 4");
  assert.deepEqual(await all(page, ".pd-fold-icons svg", "getComputedStyle(el).transform"), [
    "none",
    "none",
    "none",
  ]);
});

test("two folds open apart, and an open one stays open when a call joins it", async () => {
  const s = new Session();
  s.call("Bash: ls");
  s.text("Then.");
  s.call("Bash: pwd");
  await draw(page, [{ is: "thread", thread: s.thread }]);
  await page.click(".pd-fold-row");
  await page.until("document.querySelectorAll('.pd-call-head').length === 1");
  assert.deepEqual(await all(page, ".pd-fold-row", "el.ariaExpanded"), ["true", "false"]);
  const one = new Session();
  one.call("Bash: ls");
  await draw(page, [{ is: "thread", thread: one.thread }]);
  await page.click(".pd-fold-row");
  await page.until("document.querySelectorAll('.pd-call-head').length === 1");
  one.call("Bash: pwd");
  await redraw(page, [{ is: "thread", thread: one.thread }]);
  assert.equal(await count(page, ".pd-call-head"), 2);
});

test("a failed step adds its count in red to a closed line", async () => {
  const s = new Session();
  s.call("Bash: ls", { status: "error", output: "Exit code 1" });
  s.call("Bash: pwd");
  await draw(page, [{ is: "thread", thread: s.thread }]);
  assert.deepEqual(await texts(page, ".pd-fold-row"), ["Ran 2 shell commands \u00b7 1 failed"]);
  assert.equal(
    await page.style(".pd-fold-failed", "color"),
    await computed(page, "color", "var(--color-del-text)"),
  );
  assert.equal(await page.eval(`document.querySelector(".pd-fold-row").ariaExpanded`), "false");
  await page.click(".pd-fold-row");
  await page.until("document.querySelectorAll('.pd-call-mark-failed').length === 1");
  // One run of text with the words, so that the count follows the last of them also when they wrap.
  const lastWord = await page.eval<number>(
    `[...((r) => (r.selectNodeContents(document.querySelector(".pd-fold-said bdi")), r))(
      document.createRange()).getClientRects()].at(-1).right`,
  );
  const gap = (await rect(page, ".pd-fold-failed")).left - lastWord;
  assert.ok(Math.abs(gap) < 1, `${gap} px`);
});

test("a step's preview stands under its row's words, 6 down, once the row is clicked", async () => {
  const s = new Session();
  const written = Array.from({ length: 11 }, (_, i) => `${i + 1} line`).join("\n");
  s.line("Write", { ...textPreview(written), fold: ["Wrote {n} file", "Wrote {n} files"] });
  await draw(page, [{ is: "thread", thread: s.thread }]);
  await page.click(".pd-fold-row");
  await page.until("document.querySelector('.pd-call-toggle') !== null");
  await page.click(".pd-call-toggle");
  await page.until("document.querySelector('.pd-body-fold') !== null");
  assert.equal(await count(page, ".pd-body-line"), 4);
  assert.deepEqual(await texts(page, ".pd-body-fold"), ["Show all 11 lines"]);
  near((await rect(page, ".pd-body")).left - (await rect(page, ".pd-call")).left, 22, 0.5, "in");
  near((await rect(page, ".pd-body")).top - (await rect(page, ".pd-call")).bottom, 6, 0.5, "under");
  await page.click(".pd-body-fold");
  await page.until("document.querySelectorAll('.pd-body-line').length === 11");
});

test("a run's line says when the scheduled task started", async () => {
  const s = new Session();
  s.run();
  await draw(page, [{ is: "thread", thread: s.thread }]);
  assert.match((await texts(page, ".pd-note"))[0] ?? "", /^Scheduled task started at \d{2}/);
});

// MARK: hostile text

test("a hostile title, path, details, output, diff, folder and fold words make no element and run nothing", async () => {
  // The second list is what the app's Markdown makes of an opened message.
  const ALLOWED = [
    ...["DIV", "SPAN", "BDI", "PRE", "BUTTON", "SVG", "PATH", "RECT"],
    ...["P", "A", "CODE", "EM", "STRONG", "DEL", "UL", "OL", "LI", "BLOCKQUOTE", "HR", "BR"],
    ...["H1", "H2", "H3", "TABLE", "THEAD", "TBODY", "TR", "TH", "TD"],
  ];
  for (const hostile of GALLERY_HOSTILE) {
    const s = new Session();
    s.line(`Read: ${hostile}`, {
      path: hostile,
      details: hostile,
      status: "error",
      output: hostile,
    });
    s.line(hostile, { agent: hostile, details: hostile });
    s.line(hostile, { message: true, output: hostile });
    s.line(
      "Edit",
      diffPreview(`+${hostile}\n-\u{1F7E5} 1 ${hostile}`, { title: hostile, summary: hostile }),
    );
    s.line("Write", textPreview(hostile));
    s.line("Asked", { preview: { title: hostile, summary: "", body: hostile, record: true } });
    s.call("Bash: ls", {}, [hostile, hostile]);
    await draw(page, [{ is: "thread", thread: s.thread, folder: hostile, opener: true }]);
    assert.ok((await texts(page, ".pd-fold-row"))[0]?.length);
    await page.click(".pd-fold-row");
    await page.until("document.querySelector('.pd-step') !== null");
    await page.eval(`document.querySelectorAll(".pd-call-toggle").forEach((row) => row.click())`);
    await page.until("document.querySelector('.pd-body') !== null");
    assert.equal(await count(page, ".pd-call-record"), 1, hostile);
    assert.deepEqual(await texts(page, ".pd-call-record"), [shownInProse(hostile)]);
    assert.deepEqual(await strangers(page, ALLOWED), [], hostile);
    assert.equal(await handlers(page), 0, hostile);
    assert.deepEqual(await page.eval("globalThis.__hits"), [], hostile);
    assert.deepEqual(await problems(page), [], hostile);
  }
});

test("very long unbroken texts stay inside the column, and a long title keeps its end", async () => {
  const long = `${"a".repeat(100_000)}the-end.swift`;
  const s = new Session();
  s.line(`Read: ${long}`, { path: long, details: long, status: "error", output: long });
  s.line("Agent(look)", { agent: long, details: long, calls: 2 });
  s.line("Write", textPreview(long));
  s.line("Edit", diffPreview(`+${long}`));
  s.line("Asked", { preview: { title: "Asked", summary: "", body: long, record: true } });
  s.call("Bash: ls", {}, [long, long]);
  await draw(page, [{ is: "thread", thread: s.thread }], { width: 400 });
  await page.eval(`document.querySelectorAll(".pd-call-toggle").forEach((row) => row.click())`);
  await page.until("document.querySelector('.pd-body') !== null");
  assert.equal(await page.text(".pd-call-subject"), long);
  assert.equal(await page.text(".pd-call-subject .pd-cut-end"), "aaaaaaaaaaathe-end.swift");
  const rights = await all<number>(
    page,
    ".pd-call-head > *, .pd-call-text, .pd-body-text, .pd-diff-line, .pd-call-record, .pd-fold-row",
    "el.getBoundingClientRect().right",
  );
  assert.ok(Math.max(...rights) <= 400.5, `${Math.max(...rights)}`);
  assert.ok(
    await page.eval(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`),
  );
});
