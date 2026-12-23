/**
 * A step's row opened in a real window (#608): the button and its chevron, the command and its output, an input, a message's words cut
 * at 6 drawn lines, a written file's preview closed until the click, and what stays closed. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { computed, problems } from "../window/components.ts";
import { literal, type Page } from "../window/page-driver.ts";
import { GALLERY_HOSTILE } from "../window/pages/gallery-texts.ts";
import { frames } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";
import { all, count, draw, handlers, openRows, rect, strangers, texts } from "./page.ts";
import { RECEIVED, Session, WROTE } from "./session.ts";

let page: Page;
before(async () => {
  page = await openRows();
});
after(() => page.close());

const near = (actual: number, expected: number, within: number, what: string) =>
  assert.ok(Math.abs(actual - expected) <= within, `${what}: ${actual}, expected ${expected}`);
const lines = (n: number, word = "line") =>
  Array.from({ length: n }, (_, i) => `${word} ${i + 1}`).join("\n");
const thread = (s: Session, more: object = {}) => ({ is: "thread", thread: s.thread, ...more });

/** Draws the thread and opens its folds. */
async function folds(s: Session, options: Parameters<typeof draw>[2] = {}) {
  await draw(page, [thread(s)], options);
  await page.eval(`document.querySelectorAll(".pd-fold-row").forEach((row) => row.click())`);
  await page.until("document.querySelector('.pd-call-head') !== null");
}

/** Clicks the `at`th step's row and waits for it to open. */
async function open(at = 0) {
  const row = `document.querySelectorAll(".pd-call-toggle")[${at}]`;
  await page.eval(`${row}.click()`);
  await waitFor("the row to open", () => page.eval(`${row}.ariaExpanded === "true"`));
  await page.eval("new Promise((done) => requestAnimationFrame(() => done(1)))");
}

/** How many lines of text `selector` draws above its own foot: each line once, however many pieces it is made of. */
const drawnLines = (selector: string) =>
  page.eval<number>(`(() => {
    const box = document.querySelector(${literal(selector)});
    const foot = box.getBoundingClientRect().bottom;
    const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const tops = [];
    for (let text = walk.nextNode(); text; text = walk.nextNode()) {
      range.selectNodeContents(text);
      for (const r of range.getClientRects())
        if (r.height > 0 && r.bottom <= foot + 0.5 && !tops.some((top) => Math.abs(top - r.top) < 8)) tops.push(r.top);
    }
    return tops.length;
  })()`);

const COMMAND = "timeout -k 10 600 npm test -- test/desktop/window/thread-strip.window.ts";

function shell(fields: Record<string, unknown> = {}) {
  const s = new Session();
  s.call("Run the strip tests", {
    kind: "shell",
    details: `$ ${COMMAND}`,
    detail: { input: COMMAND, output: lines(10) },
    ...fields,
  });
  return s;
}

test("a command's row is a button with a chevron that opens the command and 4 lines of its output", async () => {
  await folds(shell());
  assert.equal(await count(page, ".pd-detail"), 0, "closed by default");
  assert.equal(await count(page, "button.pd-call-head .pd-call-chevron"), 1);
  assert.deepEqual(await all(page, "button.pd-call-head", "getComputedStyle(el).cursor"), [
    "pointer",
  ]);
  assert.equal(await page.style(".pd-call-chevron", "transform"), "none");
  await open();
  assert.equal(await page.style(".pd-call-chevron", "transform"), "matrix(0, 1, -1, 0, 0, 0)");
  assert.equal(await page.text(".pd-detail-input"), `$ ${COMMAND}`);
  assert.equal(await page.text(".pd-detail-output"), lines(4));
  assert.equal(await count(page, ".pd-detail-label"), 0, "a command is written after $");
  assert.equal(await count(page, ".pd-detail-rule"), 1);
  assert.equal(
    await page.style(".pd-detail", "background-color"),
    await computed(page, "background-color", "var(--color-code-bg)"),
  );
  assert.equal(await page.style(".pd-detail", "border-top-left-radius"), "8px");
  assert.match(await page.style(".pd-detail-output", "font-family"), /JetBrains Mono/);
  assert.equal(await page.style(".pd-detail-output", "line-height"), "18px");
  const head = await rect(page, ".pd-call-head .pd-call-said");
  near((await rect(page, ".pd-detail")).left, head.left, 1, "under the row's words");

  assert.deepEqual(await texts(page, ".pd-detail-more"), ["Show more"]);
  await page.click(".pd-detail-more");
  await waitFor("all the output", async () => (await page.text(".pd-detail-output")) === lines(10));
  assert.deepEqual(await texts(page, ".pd-detail-more"), ["Show less"]);
  await page.click(".pd-detail-more");
  await waitFor("4 lines", async () => (await page.text(".pd-detail-output")) === lines(4));
  await page.click("button.pd-call-head");
  await page.until("document.querySelector('.pd-detail') === null");
  assert.deepEqual(await problems(page), []);
});

