/**
 * A step's row in a thread's list, in a real window (#608): its open state over an edit, what a search opens and marks in it, and its
 * text selected alone. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { CHANNEL_ID, Talk } from "../conversation/data.ts";
import { BOT, RAN, RECEIVED, type Ref } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { frames } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";
import { arrives, foldRow, given, lineRow, list, messageRow, show } from "./list-page.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.resize(700, 900);
});
after(async () => {
  await page.close();
});

const count = (selector: string) =>
  page.eval<number>(`document.querySelectorAll(${literal(selector)}).length`);
const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");
/** The words the page's highlight of a search's hit holds. */
const marked = () =>
  page.eval<string[]>(
    `[...(CSS.highlights.get("pd-found") ?? [])].map((range) => range.toString()).sort()`,
  );
const click = (selector: string) =>
  page.eval(`void document.querySelector(${literal(selector)}).click()`);

test("an open step stays open when its line is edited, and when it ends and folds", async () => {
  const talk = new Talk();
  const running = talk.line("Bash: sleep 60", {
    status: "in_progress",
    fold: RAN,
    kind: "shell",
    detail: { input: "sleep 60" },
  });
  await list(page, talk);
  await click(`${lineRow(running)} button.pd-call-head`);
  await page.until("document.querySelector('.pd-detail') !== null");
  const from = talk.views.length;
  talk.edit(running, "Bash: sleep 60", {
    fold: RAN,
    kind: "shell",
    detail: { input: "sleep 60", output: "done" },
  });
  await arrives(page, talk, from, ".pd-detail-output");
  assert.equal(await count(foldRow(running)), 1, "folded now");
  assert.equal(await count(`${lineRow(running)} .pd-detail`), 1, "and still open");
  await click(`${foldRow(running)} .pd-fold-row`);
  await page.until("document.querySelector('.pd-detail') === null");
  assert.equal(await count(lineRow(running)), 0, "the fold closes with its steps");
});

/** A thread whose second step holds `output`, and a search's request for that step. */
function hit(fields: Record<string, unknown>, words: string) {
  const talk = new Talk();
  talk.call("Bash: ls", {}, RAN);
  const step: Ref = talk.line("Message from @alpha", {
    step: true,
    task: true,
    kind: "message",
    fold: RECEIVED,
    ...fields,
  });
  const target = { n: 1, request: { channel: CHANNEL_ID, message: step[1], words } };
  return { talk, step, target };
}

test("a search opens the fold, the step and its cut, and marks the words; closing the step takes the marks off", async () => {
  const body = `${Array.from({ length: 9 }, (_, i) => `Row ${i + 1}.`).join("\n\n")}\n\nWith a **fallback** font here.`;
  const { talk, step, target } = hit({ message: true, output: body }, "FALLBACK font");
  await list(page, talk, { target });
  await page.until("CSS.highlights.get('pd-found')?.size > 0");
  assert.deepEqual(await marked(), ["fallback font"], "across the bold and the plain");
  assert.equal(await count(`${lineRow(step)} .pd-detail`), 1);
  assert.equal(await page.text(`${lineRow(step)} .pd-detail-more`), "Show less", "the cut is open");
  await click(`${lineRow(step)} button.pd-call-head`);
  await page.until("document.querySelector('.pd-detail') === null");
  assert.deepEqual(await marked(), []);
});

test("a search for words of an output opens its whole output, and the same opening again after Show less opens it again", async () => {
  const talk = new Talk();
  const step = talk.line("Bash: ls", {
    fold: RAN,
    kind: "shell",
    detail: { input: "ls", output: lines(12) },
  });
  const request = { channel: CHANNEL_ID, message: step[1], words: "line 11" };
  await list(page, talk, { target: { n: 1, request } });
  await page.until("CSS.highlights.get('pd-found')?.size > 0");
  assert.deepEqual(await marked(), ["line 11"]);
  await click(".pd-detail-more");
  await page.until(
    "document.querySelector('.pd-detail-output').textContent.split('\\n').length === 4",
  );
  assert.deepEqual(await marked(), []);
  await show(page, given(talk, { target: { n: 2, request } }));
  await page.until("CSS.highlights.get('pd-found')?.size > 0");
  assert.deepEqual(await marked(), ["line 11"]);
});

test("a search for words of a preview opens its step and all of its lines", async () => {
  const talk = new Talk();
  const body = Array.from({ length: 9 }, (_, i) => `${i + 1} line ${i + 1}`).join("\n");
  const step = talk.line("Write", {
    fold: ["Wrote {n} file", "Wrote {n} files"],
    kind: "write",
    preview: { title: "Write(a.txt)", summary: "", body, language: "" },
  });
  const request = { channel: CHANNEL_ID, message: step[1], words: "line 8" };
  await list(page, talk, { target: { n: 1, request } });
  await page.until("CSS.highlights.get('pd-found')?.size > 0");
  assert.deepEqual(await marked(), ["line 8"]);
  await waitFor("every line", async () => (await count(".pd-body-line")) === 9);
});