test("a long command wraps whole, and a long output line stays on one line with an ellipsis", async () => {
  const long = "a".repeat(600);
  await folds(shell({ detail: { input: `echo ${long}`, output: `${long}\nb` } }), { width: 400 });
  await open();
  const input = await rect(page, ".pd-detail-input");
  assert.ok(input.height > 3 * 18, `the command wraps: ${input.height}`);
  near((await rect(page, ".pd-detail-output")).height, 2 * 18, 0.5, "two lines");
  assert.equal(await page.style(".pd-detail-output", "text-overflow"), "ellipsis");
  assert.ok(
    await page.eval(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`),
  );
});

/** Whether a line of the output is cut short at its end. */
const clipped = () =>
  page.eval<boolean>(
    `((e) => e.scrollWidth > e.clientWidth)(document.querySelector(".pd-detail-output"))`,
  );

test("an output line cut short offers Show more, which wraps it whole, and Show less cuts it again", async () => {
  const long = "word ".repeat(160).trim();
  for (const [what, fields] of [
    ["one line", { detail: { input: "x", output: long } }],
    ["a failed command's error", { status: "error", detail: { output: `Exit code 1\n${long}` } }],
    ["past the 4th line too", { detail: { output: `${long}\n2\n3\n4\n5\n${long}` } }],
  ] as const) {
    await folds(shell(fields), { width: 400 });
    await open();
    await page.until("document.querySelector('.pd-detail-more') !== null");
    assert.deepEqual(await texts(page, ".pd-detail-more"), ["Show more"], what);
    assert.equal(await clipped(), true, what);
    const closed = (await rect(page, ".pd-detail-output")).height;
    await page.click(".pd-detail-more");
    await waitFor(what, async () => !(await clipped()));
    assert.ok((await rect(page, ".pd-detail-output")).height > closed + 3 * 18, what);
    assert.deepEqual(await texts(page, ".pd-detail-more"), ["Show less"], what);
    await page.click(".pd-detail-more");
    await waitFor(`${what}: cut again`, clipped);
    assert.equal((await rect(page, ".pd-detail-output")).height, closed, what);
    assert.deepEqual(await texts(page, ".pd-detail-more"), ["Show more"], what);
  }
});

test("Show more follows the column: it goes where nothing is cut short and comes back", async () => {
  await folds(shell({ detail: { output: "a line of forty characters or a few more" } }), {
    width: 600,
  });
  await open();
  await frames(page);
  assert.equal(await count(page, ".pd-detail-more"), 0);
  const width = (px: number) =>
    page.eval(`void (document.getElementById("root").style.width = "${px}px")`);
  await width(200);
  await page.until("document.querySelector('.pd-detail-more') !== null");
  await width(600);
  await page.until("document.querySelector('.pd-detail-more') === null");
});

test("a diff's coloured line keeps the preview's rounded corner", async () => {
  const s = new Session();
  s.line("Edit", {
    fold: WROTE,
    kind: "write",
    preview: {
      title: "Update(a)",
      summary: "Added 2 lines",
      body: "+  1 one\n+  2 two",
      language: "diff",
    },
  });
  await folds(s);
  await open();
  await page.until("document.querySelector('.pd-diff-line') !== null");
  const hit = (x: string, y: string) =>
    page.eval<boolean>(`(() => { const r = document.querySelector(".pd-body").getBoundingClientRect();
      return document.elementFromPoint(${x}, ${y})?.closest(".pd-diff-line") != null; })()`);
  assert.equal(await hit("r.left + r.width / 2", "r.bottom - 1"), true, "precondition");
  assert.equal(await hit("r.left + 1", "r.bottom - 1"), false, "the corner is round");
  assert.equal(await hit("r.right - 1", "r.top + 1"), false);
});

test("a failed command keeps no error under its closed head: its detail shows the first and last 3 lines, in the failure's colour", async () => {
  const s = shell({
    status: "error",
    output: "Exit code 1",
    detail: { input: "ls /no-such-folder", output: lines(9) },
  });
  s.call("List a folder", { status: "error", output: "Exit code 2" });
  await folds(s);
  assert.deepEqual(
    await texts(page, ".pd-call-text"),
    ["Exit code 2"],
    "only the line with no detail keeps its error",
  );
  await open();
  assert.equal(await page.text(".pd-detail-output"), "line 1\nline 7\nline 8\nline 9");
  assert.equal(
    await page.style(".pd-detail-output", "color"),
    await computed(page, "color", "var(--color-del-text)"),
  );
});

test("an input stands under its label, and words to read are Markdown with none; neither says an end", async () => {
  const s = new Session();
  s.call("Skill: code-review", {
    kind: "skill",
    task: true,
    detail: { input: "high main..HEAD also report structure" },
  });
  s.call("SendMessage: alpha", {
    kind: "message",
    detail: { input: "Run **again** please", prose: true },
  });
  await folds(s);
  assert.equal(await count(page, ".pd-call-state"), 0, "no Done");
  await open(0);
  await open(1);
  assert.deepEqual(await texts(page, ".pd-detail-label"), ["Input"]);
  assert.deepEqual(await texts(page, ".pd-detail-input"), [
    "high main..HEAD also report structure",
  ]);
  assert.deepEqual(await texts(page, ".pd-detail-prose strong"), ["again"]);
  assert.equal(await count(page, ".pd-detail-more"), 0, "a short message has no Show more");
});

const REPLY = Array.from({ length: 9 }, (_, i) => `**Row ${i + 1}.** fixed.`).join("\n\n");

test("a message's words are cut at 6 drawn lines with Show more, in a narrow column too, and open in place", async () => {
  for (const width of [600, 260]) {
    const s = new Session();
    s.step("Message from @reviewer", "message", RECEIVED, {
      message: true,
      output: `${REPLY}\n\n${"a long sentence that wraps again. ".repeat(20)}`,
    });
    await folds(s, { width });
    await open();
    assert.equal(await drawnLines(".pd-detail-prose"), 6, `${width}: 6 lines`);
    assert.deepEqual(await texts(page, ".pd-detail-more"), ["Show more"], `${width}`);
    const cut = (await rect(page, ".pd-detail-prose")).height;
    await page.click(".pd-detail-more");
    await waitFor(
      "the whole message",
      async () => (await rect(page, ".pd-detail-prose")).height > cut,
    );
    assert.ok((await drawnLines(".pd-detail-prose")) > 9);
    assert.deepEqual(await texts(page, ".pd-detail-more"), ["Show less"]);
    await page.click(".pd-detail-more");
    await waitFor("cut again", async () => (await rect(page, ".pd-detail-prose")).height === cut);
  }
});

test("a message of exactly 6 lines has no Show more, and one of 7 has", async () => {
  for (const [n, more] of [
    [6, 0],
    [7, 1],
  ] as const) {
    const s = new Session();
    const output = Array.from({ length: n }, (_, i) => `- item ${i + 1}`).join("\n");
    s.step("From another session", "message", RECEIVED, { message: true, output });
    await folds(s);
    await open();
    assert.equal(await count(page, ".pd-detail-more"), more, `${n} lines`);
    assert.equal(await drawnLines(".pd-detail-prose"), 6);
  }
});

test("an opened step's prose takes the whole of its box, in a wide column too", async () => {
  const s = new Session();
  const output = "word ".repeat(300);
  s.step("Message from @reviewer", "message", RECEIVED, { message: true, output });
  await folds(s, { width: 1400 });
  await open();
  const box = await rect(page, ".pd-detail");
  const prose = await rect(page, ".pd-detail-prose");
  assert.equal(prose.right, box.right - (prose.left - box.left), "no cap of its own");
  assert.ok(prose.width > 680, `${prose.width}`);
});

test("an agent's reply opens in its row and asks for no window", async () => {
  const s = new Session();
  s.line("Message from @look", {
    agent: "look",
    agentType: "look",
    message: true,
    output: "The **reply** of the agent.",
  });
  await draw(page, [thread(s, { opener: true })]);
  assert.equal(await count(page, ".pd-detail"), 0);
  await open();
  assert.deepEqual(await texts(page, ".pd-detail-prose strong"), ["reply"]);
  assert.deepEqual(await page.eval("globalThis.__replies"), []);
});

function written(body: string, fields: Record<string, unknown> = {}) {
  return {
    preview: { title: "Write(a.txt)", summary: "Wrote lines", body, language: "" },
    kind: "write",
    ...fields,
  };
}
const numbered = (n: number, more = "") =>
  Array.from({ length: n }, (_, i) => `${String(i + 1).padStart(2)} line ${i + 1} ${more}`).join(
    "\n",
  );

test("a written file's preview is closed until the click, in a fold and out of one: 4 lines of one line each, then Show all", async () => {
  const s = new Session();
  s.line("Write", { ...written(numbered(11, "word ".repeat(40))), fold: WROTE });
  s.text("Then.");
  s.line("Write", { ...written(numbered(11)), status: "in_progress" });
  await folds(s, { width: 420 });
  assert.equal(await count(page, ".pd-body"), 0, "no preview is open by default");
  assert.equal(await count(page, "button.pd-call-head"), 2);
  await open(0);
  await page.until("document.querySelector('.pd-body-fold') !== null");
  assert.equal(await count(page, ".pd-body-line"), 4);
  assert.deepEqual(await texts(page, ".pd-body-fold"), ["Show all 11 lines"]);
  const heights = await all<number>(page, ".pd-body-line", "el.getBoundingClientRect().height");
  near(heights[1] as number, 18, 0.5, "one line each");
  assert.equal(await page.style(".pd-body-line", "text-overflow"), "ellipsis");
  assert.ok(
    await page.eval(
      `((l) => l.scrollWidth > l.clientWidth)(document.querySelector(".pd-body-line"))`,
    ),
    "a long line is cut",
  );
  assert.equal(await page.style(".pd-body", "border-top-left-radius"), "8px");
  await page.click(".pd-body-fold");
  await page.until("document.querySelectorAll('.pd-body-line').length === 11");
  assert.deepEqual(await texts(page, ".pd-body-fold"), ["Show less"]);
  await page.eval(`document.querySelector("button.pd-call-head").click()`);
  await page.until("document.querySelector('.pd-body') === null");
  await open(1);
  await page.until("document.querySelectorAll('.pd-body-line').length === 4");
});

test("a preview the bot cut says how many of the file's lines it shows", async () => {
  const s = new Session();
  s.line("Write", { ...written(`${numbered(10)}\n\u2026 +4 lines`), fold: WROTE });
  await folds(s);
  await open();
  await page.until("document.querySelector('.pd-body-fold') !== null");
  assert.deepEqual(await texts(page, ".pd-body-fold"), ["Show 10 of 14 lines"]);
  await page.click(".pd-body-fold");
  await page.until("document.querySelectorAll('.pd-body-line').length === 11");
  assert.deepEqual((await texts(page, ".pd-body-line")).at(-1), "\u2026 +4 lines");
});

test("a read step and a step of an older bot with nothing to show are no buttons; a failed read opens its error", async () => {
  const s = new Session();
  s.call("Read: /a.txt", { kind: "read", path: "/a.txt" });
  s.call("Bash: ls");
  s.call("Bash: false", { status: "error", output: "boom" });
  s.call("Agent(look)", { agent: "look", agentType: "look", kind: "agent" });
  await folds(s);
  assert.equal(await count(page, ".pd-call-chevron"), 0);
  assert.equal(await count(page, "button.pd-call-head"), 0);

  const failed = new Session();
  failed.call("Read: /a.txt", {
    kind: "read",
    path: "/a.txt",
    status: "error",
    output: "No such file",
    detail: { output: "No such file" },
  });
  await folds(failed);
  await open();
  assert.equal(await page.text(".pd-detail-output"), "No such file");
});

test("a line that was running when the bot restarted shows the command it was given, and no output", async () => {
  await folds(shell({ detail: { input: "sleep 60" } }));
  await open();
  assert.equal(await page.text(".pd-detail-input"), "$ sleep 60");
  assert.equal(await count(page, ".pd-detail-output, .pd-detail-rule"), 0);
});

test("a hostile command, input, output and message make no element and run nothing", async () => {
  const ALLOWED = [
    "DIV",
    "SPAN",
    "BDI",
    "PRE",
    "BUTTON",
    "SVG",
    "PATH",
    "RECT",
    "HR",
    "P",
    "CODE",
    "UL",
    "LI",
    "EM",
    "STRONG",
    "A",
    "H1",
    "H2",
    "BLOCKQUOTE",
    "TABLE",
    "THEAD",
    "TBODY",
    "TR",
    "TH",
    "TD",
  ];
  for (const hostile of GALLERY_HOSTILE.slice(0, 6)) {
    const s = new Session();
    s.call("Bash", { kind: "shell", detail: { input: hostile, output: hostile } });
    s.call("Skill", { kind: "skill", detail: { input: hostile } });
    s.call("Send", { detail: { input: `\`\`\`\n${hostile}\n\`\`\``, prose: true } });
    await folds(s);
    for (let at = 0; at < 3; at++) await open(at);
    assert.equal(await count(page, ".pd-detail"), 3);
    assert.deepEqual(await strangers(page, ALLOWED), [], hostile);
    assert.equal(await handlers(page), 0, hostile);
    assert.deepEqual(await page.eval("globalThis.__hits"), [], hostile);
    assert.deepEqual(await problems(page), [], hostile);
  }
});

test("a call with an image and one with a failed hook fold, and both show under their steps when the fold opens", async () => {
  const s = new Session();
  const shot = s.call("Read: shot.png", {
    fold: ["Read {n} file", "Read {n} files"],
    kind: "read",
  });
  s.image(shot);
  s.call("Bash: echo", {
    fold: ["Ran {n} shell command", "Ran {n} shell commands"],
    kind: "shell",
    hookFailures: [{ title: "PreToolUse:Bash hook failed", line: "boom", text: "boom", count: 2 }],
  });
  await draw(page, [thread(s)]);
  assert.equal(await count(page, ".pd-fold-row"), 1);
  assert.equal(await count(page, ".pd-call"), 0);
  assert.match(await page.text(".pd-fold-said"), /· 2 hook failures$/);
  await page.eval(`void document.querySelector(".pd-fold-row").click()`);
  await page.until("document.querySelectorAll('.pd-call').length === 2");
  assert.equal(await count(page, ".pd-call .pd-hook-words"), 1);
  // The test page draws a call's images as a slot.
  assert.deepEqual(await texts(page, ".pd-call .test-slot"), ["thumbnails"]);
});