test("a press on a step's output lets that text alone be selected", async () => {
  const talk = new Talk();
  const step = talk.line("Bash: ls", {
    fold: RAN,
    kind: "shell",
    detail: { input: "ls -la", output: "one\ntwo" },
  });
  talk.put("text", BOT, { markdown: "Done." }, { inThread: true });
  await list(page, talk);
  await click(`${foldRow(step)} .pd-fold-row`);
  await page.until("document.querySelector('.pd-call-toggle') !== null");
  await click(`${lineRow(step)} button.pd-call-head`);
  await page.until("document.querySelector('.pd-detail-output') !== null");
  const select = (selector: string) => page.style(selector, "user-select");
  assert.equal(await select(".pd-detail-output"), "none");
  const at = await page.eval<{ x: number; y: number }>(
    `(() => { const r = document.querySelector(".pd-detail-output").getBoundingClientRect();
      return { x: Math.round(r.left + 4), y: Math.round(r.top + 4) }; })()`,
  );
  await page.mouse("down", at.x, at.y);
  await page.mouse("up", at.x, at.y);
  await frames(page);
  assert.equal(await select(".pd-detail-output"), "text");
  assert.equal(await select(".pd-detail-input"), "none");
});

test("closing a step that was opened while it ran leaves its row in sight", async () => {
  const talk = new Talk();
  const running = talk.line("Bash: sleep 60", {
    status: "in_progress",
    fold: RAN,
    kind: "shell",
    detail: { input: "sleep 60" },
  });
  await list(page, talk);
  await click(`${lineRow(running)} button.pd-call-head`);
  await page.until("document.querySelector('.pd-detail') !== null");
  const from = talk.views.length;
  talk.edit(running, "Bash: sleep 60", {
    fold: RAN,
    kind: "shell",
    detail: { input: "sleep 60", output: "done" },
  });
  talk.line("Bash: ls", { fold: RAN, kind: "shell" });
  await arrives(page, talk, from, ".pd-detail-output");
  await click(`${lineRow(running)} button.pd-call-head`);
  await page.until("document.querySelector('.pd-detail') === null");
  await frames(page);
  assert.equal(await count(lineRow(running)), 1, "the fold stays open");
  assert.equal(await count(".pd-call-head"), 2);
});

/** Whether the first marked word stands within the list's view. */
const markInView = () =>
  page.eval<boolean>(`(() => {
    const view = document.querySelector(".pd-list").getBoundingClientRect();
    const tops = [...(CSS.highlights.get("pd-found") ?? [])].map((range) => range.getBoundingClientRect());
    return tops.length > 0 && tops.every((r) => r.height > 0 && r.top >= view.top - 0.5 && r.bottom <= view.bottom + 0.5);
  })()`);

/** A search for `words` on the one step of a new thread, which `fields` draw, its list drawn and its words marked. */
async function searched(title: string, fields: Record<string, unknown>, words: string) {
  const talk = new Talk();
  const step = talk.line(title, fields);
  const request = { channel: CHANNEL_ID, message: step[1], words };
  await list(page, talk, { target: { n: 1, request } });
  await page.until("CSS.highlights.get('pd-found')?.size > 0");
  await frames(page);
  return { talk, step, request };
}

const written = (n: number, at: number) => ({
  fold: ["Wrote {n} file", "Wrote {n} files"],
  kind: "write",
  path: "/work/report.md",
  preview: {
    title: "Write(/work/report.md)",
    summary: `Wrote ${n} lines`,
    body: Array.from({ length: n }, (_, i) => `${i + 1} ${i === at ? "needle" : "text"}`).join(
      "\n",
    ),
    language: "",
  },
});

test("a search for a file's name marks its head and opens neither the step nor the file", async () => {
  await searched("Write: /work/report.md", written(200, 100), "report.md");
  assert.deepEqual(await marked(), ["report.md"]);
  assert.equal(await count(".pd-call-head"), 1, "the fold is open");
  assert.equal(await count(".pd-body, .pd-detail"), 0);
});

test("a search for words that show closed opens the step and not its cut", async () => {
  await searched("Write: /work/report.md", written(200, 2), "needle");
  assert.equal(await count(".pd-body-line"), 4);
  await searched("Bash: ls", { fold: RAN, kind: "shell", detail: { output: lines(12) } }, "line 3");
  assert.deepEqual(await marked(), ["line 3"]);
  assert.equal(await page.text(".pd-detail-more"), "Show more");
  await searched(
    "Message from @alpha",
    {
      step: true,
      task: true,
      kind: "message",
      fold: RECEIVED,
      message: true,
      output: `The needle here.\n\n${Array.from({ length: 20 }, (_, i) => `Row ${i}.`).join("\n\n")}`,
    },
    "needle",
  );
  assert.equal(await page.text(".pd-detail-more"), "Show more", "the message stays cut");
});

test("the words found far down a preview or a long message come into view", async () => {
  await searched("Write: /work/report.md", written(200, 150), "needle");
  assert.equal(await count(".pd-body-line"), 200);
  await waitFor("the preview's mark in view", markInView);
  const body = `${Array.from({ length: 60 }, (_, i) => `Row ${i + 1}.`).join("\n\n")}\n\nThe needle here.`;
  await searched(
    "Message from @alpha",
    { step: true, task: true, kind: "message", fold: RECEIVED, message: true, output: body },
    "needle",
  );
  await waitFor("the message's mark in view", markInView);
});

test("a search for words past the end of a cut output line opens it, wrapped, with the words in sight", async () => {
  const output = `${"word ".repeat(400)}needle`;
  await searched("Bash: ls", { fold: RAN, kind: "shell", detail: { output } }, "needle");
  await page.until("document.querySelector('.pd-detail-more')?.textContent === 'Show less'");
  await waitFor("the mark in view", markInView);
  assert.ok(
    await page.eval(`(() => {
      const box = document.querySelector(".pd-detail-output").getBoundingClientRect();
      return [...CSS.highlights.get("pd-found")][0].getBoundingClientRect().right <= box.right;
    })()`),
    "not past its box's side",
  );
});

test("a search for words in a message's long code block opens the block", async () => {
  const code = Array.from({ length: 40 }, (_, i) => (i === 35 ? "needle" : `code ${i}`)).join("\n");
  await searched(
    "Message from @alpha",
    {
      step: true,
      task: true,
      kind: "message",
      fold: RECEIVED,
      message: true,
      output: `Intro.\n\n\`\`\`\n${code}\n\`\`\``,
    },
    "needle",
  );
  assert.deepEqual(await marked(), ["needle"]);
  assert.equal(await page.text(".pd-md-fold"), "Show less");
  await waitFor("the mark in view", markInView);
});

/** Closes the fold of `step` and opens it again. */
async function reopenFold(step: Ref) {
  await click(`${foldRow(step)} .pd-fold-row`);
  await page.until("document.querySelector('.pd-call') === null");
  await click(`${foldRow(step)} .pd-fold-row`);
  await page.until("document.querySelector('.pd-call') !== null");
  await frames(page);
}

test("a fold closed after a search is opened again as any other: no mark, and no cut opened", async () => {
  const { step } = await searched("Write: /work/report.md", written(9, 8), "needle");
  await click(".pd-body-fold");
  await page.until("document.querySelectorAll('.pd-body-line').length === 4");
  await reopenFold(step);
  await click(`${lineRow(step)} .pd-call-toggle`);
  await page.until("document.querySelector('.pd-body') !== null");
  await frames(page);
  assert.equal(await count(".pd-body-line"), 4);
  assert.deepEqual(await marked(), []);

  const head = await searched("Write: /work/report.md", written(9, 8), "report.md");
  await reopenFold(head.step);
  assert.deepEqual(await marked(), [], "the head's mark is gone too");
});

test("a step closed by a click with no press before it, as VoiceOver's, is held at the top no more", async () => {
  const talk = new Talk();
  for (let at = 0; at < 30; at++) talk.typed(`before ${at}`);
  const step = talk.line("Write: /work/report.md", written(9, 8));
  for (let at = 0; at < 60; at++) talk.typed(`after ${at}`);
  const request = { channel: CHANNEL_ID, message: step[1], words: "needle" };
  await list(page, talk, { target: { n: 1, request } });
  const under = () =>
    page.eval<number>(
      `document.querySelector(${literal(lineRow(step))}).getBoundingClientRect().top -
        document.querySelector(".pd-list").getBoundingClientRect().top`,
    );
  await waitFor("the step at the top", async () => Math.abs(await under()) < 1);
  await click(`${lineRow(step)} .pd-call-toggle`);
  await page.until("document.querySelector('.pd-body') === null");
  await page.eval(`void (document.querySelector(".pd-list").scrollTop = 0)`);
  const from = talk.views.length;
  const last = talk.typed("one more");
  await arrives(page, talk, from, messageRow(last));
  assert.ok((await under()) > 20, "the list is where the reader left it");
});

test("asked to go to the same row with no words, the list puts its top in view, past an old search's mark", async () => {
  const { step } = await searched("Write: /work/report.md", written(200, 150), "needle");
  await waitFor("the mark in view", markInView);
  await page.eval(`void __revealRow({ channel: ${literal(CHANNEL_ID)}, root: "l${step[1]}" })`);
  await frames(page);
  const under = await page.eval<number>(
    `document.querySelector(${literal(lineRow(step))}).getBoundingClientRect().top -
      document.querySelector(".pd-list").getBoundingClientRect().top`,
  );
  assert.ok(Math.abs(under) < 1, `${under} px`);
});
